import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function collectActiveMarkdownFiles(rootDir) {
  const files = [];
  for (const topFile of ["AGENTS.md", "README.md", "README_CN.md"]) {
    const full = path.join(rootDir, topFile);
    if (fs.existsSync(full)) {
      files.push(full);
    }
  }
  for (const dirName of ["rules", "agents", "skills", "templates"]) {
    const base = path.join(rootDir, dirName);
    if (!fs.existsSync(base)) {
      continue;
    }
    walkMarkdown(base, files);
  }
  return files.sort();
}

function walkMarkdown(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".worktree" || entry.name === "archive" || entry.name === "__pycache__") {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkMarkdown(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      out.push(full);
    }
  }
}

function stripFencedCodeBlocks(text) {
  const lines = text.split(/\r?\n/);
  const kept = [];
  let fenceChar = null;
  let fenceLen = 0;
  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (!fenceChar && fenceMatch) {
      fenceChar = fenceMatch[1][0];
      fenceLen = fenceMatch[1].length;
      kept.push("");
      continue;
    }
    if (fenceChar) {
      const closeMatch = line.match(/^\s*(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        fenceChar = null;
        fenceLen = 0;
      }
      kept.push("");
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n");
}

function extractHeadingSlugs(markdownText) {
  const clean = stripFencedCodeBlocks(markdownText);
  const slugs = new Set();
  const counts = new Map();
  for (const line of clean.split(/\r?\n/)) {
    const m = line.match(/^#{1,6}\s+(.+?)\s*#*$/);
    if (!m) {
      continue;
    }
    const base = m[1]
      .replace(/`([^`]*)`/g, "$1")
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .replace(/\s+/g, "-");
    if (!base) {
      continue;
    }
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    slugs.add(seen === 0 ? base : `${base}-${seen}`);
  }
  return slugs;
}

function inlineCodeRanges(line) {
  const ranges = [];
  let index = 0;
  while (index < line.length) {
    if (line[index] !== "`") {
      index += 1;
      continue;
    }
    let tickCount = 1;
    while (line[index + tickCount] === "`") {
      tickCount += 1;
    }
    const closer = "`".repeat(tickCount);
    const end = line.indexOf(closer, index + tickCount);
    if (end === -1) {
      break;
    }
    ranges.push([index, end + tickCount]);
    index = end + tickCount;
  }
  return ranges;
}

function findBrokenMarkdownLinks(files, rootDir) {
  const issues = [];
  const headingCache = new Map();
  const getSlugs = (filePath) => {
    if (!headingCache.has(filePath)) {
      headingCache.set(filePath, extractHeadingSlugs(fs.readFileSync(filePath, "utf8")));
    }
    return headingCache.get(filePath);
  };

  for (const filePath of files) {
    const relFile = path.relative(rootDir, filePath);
    const clean = stripFencedCodeBlocks(fs.readFileSync(filePath, "utf8"));
    const lines = clean.split(/\r?\n/);

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
      const line = lines[lineIdx];
      const codeSpans = inlineCodeRanges(line);
      const linkRe = /(?<!!)\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
      let match;
      while ((match = linkRe.exec(line)) !== null) {
        const targetStart = match.index + match[1].length + 3;
        const targetInsideCode = codeSpans.some(
          ([start, end]) => targetStart >= start && targetStart < end
        );
        if (targetInsideCode) {
          continue;
        }
        const target = match[2];
        if (!target || /^(https?:|mailto:|app:)/i.test(target) || target.startsWith("<")) {
          continue;
        }
        const hashIdx = target.indexOf("#");
        const filePart = hashIdx === -1 ? target : target.slice(0, hashIdx);
        const anchor = hashIdx === -1 ? null : target.slice(hashIdx + 1);
        const resolved = filePart
          ? path.resolve(path.dirname(filePath), filePart)
          : path.resolve(filePath);

        if (!fs.existsSync(resolved)) {
          issues.push(`${relFile}:${lineIdx + 1}: broken link target ${target}`);
          continue;
        }
        if (anchor && resolved.endsWith(".md")) {
          const slugs = getSlugs(resolved);
          if (!slugs.has(anchor.toLowerCase())) {
            issues.push(
              `${relFile}:${lineIdx + 1}: missing heading anchor #${anchor} in ${path.relative(rootDir, resolved)}`
            );
          }
        }
      }
    }
  }
  return issues;
}

