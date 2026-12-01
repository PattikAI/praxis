// praxis plugin for OpenCode. The installer writes a one-line plugin into ~/.config/opencode/plugins/ that
// re-exports this module's default export, which carries both plugin APIs:
//
// - `server` (plugin API v1, OpenCode 1.18.29 and later): https://opencode.ai/docs/plugins/
// - `setup` (plugin API v2, OpenCode 2): https://opencode.ai/docs/build/plugins and
//   https://opencode.ai/docs/build/plugins/migrate-v1. OpenCode marks v2 as beta, so every v2 call is
//   checked before use.
//
// Before a tool runs, the guard checks bash commands and file edits, including paths named inside patch text,
// and throws to block a refused action. When a session goes idle, the stop gate runs the trusted checks
// asynchronously and, if they fail, sends the agent a follow-up prompt. OpenCode has no limit of its own on
// such prompts, so the gate's applies.

import { evaluateStop } from "./lib/gate-core.mjs";
import { checkEdits, checkShell } from "./lib/guard-core.mjs";
import { logGuard } from "./lib/log.mjs";

function refusal(tool, args, cwd) {
  let reason;
  try {
    reason = tool === "bash" ? checkShell(args?.command, "posix") : checkEdits(args, cwd);
  } catch (error) {
    reason = `the guard failed (${error.message}), so the action is refused`;
  }
  logGuard("opencode", reason, cwd);
  return reason === undefined
    ? undefined
    : `praxis guard: ${reason}. If the user explicitly asked for this, ask them to run it themselves.`;
}

/** Plugin API v1: a function returning hooks. */
export async function server({ client, directory }) {
  return {
    "tool.execute.before": async (input, output) => {
      const message = refusal(input.tool, output.args, directory);
      if (message !== undefined) {
        throw new Error(message);
      }
    },
    event: async ({ event }) => {
      if (event.type !== "session.idle") {
        return;
      }
      const sessionID = event.properties.sessionID;
      const result = await evaluateStop({ tool: "opencode", cwd: directory, sessionId: sessionID });
      if (result.action === "block") {
        await client.session.promptAsync({
          path: { id: sessionID },
          body: { parts: [{ type: "text", text: result.reason }] },
        });
      }
    },
  };
}

/** Plugin API v2: registers hooks on the context and returns a cleanup function. */
export async function setup(ctx) {
  const directory = ctx.directory ?? ctx.project?.directory ?? process.cwd();
  if (typeof ctx.tool?.hook === "function") {
    await ctx.tool.hook("execute.before", (event) => {
      const message = refusal(event.tool, event.input, directory);
      if (message !== undefined) {
        throw new Error(message);
      }
    });
  }
  const controller = new AbortController();
  if (typeof ctx.event?.subscribe === "function" && typeof ctx.session?.prompt === "function") {
    void (async () => {
      for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
        if (event.type !== "session.idle") {
          continue;
        }
        const sessionID = event.properties?.sessionID;
        const result = await evaluateStop({ tool: "opencode", cwd: directory, sessionId: sessionID });
        if (result.action === "block") {
          await ctx.session.prompt({ sessionID, text: result.reason });
        }
      }
    })().catch(() => undefined);
  }
  return () => controller.abort();
}

export default { id: "praxis", server, setup };
