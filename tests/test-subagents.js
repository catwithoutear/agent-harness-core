import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontMatter } from "../lib/change/markdown.js";
import { runHarnessProject } from "../lib/project/projector.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function run(test) {
  await test("Codex role refresh retains model overrides and verifies the refreshed body", () => {
    withTempTarget((target) => {
      const args = ["--target", target, "--clients", "codex", "--content", "subagents", "--conflict", "overwrite", "--json"];
      assert.equal(capture(() => runHarnessProject(args)).status, 0);
      const role = path.join(target, ".codex/agents/reviewer.toml");
      const canonical = fs.readFileSync(role, "utf8");
      const overrides = 'model = "gpt-6-astra"\nmodel_reasoning_effort = "high"\n';
      fs.writeFileSync(role, canonical.replace("developer_instructions =", overrides + "developer_instructions =").replace("## Dispatch Boundary", "## Old body"));
      fs.chmodSync(role, 0o600);
      assert.equal(capture(() => runHarnessProject([...args, "--dry-run"])).status, 0);
      assert.equal(capture(() => runHarnessProject(args)).status, 0);
      assert.equal(fs.readFileSync(role, "utf8"), canonical.replace("developer_instructions =", overrides + "developer_instructions ="));
      assert.equal(fs.statSync(role).mode & 0o777, 0o600);
      assert.equal(capture(() => runHarnessProject([...args, "--verify"])).status, 0);
      fs.appendFileSync(role, "# drift\n");
      assert.equal(capture(() => runHarnessProject([...args, "--verify"])).status, 1);
    });
  });

  await test("unsupported Codex role configuration fails before any role or state changes", () => {
    withTempTarget((target) => {
      const args = ["--target", target, "--clients", "codex", "--content", "subagents", "--conflict", "overwrite", "--json"];
      assert.equal(capture(() => runHarnessProject(args)).status, 0);
      const role = path.join(target, ".codex/agents/reviewer.toml");
      const canonical = fs.readFileSync(role, "utf8");
      for (const fields of ['sandbox_mode = "read-only"\n', 'model = "a"\nmodel = "b"\n']) {
        const original = canonical.replace("developer_instructions =", fields + "developer_instructions =");
        fs.writeFileSync(role, original);
        const state = fs.readFileSync(path.join(target, ".harness/projection-state.json"), "utf8");
        for (const flags of [[], ["--dry-run"], ["--verify"]]) {
          const result = capture(() => runHarnessProject([...args, ...flags]));
          assert.equal(result.status, 1);
          assert.match(result.stdout, /refusing to discard custom fields/);
          assert.equal(fs.readFileSync(role, "utf8"), original);
          assert.equal(fs.readFileSync(path.join(target, ".harness/projection-state.json"), "utf8"), state);
        }
      }
      const trailing = canonical + 'model = "gpt-6-astra"\ncustom = ' + "'''\ntrailing config\n'''\n";
      fs.writeFileSync(role, trailing);
      const state = fs.readFileSync(path.join(target, ".harness/projection-state.json"), "utf8");
      for (const flags of [[], ["--dry-run"], ["--verify"]]) {
        assert.equal(capture(() => runHarnessProject([...args, ...flags])).status, 1);
        assert.equal(fs.readFileSync(role, "utf8"), trailing);
        assert.equal(fs.readFileSync(path.join(target, ".harness/projection-state.json"), "utf8"), state);
      }
    });
  });

  await test("Codex role preflight rejects live and dangling links without changing destination or state", () => {
    withTempTarget((target) => {
      const args = ["--target", target, "--clients", "codex", "--content", "subagents", "--conflict", "overwrite", "--json"];
      assert.equal(capture(() => runHarnessProject(args)).status, 0);
      const role = path.join(target, ".codex/agents/reviewer.toml");
      const state = fs.readFileSync(path.join(target, ".harness/projection-state.json"), "utf8");
      fs.unlinkSync(role);
      const destination = path.join(target, "external.toml");
      fs.symlinkSync(destination, role);
      for (const live of [false, true]) {
        if (live) fs.writeFileSync(destination, "preserved\n");
        for (const flags of [[], ["--dry-run"], ["--verify"]]) {
          const result = capture(() => runHarnessProject([...args, ...flags]));
          assert.equal(result.status, 1);
          assert.match(result.stdout, /refusing to replace a linked Codex role/);
          assert.equal(fs.lstatSync(role).isSymbolicLink(), true);
          assert.equal(fs.existsSync(destination), live);
          if (live) assert.equal(fs.readFileSync(destination, "utf8"), "preserved\n");
          assert.equal(fs.readFileSync(path.join(target, ".harness/projection-state.json"), "utf8"), state);
        }
      }
    });
  });

  await test("subagent manifest descriptions match role frontmatter", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    for (const agent of manifest.assets.agents) {
      const rolePath = path.join(packageRoot, agent.source);
      assert.equal(fs.existsSync(rolePath), true, `${agent.id} source missing`);
      const meta = parseFrontMatter(rolePath);
      assert.equal(meta.name, agent.runtimeName, `${agent.id} runtime name drifted`);
      assert.equal(meta.description, agent.description, `${agent.id} description drifted`);
    }
  });

  await test("canonical explorer, reviewer, and code-worker roles retain focused contracts", () => {
    const explorer = fs.readFileSync(path.join(packageRoot, "agents", "explorer.md"), "utf8");
    for (const required of [
      "## Dispatch Boundary",
      "## Authority & Probes",
      "Strictly read-only",
      "invoke only read-only lookup/query tools",
      "$TMPDIR",
      "## Stop Conditions",
      "COMPLETE",
      "NEEDS_CONTEXT",
      "BLOCKED",
      "## Exploration Report"
    ]) {
      assert(explorer.includes(required), `explorer.md missing ${required}`);
    }

    const reviewer = fs.readFileSync(path.join(packageRoot, "agents", "reviewer.md"), "utf8");
    for (const required of [
      "## Dispatch Boundary",
      "## Authority & Probes",
      "Read-only",
      "invoke only read-only lookup/query tools",
      "Side-effect-free local",
      "USER_ADJUDICATED",
      "active `frozen` `DR-*`",
      "never `superseded` or unconfirmed `draft` `DR-*`",
      "required fix conflicts with a valid `frozen` `DR-*`",
      "[PREMISE_BROKEN]",
      "NEEDS_USER_DECISION",
      "NOT_READY",
      "0 precedents",
      "## Re-Review Duties",
      "## Diagnostic Header & Anchors",
      "Checks & Probes",
      "Unverified Scope",
      "same-model review",
      "READY_WITH_NOTES",
      "load-bearing safety invariant"
    ]) {
      assert(reviewer.includes(required), `reviewer.md missing ${required}`);
    }
    assert.doesNotMatch(reviewer, /Review-Run Evidence|review-packet-gate|JSON receipt/i);

    const codeWorker = fs.readFileSync(path.join(packageRoot, "agents", "code-worker.md"), "utf8");
    for (const required of [
      "## Dispatch Boundary",
      "## Authority",
      "Mode: implement | prototype | bisect",
      "Commit: checkpoint",
      "git commit -- <authorized-paths>",
      "NEEDS_SCOPE",
      "NEEDS_USER_DECISION",
      "conflicts with an active `frozen` `DR-*`",
      "ignore `superseded` `DR-*`",
      "never overturn or edit `DR-*` silently",
      "PLAN_CONFLICT",
      "VALIDATION_FAILED",
      "## Implementation Report",
      "COMPLETE"
    ]) {
      assert(codeWorker.includes(required), `code-worker.md missing ${required}`);
    }
    assert.doesNotMatch(codeWorker, /\b(?:READY_WITH_NOTES|NOT_READY)\b/);
  });

  await test("Codex, Antigravity, DSH, Pi, and OMP agent targets materialize cleanly in project and global scope", () => {
    const ALLOWED_TOOLS = new Set([
      "read_file",
      "edit_file",
      "write_file",
      "run_command",
      "send_message",
      "search_web"
    ]);
    const BANNED_TOOLS = ["view_file", "grep_search", "find_by_name", "bash", "webfetch", "invoke_subagent", "manage_subagents"];

    withTempTarget((target) => {
      const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
      const projectRun = capture(() =>
        runHarnessProject([
          "--target", target,
          "--mode", "copy",
          "--conflict", "overwrite",
          "--clients", "codex,antigravity,dsh,pi,omp",
          "--content", "subagents",
          "--json"
        ])
      );
      assert.equal(projectRun.status, 0, projectRun.stdout + projectRun.stderr);
      const projectPayload = JSON.parse(projectRun.stdout);
      // 3 agents x (codex + antigravity + pi + omp + shared) = 15 operations; dsh skips client-specific agent cleanly.
      assert.equal(projectPayload.summary.agents, 15);
      assert.equal(projectPayload.summary.unsupported, 0);
      assert.equal(projectPayload.warnings.length, 0);

      const verifyProject = capture(() =>
        runHarnessProject([
          "--target", target,
          "--clients", "codex,antigravity,dsh,pi,omp",
          "--content", "subagents",
          "--verify",
          "--json"
        ])
      );
      assert.equal(verifyProject.status, 0, verifyProject.stdout + verifyProject.stderr);

      for (const agent of manifest.assets.agents) {
        const canonical = fs.readFileSync(path.join(packageRoot, agent.source), "utf8");
        const body = stripRoleFrontMatter(canonical).trimEnd();

        // Shared role copy
        const sharedPath = path.join(target, ".agents", "roles", `${agent.runtimeName}.md`);
        assert.equal(fs.readFileSync(sharedPath, "utf8"), canonical, `shared ${agent.runtimeName} drifted`);

        // Codex TOML
        const codexPath = path.join(target, ".codex", "agents", `${agent.runtimeName}.toml`);
        assert.equal(
          fs.readFileSync(codexPath, "utf8"),
          expectedCodexProjection(agent, body),
          `codex ${agent.runtimeName} drifted`
        );

        // Antigravity MD
        const agyPath = path.join(target, ".agents", "antigravity", "agents", `${agent.runtimeName}.md`);
        const agyText = fs.readFileSync(agyPath, "utf8");
        const fmMatch = agyText.match(/^---\n([\s\S]*?)\n---\n/);
        assert(fmMatch, `${agent.runtimeName} missing Antigravity frontmatter`);
        const fm = fmMatch[1];
        assert.match(fm, new RegExp(`^name: ${escapeRegExp(agent.runtimeName)}$`, "m"));
        assert.match(fm, /^description: ".+"$/m);
        assert.match(fm, /^subagent: true$/m);
        assert.match(fm, /^mainAgent: false$/m);
        assert.match(fm, /^model: inherit$/m);
        const toolsMatch = fm.match(/^tools: \[([^\]]*)\]$/m);
        assert(toolsMatch, `${agent.runtimeName} missing tools list`);
        const tools = toolsMatch[1].split(",").map((t) => t.trim()).filter(Boolean);
        for (const tool of tools) {
          assert(ALLOWED_TOOLS.has(tool), `${agent.runtimeName} has unverified tool ${tool}`);
        }
        for (const banned of BANNED_TOOLS) {
          assert.equal(tools.includes(banned), false, `${agent.runtimeName} contains banned tool ${banned}`);
        }
        if (agent.writable) {
          assert.equal(tools.includes("edit_file"), true, `${agent.runtimeName} must allow edit_file`);
          assert.equal(tools.includes("write_file"), true, `${agent.runtimeName} must allow write_file`);
          assert.match(fm, /^commandExecutionPolicy: auto$/m);
        } else {
          assert.equal(tools.includes("edit_file"), false, `${agent.runtimeName} must stay read-only`);
          assert.equal(tools.includes("write_file"), false, `${agent.runtimeName} must stay read-only`);
          assert.match(fm, /^commandExecutionPolicy: sandbox$/m);
        }

        // Pi 1.12.0 MD
        const piPath = path.join(target, ".pi", "agents", `${agent.runtimeName}.md`);
        const piText = fs.readFileSync(piPath, "utf8");
        const piFm = piText.match(/^---\n([\s\S]*?)\n---\n/)?.[1];
        assert(piFm, `${agent.runtimeName} missing Pi frontmatter`);
        assert.match(piFm, new RegExp(`^name: ${escapeRegExp(agent.runtimeName)}$`, "m"));
        assert.doesNotMatch(piFm, /^prompt_mode:/m);
        if (agent.writable) {
          assert.match(piFm, /^tools: read, bash, edit, write, grep, find, ls$/m);
        } else {
          assert.match(piFm, /^tools: read, grep, find, ls, bash$/m);
        }

        // OMP 19.9.1 MD
        const ompPath = path.join(target, ".omp", "agents", `${agent.runtimeName}.md`);
        const ompText = fs.readFileSync(ompPath, "utf8");
        const ompFm = ompText.match(/^---\n([\s\S]*?)\n---\n/)?.[1];
        assert(ompFm, `${agent.runtimeName} missing OMP frontmatter`);
        assert.match(ompFm, new RegExp(`^name: ${escapeRegExp(agent.runtimeName)}$`, "m"));
        if (agent.writable) {
          assert.doesNotMatch(ompFm, /^tools:/m, "writable OMP agent must omit tools");
        } else {
          assert.match(ompFm, /^tools: \[read, grep, glob, find, bash, lsp, ast_grep\]$/m);
        }
      }

      // Global scope dry-run + apply + verify with target external to HOME
      const globalHome = path.join(target, "global-home");
      const stateTarget = path.join(target, "state-holder");
      fs.mkdirSync(globalHome, { recursive: true });
      fs.mkdirSync(stateTarget, { recursive: true });
      const previousHome = process.env.HOME;
      process.env.HOME = globalHome;
      try {
        const globalApply = capture(() =>
          runHarnessProject([
            "--target", stateTarget,
            "--scope", "global",
            "--mode", "copy",
            "--conflict", "overwrite",
            "--clients", "codex,antigravity,dsh,pi,omp",
            "--content", "skills,subagents",
            "--json"
          ])
        );
        assert.equal(globalApply.status, 0, globalApply.stdout + globalApply.stderr);
        const globalVerify = capture(() =>
          runHarnessProject([
            "--target", stateTarget,
            "--scope", "global",
            "--clients", "codex,antigravity,dsh,pi,omp",
            "--content", "skills,subagents",
            "--verify",
            "--json"
          ])
        );
        assert.equal(globalVerify.status, 0, globalVerify.stdout + globalVerify.stderr);

        assert.equal(fs.existsSync(path.join(globalHome, ".gemini", "config", "skills")), false);
        assert.equal(fs.existsSync(path.join(globalHome, ".agents", "skills", "harness-review", "SKILL.md")), true);
        assert.equal(fs.existsSync(path.join(globalHome, ".agents", "roles", "explorer.md")), true);
        assert.equal(fs.existsSync(path.join(globalHome, ".agents", "roles", "reviewer.md")), true);
        assert.equal(fs.existsSync(path.join(globalHome, ".agents", "roles", "code-worker.md")), true);
        assert.equal(fs.existsSync(path.join(globalHome, ".codex", "agents", "explorer.toml")), true);
        assert.equal(fs.existsSync(path.join(globalHome, ".codex", "agents", "reviewer.toml")), true);
        assert.equal(fs.existsSync(path.join(globalHome, ".agents", "antigravity", "agents", "reviewer.md")), true);
        assert.equal(fs.existsSync(path.join(globalHome, ".pi", "agent", "agents", "explorer.md")), true);
        assert.equal(fs.existsSync(path.join(globalHome, ".pi", "agent", "agents", "reviewer.md")), true);
        assert.equal(fs.existsSync(path.join(globalHome, ".omp", "agent", "agents", "explorer.md")), true);
        assert.equal(fs.existsSync(path.join(globalHome, ".omp", "agent", "agents", "reviewer.md")), true);
      } finally {
        if (previousHome === undefined) {
          delete process.env.HOME;
        } else {
          process.env.HOME = previousHome;
        }
      }
    });
  });

  await test("P2: dsh solo subagents projection writes shared roles with zero unsupported records", () => {
    withTempTarget((target) => {
      const res = capture(() =>
        runHarnessProject([
          "--target", target,
          "--conflict", "overwrite",
          "--clients", "dsh",
          "--content", "subagents",
          "--json"
        ])
      );
      assert.equal(res.status, 0, res.stdout + res.stderr);
      const payload = JSON.parse(res.stdout);
      assert.equal(payload.summary.agents, 3);
      assert.equal(payload.summary.unsupported, 0);
      assert.equal(payload.warnings.length, 0);
      assert.equal(fs.existsSync(path.join(target, ".agents", "roles", "explorer.md")), true);
      assert.equal(fs.existsSync(path.join(target, ".agents", "roles", "reviewer.md")), true);
      assert.equal(fs.existsSync(path.join(target, ".agents", "roles", "code-worker.md")), true);
      assert.equal(capture(() =>
        runHarnessProject([
          "--target", target,
          "--clients", "dsh",
          "--content", "subagents",
          "--verify",
          "--json"
        ])
      ).status, 0);
    });
  });

  await test("P2: Pi role preserves model/thinking/prompt_mode and rejects invalid config/symlinks in dry-run, apply, verify", () => {
    withTempTarget((target) => {
      const args = ["--target", target, "--clients", "pi", "--content", "subagents", "--conflict", "overwrite", "--json"];
      assert.equal(capture(() => runHarnessProject(args)).status, 0);
      const role = path.join(target, ".pi/agents/code-worker.md");
      const canonical = fs.readFileSync(role, "utf8");
      const overrides = "model: anthropic/claude-opus-5-6:xhigh\nthinking: high\nprompt_mode: append\n";
      const edited = canonical.replace("\n---\n", `\n${overrides}---\n`).replace("## Dispatch Boundary", "## Old body");
      fs.writeFileSync(role, edited, "utf8");

      assert.equal(capture(() => runHarnessProject([...args, "--dry-run"])).status, 0);
      assert.equal(capture(() => runHarnessProject(args)).status, 0);
      assert.equal(fs.readFileSync(role, "utf8"), canonical.replace("\n---\n", `\n${overrides}---\n`));
      assert.equal(capture(() => runHarnessProject([...args, "--verify"])).status, 0);

      // Unknown key, duplicate key, and malformed frontmatter fail closed before writes.
      const statePath = path.join(target, ".harness/projection-state.json");
      const savedState = fs.readFileSync(statePath, "utf8");
      for (const badContent of [
        canonical.replace("\n---\n", "\nsandbox: off\n---\n"),
        canonical.replace("\n---\n", "\nmodel: a\nmodel: b\n---\n"),
        "not frontmatter\n"
      ]) {
        fs.writeFileSync(role, badContent, "utf8");
        for (const extra of [[], ["--dry-run"], ["--verify"]]) {
          const r = capture(() => runHarnessProject([...args, ...extra]));
          assert.equal(r.status, 1);
          assert.equal(fs.readFileSync(role, "utf8"), badContent);
          assert.equal(fs.readFileSync(statePath, "utf8"), savedState);
        }
      }

      // Symlink fails closed across dry-run, apply, verify.
      fs.unlinkSync(role);
      const linkTarget = path.join(target, "external-pi.md");
      fs.writeFileSync(linkTarget, "external\n", "utf8");
      fs.symlinkSync(linkTarget, role);
      for (const extra of [[], ["--dry-run"], ["--verify"]]) {
        const r = capture(() => runHarnessProject([...args, ...extra]));
        assert.equal(r.status, 1);
        assert.match(r.stdout, /refusing to replace a linked Pi role/);
        assert.equal(fs.lstatSync(role).isSymbolicLink(), true);
        assert.equal(fs.readFileSync(linkTarget, "utf8"), "external\n");
        assert.equal(fs.readFileSync(statePath, "utf8"), savedState);
      }
    });
  });

  await test("P2: OMP role preserves multiline model and 19.9.1 overrides and rejects invalid config/tools drift", () => {
    withTempTarget((target) => {
      const args = ["--target", target, "--clients", "omp", "--content", "subagents", "--conflict", "overwrite", "--json"];
      assert.equal(capture(() => runHarnessProject(args)).status, 0);

      const reviewerRole = path.join(target, ".omp/agents/reviewer.md");
      const reviewerCanonical = fs.readFileSync(reviewerRole, "utf8");
      const overrides = [
        "model:",
        '  - "@slow"',
        "thinkingLevel: persistent",
        "advisor: true",
        "prewalk: false",
        "spawns: none",
        "mcp:",
        "  - github",
        "autoloadSkills: true",
        "skills:",
        "  - verification-first",
        "memory: readonly",
        "blocking: false",
        "readSummarize: true"
      ].join("\n") + "\n";
      fs.writeFileSync(
        reviewerRole,
        reviewerCanonical.replace("\n---\n", `\n${overrides}---\n`).replace("## Dispatch Boundary", "## Old body"),
        "utf8"
      );

      assert.equal(capture(() => runHarnessProject([...args, "--dry-run"])).status, 0);
      assert.equal(capture(() => runHarnessProject(args)).status, 0);
      assert.equal(fs.readFileSync(reviewerRole, "utf8"), reviewerCanonical.replace("\n---\n", `\n${overrides}---\n`));
      assert.equal(capture(() => runHarnessProject([...args, "--verify"])).status, 0);

      // Core-owned tools drift on writable code-worker fails verify.
      const workerRole = path.join(target, ".omp/agents/code-worker.md");
      const workerCanonical = fs.readFileSync(workerRole, "utf8");
      fs.writeFileSync(workerRole, workerCanonical.replace("\n---\n", "\ntools: [read]\n---\n"), "utf8");
      assert.equal(capture(() => runHarnessProject([...args, "--verify"])).status, 1);
      // Re-applying restores omitted tools on code-worker.
      assert.equal(capture(() => runHarnessProject(args)).status, 0);
      assert.equal(fs.readFileSync(workerRole, "utf8"), workerCanonical);

      // Unknown key, duplicate key, and malformed frontmatter fail closed without mutating disk or state.
      const statePath = path.join(target, ".harness/projection-state.json");
      const savedState = fs.readFileSync(statePath, "utf8");
      for (const badContent of [
        reviewerCanonical.replace("\n---\n", "\nsystemPrompt: override\n---\n"),
        reviewerCanonical.replace("\n---\n", "\nmodel: a\nmodel: b\n---\n"),
        reviewerCanonical.replace("\n---\n", "\nmodel:\n---\n"),
        "not frontmatter\n"
      ]) {
        fs.writeFileSync(reviewerRole, badContent, "utf8");
        for (const extra of [[], ["--dry-run"], ["--verify"]]) {
          const r = capture(() => runHarnessProject([...args, ...extra]));
          assert.equal(r.status, 1);
          assert.equal(fs.readFileSync(reviewerRole, "utf8"), badContent);
          assert.equal(fs.readFileSync(statePath, "utf8"), savedState);
        }
      }

      // Symlink fails closed.
      fs.unlinkSync(reviewerRole);
      const linkTarget = path.join(target, "external-omp.md");
      fs.writeFileSync(linkTarget, "external\n", "utf8");
      fs.symlinkSync(linkTarget, reviewerRole);
      for (const extra of [[], ["--dry-run"], ["--verify"]]) {
        const r = capture(() => runHarnessProject([...args, ...extra]));
        assert.equal(r.status, 1);
        assert.match(r.stdout, /refusing to replace a linked OMP role/);
        assert.equal(fs.lstatSync(reviewerRole).isSymbolicLink(), true);
        assert.equal(fs.readFileSync(linkTarget, "utf8"), "external\n");
        assert.equal(fs.readFileSync(statePath, "utf8"), savedState);
      }
    });
  });
}

function withTempTarget(fn) {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), "harness-subagents-"));
  try {
    fn(target);
  } finally {
    fs.rmSync(target, { recursive: true, force: true });
  }
}

function stripRoleFrontMatter(text) {
  return text.replace(/^---\n[\s\S]*?\n---\n/, "");
}

function expectedCodexProjection(agent, body) {
  return [
    `name = ${JSON.stringify(agent.runtimeName)}`,
    `description = ${JSON.stringify(agent.description)}`,
    "developer_instructions = '''",
    body,
    "'''",
    ""
  ].join("\n");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function capture(fn) {
  const stdoutWrite = process.stdout.write;
  const stderrWrite = process.stderr.write;
  let stdout = "";
  let stderr = "";
  process.stdout.write = (chunk) => {
    stdout += String(chunk);
    return true;
  };
  process.stderr.write = (chunk) => {
    stderr += String(chunk);
    return true;
  };
  try {
    return { status: fn(), stdout, stderr };
  } finally {
    process.stdout.write = stdoutWrite;
    process.stderr.write = stderrWrite;
  }
}
