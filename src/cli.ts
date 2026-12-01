#!/usr/bin/env node
import { existsSync } from "node:fs";
import { readFile, readdir, rmdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { detectTools, doctor } from "./doctor.ts";
import {
  type Checks,
  hookNotes,
  installHooks,
  isHookTool,
  readChecks,
  registrationPath,
  trustRepository,
  uninstallHooks,
} from "./hooks.ts";
import {
  applyKit,
  applyTargets,
  changedTargets,
  findKit,
  type Kit,
  listKits,
  projectRoot,
  readKit,
  readKitCollection,
  removeKit,
  saveKit,
  skipProject,
} from "./kits.ts";
import { applyInstall, type Operation, planInstall, uninstall } from "./plan.ts";
import { CATEGORY_LABELS, clearLog, logDir, readEvents, summarise } from "./report.ts";
import { loadStandard } from "./standard.ts";
import { emptyState, type InstallState, loadState, withLock } from "./state.ts";
import { type Context, isToolId, parseReviewerModels, setting, TOOL_IDS, TOOLS, type ToolId } from "./tools.ts";
import { confirm, plural, safeText, tidyPath, Ui } from "./ui.ts";

function help(ui: Ui, version: string, standardVersion: string): string {
  const head = (text: string): string => ui.paint("bold", text);
  const rows = (pairs: readonly (readonly [string, string])[]): string =>
    pairs.map(([key, value]) => `  ${ui.paint("green", key.padEnd(22))} ${value}`).join("\n");
  return `${head("praxis")} ${ui.paint("dim", `${version} · standard ${standardVersion}`)}  a standard of practice for AI coding agents

${head("Usage")}
  praxis <command> [options]

${head("Commands")}
${rows([
  ["plan", "Show what install would change, without changing anything"],
  ["install", "Install the standard, skills and reviewer agents for your agent tools"],
  ["uninstall", "Remove everything praxis installed, except files you have edited"],
  ["doctor", "Check the installation and the environment"],
  ["trust [dir]", "Let the stop gate run <dir>/.praxis/checks.json (asks you first)"],
  ["report", "Summarise what the guard and stop gate did (--days N, --json)"],
  ["version", "Print the version"],
])}

${head("Kits")}  ${ui.paint("dim", "reusable practice from earlier projects, added only when you ask")}
${rows([
  ["kit list", "Show your saved kits"],
  ["kit show <name>", "Show what a kit contains and why"],
  ["kit save <draft>", "Save a kit an agent drafted in .praxis/kit-drafts/<name> (asks you first)"],
  ["kit apply <name>", "Add a kit to this project's skills (asks you first)"],
  ["kit remove <name>", "Delete a saved kit (asks you first)"],
  ["kit import <dir>", "Save every kit in a directory, such as your team's kit repository (asks you first)"],
  ["kit skip", "Stop offering kits in this project"],
])}

${head("Options")}
${rows([
  ["--tools <list>", `Comma-separated: ${TOOL_IDS.join(", ")}, or detected (default)`],
  ["--project <dir>", "Put the standard into a project's AGENTS.md instead of user-level files"],
  ["--reviewer-model <t=m>", "Pin a tool's reviewer agents to a model, e.g. claude=opus (repeatable)"],
  ["--hooks", "Also install the guard, stop gate and kit offer for every selected tool"],
  ["--force", "Replace conflicting files, keeping the old one as <file>.praxis-backup"],
])}

${head("Environment")}
  PRAXIS_HOME (default ~/.praxis), CLAUDE_CONFIG_DIR, CODEX_HOME, COPILOT_HOME, XDG_CONFIG_HOME, HERMES_HOME.
  NO_COLOR turns off colour; PRAXIS_ASCII uses plain ASCII symbols.
`;
}

/** The installed package's root: the nearest directory above this file that holds the standard. */
function findPackageRoot(): string {
  for (let dir = dirname(fileURLToPath(import.meta.url)); ; dir = dirname(dir)) {
    if (existsSync(join(dir, "standard", "core.md")) && existsSync(join(dir, "package.json"))) {
      return dir;
    }
    if (dirname(dir) === dir) {
      throw new Error("cannot find the praxis package files; reinstall praxis");
    }
  }
}

function context(): Context {
  const home = homedir();
  return {
    home,
    env: process.env,
    packageRoot: findPackageRoot(),
    // Absolute, because hook registrations and the guard compare against this path from other directories.
    stateDir: resolve(setting(process.env, "PRAXIS_HOME") ?? join(home, ".praxis")),
  };
}

async function packageVersion(ctx: Context): Promise<string> {
  const manifest = JSON.parse(await readFile(join(ctx.packageRoot, "package.json"), "utf8")) as { version: string };
  return manifest.version;
}

async function selectTools(ctx: Context, value: string | undefined): Promise<ToolId[]> {
  if (value === undefined || value === "detected") {
    const detected = await detectTools(ctx);
    if (detected.length === 0) {
      throw new Error(`no agent tools detected; choose some with --tools (${TOOL_IDS.join(", ")})`);
    }
    return detected;
  }
  const tools = value.split(",").map((item) => item.trim());
  const unknown = tools.filter((tool) => !isToolId(tool));
  if (unknown.length > 0) {
    throw new Error(`unknown tools: ${unknown.join(", ")}; choose from ${TOOL_IDS.join(", ")}`);
  }
  return tools as ToolId[];
}

/** Print the plan grouped by tool. Unchanged files are counted rather than listed. */
function printPlan(ui: Ui, ctx: Context, operations: readonly Operation[]): { changes: number; conflicts: number } {
  const groups = new Map<string, Operation[]>();
  for (const operation of operations) {
    const label = operation.owner === "project" ? "Project" : TOOLS[operation.owner].name;
    groups.set(label, [...(groups.get(label) ?? []), operation]);
  }
  const symbols = { create: ["green", "+"], update: ["yellow", "~"], conflict: ["yellow", "!"] } as const;
  for (const [label, items] of groups) {
    const lines: string[] = [];
    // Skills and agents are listed as one line per directory; blocks and conflicts each get their own line.
    const clusters = new Map<string, { status: "create" | "update"; names: string[] }>();
    for (const op of items) {
      if (op.status === "unchanged") {
        continue;
      }
      const path = tidyPath(op.path, ctx.home);
      const skill = /^(.*\/skills)\/([^/]+)\/SKILL\.md$/.exec(path);
      const agent = /^(.*\/agents)\/([^/]+?)(?:\.agent)?\.(?:md|toml)$/.exec(path);
      const cluster = skill ?? agent;
      if (op.status !== "conflict" && op.kind === "file" && cluster?.[1] !== undefined && cluster[2] !== undefined) {
        const key = `${op.status} ${cluster[1]}`;
        const entry = clusters.get(key) ?? { status: op.status, names: [] };
        entry.names.push(cluster[2]);
        clusters.set(key, entry);
        continue;
      }
      const [style, symbol] = symbols[op.status];
      const what = op.kind === "block" ? ui.paint("dim", "  standard block") : "";
      const why = op.reason === undefined ? "" : ui.paint("yellow", `  ${op.reason}`);
      lines.push(`${ui.paint(style, symbol)} ${path}${what}${why}`);
    }
    for (const [key, { status, names }] of clusters) {
      const [style, symbol] = symbols[status];
      const dir = key.slice(key.indexOf(" ") + 1);
      const kind = dir.endsWith("/skills") ? "skill" : "agent";
      lines.push(`${ui.paint(style, symbol)} ${dir}/  ${ui.paint("dim", plural(names.length, kind))}`);
    }
    const unchanged = items.filter((op) => op.status === "unchanged").length;
    if (unchanged > 0) {
      lines.push(ui.paint("dim", `${plural(unchanged, "file")} already up to date`));
    }
    ui.step(label, lines);
  }
  return {
    changes: operations.filter((op) => op.status === "create" || op.status === "update").length,
    conflicts: operations.filter((op) => op.status === "conflict").length,
  };
}

async function removeIfEmpty(dir: string): Promise<void> {
  try {
    if ((await readdir(dir)).length === 0) {
      await rmdir(dir);
    }
  } catch {
    // Already gone, or not empty: nothing to tidy.
  }
}

const interactive = (): boolean => process.stdin.isTTY && process.stdout.isTTY;

/** Ask before an action only the user may take; without a terminal, explain and refuse. */
async function approve(ui: Ui, action: string, question: string): Promise<boolean> {
  if (!interactive()) {
    ui.outro(`${action} needs you at an interactive terminal, so that an agent cannot do it on its own.`, "error");
    return false;
  }
  const yes = await confirm(ui, question);
  ui.gap();
  if (!yes) {
    ui.outro("Nothing changed.");
  }
  return yes;
}

/** How much of each kit file to show before asking: the skill in full up to a limit, other files in part. */
const PREVIEW_SKILL_LINES = 150;
const PREVIEW_FILE_LINES = 25;
const PREVIEW_WIDTH = 160;

function describeKit(ui: Ui, kit: Kit, preview = false): string[] {
  const size = kit.files.reduce((sum, file) => sum + file.size, 0);
  const lines = [
    ui.paint("bold", kit.meta.description),
    "",
    ...kit.meta.summary.split("\n"),
    "",
    ...ui.table([
      ["files", kit.files.map((file) => `${file.path} (${(file.size / 1024).toFixed(1)} kB)`).join(", ")],
      ["size", `${(size / 1024).toFixed(1)} kB`],
      ["fingerprint", kit.fingerprint],
      ...(kit.meta.source === undefined ? [] : [["from", kit.meta.source] as const]),
      ...(kit.meta.saved === undefined ? [] : [["saved", kit.meta.saved.slice(0, 10)] as const]),
    ]),
  ];
  if (preview) {
    // The summary was written by whoever made the kit; the files are what future agents will read, so every
    // file is shown, the skill itself in full up to a limit.
    const order = [...kit.contents.keys()].sort((a, b) => Number(b === "SKILL.md") - Number(a === "SKILL.md"));
    for (const path of order) {
      const body = (kit.contents.get(path) ?? "").split(/\r?\n/);
      const limit = path === "SKILL.md" ? PREVIEW_SKILL_LINES : PREVIEW_FILE_LINES;
      lines.push("", ui.paint("dim", `${path}${path === "SKILL.md" ? ", the instructions agents will follow" : ""}:`));
      lines.push(
        ...body.slice(0, limit).map((line) => {
          const shown = safeText(line);
          return ui.paint("dim", "│ ") + (shown.length > PREVIEW_WIDTH ? `${shown.slice(0, PREVIEW_WIDTH)}…` : shown);
        }),
      );
      if (body.length > limit) {
        lines.push(
          ui.paint(
            "yellow",
            `… ${(body.length - limit).toString()} more lines not shown; read ${tidyPath(join(kit.dir, "skill", path))} before you approve`,
          ),
        );
      }
    }
  }
  return lines;
}

async function kitCommand(
  ui: Ui,
  ctx: Context,
  args: readonly string[],
  force: boolean,
  project: string | undefined,
): Promise<number> {
  const [action = "list", name] = args;
  const required = (usage: string): string => {
    if (name === undefined) {
      throw new Error(`usage: praxis kit ${usage}`);
    }
    return name;
  };
  switch (action) {
    case "list": {
      const { kits, broken } = await listKits(ctx);
      if (kits.length === 0 && broken.length === 0) {
        ui.outro("No kits saved yet. Ask your agent to capture one with the praxis-capture skill.");
        return 0;
      }
      const width = Math.max(0, ...kits.map((kit) => kit.meta.name.length));
      ui.step(
        `${plural(kits.length, "kit")} in ${tidyPath(join(ctx.stateDir, "kits"), ctx.home)}`,
        kits.map((kit) => `${ui.paint("green", kit.meta.name.padEnd(width))}  ${kit.meta.description}`),
      );
      for (const item of broken) {
        ui.item("warn", `${item.name} cannot be read`, item.error.split("\n")[1] ?? "");
      }
      ui.outro(`Run ${ui.paint("bold", "praxis kit show <name>")} for details.`);
      return 0;
    }
    case "show": {
      const kit = await findKit(ctx, required("show <name>"));
      ui.step(kit.meta.name, describeKit(ui, kit), true);
      ui.outro(`Add it to a project with ${ui.paint("bold", `praxis kit apply ${kit.meta.name}`)}.`);
      return 0;
    }
    case "save": {
      const draft = await readKit(resolve(required("save .praxis/kit-drafts/<name>")));
      const replacing = (await listKits(ctx)).kits.some((kit) => kit.meta.name === draft.meta.name);
      ui.step(`Save kit ${draft.meta.name}`, describeKit(ui, draft, true), true);
      if (replacing && !force) {
        ui.outro(`A kit named ${draft.meta.name} is already saved. Pass --force to replace it.`, "warn");
        return 2;
      }
      if (replacing) {
        ui.item("warn", `This replaces your saved kit ${draft.meta.name}.`);
        ui.gap();
      }
      if (!(await approve(ui, "Saving a kit", "Save it to your kits?"))) {
        return 1;
      }
      const saved = await saveKit(ctx, draft, force);
      ui.outro(`Saved ${draft.meta.name} to ${tidyPath(saved, ctx.home)}. You can delete the draft.`, "ok");
      return 0;
    }
    case "apply": {
      const kit = await findKit(ctx, required("apply <name>"));
      const root = await projectRoot(project ?? ".");
      ui.step(
        `Apply kit ${kit.meta.name} to ${tidyPath(root, ctx.home)}`,
        [
          ...describeKit(ui, kit, true),
          "",
          ...applyTargets(kit).map((path) => `${ui.paint("green", "+")} ${path.replaceAll("\\", "/")}`),
        ],
        true,
      );
      const changed = await changedTargets(kit, root);
      if (changed.length > 0) {
        for (const path of changed) {
          ui.item(
            force ? "warn" : "skip",
            path.replaceAll("\\", "/"),
            force ? "will be replaced" : "differs from the kit",
          );
        }
        ui.gap();
        if (!force) {
          ui.outro("Nothing written: these files exist with other content. --force replaces them.", "warn");
          return 2;
        }
      }
      if (!(await approve(ui, "Applying a kit", "Apply it?"))) {
        return 1;
      }
      const result = await applyKit(kit, root, force);
      if (result.conflicts.length > 0) {
        for (const path of result.conflicts) {
          ui.item("skip", path.replaceAll("\\", "/"), "differs from the kit");
        }
        ui.outro("Nothing written: these files exist with other content. --force replaces them.", "warn");
        return 2;
      }
      ui.outro(`Applied ${kit.meta.name}. Commit .claude/skills and .agents/skills to share it.`, "ok");
      return 0;
    }
    case "import": {
      const source = resolve(required("import <directory>"));
      const { kits: incoming, broken } = await readKitCollection(source);
      const saved = new Map((await listKits(ctx)).kits.map((kit) => [kit.meta.name, kit.fingerprint]));
      const added = incoming.filter((kit) => !saved.has(kit.meta.name));
      const replaced = incoming.filter(
        (kit) => saved.has(kit.meta.name) && saved.get(kit.meta.name) !== kit.fingerprint,
      );
      for (const kit of incoming) {
        const before = saved.get(kit.meta.name);
        if (before === kit.fingerprint) {
          ui.item("ok", kit.meta.name, "unchanged");
          continue;
        }
        const status = before === undefined ? "new" : `replaces your saved version ${before}`;
        ui.step(`${kit.meta.name}  ${ui.paint("dim", status)}`, describeKit(ui, kit, true), true);
      }
      for (const item of broken) {
        ui.item("warn", `${item.name} skipped`, item.error.split("\n")[1]?.replace(/^- /, "") ?? "");
      }
      if (added.length === 0 && replaced.length === 0) {
        ui.gap();
        ui.outro("Nothing to import: your saved kits already match.", "ok");
        return 0;
      }
      // New kits and replacements are approved separately, so a familiar name cannot slip in changed content.
      const accepted: Kit[] = [];
      if (added.length > 0) {
        const names = added.map((kit) => kit.meta.name).join(", ");
        if (!(await approve(ui, "Importing kits", `Save ${plural(added.length, "new kit")} (${names})?`))) {
          return 1;
        }
        accepted.push(...added);
      }
      if (replaced.length > 0) {
        const names = replaced.map((kit) => kit.meta.name).join(", ");
        if (await approve(ui, "Importing kits", `Replace your saved ${plural(replaced.length, "kit")} (${names})?`)) {
          accepted.push(...replaced);
        } else if (accepted.length === 0) {
          return 1;
        }
      }
      for (const kit of accepted) {
        await saveKit(ctx, kit, true);
      }
      ui.outro(`Imported ${accepted.map((kit) => kit.meta.name).join(", ")}.`, "ok");
      return broken.length > 0 ? 2 : 0;
    }
    case "remove": {
      const kit = await findKit(ctx, required("remove <name>"));
      ui.step(
        `Delete kit ${kit.meta.name}`,
        [kit.meta.description, ui.paint("dim", "Projects it was applied to keep their copy.")],
        true,
      );
      if (!(await approve(ui, "Removing a kit", "Delete it?"))) {
        return 1;
      }
      await removeKit(ctx, kit);
      ui.outro(`Deleted ${kit.meta.name}.`, "ok");
      return 0;
    }
    case "skip": {
      const root = await projectRoot(project ?? ".");
      ui.step(`Stop offering kits in ${tidyPath(root, ctx.home)}`, [], true);
      if (!(await approve(ui, "Skipping kits", "Stop offering kits here?"))) {
        return 1;
      }
      await skipProject(ctx, root);
      ui.outro(`Kits will no longer be offered in ${tidyPath(root, ctx.home)}.`, "ok");
      return 0;
    }
    default:
      throw new Error(`unknown kit command "${action}"; run \`praxis help\``);
  }
}

async function install(
  ui: Ui,
  ctx: Context,
  version: string,
  command: "plan" | "install",
  values: Options,
): Promise<number> {
  const standard = await loadStandard(ctx.packageRoot);
  const reviewerModels = parseReviewerModels(values["reviewer-model"] ?? []);
  const project = values.project;
  const tools = project === undefined ? await selectTools(ctx, values.tools) : [];
  const hookTools = values.hooks ? tools.filter(isHookTool) : [];
  if (values.hooks && (project !== undefined || hookTools.length === 0)) {
    throw new Error("--hooks installs user-level hooks, so it cannot be combined with --project");
  }
  const prepare = async (): Promise<Operation[]> => {
    const state = await loadState(ctx);
    return planInstall(ctx, standard, state ?? emptyState(standard.version), {
      tools,
      reviewerModels,
      ...(project === undefined ? {} : { project }),
    });
  };
  ui.intro("praxis", `${version} · ${command}`);
  if (project === undefined) {
    ui.step(`For ${tools.map((id) => TOOLS[id].name).join(", ")}`);
  }
  const hookLines = hookTools.map(
    (tool) =>
      `${ui.paint("yellow", "~")} ${tidyPath(registrationPath(ctx, tool), ctx.home)}  ${ui.paint("dim", "guard, stop gate, kit offer")}`,
  );
  if (command === "plan") {
    const { changes, conflicts } = printPlan(ui, ctx, await prepare());
    if (hookTools.length > 0) {
      ui.step("Hooks", hookLines);
    }
    ui.outro(
      `${plural(changes, "change")}${conflicts > 0 ? `, ${plural(conflicts, "conflict")}` : ""}. ` +
        `Run ${ui.paint("bold", "praxis install")} with the same options to apply.`,
    );
    return 0;
  }
  return withLock(ctx, async () => {
    const operations = await prepare();
    printPlan(ui, ctx, operations);
    const result = await ui.task(
      "Writing files",
      (done) => `Wrote ${plural(done.written, "file")}`,
      async () => applyInstall(ctx, standard, await loadState(ctx), operations, values.force),
    );
    for (const backup of result.backups) {
      ui.item("info", `kept the previous version as ${tidyPath(backup, ctx.home)}`);
    }
    for (const skipped of result.skipped) {
      ui.item("skip", tidyPath(skipped.path, ctx.home), `${skipped.reason ?? "conflict"}; --force replaces it`);
    }
    ui.gap();
    let hookFailures = 0;
    if (hookTools.length > 0) {
      const state = (await loadState(ctx)) ?? emptyState(standard.version);
      const hooks = await ui.task(
        "Registering hooks",
        (done) => `Registered hooks for ${plural(done.filter((hook) => hook.error === undefined).length, "tool")}`,
        () => installHooks(ctx, state, hookTools),
      );
      for (const hook of hooks) {
        if (hook.error === undefined) {
          ui.item("ok", TOOLS[hook.tool].name, tidyPath(hook.path ?? "", ctx.home));
          const note = hookNotes(hook.tool);
          if (note !== undefined) {
            ui.line(`  ${ui.paint("dim", note)}`);
          }
        } else {
          hookFailures += 1;
          ui.item("error", TOOLS[hook.tool].name, hook.error);
        }
      }
      ui.gap();
    }
    const notes = tools.flatMap((id) => TOOLS[id].notes.map((note) => `${TOOLS[id].name}: ${note}`));
    if (notes.length > 0) {
      ui.step(
        "Notes",
        notes.map((note) => ui.paint("dim", note)),
      );
    }
    const problems = result.skipped.length + hookFailures;
    ui.outro(
      problems > 0
        ? `Installed with ${plural(problems, "problem")} to review above.`
        : "Installed. New agent sessions start with the standard.",
      problems > 0 ? "warn" : "ok",
    );
    return problems > 0 ? 2 : 0;
  });
}

async function report(
  ui: Ui,
  ctx: Context,
  version: string,
  daysOption: string | undefined,
  json: boolean,
): Promise<number> {
  const days = daysOption === undefined ? 7 : Number(daysOption);
  if (!Number.isInteger(days) || days < 1 || days > 3650) {
    throw new Error("--days needs a whole number of days, from 1 to 3650");
  }
  const summary = summarise(await readEvents(ctx), days);
  if (json) {
    process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
    return 0;
  }
  ui.intro("praxis", `${version} · report`);
  const period = days === 1 ? "Last 24 hours" : `Last ${days.toString()} days`;
  if (summary.events === 0) {
    ui.step(period);
    ui.outro("Nothing recorded yet. The log fills as the hooks run; install them with praxis install --hooks.");
    return 0;
  }
  const count = (value: number): string => ui.paint("bold", value.toString().padStart(4));
  const categories = Object.entries(summary.guard.byCategory).sort((a, b) => b[1] - a[1]);
  ui.step(
    `Guard  ${ui.paint("dim", plural(summary.guard.denied, "refusal"))}`,
    categories.length === 0
      ? [ui.paint("dim", "nothing refused")]
      : categories.map(
          ([name, value]) =>
            `${count(value)}  ${Object.hasOwn(CATEGORY_LABELS, name) ? CATEGORY_LABELS[name] : safeText(name)}`,
        ),
    summary.guard.denied > 0,
  );
  const { blocked, recovered, passed, gaveUp, untrustedChange } = summary.gate;
  const gateLines = [
    [blocked, "times the agent tried to finish while checks failed"],
    [recovered, "times it fixed the failure and the checks then passed"],
    [gaveUp, "times it was let go after three attempts, with failures left for you"],
    [passed, "finishes with the checks passing first time"],
    [untrustedChange, "times a checks file had changed since you trusted it"],
  ] as const;
  ui.step(
    "Stop gate",
    gateLines
      .filter(([value]) => value > 0)
      .map(([value, text]) => `${count(value)}  ${text}`)
      .concat(gateLines.every(([value]) => value === 0) ? [ui.paint("dim", "no trusted checks ran")] : []),
  );
  const top = (counts: Record<string, number>): string =>
    Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, value]) => `${safeText(name)} ${ui.paint("dim", value.toString())}`)
      .join("  ·  ");
  ui.step(
    "Where",
    ui.table([
      ["tools", top(summary.byTool)],
      ...(Object.keys(summary.byProject).length > 0 ? [["projects", top(summary.byProject)] as const] : []),
    ]),
  );
  ui.outro(`${period}. Kept on this machine in ${tidyPath(logDir(ctx), ctx.home)}; PRAXIS_NO_LOG=1 turns it off.`);
  return 0;
}

