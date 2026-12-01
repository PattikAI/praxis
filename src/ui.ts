import { homedir } from "node:os";
import { createInterface } from "node:readline/promises";

/**
 * Terminal output in one visual language: a left rail that ties the steps of a command together, one symbol
 * per state, and colour only where it carries meaning. Output degrades to plain text when it is piped, when
 * NO_COLOR is set or when the terminal is dumb, so logs and scripts read the same words without the styling.
 */

type Env = Readonly<Record<string, string | undefined>>;

export interface Stream {
  readonly isTTY?: boolean;
  readonly columns?: number;
  write(text: string): unknown;
}

const CODES = {
  bold: [1, 22],
  dim: [2, 22],
  red: [31, 39],
  green: [32, 39],
  yellow: [33, 39],
  gray: [90, 39],
} as const;

export type Style = keyof typeof CODES;

const UNICODE = {
  start: "┌",
  rail: "│",
  end: "└",
  step: "◇",
  active: "◆",
  ok: "✓",
  warn: "▲",
  error: "✕",
  info: "·",
  add: "+",
  change: "~",
  skip: "!",
  frames: ["◐", "◓", "◑", "◒"],
};

const ASCII = {
  start: "+",
  rail: "|",
  end: "+",
  step: "o",
  active: "*",
  ok: "ok",
  warn: "!!",
  error: "x",
  info: "-",
  add: "+",
  change: "~",
  skip: "!",
  frames: ["-", "\\", "|", "/"],
};

export type Mark = "ok" | "warn" | "error" | "info" | "add" | "change" | "skip";

const MARK_STYLE: Record<Mark, Style> = {
  ok: "green",
  warn: "yellow",
  error: "red",
  info: "gray",
  add: "green",
  change: "yellow",
  skip: "yellow",
};

export interface Spinner {
  update(text: string): void;
  stop(mark: Mark, text: string): void;
}

export class Ui {
  readonly color: boolean;
  readonly live: boolean;
  private readonly symbols: typeof UNICODE;

  /** The symbol that marks a step waiting on the user. */
  get activeSymbol(): string {
    return this.symbols.active;
  }

  private readonly out: Stream;

  constructor(out: Stream, env: Env = process.env) {
    this.out = out;
    const dumb = env.TERM === "dumb";
    const forced = env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== "0";
    this.color = forced || (out.isTTY === true && !dumb && env.NO_COLOR === undefined);
    this.live = out.isTTY === true && !dumb && env.CI === undefined;
    this.symbols = dumb || env.PRAXIS_ASCII !== undefined ? ASCII : UNICODE;
  }

  paint(style: Style, text: string): string {
    if (!this.color) {
      return text;
    }
    const [open, close] = CODES[style];
    return `\u001b[${open.toString()}m${text}\u001b[${close.toString()}m`;
  }

  private print(text: string): void {
    this.out.write(`${text}\n`);
  }

  /** The command's title line. */
  intro(title: string, detail = ""): void {
    this.print(
      `${this.paint("gray", this.symbols.start)}  ${this.paint("bold", title)} ${this.paint("dim", detail)}`.trimEnd(),
    );
    this.gap();
  }

  /** An empty rail line between groups. */
  gap(): void {
    this.print(this.paint("gray", this.symbols.rail));
  }

  /** A completed step, with optional detail lines under it. */
  step(title: string, lines: readonly string[] = [], active = false): void {
    const symbol = active ? this.paint("green", this.symbols.active) : this.paint("gray", this.symbols.step);
    this.print(`${symbol}  ${title}`);
    for (const line of lines) {
      this.line(line);
    }
    this.gap();
  }

  /** A line of detail on the rail, wrapped to the terminal's width so the rail stays unbroken. */
  line(text: string): void {
    const width = this.live && this.out.columns !== undefined ? Math.max(40, this.out.columns - 4) : 0;
    for (const part of text.split("\n")) {
      for (const row of width > 0 ? wrap(part, width) : [part]) {
        this.print(`${this.paint("gray", this.symbols.rail)}${row === "" ? "" : `  ${row}`}`);
      }
    }
  }

  /** A marked item on the rail: `✓ text`, `▲ text` and so on. */
  item(mark: Mark, text: string, note = ""): void {
    const symbol = this.paint(MARK_STYLE[mark], this.symbols[mark]);
    this.line(`${symbol} ${text}${note === "" ? "" : `  ${this.paint("dim", note)}`}`);
  }

