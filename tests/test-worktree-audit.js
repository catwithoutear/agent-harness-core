import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { auditWorktrees, runWorktreesCommand } from "../lib/worktree-audit.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const harnessBin = path.join(packageRoot, "bin", "harness.js");

function cleanGitEnv() {
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY"]) {
    delete env[key];
  }
  env.GIT_CONFIG_GLOBAL = "/dev/null";
  env.GIT_CONFIG_NOSYSTEM = "1";
  return env;
}

function git(cwd, args) {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: cleanGitEnv(),
    stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}

function runCli(args, cwd = packageRoot) {
  return spawnSync(process.execPath, [harnessBin, ...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv()
  });
}

function withTempRepo(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "harness-worktree-audit-"));
  const realDir = fs.realpathSync(dir);
  try {
    git(realDir, ["init", "-b", "main"]);
    git(realDir, ["config", "user.name", "Harness Test"]);
    git(realDir, ["config", "user.email", "harness@example.test"]);
    fs.writeFileSync(path.join(realDir, ".gitignore"), ".worktree/\n.changes/\n", "utf8");
    fs.writeFileSync(path.join(realDir, "README.md"), "root\n", "utf8");
    git(realDir, ["add", ".gitignore", "README.md"]);
    git(realDir, ["commit", "-m", "initial"]);
    fn(realDir);
  } finally {
    fs.rmSync(realDir, { recursive: true, force: true });
  }
}

