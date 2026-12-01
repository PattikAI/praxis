import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";

import { blockSeparator, blockVersion, detectEol, removeBlock, renderBlock, upsertBlock } from "../src/block.ts";
import { detectTools, doctor } from "../src/doctor.ts";
import { installHooks, uninstallHooks } from "../src/hooks.ts";
import { applyInstall, planInstall, uninstall } from "../src/plan.ts";
import { renderAgent } from "../src/render.ts";
import { loadStandard, type Standard } from "../src/standard.ts";
import { assertInside, emptyState, loadState, saveState, statePath, withLock, writeFileAtomic } from "../src/state.ts";
import { type Context, parseReviewerModels, TOOL_IDS, TOOLS } from "../src/tools.ts";
import { packageRoot as findPackageRoot } from "./root.ts";

const packageRoot = findPackageRoot(import.meta.dirname);
let standard: Standard;
const scratch: string[] = [];

async function makeContext(): Promise<Context> {
  const home = await mkdtemp(join(tmpdir(), "praxis-test-"));
  scratch.push(home);
  return { home, env: {}, packageRoot, stateDir: join(home, ".praxis") };
}

async function install(ctx: Context, tools = [...TOOL_IDS], force = false) {
  const state = await loadState(ctx);
  const operations = await planInstall(ctx, standard, state ?? emptyState(standard.version), {
    tools,
    reviewerModels: {},
  });
  return { operations, result: await applyInstall(ctx, standard, state, operations, force) };
}

before(async () => {
  standard = await loadStandard(packageRoot);
});

