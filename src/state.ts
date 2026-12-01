import { chmod, lstat, mkdir, open, readFile, readlink, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import type { Context } from "./tools.ts";

export interface InstallState {
  version: string;
  /** Files praxis wrote, keyed by absolute path, with the hash of what it wrote. */
  files: Record<string, { sha256: string }>;
  /**
   * Instruction files holding a praxis block. `created` means praxis created the file; `separator` is what it
   * inserted before an appended block, so uninstall can restore the file exactly.
   */
  blocks: Record<string, { created: boolean; separator?: string }>;
  /** Hook registrations by tool: where praxis registered, the exact commands it owns, whether it created the file. */
  hooks?: Partial<Record<string, HookRegistration>>;
}

export interface HookRegistration {
  path: string;
  created: boolean;
  commands: string[];
  /** For Hermes: what praxis inserted before its config block, removed again on uninstall. */
  separator?: string;
}

export function statePath(ctx: Context): string {
  return join(ctx.stateDir, "state.json");
}

export function emptyState(version: string): InstallState {
  return { version, files: {}, blocks: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid(path: string, detail: string): Error {
  return new Error(
    `${path} is not a valid praxis state file (${detail}). Repair or delete it; ` +
      "after deleting it, praxis treats the files it installed as unmanaged and will not remove them.",
  );
}

/** Check that parsed JSON has the shape of an install state, so later code can rely on it. */
export function validateState(value: unknown, path: string): InstallState {
  if (!isRecord(value) || typeof value.version !== "string") {
    throw invalid(path, "missing version");
  }
  const { files, blocks, hooks } = value;
  if (!isRecord(files) || !Object.values(files).every((entry) => isRecord(entry) && typeof entry.sha256 === "string")) {
    throw invalid(path, "bad files table");
  }
  if (
    !isRecord(blocks) ||
    !Object.values(blocks).every(
      (entry) =>
        isRecord(entry) &&
        typeof entry.created === "boolean" &&
        (entry.separator === undefined || typeof entry.separator === "string"),
    )
  ) {
    throw invalid(path, "bad blocks table");
  }
  if (
    hooks !== undefined &&
    !(
      isRecord(hooks) &&
      Object.values(hooks).every(
        (entry) =>
          isRecord(entry) &&
          typeof entry.path === "string" &&
          typeof entry.created === "boolean" &&
          Array.isArray(entry.commands) &&
          entry.commands.every((command) => typeof command === "string"),
      )
    )
  ) {
    throw invalid(path, "bad hooks entry");
  }
  return value as unknown as InstallState;
}

export async function loadState(ctx: Context): Promise<InstallState | undefined> {
  const path = statePath(ctx);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw invalid(path, "not JSON");
  }
  return validateState(parsed, path);
}

/** Rename, retrying briefly when Windows reports the target busy (antivirus and indexers hold files open). */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 5 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) {
        throw error;
      }
      await sleep(50 * 2 ** attempt);
    }
  }
}

/** The file a write to `path` should change: the target of a symlink, even a dangling one, or `path` itself. */
async function writeTarget(path: string): Promise<string> {
  let current = path;
  for (let hops = 0; hops < 40; hops += 1) {
    try {
      if (!(await lstat(current)).isSymbolicLink()) {
        return await realpath(current);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return current;
      }
      throw error;
    }
    current = resolve(dirname(current), await readlink(current));
  }
  throw new Error(`${path}: too many levels of symbolic links`);
}

async function isLink(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Refuse a target inside a project whose path passes through a symbolic link or junction, so a cloned
 * repository cannot redirect praxis's writes elsewhere. `writeFileAtomic` follows links on purpose, for user
 * dotfiles, so project writes are checked with this first.
 */
export async function assertInside(root: string, target: string): Promise<void> {
  const parts = relative(root, target).split(sep);
  if (parts[0] === ".." || parts[0] === "" || isAbsolute(parts[0] ?? "")) {
    throw new Error(`${target} is outside the project`);
  }
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    if (await isLink(current)) {
      throw new Error(`${relative(root, current)} is a symbolic link; refusing to write through it`);
    }
  }
}

/**
 * Replace a file's content atomically: write a temporary file beside it, then rename it into place.
 *
 * Symbolic links are followed, so a linked dotfile stays a link, and an existing file keeps its permissions.
 */
export async function writeFileAtomic(path: string, content: string): Promise<void> {
  const target = await writeTarget(path);
  let mode: number | undefined;
  try {
    mode = (await stat(target)).mode & 0o7777;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  await mkdir(dirname(target), { recursive: true });
  const temporary = `${target}.praxis-${process.pid.toString()}.tmp`;
  try {
    // A leftover from an interrupted run is removed, and "wx" then refuses anything that appears in its place,
    // such as a planted link, instead of writing through it.
    await rm(temporary, { force: true });
    await writeFile(temporary, content, { encoding: "utf8", mode: mode ?? 0o666, flag: "wx" });
    if (mode !== undefined) {
      await chmod(temporary, mode);
    }
    await renameWithRetry(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

export async function saveState(ctx: Context, state: InstallState): Promise<void> {
  await writeFileAtomic(statePath(ctx), JSON.stringify(state, null, 2) + "\n");
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function acquire(lockPath: string): Promise<Awaited<ReturnType<typeof open>>> {
  try {
    return await open(lockPath, "wx");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      throw error;
    }
    const owner = Number.parseInt(await readFile(lockPath, "utf8").catch(() => ""), 10);
    if (Number.isInteger(owner) && owner > 0 && !processAlive(owner)) {
      // Move the stale lock aside under a unique name: only one of several racing processes can win the
      // rename, and the others fall through to "another praxis command is running".
      const stale = `${lockPath}.stale-${process.pid.toString()}`;
      try {
        await rename(lockPath, stale);
        await rm(stale, { force: true });
        return await open(lockPath, "wx");
      } catch {
        // Another process took over first.
      }
    }
    throw new Error(`another praxis command is running (${lockPath} exists); if none is, delete that file`, {
      cause: error,
    });
  }
}

/**
 * Run `action` while holding praxis's lock, so two installs or uninstalls cannot interleave. A lock left by a
 * process that no longer exists is taken over, and an interrupt releases the lock before exiting.
 */
export async function withLock<T>(ctx: Context, action: () => Promise<T>): Promise<T> {
  await mkdir(ctx.stateDir, { recursive: true });
  const lockPath = join(ctx.stateDir, "lock");
  const handle = await acquire(lockPath);
  const release = async (): Promise<void> => {
    await handle.close().catch(() => undefined);
    await rm(lockPath, { force: true });
  };
  const onSignal = (signal: NodeJS.Signals): void => {
    void release().finally(() => process.kill(process.pid, signal));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    await handle.writeFile(process.pid.toString());
    return await action();
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    await release();
  }
}
