import { join } from "node:path";

export const TOOL_IDS = ["claude", "codex", "copilot", "opencode", "cursor", "antigravity", "hermes"] as const;
export type ToolId = (typeof TOOL_IDS)[number];

export interface Context {
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly packageRoot: string;
  readonly stateDir: string;
}

export interface ToolAdapter {
  readonly id: ToolId;
  readonly name: string;
  /** Directory whose presence means the tool is set up on this machine. */
  readonly configDir: (ctx: Context) => string;
  /** User-level instruction file, or undefined when the tool keeps user rules outside files. */
  readonly instructions: (ctx: Context) => string | undefined;
  readonly skillsDir: (ctx: Context) => string;
  /** Directory for reviewer agent files, or undefined when the tool defines subagents another way. */
  readonly agentsDir: ((ctx: Context) => string) | undefined;
  readonly agentExtension: string;
  /** Command names that indicate the tool's CLI is installed, for cross-model review. */
  readonly commands: readonly string[];
  readonly notes: readonly string[];
}

/** An environment setting, treating an empty value as unset. */
export function setting(env: Context["env"], name: string): string | undefined {
  const value = env[name];
  return value === undefined || value === "" ? undefined : value;
}

const claudeHome = (ctx: Context): string => setting(ctx.env, "CLAUDE_CONFIG_DIR") ?? join(ctx.home, ".claude");
const codexHome = (ctx: Context): string => setting(ctx.env, "CODEX_HOME") ?? join(ctx.home, ".codex");
const copilotHome = (ctx: Context): string => setting(ctx.env, "COPILOT_HOME") ?? join(ctx.home, ".copilot");
const opencodeHome = (ctx: Context): string =>
  join(setting(ctx.env, "XDG_CONFIG_HOME") ?? join(ctx.home, ".config"), "opencode");
const cursorHome = (ctx: Context): string => join(ctx.home, ".cursor");
const geminiHome = (ctx: Context): string => join(ctx.home, ".gemini");
const hermesHome = (ctx: Context): string => setting(ctx.env, "HERMES_HOME") ?? join(ctx.home, ".hermes");

export const TOOLS: Readonly<Record<ToolId, ToolAdapter>> = {
  claude: {
    id: "claude",
    name: "Claude Code",
    configDir: claudeHome,
    instructions: (ctx) => join(claudeHome(ctx), "CLAUDE.md"),
    skillsDir: (ctx) => join(claudeHome(ctx), "skills"),
    agentsDir: (ctx) => join(claudeHome(ctx), "agents"),
    agentExtension: ".md",
    commands: ["claude"],
    notes: [],
  },
  codex: {
    id: "codex",
    name: "OpenAI Codex",
    configDir: codexHome,
    instructions: (ctx) => join(codexHome(ctx), "AGENTS.md"),
    skillsDir: (ctx) => join(ctx.home, ".agents", "skills"),
    agentsDir: (ctx) => join(codexHome(ctx), "agents"),
    agentExtension: ".toml",
    commands: ["codex"],
    notes: [
      "Codex subagents inherit the parent session's sandbox, so the reviewers are read-only by instruction only.",
    ],
  },
  copilot: {
    id: "copilot",
    name: "GitHub Copilot CLI",
    configDir: copilotHome,
    instructions: (ctx) => join(copilotHome(ctx), "copilot-instructions.md"),
    skillsDir: (ctx) => join(copilotHome(ctx), "skills"),
    agentsDir: (ctx) => join(copilotHome(ctx), "agents"),
    agentExtension: ".agent.md",
    commands: ["copilot"],
    notes: [],
  },
  opencode: {
    id: "opencode",
    name: "OpenCode",
    configDir: opencodeHome,
    instructions: (ctx) => join(opencodeHome(ctx), "AGENTS.md"),
    skillsDir: (ctx) => join(opencodeHome(ctx), "skills"),
    agentsDir: (ctx) => join(opencodeHome(ctx), "agents"),
    agentExtension: ".md",
    commands: ["opencode"],
    notes: [],
  },
  cursor: {
    id: "cursor",
    name: "Cursor / Grok Build",
    configDir: cursorHome,
    instructions: () => undefined,
    skillsDir: (ctx) => join(cursorHome(ctx), "skills"),
    agentsDir: (ctx) => join(cursorHome(ctx), "agents"),
    agentExtension: ".md",
    commands: ["cursor-agent", "grok"],
    notes: [
      "Cursor keeps user rules in its settings UI, not in a file. Paste standard/core.md into Customize > Rules, " +
        "or install the standard into each project with `praxis install --project`.",
    ],
  },
  antigravity: {
    id: "antigravity",
    name: "Google Antigravity",
    configDir: geminiHome,
    instructions: (ctx) => join(geminiHome(ctx), "AGENTS.md"),
    skillsDir: (ctx) => join(geminiHome(ctx), "config", "skills"),
    agentsDir: (ctx) => join(geminiHome(ctx), "config", "agents"),
    agentExtension: ".md",
    commands: ["agy"],
    notes: [],
  },
  hermes: {
    id: "hermes",
    name: "Nous Research Hermes Agent",
    configDir: hermesHome,
    // Hermes reads global instructions from SOUL.md; project files (AGENTS.md and others) are separate.
    instructions: (ctx) => join(hermesHome(ctx), "SOUL.md"),
    skillsDir: (ctx) => join(hermesHome(ctx), "skills"),
    agentsDir: undefined,
    agentExtension: ".md",
    commands: ["hermes"],
    notes: [
      "Hermes defines subagents with its delegate_task tool rather than files, so no reviewer agents are installed; " +
        "the praxis-review skill still guides independent review.",
    ],
  },
};

export function isToolId(value: string): value is ToolId {
  return (TOOL_IDS as readonly string[]).includes(value);
}

const MODEL_ID = /^[\w.:@/#-]+$/;

/** Parse repeated `--reviewer-model <tool>=<model>` values, splitting on the first `=` only. */
export function parseReviewerModels(values: readonly string[]): Partial<Record<ToolId, string>> {
  const models: Partial<Record<ToolId, string>> = {};
  for (const value of values) {
    const split = value.indexOf("=");
    const tool = value.slice(0, split);
    const model = value.slice(split + 1);
    if (split <= 0 || !isToolId(tool) || !MODEL_ID.test(model)) {
      throw new Error(
        `--reviewer-model expects <tool>=<model>, with a tool from ${TOOL_IDS.join(", ")} ` +
          "and a model id of letters, digits and . _ : @ / # -",
      );
    }
    models[tool] = model;
  }
  return models;
}