after(async () => {
  await Promise.all(scratch.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("managed block", () => {
  it("creates, appends and replaces without touching user content", () => {
    const fresh = upsertBlock(undefined, "rules", "1.0.0");
    assert.equal(fresh, renderBlock("rules", "1.0.0"));
    const appended = upsertBlock("# Mine\n", "rules", "1.0.0");
    assert.ok(appended.startsWith("# Mine\n\n<!-- praxis:begin 1.0.0 -->"));
    const replaced = upsertBlock(appended, "new rules", "2.0.0");
    assert.ok(replaced.startsWith("# Mine\n"));
    assert.ok(replaced.includes("new rules") && !replaced.includes("\nrules\n"));
    assert.equal(blockVersion(replaced), "2.0.0");
  });

  it("restores the exact original bytes on removal", () => {
    for (const original of ["# Mine\n", "no final newline", "# Mine\n\n", "a\r\nb\r\n", "mixed\r\nends\nhere\n"]) {
      const withBlock = upsertBlock(original, "rules", "1.0.0");
      assert.equal(removeBlock(withBlock, blockSeparator(original)), original, JSON.stringify(original));
    }
    assert.equal(removeBlock(renderBlock("rules", "1.0.0")), "");
    assert.equal(removeBlock("no block\n"), "no block\n");
  });

  it("writes the block with the file's dominant line ending and leaves the rest alone", () => {
    const original = "line one\r\nline two\nline three\r\n";
    const updated = upsertBlock(original, "rules", "1.0.0");
    assert.ok(updated.startsWith(original));
    assert.equal(detectEol(original), "\r\n");
    assert.ok(!updated.slice(original.length).replace(/\r\n/g, "").includes("\n"));
  });

  it("rejects a begin marker without an end marker, naming the file", () => {
    assert.throws(
      () => upsertBlock("<!-- praxis:begin 1 -->\noops", "rules", "1.0.0", "CLAUDE.md"),
      /CLAUDE\.md: found/,
    );
  });
});

describe("standard", () => {
  it("ships the core, nine skills and two reviewers", () => {
    assert.ok(standard.core.includes("<security>"));
    assert.equal(standard.skills.length, 9);
    assert.deepEqual(standard.agents.map((agent) => agent.name).sort(), [
      "praxis-reviewer",
      "praxis-security-reviewer",
    ]);
  });
});

describe("agent rendering", () => {
  const agent = { name: "praxis-reviewer", description: 'Reads "diffs": carefully', body: "Review it.\n" };

  it("makes each tool's reviewer as read-only as the tool allows", () => {
    assert.match(renderAgent("claude", agent, undefined), /permissionMode: plan/);
    assert.match(renderAgent("copilot", agent, undefined), /tools: \["read", "search"\]/);
    assert.match(renderAgent("opencode", agent, undefined), /action: edit\n {4}resource: "\*"\n {4}effect: deny/);
    assert.match(renderAgent("cursor", agent, undefined), /readonly: true/);
    assert.match(renderAgent("antigravity", agent, undefined), /commandExecutionPolicy: "off"/);
  });

  it("quotes descriptions and pins models when asked", () => {
    assert.match(renderAgent("claude", agent, "opus"), /description: "Reads \\"diffs\\": carefully"\n/);
    assert.match(renderAgent("claude", agent, "opus"), /\nmodel: "opus"\n/);
    const codex = renderAgent("codex", agent, "gpt-6-astra");
    assert.match(codex, /^name = "praxis-reviewer"\n/);
    assert.match(codex, /\nmodel = "gpt-6-astra"\n/);
    assert.match(codex, /developer_instructions = '''\nReview it.\n'''\n$/);
  });

  it("refuses bodies that would break a TOML literal block", () => {
    assert.throws(() => renderAgent("codex", { ...agent, body: "a ''' b" }, undefined), /TOML literal/);
  });
});

describe("install lifecycle", () => {
  it("installs everything, then is a no-op the second time", async () => {
    const ctx = await makeContext();
    const first = await install(ctx);
    assert.equal(first.result.skipped.length, 0);
    assert.ok(first.operations.every((op) => op.status === "create"));
    const claudeMd = await readFile(join(ctx.home, ".claude", "CLAUDE.md"), "utf8");
    assert.equal(blockVersion(claudeMd), standard.version);
    await readFile(join(ctx.home, ".claude", "skills", "praxis-verify", "SKILL.md"), "utf8");
    await readFile(join(ctx.home, ".codex", "agents", "praxis-reviewer.toml"), "utf8");
    await readFile(join(ctx.home, ".gemini", "config", "agents", "praxis-reviewer.md"), "utf8");

    const second = await install(ctx);
    assert.ok(second.operations.every((op) => op.status === "unchanged"));
  });

  it("keeps the user's own instructions and refuses to overwrite files it does not own", async () => {
    const ctx = await makeContext();
    await mkdir(join(ctx.home, ".claude", "skills", "praxis-debug"), { recursive: true });
    await writeFile(join(ctx.home, ".claude", "CLAUDE.md"), "# My rules\n");
    const foreign = join(ctx.home, ".claude", "skills", "praxis-debug", "SKILL.md");
    await writeFile(foreign, "someone else's skill\n");

    const { result } = await install(ctx, ["claude"]);
    assert.deepEqual(
      result.skipped.map((op) => op.path),
      [resolve(foreign)],
    );
    assert.equal(await readFile(foreign, "utf8"), "someone else's skill\n");
    assert.ok((await readFile(join(ctx.home, ".claude", "CLAUDE.md"), "utf8")).startsWith("# My rules\n"));

    const forced = await install(ctx, ["claude"], true);
    assert.equal(forced.result.backups.length, 1);
    assert.equal(await readFile(`${foreign}.praxis-backup`, "utf8"), "someone else's skill\n");
  });

  it("uninstalls cleanly but keeps files the user edited", async () => {
    const ctx = await makeContext();
    await mkdir(join(ctx.home, ".claude"), { recursive: true });
    await writeFile(join(ctx.home, ".claude", "CLAUDE.md"), "# My rules\n");
    await install(ctx, ["claude", "codex"]);
    const edited = join(ctx.home, ".claude", "agents", "praxis-reviewer.md");
    await writeFile(edited, "my tweaks\n");

    const state = await loadState(ctx);
    assert.ok(state);
    const result = await uninstall(ctx, state);
    assert.deepEqual(
      result.kept.map((item) => item.path),
      [resolve(edited)],
    );
    assert.equal(await readFile(join(ctx.home, ".claude", "CLAUDE.md"), "utf8"), "# My rules\n");
    await assert.rejects(readFile(join(ctx.home, ".codex", "AGENTS.md"), "utf8"), { code: "ENOENT" });
    await assert.rejects(readFile(join(ctx.home, ".claude", "skills", "praxis-verify", "SKILL.md")), {
      code: "ENOENT",
    });
    assert.equal(await loadState(ctx), undefined);
  });

  it("installs into a project and links CLAUDE.md to AGENTS.md", async () => {
    const ctx = await makeContext();
    const project = join(ctx.home, "repo");
    await mkdir(project);
    await writeFile(join(project, "CLAUDE.md"), "# Repo notes\n");
    const operations = await planInstall(ctx, standard, emptyState(standard.version), {
      tools: [],
      reviewerModels: {},
      project,
    });
    await applyInstall(ctx, standard, undefined, operations, false);
    assert.ok((await readFile(join(project, "AGENTS.md"), "utf8")).includes("<engineering>"));
    const claude = await readFile(join(project, "CLAUDE.md"), "utf8");
    assert.ok(claude.startsWith("# Repo notes\n") && claude.includes("\n@AGENTS.md\n"));
  });

  it("refuses to write a project's instruction file through a symbolic link", async (t) => {
    const ctx = await makeContext();
    const project = join(ctx.home, "repo");
    const outside = join(ctx.home, "outside.md");
    await mkdir(project);
    await writeFile(outside, "# Not the project's\n");
    try {
      await symlink(outside, join(project, "AGENTS.md"));
    } catch {
      t.skip("symlinks need Developer Mode on Windows");
      return;
    }
    await assert.rejects(
      planInstall(ctx, standard, emptyState(standard.version), { tools: [], reviewerModels: {}, project }),
      /AGENTS\.md is a symbolic link/,
    );
    assert.equal(await readFile(outside, "utf8"), "# Not the project's\n");
  });

  it("refuses a CLAUDE.md linked outside the project, and leaves one linked to AGENTS.md alone", async (t) => {
    const ctx = await makeContext();
    const project = join(ctx.home, "repo");
    const outside = join(ctx.home, "outside.md");
    await mkdir(project);
    await writeFile(outside, "# Not the project's\n");
    try {
      await symlink(outside, join(project, "CLAUDE.md"));
    } catch {
      t.skip("symlinks need Developer Mode on Windows");
      return;
    }
    const plan = () =>
      planInstall(ctx, standard, emptyState(standard.version), { tools: [], reviewerModels: {}, project });
    await assert.rejects(plan(), /CLAUDE\.md is a symbolic link/);
    await rm(join(project, "CLAUDE.md"));
    await symlink("AGENTS.md", join(project, "CLAUDE.md"));
    assert.deepEqual(
      (await plan()).map((op) => op.path),
      [join(resolve(project), "AGENTS.md")],
    );
  });

  it("refuses a target below a junction or symbolic link inside a directory", async () => {
    const ctx = await makeContext();
    const root = join(ctx.home, "repo");
    const elsewhere = join(ctx.home, "elsewhere");
    await mkdir(root);
    await mkdir(elsewhere);
    // Junctions need no special rights on Windows; elsewhere this makes an ordinary directory link.
    await symlink(elsewhere, join(root, "linked"), "junction");
    await assert.rejects(assertInside(root, join(root, "linked", "AGENTS.md")), /linked is a symbolic link/);
    await assert.rejects(assertInside(root, join(ctx.home, "AGENTS.md")), /outside the project/);
    await assertInside(root, join(root, "AGENTS.md"));
  });
});

describe("claude hooks", () => {
  it("merges into existing settings and removes only its own entries", async () => {
    const ctx = await makeContext();
    const settingsPath = join(TOOLS.claude.configDir(ctx), "settings.json");
    await mkdir(TOOLS.claude.configDir(ctx), { recursive: true });
    const mine = {
      theme: "dark",
      hooks: { PreToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: "my-check" }] }] },
    };
    await writeFile(settingsPath, JSON.stringify(mine));
    const state = emptyState(standard.version);

    await installHooks(ctx, state, ["claude"]);
    await installHooks(ctx, state, ["claude"]);
    const installed = JSON.parse(await readFile(settingsPath, "utf8")) as typeof mine & {
      hooks: Record<string, unknown[]>;
    };
    assert.equal(installed.theme, "dark");
    assert.equal(installed.hooks.PreToolUse.length, 2);
    assert.equal(installed.hooks.Stop?.length, 1);

    await uninstallHooks(state);
    assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), mine);
  });
});

