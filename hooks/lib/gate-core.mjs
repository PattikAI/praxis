// praxis gate core: decides whether an agent may end its turn. When the repository has a .praxis/checks.json
// whose exact content the user trusted with `praxis trust`, the agent may not finish while those checks fail.
// After three blocked attempts in a session it lets the agent stop and says so once, so a broken or flaky
// check cannot trap it in a loop; the count resets when the checks pass.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { clearTimeout, setTimeout } from "node:timers";

import { defaultStateDir } from "./home.mjs";
import { logEvent } from "./log.mjs";

export const MAX_BLOCKS = 3;
/** All checks together; inside the 1800-second stop hook timeout that src/hooks.ts registers. */
const DEFAULT_TIMEOUT_MS = 25 * 60 * 1000;
const OUTPUT_TAIL_CHARS = 64 * 1024;

/**
 * Run one check in a shell. Resolves to `{ code, signal, timedOut, output }`, where output is the tail of
 * stdout followed by the tail of stderr.
 */
function runCheck(command, cwd, timeoutMs) {
  return new Promise((done) => {
    const posix = process.platform !== "win32";
    const tails = { stdout: "", stderr: "" };
    let settled = false;
    let timer;
    const finish = (result) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        done({ ...result, output: `${tails.stdout}${tails.stderr}` });
      }
    };
    let child;
    try {
      // On POSIX the check gets its own process group, so a timeout can stop everything it started.
      child = spawn(command, {
        cwd,
        shell: true,
        detached: posix,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (error) {
      tails.stderr = String(error.message);
      finish({ code: null, signal: null, timedOut: false });
      return;
    }
    for (const name of ["stdout", "stderr"]) {
      child[name].setEncoding("utf8");
      child[name].on("data", (chunk) => {
        tails[name] = (tails[name] + chunk).slice(-OUTPUT_TAIL_CHARS);
      });
    }
    timer = setTimeout(
      () => {
        try {
          if (posix) {
            process.kill(-child.pid, "SIGKILL");
          } else {
            child.kill();
          }
        } catch {
          // Already exited.
        }
        // Processes the check started can outlive it and keep its output open; stop reading instead of waiting.
        child.stdout.destroy();
        child.stderr.destroy();
        finish({ code: null, signal: "SIGKILL", timedOut: true });
      },
      Math.max(0, timeoutMs),
    );
    child.on("error", (error) => {
      tails.stderr += String(error.message);
      finish({ code: null, signal: null, timedOut: false });
    });
    child.on("close", (code, signal) => finish({ code, signal, timedOut: false }));
  });
}

const lastLines = (text) => text.trim().split("\n").slice(-15).join("\n");

function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
}

function findChecks(start) {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    try {
      return { root: dir, text: readFileSync(join(dir, ".praxis", "checks.json"), "utf8") };
    } catch {
      if (dirname(dir) === dir) {
        return undefined;
      }
    }
  }
}

function saveCounter(path, blocks) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ blocks }));
}

/**
 * Decide whether the agent working in `cwd` may stop. Checks run asynchronously, so a host that calls this
 * in-process (the OpenCode plugin) is not frozen while they run. `timeoutMs` bounds all the checks together.
 *
 * Resolves to `{ action: "allow" }`, `{ action: "block", reason }` to make the agent continue, or
 * `{ action: "notice", message }` to allow while telling the user something.
 */
export async function evaluateStop({
  tool = "unknown",
  cwd,
  sessionId,
  stateDir = defaultStateDir(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const home = resolve(stateDir);
  const checks = findChecks(cwd ?? process.cwd());
  if (checks === undefined) {
    return { action: "allow" };
  }

  // The commands come from the exact text that was hashed, never from a second read of the file.
  const trusted = readJson(join(home, "trust.json"), {});
  const digest = createHash("sha256").update(checks.text).digest("hex");
  const key = process.platform === "win32" ? checks.root.toLowerCase() : checks.root;
  let commands;
  try {
    commands = JSON.parse(checks.text).commands;
  } catch {
    commands = undefined;
  }
  const record = (outcome) => logEvent({ tool, kind: "gate", outcome, project: checks.root }, home);
  if (trusted[key] !== digest || !Array.isArray(commands)) {
    if (trusted[key] !== undefined) {
      record("untrusted-change");
    }
    return trusted[key] === undefined
      ? { action: "allow" }
      : {
          action: "notice",
          message:
            `praxis gate: ${join(checks.root, ".praxis", "checks.json")} changed after you trusted it, so its ` +
            "checks are not being run. Review it and run `praxis trust` again to re-enable them.",
        };
  }

  const counterPath = join(home, "gate", `${String(sessionId ?? "unknown").replace(/[^\w-]/g, "_")}.json`);
  const blocks = readJson(counterPath, { blocks: 0 }).blocks;
  if (blocks > MAX_BLOCKS) {
    return { action: "allow" }; // this session already used its attempts and was told so
  }

  // One deadline for every check, so together they finish before the host gives up on the hook.
  const deadline = Date.now() + timeoutMs;
  const limit = `${Math.round(timeoutMs / 1000).toString()}-second limit`;
  const failures = [];
  for (const command of commands) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      failures.push(`$ ${command}\nnot run: the checks ran out of time (${limit} for all of them)`);
      continue;
    }
    const result = await runCheck(command, checks.root, remaining);
    if (result.timedOut) {
      const output = lastLines(result.output);
      failures.push(
        `$ ${command}\nstopped: the checks ran out of time (${limit} for all of them)${output ? `\n${output}` : ""}`,
      );
    } else if (result.code !== 0) {
      const status =
        result.code === null ? `was killed by ${String(result.signal)}` : `exited with code ${result.code}`;
      failures.push(`$ ${command}\n${lastLines(result.output) || status}`);
    }
  }

  if (failures.length === 0) {
    if (blocks > 0) {
      saveCounter(counterPath, 0);
    }
    record(blocks > 0 ? "recovered" : "passed");
    return { action: "allow" };
  }
  saveCounter(counterPath, blocks + 1);
  record(blocks >= MAX_BLOCKS ? "gave-up" : "blocked");
  if (blocks >= MAX_BLOCKS) {
    return {
      action: "notice",
      message:
        `praxis gate: checks are still failing after ${MAX_BLOCKS.toString()} attempts, so the agent was allowed ` +
        "to stop. Review the failures before relying on this work.",
    };
  }
  return {
    action: "block",
    reason:
      "praxis gate: the repository's checks are failing, so the work is not done yet.\n\n" +
      failures.join("\n\n") +
      "\n\nFix the cause. If you cannot, stop and report the failure and what you tried to the user.",
  };
}
