import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AGENTS_DIR = path.join(packageRoot, "agents");

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function stripFrontMatter(text) {
  const match = text.match(/^---\n[\s\S]*?\n---\n/);
  return (match ? text.slice(match[0].length) : text).trim();
}

function lineCount(relativePath) {
  return fs.readFileSync(path.join(packageRoot, relativePath), "utf8").trimEnd().split("\n").length;
}

export async function run(test) {
  const manifest = readJson(path.join(packageRoot, "harness.manifest.json"));

  await test("canonical role contracts live directly under agents/ and match manifest 1:1", () => {
    assert.deepEqual(
      manifest.assets.agents.map((agent) => agent.id).sort(),
      ["code-worker", "explorer", "reviewer"]
    );
    for (const agent of manifest.assets.agents) {
      assert.equal(agent.source, `agents/${agent.runtimeName}.md`);
      assert.equal(typeof agent.writable, "boolean");
      assert.equal(agent.kind, undefined);
      assert(fs.existsSync(path.join(packageRoot, agent.source)), `${agent.id} source missing: ${agent.source}`);
    }
    const diskRoles = fs
      .readdirSync(AGENTS_DIR)
      .filter((entry) => entry.endsWith(".md"))
      .map((entry) => entry.replace(/\.md$/, ""))
      .sort();
    const manifestRoles = manifest.assets.agents.map((agent) => agent.runtimeName).sort();
    assert.deepEqual(diskRoles, manifestRoles, "agents/*.md and manifest.assets.agents must match 1:1");
  });

  await test("projected client and shared agent files render from canonical agents/*.md", () => {
    const target = fs.mkdtempSync(path.join(os.tmpdir(), "role-contract-"));
    try {
      execFileSync(
        process.execPath,
        [
          path.join(packageRoot, "bin", "harness-project.js"),
          "--target", target,
          "--clients", "codex,antigravity",
          "--content", "subagents",
          "--json"
        ],
        { cwd: packageRoot, encoding: "utf8" }
      );
      for (const agent of manifest.assets.agents) {
        const sourceText = fs.readFileSync(path.join(packageRoot, agent.source), "utf8");
        const expectedBody = stripFrontMatter(sourceText);

        const codexFile = path.join(target, ".codex", "agents", `${agent.runtimeName}.toml`);
        assert(fs.existsSync(codexFile), `missing projected Codex agent: ${agent.runtimeName}`);
        assert(
          fs.readFileSync(codexFile, "utf8").includes(expectedBody.replace(/'''/g, "\\'\\'\\'")),
          `${agent.runtimeName}.toml body drifted from ${agent.source}`
        );

        const agyFile = path.join(target, ".agents", "antigravity", "agents", `${agent.runtimeName}.md`);
        assert(fs.existsSync(agyFile), `missing projected Antigravity agent: ${agent.runtimeName}`);
        assert(
          fs.readFileSync(agyFile, "utf8").includes(expectedBody),
          `antigravity ${agent.runtimeName}.md body drifted from ${agent.source}`
        );

        const sharedFile = path.join(target, ".agents", "roles", `${agent.runtimeName}.md`);
        assert(fs.existsSync(sharedFile), `missing shared role copy: ${agent.runtimeName}`);
        assert.equal(
          fs.readFileSync(sharedFile, "utf8"),
          sourceText,
          `shared .agents/roles/${agent.runtimeName}.md must be a verbatim copy of ${agent.source}`
        );
      }
    } finally {
      fs.rmSync(target, { recursive: true, force: true });
    }
  });

  await test("no host registration remains for DSH roles", () => {
    const pkg = readJson(path.join(packageRoot, "package.json"));
    assert.equal(pkg.main, undefined, "package main still points at a host entry");
    assert.equal(pkg.dsh, undefined, "package still declares a dsh bundle");
    assert.equal(manifest.integrations, undefined, "manifest still declares integrations");
    assert.equal(fs.existsSync(path.join(packageRoot, "lib", "dsh")), false, "lib/dsh was not deleted");
  });

  await test("no prompt-bearing file duplicates a role contract body", () => {
    const contracts = manifest.assets.agents.map((agent) => ({
      slug: agent.runtimeName,
      file: path.join(packageRoot, agent.source),
      text: fs.readFileSync(path.join(packageRoot, agent.source), "utf8")
    }));
    const signatures = [];
    for (const contract of contracts) {
      const candidates = contract.text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 70)
        .sort((a, b) => b.length - a.length);
      for (const line of candidates) {
        const owners = contracts.filter((other) => other.text.includes(line));
        if (owners.length === 1) {
          signatures.push({ slug: contract.slug, line });
          break;
        }
      }
      assert(
        signatures.some((entry) => entry.slug === contract.slug),
        `contract ${contract.slug} has no line unique enough to guard against copying`
      );
    }

    const violations = scanForDuplicates(packageRoot, signatures);
    assert.deepEqual(
      violations,
      [],
      `role text copied into prompt-bearing files: ${violations.map((v) => `${v.slug} -> ${v.file}`).join(", ")}`
    );

    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "role-dup-"));
    try {
      fs.mkdirSync(path.join(fixture, "skills", "sample"), { recursive: true });
      fs.writeFileSync(path.join(fixture, "skills", "sample", "SKILL.md"), `# Sample\n\n${signatures[0].line}\n`);
      const planted = scanForDuplicates(fixture, signatures);
      assert.equal(planted.length, 1, "the duplication scan did not detect a planted copy");
      assert.equal(planted[0].slug, signatures[0].slug);
    } finally {
      fs.rmSync(fixture, { recursive: true, force: true });
    }
  });

  await test("static dependency DAG, retired-token banlist, and anti-bloat line ceilings hold", () => {
    // rules/ must remain self-contained and never reference skills/.
    for (const entry of fs.readdirSync(path.join(packageRoot, "rules"))) {
      if (!entry.endsWith(".md")) continue;
      const text = fs.readFileSync(path.join(packageRoot, "rules", entry), "utf8");
      assert.doesNotMatch(text, /\bskills\//, `rules/${entry} must not reference skills/`);
    }

    // lib/ must never import code from skills/.
    for (const entry of fs.readdirSync(path.join(packageRoot, "lib"), { recursive: true })) {
      if (typeof entry !== "string" || !entry.endsWith(".js")) continue;
      const text = fs.readFileSync(path.join(packageRoot, "lib", entry), "utf8");
      assert.doesNotMatch(
        text,
        /(?:import|from|require)\s*\(?["'`][^"'`]*skills\//,
        `lib/${entry} must not import from skills/`
      );
    }

    // Active prompt assets must not reference retired 2.0.0 review/memory tokens.
    const bannedTokens = ["review-packet-gate", "planning-reviewer", "init-review-run", "--memory"];
    const promptScanRoots = ["rules", "agents", "skills", "templates"];
    const hits = [];
    for (const rootDir of promptScanRoots) {
      const absolute = path.join(packageRoot, rootDir);
      if (!fs.existsSync(absolute)) continue;
      for (const entry of fs.readdirSync(absolute, { recursive: true })) {
        if (typeof entry !== "string" || !entry.endsWith(".md")) continue;
        const full = path.join(absolute, entry);
        const text = fs.readFileSync(full, "utf8");
        for (const token of bannedTokens) {
          if (text.includes(token)) {
            hits.push(`${path.relative(packageRoot, full)} contains ${token}`);
          }
        }
      }
    }
    assert.deepEqual(hits, [], `retired tokens found in active prompt assets:\n${hits.join("\n")}`);

    // Physical line-count ceilings on core workflow/review surfaces.
    assert(lineCount("agents/explorer.md") <= 70, `agents/explorer.md exceeded 70 lines (${lineCount("agents/explorer.md")})`);
    assert(lineCount("agents/reviewer.md") <= 110, `agents/reviewer.md exceeded 110 lines (${lineCount("agents/reviewer.md")})`);
    assert(lineCount("agents/code-worker.md") <= 85, `agents/code-worker.md exceeded 85 lines (${lineCount("agents/code-worker.md")})`);
    assert(lineCount("skills/review/harness-review/SKILL.md") <= 55, `harness-review exceeded 55 lines (${lineCount("skills/review/harness-review/SKILL.md")})`);
    assert(lineCount("rules/loop-contract.md") <= 106, `rules/loop-contract.md exceeded 106 lines (${lineCount("rules/loop-contract.md")})`);
  });
}

const PROMPT_ROOTS = ["skills", "rules", "templates"];
const PROMPT_FILES = ["AGENTS.md", "README.md", "README_CN.md"];

function scanForDuplicates(root, signatures) {
  const files = [];
  for (const directory of PROMPT_ROOTS) {
    const absolute = path.join(root, directory);
    if (!fs.existsSync(absolute)) continue;
    for (const entry of fs.readdirSync(absolute, { recursive: true })) {
      if (typeof entry !== "string" || !entry.endsWith(".md")) continue;
      files.push(path.join(absolute, entry));
    }
  }
  for (const name of PROMPT_FILES) {
    const absolute = path.join(root, name);
    if (fs.existsSync(absolute)) files.push(absolute);
  }
  const violations = [];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    for (const signature of signatures) {
      if (text.includes(signature.line)) {
        violations.push({ slug: signature.slug, file: path.relative(root, file) });
      }
    }
  }
  return violations;
}
