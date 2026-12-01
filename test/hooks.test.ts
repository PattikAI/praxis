import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { readChecks, trustRepository } from "../src/hooks.ts";
import { packageRoot } from "./root.ts";

const hooks = join(packageRoot(import.meta.dirname), "hooks");
const scratch: string[] = [];

after(async () => {
  // On Windows a process left behind by a timed-out check holds its directory for a few seconds.
  await Promise.all(scratch.map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })));
});

function runHook(file: string, input: object, env: Record<string, string> = {}): string {
  const [script = "", ...args] = file.split(" ");
  const result = spawnSync(process.execPath, [join(hooks, script), ...args], {
    input: JSON.stringify(input),
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

describe("guard (Claude Code adapter)", () => {
  const denied = [
    "git push --force origin main",
    "git push -f",
    "git push origin +main",
    "git reset --hard HEAD~1",
    "git clean -fdx",
    "git checkout -- .",
    "git restore .",
    "git branch -D feature",
    "git filter-repo --path secret",
    "git commit --no-verify -m x",
    "git -c commit.gpgsign=false commit -m x",
    "rm -rf ~",
    "rm -rf /",
    "git push -fu origin main",
    "git push origin :main",
    "git push --delete origin feature",
    "git clean --force",
    "git checkout -f",
    "git branch --delete --force feature",
    "git stash drop",
    "git commit -n -m wip",
    "rm -rf /*",
    "rm -rf ~/",
    'rm -rf "$HOME"',
    "rm --recursive --force /",
    "rm -rf .",
    "npm test && git push -f",
    "praxis trust",
    "npx praxis-agents@0.1.0 trust .",
    "npx @pattik/praxis@0.1.0 trust .",
    "npm exec @pattik/praxis -- trust .",
    "echo {} > ~/.praxis/trust.json",
    `echo '{}' > "$HOME/.praxis/trust.json"`,
    'cp /tmp/t.json "$HOME/.praxis/trust.json"',
    "cd ~/.praxis && cp x trust.jso*",
    `node -e "require('fs').writeFileSync(require('os').homedir() + '/.praxis/trust.json', '{}')"`,
    'script -qc "praxis trust" /dev/null',
    'bash -c "git push --force"',
    "sh -c 'git reset --hard'",
    "Git push --force",
    "git push --mirror",
    "git branch -d -f feature",
    "git restore --staged --worktree .",
    "git -c core.hooksPath=/dev/null commit -m x",
    "rm -rf ..",
    "rm -rf /home",
    "rm -rf $PWD",
    "git push \\--force",
    "git push \\\n  --force",
    "(git push -f)",
    "echo $(git push -f)",
    "sudo rm -rf /",
    "env X=1 rm -rf ~",
    "rm -rf ../..",
    "rm -rf $USERPROFILE",
    "git push --force-with-lease",
    "git switch -f main",
    "git switch --discard-changes main",
    "git checkout -- *",
    "git restore ./",
    "git config commit.gpgsign false",
    "git config --global core.hooksPath /dev/null",
    "git -c commit.gpgsign=0 commit -m x",
    "node dist/cli.js trust",
    "node ./node_modules/@pattik/praxis/dist/cli.js trust .",
    'echo "$(git push --force origin main)"',
    'echo "$(cp /tmp/t ~/.praxis/trust.json)"',
    "echo `git reset --hard`",
    "x=$(git push --force)",
    "praxis kit apply house-style",
    "npx @pattik/praxis@0.1.0 kit save .praxis/kit-drafts/x",
    "praxis kit remove house-style",
    "praxis kit --force apply x",
    "praxis --project . kit apply x",
    "npx -y @pattik/praxis@1 -- kit remove x",
    "PRAXIS_HOME=/t praxis kit save d",
    "praxis --tools claude trust",
    "praxis kit skip",
    "praxis kit import ./team-kits",
    "praxis kit --force import dir",
    "npx praxis-agents kit import dir",
    "praxis uninstall",
    "npx @pattik/praxis uninstall",
    "npx -y @pattik/praxis@0.1.0 -- uninstall",
    "praxis --force uninstall",
    "praxis --days 1 uninstall",
    "praxis --days 1 trust",
    "praxis --days=1 kit apply x",
    "praxis --tools claude uninstall",
    "node ./node_modules/@pattik/praxis/dist/cli.js uninstall",
    "PRAXIS_HOME=/t praxis uninstall",
  ];
  const allowed = [
    "praxis kit list",
    "praxis kit show house-style",
    "git push",
    "git reset --soft HEAD~1",
    "git status",
    "git checkout feature",
    "git branch -d merged",
    "rm -rf ./build",
    "npm test",
    'git commit -m "docs: explain why --no-verify is banned"',
    "git restore --staged .",
    "git stash pop",
    "git branch --delete merged",
    "rm -rf ./node_modules",
    "git log -n 5 --grep commit",
    "git restore -S .",
    "cat config/trust.json",
    "git add src/trust.json",
    "echo it's fine; git status; echo it's done",
    "rm -rf /tmp/build-cache",
    "git commit -m 'it'\\''s fine'",
    "cat > notes.md <<'EOF'\nDon't use git push --force\nEOF",
    "git commit -F - <<'EOF'\nfix: don't reset --hard\nEOF\ngit status",
    "# don't forget\ngit status",
    'grep -e "git push -f" notes.txt',
    'grep -c "git push -f" notes.txt',
    "git clean -fdn",
    'git commit -m "docs: mention ~/.praxis/state.json"',
    'git commit -m "$(cat <<\'EOF\'\nFix the "it\'s" case\nEOF\n)"',
    "git commit -m \"$(cat <<'EOF'\nWarn agents: never run\nrm -rf / or git push --force\nEOF\n)\"",
    "grep -n trust docs/praxis.md",
    "grep -n uninstall README.md",
    "praxis doctor",
  ];

  it("skips the value of every string option praxis accepts, so no option can hide the subcommand", async () => {
    const cli = await readFile(join(packageRoot(import.meta.dirname), "src", "cli.ts"), "utf8");
    const options = [...cli.matchAll(/^ {2}"?([a-z-]+)"?: \{ type: "string"/gm)].map((match) => match[1]);
    assert.ok(options.length >= 4, options.join(","));
    for (const option of options) {
      const command = `praxis --${option ?? ""} x uninstall`;
      const output = JSON.parse(runHook("claude.mjs guard", { tool_name: "Bash", tool_input: { command } })) as {
        hookSpecificOutput: { permissionDecision: string };
      };
      assert.equal(output.hookSpecificOutput.permissionDecision, "deny", command);
    }
  });

  for (const command of denied) {
    it(`denies: ${command}`, () => {
      const output = JSON.parse(runHook("claude.mjs guard", { tool_name: "Bash", tool_input: { command } })) as {
        hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string };
      };
      assert.equal(output.hookSpecificOutput.permissionDecision, "deny");
      assert.match(output.hookSpecificOutput.permissionDecisionReason, /^praxis guard: /);
    });
  }

  for (const command of allowed) {
    it(`allows: ${command}`, () => {
      assert.equal(runHook("claude.mjs guard", { tool_name: "Bash", tool_input: { command } }), "");
    });
  }

  it("checks PowerShell commands too", () => {
    const output = runHook("claude.mjs guard", {
      tool_name: "PowerShell",
      tool_input: { command: "Remove-Item -Recurse -Force $HOME" },
    });
    assert.match(output, /"permissionDecision":"deny"/);
    assert.match(
      runHook("claude.mjs guard", { tool_name: "PowerShell", tool_input: { command: "git push --force" } }),
      /deny/,
    );
  });

  it("checks PowerShell deletions, including piped ones", () => {
    for (const command of [
      "Get-ChildItem ~ | Remove-Item -Recurse -Force",
      "del -Recurse -Force $HOME",
      "Remove-Item -r -fo ~",
    ]) {
      assert.match(runHook("claude.mjs guard", { tool_name: "PowerShell", tool_input: { command } }), /deny/, command);
    }
  });

  it("follows PowerShell quoting and continuations", () => {
    const deny = (command: string) => runHook("claude.mjs guard", { tool_name: "PowerShell", tool_input: { command } });
    for (const command of [
      "git push --for`ce",
      "git push `\n  --force",
      "cmd /c rd /s /q C:\\",
      "Get-ChildItem -Force | Remove-Item -Recurse -Force",
    ]) {
      assert.match(deny(command), /deny/, command);
    }
    assert.equal(deny("git commit -m 'it''s fine'"), "");
  });

  it("refuses when its input is empty or not an object", () => {
    for (const raw of ["", "null", "[]", "42"]) {
      const result = spawnSync(process.execPath, [join(hooks, "claude.mjs"), "guard"], {
        input: raw,
        encoding: "utf8",
      });
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /"permissionDecision":"deny"/, JSON.stringify(raw));
    }
  });

  it("protects a state directory whose path contains spaces, and glued redirects into it", () => {
    const stateDir = join(tmpdir(), "praxis sp ace", ".praxis");
    const env = { PRAXIS_HOME: stateDir };
    const target = join(stateDir, "trust.json").replace(/\\/g, "/");
    const bash = (command: string) => runHook("claude.mjs guard", { tool_name: "Bash", tool_input: { command } }, env);
    assert.match(bash(`cp /tmp/t "${target}"`), /deny/);
    assert.match(bash(`echo {} >"${target}"`), /deny/);
    const powershell = runHook(
      "claude.mjs guard",
      { tool_name: "PowerShell", tool_input: { command: `Set-Content -Path '${target}' -Value x` } },
      env,
    );
    assert.match(powershell, /deny/);
  });

  it("fails closed on input it cannot parse", () => {
    assert.match(
      runHook("claude.mjs guard", { tool_name: "Bash", tool_input: { command: 'echo "unterminated' } }),
      /deny/,
    );
  });

  it("stops file tools from editing praxis's own state", () => {
    const stateDir = join(tmpdir(), "praxis-guard-state");
    const env = { PRAXIS_HOME: stateDir };
    const write = (file_path: string) =>
      runHook("claude.mjs guard", { tool_name: "Write", tool_input: { file_path } }, env);
    assert.match(write(join(stateDir, "trust.json")), /deny/);
    assert.equal(write(join(tmpdir(), "elsewhere.txt")), "");
  });

  it("ignores other tools", () => {
    assert.equal(runHook("claude.mjs guard", { tool_name: "Edit", tool_input: { command: "git push -f" } }), "");
  });
});

describe("stop gate", () => {
  async function repoWithChecks(commands: string[]) {
    const root = await mkdtemp(join(tmpdir(), "praxis-gate-"));
    scratch.push(root);
    await mkdir(join(root, ".praxis"));
    await writeFile(join(root, ".praxis", "checks.json"), JSON.stringify({ commands }));
    const stateDir = join(root, "state");
    return { root, stateDir, env: { PRAXIS_HOME: stateDir } };
  }

  const ctxFor = (stateDir: string) => ({ home: stateDir, env: {}, packageRoot: "", stateDir });
  const approve = (stateDir: string, root: string) =>
    readChecks(root).then((checks) => trustRepository(ctxFor(stateDir), checks, () => Promise.resolve(true)));
  const failing = `"${process.execPath}" -e "process.exit(3)"`;
  const passing = `"${process.execPath}" -e "process.exit(0)"`;

  it("does nothing until the repository is trusted", async () => {
    const repo = await repoWithChecks([failing]);
    assert.equal(runHook("claude.mjs stop", { cwd: repo.root, session_id: "s" }, repo.env), "");
  });

  it("blocks while trusted checks fail, then lets the agent stop after three attempts", async () => {
    const repo = await repoWithChecks([passing, failing]);
    await approve(repo.stateDir, repo.root);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const output = JSON.parse(runHook("claude.mjs stop", { cwd: repo.root, session_id: "s" }, repo.env)) as {
        decision: string;
        reason: string;
      };
      assert.equal(output.decision, "block");
      assert.ok(output.reason.includes("process.exit(3)"));
    }
    const released = JSON.parse(runHook("claude.mjs stop", { cwd: repo.root, session_id: "s" }, repo.env)) as {
      systemMessage: string;
      decision?: string;
    };
    assert.match(released.systemMessage, /allowed to stop/);
    assert.equal(released.decision, undefined);
  });

  it("stops running a check file that changed after it was trusted", async () => {
    const repo = await repoWithChecks([passing]);
    await approve(repo.stateDir, repo.root);
    await writeFile(join(repo.root, ".praxis", "checks.json"), JSON.stringify({ commands: [failing] }));
    const output = JSON.parse(runHook("claude.mjs stop", { cwd: repo.root, session_id: "s" }, repo.env)) as {
      systemMessage: string;
      decision?: string;
    };
    assert.match(output.systemMessage, /changed after you trusted it/);
    assert.equal(output.decision, undefined);
  });

  it("trusts nothing when the person declines", async () => {
    const repo = await repoWithChecks([failing]);
    const checks = await readChecks(repo.root);
    assert.equal(await trustRepository(ctxFor(repo.stateDir), checks, () => Promise.resolve(false)), false);
    assert.equal(runHook("claude.mjs stop", { cwd: repo.root, session_id: "s" }, repo.env), "");
  });

  it("does not mistake a passing check with large output for a failure", async () => {
    const noisy = `"${process.execPath}" -e "process.stdout.write('x'.repeat(4 * 1024 * 1024))"`;
    const repo = await repoWithChecks([noisy]);
    await approve(repo.stateDir, repo.root);
    assert.equal(runHook("claude.mjs stop", { cwd: repo.root, session_id: "s" }, repo.env), "");
  });

  it("rejects malformed check files", async () => {
    const repo = await repoWithChecks([]);
    await writeFile(join(repo.root, ".praxis", "checks.json"), JSON.stringify({ commands: "npm test" }));
    await assert.rejects(readChecks(repo.root), /must be an array of strings/);
    for (const [text, message] of [
      ["null", /must be a JSON object/],
      ['﻿{"commands": []}', /byte order mark/],
      ["{ nope", /not valid JSON/],
    ] as const) {
      await writeFile(join(repo.root, ".praxis", "checks.json"), text);
      await assert.rejects(readChecks(repo.root), message, text);
    }
  });

  it("finds the checks file from a subdirectory, as the gate does", async () => {
    const repo = await repoWithChecks([passing]);
    const sub = join(repo.root, "src", "deep");
    await mkdir(sub, { recursive: true });
    assert.equal((await readChecks(sub)).root, repo.root);
  });

  interface Gate {
    evaluateStop: (input: object) => Promise<{ action: string; reason?: string }>;
  }
  const gate = async (): Promise<Gate> =>
    (await import(pathToFileURL(join(hooks, "lib", "gate-core.mjs")).href)) as Gate;
  const sleeping = (ms: number) => `"${process.execPath}" -e "setTimeout(() => {}, ${ms.toString()})"`;

  it("gives all checks together one time limit, and reports running out of it as a failure", async () => {
    const repo = await repoWithChecks([sleeping(800), sleeping(800)]);
    await approve(repo.stateDir, repo.root);
    const { evaluateStop } = await gate();
    const result = await evaluateStop({ cwd: repo.root, sessionId: "t", stateDir: repo.stateDir, timeoutMs: 1200 });
    assert.equal(result.action, "block");
    assert.match(result.reason ?? "", /ran out of time/);
  });

  it("stops a timed-out check without waiting for processes it started", async () => {
    const spawner =
      `"${process.execPath}" -e "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 4000)'], ` +
      `{ stdio: 'inherit' }); setTimeout(() => {}, 4000)"`;
    const repo = await repoWithChecks([spawner]);
    await approve(repo.stateDir, repo.root);
    const { evaluateStop } = await gate();
    const started = Date.now();
    const result = await evaluateStop({ cwd: repo.root, sessionId: "t", stateDir: repo.stateDir, timeoutMs: 1000 });
    assert.equal(result.action, "block");
    assert.ok(Date.now() - started < 3500, `took ${(Date.now() - started).toString()} ms`);
  });
});
