import { constants } from "node:fs";
import { copyFile, lstat, readdir, readFile, readlink, realpath, rm, rmdir, unlink } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

import { blockSeparator, hasBlock, removeBlock, upsertBlock } from "./block.ts";
import { renderAgent } from "./render.ts";
import type { Standard } from "./standard.ts";
import { assertInside, emptyState, type InstallState, saveState, writeFileAtomic } from "./state.ts";
import { normalizeNewlines, sha256 } from "./text.ts";
import { type Context, TOOLS, type ToolId } from "./tools.ts";

export type Status = "create" | "update" | "unchanged" | "conflict";

export interface Operation {
  readonly kind: "file" | "block";
  readonly owner: ToolId | "project";
  readonly path: string;
  /** For files, the full content; for blocks, the full file text after the block is applied. */
  readonly content: string;
  readonly status: Status;
  readonly reason?: string;
  /** False for conflicts that `--force` must not override, such as files praxis cannot read safely. */
  readonly forceable?: boolean;
  /** For blocks appended to a file: the separator inserted before the block, removed again on uninstall. */
  readonly separator?: string;
}

export interface InstallOptions {
  readonly tools: readonly ToolId[];
  readonly reviewerModels: Readonly<Partial<Record<ToolId, string>>>;
  /** Install the core block into this project directory instead of user-level files. */
  readonly project?: string;
}

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export type Existing = { readonly text: string } | { readonly unreadable: true } | undefined;

/** Read a file as UTF-8, keeping every byte; report files in other encodings instead of decoding them lossily. */
export async function readExisting(path: string): Promise<Existing> {
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
  // NUL bytes mean UTF-16 or binary data, which can also happen to be valid UTF-8 byte by byte.
  if (bytes.includes(0)) {
    return { unreadable: true };
  }
  try {
    return { text: UTF8.decode(bytes) };
  } catch {
    return { unreadable: true };
  }
}

export const NOT_UTF8 = "is not UTF-8 text, so praxis will not edit it; convert it to UTF-8 first";

async function fileOperation(state: InstallState, owner: ToolId, path: string, content: string): Promise<Operation> {
  const current = await readExisting(path);
  const recorded = state.files[path];
  if (current === undefined) {
    return { kind: "file", owner, path, content, status: "create" };
  }
  if ("unreadable" in current) {
    return { kind: "file", owner, path, content, status: "conflict", reason: NOT_UTF8, forceable: false };
  }
  const text = normalizeNewlines(current.text);
  if (text === content) {
    return { kind: "file", owner, path, content, status: "unchanged" };
  }
  if (recorded?.sha256 === sha256(text)) {
    return { kind: "file", owner, path, content, status: "update" };
  }
  const reason =
    recorded === undefined ? "exists and is not managed by praxis" : "was edited after praxis installed it";
  return { kind: "file", owner, path, content, status: "conflict", reason };
}

async function blockOperation(
  owner: ToolId | "project",
  path: string,
  core: string,
  version: string,
): Promise<Operation> {
  const current = await readExisting(path);
  if (current !== undefined && "unreadable" in current) {
    return { kind: "block", owner, path, content: "", status: "conflict", reason: NOT_UTF8, forceable: false };
  }
  const updated = upsertBlock(current?.text, core, version, path);
  if (current === undefined) {
    return { kind: "block", owner, path, content: updated, status: "create" };
  }
  const separator = hasBlock(current.text) ? undefined : blockSeparator(current.text);
  const status: Status = current.text === updated ? "unchanged" : "update";
  return { kind: "block", owner, path, content: updated, status, ...(separator === undefined ? {} : { separator }) };
}

async function samePath(a: string, b: string): Promise<boolean> {
  try {
    return (await realpath(a)) === (await realpath(b));
  } catch {
    return false;
  }
}

