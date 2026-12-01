import type { AgentSpec } from "./standard.ts";
import { tomlLiteralBlock, tomlString, yamlString } from "./text.ts";
import type { ToolId } from "./tools.ts";

function markdownAgent(frontmatter: readonly string[], body: string): string {
  return ["---", ...frontmatter, "---", "", body.trimEnd(), ""].join("\n");
}

/**
 * Render a reviewer agent in the target tool's own format, as read-only as that tool allows.
 *
 * `model` pins the reviewer to a specific model; without it the tool's default applies. Formats follow:
 * - Claude Code: https://code.claude.com/docs/en/sub-agents
 * - Codex: https://learn.chatgpt.com/docs/agent-configuration/subagents.md (agents inherit the parent sandbox)
 * - Copilot CLI: https://docs.github.com/en/copilot/reference/custom-agents-configuration
 * - OpenCode: https://opencode.ai/docs/agents/ (the current `permissions` list format)
 * - Cursor / Grok Build: https://docs.grok.com/build/agents-window/subagents
 * - Antigravity: https://antigravity.google/docs/subagents/
 */
export function renderAgent(tool: ToolId, agent: AgentSpec, model: string | undefined): string {
  const name = `name: ${agent.name}`;
  const description = `description: ${yamlString(agent.description)}`;
  switch (tool) {
    case "claude":
      return markdownAgent(
        [
          name,
          description,
          "tools: Read, Grep, Glob",
          "permissionMode: plan",
          ...(model === undefined ? [] : [`model: ${yamlString(model)}`]),
        ],
        agent.body,
      );
    case "codex":
      return [
        `name = ${tomlString(agent.name)}`,
        `description = ${tomlString(agent.description)}`,
        ...(model === undefined ? [] : [`model = ${tomlString(model)}`]),
        `developer_instructions = ${tomlLiteralBlock(agent.body.trimEnd() + "\n")}`,
        "",
      ].join("\n");
    case "copilot":
      return markdownAgent(
        [
          name,
          description,
          'tools: ["read", "search"]',
          ...(model === undefined ? [] : [`model: ${yamlString(model)}`]),
        ],
        agent.body,
      );
    case "opencode":
      return markdownAgent(
        [
          description,
          "mode: subagent",
          ...(model === undefined ? [] : [`model: ${yamlString(model)}`]),
          "permissions:",
          "  - action: edit",
          '    resource: "*"',
          "    effect: deny",
          "  - action: shell",
          '    resource: "*"',
          "    effect: deny",
        ],
        agent.body,
      );
    case "cursor":
      return markdownAgent(
        [name, description, `model: ${yamlString(model ?? "inherit")}`, "readonly: true"],
        agent.body,
      );
    case "antigravity":
      return markdownAgent(
        [
          name,
          description,
          "tools: [view_file, grep_search]",
          "mainAgent: false",
          `model: ${yamlString(model ?? "inherit")}`,
          'commandExecutionPolicy: "off"',
        ],
        agent.body,
      );
    case "hermes":
      throw new Error("Hermes defines subagents with its delegate_task tool, not agent files");
  }
}
