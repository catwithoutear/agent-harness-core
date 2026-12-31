import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const IGNORED_CHANGE_DIRS = new Set([".control", "archive", "templates"]);

function isSafeChangeSegment(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value !== "." &&
    value !== ".." &&
    !/[\\/]/.test(value) &&
    !IGNORED_CHANGE_DIRS.has(value)
  );
}

export function resolveChangeContext(input = {}) {
  const cwd = path.resolve(input.cwd ?? process.cwd());
  const env = input.env ?? process.env;
  const mode = input.mode ?? null;
  const cwdChange = findCwdChange(cwd);
  const changeId = input.changeId ?? input.change_id ?? cwdChange?.changeId ?? null;
  const stateRoot = resolveExplicitRoot(input.stateRoot ?? input.state_root, cwd, "state-root");
  const repoRoot = resolveExplicitRoot(input.repoRoot ?? input.repo_root, cwd, "repo-root");
  const codeRootInput = input.codeRoot ?? input.code_root;
  const codeRoot = resolveCodeRoot(codeRootInput, cwd);
  const worktrees = gitWorktrees(codeRoot);
  const isLinked = isLinkedWorktree(codeRoot, worktrees);

  if (stateRoot && repoRoot && !samePath(stateRoot.resolved, repoRoot.resolved)) {
    return unresolvedContext({
      codeRoot,
      changeId,
      source: "conflict",
      unresolvedReason: "conflicting-explicit-roots",
      isLinked,
      candidates: [
        explicitCandidate(stateRoot.resolved, changeId, "state-root", stateRoot.requested),
        explicitCandidate(repoRoot.resolved, changeId, "repo-root", repoRoot.requested)
      ]
    });
  }

  if (stateRoot || repoRoot) {
    const selected = stateRoot ?? repoRoot;
    const commonRoot = gitCommonRoot(selected.resolved);
    return resolvedContext({
      stateRoot: selected.resolved,
      codeRoot,
      commonRoot,
      changeId,
      source: selected.source,
      isLinked: isLinkedWorktree(selected.resolved, gitWorktrees(selected.resolved)),
      candidates: [explicitCandidate(selected.resolved, changeId, selected.source, selected.requested)]
    });
  }

  const envRoot = resolveExplicitRoot(env.HARNESS_CHANGE_STATE_ROOT, cwd, "environment");
  if (envRoot) {
    const commonRoot = gitCommonRoot(envRoot.resolved);
    return resolvedContext({
      stateRoot: envRoot.resolved,
      codeRoot,
      commonRoot,
      changeId,
      source: "environment",
      isLinked: isLinkedWorktree(envRoot.resolved, gitWorktrees(envRoot.resolved)),
      candidates: [explicitCandidate(envRoot.resolved, changeId, "environment", envRoot.requested)]
    });
  }

  const worktreeRoot = realPathOrResolve(gitRoot(codeRoot) ?? codeRoot);
  const commonRoot = gitCommonRoot(worktreeRoot);
  const candidates = [];
  if (cwdChange && (!changeId || cwdChange.changeId === changeId)) {
    addCandidate(candidates, realPathOrResolve(cwdChange.stateRoot), changeId, "cwd-change");
  }
  addCandidate(candidates, worktreeRoot, changeId, "worktree-local");
  if (commonRoot && !samePath(commonRoot, worktreeRoot)) {
    addCandidate(candidates, commonRoot, changeId, "git-common-root");
  }

  if (mode === "init") {
    return resolvedContext({
      stateRoot: worktreeRoot,
      codeRoot,
      commonRoot,
      changeId,
      source: "worktree-local",
      isLinked,
      candidates
    });
  }

  if (changeId && isSafeChangeSegment(changeId)) {
    if (
      cwdChange &&
      cwdChange.changeId === changeId &&
      fs.existsSync(path.join(cwdChange.stateRoot, ".changes", changeId))
    ) {
      return resolvedContext({
        stateRoot: realPathOrResolve(cwdChange.stateRoot),
        codeRoot,
        commonRoot,
        changeId,
        source: "cwd-change",
        isLinked,
        candidates
      });
    }
    if (fs.existsSync(path.join(worktreeRoot, ".changes", changeId))) {
      return resolvedContext({
        stateRoot: worktreeRoot,
        codeRoot,
        commonRoot,
        changeId,
        source: "worktree-local",
        isLinked,
        candidates
      });
    }
    if (
      commonRoot &&
      !samePath(commonRoot, worktreeRoot) &&
      fs.existsSync(path.join(commonRoot, ".changes", changeId))
    ) {
      return resolvedContext({
        stateRoot: commonRoot,
        codeRoot,
        commonRoot,
        changeId,
        source: "git-common-root",
        isLinked,
        candidates
      });
    }
    return resolvedContext({
      stateRoot: worktreeRoot,
      codeRoot,
      commonRoot,
      changeId,
      source: "worktree-local",
      isLinked,
      candidates
    });
  }

  const defaultRoot = cwdChange ? realPathOrResolve(cwdChange.stateRoot) : worktreeRoot;
  return resolvedContext({
    stateRoot: defaultRoot,
    codeRoot,
    commonRoot,
    changeId: null,
    source: cwdChange ? "cwd-change" : "worktree-local",
    isLinked,
    candidates
  });
}

export function resolveChangeContextFromArgs(args, options = {}) {
  return resolveChangeContext({
    stateRoot: args.values.get("state-root"),
    repoRoot: args.values.get("repo-root"),
    codeRoot: args.values.get("code-root"),
    changeId: options.changeId,
    mode: options.mode,
    cwd: options.cwd,
    env: options.env
  });
}

