import { readFile, rmdir, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { HookRegistration, InstallState } from "./state.ts";
import { saveState, writeFileAtomic } from "./state.ts";
import { normalizeNewlines, sha256 } from "./text.ts";
import { NOT_UTF8, readExisting } from "./plan.ts";
import { type Context, TOOLS, type ToolId } from "./tools.ts";

/** Tools praxis can register hooks with, and the scripts it copies into the praxis home to serve them. */
export const HOOK_TOOLS = [
  "claude",
  "codex",
  "copilot",
  "cursor",
  "opencode",
  "antigravity",
  "hermes",
] as const satisfies readonly ToolId[];
export type HookTool = (typeof HOOK_TOOLS)[number];
const HOOK_SCRIPTS = [
  "claude.mjs",
  "codex.mjs",
  "copilot.mjs",
  "cursor.mjs",
  "antigravity.mjs",
  "hermes.mjs",
  "opencode.mjs",
  "lib/gate-core.mjs",
  "lib/guard-core.mjs",
  "lib/home.mjs",
  "lib/io.mjs",
  "lib/kits-core.mjs",
  "lib/log.mjs",
] as const;

/** Seconds an agent may spend on the stop gate, which runs a repository's test suite. */
const GATE_TIMEOUT_SECONDS = 1800;
/** Hermes caps hook timeouts at 300 seconds. */
const HERMES_TIMEOUT_SECONDS = 300;
const GUARD_TIMEOUT_SECONDS = 30;
/** The kit offer only reads a few small files. */
const SESSION_TIMEOUT_SECONDS = 10;

export function isHookTool(id: ToolId): id is HookTool {
  return (HOOK_TOOLS as readonly ToolId[]).includes(id);
}

function scriptPath(ctx: Context, file: string): string {
  return join(ctx.stateDir, "hooks", file).replace(/\\/g, "/");
}

/**
 * How a tool runs a hook command: a POSIX shell, PowerShell, or on Windows cmd.exe or Git Bash, which both
 * accept a double-quoted path. Cursor's desktop app runs hooks in PowerShell on Windows.
 */
type HookShell = "posix" | "windows" | "powershell";

function hookShell(tool: HookTool): HookShell {
  if (process.platform !== "win32") {
    return "posix";
  }
  return tool === "cursor" ? "powershell" : "windows";
}

function quote(word: string, shell: HookShell): string {
  switch (shell) {
    case "posix":
      return `'${word.replace(/'/g, "'\\''")}'`;
    case "powershell":
      // PowerShell also ends a single-quoted string at the typographic single quotes, such as ’.
      return `'${word.replace(/['‘’‚‛]/g, "$&$&")}'`;
    case "windows":
      // Windows paths cannot contain double quotes, but cmd expands %VAR% and Git Bash expands $ and ` inside
      // them, which would run a different path or a command.
      if (/[$`%]/.test(word)) {
        throw new Error(
          `${word} cannot contain $, \` or %, which the shells that run hooks would expand; ` +
            "set PRAXIS_HOME to a path without them",
        );
      }
      return `"${word}"`;
  }
}

/**
 * The command a tool runs for a hook. It names the Node that ran the installer rather than `node`, because
 * tools started from a desktop launcher often lack node on PATH, which makes fail-closed hooks block
 * everything and the others fail open silently.
 */
function command(ctx: Context, tool: HookTool, mode: string, shell = hookShell(tool)): string {
  const node = process.platform === "win32" ? process.execPath.replace(/\\/g, "/") : process.execPath;
  const invocation = `${quote(node, shell)} ${quote(scriptPath(ctx, `${tool}.mjs`), shell)} ${mode}`;
  // PowerShell treats a quoted first word as a string, not a command, without the call operator.
  return shell === "powershell" ? `& ${invocation}` : invocation;
}

/** Where each tool's hook registration lives. */
export function registrationPath(ctx: Context, tool: HookTool): string {
  switch (tool) {
    case "claude":
      return resolve(TOOLS.claude.configDir(ctx), "settings.json");
    case "codex":
      return resolve(TOOLS.codex.configDir(ctx), "hooks.json");
    case "cursor":
      return resolve(TOOLS.cursor.configDir(ctx), "hooks.json");
    case "copilot":
      return resolve(TOOLS.copilot.configDir(ctx), "hooks", "praxis.json");
    case "opencode":
      return resolve(TOOLS.opencode.configDir(ctx), "plugins", "praxis.js");
    case "antigravity":
      return resolve(TOOLS.antigravity.configDir(ctx), "config", "hooks.json");
    case "hermes":
      return resolve(TOOLS.hermes.configDir(ctx), "config.yaml");
  }
}

// --- JSON hook files (Claude Code, Codex, Cursor) -------------------------------------------------------

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Read a file as UTF-8, or undefined if it does not exist. Files in other encodings are refused, never edited. */
async function readText(path: string): Promise<string | undefined> {
  const existing = await readExisting(path);
  if (existing !== undefined && "unreadable" in existing) {
    throw new Error(`${path} ${NOT_UTF8}`);
  }
  return existing?.text;
}

const BOM = "\uFEFF";

async function readJsonFile(path: string): Promise<JsonObject> {
  const text = await readText(path);
  if (text === undefined) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(text.startsWith(BOM) ? text.slice(1) : text);
    if (!isObject(parsed)) {
      throw new Error("not a JSON object");
    }
    if (parsed.hooks !== undefined && !isObject(parsed.hooks)) {
      throw new Error('"hooks" is not an object');
    }
    return parsed;
  } catch (error) {
    throw new Error(`cannot update ${path}: ${(error as Error).message}; fix the file and retry`, { cause: error });
  }
}