describe("claude hooks on a fresh machine", () => {
  it("deletes the settings file it created when uninstalling", async () => {
    const ctx = await makeContext();
    const state = emptyState(standard.version);
    await installHooks(ctx, state, ["claude"]);
    await uninstallHooks(state);
    await assert.rejects(readFile(join(TOOLS.claude.configDir(ctx), "settings.json")), { code: "ENOENT" });
  });
});

describe("robustness", () => {
  it("keeps Windows line endings in the user's instruction file", async () => {
    const ctx = await makeContext();
    await mkdir(join(ctx.home, ".claude"), { recursive: true });
    const path = join(ctx.home, ".claude", "CLAUDE.md");
    const original = "# My rules\r\nUse tabs.\r\n";
    await writeFile(path, original);
    await install(ctx, ["claude"]);
    const installed = await readFile(path, "utf8");
    assert.ok(installed.startsWith(original));
    assert.equal(installed.replace(/\r\n/g, "").includes("\n"), false, "every line ending is CRLF");
    assert.ok((await install(ctx, ["claude"])).operations.every((op) => op.status === "unchanged"));
    const state = await loadState(ctx);
    assert.ok(state);
    await uninstall(ctx, state);
    assert.equal(await readFile(path, "utf8"), original);
  });

  it("explains a corrupt state file instead of crashing", async () => {
    const ctx = await makeContext();
    await mkdir(ctx.stateDir, { recursive: true });
    await writeFile(statePath(ctx), "{ not json");
    await assert.rejects(loadState(ctx), /not a valid praxis state file/);
    await writeFile(statePath(ctx), JSON.stringify({ version: "1", files: [], blocks: {} }));
    await assert.rejects(loadState(ctx), /bad files table/);
  });

  it("refuses to run two installs at once", async () => {
    const ctx = await makeContext();
    await withLock(ctx, async () => {
      await assert.rejects(
        withLock(ctx, () => Promise.resolve()),
        /another praxis command is running/,
      );
    });
    await withLock(ctx, () => Promise.resolve());
  });

  it("validates reviewer models", () => {
    assert.deepEqual(parseReviewerModels(["claude=opus", "opencode=openai/gpt-5.6#high"]), {
      claude: "opus",
      opencode: "openai/gpt-5.6#high",
    });
    for (const bad of ["claude", "nope=opus", "claude=", "claude=two words", "claude=a\nmodel: x"]) {
      assert.throws(() => parseReviewerModels([bad]), /--reviewer-model/, bad);
    }
  });

  it("writes through a symlinked dotfile instead of replacing the link", async (t) => {
    const ctx = await makeContext();
    const real = join(ctx.home, "dotfiles", "CLAUDE.md");
    const link = join(ctx.home, "CLAUDE.md");
    await mkdir(dirname(real), { recursive: true });
    await writeFile(real, "old\n");
    try {
      await symlink(real, link);
    } catch {
      t.skip("symlinks need Developer Mode on Windows");
      return;
    }
    await writeFileAtomic(link, "new\n");
    assert.ok((await lstat(link)).isSymbolicLink());
    assert.equal(await readFile(real, "utf8"), "new\n");
  });

  it("leaves hooks that only look like praxis's alone", async () => {
    const ctx = await makeContext();
    const settingsPath = join(TOOLS.claude.configDir(ctx), "settings.json");
    await mkdir(TOOLS.claude.configDir(ctx), { recursive: true });
    const mine = { hooks: { Stop: [{ hooks: [{ type: "command", command: "node ~/dev/praxis/hooks/mine.mjs" }] }] } };
    await writeFile(settingsPath, JSON.stringify(mine));
    const state = emptyState(standard.version);
    await installHooks(ctx, state, ["claude"]);
    await saveState(ctx, state);
    await uninstallHooks(state);
    assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), mine);
  });
});

