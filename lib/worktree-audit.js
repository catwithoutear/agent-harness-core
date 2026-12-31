import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { hasFlag, parseArgs } from "./cli/args.js";
import { parseFrontMatter } from "./change/markdown.js";

const IGNORED_CHANGE_DIRS = new Set([".control", "archive", "templates"]);
const ALLOWED_WORKTREE_FLAGS = new Set(["json", "help"]);
const ALLOWED_WORKTREE_VALUES = new Set(["base"]);

export function auditWorktrees(options = {}) {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const topLevel = runGit(cwd, ["rev-parse", "--show-toplevel"]);
  if (topLevel.status !== 0) {
    throw new WorktreeAuditError(`not a git repository: ${cwd}`, 2);
  }
  const repoCwd = path.resolve(topLevel.stdout.trim());
  const base = resolveBaseRef(repoCwd, options.base ?? null);
  const rawWorktrees = listPorcelainWorktrees(repoCwd);

  const allWorktreePaths = new Set(rawWorktrees.map((entry) => entry.path));

  const worktrees = rawWorktrees.map((entry, index) => {
    const isMain = index === 0;
    const exists = fs.existsSync(entry.path);
    const merged = computeMergedStatus(repoCwd, entry, base.sha, exists);
    const { wip, scratch } = exists && !entry.bare
      ? countDirtyFiles(entry.path)
      : { wip: 0, scratch: 0 };
    const excludedSubpaths = new Set(
      [...allWorktreePaths].filter((candidate) => candidate !== entry.path)
    );
    const sizeBytes = exists && !entry.bare ? directorySizeBytes(entry.path, excludedSubpaths) : 0;
    const changes = exists && !entry.bare ? scanWorktreeChanges(entry.path) : [];

    return {
      path: entry.path,
      branch: entry.branch,
      head: entry.head,
      detached: entry.detached,
      bare: entry.bare,
      prunable: entry.prunable,
      locked: entry.locked,
      isMain,
      exists,
      merged,
      wip,
      scratch,
      sizeBytes,
      sizeHuman: formatBytes(sizeBytes),
      changes
    };
  });

  const summary = {
    total: worktrees.length,
    main: worktrees.filter((w) => w.isMain).length,
    linked: worktrees.filter((w) => !w.isMain).length,
    merged: worktrees.filter((w) => !w.isMain && w.merged === true).length,
    unmerged: worktrees.filter((w) => !w.isMain && w.merged === false).length,
    dirty: worktrees.filter((w) => w.wip > 0 || w.scratch > 0).length,
    withChanges: worktrees.filter((w) => w.changes.length > 0).length
  };

  return {
    command: "harness worktrees",
    ok: true,
    base,
    summary,
    worktrees
  };
}

export function runWorktreesCommand(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const cwd = io.cwd ?? process.cwd();
  const args = parseArgs(argv);

  if (args.positionals.length > 0) {
    stderr.write(`error: unexpected argument: ${args.positionals[0]}\n`);
    return 2;
  }
  for (const flag of args.flags) {
    if (!ALLOWED_WORKTREE_FLAGS.has(flag)) {
      stderr.write(`error: unknown option: --${flag}\n`);
      return 2;
    }
  }
  for (const key of args.values.keys()) {
    if (ALLOWED_WORKTREE_FLAGS.has(key)) {
      const val = args.values.get(key);
      if (val !== "true" && val !== "false") {
        stderr.write(`error: invalid boolean value for --${key}: ${val}\n`);
        return 2;
      }
      continue;
    }
    if (!ALLOWED_WORKTREE_VALUES.has(key)) {
      stderr.write(`error: unknown option: --${key}\n`);
      return 2;
    }
  }
  if (hasFlag(args, "help")) {
    stdout.write(
      "harness worktrees [--base <ref>] [--json]\n\n" +
      "Audit git worktrees (branch, merge status, wip/scratch counts, size, and v4 .changes statuses).\n"
    );
    return 0;
  }

  let report;
  try {
    report = auditWorktrees({
      cwd,
      base: args.values.get("base") ?? null
    });
  } catch (error) {
    const exitCode = error instanceof WorktreeAuditError ? error.exitCode : 2;
    stderr.write(`error: ${error.message}\n`);
    return exitCode;
  }

  if (hasFlag(args, "json")) {
    stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    stdout.write(`${formatWorktreesTable(report)}\n`);
  }
  return 0;
}