/**
 * Remove praxis's own commands from one event's entries. Cursor's flat entries go when their command is owned;
 * for Claude and Codex matcher groups, only the owned hooks inside a group go, and the group only if that
 * leaves it empty, so a hook the user added beside praxis's survives.
 */
function withoutOwnedEntries(entries: unknown[], owned: ReadonlySet<string>): unknown[] {
  const kept: unknown[] = [];
  for (const entry of entries) {
    if (!isObject(entry)) {
      kept.push(entry);
    } else if (typeof entry.command === "string") {
      if (!owned.has(entry.command)) {
        kept.push(entry);
      }
    } else if (Array.isArray(entry.hooks)) {
      const hooks = entry.hooks.filter((hook) => !(isObject(hook) && owned.has(String(hook.command))));
      if (hooks.length > 0 || entry.hooks.length === 0) {
        kept.push(hooks.length === entry.hooks.length ? entry : { ...entry, hooks });
      }
    } else {
      kept.push(entry);
    }
  }
  return kept;
}

function withoutOwned(settings: JsonObject, owned: ReadonlySet<string>): JsonObject {
  if (!isObject(settings.hooks)) {
    return settings;
  }
  const hooks: JsonObject = {};
  for (const [event, entries] of Object.entries(settings.hooks)) {
    if (!Array.isArray(entries)) {
      hooks[event] = entries;
      continue;
    }
    const kept = withoutOwnedEntries(entries, owned);
    if (kept.length > 0 || entries.length === 0) {
      hooks[event] = kept;
    }
  }
  const rest: JsonObject = { ...settings };
  delete rest.hooks;
  return Object.keys(hooks).length > 0 ? { ...rest, hooks } : rest;
}

