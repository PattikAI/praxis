import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

import { normalizeNewlines, parseFrontmatter } from "./text.ts";

export interface SkillFile {
  /** Path relative to the skill directory, with forward slashes. */
  readonly path: string;
  readonly content: string;
}

export interface Skill {
  readonly name: string;
  readonly files: readonly SkillFile[];
}

export interface AgentSpec {
  readonly name: string;
  readonly description: string;
  readonly body: string;
}

export interface Standard {
  /** The installer's version, recorded in each managed block. */
  readonly version: string;
  /** The standard's own version, which changes only when its rules do. */
  readonly standardVersion: string;
  readonly core: string;
  readonly skills: readonly Skill[];
  readonly agents: readonly AgentSpec[];
}

const SKILL_NAME = /^[a-z0-9](?:[a-z0-9]|-(?!-))*[a-z0-9]$/;

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

async function readText(path: string): Promise<string> {
  return normalizeNewlines(await readFile(path, "utf8"));
}

async function loadSkills(root: string): Promise<Skill[]> {
  const dirs = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory());
  const skills: Skill[] = [];
  for (const dir of dirs.sort((a, b) => a.name.localeCompare(b.name))) {
    const skillDir = join(root, dir.name);
    const files: SkillFile[] = [];
    for (const file of await listFiles(skillDir)) {
      files.push({ path: relative(skillDir, file).split(sep).join("/"), content: await readText(file) });
    }
    const manifest = files.find((file) => file.path === "SKILL.md");
    if (manifest === undefined) {
      throw new Error(`skill ${dir.name} has no SKILL.md`);
    }
    const { fields } = parseFrontmatter(manifest.content, `${dir.name}/SKILL.md`);
    const description = fields.description ?? "";
    if (fields.name !== dir.name || !SKILL_NAME.test(dir.name) || dir.name.length > 64) {
      throw new Error(`skill ${dir.name}: name must match its directory and the Agent Skills naming rules`);
    }
    if (description.length === 0 || description.length > 1024) {
      throw new Error(`skill ${dir.name}: description must be 1-1024 characters`);
    }
    skills.push({ name: dir.name, files });
  }
  return skills;
}

async function loadAgents(root: string): Promise<AgentSpec[]> {
  const agents: AgentSpec[] = [];
  for (const file of await listFiles(root)) {
    const { fields, body } = parseFrontmatter(await readText(file), file);
    if (fields.name === undefined || fields.description === undefined) {
      throw new Error(`${file}: agents need a name and a description`);
    }
    agents.push({ name: fields.name, description: fields.description, body: body.trimStart() });
  }
  return agents;
}

/** Load the standard shipped in the package: the core text, skills and reviewer agents. */
export async function loadStandard(packageRoot: string): Promise<Standard> {
  const manifest = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8")) as { version: string };
  const root = join(packageRoot, "standard");
  const standard = JSON.parse(await readFile(join(root, "standard.json"), "utf8")) as { version: string };
  return {
    version: manifest.version,
    standardVersion: standard.version,
    core: await readText(join(root, "core.md")),
    skills: await loadSkills(join(root, "skills")),
    agents: await loadAgents(join(root, "agents")),
  };
}