function extractH2Headings(text) {
  return stripFencedCodeBlocks(text)
    .split(/\r?\n/)
    .filter((line) => /^##\s+/.test(line))
    .map((line) => line.replace(/^##\s+/, "").trim());
}

function extractFencedBlocks(text) {
  const blocks = [];
  const lines = text.split(/\r?\n/);
  let inFence = false;
  let fenceChar = null;
  let fenceLen = 0;
  let lang = "";
  let buffer = [];

  for (const line of lines) {
    if (!inFence) {
      const m = line.match(/^\s*(`{3,}|~{3,})\s*(\S*)/);
      if (m) {
        inFence = true;
        fenceChar = m[1][0];
        fenceLen = m[1].length;
        lang = m[2] ?? "";
        buffer = [];
      }
      continue;
    }
    const closeMatch = line.match(/^\s*(`{3,}|~{3,})\s*$/);
    if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
      blocks.push({ lang, content: buffer.join("\n") });
      inFence = false;
      fenceChar = null;
      fenceLen = 0;
      lang = "";
      buffer = [];
      continue;
    }
    buffer.push(line);
  }
  return blocks;
}

function extractCliSignatures(blockText) {
  const normalized = blockText.replace(/\\\r?\n\s*/g, " ");
  const signatures = [];
  for (const line of normalized.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    if (
      /^(npx\s+@catwithoutear\/agent-harness-core\s+|node\s+bin\/|harness(?:-project|-change-doc|-change-validate|-branch-protection)?\b|npm\s+test\b|git\s+diff\s+--check\b)/.test(
        trimmed
      )
    ) {
      signatures.push(trimmed.replace(/\s+/g, " "));
    }
  }
  return signatures;
}

export async function run(test) {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8")
  );
  const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"));

  await test("all active markdown links and heading anchors resolve cleanly", () => {
    const files = collectActiveMarkdownFiles(packageRoot);
    assert(files.length >= 25, `expected at least 25 active markdown files, got ${files.length}`);
    const issues = findBrokenMarkdownLinks(files, packageRoot);
    assert.deepEqual(issues, [], `broken markdown links/anchors:\n${issues.join("\n")}`);

    // Ability-to-fail check on a planted broken link and missing anchor.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "docs-link-check-"));
    try {
      const targetMd = path.join(tmp, "target.md");
      const sourceMd = path.join(tmp, "source.md");
      fs.writeFileSync(targetMd, "# Real Heading\n", "utf8");
      fs.writeFileSync(
        sourceMd,
        "[ok](target.md#real-heading)\n[bad-file](missing.md)\n[bad-anchor](target.md#missing-anchor)\n",
        "utf8"
      );
      const planted = findBrokenMarkdownLinks([sourceMd], tmp);
      assert.equal(planted.length, 2, `expected 2 planted failures, got ${JSON.stringify(planted)}`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await test("active docs match manifest CLI binaries, clients, roles, and skills without stale v1-v3 references", () => {
    const files = collectActiveMarkdownFiles(packageRoot);
    const validClients = new Set(Object.keys(manifest.clients));
    const validBins = new Set(Object.keys(pkg.bin ?? {}));
    const validRoleIds = new Set(manifest.assets.agents.map((a) => a.runtimeName));
    const validSkillIds = new Set(manifest.assets.skills.map((s) => s.id));

    assert.deepEqual([...validClients].sort(), ["antigravity", "codex", "dsh", "omp", "pi"]);
    assert.deepEqual([...validRoleIds].sort(), ["code-worker", "explorer", "reviewer"]);

    const stalePatterns = [
      { label: "grill-with-human", re: /\bgrill-with-human\b/ },
      { label: "grill-with-docs", re: /\bgrill-with-docs\b/ },
      { label: "grill-with-diff", re: /\bgrill-with-diff\b/ },
      { label: "change-workspace-operator", re: /\bchange-workspace-operator\b/ },
      { label: "design-doc-refiner", re: /\bdesign-doc-refiner\b/ },
      { label: "planning-reviewer", re: /\bplanning-reviewer\b/ },
      { label: "review-verifier", re: /\breview-verifier\b/ },
      { label: "harness-orchestrator", re: /\bharness-orchestrator\b/ },
      { label: "proposal.md", re: /\bproposal\.md\b/ },
      { label: "tasks.md", re: /\btasks\.md\b/ },
      { label: "implementation-design/", re: /implementation-design\// },
      { label: "add-implementation-design", re: /\badd-implementation-design\b/ },
      { label: "skills/third-party", re: /skills\/third-party/ },
      { label: "--skill-categories third-party", re: /--skill-categories\s+third-party/ },
      { label: "opencode", re: /\bopencode\b/i },
      { label: "zcode", re: /\bzcode\b/i }
    ];

    const staleHits = [];
    const clientFlagIssues = [];
    const binIssues = [];

    for (const filePath of files) {
      const rel = path.relative(packageRoot, filePath);
      const text = fs.readFileSync(filePath, "utf8");

      for (const { label, re } of stalePatterns) {
        if (re.test(text)) {
          staleHits.push(`${rel}: contains stale Core token '${label}'`);
        }
      }

      // Check version references in top-level docs (must not refer to Core 3.0.0)
      if (rel === "AGENTS.md" || rel === "README.md" || rel === "README_CN.md") {
        if (/\b3\.0\.0\b/.test(text)) {
          staleHits.push(`${rel}: contains stale version '3.0.0'`);
        }
      }

      // Check --clients flags used in docs resolve strictly to supported manifest clients
      for (const match of text.matchAll(/--clients\s+([a-z0-9,-]+)/g)) {
        const raw = match[1];
        if (raw.startsWith("<")) continue;
        for (const client of raw.split(",").filter(Boolean)) {
          if (!validClients.has(client)) {
            clientFlagIssues.push(`${rel}: --clients cites unsupported client '${client}'`);
          }
        }
      }

      // Check CLI commands referenced in AGENTS/README/README_CN exist in package.json bin
      if (rel === "AGENTS.md" || rel === "README.md" || rel === "README_CN.md") {
        for (const match of text.matchAll(/node\s+bin\/([a-z0-9-]+)\.js/g)) {
          const binName = match[1];
          if (!validBins.has(binName)) {
            binIssues.push(`${rel}: node bin/${binName}.js has no entry in package.json bin`);
          }
        }
      }
    }

    // Verify manifest skill IDs & agent IDs referenced in README table/text are real
    const readme = fs.readFileSync(path.join(packageRoot, "README.md"), "utf8");
    for (const roleId of validRoleIds) {
      assert(readme.includes(`\`${roleId}\``), `README.md missing canonical role \`${roleId}\``);
    }
    for (const expectedSkill of ["harness-review", "grill", "ask-harness"]) {
      assert(validSkillIds.has(expectedSkill), `manifest missing expected skill ${expectedSkill}`);
      assert(readme.includes(`\`${expectedSkill}\``), `README.md missing skill \`${expectedSkill}\``);
    }

    assert.deepEqual(staleHits, [], `stale Core references detected:\n${staleHits.join("\n")}`);
    assert.deepEqual(clientFlagIssues, [], `invalid --clients lists:\n${clientFlagIssues.join("\n")}`);
    assert.deepEqual(binIssues, [], `unknown bin scripts:\n${binIssues.join("\n")}`);
  });

  await test("README.md and README_CN.md maintain section and command-block parity", () => {
    const readmeEn = fs.readFileSync(path.join(packageRoot, "README.md"), "utf8");
    const readmeCn = fs.readFileSync(path.join(packageRoot, "README_CN.md"), "utf8");

    const h2En = extractH2Headings(readmeEn);
    const h2Cn = extractH2Headings(readmeCn);
    assert.equal(
      h2En.length,
      h2Cn.length,
      `README.md (${h2En.length} ## sections) and README_CN.md (${h2Cn.length} ## sections) must match`
    );

    // Sections whose headings share exact English/technical identifiers must align at the same index.
    for (let i = 0; i < h2En.length; i += 1) {
      if (/4\.0\.0/.test(h2En[i])) {
        assert.match(h2Cn[i], /4\.0\.0/, `section ${i + 1} version heading mismatch`);
      }
      if (/User-Global Agent Constitution|Change Workspaces|Development|Ownership Rules/.test(h2En[i])) {
        assert.equal(h2Cn[i], h2En[i], `section ${i + 1} heading mismatch: ${h2Cn[i]} !== ${h2En[i]}`);
      }
    }

    const blocksEn = extractFencedBlocks(readmeEn);
    const blocksCn = extractFencedBlocks(readmeCn);
    assert.equal(
      blocksEn.length,
      blocksCn.length,
      `README.md (${blocksEn.length} code blocks) and README_CN.md (${blocksCn.length} code blocks) must match`
    );

    for (let i = 0; i < blocksEn.length; i += 1) {
      assert.equal(
        blocksEn[i].lang,
        blocksCn[i].lang,
        `fenced block ${i + 1} language mismatch: ${blocksEn[i].lang} vs ${blocksCn[i].lang}`
      );
      const cmdsEn = extractCliSignatures(blocksEn[i].content);
      const cmdsCn = extractCliSignatures(blocksCn[i].content);
      assert.deepEqual(
        cmdsEn,
        cmdsCn,
        `fenced block ${i + 1} CLI command mismatch between README.md and README_CN.md`
      );
    }
  });
}