function jsonHooks(ctx: Context, tool: "claude" | "codex" | "cursor"): { add: JsonObject; extra: JsonObject } {
  const guardGroup = (matcher: string, mode: string): JsonObject => ({
    matcher,
    hooks: [{ type: "command", command: command(ctx, tool, mode), timeout: GUARD_TIMEOUT_SECONDS }],
  });
  const stopGroup: JsonObject = {
    hooks: [{ type: "command", command: command(ctx, tool, "stop"), timeout: GATE_TIMEOUT_SECONDS }],
  };
  const sessionGroup: JsonObject = {
    matcher: "startup|clear",
    hooks: [{ type: "command", command: command(ctx, tool, "session"), timeout: SESSION_TIMEOUT_SECONDS }],
  };
  switch (tool) {
    case "claude":
      return {
        add: {
          PreToolUse: [guardGroup("Bash|PowerShell|Write|Edit|MultiEdit|NotebookEdit", "guard")],
          Stop: [stopGroup],
          SessionStart: [sessionGroup],
        },
        extra: {},
      };
    case "codex":
      return {
        add: {
          PreToolUse: [guardGroup("^(Bash|apply_patch)$", "guard")],
          Stop: [stopGroup],
          SessionStart: [sessionGroup],
        },
        extra: {},
      };
    case "cursor":
      return {
        add: {
          beforeShellExecution: [
            { command: command(ctx, tool, "shell"), timeout: GUARD_TIMEOUT_SECONDS, failClosed: true },
          ],
          preToolUse: [
            {
              matcher: "Write|Delete",
              command: command(ctx, tool, "tool"),
              timeout: GUARD_TIMEOUT_SECONDS,
              failClosed: true,
            },
          ],
          stop: [{ command: command(ctx, tool, "stop"), timeout: GATE_TIMEOUT_SECONDS, loop_limit: 3 }],
          sessionStart: [{ command: command(ctx, tool, "session"), timeout: SESSION_TIMEOUT_SECONDS }],
        },
        extra: { version: 1 },
      };
  }
}

async function registerJson(
  ctx: Context,
  tool: "claude" | "codex" | "cursor",
  path: string,
  previous: HookRegistration | undefined,
): Promise<HookRegistration> {
  const { add, extra } = jsonHooks(ctx, tool);
  const commands = Object.values(add).flatMap((entries) =>
    (entries as JsonObject[]).flatMap((entry) =>
      typeof entry.command === "string"
        ? [entry.command]
        : (entry.hooks as JsonObject[]).map((hook) => String(hook.command)),
    ),
  );
  const created = previous?.created ?? (await readText(path)) === undefined;
  const settings = withoutOwned(await readJsonFile(path), new Set([...(previous?.commands ?? []), ...commands]));
  const hooks = isObject(settings.hooks) ? settings.hooks : {};
  for (const [event, entries] of Object.entries(add)) {
    const existing: unknown = hooks[event];
    hooks[event] = [...(Array.isArray(existing) ? (existing as unknown[]) : []), ...(entries as unknown[])];
  }
  await writeFileAtomic(path, JSON.stringify({ ...extra, ...settings, hooks }, null, 2) + "\n");
  return { path, created, commands };
}

async function unregisterJson(registration: HookRegistration, emptyShape: JsonObject): Promise<void> {
  if ((await readText(registration.path)) === undefined) {
    return;
  }
  const remaining = withoutOwned(await readJsonFile(registration.path), new Set(registration.commands));
  const leftover = Object.keys(remaining).filter((key) => !(key in emptyShape));
  if (registration.created && leftover.length === 0) {
    await unlink(registration.path);
    return;
  }
  await writeFileAtomic(registration.path, JSON.stringify(remaining, null, 2) + "\n");
}

// --- Hermes: a marked block in config.yaml ----------------------------------------------------------------

const YAML_BEGIN = "# praxis:begin (managed by praxis; run `praxis uninstall` to remove)";
const YAML_END = "# praxis:end";

function yamlQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** The hooks block praxis adds to Hermes's config.yaml. */
export function hermesBlock(ctx: Context): string {
  return [
    YAML_BEGIN,
    "hooks:",
    "  pre_tool_call:",
    '    - matcher: "terminal|write_file|patch"',
    `      command: ${yamlQuote(command(ctx, "hermes", "guard"))}`,
    `      timeout: ${GUARD_TIMEOUT_SECONDS.toString()}`,
    "      fail_closed: true",
    "  pre_verify:",
    `    - command: ${yamlQuote(command(ctx, "hermes", "verify"))}`,
    `      timeout: ${HERMES_TIMEOUT_SECONDS.toString()}`,
    YAML_END,
    "",
  ].join("\n");
}

function withoutYamlBlock(text: string): string {
  const start = text.indexOf(YAML_BEGIN);
  const end = text.indexOf(YAML_END, start);
  if (start === -1 || end === -1) {
    return text;
  }
  const after = text.slice(end + YAML_END.length).replace(/^\r?\n/, "");
  return text.slice(0, start) + after;
}