describe("file safety", () => {
  it("never edits an instruction file that is not UTF-8, even with --force", async () => {
    const ctx = await makeContext();
    await mkdir(join(ctx.home, ".claude"), { recursive: true });
    const path = join(ctx.home, ".claude", "CLAUDE.md");
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("# Mine\r\n", "utf16le")]);
    await writeFile(path, utf16);
    const { result } = await install(ctx, ["claude"], true);
    assert.ok(result.skipped.some((op) => op.path === resolve(path) && (op.reason ?? "").includes("not UTF-8")));
    assert.deepEqual(await readFile(path), utf16);
  });

  it("restores whitespace-only and BOM-only project files exactly", async () => {
    for (const original of ["\n", "  \n", "\r\n", "\uFEFF"]) {
      const ctx = await makeContext();
      const project = join(ctx.home, "repo");
      await mkdir(project);
      await writeFile(join(project, "AGENTS.md"), original);
      const operations = await planInstall(ctx, standard, emptyState(standard.version), {
        tools: [],
        reviewerModels: {},
        project,
      });
      await applyInstall(ctx, standard, undefined, operations, false);
      const state = await loadState(ctx);
      assert.ok(state);
      await uninstall(ctx, state);
      assert.equal(await readFile(join(project, "AGENTS.md"), "utf8"), original, JSON.stringify(original));
    }
  });

  it("treats UTF-16 without a byte order mark as unreadable", async () => {
    const ctx = await makeContext();
    await mkdir(join(ctx.home, ".claude"), { recursive: true });
    const path = join(ctx.home, ".claude", "CLAUDE.md");
    const utf16 = Buffer.from("# Mine\n", "utf16le");
    await writeFile(path, utf16);
    const { result } = await install(ctx, ["claude"], true);
    assert.ok(result.skipped.some((op) => op.path === resolve(path)));
    assert.deepEqual(await readFile(path), utf16);
  });

  it("keeps a UTF-8 byte order mark", async () => {
    const ctx = await makeContext();
    await mkdir(join(ctx.home, ".claude"), { recursive: true });
    const path = join(ctx.home, ".claude", "CLAUDE.md");
    await writeFile(path, "\uFEFF# Mine\n");
    await install(ctx, ["claude"]);
    const state = await loadState(ctx);
    assert.ok(state);
    await uninstall(ctx, state);
    assert.equal(await readFile(path, "utf8"), "\uFEFF# Mine\n");
  });

  it("never overwrites an earlier backup", async () => {
    const ctx = await makeContext();
    const skill = join(ctx.home, ".claude", "skills", "praxis-debug", "SKILL.md");
    await mkdir(dirname(skill), { recursive: true });
    await writeFile(skill, "original\n");
    await install(ctx, ["claude"], true);
    await writeFile(skill, "edited\n");
    await install(ctx, ["claude"], true);
    assert.equal(await readFile(`${skill}.praxis-backup`, "utf8"), "original\n");
    assert.equal(await readFile(`${skill}.praxis-backup-1`, "utf8"), "edited\n");
  });

  it("takes over a lock left by a process that no longer exists", async () => {
    const ctx = await makeContext();
    await mkdir(ctx.stateDir, { recursive: true });
    await writeFile(join(ctx.stateDir, "lock"), "2147483646");
    assert.equal(await withLock(ctx, () => Promise.resolve("ran")), "ran");
  });

  it("refuses a malformed hooks entry in settings.json instead of overwriting it", async () => {
    const ctx = await makeContext();
    await mkdir(TOOLS.claude.configDir(ctx), { recursive: true });
    await writeFile(join(TOOLS.claude.configDir(ctx), "settings.json"), JSON.stringify({ hooks: null }));
    const [result] = await installHooks(ctx, emptyState(standard.version), ["claude"]);
    assert.match(result?.error ?? "", /"hooks" is not an object/);
  });
});