  /** The closing line of a command. */
  outro(text: string, mark?: Mark): void {
    const lead = mark === undefined ? "" : `${this.paint(MARK_STYLE[mark], this.symbols[mark])} `;
    this.print(`${this.paint("gray", this.symbols.end)}  ${lead}${text}`);
  }

  /** Keys and values aligned in two columns. */
  table(rows: readonly (readonly [string, string])[]): string[] {
    const width = Math.max(0, ...rows.map(([key]) => key.length));
    return rows.map(([key, value]) => `${this.paint("dim", key.padEnd(width))}  ${value}`);
  }

  /**
   * A spinner for work that takes noticeable time. On a live terminal it animates in place; otherwise it
   * prints only the final line, so logs carry no animation frames.
   */
  spinner(text: string): Spinner {
    let current = text;
    let frame = 0;
    const render = (): void => {
      const symbol = this.paint("green", this.symbols.frames[frame % this.symbols.frames.length] ?? "");
      this.out.write(`\r\u001b[2K${symbol}  ${current}`);
      frame += 1;
    };
    const timer = this.live ? setInterval(render, 90) : undefined;
    if (this.live) {
      render();
    }
    return {
      update: (next) => {
        current = next;
      },
      stop: (mark, final) => {
        if (timer !== undefined) {
          clearInterval(timer);
          this.out.write("\r\u001b[2K");
        }
        this.print(`${this.paint(MARK_STYLE[mark], this.symbols[mark])}  ${final}`);
      },
    };
  }

  /** Run an action under a spinner, marking it done or failed. */
  async task<T>(text: string, done: (value: T) => string, action: () => Promise<T>): Promise<T> {
    const spinner = this.spinner(text);
    try {
      const value = await action();
      spinner.stop("ok", done(value));
      return value;
    } catch (error) {
      spinner.stop("error", `${text} failed`);
      throw error;
    }
  }
}

/** Show paths under the home directory as `~/...`, which is shorter and does not reveal the user name. */
export function tidyPath(path: string, home = homedir()): string {
  const fold = (value: string): string => {
    const forward = value.replaceAll("\\", "/").replace(/\/+$/, "");
    return process.platform === "win32" ? forward.toLowerCase() : forward;
  };
  const base = fold(home);
  const target = fold(path);
  if (base !== "" && (target === base || target.startsWith(`${base}/`))) {
    return `~${path.replaceAll("\\", "/").slice(base.length)}`;
  }
  return path.replaceAll("\\", "/");
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toString()} ${count === 1 ? one : many}`;
}

/**
 * Ask a yes-or-no question of the person at the terminal. Without an interactive terminal the answer is no,
 * which is what keeps an agent from approving its own changes.
 */
export async function confirm(ui: Ui, question: string): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return false;
  }
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await prompt.question(
      `${ui.paint("green", ui.activeSymbol)}  ${question} ${ui.paint("dim", "(y/N)")} `,
    );
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    prompt.close();
  }
}

const ESCAPES = new RegExp(String.fromCharCode(27) + "\\[[0-9;]*m", "g");

/** The width of text as it appears on screen, ignoring colour codes. */
export function visibleLength(text: string): number {
  return text.replace(ESCAPES, "").length;
}

/** Wrap text at spaces to `width` visible characters, indenting continuation lines to match the first. */
export function wrap(text: string, width: number): string[] {
  if (visibleLength(text) <= width) {
    return [text];
  }
  const indent = /^\s*/.exec(text)?.[0] ?? "";
  const rows: string[] = [];
  let row = "";
  for (const word of text.trimStart().split(" ")) {
    const next = row === "" ? indent + word : `${row} ${word}`;
    if (row !== "" && visibleLength(next) > width) {
      rows.push(row);
      row = `${indent}  ${word}`;
    } else {
      row = next;
    }
  }
  rows.push(row);
  return rows;
}

/**
 * Replace characters that could restyle or rewrite the terminal, or hide or reorder text, with a visible mark.
 * Use it for any text that came from outside praxis, such as a kit's files, before printing it.
 */
// eslint-disable-next-line no-control-regex
const UNSAFE_TEXT = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

export function safeText(text: string): string {
  return text.replace(UNSAFE_TEXT, "\ufffd");
}