async function registerHermes(
  ctx: Context,
  path: string,
  previous: HookRegistration | undefined,
): Promise<HookRegistration> {
  const current = await readText(path);
  const base = withoutYamlBlock(current ?? "");
  if (/^(?:\uFEFF)?["']?hooks["']?\s*:/m.test(base)) {
    throw new Error(
      `${path} already has a hooks: section, so praxis will not edit it. Add these entries under it yourself:\n\n` +
        hermesBlock(ctx),
    );
  }
  const separator = previous?.separator ?? (base === "" || base.endsWith("\n") ? "" : "\n");
  await writeFileAtomic(path, base + separator + hermesBlock(ctx));
  return { path, created: previous?.created ?? current === undefined, commands: [], separator };
}

async function unregisterHermes(registration: HookRegistration): Promise<void> {
  const current = await readText(registration.path);
  if (current === undefined) {
    return;
  }
  let remaining = withoutYamlBlock(current);
  if (registration.separator !== undefined && remaining.endsWith(registration.separator) && remaining !== current) {
    remaining = remaining.slice(0, remaining.length - registration.separator.length);
  }
  if (registration.created && remaining.trim() === "") {
    await unlink(registration.path);
  } else if (remaining !== current) {
    await writeFileAtomic(registration.path, remaining);
  }
}

// --- Files praxis owns outright: the OpenCode plugin and the Copilot CLI hooks file --------------------------

/**
 * The OpenCode plugin: a one-line module re-exporting only the default export, which carries both plugin APIs.
 * Plugin API v1 loads every exported function as a plugin, so the named exports must not be re-exported.
 */
function opencodePlugin(ctx: Context): string {
  const url = pathToFileURL(join(ctx.stateDir, "hooks", "opencode.mjs")).href;
  return `// Managed by praxis; run \`praxis uninstall\` to remove.\nexport { default } from ${JSON.stringify(url)};\n`;
}

/** Copilot CLI reads every *.json file in ~/.copilot/hooks; this one is praxis's alone. */
function copilotHooks(ctx: Context): string {
  const entry = (mode: string, timeoutSec: number): JsonObject => ({
    type: "command",
    bash: command(ctx, "copilot", mode, process.platform === "win32" ? "windows" : "posix"),
    powershell: command(ctx, "copilot", mode, "powershell"),
    timeoutSec,
  });
  return (
    JSON.stringify(
      {
        version: 1,
        hooks: {
          preToolUse: [entry("guard", GUARD_TIMEOUT_SECONDS)],
          agentStop: [entry("stop", GATE_TIMEOUT_SECONDS)],
          sessionStart: [entry("session", SESSION_TIMEOUT_SECONDS)],
        },
      },
      null,
      2,
    ) + "\n"
  );
}

async function registerOwnedFile(
  path: string,
  content: string,
  previous: HookRegistration | undefined,
): Promise<HookRegistration> {
  const current = await readText(path);
  if (
    current !== undefined &&
    current !== content &&
    !previous?.commands.includes(sha256(normalizeNewlines(current)))
  ) {
    throw new Error(`${path} exists and is not managed by praxis; remove or rename it, then retry`);
  }
  await writeFileAtomic(path, content);
  return { path, created: true, commands: [sha256(content)] };
}

async function unregisterOwnedFile(registration: HookRegistration): Promise<void> {
  const current = await readText(registration.path);
  if (current === undefined) {
    return;
  }
  // An edited file may still run the hook scripts, so it is reported rather than silently left behind.
  if (!registration.commands.includes(sha256(normalizeNewlines(current)))) {
    throw new Error(`${registration.path} was changed after praxis installed it; remove it by hand`);
  }
  await unlink(registration.path);
  await rmdir(dirname(registration.path)).catch(() => undefined); // only succeeds if now empty
}

// --- Antigravity: one named entry in the shared hooks.json ---------------------------------------------------

const ANTIGRAVITY_KEY = "praxis";

function antigravityEntry(ctx: Context): JsonObject {
  return {
    PreToolUse: [
      {
        matcher: "run_command|write_to_file|replace_file_content|multi_replace_file_content",
        hooks: [{ type: "command", command: command(ctx, "antigravity", "guard"), timeout: GUARD_TIMEOUT_SECONDS }],
      },
    ],
    Stop: [{ type: "command", command: command(ctx, "antigravity", "stop"), timeout: GATE_TIMEOUT_SECONDS }],
    SessionStart: [
      { type: "command", command: command(ctx, "antigravity", "session"), timeout: SESSION_TIMEOUT_SECONDS },
    ],
  };
}

async function registerKeyed(
  ctx: Context,
  path: string,
  previous: HookRegistration | undefined,
): Promise<HookRegistration> {
  const current = await readText(path);
  const settings = await readJsonFile(path);
  if (ANTIGRAVITY_KEY in settings && previous === undefined) {
    throw new Error(
      `${path} already has a "${ANTIGRAVITY_KEY}" entry that praxis did not create; rename it, then retry`,
    );
  }
  const bom = current?.startsWith(BOM) === true ? BOM : "";
  await writeFileAtomic(
    path,
    bom + JSON.stringify({ ...settings, [ANTIGRAVITY_KEY]: antigravityEntry(ctx) }, null, 2) + "\n",
  );
  return { path, created: previous?.created ?? current === undefined, commands: [ANTIGRAVITY_KEY] };
}

async function unregisterKeyed(registration: HookRegistration): Promise<void> {
  const current = await readText(registration.path);
  if (current === undefined) {
    return;
  }
  const settings = await readJsonFile(registration.path);
  const rest = Object.fromEntries(Object.entries(settings).filter(([key]) => key !== ANTIGRAVITY_KEY));
  if (registration.created && Object.keys(rest).length === 0) {
    await unlink(registration.path);
    return;
  }
  const bom = current.startsWith(BOM) ? BOM : "";
  await writeFileAtomic(registration.path, bom + JSON.stringify(rest, null, 2) + "\n");
}

// --- Public API ---------------------------------------------------------------------------------------------

export interface HookResult {
  readonly tool: HookTool;
  readonly path?: string;
  readonly error?: string;
}

/**
 * Copy the hook scripts into the praxis home and register them with each tool in `tools` that supports hooks.
 * A tool whose configuration cannot be updated safely is reported, not forced; the others still proceed.
 */
export async function installHooks(ctx: Context, state: InstallState, tools: readonly ToolId[]): Promise<HookResult[]> {
  for (const file of HOOK_SCRIPTS) {
    const content = normalizeNewlines(await readFile(join(ctx.packageRoot, "hooks", file), "utf8"));
    const target = resolve(ctx.stateDir, "hooks", file);
    await writeFileAtomic(target, content);
    state.files[target] = { sha256: sha256(content) };
  }
  await saveState(ctx, state);

  const results: HookResult[] = [];
  for (const tool of tools.filter(isHookTool)) {
    const path = registrationPath(ctx, tool);
    const previous = state.hooks?.[tool];
    try {
      let registration: HookRegistration;
      switch (tool) {
        case "hermes":
          registration = await registerHermes(ctx, path, previous);
          break;
        case "opencode":
          registration = await registerOwnedFile(path, opencodePlugin(ctx), previous);
          break;
        case "copilot":
          registration = await registerOwnedFile(path, copilotHooks(ctx), previous);
          break;
        case "antigravity":
          registration = await registerKeyed(ctx, path, previous);
          break;
        default:
          registration = await registerJson(ctx, tool, path, previous);
      }
      state.hooks = { ...state.hooks, [tool]: registration };
      await saveState(ctx, state);
      results.push({ tool, path });
    } catch (error) {
      results.push({ tool, error: (error as Error).message });
    }
  }
  return results;
}

export interface HookFailure {
  readonly tool: HookTool;
  readonly path: string;
  readonly error: string;
}

/**
 * Remove every hook registration praxis made, leaving each tool's other settings as they were. A tool whose
 * configuration cannot be read is reported and skipped, so one damaged file does not block the rest.
 */
export async function uninstallHooks(state: InstallState): Promise<HookFailure[]> {
  const failures: HookFailure[] = [];
  for (const [tool, registration] of Object.entries(state.hooks ?? {}) as [HookTool, HookRegistration][]) {
    try {
      if (tool === "hermes") {
        await unregisterHermes(registration);
      } else if (tool === "opencode" || tool === "copilot") {
        await unregisterOwnedFile(registration);
      } else if (tool === "antigravity") {
        await unregisterKeyed(registration);
      } else {
        await unregisterJson(registration, tool === "cursor" ? { version: 1 } : {});
      }
    } catch (error) {
      failures.push({ tool, path: registration.path, error: (error as Error).message });
    }
  }
  return failures;
}

// --- Trust for the stop gate ----------------------------------------------------------------------------------

/** Key for the trust file; Windows paths are case-insensitive. Must match hooks/lib/gate-core.mjs. */
export function trustKey(path: string): string {
  return process.platform === "win32" ? path.toLowerCase() : path;
}

export interface Checks {
  readonly root: string;
  readonly text: string;
  readonly commands: readonly string[];
}

/**
 * Find and validate the `.praxis/checks.json` that governs `start`: the nearest one in it or a directory above
 * it, the same file hooks/lib/gate-core.mjs finds when the agent stops there.
 */
export async function readChecks(start: string): Promise<Checks> {
  let root = resolve(start);
  let text: string;
  for (;;) {
    try {
      text = await readFile(join(root, ".praxis", "checks.json"), "utf8");
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") {
        throw error;
      }
      if (dirname(root) === root) {
        throw new Error(`no .praxis/checks.json in ${resolve(start)} or any directory above it`, { cause: error });
      }
      root = dirname(root);
    }
  }
  const path = join(root, ".praxis", "checks.json");
  // The gate parses the file exactly as trusted, and JSON.parse rejects a byte order mark there.
  if (text.startsWith(BOM)) {
    throw new Error(`${path} starts with a byte order mark; save it as UTF-8 without one`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`${path} is not valid JSON: ${(error as Error).message}`, { cause: error });
  }
  if (!isObject(parsed)) {
    throw new Error(`${path} must be a JSON object with a "commands" array`);
  }
  if (!Array.isArray(parsed.commands) || !parsed.commands.every((entry) => typeof entry === "string")) {
    throw new Error(`${path}: "commands" must be an array of strings`);
  }
  // eslint-disable-next-line no-control-regex -- detecting control characters is the point
  if (parsed.commands.some((entry) => /[\u0000-\u001f\u007f]/.test(entry))) {
    throw new Error(`${path}: commands must not contain control characters, which can hide what runs`);
  }
  return { root, text, commands: parsed.commands };
}

