import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";

import { assertInside, writeFileAtomic } from "./state.ts";
import type { Context } from "./tools.ts";

/**
 * Kits: reusable practice captured from one project, such as a design system or a house style, and added to
 * another project only when the user asks. A kit is an Agent Skill plus a short description:
 *
 *   <kit>/kit.json        { "name", "description", "summary", "source"? }
 *   <kit>/skill/SKILL.md  the skill, with `name` and `description` front matter, and any files it refers to
 *
 * Agents draft kits in a project's .praxis/kit-drafts/<name>; `praxis kit save` copies a draft into the
 * user's kit store after the user confirms. Kits never load anywhere on their own.
 *
 * A draft is written by an agent that may have been steered by injected content, so everything read from it
 * is treated as untrusted: symbolic links are refused, text is checked for control characters, and save and
 * apply write the exact bytes that were checked and shown, never a second read of the source.
 */

export interface KitMeta {
  readonly name: string;
  readonly description: string;
  readonly summary: string;
  readonly source?: string;
  readonly saved?: string;
}

export interface KitFile {
  readonly path: string;
  readonly size: number;
}

export interface Kit {
  readonly meta: KitMeta;
  readonly dir: string;
  readonly files: readonly KitFile[];
  /** A short hash of the kit's metadata and every file, shown when the user approves the kit. */
  readonly fingerprint: string;
  /** The checked content of each file, keyed by its path inside the skill. */
  readonly contents: ReadonlyMap<string, string>;
}

const NAME = /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/;
const MAX_FILES = 60;
const MAX_BYTES = 512 * 1024;
const MAX_META_BYTES = 16 * 1024;
const MAX_DEPTH = 6;
const MAX_DESCRIPTION = 200;
const MAX_SUMMARY = 2000;
/** Where `apply` puts a kit's skill: Claude Code's project skills, and the shared .agents/skills directory. */
const PROJECT_SKILL_DIRS = [join(".claude", "skills"), join(".agents", "skills")] as const;

/**
 * Patterns that mark a likely secret. A kit holding one is refused, since kits are meant to be shared. This is
 * a safety net for common formats, not a guarantee.
 */
const SECRETS: readonly (readonly [string, RegExp])[] = [
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["an AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["a GitHub token", /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ["a GitLab token", /\bglpat-[A-Za-z0-9_-]{20,}\b/],
  ["a Slack token", /\bxox[abpr]-[A-Za-z0-9-]{10,}\b/],
  ["a live API key", /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/],
  ["an OpenAI or Anthropic key", /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}\b/],
];

/**
 * Characters that can restyle or rewrite a terminal, or reorder or hide text: C0 and C1 controls (tab and
 * newline are allowed where noted), line and paragraph separators, zero-width and bidirectional formatting.
 */
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;
// eslint-disable-next-line no-control-regex
const UNSAFE_IN_LINE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;

export function kitsDir(ctx: Context): string {
  return join(ctx.stateDir, "kits");
}

export function isKitName(name: string): boolean {
  return NAME.test(name);
}

/** How a project directory is recorded and compared: absolute, forward slashes, case-folded on Windows. */
export function projectKey(path: string, platform = process.platform): string {
  const forward = resolve(path).replaceAll("\\", "/");
  return platform === "win32" ? forward.toLowerCase() : forward;
}

function frontMatter(text: string): Record<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const fields: Record<string, string> = {};
  for (const line of match?.[1]?.split(/\r?\n/) ?? []) {
    const pair = /^([A-Za-z_-]+):\s*(.*)$/.exec(line);
    if (pair?.[1] !== undefined && pair[2] !== undefined) {
      fields[pair[1]] = pair[2].replace(/^["']|["']$/g, "").trim();
    }
  }
  return fields;
}

async function isLink(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isSymbolicLink();
  } catch {
    return false;
  }
}

/** List a kit's files without following links, stopping early once a limit is exceeded. */
async function walk(root: string): Promise<{ path: string; size: number }[]> {
  const files: { path: string; size: number }[] = [];
  let total = 0;
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH) {
      throw new Error(`the skill is nested more than ${MAX_DEPTH.toString()} directories deep`);
    }
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const rel = relative(root, path).split(sep).join("/");
      if (UNSAFE_IN_LINE.test(rel)) {
        throw new Error(`a file name in the skill contains control or formatting characters`);
      }
      if (entry.isSymbolicLink()) {
        throw new Error(`${rel} is a symbolic link; kits may hold only regular files`);
      }
      if (entry.isDirectory()) {
        await visit(path, depth + 1);
      } else if (entry.isFile()) {
        const size = (await lstat(path)).size;
        files.push({ path, size });
        total += size;
        if (files.length > MAX_FILES) {
          throw new Error(`the kit has more than ${MAX_FILES.toString()} files`);
        }
        if (total > MAX_BYTES) {
          throw new Error(`the kit is larger than ${(MAX_BYTES / 1024).toString()} kB`);
        }
      } else {
        throw new Error(`${rel} is not a regular file`);
      }
    }
  };
  await visit(root, 0);
  return files;
}