export function writeRootContextError(context, stream = process.stderr) {
  stream.write(`${rootContextErrorText(context)}\n`);
}

export function rootContextErrorText(context) {
  const change = context.change_id ? ` for change ${context.change_id}` : "";
  if (context.unresolved_reason === "conflicting-explicit-roots") {
    const state = context.candidates.find((candidate) => candidate.source === "state-root")?.state_root ?? "<missing>";
    const repo = context.candidates.find((candidate) => candidate.source === "repo-root")?.state_root ?? "<missing>";
    return [
      `ERROR: conflicting state roots${change}: --state-root ${state} differs from --repo-root ${repo}`,
      "GUIDE: retry with one canonical state root."
    ].join("\n");
  }
  return [
    `ERROR: state root unresolved${change}`,
    ...candidateLines(context),
    "GUIDE: retry with --state-root <state-root>."
  ].join("\n");
}

export function gitCommonRoot(worktreeRoot) {
  const result = spawnSync("git", ["-C", worktreeRoot, "rev-parse", "--git-common-dir"], { encoding: "utf8" });
  if (result.status !== 0) {
    return null;
  }
  const commonDir = result.stdout.trim();
  if (!commonDir) {
    return null;
  }
  return realPathOrResolve(path.dirname(path.resolve(worktreeRoot, commonDir)));
}

function resolvedContext({ stateRoot, codeRoot, commonRoot = null, changeId, source, isLinked = false, candidates = [] }) {
  return {
    state_root: stateRoot,
    code_root: codeRoot,
    common_root: commonRoot,
    change_id: changeId,
    source,
    is_linked_worktree: isLinked,
    candidates,
    unresolved_reason: null
  };
}

function unresolvedContext({ codeRoot, changeId, source, unresolvedReason, isLinked = false, candidates = [] }) {
  return {
    state_root: null,
    code_root: codeRoot,
    common_root: null,
    change_id: changeId,
    source,
    is_linked_worktree: isLinked,
    candidates,
    unresolved_reason: unresolvedReason
  };
}

function candidateLines(context) {
  return context.candidates.map(
    (candidate) =>
      `CANDIDATE: ${candidate.state_root} source=${candidate.source} exists=${candidate.exists ? "yes" : "no"}`
  );
}

function explicitCandidate(stateRoot, changeId, source, requestedRoot = null) {
  const safeId = isSafeChangeSegment(changeId);
  return {
    state_root: stateRoot,
    change_dir: safeId ? path.join(stateRoot, ".changes", changeId) : null,
    source,
    exists: safeId ? fs.existsSync(path.join(stateRoot, ".changes", changeId)) : fs.existsSync(stateRoot),
    ...(requestedRoot ? { requested_root: requestedRoot } : {})
  };
}

function addCandidate(candidates, stateRoot, changeId, source) {
  const candidate = explicitCandidate(stateRoot, changeId, source);
  if (candidates.some((entry) => samePath(entry.state_root, candidate.state_root))) {
    return;
  }
  candidates.push(candidate);
}

function resolveRoot(value, cwd) {
  return resolveExplicitRoot(value, cwd, "explicit")?.resolved ?? null;
}

function resolveExplicitRoot(value, cwd, source) {
  if (!value) {
    return null;
  }
  const requested = path.resolve(cwd, value);
  return { requested, resolved: realPathOrResolve(requested), source };
}

function resolveCodeRoot(value, cwd) {
  const explicit = resolveRoot(value, cwd);
  if (explicit) {
    return explicit;
  }
  return realPathOrResolve(gitRoot(cwd) ?? cwd);
}

function gitRoot(cwd) {
  const result = spawnSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], { encoding: "utf8" });
  if (result.status !== 0) {
    return null;
  }
  return path.resolve(result.stdout.trim());
}

function gitWorktrees(codeRoot) {
  const result = spawnSync("git", ["-C", codeRoot, "worktree", "list", "--porcelain"], { encoding: "utf8" });
  if (result.status !== 0) {
    return [];
  }
  return result.stdout
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => path.resolve(line.slice("worktree ".length).trim()))
    .filter(Boolean);
}

function isLinkedWorktree(codeRoot, worktrees) {
  if (worktrees.length <= 1) {
    return false;
  }
  const current = realPathOrResolve(codeRoot);
  return worktrees.some((worktreeRoot, index) => index > 0 && samePath(realPathOrResolve(worktreeRoot), current));
}

function findCwdChange(cwd) {
  const parts = path.resolve(cwd).split(path.sep);
  for (let index = parts.length - 2; index >= 0; index -= 1) {
    if (parts[index] !== ".changes" || !parts[index + 1]) {
      continue;
    }
    if (IGNORED_CHANGE_DIRS.has(parts[index + 1])) {
      return null;
    }
    const stateRootParts = parts.slice(0, index);
    const stateRoot = stateRootParts.length === 0 ? path.sep : stateRootParts.join(path.sep) || path.sep;
    return {
      stateRoot: path.resolve(stateRoot),
      changeId: parts[index + 1],
      changeDir: path.join(path.resolve(stateRoot), ".changes", parts[index + 1])
    };
  }
  return null;
}

function samePath(left, right) {
  return realPathOrResolve(left) === realPathOrResolve(right);
}

function realPathOrResolve(value) {
  try {
    return fs.realpathSync(value);
  } catch {
    return path.resolve(value);
  }
}