export function formatWorktreesTable(report) {
  const lines = [
    `Base: ${report.base.ref ?? "none"} (${report.base.sha ? report.base.sha.slice(0, 12) : "unresolved"})`,
    `Summary: total=${report.summary.total} linked=${report.summary.linked} merged=${report.summary.merged} unmerged=${report.summary.unmerged} dirty=${report.summary.dirty} with_changes=${report.summary.withChanges}`
  ];

  const rows = report.worktrees.map((w) => ({
    role: w.isMain ? "main" : "linked",
    branch: w.branch ?? (w.detached ? "HEAD(detached)" : w.bare ? "(bare)" : "-"),
    merged: w.merged === true ? "yes" : w.merged === false ? "no" : "-",
    status: `wip:${w.wip} scratch:${w.scratch}`,
    size: w.sizeHuman,
    changes: formatChangesSummary(w.changes),
    path: w.path
  }));

  const headers = {
    role: "ROLE",
    branch: "BRANCH",
    merged: "MERGED",
    status: "DIRTY",
    size: "SIZE",
    changes: "CHANGES",
    path: "PATH"
  };

  const widths = {
    role: Math.max(headers.role.length, ...rows.map((r) => r.role.length)),
    branch: Math.max(headers.branch.length, ...rows.map((r) => r.branch.length)),
    merged: Math.max(headers.merged.length, ...rows.map((r) => r.merged.length)),
    status: Math.max(headers.status.length, ...rows.map((r) => r.status.length)),
    size: Math.max(headers.size.length, ...rows.map((r) => r.size.length)),
    changes: Math.max(headers.changes.length, ...rows.map((r) => r.changes.length))
  };

  const formatRow = (row) =>
    `${row.role.padEnd(widths.role)}  ` +
    `${row.branch.padEnd(widths.branch)}  ` +
    `${row.merged.padEnd(widths.merged)}  ` +
    `${row.status.padEnd(widths.status)}  ` +
    `${row.size.padEnd(widths.size)}  ` +
    `${row.changes.padEnd(widths.changes)}  ` +
    `${row.path}`;

  lines.push(formatRow(headers));
  for (const row of rows) {
    lines.push(formatRow(row));
  }
  return lines.join("\n");
}

class WorktreeAuditError extends Error {
  constructor(message, exitCode = 2) {
    super(message);
    this.exitCode = exitCode;
  }
}

function cleanGitEnv() {
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY"]) {
    delete env[key];
  }
  return env;
}

function runGit(cwd, args) {
  return spawnSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: cleanGitEnv(),
    stdio: ["ignore", "pipe", "pipe"]
  });
}

