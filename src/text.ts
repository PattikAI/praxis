import { createHash } from "node:crypto";

export interface Frontmatter {
  readonly fields: Readonly<Record<string, string>>;
  readonly body: string;
}

/** Parse the flat `key: value` frontmatter used by the praxis standard files. */
export function parseFrontmatter(text: string, source: string): Frontmatter {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (match?.[1] === undefined || match[2] === undefined) {
    throw new Error(`${source}: missing frontmatter`);
  }
  const fields: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    if (line.trim() === "") {
      continue;
    }
    const colon = line.indexOf(":");
    if (colon <= 0) {
      throw new Error(`${source}: unsupported frontmatter line: ${line}`);
    }
    fields[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  return { fields, body: match[2] };
}

/** Quote a string as a YAML double-quoted scalar (JSON strings are valid YAML). */
export function yamlString(value: string): string {
  return JSON.stringify(value);
}

/** Quote a string as a TOML basic string. */
export function tomlString(value: string): string {
  return JSON.stringify(value);
}

/** Return the body as a TOML multi-line literal string. */
export function tomlLiteralBlock(value: string): string {
  if (value.includes("'''")) {
    throw new Error("text cannot be written as a TOML literal block because it contains '''");
  }
  return `'''\n${value}'''`;
}

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n");
}