/**
 * Read and check a kit directory, whether a draft or a saved kit. Throws with every problem found. A saved
 * kit's directory must carry its own name, so the name listed, offered and applied is always the same.
 */
export async function readKit(dir: string, expectedName?: string): Promise<Kit> {
  for (const path of [dir, join(dir, "kit.json"), join(dir, "skill")]) {
    if (await isLink(path)) {
      throw new Error(`${path} is a symbolic link; kits may hold only regular files and directories`);
    }
  }
  const problems: string[] = [];
  let meta: Partial<KitMeta>;
  try {
    const metaPath = join(dir, "kit.json");
    if ((await lstat(metaPath)).size > MAX_META_BYTES) {
      throw new Error(`larger than ${(MAX_META_BYTES / 1024).toString()} kB`);
    }
    const parsed: unknown = JSON.parse(await readFile(metaPath, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error("not a JSON object");
    }
    meta = parsed;
  } catch (error) {
    throw new Error(`${join(dir, "kit.json")} is missing or not valid (${(error as Error).message})`, {
      cause: error,
    });
  }
  const name = typeof meta.name === "string" ? meta.name : "";
  if (!isKitName(name)) {
    problems.push("kit.json needs a name of lowercase letters, digits and hyphens, 2 to 64 characters");
  } else if (expectedName !== undefined && name !== expectedName) {
    problems.push(`kit.json names the kit ${name}, but it is stored as ${expectedName}`);
  }
  const fields: Record<"description" | "summary", string> = { description: "", summary: "" };
  for (const [field, limit, need, unsafe] of [
    ["description", MAX_DESCRIPTION, "a one-line description", UNSAFE_IN_LINE],
    ["summary", MAX_SUMMARY, "a summary of what the kit contains and why", UNSAFE],
  ] as const) {
    const value = meta[field];
    if (typeof value !== "string" || value.trim() === "") {
      problems.push(`kit.json needs ${need}`);
    } else if (value.length > limit) {
      problems.push(`the ${field} is longer than ${limit.toString()} characters`);
    } else if (unsafe.test(value.replaceAll("\t", " "))) {
      problems.push(`the ${field} contains control or formatting characters`);
    } else {
      fields[field] = value.trim();
    }
  }
  const optional = (value: unknown): string | undefined =>
    typeof value === "string" && value.length <= 200 && !UNSAFE_IN_LINE.test(value) ? value : undefined;
  const source = optional(meta.source);
  const saved = optional(meta.saved);
  for (const [what, pattern] of SECRETS) {
    if (pattern.test(`${fields.description}\n${fields.summary}\n${source ?? ""}`)) {
      problems.push(`kit.json appears to contain ${what}; remove it before saving`);
    }
  }

  const skillDir = join(dir, "skill");
  let entries: { path: string; size: number }[] = [];
  let walked = false;
  try {
    entries = await walk(skillDir);
    walked = true;
  } catch (error) {
    problems.push(
      (error as NodeJS.ErrnoException).code === "ENOENT" ? "the kit has no skill directory" : (error as Error).message,
    );
  }
  const files: KitFile[] = [];
  const contents = new Map<string, string>();
  const hash = createHash("sha256");
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  for (const entry of [...entries].sort((a, b) => a.path.localeCompare(b.path))) {
    const rel = relative(skillDir, entry.path).split(sep).join("/");
    const bytes = await readFile(entry.path);
    files.push({ path: rel, size: bytes.length });
    hash.update(`${rel}\0${bytes.length.toString()}\0`).update(bytes);
    let text: string;
    try {
      text = decoder.decode(bytes);
    } catch {
      problems.push(`${rel} is not UTF-8 text; kits hold text only`);
      continue;
    }
    contents.set(rel, text);
    for (const [what, pattern] of SECRETS) {
      if (pattern.test(text)) {
        problems.push(`${rel} appears to contain ${what}; remove it before saving`);
      }
    }
    if (rel === "SKILL.md") {
      const front = frontMatter(text);
      if (front.name !== name) {
        problems.push(`SKILL.md front matter needs name: ${name}`);
      }
      if ((front.description ?? "") === "") {
        problems.push("SKILL.md front matter needs a description that says when to use the skill");
      }
    }
  }
  if (walked && !contents.has("SKILL.md")) {
    problems.push("the skill directory needs a SKILL.md");
  }
  if (problems.length > 0) {
    throw new Error(`the kit in ${dir} cannot be used:\n- ${problems.join("\n- ")}`);
  }
  hash.update(JSON.stringify([name, fields.description, fields.summary, source ?? null]));
  return {
    dir,
    files,
    contents,
    fingerprint: hash.digest("hex").slice(0, 12),
    meta: {
      name,
      ...fields,
      ...(source === undefined ? {} : { source }),
      ...(saved === undefined ? {} : { saved }),
    },
  };
}

/**
 * Kits found in a directory for `praxis kit import`: the directory itself if it is a kit, otherwise each
 * subdirectory that holds a kit.json. A team keeps its kits in a repository, one directory per kit, and
 * fetches a pinned commit of it with a tool such as ftch; praxis itself never fetches anything.
 */
export async function readKitCollection(
  dir: string,
): Promise<{ kits: Kit[]; broken: { name: string; error: string }[] }> {
  if (await exists(join(dir, "kit.json"))) {
    return { kits: [await readKit(dir)], broken: [] };
  }
  const kits: Kit[] = [];
  const broken: { name: string; error: string }[] = [];
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || !(await exists(join(dir, entry.name, "kit.json")))) {
      continue;
    }
    try {
      kits.push(await readKit(join(dir, entry.name), entry.name));
    } catch (error) {
      broken.push({ name: entry.name, error: (error as Error).message });
    }
  }
  if (kits.length === 0 && broken.length === 0) {
    throw new Error(`no kits in ${dir}: expected a kit.json there, or directories that each hold one`);
  }
  return { kits, broken };
}