/** Work out every change an install would make, without touching the file system. */
export async function planInstall(
  ctx: Context,
  standard: Standard,
  state: InstallState,
  options: InstallOptions,
): Promise<Operation[]> {
  const operations = new Map<string, Operation>();
  const add = (operation: Operation): void => {
    operations.set(operation.path, operation);
  };

  if (options.project !== undefined) {
    const root = resolve(options.project);
    const agents = join(root, "AGENTS.md");
    const claude = join(root, "CLAUDE.md");
    await assertInside(root, agents);
    add(await blockOperation("project", agents, standard.core, standard.version));
    // Claude Code reads AGENTS.md only when there is no CLAUDE.md, so an existing CLAUDE.md imports it. A
    // CLAUDE.md linked to AGENTS.md is left alone. Any other link is refused before it is read, since it could
    // point at a device or a pipe that never ends.
    const claudeIsLink = (await lstat(claude).catch(() => undefined))?.isSymbolicLink() === true;
    const linksToAgents =
      claudeIsLink && (resolve(root, await readlink(claude)) === agents || (await samePath(claude, agents)));
    if (claudeIsLink && !linksToAgents) {
      await assertInside(root, claude);
    }
    if (!claudeIsLink && (await readExisting(claude)) !== undefined) {
      await assertInside(root, claude);
      add(await blockOperation("project", claude, "@AGENTS.md", standard.version));
    }
    return [...operations.values()];
  }

  for (const id of options.tools) {
    const tool = TOOLS[id];
    const instructions = tool.instructions(ctx);
    if (instructions !== undefined) {
      add(await blockOperation(id, resolve(instructions), standard.core, standard.version));
    }
    for (const skill of standard.skills) {
      for (const file of skill.files) {
        const path = resolve(tool.skillsDir(ctx), skill.name, ...file.path.split("/"));
        if (!operations.has(path)) {
          add(await fileOperation(state, id, path, file.content));
        }
      }
    }
    const agentsDir = tool.agentsDir?.(ctx);
    if (agentsDir !== undefined) {
      for (const agent of standard.agents) {
        const path = resolve(agentsDir, agent.name + tool.agentExtension);
        add(await fileOperation(state, id, path, renderAgent(id, agent, options.reviewerModels[id])));
      }
    }
  }
  return [...operations.values()];
}

export interface ApplyResult {
  readonly written: number;
  readonly skipped: readonly Operation[];
  readonly backups: readonly string[];
}

/** Copy `path` to the first free `<path>.praxis-backup[-n]`, never overwriting an earlier backup. */
async function backUp(path: string): Promise<string> {
  for (let attempt = 0; ; attempt += 1) {
    const backup = `${path}.praxis-backup${attempt === 0 ? "" : `-${attempt.toString()}`}`;
    try {
      await copyFile(path, backup, constants.COPYFILE_EXCL);
      return backup;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
    }
  }
}

/**
 * Apply a plan. Conflicts are skipped unless `force`, in which case the old file is kept as a backup.
 *
 * The state is saved after every operation, so an interrupted install still knows what it owns.
 */
export async function applyInstall(
  ctx: Context,
  standard: Standard,
  existing: InstallState | undefined,
  operations: readonly Operation[],
  force: boolean,
): Promise<ApplyResult> {
  const state = existing ?? emptyState(standard.version);
  state.version = standard.version;
  const skipped: Operation[] = [];
  const backups: string[] = [];
  let written = 0;

  for (const operation of operations) {
    if (operation.status === "conflict" && (!force || operation.forceable === false)) {
      skipped.push(operation);
      continue;
    }
    if (operation.status === "conflict") {
      backups.push(await backUp(operation.path));
    }
    if (operation.kind === "block") {
      // Record the block before writing it: if the write is interrupted, uninstall still knows the separator
      // and whether praxis created the file, and a missing block makes removal a no-op.
      const previous = state.blocks[operation.path];
      const separator = previous?.separator ?? operation.separator;
      state.blocks[operation.path] = {
        created: previous?.created ?? operation.status === "create",
        ...(separator === undefined ? {} : { separator }),
      };
      await saveState(ctx, state);
    }
    if (operation.status !== "unchanged") {
      await writeFileAtomic(operation.path, operation.content);
      written += 1;
    }
    if (operation.kind === "file") {
      // Recorded after the write; a file left byte-identical by an interrupted install is adopted next time.
      state.files[operation.path] = { sha256: sha256(normalizeNewlines(operation.content)) };
      await saveState(ctx, state);
    }
  }
  await saveState(ctx, state);
  return { written, skipped, backups };
}