const OPTIONS = {
  tools: { type: "string" },
  project: { type: "string" },
  "reviewer-model": { type: "string", multiple: true },
  hooks: { type: "boolean", default: false },
  force: { type: "boolean", default: false },
  days: { type: "string" },
  json: { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
} as const;

type Options = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>["values"];

async function run(argv: readonly string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args: [...argv], allowPositionals: true, options: OPTIONS });
  const command = positionals[0] ?? "help";
  const ctx = context();
  const ui = new Ui(process.stdout);
  const version = await packageVersion(ctx);
  if (values.help || command === "help") {
    process.stdout.write(help(ui, version, (await loadStandard(ctx.packageRoot)).standardVersion));
    return 0;
  }

  switch (command) {
    case "version":
      console.log(version);
      return 0;
    case "plan":
    case "install":
      return install(ui, ctx, version, command, values);
    case "uninstall": {
      ui.intro("praxis", `${version} · uninstall`);
      // Removing the hooks turns off the guard and the stop gate, so, like trust, it needs a person: the guard
      // cannot see through every form of shell indirection an agent might use to run this command.
      const installed = await loadState(ctx);
      if (
        installed?.hooks !== undefined &&
        Object.keys(installed.hooks).length > 0 &&
        !(await approve(ui, "Removing the guard and stop gate", "Uninstall praxis, including its hooks?"))
      ) {
        return 1;
      }
      const result = await withLock(ctx, async () => {
        const state = await loadState(ctx);
        if (state === undefined) {
          return undefined;
        }
        return ui.task(
          "Removing praxis",
          (done) => `Removed ${plural(done.removed.length, "item")}`,
          async () => {
            const hookFailures = await uninstallHooks(state);
            return { ...(await uninstall(ctx, state, hookFailures)), hookFailures };
          },
        );
      });
      const hadLog = existsSync(logDir(ctx));
      await clearLog(ctx);
      await removeIfEmpty(ctx.stateDir);
      if (result === undefined) {
        ui.outro(
          hadLog
            ? "praxis is not installed; deleted the hooks' local log, which was all that was left."
            : "praxis is not installed; nothing to remove.",
        );
        return 0;
      }
      for (const item of result.kept) {
        ui.item("info", `kept ${tidyPath(item.path, ctx.home)}`, item.reason);
      }
      const { kits: savedKits } = await listKits(ctx);
      if (savedKits.length > 0) {
        ui.item(
          "info",
          `kept your ${plural(savedKits.length, "saved kit")} in ${tidyPath(join(ctx.stateDir, "kits"), ctx.home)}`,
          "delete them with praxis kit remove",
        );
      }
      for (const failure of result.hookFailures) {
        ui.item("error", `could not remove the hooks from ${tidyPath(failure.path, ctx.home)}`, failure.error);
      }
      ui.outro(
        result.hookFailures.length > 0
          ? `Kept the hook scripts in ${tidyPath(join(ctx.stateDir, "hooks"), ctx.home)}, because the files above ` +
              "still run them. Fix those files and run praxis uninstall again, or remove praxis's entries by hand."
          : "Uninstalled. Your instruction files are back as they were, and the hooks' local log is deleted.",
        result.hookFailures.length > 0 ? "warn" : "ok",
      );
      return result.hookFailures.length > 0 ? 2 : 0;
    }
    case "doctor": {
      ui.intro("praxis", `${version} · doctor`);
      let state: InstallState | undefined;
      let stateError: string | undefined;
      try {
        state = await loadState(ctx);
      } catch (error) {
        stateError = (error as Error).message;
      }
      const findings = await ui.task(
        "Checking the installation",
        (found) => {
          const warnings = found.filter((finding) => finding.level === "warn").length;
          return warnings > 0 ? `Checked: ${plural(warnings, "warning")}` : "Checked: no problems found";
        },
        () => doctor(ctx, state, version),
      );
      if (stateError !== undefined) {
        ui.item("warn", stateError);
      }
      for (const finding of findings) {
        ui.item(finding.level, finding.message.replaceAll(ctx.home, "~"));
      }
      ui.item("info", `standard ${(await loadStandard(ctx.packageRoot)).standardVersion}, installer ${version}`);
      const { kits, broken } = await listKits(ctx);
      ui.item(
        "info",
        kits.length > 0
          ? `${plural(kits.length, "kit")} saved: ${kits.map((kit) => kit.meta.name).join(", ")}`
          : "no kits saved",
      );
      for (const item of broken) {
        ui.item("warn", `kit ${item.name} cannot be used`, item.error.split("\n")[1]?.replace(/^- /, "") ?? "");
      }
      const warned =
        stateError !== undefined || broken.length > 0 || findings.some((finding) => finding.level === "warn");
      ui.gap();
      ui.outro(warned ? "Some things need a look." : "Everything is in order.", warned ? "warn" : "ok");
      return warned ? 1 : 0;
    }
    case "trust": {
      ui.intro("praxis", `${version} · trust`);
      const checks = await readChecks(positionals[1] ?? ".");
      const ask = async (pending: Checks): Promise<boolean> => {
        ui.step(
          `The stop gate will run these in ${tidyPath(pending.root, ctx.home)} whenever the agent tries to finish:`,
          pending.commands.map((cmd) => ui.paint("bold", cmd)),
          true,
        );
        if (!interactive()) {
          console.error(
            "praxis trust must be run by you at an interactive terminal, so that an agent cannot approve its own commands.",
          );
          return false;
        }
        return confirm(ui, "Trust these commands?");
      };
      const trusted = await trustRepository(ctx, checks, ask);
      ui.gap();
      ui.outro(
        trusted
          ? `Trusted. Run praxis trust again after any change to ${tidyPath(join(checks.root, ".praxis", "checks.json"), ctx.home)}.`
          : "Not trusted. The stop gate will not run these checks.",
        trusted ? "ok" : "warn",
      );
      return trusted ? 0 : 1;
    }
    case "report":
      return report(ui, ctx, version, values.days, values.json);
    case "kit":
      ui.intro("praxis", `${version} · kit`);
      return kitCommand(ui, ctx, positionals.slice(1), values.force, values.project);
    default:
      console.error(`praxis: unknown command "${command}". Run \`praxis help\`.`);
      return 64;
  }
}

try {
  process.exitCode = await run(process.argv.slice(2));
} catch (error) {
  // Messages can quote file content, such as a JSON parse error, so terminal control characters are replaced.
  console.error(`praxis: ${safeText((error as Error).message)}`);
  process.exitCode = 1;
}
