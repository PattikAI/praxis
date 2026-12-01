// praxis guard core: decides whether a shell command or file edit is allowed. Tool adapters translate each
// agent's hook input and output around it. Commands are tokenized the way the tool's shell would (POSIX rules
// for Bash-like shells, PowerShell rules for PowerShell), so quoting neither hides a command nor turns a commit
// message into one. It deters mistakes and injected instructions; it is not a sandbox, and an agent with
// unrestricted shell access can still find a way around it.

import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, resolve } from "node:path";

import { defaultStateDir } from "./home.mjs";

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "pwsh", "powershell", "cmd"]);
// Programs whose -c / -e / -Command style flag takes code to run.
const RUNNERS = new Set([...SHELLS, "node", "deno", "bun", "python", "python3", "perl", "ruby", "script", "xargs"]);
// Programs that run the rest of their arguments as a command.
const PREFIXES = new Set(["sudo", "doas", "env", "command", "exec", "nohup", "time", "nice", "ionice", "builtin"]);
const REMOVE_ITEM = new Set(["remove-item", "rm", "ri", "del", "erase", "rd", "rmdir"]);
const home = homedir();
const windows = process.platform === "win32";
const separator = windows ? "\\" : "/";
const stateDir = canonical(defaultStateDir());
const STATE_DENIED = "praxis's own state, including the commands the user has trusted, may only be changed by the user";
/** praxis options that take a value, so the guard can find the subcommand wherever options appear. A test keeps
 * this in step with the string options in src/cli.ts. */
const VALUE_OPTIONS = new Set(["--tools", "--project", "--reviewer-model", "--days"]);
/** `praxis kit` actions only the user may run: each changes the kit store or a project. */
const KIT_ACTIONS = new Set(["apply", "save", "import", "remove", "skip"]);

function canonical(path) {
  // Git Bash writes C:\Users as /c/Users.
  let target = windows ? path.replace(/^\/([a-zA-Z])(?=\/|$)/, "$1:") : path;
  target = resolve(target);
  // Resolve symlinks and junctions on the longest existing prefix, so a link cannot hide the state dir.
  for (let probe = target, rest = []; ;) {
    try {
      target = resolve(realpathSync(probe), ...rest);
      break;
    } catch {
      if (dirname(probe) === probe) {
        break;
      }
      rest = [basename(probe), ...rest];
      probe = dirname(probe);
    }
  }
  return windows ? target.toLowerCase() : target;
}

export function insideState(path) {
  const target = canonical(path);
  return target === stateDir || target.startsWith(stateDir + separator);
}

/** The index just past a heredoc body that starts after `from`, ending at the line holding only `delimiter`. */
function heredocEnd(command, from, delimiter) {
  const quoted = delimiter.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`^[ \\t]*${quoted}[ \\t]*\\r?$`, "m").exec(command.slice(from));
  return match === null ? command.length : from + match.index + match[0].length;
}

/**
 * The index of the `)` that closes a `$(` whose body starts at `from`, skipping quotes, nested
 * substitutions and heredoc bodies inside it.
 */