describe("doctor", () => {
  it("detects tools and flags conflicting skills", async () => {
    const ctx = await makeContext();
    await mkdir(join(ctx.home, ".claude", "skills", "using-superpowers"), { recursive: true });
    assert.deepEqual(await detectTools(ctx), ["claude"]);
    const findings = await doctor(ctx, undefined, standard.version);
    assert.ok(findings.some((finding) => finding.level === "info" && finding.message.includes("using-superpowers")));
    assert.ok(findings.some((finding) => finding.message.includes("Docker Sandboxes (sbx)")));
  });

  it("flags hooks without the kit offer only for tools that record their session hook", async () => {
    const ctx = await makeContext();
    const predates = (state: Parameters<typeof doctor>[1]) =>
      doctor(ctx, state, standard.version).then((findings) =>
        findings.filter((finding) => finding.message.includes("predate the kit offer")),
      );
    const copilotAndHermes = {
      ...emptyState(standard.version),
      hooks: {
        copilot: { path: "praxis.json", created: true, commands: ["0123abcd"] },
        hermes: { path: "config.yaml", created: false, commands: [] },
      },
    };
    assert.deepEqual(await predates(copilotAndHermes), []);
    const oldClaude = {
      ...copilotAndHermes,
      hooks: {
        ...copilotAndHermes.hooks,
        claude: { path: "settings.json", created: false, commands: ['node "x/claude.mjs" guard'] },
      },
    };
    const [finding] = await predates(oldClaude);
    assert.match(finding?.message ?? "", /Claude Code/);
  });

  it("warns when the Node.js the hooks run has gone", async () => {
    const ctx = await makeContext();
    const gone = join(ctx.home, "old-node", "bin", "node");
    const node = process.execPath.replaceAll("\\", "/");
    const state = {
      ...emptyState(standard.version),
      hooks: {
        claude: { path: "settings.json", created: false, commands: [`'${gone}' 'x/claude.mjs' guard`] },
        cursor: { path: "hooks.json", created: false, commands: [`& '${node}' 'x/cursor.mjs' guard`] },
      },
    };
    const messages = (await doctor(ctx, state, standard.version)).map((finding) => finding.message);
    assert.equal(messages.filter((message) => message.includes("no longer exists")).length, 1);
    assert.ok(messages.some((message) => message.includes(gone) && message.includes("praxis install --hooks")));
  });
});

describe("rule IDs", () => {
  it("gives every core rule a unique, sequential ID within its section", async () => {
    const core = await readFile(join(packageRoot, "standard", "core.md"), "utf8");
    const prefixes: Record<string, string> = {
      approach: "APP",
      engineering: "ENG",
      security: "SEC",
      verification: "VER",
      review: "REV",
      writing: "WRI",
      conduct: "CON",
    };
    for (const [, section, body] of core.matchAll(/<([a-z]+)>\n([\s\S]*?)\n<\/\1>/g)) {
      const bullets = (body ?? "").split("\n").filter((line) => line.startsWith("- "));
      assert.ok(bullets.length > 0, section);
      bullets.forEach((line, index) => {
        assert.ok(line.startsWith(`- [${prefixes[section ?? ""] ?? "?"}-${(index + 1).toString()}] `), line);
      });
    }
  });
});