/** Saved kits, sorted by name. Kits that fail their checks are reported separately rather than hidden. */
export async function listKits(ctx: Context): Promise<{ kits: Kit[]; broken: { name: string; error: string }[] }> {
  const kits: Kit[] = [];
  const broken: { name: string; error: string }[] = [];
  let names: string[];
  try {
    names = (await readdir(kitsDir(ctx), { withFileTypes: true }))
      .filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && isKitName(entry.name))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return { kits, broken };
  }
  for (const name of names) {
    try {
      kits.push(await readKit(join(kitsDir(ctx), name), name));
    } catch (error) {
      broken.push({ name, error: (error as Error).message });
    }
  }
  return { kits, broken };
}

export async function findKit(ctx: Context, name: string): Promise<Kit> {
  if (!isKitName(name)) {
    throw new Error(`"${name}" is not a kit name`);
  }
  try {
    await lstat(join(kitsDir(ctx), name));
  } catch {
    throw new Error(`no kit named ${name}; run \`praxis kit list\` to see your kits`);
  }
  return readKit(join(kitsDir(ctx), name), name);
}

async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}

/**
 * Save a draft the user approved, writing exactly the content that was checked and shown, so a draft changed
 * after approval never reaches the store. Replacing a saved kit needs `replace`; the old kit is kept until the
 * new one is in place.
 */
export async function saveKit(ctx: Context, approved: Kit, replace: boolean): Promise<string> {
  const target = join(kitsDir(ctx), approved.meta.name);
  const present = await exists(target);
  if (present && !replace) {
    throw new Error(`a kit named ${approved.meta.name} is already saved; pass --force to replace it`);
  }
  const suffix = process.pid.toString();
  const staging = `${target}.saving-${suffix}`;
  const previous = `${target}.replaced-${suffix}`;
  await rm(staging, { recursive: true, force: true });
  try {
    for (const [path, text] of approved.contents) {
      const file = join(staging, "skill", ...path.split("/"));
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, text, { flag: "wx" });
    }
    await writeFile(
      join(staging, "kit.json"),
      JSON.stringify({ ...approved.meta, saved: new Date().toISOString() }, null, 2) + "\n",
      { flag: "wx" },
    );
    if (present) {
      await rename(target, previous);
    }
    try {
      await rename(staging, target);
    } catch (error) {
      if (present) {
        await rename(previous, target);
      }
      throw error;
    }
    await rm(previous, { recursive: true, force: true });
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return target;
}

