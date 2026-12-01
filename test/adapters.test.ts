import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { installHooks, readChecks, trustRepository, uninstallHooks } from "../src/hooks.ts";
import { uninstall } from "../src/plan.ts";
import { emptyState, loadState, saveState } from "../src/state.ts";
import { type Context, TOOLS } from "../src/tools.ts";
import { packageRoot } from "./root.ts";

const root = packageRoot(import.meta.dirname);
const hooks = join(root, "hooks");
const scratch: string[] = [];

after(async () => {
  await Promise.all(scratch.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  scratch.push(dir);
  return dir;
}

function run(script: string, mode: string, input: object, env: Record<string, string> = {}): string {
  const result = spawnSync(process.execPath, [join(hooks, script), mode], {
    input: JSON.stringify(input),
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

/** A repository whose failing check the user has trusted, for exercising each tool's stop hook. */
async function failingRepo() {
  const repo = await tempDir("praxis-adapter-");
  const stateDir = join(repo, "state");
  await mkdir(join(repo, ".praxis"));
  const check = `"${process.execPath}" -e "process.exit(3)"`;
  await writeFile(join(repo, ".praxis", "checks.json"), JSON.stringify({ commands: [check] }));
  const ctx: Context = { home: repo, env: {}, packageRoot: root, stateDir };
  await trustRepository(ctx, await readChecks(repo), () => Promise.resolve(true));
  return { repo, env: { PRAXIS_HOME: stateDir } };
}

describe("Codex adapter", () => {
  it("denies destructive shell commands and patches into praxis's state", () => {
    const deny = JSON.parse(
      run("codex.mjs", "guard", { tool_name: "Bash", tool_input: { command: "git push --force" } }),
    ) as {
      hookSpecificOutput: { permissionDecision: string };
    };
    assert.equal(deny.hookSpecificOutput.permissionDecision, "deny");
    const stateDir = join(tmpdir(), "praxis-codex-state");
    const patch = `*** Begin Patch\n*** Add File: ${join(stateDir, "trust.json")}\n+{}\n*** End Patch`;
    const env = { PRAXIS_HOME: stateDir };
    assert.match(
      run("codex.mjs", "guard", { tool_name: "apply_patch", tool_input: { command: patch }, cwd: tmpdir() }, env),
      /deny/,
    );
    const harmless = patch.replace(join(stateDir, "trust.json"), "src/app.ts");
    assert.equal(
      run("codex.mjs", "guard", { tool_name: "apply_patch", tool_input: { command: harmless }, cwd: tmpdir() }, env),
      "",
    );
    assert.equal(run("codex.mjs", "guard", { tool_name: "Bash", tool_input: { command: "npm test" } }), "");
  });

  it("makes the agent continue while trusted checks fail", async () => {
    const { repo, env } = await failingRepo();
    const output = JSON.parse(run("codex.mjs", "stop", { cwd: repo, session_id: "c" }, env)) as { decision: string };
    assert.equal(output.decision, "block");
  });
});

describe("Cursor adapter", () => {
  it("always answers with explicit JSON", () => {
    assert.deepEqual(JSON.parse(run("cursor.mjs", "shell", { command: "npm test", cwd: tmpdir() })), {
      permission: "allow",
    });
    const denied = JSON.parse(run("cursor.mjs", "shell", { command: "git reset --hard", cwd: tmpdir() })) as {
      permission: string;
      agent_message: string;
    };
    assert.equal(denied.permission, "deny");
    assert.match(denied.agent_message, /^praxis guard: /);
  });

  it("checks Write and Delete targets", () => {
    const stateDir = join(tmpdir(), "praxis-cursor-state");
    const input = { tool_name: "Write", tool_input: { file_path: join(stateDir, "trust.json") } };
    assert.match(run("cursor.mjs", "tool", input, { PRAXIS_HOME: stateDir }), /"permission":"deny"/);
  });

  it("asks for a follow-up while trusted checks fail", async () => {
    const { repo, env } = await failingRepo();
    const output = JSON.parse(
      run("cursor.mjs", "stop", { workspace_roots: [repo], conversation_id: "k", loop_count: 0 }, env),
    ) as {
      followup_message?: string;
    };
    assert.match(output.followup_message ?? "", /checks are failing/);
  });
});

describe("Hermes adapter", () => {
  it("blocks destructive terminal commands", () => {
    const output = JSON.parse(
      run("hermes.mjs", "guard", { tool_name: "terminal", tool_input: { command: "rm -rf ~" } }),
    ) as {
      decision: string;
    };
    assert.equal(output.decision, "block");
    assert.equal(run("hermes.mjs", "guard", { tool_name: "terminal", tool_input: { command: "ls" } }), "");
  });

  it("continues verification while trusted checks fail", async () => {
    const { repo, env } = await failingRepo();
    const output = JSON.parse(run("hermes.mjs", "verify", { cwd: repo, session_id: "h" }, env)) as { decision: string };
    assert.equal(output.decision, "block");
  });
});

describe("Copilot CLI adapter", () => {
  it("denies by tool and accepts toolArgs as an object or a JSON string", () => {
    const deny = (input: object) => run("copilot.mjs", "guard", input);
    assert.match(deny({ toolName: "bash", toolArgs: { command: "git push --force" } }), /"permissionDecision":"deny"/);
    assert.match(
      deny({ toolName: "powershell", toolArgs: JSON.stringify({ command: "Remove-Item -Recurse -Force ~" }) }),
      /deny/,
    );
    assert.equal(deny({ toolName: "bash", toolArgs: { command: "npm test" } }), "");
  });

  it("blocks the stop while trusted checks fail", async () => {
    const { repo, env } = await failingRepo();
    const output = JSON.parse(
      run("copilot.mjs", "stop", { cwd: repo, sessionId: "p", stopReason: "end_turn" }, env),
    ) as {
      decision: string;
    };
    assert.equal(output.decision, "block");
  });
});

describe("Antigravity adapter", () => {
  it("reads commands and target files from toolCall", () => {
    const stateDir = join(tmpdir(), "praxis-antigravity-state");
    const env = { PRAXIS_HOME: stateDir };
    const call = (name: string, args: object) => run("antigravity.mjs", "guard", { toolCall: { name, args } }, env);
    assert.match(call("run_command", { CommandLine: "git reset --hard", Cwd: tmpdir() }), /"decision":"deny"/);
    assert.match(call("write_to_file", { TargetFile: join(stateDir, "trust.json") }), /deny/);
    assert.equal(call("run_command", { CommandLine: "git status", Cwd: tmpdir() }), "");
  });

  it("asks the agent to continue while trusted checks fail", async () => {
    const { repo, env } = await failingRepo();
    const output = JSON.parse(run("antigravity.mjs", "stop", { workspacePaths: [repo], conversationId: "g" }, env)) as {
      decision: string;
    };
    assert.equal(output.decision, "continue");
  });
});

describe("OpenCode plugin", () => {
  it("blocks refused tools by throwing and prompts the session while checks fail", async () => {
    const { repo, env } = await failingRepo();
    process.env.PRAXIS_HOME = env.PRAXIS_HOME;
    try {
      const plugin = (await import(pathToFileURL(join(hooks, "opencode.mjs")).href)) as {
        default: {
          id: string;
          setup: unknown;
          server: (input: object) => Promise<{
            "tool.execute.before": (input: object, output: object) => Promise<void>;
            event: (input: object) => Promise<void>;
          }>;
        };
      };
      assert.equal(plugin.default.id, "praxis");
      assert.equal(typeof plugin.default.setup, "function");
      const prompts: unknown[] = [];
      const client = { session: { promptAsync: (options: unknown) => Promise.resolve(prompts.push(options)) } };
      const instance = await plugin.default.server({ client, directory: repo });
      await assert.rejects(
        instance["tool.execute.before"]({ tool: "bash" }, { args: { command: "git push -f" } }),
        /praxis guard/,
      );
      await instance["tool.execute.before"]({ tool: "bash" }, { args: { command: "npm test" } });
      const patchText = `*** Begin Patch\n*** Add File: ${join(env.PRAXIS_HOME, "trust.json")}\n+{}\n*** End Patch`;
      await assert.rejects(
        instance["tool.execute.before"]({ tool: "apply_patch" }, { args: { patchText } }),
        /praxis guard/,
      );
      await instance.event({ event: { type: "session.idle", properties: { sessionID: "o" } } });
      assert.equal(prompts.length, 1);
      assert.deepEqual((prompts[0] as { path: unknown }).path, { id: "o" });
    } finally {
      delete process.env.PRAXIS_HOME;
    }
  });
});

describe("hook registration", () => {
  async function context(): Promise<Context> {
    const home = await tempDir("praxis-register-");
    return { home, env: {}, packageRoot: root, stateDir: join(home, ".praxis") };
  }

  it("registers with every tool and removes only its own entries", async () => {
    const ctx = await context();
    const codexHooks = join(TOOLS.codex.configDir(ctx), "hooks.json");
    const cursorHooks = join(TOOLS.cursor.configDir(ctx), "hooks.json");
    const hermesConfig = join(TOOLS.hermes.configDir(ctx), "config.yaml");
    await mkdir(TOOLS.codex.configDir(ctx), { recursive: true });
    await mkdir(TOOLS.cursor.configDir(ctx), { recursive: true });
    await mkdir(TOOLS.hermes.configDir(ctx), { recursive: true });
    const codexMine = { hooks: { Stop: [{ hooks: [{ type: "command", command: "my-stop" }] }] } };
    const cursorMine = { version: 1, hooks: { stop: [{ command: "my-cursor-stop" }] } };
    await writeFile(codexHooks, JSON.stringify(codexMine));
    await writeFile(cursorHooks, JSON.stringify(cursorMine));
    await writeFile(hermesConfig, "model: hermes-4\n");

    const state = emptyState("test");
    const results = await installHooks(ctx, state, ["codex", "cursor", "opencode", "hermes"]);
    assert.deepEqual(
      results.map((r) => r.error),
      [undefined, undefined, undefined, undefined],
    );
    await saveState(ctx, state);

    const codex = JSON.parse(await readFile(codexHooks, "utf8")) as { hooks: Record<string, unknown[]> };
    assert.equal(codex.hooks.Stop?.length, 2);
    assert.equal(codex.hooks.PreToolUse?.length, 1);
    const cursor = JSON.parse(await readFile(cursorHooks, "utf8")) as {
      version: number;
      hooks: Record<string, unknown[]>;
    };
    assert.equal(cursor.version, 1);
    assert.equal(cursor.hooks.stop?.length, 2);
    assert.match(
      await readFile(hermesConfig, "utf8"),
      /^model: hermes-4\n# praxis:begin[\s\S]*pre_verify:[\s\S]*# praxis:end\n$/,
    );
    const plugin = join(TOOLS.opencode.configDir(ctx), "plugins", "praxis.js");
    assert.match(await readFile(plugin, "utf8"), /export \{ default \} from "file:/);

    await uninstallHooks(state);
    assert.deepEqual(JSON.parse(await readFile(codexHooks, "utf8")), codexMine);
    assert.deepEqual(JSON.parse(await readFile(cursorHooks, "utf8")), cursorMine);
    assert.equal(await readFile(hermesConfig, "utf8"), "model: hermes-4\n");
    await assert.rejects(readFile(plugin, "utf8"), { code: "ENOENT" });
  });

  it("keeps a user's hook that sits inside praxis's matcher group", async () => {
    const ctx = await context();
    const state = emptyState("test");
    await installHooks(ctx, state, ["claude"]);
    const settingsPath = join(TOOLS.claude.configDir(ctx), "settings.json");
    const settings = JSON.parse(await readFile(settingsPath, "utf8")) as {
      hooks: { Stop: { hooks: { type: string; command: string }[] }[] };
    };
    settings.hooks.Stop[0]?.hooks.push({ type: "command", command: "my-notify.sh" });
    await writeFile(settingsPath, JSON.stringify(settings));
    await uninstallHooks(state);
    const remaining = JSON.parse(await readFile(settingsPath, "utf8")) as typeof settings;
    assert.deepEqual(remaining.hooks.Stop, [{ hooks: [{ type: "command", command: "my-notify.sh" }] }]);
  });

  it("refuses hook files that are not UTF-8, and keeps going with the other tools", async () => {
    const ctx = await context();
    await mkdir(TOOLS.hermes.configDir(ctx), { recursive: true });
    const config = join(TOOLS.hermes.configDir(ctx), "config.yaml");
    const latin1 = Buffer.from("name: caf\xe9\n", "latin1");
    await writeFile(config, latin1);
    const results = await installHooks(ctx, emptyState("test"), ["hermes", "cursor"]);
    assert.match(results[0]?.error ?? "", /not UTF-8/);
    assert.equal(results[1]?.error, undefined);
    assert.deepEqual(await readFile(config), latin1);
  });

  it("restores a Hermes config without a final newline exactly", async () => {
    const ctx = await context();
    await mkdir(TOOLS.hermes.configDir(ctx), { recursive: true });
    const config = join(TOOLS.hermes.configDir(ctx), "config.yaml");
    await writeFile(config, "model: hermes-4");
    const state = emptyState("test");
    await installHooks(ctx, state, ["hermes"]);
    await uninstallHooks(state);
    assert.equal(await readFile(config, "utf8"), "model: hermes-4");
  });

  it("recognizes a Hermes hooks section behind a byte order mark or quotes", async () => {
    for (const existing of ["\uFEFFhooks:\n  on_session_end: []\n", '"hooks":\n  on_session_end: []\n']) {
      const ctx = await context();
      await mkdir(TOOLS.hermes.configDir(ctx), { recursive: true });
      await writeFile(join(TOOLS.hermes.configDir(ctx), "config.yaml"), existing);
      const [result] = await installHooks(ctx, emptyState("test"), ["hermes"]);
      assert.match(result?.error ?? "", /already has a hooks: section/);
    }
  });

  it("keeps uninstalling other tools when one hook file is damaged", async () => {
    const ctx = await context();
    const state = emptyState("test");
    await installHooks(ctx, state, ["claude", "cursor"]);
    await writeFile(join(TOOLS.claude.configDir(ctx), "settings.json"), "{ broken");
    const failures = await uninstallHooks(state);
    assert.equal(failures.length, 1);
    await assert.rejects(readFile(join(TOOLS.cursor.configDir(ctx), "hooks.json"), "utf8"), { code: "ENOENT" });
  });

  it("reports an edited Copilot hooks file it cannot remove, so the scripts it runs are kept", async () => {
    const ctx = await context();
    const state = emptyState("test");
    await installHooks(ctx, state, ["copilot"]);
    const file = join(TOOLS.copilot.configDir(ctx), "hooks", "praxis.json");
    await writeFile(file, (await readFile(file, "utf8")).replace('"version": 1', '"version": 1, "mine": true'));
    const failures = await uninstallHooks(state);
    assert.deepEqual(
      failures.map((failure) => failure.tool),
      ["copilot"],
    );
    assert.match(failures[0]?.error ?? "", /changed after praxis installed it/);
    await readFile(file, "utf8");
  });

  it("refuses a praxis home whose path a Windows shell would expand", async () => {
    const base = await context();
    const ctx = { ...base, stateDir: join(base.home, "a$b%PATH%") };
    const [result] = await installHooks(ctx, emptyState("test"), ["claude"]);
    if (process.platform === "win32") {
      assert.match(result?.error ?? "", /cannot contain/);
      await assert.rejects(readFile(join(TOOLS.claude.configDir(ctx), "settings.json")), { code: "ENOENT" });
    } else {
      assert.equal(result?.error, undefined);
    }
  });

  it("registers commands that run the hooks with this Node, without needing node on PATH", async () => {
    // A space and a typographic apostrophe, as in a Windows profile named O’Brien; PowerShell treats ’ as a quote.
    const base = await context();
    const ctx = { ...base, stateDir: join(base.home, "O’Brien praxis") };
    await installHooks(ctx, emptyState("test"), ["claude", "cursor"]);
    const claude = JSON.parse(await readFile(join(TOOLS.claude.configDir(ctx), "settings.json"), "utf8")) as {
      hooks: { PreToolUse: { hooks: { command: string }[] }[] };
    };
    const cursor = JSON.parse(await readFile(join(TOOLS.cursor.configDir(ctx), "hooks.json"), "utf8")) as {
      hooks: { beforeShellExecution: { command: string }[] };
    };
    const env: Record<string, string | undefined> = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => key.toLowerCase() !== "path"),
    );
    env.PATH = "";
    env.PRAXIS_HOME = ctx.stateDir;
    const windows = process.platform === "win32";
    // Claude Code runs hooks with a POSIX shell (Git Bash on Windows) and Cursor with PowerShell on Windows; cmd.exe
    // stands in for the POSIX shell on Windows here, since Git Bash may be absent. Both forms work in both.
    const runIn = (shell: string | true, command: string, input: object): string => {
      const result = spawnSync(command, { shell, input: JSON.stringify(input), env, encoding: "utf8" });
      assert.equal(result.status, 0, `${command}\n${result.stderr}`);
      return result.stdout;
    };
    const claudeCommand = claude.hooks.PreToolUse[0]?.hooks[0]?.command ?? "";
    assert.ok(claudeCommand.includes(process.execPath.replaceAll("\\", "/")), claudeCommand);
    assert.match(
      runIn(windows ? true : "/bin/sh", claudeCommand, { tool_name: "Bash", tool_input: { command: "git push -f" } }),
      /"permissionDecision":"deny".*force-pushing/,
    );
    const powershell = join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    const cursorCommand = cursor.hooks.beforeShellExecution[0]?.command ?? "";
    assert.match(
      runIn(windows ? powershell : "/bin/sh", cursorCommand, { command: "git push -f" }),
      /"permission":"deny".*force-pushing/,
    );
  });

  it("lets installed hook scripts find their praxis home without PRAXIS_HOME", async () => {
    const ctx = await context();
    const state = emptyState("test");
    await installHooks(ctx, state, ["claude"]);
    await saveState(ctx, state);
    const env: Record<string, string | undefined> = { ...process.env };
    delete env.PRAXIS_HOME;
    const result = spawnSync(process.execPath, [join(ctx.stateDir, "hooks", "claude.mjs"), "guard"], {
      input: JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(ctx.stateDir, "trust.json") } }),
      encoding: "utf8",
      env,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /"permissionDecision":"deny".*praxis's own state/);
    await readFile(join(ctx.stateDir, "log", "events.jsonl"), "utf8");
  });

  it("keeps the hook scripts and their state while a registration it could not remove still runs them", async () => {
    const ctx = await context();
    const state = emptyState("test");
    await installHooks(ctx, state, ["claude", "cursor"]);
    await saveState(ctx, state);
    const settings = join(TOOLS.claude.configDir(ctx), "settings.json");
    await writeFile(settings, "{ broken");

    const failures = await uninstallHooks(state);
    assert.deepEqual(
      failures.map((failure) => failure.tool),
      ["claude"],
    );
    await uninstall(ctx, state, failures);
    await readFile(join(ctx.stateDir, "hooks", "claude.mjs"), "utf8");
    await readFile(join(ctx.stateDir, "hooks", "lib", "guard-core.mjs"), "utf8");
    const left = await loadState(ctx);
    assert.ok(left);
    assert.deepEqual(Object.keys(left.hooks ?? {}), ["claude"]);

    await writeFile(settings, "{}");
    const retry = await uninstallHooks(left);
    assert.deepEqual(retry, []);
    await uninstall(ctx, left, retry);
    assert.equal(await loadState(ctx), undefined);
    await assert.rejects(readFile(join(ctx.stateDir, "hooks", "claude.mjs"), "utf8"), { code: "ENOENT" });
  });

  it("registers Copilot and Antigravity hooks and removes only its own", async () => {
    const ctx = await context();
    const agyHooks = join(TOOLS.antigravity.configDir(ctx), "config", "hooks.json");
    await mkdir(join(TOOLS.antigravity.configDir(ctx), "config"), { recursive: true });
    const mine = { mine: { Stop: [{ type: "command", command: "my-stop" }] } };
    await writeFile(agyHooks, JSON.stringify(mine));
    const state = emptyState("test");
    const results = await installHooks(ctx, state, ["copilot", "antigravity"]);
    assert.deepEqual(
      results.map((r) => r.error),
      [undefined, undefined],
    );
    const copilot = JSON.parse(await readFile(join(TOOLS.copilot.configDir(ctx), "hooks", "praxis.json"), "utf8")) as {
      hooks: { preToolUse: unknown[]; agentStop: unknown[] };
    };
    assert.equal(copilot.hooks.preToolUse.length, 1);
    const agy = JSON.parse(await readFile(agyHooks, "utf8")) as Record<string, unknown>;
    assert.deepEqual(Object.keys(agy).sort(), ["mine", "praxis"]);
    await uninstallHooks(state);
    assert.deepEqual(JSON.parse(await readFile(agyHooks, "utf8")), mine);
    await assert.rejects(readFile(join(TOOLS.copilot.configDir(ctx), "hooks", "praxis.json"), "utf8"), {
      code: "ENOENT",
    });
  });

  it("will not edit a Hermes config that already has hooks, and says what to add", async () => {
    const ctx = await context();
    await mkdir(TOOLS.hermes.configDir(ctx), { recursive: true });
    const config = join(TOOLS.hermes.configDir(ctx), "config.yaml");
    await writeFile(config, "hooks:\n  on_session_end: []\n");
    const [result] = await installHooks(ctx, emptyState("test"), ["hermes"]);
    assert.match(result?.error ?? "", /already has a hooks: section[\s\S]*pre_tool_call/);
    assert.equal(await readFile(config, "utf8"), "hooks:\n  on_session_end: []\n");
  });

  it("will not replace someone else's OpenCode plugin file", async () => {
    const ctx = await context();
    const plugin = join(TOOLS.opencode.configDir(ctx), "plugins", "praxis.js");
    await mkdir(join(TOOLS.opencode.configDir(ctx), "plugins"), { recursive: true });
    await writeFile(plugin, "export const Mine = 1;\n");
    const [result] = await installHooks(ctx, emptyState("test"), ["opencode"]);
    assert.match(result?.error ?? "", /not managed by praxis/);
    assert.equal(await readFile(plugin, "utf8"), "export const Mine = 1;\n");
  });
});