/**
 * Record a checks file as trusted, so the stop gate will run it.
 *
 * `confirm` must obtain the decision from a person: an agent that could approve its own commands could run
 * anything on the next stop.
 */
export async function trustRepository(
  ctx: Context,
  checks: Checks,
  confirm: (checks: Checks) => Promise<boolean>,
): Promise<boolean> {
  if (!(await confirm(checks))) {
    return false;
  }
  const trustPath = join(ctx.stateDir, "trust.json");
  const existing = await readText(trustPath);
  const trust = existing === undefined ? {} : (JSON.parse(existing) as Record<string, string>);
  trust[trustKey(checks.root)] = sha256(checks.text);
  await writeFileAtomic(trustPath, JSON.stringify(trust, null, 2) + "\n");
  return true;
}

/** Notes to show after registering hooks with a tool. */
export function hookNotes(tool: HookTool): string | undefined {
  switch (tool) {
    case "codex":
      return "Codex runs new or changed hooks only after you trust them: run /hooks in Codex to review and trust them.";
    case "hermes":
      return "Hermes asks you to approve each hook the first time it runs.";
    case "opencode":
      return "The OpenCode plugin supports plugin API v1 (OpenCode 1.18.29 or later) and v2 (OpenCode 2); restart OpenCode to load it.";
    case "copilot":
      return "Copilot CLI also runs hooks from a repository's .claude/settings.json; praxis registers its Claude Code hooks only in your user settings, so they do not run twice.";
    case "antigravity":
      return "Antigravity hooks run in the agy CLI; check with /hooks that they are loaded where you use Antigravity.";
    case "cursor":
      return "Cursor's sessionStart context has open reports of not reaching the model, so the kit offer may not appear there; the guard and stop gate are unaffected.";
    default:
      return undefined;
  }
}