export interface UninstallResult {
  readonly removed: readonly string[];
  readonly kept: readonly { path: string; reason: string }[];
}

async function removeEmptyParents(path: string, stopAt: ReadonlySet<string>): Promise<void> {
  let dir = dirname(path);
  while (!stopAt.has(dir) && dirname(dir) !== dir) {
    if ((await readdir(dir)).length > 0) {
      return;
    }
    await rmdir(dir);
    dir = dirname(dir);
  }
}

/**
 * Remove everything recorded in the state, except files the user has edited since.
 *
 * `failedHooks` names tools whose hook registration could not be removed. Those registrations still run the
 * hook scripts, and some tools block every action when a hook is missing, so the scripts stay, and the state
 * keeps just enough to remove them with a later `praxis uninstall`.
 */
export async function uninstall(
  ctx: Context,
  state: InstallState,
  failedHooks: readonly { readonly tool: string }[] = [],
): Promise<UninstallResult> {
  const removed: string[] = [];
  const kept: { path: string; reason: string }[] = [];
  const hooksDir = resolve(ctx.stateDir, "hooks");
  const retained: InstallState = { version: state.version, files: {}, blocks: {}, hooks: {} };
  for (const { tool } of failedHooks) {
    const registration = state.hooks?.[tool];
    if (registration !== undefined) {
      retained.hooks = { ...retained.hooks, [tool]: registration };
    }
  }
  const keepScripts = Object.keys(retained.hooks ?? {}).length > 0;
  const stopAt = new Set<string>([resolve(ctx.stateDir), resolve(ctx.home)]);
  for (const tool of Object.values(TOOLS)) {
    stopAt.add(resolve(tool.skillsDir(ctx)));
    const agentsDir = tool.agentsDir?.(ctx);
    if (agentsDir !== undefined) {
      stopAt.add(resolve(agentsDir));
    }
    stopAt.add(resolve(tool.configDir(ctx)));
  }

  for (const [path, entry] of Object.entries(state.files)) {
    if (keepScripts && resolve(path).startsWith(hooksDir + sep)) {
      retained.files[path] = entry;
      continue;
    }
    const recorded = entry.sha256;
    const current = await readExisting(path);
    if (current === undefined) {
      continue;
    }
    if ("unreadable" in current || sha256(normalizeNewlines(current.text)) !== recorded) {
      kept.push({ path, reason: "edited after install" });
      continue;
    }
    await unlink(path);
    removed.push(path);
    await removeEmptyParents(path, stopAt);
  }

  for (const [path, { created, separator }] of Object.entries(state.blocks)) {
    const current = await readExisting(path);
    if (current === undefined) {
      continue;
    }
    if ("unreadable" in current) {
      kept.push({ path, reason: "no longer UTF-8 text; remove the praxis block by hand" });
      continue;
    }
    const remaining = removeBlock(current.text, separator, path);
    if (remaining === "" && created) {
      await unlink(path);
    } else if (remaining !== current.text) {
      await writeFileAtomic(path, remaining);
    }
    removed.push(path);
  }

  await rm(join(ctx.stateDir, "gate"), { recursive: true, force: true });
  await rm(join(ctx.stateDir, "trust.json"), { force: true });
  if (keepScripts) {
    await saveState(ctx, retained);
  } else {
    await unlink(join(ctx.stateDir, "state.json"));
  }
  return { removed, kept };
}