function resolveBaseRef(cwd, explicitBase) {
  if (explicitBase !== null && explicitBase !== undefined) {
    const trimmed = String(explicitBase).trim();
    if (!trimmed) {
      throw new WorktreeAuditError("--base requires a non-empty ref", 2);
    }
    const res = runGit(cwd, ["rev-parse", "--verify", "--quiet", `${trimmed}^{commit}`]);
    if (res.status !== 0) {
      throw new WorktreeAuditError(`invalid --base ref: ${trimmed}`, 2);
    }
    return { ref: trimmed, sha: res.stdout.trim() };
  }

  const candidates = [];
  const originHead = runGit(cwd, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  if (originHead.status === 0) {
    const sym = originHead.stdout.trim();
    if (sym && sym !== "origin/HEAD" && sym !== "HEAD") {
      candidates.push(sym);
    }
  }
  for (const fallback of ["origin/main", "main", "origin/master", "master"]) {
    if (!candidates.includes(fallback)) {
      candidates.push(fallback);
    }
  }

  for (const candidate of candidates) {
    const res = runGit(cwd, ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`]);
    if (res.status === 0) {
      return { ref: candidate, sha: res.stdout.trim() };
    }
  }
  return { ref: null, sha: null };
}

function listPorcelainWorktrees(cwd) {
  const out = execFileSync("git", ["-C", cwd, "worktree", "list", "--porcelain"], {
    encoding: "utf8",
    env: cleanGitEnv(),
    stdio: ["ignore", "pipe", "pipe"]
  });
  const entries = [];
  let current = null;
  for (const rawLine of out.split(/\r?\n/)) {
    if (!rawLine.trim()) {
      if (current) {
        entries.push(current);
        current = null;
      }
      continue;
    }
    if (rawLine.startsWith("worktree ")) {
      if (current) {
        entries.push(current);
      }
      current = {
        path: path.resolve(rawLine.slice("worktree ".length).trim()),
        head: null,
        branch: null,
        detached: false,
        bare: false,
        prunable: false,
        locked: false
      };
      continue;
    }
    if (!current) {
      continue;
    }
    if (rawLine.startsWith("HEAD ")) {
      current.head = rawLine.slice("HEAD ".length).trim();
    } else if (rawLine.startsWith("branch ")) {
      const ref = rawLine.slice("branch ".length).trim();
      current.branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
    } else if (rawLine === "detached") {
      current.detached = true;
    } else if (rawLine === "bare") {
      current.bare = true;
    } else if (rawLine === "prunable" || rawLine.startsWith("prunable ")) {
      current.prunable = true;
    } else if (rawLine === "locked" || rawLine.startsWith("locked ")) {
      current.locked = true;
    }
  }
  if (current) {
    entries.push(current);
  }
  return entries;
}

function computeMergedStatus(cwd, entry, baseSha, exists) {
  if (!exists || !entry.head || !baseSha || entry.bare) {
    return null;
  }
  const res = runGit(cwd, ["merge-base", "--is-ancestor", entry.head, baseSha]);
  if (res.status === 0) {
    return true;
  }
  if (res.status === 1) {
    return false;
  }
  return null;
}

function countDirtyFiles(worktreePath) {
  const res = runGit(worktreePath, ["status", "--porcelain", "-z"]);
  if (res.status !== 0) {
    const detail = (res.stderr ?? "").trim();
    throw new WorktreeAuditError(
      `git status failed in worktree ${worktreePath}${detail ? `: ${detail}` : ""}`,
      2
    );
  }
  const parts = res.stdout.split("\0");
  let wip = 0;
  let scratch = 0;
  for (let i = 0; i < parts.length; i += 1) {
    const token = parts[i];
    if (!token) {
      continue;
    }
    const xy = token.slice(0, 2);
    if (xy === "??") {
      scratch += 1;
    } else if (xy !== "!!") {
      wip += 1;
    }
    if (xy[0] === "R" || xy[0] === "C") {
      i += 1;
    }
  }
  return { wip, scratch };
}

function directorySizeBytes(rootPath, excludedSubpaths = new Set()) {
  let total = 0;
  let entries;
  try {
    entries = fs.readdirSync(rootPath, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (entry.name === ".git") {
      continue;
    }
    const fullPath = path.join(rootPath, entry.name);
    if (excludedSubpaths.has(fullPath)) {
      continue;
    }
    let stat;
    try {
      stat = fs.lstatSync(fullPath);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      total += directorySizeBytes(fullPath, excludedSubpaths);
    } else if (stat.isFile() || stat.isSymbolicLink()) {
      total += stat.size;
    }
  }
  return total;
}

function formatChangesSummary(changes) {
  if (changes.length === 0) {
    return "-";
  }
  const preview = changes
    .slice(0, 2)
    .map((c) => `${c.id}:${c.status ?? "missing"}`)
    .join(", ");
  return changes.length > 2 ? `${preview} (+${changes.length - 2} more)` : preview;
}

function scanWorktreeChanges(worktreePath) {
  const changesDir = path.join(worktreePath, ".changes");
  if (!fs.existsSync(changesDir)) {
    return [];
  }
  let entries;
  try {
    entries = fs.readdirSync(changesDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const results = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || IGNORED_CHANGE_DIRS.has(entry.name)) {
      continue;
    }
    const changeDir = path.join(changesDir, entry.name);
    const planPath = path.join(changeDir, "plan.md");
    const metadata = parseFrontMatter(planPath);
    results.push({
      id: entry.name,
      status: metadata?.status ?? null,
      path: `.changes/${entry.name}`
    });
  }
  return results;
}

function formatBytes(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