export async function removeKit(ctx: Context, kit: Kit): Promise<void> {
  if (dirname(resolve(kit.dir)) !== resolve(kitsDir(ctx)) || !isKitName(kit.meta.name)) {
    throw new Error(`${kit.dir} is not in the kit store`);
  }
  await rm(kit.dir, { recursive: true, force: true });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Read .praxis/kits.json whole, so apply changes only its own entry and keeps everything else a team put
 * there, such as `recommended`. A file that is not a JSON object is replaced only with `force`.
 */
async function readProjectRecord(path: string, force: boolean): Promise<Record<string, unknown>> {
  const text = await readIfPresent(path);
  if (text === undefined) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    parsed = undefined;
  }
  if (isRecord(parsed)) {
    return parsed;
  }
  if (force) {
    return {};
  }
  throw new Error(`${path} is not a JSON object; fix it, or rerun with --force to replace it`);
}

/** The files `apply` would write into a project, relative to it. */
export function applyTargets(kit: Kit): string[] {
  return PROJECT_SKILL_DIRS.flatMap((base) =>
    kit.files.map((file) => join(base, kit.meta.name, ...file.path.split("/"))),
  );
}

async function readIfPresent(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

/**
 * Copy a kit's skill into a project and record it in .praxis/kits.json. Existing files that differ from the
 * kit are reported, and left alone unless `force` is set, so a kit never silently overwrites a project's own
 * skill. Nothing is written when any target is a conflict or passes through a link.
 */
export async function applyKit(
  kit: Kit,
  project: string,
  force: boolean,
): Promise<{ written: string[]; conflicts: string[] }> {
  const root = await realpath(resolve(project));
  const written: string[] = [];
  const conflicts: string[] = [];
  const planned: [string, string][] = [];
  const record = join(root, ".praxis", "kits.json");
  await assertInside(root, record);
  for (const base of PROJECT_SKILL_DIRS) {
    for (const [path, text] of kit.contents) {
      const target = join(root, base, kit.meta.name, ...path.split("/"));
      await assertInside(root, target);
      const current = await readIfPresent(target);
      if (current !== undefined && current !== text && !force) {
        conflicts.push(relative(root, target));
      } else {
        planned.push([target, text]);
      }
    }
  }
  if (conflicts.length > 0) {
    return { written, conflicts };
  }
  const existing = await readProjectRecord(record, force);
  for (const [target, text] of planned) {
    await writeFileAtomic(target, text);
    written.push(relative(root, target));
  }
  const updated = {
    ...existing,
    applied: {
      ...(isRecord(existing.applied) ? existing.applied : {}),
      [kit.meta.name]: {
        ...(kit.meta.saved === undefined ? {} : { saved: kit.meta.saved }),
        files: written.map((path) => path.split(sep).join("/")),
      },
    },
  };
  await writeFileAtomic(record, JSON.stringify(updated, null, 2) + "\n");
  return { written, conflicts };
}

/** Existing project files `apply` would replace, so the prompt can name them before the user answers. */
export async function changedTargets(kit: Kit, project: string): Promise<string[]> {
  const root = resolve(project);
  const changed: string[] = [];
  for (const base of PROJECT_SKILL_DIRS) {
    for (const [path, text] of kit.contents) {
      const target = join(root, base, kit.meta.name, ...path.split("/"));
      const current = await readIfPresent(target).catch(() => undefined);
      if (current !== undefined && current !== text) {
        changed.push(relative(root, target));
      }
    }
  }
  return changed;
}

/** Stop the session-start kit offer for one project. */
export async function skipProject(ctx: Context, root: string): Promise<void> {
  const path = join(ctx.stateDir, "kit-skips.json");
  let projects: string[] = [];
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as { projects?: unknown };
    projects = Array.isArray(parsed.projects) ? parsed.projects.filter((p): p is string => typeof p === "string") : [];
  } catch {
    // No skips recorded yet.
  }
  const key = projectKey(root);
  if (!projects.includes(key)) {
    projects.push(key);
  }
  await writeFileAtomic(path, JSON.stringify({ projects: projects.sort() }, null, 2) + "\n");
}

/** The repository root containing `start`, or `start` itself outside a repository. */
export async function projectRoot(start: string): Promise<string> {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    if (await exists(join(dir, ".git"))) {
      return dir;
    }
    if (dirname(dir) === dir) {
      return resolve(start);
    }
  }
}