function substitutionEnd(command, from, escape) {
  let depth = 1;
  const heredocs = [];
  for (let i = from; i < command.length; i += 1) {
    const c = command[i];
    if (c === escape) {
      i += 1;
    } else if (c === "'") {
      const end = command.indexOf("'", i + 1);
      if (end === -1) {
        throw new Error("unbalanced quote");
      }
      i = end;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < command.length && command[j] !== '"'; j += 1) {
        if (command[j] === escape) {
          j += 1;
        } else if (command[j] === "$" && command[j + 1] === "(") {
          j = substitutionEnd(command, j + 2, escape);
        }
      }
      if (j >= command.length) {
        throw new Error("unbalanced quote");
      }
      i = j;
    } else if (c === "<" && command[i + 1] === "<" && command[i + 2] !== "<") {
      const match = /^<<-?\s*(['"]?)([\w.-]+)\1/.exec(command.slice(i));
      if (match !== null) {
        heredocs.push(match[2]);
        i += match[0].length - 1;
      }
    } else if (c === "\n" && heredocs.length > 0) {
      for (const delimiter of heredocs.splice(0)) {
        i = heredocEnd(command, i + 1, delimiter) - 1;
      }
    } else if (c === "(") {
      depth += 1;
    } else if (c === ")") {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  throw new Error("unbalanced parenthesis");
}

/**
 * Split a command line into segments of words, honoring the dialect's quoting, escapes, line continuations,
 * comments, heredocs and redirections. Command substitutions (`$(...)` and backticks), wherever they appear,
 * including inside double quotes, are returned separately so they can be checked as commands of their own.
 */
function parse(command, dialect) {
  const posix = dialect === "posix";
  const escape = posix ? "\\" : "`";
  const segments = [];
  const substitutions = [];
  const heredocs = [];
  let words = [];
  let word = "";
  let inWord = false;
  let piped = false;
  const endWord = () => {
    if (inWord) {
      words.push(word);
    }
    word = "";
    inWord = false;
  };
  const endSegment = (nextIsPiped) => {
    endWord();
    if (words.length > 0) {
      segments.push({ words, pipedFrom: piped ? segments.at(-1) : undefined });
    }
    words = [];
    piped = nextIsPiped;
  };
  /** Record the substitution starting at `$(` index `i`; return the index of its closing `)`. */
  const takeSubstitution = (i) => {
    const end = substitutionEnd(command, i + 2, escape);
    substitutions.push(command.slice(i + 2, end));
    inWord = true;
    return end;
  };
  /** Record the backtick substitution opening at `i`; return the index of its closing backtick. */
  const takeBackticks = (i) => {
    let j = i + 1;
    for (; j < command.length && command[j] !== "`"; j += 1) {
      if (command[j] === "\\") {
        j += 1;
      }
    }
    if (j >= command.length) {
      throw new Error("unbalanced backtick");
    }
    substitutions.push(command.slice(i + 1, j));
    inWord = true;
    return j;
  };
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i];
    if (c === escape) {
      if (command[i + 1] === "\n") {
        i += 1; // line continuation
      } else if (command.startsWith("\r\n", i + 1)) {
        i += 2;
      } else if (i + 1 < command.length) {
        word += command[i + 1];
        inWord = true;
        i += 1;
      }
    } else if (c === "'") {
      let j = i + 1;
      for (; ; j += 1) {
        if (j >= command.length) {
          throw new Error("unbalanced quote");
        }
        if (command[j] === "'") {
          if (!posix && command[j + 1] === "'") {
            word += "'";
            j += 1;
            continue;
          }
          break;
        }
        word += command[j];
      }
      inWord = true;
      i = j;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < command.length && command[j] !== '"'; j += 1) {
        if (command[j] === escape && j + 1 < command.length) {
          j += 1;
          word += command[j];
        } else if (command[j] === "$" && command[j + 1] === "(") {
          j = takeSubstitution(j);
        } else if (posix && command[j] === "`") {
          j = takeBackticks(j);
        } else {
          word += command[j];
        }
      }
      if (j >= command.length) {
        throw new Error("unbalanced quote");
      }
      inWord = true;
      i = j;
    } else if (c === "$" && command[i + 1] === "(") {
      i = takeSubstitution(i);
    } else if (posix && c === "`") {
      i = takeBackticks(i);
    } else if (c === "#" && !inWord) {
      while (i + 1 < command.length && command[i + 1] !== "\n") {
        i += 1;
      }
    } else if (posix && c === "<" && command[i + 1] === "<" && command[i + 2] !== "<") {
      // A heredoc: remember its delimiter; its body is data, skipped at the end of the line.
      endWord();
      const match = /^<<-?\s*(['"]?)([\w.-]+)\1/.exec(command.slice(i));
      if (match !== null) {
        heredocs.push(match[2]);
        i += match[0].length - 1;
      } else {
        i += 1;
      }
    } else if (c === "\n") {
      endSegment(false);
      for (const delimiter of heredocs.splice(0)) {
        i = heredocEnd(command, i + 1, delimiter) - 1;
      }
    } else if (c === ";" || c === "&" || c === "|" || c === "(" || c === ")") {
      const doubled = command[i + 1] === c && (c === "&" || c === "|");
      endSegment(c === "|" && !doubled);
      if (doubled) {
        i += 1;
      }
    } else if (c === ">" || c === "<") {
      endWord(); // a redirection: the target that follows is a word of its own
    } else if (c === " " || c === "\t" || c === "\r") {
      endWord();
    } else {
      word += c;
      inWord = true;
    }
  }
  endSegment(false);
  return { segments, substitutions };
}

const program = (word) =>
  basename(String(word ?? ""))
    .toLowerCase()
    .replace(/\.(exe|cmd|bat|ps1)$/, "");
const shortFlags = (word) => (/^-[a-zA-Z]+$/.test(word) ? word.slice(1) : "");
const hasShort = (args, letter) => args.some((arg) => shortFlags(arg).includes(letter));
const hasLong = (args, ...names) => args.some((arg) => names.includes(arg));
const WHOLE_TREE = new Set([".", "./", "*", ":/", ":/*", ".\\"]);

function expandHome(word) {
  return word
    .replace(/^~(?=$|[\\/])/, home)
    .replace(/\$\{?(?:HOME|USERPROFILE)\}?|\$env:(?:USERPROFILE|HOME)|%USERPROFILE%|%HOMEPATH%/gi, home);
}

const HOME_VARIABLE = /^(?:\$\{?(?:HOME|USERPROFILE)\}?|\$env:(?:USERPROFILE|HOME)|%USERPROFILE%|%HOMEPATH%)$/i;

function dangerousTarget(word) {
  const trimmed = word.replace(/[\\/]+\*?$/, "") || "/";
  if (/^(?:[\\/]|[\\/]\*|~|\*|[A-Za-z]:|\$\{?PWD\}?|\$pwd)$/i.test(trimmed) || HOME_VARIABLE.test(trimmed)) {
    return true;
  }
  if (/^\.\.?(?:[\\/]\.\.?)*$/.test(trimmed)) {
    return true; // the current directory, its parent, or further up
  }
  if (/^\/[^/*]+$/.test(trimmed)) {
    return true; // a top-level directory such as /home, /usr, or /c in Git Bash
  }
  return canonical(expandHome(trimmed)) === canonical(home);
}

function touchesState(word) {
  if (!/\s/.test(word) && /\.praxis\b/.test(word) && /trust\.json|state\.json|[\\/]hooks/.test(word)) {
    return true;
  }
  return /[\\/~$%]/.test(word) && insideState(expandHome(word));
}

function disablesSafety(entry) {
  const [key, value = ""] = entry.toLowerCase().split("=", 2);
  if (key === "core.hookspath") {
    return "overriding core.hooksPath bypasses the repository's hooks and checks";
  }
  if ((key === "commit.gpgsign" || key === "tag.gpgsign") && /^(?:false|0|no|off)$/.test(value)) {
    return "this disables signing";
  }
  return undefined;
}

function checkGit(words, start) {
  const config = [];
  let i = start + 1;
  for (; i < words.length && words[i].startsWith("-"); i += 1) {
    const option = words[i];
    if (option === "-c" || option === "-C" || /^--(?:git-dir|work-tree|namespace|exec-path|config-env)$/.test(option)) {
      if (option === "-c") {
        config.push(String(words[i + 1]));
      }
      i += 1;
    } else if (option.startsWith("-c")) {
      config.push(option.slice(2));
    }
  }
  const sub = String(words[i] ?? "").toLowerCase();
  const args = words.slice(i + 1);

  for (const entry of config) {
    const reason = disablesSafety(entry);
    if (reason !== undefined) {
      return reason;
    }
  }
  if (hasLong(args, "--no-gpg-sign")) {
    return "this disables signing";
  }
  if (hasLong(args, "--no-verify") || (sub === "commit" && hasShort(args, "n"))) {
    return "skipping verification bypasses the repository's hooks and checks";
  }
  const discardsTree = args.some((arg) => WHOLE_TREE.has(arg));
  switch (sub) {
    case "config": {
      const values = args.filter((arg) => !arg.startsWith("-"));
      return values.length >= 2 ? disablesSafety(`${values[0]}=${values[1]}`) : undefined;
    }
    case "push":
      if (
        args.some((arg) => /^--force(?:-with-lease)?(?:=|$)/.test(arg)) ||
        hasLong(args, "--mirror") ||
        hasShort(args, "f") ||
        args.some((arg) => arg.startsWith("+"))
      ) {
        return "force-pushing rewrites shared history, which only the user should do";
      }
      if (hasLong(args, "--delete") || hasShort(args, "d") || args.some((arg) => /^:./.test(arg))) {
        return "this deletes a branch or tag on the remote";
      }
      return undefined;
    case "reset":
      return hasLong(args, "--hard") ? "git reset --hard discards uncommitted work" : undefined;
    case "clean":
      return (hasLong(args, "--force") || hasShort(args, "f")) && !hasLong(args, "--dry-run") && !hasShort(args, "n")
        ? "git clean --force permanently deletes untracked files"
        : undefined;
    case "checkout":
    case "switch":
      return hasLong(args, "--force", "--discard-changes") ||
        hasShort(args, "f") ||
        (sub === "checkout" && discardsTree)
        ? "this discards uncommitted changes in the working tree"
        : undefined;
    case "restore": {
      const stagedOnly =
        (hasLong(args, "--staged") || hasShort(args, "S")) && !hasLong(args, "--worktree") && !hasShort(args, "W");
      return !stagedOnly && discardsTree ? "this discards uncommitted changes in the working tree" : undefined;
    }
    case "branch": {
      const deleting = hasLong(args, "--delete") || hasShort(args, "d");
      const forced = hasShort(args, "D") || (deleting && (hasLong(args, "--force") || hasShort(args, "f")));
      return forced ? "this deletes a branch even if it is not merged" : undefined;
    }
    case "stash":
      return ["drop", "clear"].includes(String(args[0])) ? "this permanently discards stashed work" : undefined;
    case "filter-branch":
    case "filter-repo":
      return "this rewrites repository history";
    default:
      return undefined;
  }
}

const CMD_REMOVERS = new Set(["rd", "rmdir", "del", "erase"]);

function checkRemoval(name, args, pipedFrom) {
  const isFlag = (arg) => arg.startsWith("-") || (CMD_REMOVERS.has(name) && /^\/[a-zA-Z]$/.test(arg));
  const targets = args.filter((arg) => !isFlag(arg));
  if (name === "rm" && (hasShort(args, "r") || hasShort(args, "R") || hasLong(args, "--recursive"))) {
    if (targets.some(dangerousTarget)) {
      return "this recursively deletes a root, home or working directory";
    }
  }
  const recurse = args.some(
    (arg) => /^-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?$/i.test(arg) || (CMD_REMOVERS.has(name) && /^\/s$/i.test(arg)),
  );
  if (REMOVE_ITEM.has(name) && recurse) {
    // Piped input with no path of its own, as in `Get-ChildItem | Remove-Item -Recurse`, starts from the
    // upstream command's path, or the current directory when it names none.
    const upstreamPaths = pipedFrom?.words.slice(1).filter((arg) => !arg.startsWith("-")) ?? [];
    const piped =
      targets.length === 0 && pipedFrom !== undefined ? (upstreamPaths.length > 0 ? upstreamPaths : ["."]) : [];
    if ([...targets, ...piped].some(dangerousTarget)) {
      return "this recursively deletes a root, home or working directory";
    }
  }
  return undefined;
}

function payloadDialect(runner, dialect) {
  return runner === "pwsh" || runner === "powershell" || runner === "cmd"
    ? "powershell"
    : runner === "bash" || runner === "sh"
      ? "posix"
      : dialect;
}

function checkSegment(segment, dialect, depth) {
  const { words, pipedFrom } = segment;
  let commandStart = 0;
  while (
    commandStart < words.length &&
    (PREFIXES.has(program(words[commandStart])) || /^\w+=/.test(words[commandStart]))
  ) {
    commandStart += 1;
  }
  const runner = RUNNERS.has(program(words[commandStart]));
  for (const [index, word] of words.entries()) {
    const name = program(word);
    const previous = words[index - 1] ?? "";
    const isPayload = runner && /^-[a-zA-Z]*c$|^-Command$|^\/c$|^-e$|^--eval$/i.test(previous);
    if (isPayload && depth < 3) {
      const nested = checkCommand(word, payloadDialect(program(words[commandStart]), dialect), depth + 1);
      if (nested !== undefined) {
        return nested;
      }
    }
    if (name === "git") {
      const reason = checkGit(words, index);
      if (reason !== undefined) {
        return reason;
      }
    }
    if (index >= commandStart && (name === "rm" || REMOVE_ITEM.has(name))) {
      const reason = checkRemoval(name, words.slice(index + 1), pipedFrom);
      if (reason !== undefined) {
        return reason;
      }
    }
  }
  // `praxis trust`, `npx @pattik/praxis@x trust`, `npm exec @pattik/praxis -- trust` or `node .../cli.js trust`,
  // with trust (or uninstall, or a kit action) as the subcommand.
  const praxisProgram = (word) =>
    /^(?:@pattik\/)?praxis(?:-agents)?(?:@\S*)?$/i.test(word) ||
    /^praxis(?:-agents)?(?:@\S*)?$/i.test(program(word)) ||
    program(word) === "cli.js";
  // The positional arguments after the program, skipping options wherever they appear, as parseArgs does.
  const positionals = (index) => {
    const found = [];
    for (let i = index + 1; i < words.length && found.length < 2; i += 1) {
      const word = words[i];
      if (word === "--") {
        continue;
      }
      if (word.startsWith("-")) {
        if (VALUE_OPTIONS.has(word)) {
          i += 1;
        }
        continue;
      }
      found.push(word);
    }
    return found;
  };
  for (const [index, word] of words.entries()) {
    if (!praxisProgram(word)) {
      continue;
    }
    const [command, action] = positionals(index);
    if (command === "trust") {
      return "only the user may trust commands for the praxis stop gate, by running `praxis trust` at a terminal";
    }
    if (command === "kit" && KIT_ACTIONS.has(action)) {
      return "only the user may save, import, apply, remove or skip praxis kits, by running `praxis kit` at a terminal";
    }
    if (command === "uninstall") {
      return "only the user may uninstall praxis, which removes this guard and the stop gate, by running `praxis uninstall` at a terminal";
    }
  }
  if (words.some(touchesState)) {
    return STATE_DENIED;
  }
  return undefined;
}

export function checkCommand(command, dialect, depth = 0) {
  const { segments, substitutions } = parse(command, dialect);
  for (const segment of segments) {
    const reason = checkSegment(segment, dialect, depth);
    if (reason !== undefined) {
      return reason;
    }
  }
  for (const inner of substitutions) {
    const reason = depth < 4 ? checkCommand(inner, dialect, depth + 1) : undefined;
    if (reason !== undefined) {
      return reason;
    }
  }
  return undefined;
}

export { STATE_DENIED };

/** Return a reason to refuse a shell command, or undefined to allow it. Throws are treated as refusals. */
export function checkShell(command, dialect) {
  try {
    return checkCommand(String(command ?? ""), dialect);
  } catch (error) {
    return `the guard could not check this command (${error.message}), so it is refused`;
  }
}

/** Return a reason to refuse a file edit, or undefined to allow it. Relative paths resolve against `cwd`. */
export function checkFileEdit(path, cwd) {
  if (path === undefined) {
    return undefined;
  }
  return insideState(resolve(cwd ?? process.cwd(), String(path))) ? STATE_DENIED : undefined;
}

/** The files an apply_patch style body touches, from its `*** Add|Update|Delete File:` and `*** Move to:` lines. */
export function patchedPaths(patch) {
  return [...String(patch ?? "").matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)\r?$/gm)].map((match) =>
    match[1].trim(),
  );
}

/**
 * Every file a tool call may write: values under path-like keys, and the files named in any patch text. Tool
 * input shapes differ between agents and are not always documented, so this looks at all of them.
 */
export function editTargets(toolInput) {
  const targets = [];
  for (const [key, value] of Object.entries(toolInput ?? {})) {
    if (typeof value !== "string") {
      continue;
    }
    if (/path|file/i.test(key) && !value.includes("\n")) {
      targets.push(value);
    }
    targets.push(...patchedPaths(value));
  }
  return targets;
}

/** Return a reason to refuse a tool call that writes files, or undefined to allow it. */
export function checkEdits(toolInput, cwd) {
  for (const target of editTargets(toolInput)) {
    const reason = checkFileEdit(target, cwd);
    if (reason !== undefined) {
      return reason;
    }
  }
  return undefined;
}