export async function run(test) {
  await test("harness worktrees audits merged/unmerged linked worktrees, dirty wip/scratch, size, and v4 .changes", () => {
    withTempRepo((repoDir) => {
      // Create a merged linked worktree at main
      const mergedWt = path.join(repoDir, ".worktree", "feat", "merged-item");
      fs.mkdirSync(path.dirname(mergedWt), { recursive: true });
      git(repoDir, ["worktree", "add", mergedWt, "-b", "feat/merged-item", "main"]);

      // Create an unmerged linked worktree with a commit, a tracked modification (wip), untracked scratch, and v4 .changes
      const activeWt = path.join(repoDir, ".worktree", "feat", "active-item");
      git(repoDir, ["worktree", "add", activeWt, "-b", "feat/active-item", "main"]);
      fs.writeFileSync(path.join(activeWt, "feature.txt"), "hello world\n", "utf8");
      git(activeWt, ["add", "feature.txt"]);
      git(activeWt, ["commit", "-m", "feat: add feature"]);

      // Add wip (modified tracked file) and scratch (untracked files)
      fs.writeFileSync(path.join(activeWt, "README.md"), "modified\n", "utf8");
      fs.writeFileSync(path.join(activeWt, "scratch-1.tmp"), "tmp1\n", "utf8");
      fs.writeFileSync(path.join(activeWt, "scratch-2.tmp"), "tmp2\n", "utf8");

      // Add v4 .changes active workspace plus ignored dirs (archive, templates, .control)
      fs.mkdirSync(path.join(activeWt, ".changes", "demo-change"), { recursive: true });
      fs.writeFileSync(
        path.join(activeWt, ".changes", "demo-change", "plan.md"),
        "---\nartifact: plan\nstatus: active\ntags: [workflow]\n---\n\n## Goal\nDemo\n",
        "utf8"
      );
      fs.mkdirSync(path.join(activeWt, ".changes", "archive", "old-change"), { recursive: true });
      fs.mkdirSync(path.join(activeWt, ".changes", "templates"), { recursive: true });
      fs.mkdirSync(path.join(activeWt, ".changes", ".control"), { recursive: true });

      const report = auditWorktrees({ cwd: activeWt, base: "main" });
      assert.equal(report.ok, true);
      assert.equal(report.base.ref, "main");
      assert.deepEqual(report.summary, {
        total: 3,
        main: 1,
        linked: 2,
        merged: 1,
        unmerged: 1,
        dirty: 1,
        withChanges: 1
      });

      const mainEntry = report.worktrees.find((w) => w.isMain);
      const mergedEntry = report.worktrees.find((w) => w.branch === "feat/merged-item");
      const activeEntry = report.worktrees.find((w) => w.branch === "feat/active-item");

      assert(mainEntry && mergedEntry && activeEntry);
      assert.equal(mainEntry.merged, true);
      assert.equal(mergedEntry.isMain, false);
      assert.equal(mergedEntry.merged, true);
      assert.equal(mergedEntry.wip, 0);
      assert.equal(mergedEntry.scratch, 0);
      // Main worktree size should not double-count .worktree/*
      assert(mainEntry.sizeBytes < 100, `expected small main size excluding .worktree, got ${mainEntry.sizeBytes}`);

      assert.equal(activeEntry.isMain, false);
      assert.equal(activeEntry.merged, false);
      assert.equal(activeEntry.wip, 1);
      assert.equal(activeEntry.scratch, 2);
      assert(activeEntry.sizeBytes > 0);
      assert.deepEqual(activeEntry.changes, [
        {
          id: "demo-change",
          status: "active",
          path: ".changes/demo-change"
        }
      ]);

      const jsonCli = runCli(["worktrees", "--base", "main", "--json"], activeWt);
      assert.equal(jsonCli.status, 0, jsonCli.stderr);
      const parsed = JSON.parse(jsonCli.stdout);
      assert.equal(parsed.command, "harness worktrees");
      assert.equal(parsed.summary.total, 3);

      const textCli = runCli(["worktrees", "--base", "main"], activeWt);
      assert.equal(textCli.status, 0, textCli.stderr);
      assert.match(textCli.stdout, /Base: main/);
      assert.match(textCli.stdout, /feat\/active-item/);
      assert.match(textCli.stdout, /wip:1 scratch:2/);
      assert.match(textCli.stdout, /demo-change:active/);
    });
  });

  await test("harness worktrees defaults base ref and rejects invalid --base or unknown options", () => {
    withTempRepo((repoDir) => {
      const defaultRes = runCli(["worktrees", "--json"], repoDir);
      assert.equal(defaultRes.status, 0, defaultRes.stderr);
      const report = JSON.parse(defaultRes.stdout);
      assert.equal(report.base.ref, "main");

      const badBase = runCli(["worktrees", "--base", "refs/heads/does-not-exist"], repoDir);
      assert.equal(badBase.status, 2);
      assert.match(badBase.stderr, /invalid --base ref/);

      const unknownOpt = runCli(["worktrees", "--bogus"], repoDir);
      assert.equal(unknownOpt.status, 2);
      assert.match(unknownOpt.stderr, /unknown option/);

      const helpRes = runCli(["worktrees", "--help"], repoDir);
      assert.equal(helpRes.status, 0);
      assert.match(helpRes.stdout, /harness worktrees \[--base <ref>\] \[--json\]/);
    });

    const nonGit = fs.mkdtempSync(path.join(os.tmpdir(), "harness-non-git-"));
    try {
      const stderr = { chunks: [], write(c) { this.chunks.push(c); } };
      const stdout = { chunks: [], write(c) { this.chunks.push(c); } };
      const code = runWorktreesCommand([], { cwd: nonGit, stdout, stderr });
      assert.equal(code, 2);
      assert.match(stderr.chunks.join(""), /not a git repository/);
    } finally {
      fs.rmSync(nonGit, { recursive: true, force: true });
    }
  });

  await test("regression: --json before positional, --json=false, non-main repo never falls back to HEAD, origin/HEAD resolution, and broken worktree git status fails closed", () => {
    withTempRepo((repoDir) => {
      // `harness --json worktrees` works without swallowing `worktrees`, and `--json=false` outputs table text.
      const preJson = runCli(["--json", "worktrees"], repoDir);
      assert.equal(preJson.status, 0, preJson.stderr);
      assert.equal(JSON.parse(preJson.stdout).command, "harness worktrees");

      const falseJson = runCli(["--json=false", "worktrees"], repoDir);
      assert.equal(falseJson.status, 0, falseJson.stderr);
      assert.match(falseJson.stdout, /^Base: main/m);

      //Broken linked worktree .git file causes countDirtyFiles to fail closed (exit 2) instead of { wip: 0, scratch: 0 }.
      const brokenWt = path.join(repoDir, ".worktree", "feat", "broken-wt");
      fs.mkdirSync(path.dirname(brokenWt), { recursive: true });
      git(repoDir, ["worktree", "add", brokenWt, "-b", "feat/broken-wt", "main"]);
      fs.writeFileSync(path.join(brokenWt, ".git"), "gitdir: /nonexistent/broken/gitdir\n", "utf8");
      const brokenRes = runCli(["worktrees", "--json"], repoDir);
      assert.equal(brokenRes.status, 2);
      assert.match(brokenRes.stderr, /git status failed/);
    });

    // Custom-branch-only repo (no main/master/origin/*) must return base: { ref: null, sha: null } and merged: null (NEVER HEAD / merged: true).
    const customRepo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "harness-wt-custom-")));
    try {
      git(customRepo, ["init", "-b", "feat/standalone"]);
      git(customRepo, ["config", "user.name", "Harness Test"]);
      git(customRepo, ["config", "user.email", "harness@example.test"]);
      fs.writeFileSync(path.join(customRepo, "file.txt"), "hello\n", "utf8");
      git(customRepo, ["add", "file.txt"]);
      git(customRepo, ["commit", "-m", "standalone commit"]);

      const standalone = auditWorktrees({ cwd: customRepo });
      assert.deepEqual(standalone.base, { ref: null, sha: null });
      assert.equal(standalone.worktrees[0].merged, null);
      assert.equal(standalone.summary.merged, 0);

      // Setting refs/remotes/origin/HEAD -> refs/remotes/origin/trunk resolves origin/trunk automatically.
      const headSha = git(customRepo, ["rev-parse", "HEAD"]);
      git(customRepo, ["update-ref", "refs/remotes/origin/trunk", headSha]);
      git(customRepo, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk"]);
      const withOriginHead = auditWorktrees({ cwd: customRepo });
      assert.equal(withOriginHead.base.ref, "origin/trunk");
      assert.equal(withOriginHead.base.sha, headSha);
    } finally {
      fs.rmSync(customRepo, { recursive: true, force: true });
    }
  });
}
