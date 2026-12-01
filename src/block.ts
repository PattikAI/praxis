const BEGIN = /<!-- praxis:begin[^>]*-->/;
const END = "<!-- praxis:end -->";
const PROJECT_URL = "https://codeberg.org/pattik/praxis";

export type Eol = "\n" | "\r\n";

/** The line ending a file mostly uses; LF for new or single-line files. */
export function detectEol(text: string): Eol {
  const crlf = text.match(/\r\n/g)?.length ?? 0;
  const lf = (text.match(/\n/g)?.length ?? 0) - crlf;
  return crlf > lf ? "\r\n" : "\n";
}

/** Render the managed block that carries `content`, using `eol` for every line ending. */
export function renderBlock(content: string, version: string, eol: Eol = "\n"): string {
  return [
    `<!-- praxis:begin ${version} -->`,
    `<!-- Managed by praxis (${PROJECT_URL}). Edits inside this block are replaced on update; run \`praxis uninstall\` to remove it. -->`,
    "",
    content.trimEnd(),
    "",
    END,
    "",
  ]
    .join("\n")
    .replace(/\n/g, eol);
}

function locate(text: string, source: string): { start: number; end: number } | undefined {
  const begin = BEGIN.exec(text);
  if (begin === null) {
    return undefined;
  }
  const endIndex = text.indexOf(END, begin.index);
  if (endIndex === -1) {
    throw new Error(`${source}: found a praxis:begin marker without a matching praxis:end marker`);
  }
  let end = endIndex + END.length;
  if (text.startsWith("\r\n", end)) {
    end += 2;
  } else if (text[end] === "\n") {
    end += 1;
  }
  return { start: begin.index, end };
}

/**
 * Insert or replace the managed block in `existing`. Only the block's own bytes change: the rest of the file,
 * including its line endings, is kept exactly. The block uses the file's dominant line ending.
 */
export function upsertBlock(existing: string | undefined, content: string, version: string, source = "file"): string {
  if (existing === undefined || existing === "") {
    return renderBlock(content, version);
  }
  const eol = detectEol(existing);
  const block = renderBlock(content, version, eol);
  const span = locate(existing, source);
  if (span !== undefined) {
    return existing.slice(0, span.start) + block + existing.slice(span.end);
  }
  return existing + blockSeparator(existing) + block;
}

/** The text praxis inserts between existing content and an appended block: enough for one blank line. */
export function blockSeparator(existing: string): string {
  const eol = detectEol(existing);
  return existing === "" || /\r?\n\r?\n$/.test(existing) ? "" : /\r?\n$/.test(existing) ? eol : eol + eol;
}

/** Whether `text` already contains a managed block. */
export function hasBlock(text: string): boolean {
  return BEGIN.test(text);
}

/**
 * Remove the managed block. When the block ends the file and `separator` is what praxis inserted before it,
 * that separator is removed too, so the file returns to its exact original bytes. A file that only ever held
 * the block becomes empty.
 */
export function removeBlock(existing: string, separator?: string, source = "file"): string {
  const span = locate(existing, source);
  if (span === undefined) {
    return existing;
  }
  const after = existing.slice(span.end);
  let before = existing.slice(0, span.start);
  if (after === "" && separator !== undefined && before.endsWith(separator)) {
    before = before.slice(0, before.length - separator.length);
  }
  return before + after;
}

/** Return the version recorded in the managed block, or undefined if there is no block. */
export function blockVersion(text: string): string | undefined {
  return /<!-- praxis:begin (\S+) -->/.exec(text)?.[1];
}
