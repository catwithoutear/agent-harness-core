import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontMatter } from "../lib/change/markdown.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function collectFiles(dir) {
  const result = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...collectFiles(fullPath));
    } else if (entry.isFile()) {
      result.push(fullPath);
    }
  }
  return result;
}

export async function run(test) {
  await test("manifest skill sources have clean frontmatter and user skills enforce disable-model-invocation + openai.yaml", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    const expectedUserSkills = [
      "ask-harness",
      "clarify",
      "grill",
      "design-code-explainer",
      "technical-doc-refinement",
      "show-me",
      "harness-deploy",
      "novelty-assessment"
    ].sort();
    const actualUserSkills = manifest.assets.skills
      .filter((skill) => skill.audience === "user")
      .map((skill) => skill.id)
      .sort();
    assert.deepEqual(actualUserSkills, expectedUserSkills);

    for (const skill of manifest.assets.skills) {
      const skillDir = path.join(packageRoot, skill.source);
      const skillFile = path.join(skillDir, "SKILL.md");
      const openAiYaml = path.join(skillDir, "agents", "openai.yaml");
      assert.equal(fs.existsSync(skillFile), true, `${skill.id} missing SKILL.md`);
      const meta = parseFrontMatter(skillFile);
      assert.equal(meta.name, skill.runtimeName);
      assert.equal(meta.description, skill.description);

      if (skill.audience === "user") {
        assert.deepEqual(Object.keys(meta).sort(), ["description", "disable-model-invocation", "name"]);
        assert.equal(meta["disable-model-invocation"], "true", `${skill.id} must set disable-model-invocation: true`);
        assert.equal(fs.existsSync(openAiYaml), true, `${skill.id} missing agents/openai.yaml`);
        const yamlText = fs.readFileSync(openAiYaml, "utf8");
        assert.match(yamlText, /^policy:\r?\n {2}allow_implicit_invocation:\s*false\b/m, `${skill.id} openai.yaml missing allow_implicit_invocation: false`);
      } else {
        assert.deepEqual(Object.keys(meta).sort(), ["description", "name"], `${skill.id} model skill must not set disable-model-invocation`);
        assert.equal(fs.existsSync(openAiYaml), false, `${skill.id} model skill must not ship agents/openai.yaml`);
      }
    }
  });

  await test("skill descriptions are trigger-focused", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    for (const skill of manifest.assets.skills) {
      assert.match(skill.description, /^Use when /, `${skill.id} description should start with Use when`);
      assert(skill.description.length <= 240, `${skill.id} description is too long`);
    }
  });

  await test("solution decisions record a comparison before design review", () => {
    const rule = fs
      .readFileSync(path.join(packageRoot, "rules", "loop-contract.md"), "utf8")
      .replace(/\s+/g, " ");
    const planner = fs
      .readFileSync(path.join(packageRoot, "skills", "change", "change-planner", "SKILL.md"), "utf8")
      .replace(/\s+/g, " ");

    for (const required of [
      "## Solution Decision Record",
      "before locking `plan.md`",
      "at least two options (or one option with written justification)",
      "criteria from accepted requirements or constraints, with evidence per option",
      "the selected option and the failing criterion/reason for each rejected option",
      "underlying assumptions and the trigger that reopens the decision",
      "Low-risk settled work may record a one-line justification in `plan.md`",
      "`harness-change-doc add-decision <change-id>`",
      "decisions/DR-<nnn>-<kebab-slug>.md",
      ".changes/templates/decisions/decision-record.md",
      "templates/changes/decisions/decision-record.md"
    ]) {
      assert(rule.includes(required), `loop contract missing solution decision rule: ${required}`);
    }

    const pointer = "rules/loop-contract.md:Solution Decision Record";
    assert(planner.includes(pointer), "change-planner must point at the solution decision rule");
    assert.doesNotMatch(planner, /at least two options/i, "change-planner restates the comparison rule");
    assert.doesNotMatch(planner, /one-line justification/i, "change-planner restates the compact exception");
  });

  await test("ask harness resolves source and deployed runtime evidence for 5 clients and 3 envelopes", () => {
    const raw = fs.readFileSync(path.join(packageRoot, "skills", "entry", "ask-harness", "SKILL.md"), "utf8");
    const text = raw.replace(/\s+/g, " ");

    for (const required of [
      "## Evidence Resolution",
      "`.harness/core/harness.manifest.json`",
      "`.harness/projection-state.json`",
      "`.harness/*-overlay/`",
      "`@catwithoutear/agent-harness-core`",
      "does not prove that its target still exists or matches",
      "`--verify`",
      "Do not report that the repository has no manifest",
      "Only call the result best-effort",
      "no manifest candidate exists that passes Core identity validation",
      "`codex`, `antigravity`, `dsh`, `pi`, and `omp`",
      "`explorer`, `code-worker`, `reviewer`",
      "`grill`"
    ]) {
      assert.match(text, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `ask-harness missing ${required}`);
    }

    assert.match(raw, /`harness\.manifest\.json`[\s\S]*`\.harness\/core\/harness\.manifest\.json`[\s\S]*`\.harness\/projection-state\.json`/);
    assert.doesNotMatch(raw, /DBackup|change-workspace-operator|design-doc-refiner|grill-with-/i);
  });

  await test("harness-review owns pull-dispatch, inline fallback, rebase inheritance, and 4-state finding lifecycle", () => {
    const skill = fs.readFileSync(path.join(packageRoot, "skills", "review", "harness-review", "SKILL.md"), "utf8");
    for (const required of [
      "## Pull-Dispatch & Input Stripping",
      "USER_ADJUDICATED",
      "Strip parent-agent reasoning",
      "## Inline Execution (No Subagent)",
      ".agents/roles/reviewer.md",
      "~/.agents/roles/reviewer.md",
      "reviews/R<nn>-<slug>.md",
      "## Finding Lifecycle",
      "defect",
      "project-style",
      "false",
      "replied",
      "modified",
      "verified",
      "reviewer_resolved",
      "git patch-id --stable",
      "READY",
      "READY_WITH_NOTES",
      "NOT_READY",
      "NEEDS_USER_DECISION",
      "[PREMISE_BROKEN]"
    ]) {
      assert(skill.includes(required), `harness-review missing ${required}`);
    }
    assert.doesNotMatch(skill, /\b(?:NEEDS_COUNCIL|BLOCK|APPROVE)\b/);
  });

  await test("execution completion is consistent in rules/loop-contract.md without magic words", () => {
    const text = fs.readFileSync(path.join(packageRoot, "rules/loop-contract.md"), "utf8").replace(/\s+/g, " ");
    for (const boundary of ["plan-only", "review-only", "budget", "staged-stop", "acceptance criteria", "external blocker"]) {
      assert(text.includes(boundary), `rules/loop-contract.md missing ${boundary}`);
    }
    assert.match(text, /NEEDS_USER_DECISION/);
    assert.match(text, /2-Strike `Attack the Premise`/);
    assert.match(text, /5-field \*\*Mission Packet\*\*/);
  });

  await test("authorization and specialist stops preserve task scope", () => {
    const read = (file) => fs.readFileSync(path.join(packageRoot, file), "utf8").replace(/\s+/g, " ");
    const constitutionRaw = fs.readFileSync(path.join(packageRoot, "templates", "user-global", "AGENTS.md"), "utf8");
    const constitution = read("templates/user-global/AGENTS.md");
    assert.match(constitution, /Do not repeatedly request permission already granted/);
    assert.match(constitution, /Respect explicit review-only, plan-only, budget, approval, and stop boundaries/);
    assert.match(constitution, /Silence is not approval/);
    assert.doesNotMatch(constitution, /By default, read the whole target file/);
    assert.doesNotMatch(constitution, /\bELI5\b/);
    assert.equal(constitutionRaw.startsWith("---\n"), false, "AGENTS.md template must not have YAML frontmatter");
    assert(Buffer.byteLength(constitutionRaw, "utf8") <= 8192, "AGENTS.md template should remain compact");
    assert.match(constitution, /1-based line numbers/);
    assert.match(constitution, /not measured/);
    assert.match(constitution, /ownership paths/);
    assert.match(constitution, /2 consecutive times/);
    assert.match(constitution, /Any claim of "verified" must attach the exact command run/);

    const clarify = read("skills/workflow/clarify/SKILL.md");
    assert.match(clarify, /Intent-first/);
    assert.match(clarify, /No scope creep or new authority/);
    assert.match(clarify, /Block only on material ambiguity/);
    assert.match(clarify, /Timeout\/no-reply is never approval/);
    assert.match(clarify, /bidirectional semantic audit/);
  });

  await test("change-planner folds v4 .changes 8 commands, ambiguity table, and removes v1 artifacts", () => {
    const planner = fs.readFileSync(path.join(packageRoot, "skills", "change", "change-planner", "SKILL.md"), "utf8");
    for (const required of [
      "## v4 `.changes` Workspace Commands",
      "harness-change-doc policy --json",
      "harness-change-doc resolve",
      "harness-change-doc init <change-id>",
      "harness-change-doc status",
      "harness-change-doc add-decision <change-id>",
      "harness-change-doc set-status <change-id>",
      "harness-change-doc add-review <change-id>",
      "harness-change-validate",
      "plan.md",
      "decisions/DR-*.md",
      "reviews/R<nn>-<slug>.md",
      "ambiguity table",
      "rules/loop-contract.md:Active Decision Guardrails",
      "rules/loop-contract.md:One Reviewable Outcome Per Change",
      "plan-only",
      "READY",
      "READY_WITH_NOTES",
      "NOT_READY",
      "NEEDS_USER_DECISION"
    ]) {
      assert(planner.includes(required), `change-planner missing ${required}`);
    }
    for (const stale of [
      "change-workspace-operator",
      "design-doc-refiner",
      "proposal.md",
      "tasks.md",
      "implementation-design",
      "specs/",
      "terminology.md",
      "execution-map.md",
      "slice-template-and-acceptance.md",
      "DBackup",
      "Redmine"
    ]) {
      assert.equal(planner.includes(stale), false, `change-planner contains stale token: ${stale}`);
    }
  });

  await test("template and user guidance preserve lightweight workflow paths", () => {
    const read = (p) => fs.readFileSync(path.join(packageRoot, p), "utf8").replace(/\s+/g, " ");
    const en = read("README.md"), cn = read("README_CN.md");
    assert.match(en, /no separate no-design\/no-pack justification or task documents/);
    assert.match(en, /harness-review/);
    assert.match(cn, /无需另写不需要 design\/pack 的理由或任务文档/);
    assert.match(cn, /harness-review/);
  });

  await test("change evidence skills retain empirical contracts and v4 .changes pointers", () => {
    const expectedSkills = [
      "architecture-scout",
      "diagnose",
      "prototype-spike",
      "verification-first"
    ];
    const manifestJson = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    const byId = Object.fromEntries(manifestJson.assets.skills.map((skill) => [skill.id, skill]));

    for (const skill of expectedSkills) {
      assert.equal(byId[skill].category, "change");
      assert.equal(byId[skill].audience, "model");
    }

    const architectureScout = fs.readFileSync(path.join(packageRoot, "skills", "change", "architecture-scout", "SKILL.md"), "utf8");
    assert.match(architectureScout, /source-backed research/);
    assert.match(architectureScout, /change-planner/);
    assert.match(architectureScout, /## Approach Handoff/);
    assert.match(architectureScout, /status quo path/);
    assert.match(architectureScout, /source-backed alternatives/);
    assert.match(architectureScout, /external research needs only when/);

    const diagnose = fs.readFileSync(path.join(packageRoot, "skills", "change", "diagnose", "SKILL.md"), "utf8");
    assert.match(diagnose, /Hypothesis Table/);
    assert.match(diagnose, /root cause/);
    assert.match(diagnose, /change-planner/);
    assert.match(diagnose, /2-Strike `Attack the Premise`/);
    assert.match(diagnose, /binary-search/);
    assert.match(diagnose, /plan\.md/);

    const prototypeSpike = fs.readFileSync(path.join(packageRoot, "skills", "change", "prototype-spike", "SKILL.md"), "utf8");
    assert.match(prototypeSpike, /Arena Multi-Worktree Competition/);
    assert.match(prototypeSpike, /blinded synthesis/);
    assert.match(prototypeSpike, /plan\.md/);
    assert.match(prototypeSpike, /decisions\/DR-\*\.md/);
    assert.match(prototypeSpike, /change-planner/);

    const verificationFirst = fs.readFileSync(path.join(packageRoot, "skills", "change", "verification-first", "SKILL.md"), "utf8");
    const testDesign = fs.readFileSync(path.join(packageRoot, "skills", "change", "verification-first", "references", "test-design.md"), "utf8");
    assert(verificationFirst.length <= 8619, `verification-first/SKILL.md exceeded 8619 chars (${verificationFirst.length})`);
    for (const status of ["verified", "not run", "blocked", "partial", "unconfirmed"]) {
      assert.match(verificationFirst, new RegExp(status));
    }
    for (const fidelity of ["exact", "equivalent", "approximate", "remote-only"]) {
      assert.match(verificationFirst, new RegExp(fidelity));
    }
    assert.match(verificationFirst, /partial \(source-only\)/);
    assert.match(verificationFirst, /Validation Fidelity/);
    assert.match(verificationFirst, /Do not claim an `approximate` check proves the broader gate/);
    assert.match(verificationFirst, /harness-review/);
    assert.match(verificationFirst, /\| Do not write \|/);
    assert.match(verificationFirst, /should pass/);
    assert.match(verificationFirst, /`partial` versus `unconfirmed`/);
    assert.match(verificationFirst, /unconfirmed \(<the confirming method that would settle it>\)/);
    assert.match(verificationFirst, /## Before Reporting/);
    assert.match(verificationFirst, /^\[ \] /m);
    assert.match(verificationFirst, /report the gap instead of the claim/);
    assert.match(testDesign, /## Dual-Edit Mutation Check/);
    assert.match(testDesign, /## Live Surface \(`Launch -> Doctor -> Drive -> Evidence -> Teardown`\)/);
    assert.match(testDesign, /covered_paths/);
    assert.match(testDesign, /sync_commit/);
  });

  await test("core skills include behavior-calibrating examples", () => {
    const expected = [
      ["entry", "ask-harness", "## Example Routes", "SKILL.md"],
      ["workflow", "stacked-branch-workflow", "## Output Templates", "SKILL.md"],
      ["workflow", "workflow-packaging-auditor", "## Candidate Qualification Rules", "SKILL.md"],
      ["workflow", "grill", "## Mode: `docs`", "SKILL.md"],
      ["change", "change-planner", "## v4 `.changes` Workspace Commands", "SKILL.md"],
      ["change", "architecture-scout", "## Example Scout", "SKILL.md"],
      ["change", "diagnose", "## Example Diagnosis", "SKILL.md"],
      ["change", "prototype-spike", "## Example Spike Loop", "SKILL.md"],
      ["change", "verification-first", "## Example Validation Record", "SKILL.md"],
      ["knowledge", "memory-context-contract", "## Examples", "SKILL.md"],
      ["knowledge", "design-code-explainer", "## Example Mapping", "SKILL.md"],
      ["knowledge", "technical-doc-refinement", "## Example Edit", "SKILL.md"],
      ["review", "skill-judge", "## Example Finding", "SKILL.md"],
      ["review", "skill-authoring-governance", "## Example Edits", "SKILL.md"],
      ["review", "subagent-projection-review", "## Example Finding", "SKILL.md"],
      ["review", "subagent-judge", "## Anti-Patterns", "SKILL.md"],
      ["operations", "handoff-checkpoint", "## Good vs Bad", "SKILL.md"],
      ["operations", "skill-cleaner", "## Analyzer Notes", "SKILL.md"]
    ];
    for (const [category, skill, heading, relativeFile] of expected) {
      const text = fs.readFileSync(path.join(packageRoot, "skills", category, skill, relativeFile), "utf8");
      assert.match(text, new RegExp(heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `${skill}/${relativeFile} missing ${heading}`);
    }
  });

  await test("meta skills enforce codification ladder, blinded ablation, and Pi/OMP adapters", () => {
    const auditor = fs.readFileSync(path.join(packageRoot, "skills", "workflow", "workflow-packaging-auditor", "SKILL.md"), "utf8");
    assert.match(auditor, /project-selected durable knowledge provider/);
    assert.match(auditor, /configured durable knowledge records/);
    assert.match(auditor, /## Rule Codification Promotion Ladder/);
    assert.doesNotMatch(auditor, /\.memory\//);
    assert.doesNotMatch(auditor, /Agent Wiki/);

    const cleanerDir = path.join(packageRoot, "skills", "operations", "skill-cleaner");
    const cleanerSkill = fs.readFileSync(path.join(cleanerDir, "SKILL.md"), "utf8");
    assert.match(cleanerSkill, /## Rule Codification Promotion Ladder/);
    assert.match(cleanerSkill, /Codex, Pi, or OMP/);
    assert.equal(fs.existsSync(path.join(cleanerDir, "scripts", "adapters", "pi.py")), true);
    assert.equal(fs.existsSync(path.join(cleanerDir, "scripts", "adapters", "omp.py")), true);
    assert.equal(fs.existsSync(path.join(cleanerDir, "scripts", "adapters", "hermes.py")), false);
    assert.equal(fs.existsSync(path.join(cleanerDir, "scripts", "adapters", "opencode.py")), false);
    const piAdapter = fs.readFileSync(path.join(cleanerDir, "scripts", "adapters", "pi.py"), "utf8");
    assert.match(piAdapter, /\.pi\/agent\/skills/);
    assert.match(piAdapter, /\.pi\/agent\/sessions/);
    assert.match(piAdapter, /\.pi\/agent\/settings\.json/);
    const ompAdapter = fs.readFileSync(path.join(cleanerDir, "scripts", "adapters", "omp.py"), "utf8");
    assert.match(ompAdapter, /\.omp\/agent\/sessions/);
    assert.match(ompAdapter, /\.omp\/agent\/history\.db/);
    assert.match(ompAdapter, /\.omp\/agent\/config\.yml/);

    const skillJudge = fs.readFileSync(path.join(packageRoot, "skills", "review", "skill-judge", "SKILL.md"), "utf8");
    assert.match(skillJudge, /90-100/);
    assert.match(skillJudge, /READY_WITH_NOTES/);
    assert.match(skillJudge, /NEEDS_REDESIGN/);
    assert.match(skillJudge, /references\/blinded-ablation-protocol\.md/);
    assert.equal(
      fs.existsSync(path.join(packageRoot, "skills", "review", "skill-judge", "references", "blinded-ablation-protocol.md")),
      true
    );

    const governance = fs.readFileSync(path.join(packageRoot, "skills", "review", "skill-authoring-governance", "SKILL.md"), "utf8");
    assert.match(governance, /disable-model-invocation: true/);
    assert.match(governance, /agents\/openai\.yaml/);
    assert.doesNotMatch(governance, /`triggers`:|`negativeTriggers`:|`requires`:/);

    const subagentReview = fs.readFileSync(path.join(packageRoot, "skills", "review", "subagent-projection-review", "SKILL.md"), "utf8");
    assert.match(subagentReview, /explorer/);
    assert.match(subagentReview, /5-field Mission Packet/);
  });

  await test("design code explainer template does not ship sample evidence", () => {
    const template = fs.readFileSync(
      path.join(packageRoot, "skills", "knowledge", "design-code-explainer", "assets", "report-template.html"),
      "utf8"
    );
    for (const forbidden of [
      "替换为",
      "src/import",
      "RetryPolicy",
      "retry.test",
      "ImportPlanner",
      "path/to/",
      "sample/",
      "example/"
    ]) {
      assert.doesNotMatch(template, new RegExp(forbidden.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }
    assert.match(template, /\{\{REPORT_TITLE\}\}/);
    assert.match(template, /\{\{TRACEABILITY_TABLE\}\}/);
  });

  await test("design code explainer routes visuals without duplicating renderer contracts", () => {
    const skill = fs.readFileSync(
      path.join(packageRoot, "skills", "knowledge", "design-code-explainer", "SKILL.md"),
      "utf8"
    );
    const contract = fs.readFileSync(
      path.join(packageRoot, "skills", "knowledge", "design-code-explainer", "references", "report-contract.md"),
      "utf8"
    );
    for (const text of [skill, contract]) {
      assert.match(text, /`show-me`/);
      assert.match(text, /`archify`/);
      assert.match(text, /inline SVG|simple HTML/);
    }
    assert.match(skill, /do not duplicate its JSON IR, schema, or validation contract here/);
    assert.match(
      skill,
      /source-grounded:[\s\S]*show-me's view choice and archify's\s+rendering never substitute for design or code evidence/
    );
  });

  await test("skill-only distribution docs distinguish full harness install", () => {
    const readme = fs.readFileSync(path.join(packageRoot, "README.md"), "utf8");
    const normalized = readme.replace(/\s+/g, " ");
    assert.match(normalized, /complete harness install/);
    assert.match(normalized, /Skill-only installers/);
    assert.match(normalized, /does not install rules, templates, or subagents/);
  });

  await test("core skills avoid project-bound tokens and retired skill/v1 references", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    const forbidden = [
      "DBackup",
      "dbackup",
      "Redmine",
      "build-dbackup",
      "quick-project",
      "dbackup-change",
      ".skills/skill-cleaner",
      "change-workspace-operator",
      "design-doc-refiner",
      "grill-with-human",
      "grill-with-docs",
      "grill-with-diff",
      "slice-template-and-acceptance.md",
      "implementation-design/",
      "proposal.md",
      "tasks.md",
      "terminology.md",
      "execution-map.md"
    ];
    for (const skill of manifest.assets.skills) {
      const dir = path.join(packageRoot, skill.source);
      const files = collectFiles(dir)
        .filter((file) => !file.includes(`${path.sep}__pycache__${path.sep}`));
      for (const file of files) {
        const text = fs.readFileSync(file, "utf8");
        for (const token of forbidden) {
          assert.doesNotMatch(
            text,
            new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
            `${path.relative(packageRoot, file)} contains ${token}`
          );
        }
      }
    }
  });

  await test("grill merges human, docs, and diff modes with read-only defaults", () => {
    const manifest = fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8");
    assert.doesNotMatch(manifest, /"humanizer"/);

    const grill = fs.readFileSync(path.join(packageRoot, "skills", "workflow", "grill", "SKILL.md"), "utf8").replace(/\s+/g, " ");
    for (const required of [
      "Read-only by default",
      "## Mode: `human`",
      "one question at a time",
      "## Mode: `docs`",
      "Pre-mortem",
      "READY | READY_WITH_NOTES | NOT_READY | NEEDS_USER_DECISION",
      "## Mode: `diff`",
      "Scope Packet",
      "do not rely on `git diff` alone",
      "Dependency",
      "Necessity",
      "confirmed | needs change | unclear | skipped"
    ]) {
      assert(grill.includes(required), `grill missing ${required}`);
    }

    const technicalDoc = fs.readFileSync(path.join(packageRoot, "skills", "knowledge", "technical-doc-refinement", "SKILL.md"), "utf8");
    assert.match(technicalDoc, /anti-AI writing pass/);
    assert.match(technicalDoc, /writing-patterns\.md/);
    assert.match(technicalDoc, /PR\/MR descriptions/);
    assert.match(technicalDoc, /release notes/);
    assert.match(technicalDoc, /external `humanizer`/);
  });

  await test("durable knowledge contract is provider-neutral and receipt-free", () => {
    const skillDir = path.join(packageRoot, "skills", "knowledge", "memory-context-contract");
    const skill = fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8");
    assert.match(skill, /project-selected durable knowledge provider/);
    assert.match(skill, /Core does not select, install, or name a provider/);
    assert.match(skill, /If none is selected, do not guess or initialize one/);
    assert.equal(fs.existsSync(path.join(skillDir, "scripts")), false, "context receipt scripts must be deleted");
    assert.equal(fs.existsSync(path.join(skillDir, "references")), false, "context receipt references must be deleted");

    const manifestJson = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    const memoryAsset = manifestJson.assets.templates.find((asset) => asset.id === "memory-index");
    assert.equal(memoryAsset, undefined);
  });

  await test("loop contract is single-sourced and preserves the reconciled behaviors", () => {
    const loopRule = fs.readFileSync(path.join(packageRoot, "rules", "loop-contract.md"), "utf8");
    const loopRuleText = loopRule.replace(/\s+/g, " ");
    const expectedLoopSignatures = [
      ["observe and understand", /Observe current state and understand affected behavior/i],
      ["keep context proportionate", /a short response can suffice for settled local work/i],
      ["minimal-implementation discipline", /Apply minimal-implementation discipline/i],
      ["respect authorized scope", /Implement only authorized scope/i],
      ["review scope and formal boundaries", /Review against current source and project baselines/i],
      ["verify and preserve useful state", /Verify with the smallest credible check/i],
      ["return changed decisions to plan", /update `plan\.md` and `decisions\/DR-\*\.md` before continuing downstream edits/i]
    ];
    for (const [behavior, pattern] of expectedLoopSignatures) {
      assert.match(loopRuleText, pattern, `loop contract lost the behavior: ${behavior}`);
    }

    const excludedPrefixes = [
      ".changes/",
      ".rules/",
      ".agents/",
      ".codex/",
      ".harness/",
      ".worktree/",
      "node_modules/"
    ];
    const sources = spawnSync(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
      { cwd: packageRoot, encoding: "utf8" }
    );
    assert.equal(sources.status, 0, `git ls-files failed: ${sources.stderr}`);
    const signaturePatterns = expectedLoopSignatures.map(([, pattern]) => pattern);
    const duplicates = [];
    for (const relative of sources.stdout.split("\0")) {
      if (!relative.endsWith(".md") || relative === "rules/loop-contract.md") {
        continue;
      }
      if (excludedPrefixes.some((prefix) => relative.startsWith(prefix))) {
        continue;
      }
      const fullPath = path.join(packageRoot, relative);
      if (!fs.existsSync(fullPath)) {
        continue;
      }
      const text = fs.readFileSync(fullPath, "utf8").replace(/\s+/g, " ");
      const matches = signaturePatterns.filter((pattern) => pattern.test(text));
      if (matches.length >= 4) {
        duplicates.push(`${relative} (${matches.length} loop-step signatures)`);
      }
    }
    assert.deepEqual(
      duplicates,
      [],
      `the loop step list must exist only in rules/loop-contract.md; found a second copy in:\n${duplicates.join("\n")}`
    );
  });

  await test("one-outcome rule is single-sourced from the loop contract", () => {
    const loopRule = fs.readFileSync(path.join(packageRoot, "rules", "loop-contract.md"), "utf8").replace(/\s+/g, " ");

    const signatures = [
      ["one reviewable outcome", /one reviewable outcome/i],
      ["split independent outcomes", /split independent outcomes/i],
      ["risk tiers", /risk tiers into separate changes/i],
      ["stack dependent changes", /stack dependent changes in branch order/i]
    ];
    for (const [behavior, pattern] of signatures) {
      assert.match(loopRule, pattern, `rules/loop-contract.md lost the one-outcome behavior: ${behavior}`);
    }

    const excludedPrefixes = [
      ".changes/",
      ".rules/",
      ".agents/",
      ".codex/",
      ".harness/",
      ".worktree/",
      "node_modules/"
    ];
    const sources = spawnSync(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
      { cwd: packageRoot, encoding: "utf8" }
    );
    assert.equal(sources.status, 0, `git ls-files failed: ${sources.stderr}`);
    const duplicates = [];
    for (const relative of sources.stdout.split("\0")) {
      if (!relative.endsWith(".md") || relative === "rules/loop-contract.md") {
        continue;
      }
      if (excludedPrefixes.some((prefix) => relative.startsWith(prefix))) {
        continue;
      }
      const fullPath = path.join(packageRoot, relative);
      if (!fs.existsSync(fullPath)) {
        continue;
      }
      const text = fs.readFileSync(fullPath, "utf8").replace(/\s+/g, " ");
      const matches = signatures.filter(([, pattern]) => pattern.test(text)).map(([behavior]) => behavior);
      if (matches.length >= 3) {
        duplicates.push(`${relative} (${matches.length} one-outcome signatures: ${matches.join(", ")})`);
      }
    }
    assert.deepEqual(
      duplicates,
      [],
      `the one-outcome rule must stay in rules/loop-contract.md; found a restatement in:\n${duplicates.join("\n")}`
    );
  });

  await test("solution decision rule is single-sourced from the loop contract", () => {
    const loopRule = fs
      .readFileSync(path.join(packageRoot, "rules", "loop-contract.md"), "utf8")
      .replace(/\s+/g, " ");

    const signatures = [
      ["open-choice trigger", /meaningful design choice remains open before locking `plan\.md`/i],
      [
        "two options or written justification",
        /at least two options \(or one option with written justification\)/i
      ],
      [
        "criteria from accepted requirements",
        /criteria from accepted requirements or constraints, with evidence per option/i
      ],
      [
        "rejected criterion and reason",
        /the selected option and the failing criterion\/reason for each rejected option/i
      ],
      [
        "assumptions and reopen trigger",
        /underlying assumptions and the trigger that reopens the decision/i
      ],
      [
        "low-risk compact exception",
        /Low-risk settled work may record a one-line justification in `plan\.md`/i
      ]
    ];
    for (const [behavior, pattern] of signatures) {
      assert.match(
        loopRule,
        pattern,
        `rules/loop-contract.md lost the solution decision behavior: ${behavior}`
      );
    }

    const pointer = "rules/loop-contract.md:Solution Decision Record";
    const excludedPrefixes = [
      ".changes/",
      ".rules/",
      ".agents/",
      ".codex/",
      ".harness/",
      ".worktree/",
      "node_modules/"
    ];
    const sources = spawnSync(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
      { cwd: packageRoot, encoding: "utf8" }
    );
    assert.equal(sources.status, 0, `git ls-files failed: ${sources.stderr}`);
    const duplicates = [];
    for (const relative of sources.stdout.split("\0")) {
      if (!relative.endsWith(".md") || relative === "rules/loop-contract.md") {
        continue;
      }
      if (excludedPrefixes.some((prefix) => relative.startsWith(prefix))) {
        continue;
      }
      const fullPath = path.join(packageRoot, relative);
      if (!fs.existsSync(fullPath)) {
        continue;
      }
      const text = fs.readFileSync(fullPath, "utf8").replace(/\s+/g, " ");
      const matches = signatures
        .filter(([, pattern]) => pattern.test(text))
        .map(([behavior]) => behavior);
      const pointsAtRule = text.includes(pointer);
      if (matches.length >= 2 || (pointsAtRule && matches.length >= 1)) {
        duplicates.push(
          `${relative} (${matches.length} solution-decision signatures${
            pointsAtRule ? ", points at the rule" : ""
          }: ${matches.join(", ")})`
        );
      }
    }
    assert.deepEqual(
      duplicates,
      [],
      `the solution decision rule must stay in rules/loop-contract.md; found a restatement in:\n${duplicates.join("\n")}`
    );
  });

  await test("branch and worktree policy is single-sourced from its rule", () => {
    const hook = fs.readFileSync(path.join(packageRoot, ".githooks", "pre-commit"), "utf8");
    assert.match(hook, /rules\/worktree-branch-policy\.md/);
    assert.doesNotMatch(hook, /\.rules\//);

    const restatementSignatures = [
      /feat\/<topic>/,
      /fix\/<topic>/,
      /\.worktree\/<type>\/<topic>/,
      /Never edit it directly/,
      /git worktree add \.worktree/,
      /core\.hooksPath/,
      /git branch -d <type>\/<topic>/
    ];
    for (const readmeName of ["README.md", "README_CN.md"]) {
      const readme = fs.readFileSync(path.join(packageRoot, readmeName), "utf8");
      assert.match(readme, /rules\/worktree-branch-policy\.md/, `${readmeName} must point at rules/worktree-branch-policy.md`);
      const development = readme.split(/^## Development$/m)[1]?.split(/^## /m)[0];
      assert(development, `${readmeName} missing the Development section`);
      assert.match(development, /rules\/worktree-branch-policy\.md/);
      const repeated = restatementSignatures.filter((pattern) => pattern.test(readme)).map(String);
      assert.deepEqual(repeated, [], `${readmeName} restates branch policy: ${repeated.join(", ")}`);
    }
  });

  await test("core review guidance stays project-agnostic", () => {
    for (const rel of [
      "agents/explorer.md",
      "agents/reviewer.md",
      "agents/code-worker.md",
      "skills/review/harness-review/SKILL.md",
      "rules/loop-contract.md",
      "templates/user-global/AGENTS.md"
    ]) {
      const text = fs.readFileSync(path.join(packageRoot, rel), "utf8");
      assert.doesNotMatch(
        text,
        /DBackup|dbackup2|cnware|Job_Result|Mount_Executor|ACE_ERROR|ACE_INLINE|ACE_SYNCH|json_spirit|merge_vm_entries|cppstyle|cspell|std::unique_ptr|egm-review-loop|design_critic|zoom_out|MinGW/i,
        `${rel} must stay project- and plugin-agnostic`
      );
    }
  });

  await test("design deletion-audit and anti-anchoring guardrails stay in their owning assets", () => {
    const read = (rel) => fs.readFileSync(path.join(packageRoot, rel), "utf8").replace(/\s+/g, " ");
    const constitution = read("templates/user-global/AGENTS.md");
    assert.match(constitution, /lighter than an earlier draft/i);
    assert.match(constitution, /2 consecutive document-only revision rounds/i);

    const loop = read("rules/loop-contract.md");
    assert.match(loop, /cap consecutive doc-only design\/review rounds at 2/i);
    assert.match(loop, /`reviewer` \(`Mode: design`\) deletion audit/);

    const reviewer = read("agents/reviewer.md");
    assert.match(reviewer, /speculative defenses\/quotas added in earlier rounds/i);
    assert.match(reviewer, /In `Mode: design`, test every new class, hook, registry/i);
    assert.match(reviewer, /never to `Mode: design` docs proposing code, interface, concurrency, or build changes/i);

    const reviewSkill = read("skills/review/harness-review/SKILL.md");
    assert.match(reviewSkill, /already simplified \/ fixed \/ do not overturn/i);
  });

  await test("active decision guardrails stay single-sourced across core layers", () => {
    const read = (rel) => fs.readFileSync(path.join(packageRoot, rel), "utf8").replace(/\s+/g, " ");

    const constitution = read("templates/user-global/AGENTS.md");
    assert.match(constitution, /Re-check active user-confirmed decisions and rejected boundaries after context compaction/i);
    assert.match(constitution, /Update existing owning decision records when the user pivots, rejects a boundary, or supersedes/i);
    assert.match(constitution, /Cut incidental complexity, redundant state, and speculative wrappers/i);
    assert.doesNotMatch(
      constitution,
      /\.changes\/|DR-\*|state_root|harness-change-doc|Confirmed Guardrails|guarded_paths|supersede-decision/i
    );

    const loop = read("rules/loop-contract.md");
    for (const required of [
      "### Active Decision Guardrails",
      "resolved via `harness-change-doc`",
      "never `review-only`/`plan-only` or unrequested workspaces",
      "record user-confirmed pivots, rejections, or rollbacks as `frozen` `DR-*`",
      "mark replaced `DR-*` `superseded`",
      "Re-read active `frozen` `DR-*` after compaction",
      "pause with `NEEDS_USER_DECISION` on conflict"
    ]) {
      assert(loop.includes(required), `rules/loop-contract.md missing active guardrail clause: ${required}`);
    }
    assert.doesNotMatch(loop, /Confirmed Guardrails|guarded_paths|supersede-decision/i);

    const planner = read("skills/change/change-planner/SKILL.md").replace(/\\\|/g, "|");
    for (const required of [
      "rules/loop-contract.md:Active Decision Guardrails",
      "`review-only`, `plan-only`, or read-only tasks",
      "add-decision <change-id> --slug <slug> [--status draft|frozen] [--supersedes DR-nnn]",
      "set-status <change-id> --path <relpath> --status <status> [--supersedes DR-nnn]"
    ]) {
      assert(planner.includes(required), `change-planner missing ${required}`);
    }
    assert.doesNotMatch(planner, /Confirmed Guardrails|guarded_paths|supersede-decision/i);

    const reviewSkill = read("skills/review/harness-review/SKILL.md");
    for (const required of [
      "active `frozen` `DR-*` paths—never `superseded` `DR-*`",
      "Before applying review fixes (including external checklists), check active `frozen` `DR-*`",
      "record any confirmed `DR-*` supersession before editing"
    ]) {
      assert(reviewSkill.includes(required), `harness-review missing ${required}`);
    }

    const handoff = read("skills/operations/handoff-checkpoint/SKILL.md");
    for (const required of [
      "active `frozen` `DR-*` paths (with one-line boundaries) and `superseded` `DR-*` IDs",
      "re-read pinned active `frozen` `DR-*` files from `state_root/.changes/<task-id>/decisions/` before editing",
      "never carry `superseded` `DR-*` forward as active authority"
    ]) {
      assert(handoff.includes(required), `handoff-checkpoint missing ${required}`);
    }

    const signatures = [
      ["non-readonly-workspace guard", /never `review-only`\/`plan-only` or unrequested workspaces/i],
      ["record pivots as frozen DR", /record user-confirmed pivots, rejections, or rollbacks as `frozen` `DR-\*`/i],
      ["re-read after compaction", /re-read active `frozen` `DR-\*` after compaction/i]
    ];
    const excludedPrefixes = [".changes/", ".rules/", ".agents/", ".codex/", ".harness/", ".worktree/", "node_modules/"];
    const sources = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
      cwd: packageRoot,
      encoding: "utf8"
    });
    assert.equal(sources.status, 0, `git ls-files failed: ${sources.stderr}`);
    const duplicates = [];
    for (const relative of sources.stdout.split("\0")) {
      if (!relative.endsWith(".md") || relative === "rules/loop-contract.md") continue;
      if (excludedPrefixes.some((prefix) => relative.startsWith(prefix))) continue;
      const fullPath = path.join(packageRoot, relative);
      if (!fs.existsSync(fullPath)) continue;
      const text = fs.readFileSync(fullPath, "utf8").replace(/\s+/g, " ");
      const matches = signatures.filter(([, pattern]) => pattern.test(text)).map(([label]) => label);
      if (matches.length >= 2) {
        duplicates.push(`${relative} (${matches.join(", ")})`);
      }
    }
    assert.deepEqual(
      duplicates,
      [],
      `active decision guardrail contract must stay in rules/loop-contract.md; found restatement in:\n${duplicates.join("\n")}`
    );
  });
}
