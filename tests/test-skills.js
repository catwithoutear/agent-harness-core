import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontMatter } from "../lib/change/markdown.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROLE_CONTRACTS_DIR = path.join("skills", "workflow", "workflow-control", "references", "role-contracts");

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
  await test("manifest skill sources have minimal frontmatter", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    for (const skill of manifest.assets.skills) {
      const skillFile = path.join(packageRoot, skill.source, "SKILL.md");
      assert.equal(fs.existsSync(skillFile), true, `${skill.id} missing SKILL.md`);
      const meta = parseFrontMatter(skillFile);
      assert.deepEqual(Object.keys(meta).sort(), ["description", "name"]);
      assert.equal(meta.name, skill.runtimeName);
      assert.equal(meta.description, skill.description);
    }
  });

  await test("skill descriptions are trigger-focused", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    for (const skill of manifest.assets.skills) {
      assert.match(skill.description, /^Use when /, `${skill.id} description should start with Use when`);
      assert(skill.description.length <= 240, `${skill.id} description is too long`);
    }
  });

  await test("redmine client tries the raw upload body before multipart", () => {
    const result = spawnSync("python3", ["-m", "unittest", "test_redmine_upload", "-q"], {
      cwd: path.join(packageRoot, "tests"),
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
      encoding: "utf8",
      timeout: 120000
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
  });

  await test("archify bundle is self-contained and vendored with its runtime", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    const archify = manifest.assets.skills.find((skill) => skill.id === "archify");
    assert(archify, "archify manifest entry missing");
    const skillRoot = path.join(packageRoot, archify.source);
    for (const required of [
      "SKILL.md",
      "bin/archify.mjs",
      "schemas/architecture.schema.json",
      "schemas/workflow.schema.json",
      "examples/web-app.architecture.json",
      "LICENSE"
    ]) {
      assert.equal(fs.existsSync(path.join(skillRoot, required)), true, `archify missing ${required}`);
    }
    assert.equal(fs.existsSync(path.join(skillRoot, "scripts", "check-update.mjs")), false, "archify must stay offline-safe");
  });

  await test("design review uses one actionable project-agnostic principles baseline", () => {
    const skill = fs.readFileSync(
      path.join(packageRoot, "skills", "review", "multi-lens-design-review", "SKILL.md"),
      "utf8"
    );
    const baseline = fs.readFileSync(
      path.join(
        packageRoot,
        "skills",
        "review",
        "multi-lens-design-review",
        "references",
        "design-principles-baseline.md"
      ),
      "utf8"
    );
    const implementationDesign = fs.readFileSync(
      path.join(packageRoot, "templates", "changes", "implementation-design", "README.md"),
      "utf8"
    );

    for (const required of [
      "references/design-principles-baseline.md",
      "single canonical baseline",
      "investigation prompts",
      "per-family N/A",
      "design_quality"
    ]) {
      assert.match(skill, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }

    const principleHeadings = [...baseline.matchAll(/^### ((?:CQ|AQ)-\d+) .+$/gm)];
    assert.equal(principleHeadings.length, 23, "baseline principle inventory changed unexpectedly");
    for (let index = 0; index < principleHeadings.length; index += 1) {
      const start = principleHeadings[index].index;
      const end = principleHeadings[index + 1]?.index ?? baseline.indexOf("## Cross-Principle Interpretation");
      const section = baseline.slice(start, end);
      for (const field of ["**Intent:**", "**Ask:**", "**Evidence:**", "**Warning signs and tradeoffs:**"]) {
        assert.match(section, new RegExp(field.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `${principleHeadings[index][1]} missing ${field}`);
      }
    }

    for (const required of [
      "high cohesion inside the boundary and low coupling",
      "Information Hiding, Contracts, And Invariants",
      "Dependency Direction And Abstraction Fitness",
      "Composition, Substitutability, And Extension",
      "Ownership, Lifetime, And Resource Safety",
      "RAII",
      "std::unique_ptr",
      "Explicit State, Data Shape, And Local Reasoning",
      "Explicit Errors And Failure Semantics",
      "KISS and YAGNI",
      "DRY applies to knowledge",
      "SOLID",
      "diagnostic vocabulary for responsibilities",
      "Capability-Centered Boundaries",
      "Controller, Service, Manager, Util",
      "Data Ownership, Integrity, And Evolution",
      "transaction boundary, idempotency identity",
      "compensation, reconciliation",
      "Failure Design, Recovery, And Degraded Modes",
      "Fault Isolation, Backpressure, And Resource Governance",
      "threads, tasks, memory, queues, connections",
      "Observability, Diagnosability, And Operability",
      "Quantified Performance And Capacity Budgets",
      "throughput, latency, concurrency, memory, storage",
      "Compatibility, Migration, And Progressive Evolution",
      "canary/gray criteria",
      "Testability And Verification Seams",
      "Security, Privacy, And Trust Boundaries",
      "Configuration, Deployment, And Environmental Independence",
      "Policy versus mechanism",
      "Local reasoning"
    ]) {
      assert.match(baseline, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `baseline missing ${required}`);
    }

    for (const forbidden of ["DBackup", "Redmine", "CNware", "/home/"]) {
      assert.doesNotMatch(baseline, new RegExp(forbidden, "i"));
    }

    assert.match(implementationDesign, /canonical code and\s+architecture design-principles baseline/);
    assert.match(implementationDesign, /report material findings; explicit formal coverage still applies/);
  });

  await test("design review reports missing requirement intake before solution design", () => {
    const skill = fs.readFileSync(
      path.join(packageRoot, "skills", "review", "multi-lens-design-review", "SKILL.md"),
      "utf8"
    ).replace(/\s+/g, " ");
    for (const required of [
      "## Intake Check",
      "Before reviewing solution design",
      "original request",
      "why the work is needed now",
      "observable outside the change",
      "missing motivation or success signals",
      "labeled as inferred",
      "review judgment, not a validator field check"
    ]) {
      assert.match(
        skill,
        new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
        `design review missing intake check phrase: ${required}`
      );
    }
    const requirementsTemplate = fs.readFileSync(
      path.join(packageRoot, "templates", "changes", "requirements.md"),
      "utf8"
    );
    for (const heading of ["## Motivation", "## Problem", "## Success Signals", "## Open Questions"]) {
      assert.match(requirementsTemplate, new RegExp(`^${heading}$`, "m"), `requirements template missing ${heading}`);
    }
  });

  await test("solution decisions record a comparison before design review", () => {
    const rule = fs
      .readFileSync(path.join(packageRoot, "rules", "loop-contract.md"), "utf8")
      .replace(/\s+/g, " ");
    const workflow = fs
      .readFileSync(path.join(packageRoot, "skills", "workflow", "workflow-control", "SKILL.md"), "utf8")
      .replace(/\s+/g, " ");
    const planner = fs
      .readFileSync(path.join(packageRoot, "skills", "change", "change-planner", "SKILL.md"), "utf8")
      .replace(/\s+/g, " ");
    const designReview = fs
      .readFileSync(
        path.join(packageRoot, "skills", "review", "multi-lens-design-review", "SKILL.md"),
        "utf8"
      )
      .replace(/\s+/g, " ");

    // The comparison contract is normative only in the loop rule.
    for (const required of [
      "## Solution Decision Record",
      "after the proposal is challenged",
      "record the comparison before the solution-design review",
      "at least two options, or one option with a written justification",
      "criteria drawn from the accepted requirements or design constraints",
      "the evidence for each option",
      "for each rejected option, the criterion and the reason it was rejected",
      "the assumptions the choice depends on",
      "the trigger that reopens the decision",
      "Low-risk work with a settled direction may record a one-line justification",
      "`add-decision` writes only the section skeleton",
      "fill every comparison field above",
      "`.changes/templates/decisions/decision-record.md`",
      "templates/changes/decisions/decision-record.md",
      "This is a review judgment",
      "no validator infers that a choice was meaningful"
    ]) {
      assert(rule.includes(required), `loop contract missing solution decision rule: ${required}`);
    }

    // Execution skills point at the owning rule instead of restating it.
    const pointer = "rules/loop-contract.md:Solution Decision Record";
    assert(workflow.includes(pointer), "workflow-control must point at the solution decision rule");
    assert(planner.includes(pointer), "change-planner must point at the solution decision rule");
    for (const [name, text] of [["workflow-control", workflow], ["change-planner", planner]]) {
      assert.doesNotMatch(text, /at least two options/i, `${name} restates the comparison rule`);
      assert.doesNotMatch(text, /one-line justification/i, `${name} restates the compact exception`);
    }

    // The design review judges the record; it does not define the rule.
    for (const required of [
      "## Solution Decision Check",
      "no recorded comparison",
      "criteria or per-option evidence are missing",
      "rejected option names no criterion or no reason",
      "assumptions are missing",
      "no revisit trigger",
      "single-option justification",
      pointer,
      "review judgment, not a validator field check"
    ]) {
      assert(designReview.includes(required), `design review missing decision check: ${required}`);
    }
    // Paraphrases of the rule's trigger and single-option exception stay in
    // the rule; the review only points at them.
    for (const paraphrased of [
      /at least two options/i,
      /one-line justification/i,
      /single option is acceptable/i,
      /low-risk work with a settled direction/i,
      /meaningful design choice (?:remains?|is left|left) open/i,
      /after the proposal (?:is|was|has been) challenged/i
    ]) {
      assert.doesNotMatch(
        designReview,
        paraphrased,
        `design review restates the solution decision rule instead of pointing at it: ${paraphrased}`
      );
    }
  });

  await test("ask harness resolves source and deployed runtime evidence", () => {
    const text = fs.readFileSync(path.join(packageRoot, "skills", "entry", "ask-harness", "SKILL.md"), "utf8");
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    const askHarness = manifest.assets.skills.find((skill) => skill.id === "ask-harness");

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
      "no manifest candidate exists that passes Core identity validation"
    ]) {
      assert.match(text, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `ask-harness missing ${required}`);
    }

    assert.match(text, /`harness\.manifest\.json`[\s\S]*`\.harness\/core\/harness\.manifest\.json`[\s\S]*`\.harness\/projection-state\.json`/);
    assert.doesNotMatch(text, /DBackup/i);
    assert(askHarness.requires.includes("harness.manifest.json or .harness/core/harness.manifest.json when available"));
    assert(askHarness.requires.includes(".harness/projection-state.json when checking installed assets"));
  });

  await test("review packet gate uses shared gate vocabulary", () => {
    const text = fs.readFileSync(path.join(packageRoot, "skills", "review", "review-packet-gate", "SKILL.md"), "utf8");
    assert.match(text, /\bREADY\b/);
    assert.match(text, /\bREADY_WITH_NOTES\b/);
    assert.match(text, /\bNOT_READY\b/);
    assert.match(text, /\bNEEDS_USER_DECISION\b/);
    assert.match(text, /\bNEEDS_COUNCIL\b/);
    assert.match(text, /scope-alignment evidence/);
    assert.match(text, /consumer completeness findings/);
    assert.match(text, /validation-gap findings/);
    assert.doesNotMatch(text, /\bBLOCK\b/);
    assert.doesNotMatch(text, /\bAPPROVE\b/);
  });

  await test("review packet gate documents the sole structured review-run protocol", () => {
    const text = fs.readFileSync(path.join(packageRoot, "skills", "review", "review-packet-gate", "SKILL.md"), "utf8");
    const protocolDoc = fs.readFileSync(
      path.join(packageRoot, "skills", "review", "review-packet-gate", "references", "review-run-protocol.md"),
      "utf8"
    );
    const sourceNavDoc = fs.readFileSync(
      path.join(packageRoot, "skills", "review", "review-packet-gate", "references", "source-navigation.md"),
      "utf8"
    );
    const combinedProtocol = `${text}\n${protocolDoc}\n${sourceNavDoc}`;

    assert.match(text, /## Review-Run Protocol/);
    assert.match(text, /protocol=review-run/);
    assert.match(text, /fail closed/);
    assert.match(text, /references\/review-run-protocol\.md/);
    assert.match(text, /references\/source-navigation\.md/);

    for (const required of [
      "dispatch contract",
      "## Target Identity",
      "review-target",
      "## Execution Selection",
      "## Dispatch And Return",
      "execution_profile=native",
      "native-review-packet",
      "native_observation_mapping",
      "## Relation Ledger",
      "canonical JSON",
      "init-review-run",
      "RULE_SOURCE_GAP",
      "RULE_COVERAGE_GAP",
      "EVIDENCE_GAP",
      "coverage_gate",
      "review_gate",
      "implementation_verification_gate",
      "independent_review_gate",
      "style_gate",
      "overall_gate",
      "phase-a-packet",
      "coordinator_source_assessment",
      "review-target-digest.mjs",
      "fail closed"
    ]) {
      assert.match(combinedProtocol, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `review packet gate missing ${required}`);
    }
    const protocolStart = text.indexOf("## Review-Run Protocol");
    assert(protocolStart >= 0, "review packet gate missing the Review-Run Protocol section");
    assert.match(
      text.slice(protocolStart),
      /references\/review-run-routing\.md/,
      "review packet gate Review-Run Protocol must point at references/review-run-routing.md"
    );
    assert.match(
      text.slice(protocolStart),
      /references\/review-run-protocol\.md/,
      "review packet gate Review-Run Protocol must point at references/review-run-protocol.md"
    );
    const routing = fs.readFileSync(
      path.join(packageRoot, "skills", "review", "review-packet-gate", "references", "review-run-routing.md"),
      "utf8"
    );
    assert.match(
      routing,
      /authoritative\s+lifecycle is `review-packet-gate:Review-Run Protocol`/,
      "routing reference must state which lifecycle is authoritative"
    );
    assert.doesNotMatch(combinedProtocol, /review-run-v2|\bV1\b|\bV2\b|Expected Coverage Packet|PacketDigest/);
  });

  await test("multi-lens review supports a fresh independent code-only pass", () => {
    const text = fs.readFileSync(path.join(packageRoot, "skills/review/multi-lens-review/SKILL.md"), "utf8").replace(/\s+/g, " ");
    assert.match(text, /fork_turns=none/);
    assert.match(text, /Do not supply expected findings, suspected bugs or a desired fix/);
    assert.match(text, /optional code-only pass may omit pre-written plans and prior findings/);
    assert.match(text, /synthesize it with intent-aware review/);
    assert.match(text, /does not prove strong isolation/);
  });

  await test("ordinary code review uses the unified multi-lens procedure", () => {
    const multiLens = fs.readFileSync(path.join(packageRoot, "skills", "review", "multi-lens-review", "SKILL.md"), "utf8");
    const workflow = fs.readFileSync(path.join(packageRoot, "skills", "workflow", "workflow-control", "SKILL.md"), "utf8");
    const gate = fs.readFileSync(path.join(packageRoot, "skills", "review", "review-packet-gate", "SKILL.md"), "utf8");
    const command = fs.readFileSync(path.join(packageRoot, "commands", "harness", "review.md"), "utf8");
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    const entry = manifest.assets.skills.find((skill) => skill.id === "multi-lens-review");
    const normalize = (text) => text.replace(/\s+/g, " ");

    assert(entry, "multi-lens-review manifest entry missing");
    for (const trigger of ["code review", "review this diff", "review this commit", "review this MR", "review current task"]) {
      assert(entry.triggers.includes(trigger), `multi-lens-review missing ordinary routing trigger: ${trigger}`);
    }
    assert.doesNotMatch(entry.negativeTriggers.join("\n"), /ordinary (?:baseline|code) review/i);
    for (const negative of [
      "requirements or design review without implementation review",
      "review packet or formal gate without implementation review",
      "skill or subagent package review without implementation review"
    ]) {
      assert(entry.negativeTriggers.includes(negative), `multi-lens-review missing scoped negative trigger: ${negative}`);
    }

    assert.match(normalize(multiLens), /ordinary code review and re-review/);
    assert.match(normalize(multiLens), /project-native baseline/);
    assert.match(normalize(multiLens), /workflow-control:Review Coverage/);
    for (const text of [workflow, gate, command]) assert.match(text, /multi-lens-review/);
    assert.match(normalize(command), /grill-diff.*interactive hunk review/i);
    assert.match(normalize(multiLens), /without mandatory snapshots/);
    assert.match(normalize(multiLens), /no numeric confidence score is required/);
    assert.match(normalize(gate), /only when explicitly requested or required/);
    assert(!manifest.assets.skills.find((a) => a.id === "review-packet-gate").triggers.includes("findings"));
  });

  await test("MR finding lifecycle separates disposition, state, and knowledge promotion", () => {
    const skill = fs.readFileSync(path.join(packageRoot, "skills", "review", "review-packet-gate", "SKILL.md"), "utf8");
    const lifecycle = fs.readFileSync(
      path.join(packageRoot, "skills", "review", "review-packet-gate", "references", "mr-finding-lifecycle.md"),
      "utf8"
    );
    const discuss = fs.readFileSync(path.join(packageRoot, "skills", "third-party", "glab-mr-discuss", "SKILL.md"), "utf8");
    for (const required of [
      "defect",
      "project-style",
      "false",
      "replied",
      "modified",
      "verified",
      "reviewer_resolved",
      "complete-task-diff",
      "Project Rule",
      "Review Heuristic",
      "Code Analysis Method",
      "Workflow Guard",
      "Local Decision",
      "Rejected Candidate",
      "LOCAL_ONLY",
      "CANDIDATE",
      "READY_TO_PROMOTE",
      "REJECTED"
    ]) {
      assert.match(lifecycle, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `lifecycle missing ${required}`);
    }
    assert.match(skill, /references\/mr-finding-lifecycle\.md/);
    const normalize = (text) => text.replace(/\s+/g, " ");
    for (const boundary of [
      "including relevant nonblocking opportunities and owner-withdrawn fixes",
      "omission from a later clean report is not a disposition",
      "Match the finding's trigger, affected behavior and resolution evidence to the current target",
      "without treating it as repaired or silently authorizing the deferred edit",
      "do not feed prior conclusions into isolated discovery lanes"
    ]) assert(normalize(skill).includes(boundary), `re-review boundary missing ${boundary}`);
    for (const boundary of [
      "Before attributing a review miss",
      "a known deferred issue, a withdrawn fix",
      "Missing records leave the historical cause unknown",
      "whether earlier review detected it"
    ]) assert(normalize(lifecycle).includes(boundary), `retrospective boundary missing ${boundary}`);
    assert.doesNotMatch(lifecycle, /why self-review\/skill\/automation missed it/);
    assert.match(discuss, /discussions\/<discussion-id>\/notes/);
    assert.match(discuss, /"resolved":true/);
    assert.match(discuss, /explicit mutation authorization/);
    const normDiscuss = normalize(discuss);
    assert(normDiscuss.includes("### Reply Style And Draft Approval"));
    assert(normDiscuss.includes("natural engineer's voice"));
    assert(normDiscuss.includes("present it for user approval before posting"));

    const mrDescription = normalize(
      fs.readFileSync(path.join(packageRoot, "skills", "third-party", "glab-mr-description", "SKILL.md"), "utf8")
    );
    for (const marker of [
      "Verify any claimed mechanism or failure behavior",
      "actual callee implementation",
      "per-case unit-test listings",
      "unsubmitted local test suites as MR test coverage",
      "Compare the existing MR description against the current MR diff and commit messages",
      "Keep MR title language separate from description body language",
      "writing a Chinese description body does not authorize a Chinese MR title",
      "target repository's MR/commit title language and format rules"
    ]) {
      assert(mrDescription.includes(marker), `glab-mr-description missing marker: ${marker}`);
    }
  });

  await test("workflow assets route one review-run protocol and separate gates", () => {
    const workflow = fs.readFileSync(path.join(packageRoot, "skills", "workflow", "workflow-control", "SKILL.md"), "utf8");
    const routing = fs.readFileSync(
      path.join(packageRoot, "skills", "review", "review-packet-gate", "references", "review-run-routing.md"),
      "utf8"
    );
    const review = fs.readFileSync(path.join(packageRoot, "commands", "harness", "review.md"), "utf8");
    const command = fs.readFileSync(path.join(packageRoot, "commands", "harness", "workflow.md"), "utf8");
    assert.match(workflow, /review-packet-gate\/references\/review-run-routing\.md/);
    assert.doesNotMatch(workflow, /target-view-sealed/);
    for (const text of [routing, review, command]) {
      for (const required of ["protocol=review-run", "quick", "standard", "deep", "coverage_gate", "review_gate", "independent_review_gate", "style_gate", "implementation_verification_gate", "overall_gate"]) {
        assert.match(text, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      }
    }
    assert.match(review, /review-verifier/);
    for (const text of [routing, review, command]) {
      assert.match(text, /Phase A/);
      assert.match(text, /machine-built|machine transitions|machine barriers|separate machine/);
    }
    for (const text of [workflow, routing, review, command]) {
      assert.doesNotMatch(text, /review-run-v2|\bV1\b|\bV2\b|Expected Coverage Packet|PACKET_SEAL/);
    }
  });

  await test("execution completion is consistent across workflow surfaces without magic words", () => {
    for (const file of [
      "skills/workflow/workflow-control/SKILL.md",
      "rules/loop-contract.md",
      "commands/harness/workflow.md",
      "skills/workflow/workflow-control/references/role-contracts/harness-orchestrator.md"
    ]) {
      const text = fs.readFileSync(path.join(packageRoot, file), "utf8").replace(/\s+/g, " ");
      assert.match(text, /no workflow keyword or fixed phrase is required/i, file);
      for (const boundary of ["plan-only", "review-only", "budget", "staged-stop", "acceptance criteria", "external blocker"]) {
        assert(text.includes(boundary), `${file} missing ${boundary}`);
      }
      assert.doesNotMatch(text, /both signals|combines both|no workflow-use signal/i, file);
      assert.match(text, /NEEDS_USER_DECISION/, file);
    }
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
    const simplify = read("skills/workflow/simplify/SKILL.md");
    assert.match(simplify, /within current authorization/);
    assert.doesNotMatch(simplify, /if you did not just make/);
    const review = read("skills/review/review-packet-gate/SKILL.md");
    const reviewProtocol = read("skills/review/review-packet-gate/references/review-run-protocol.md");
    assert.match(review, /Never silently downgrade a required formal gate/);
    assert.match(review, /references\/review-run-protocol\.md/);
    assert.match(reviewProtocol, /Phase A receives only the machine-built neutral packet/);
    const clarify = read("skills/workflow/clarify/SKILL.md");
    assert.match(clarify, /少量彼此独立且必要的问题可以一次提出/);
    assert.match(clarify, /未收到回答、超时或预选项均不构成答案或审批/);
    const archify = read("skills/third-party/archify/SKILL.md");
    assert.match(archify, /never reuse the old receipt for changed bytes/);
    assert.match(archify, /stop repeating the same repair strategy/);
    const pve = read("skills/third-party/pve-vm-operations/SKILL.md");
    assert.match(pve, /Ask for explicit user confirmation immediately before execution/);
  });

  await test("change workspace skill documents tool entrypoints", () => {
    const text = fs.readFileSync(path.join(packageRoot, "skills", "change", "change-workspace-operator", "SKILL.md"), "utf8");
    for (const required of [
      "--repo-root",
      "--state-root",
      "--code-root",
      "harness-change-doc",
      "harness-change-validate",
      "resolve",
      "execution-map",
      "assign-slice",
      "init <change-id>",
      "--worktrees",
      "--inventory",
      "--suggest-cleanup",
      "--strict-layout",
      "add-terminology",
      "add-implementation-design",
      "add-review",
      "low-frequency",
      "migration input",
      "README.md",
      "locate",
      "read",
      "confirmed, disputed, and unverifiable",
      "scoping confidence"
    ]) {
      assert.match(text, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }
  });

  await test("worktree workflow assets document shared-state execution map contract", () => {
    const workflow = fs.readFileSync(path.join(packageRoot, "commands", "harness", "workflow.md"), "utf8");
    const handoff = fs.readFileSync(path.join(packageRoot, "commands", "harness", "handoff.md"), "utf8");
    const workspace = fs.readFileSync(path.join(packageRoot, "skills", "change", "change-workspace-operator", "SKILL.md"), "utf8");
    const planner = fs.readFileSync(path.join(packageRoot, "skills", "change", "change-planner", "SKILL.md"), "utf8");
    const checkpoint = fs.readFileSync(path.join(packageRoot, "skills", "operations", "handoff-checkpoint", "SKILL.md"), "utf8");

    for (const [name, text] of [
      ["workflow", workflow],
      ["handoff", handoff],
      ["change-workspace-operator", workspace],
      ["change-planner", planner],
      ["handoff-checkpoint", checkpoint]
    ]) {
      for (const required of ["state_root", "code_root", "execution-map", "Worktree", "Last Evidence"]) {
        assert.match(text, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `${name} missing ${required}`);
      }
      assert.doesNotMatch(text, /branch-local-state.*(?:supported|implemented)/i, `${name} presents branch-local-state as supported`);
    }

    for (const required of [
      "harness-change-doc --state-root <state-root> --code-root <code-root> resolve",
      "harness-change-doc --state-root <state-root> execution-map <change> --json",
      "harness-change-doc --state-root <state-root> assign-slice <change>",
      "harness-change-validate --state-root <state-root> --change <change> --worktrees",
      "stacked-branch-workflow"
    ]) {
      assert.match(workspace, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }

    assert.match(workflow, /Resolve `state_root`, `code_root`, and `active_change`/);
    assert.match(handoff, /local execution coordinate/);
    assert.match(planner, /dependency-ordered/);
    assert.match(checkpoint, /stale Worktree path/);
  });

  await test("change planner turns design artifacts into regulated task slices", () => {
    const text = fs.readFileSync(path.join(packageRoot, "skills", "change", "change-planner", "SKILL.md"), "utf8");
    for (const required of [
      ".changes",
      "change-workspace-operator",
      "architecture-scout",
      "diagnose",
      "prototype-spike",
      "verification-first",
      "harness-change-doc",
      "harness-change-validate",
      "requirements.md",
      "proposal.md",
      "design.md",
      "implementation-design",
      "subsystem",
      "module",
      "file/class mapping",
      "tasks.md",
      "tasks/README.md",
      "READY",
      "READY_WITH_NOTES",
      "NOT_READY",
      "NEEDS_USER_DECISION"
    ]) {
      assert.match(text, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }
    assert.doesNotMatch(text, /DBackup/i);
    assert.doesNotMatch(text, /Redmine/i);

    const manifestJson = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    const byId = Object.fromEntries(manifestJson.assets.skills.map((skill) => [skill.id, skill]));
    assert(byId["change-planner"].triggers.includes("design to tasks"));
    assert(byId["change-planner"].requires.includes("settled solution or accepted design"));
    assert(byId["change-planner"].negativeTriggers.includes("unresolved design"));
  });

  await test("acceptance evidence has one guidance owner and a consistent template", () => {
    const planner = fs
      .readFileSync(path.join(packageRoot, "skills", "change", "change-planner", "SKILL.md"), "utf8")
      .replace(/\s+/g, " ");
    const plannerRef = fs
      .readFileSync(
        path.join(packageRoot, "skills", "change", "change-planner", "references", "slice-template-and-acceptance.md"),
        "utf8"
      )
      .replace(/\s+/g, " ");
    const review = fs
      .readFileSync(path.join(packageRoot, "skills", "review", "review-packet-gate", "SKILL.md"), "utf8")
      .replace(/\s+/g, " ");
    const template = fs.readFileSync(
      path.join(packageRoot, "templates", "changes", "specs", "capability-template.md"),
      "utf8"
    );

    assert.match(template, /^acceptance: v1$/m);
    assert.match(template, /^\| Requirement \| Design owner \| Verification \|$/m);
    assert(template.includes("`<ACC-id> <accepted behavior>`"), "capability template must embed the ACC id");
    assert.match(template, /^#### Scenario: ACC-001 /m);
    assert.match(template, /^- Evidence: /m);

    assert(planner.includes("references/slice-template-and-acceptance.md"), "change-planner must point at acceptance reference");
    assert(planner.includes("templates/changes/specs/capability-template.md"), "change-planner must point at capability template");

    for (const required of [
      "templates/changes/specs/capability-template.md",
      "embedded in the Traceability requirement cell",
      "delta_spec.acceptance.id_pattern",
      "every scenario heading",
      "at least one `#### Scenario: ACC-<nnn> <condition>`",
      "every requirement has at least one accepted scenario",
      "unique across the change's delta specs",
      "at least one `- Evidence:` reference",
      "repository-relative",
      "absolute paths",
      "`..` segments",
      "symlinks that escape the repository root",
      "must exist from the repository root",
      "does not prove the evidence demonstrates the behavior"
    ]) {
      assert(plannerRef.includes(required), `change-planner reference missing acceptance detail: ${required}`);
    }

    assert.match(review, /change-planner:Acceptance Evidence/, "review must point at the acceptance owner");
    assert.doesNotMatch(
      review,
      /validator checks its acceptance ids and evidence paths mechanically/,
      "review-packet-gate must not restate the acceptance check list"
    );
    assert.doesNotMatch(
      `${planner}\n${plannerRef}`,
      /and one `#### Scenario/,
      "planner must not imply exactly one acceptance scenario per requirement"
    );
  });

  await test("workflow guidance preserves canonical design stage order", () => {
    const workflowControl = fs.readFileSync(path.join(packageRoot, "skills", "workflow", "workflow-control", "SKILL.md"), "utf8");
    const planner = fs.readFileSync(path.join(packageRoot, "skills", "change", "change-planner", "SKILL.md"), "utf8");
    const refiner = fs.readFileSync(path.join(packageRoot, "skills", "knowledge", "design-doc-refiner", "SKILL.md"), "utf8");
    const refinerContract = fs.readFileSync(
      path.join(packageRoot, "skills", "knowledge", "design-doc-refiner", "references", "output-contract.md"),
      "utf8"
    );
    const technicalDoc = fs.readFileSync(path.join(packageRoot, "skills", "knowledge", "technical-doc-refinement", "SKILL.md"), "utf8");
    const workspace = fs.readFileSync(path.join(packageRoot, "skills", "change", "change-workspace-operator", "SKILL.md"), "utf8");
    const workspaceDetails = fs.readFileSync(
      path.join(packageRoot, "skills", "change", "change-workspace-operator", "references", "workspace-details.md"),
      "utf8"
    );
    const workflowCommand = fs.readFileSync(path.join(packageRoot, "commands", "harness", "workflow.md"), "utf8");
    const planCommand = fs.readFileSync(path.join(packageRoot, "commands", "harness", "plan.md"), "utf8");
    const loopRule = fs.readFileSync(path.join(packageRoot, "rules", "loop-contract.md"), "utf8");

    for (const [name, text] of [
      ["workflow-control", workflowControl],
      ["change-planner", planner],
      ["workflow command", workflowCommand],
      ["plan command", planCommand],
      ["loop contract", loopRule]
    ]) {
      assert.match(text, /\b(?:settled|local)\b/i, `${name} missing settled-local path`);
      assert.match(text, /validation|verify/i, `${name} missing validation expectation`);
    }
    assert.match(workflowControl, /No separate[\s\S]*no-design\/no-pack justification/);
    assert.match(workflowControl, /follow explicit project artifact and approval requirements/);
    assert.match(workflowControl, /Settle\s+upstream decisions before slicing dependent work/);
    for (const text of [planner, planCommand]) {
      assert.match(text, /plan-only[\s\S]*Do not\s+create formal task slices or require a\s+task-set review/i);
      assert.match(text, /plan-only[\s\S]*risk warrants review/i);
    }
    for (const [name, text] of [
      ["loop contract", loopRule],
      ["workflow command", workflowCommand],
      ["workflow-control", workflowControl],
      ["change-planner", planner],
      ["plan command", planCommand]
    ]) {
      assert.match(
        text,
        /return to\s+solution\s+design|return to its owning\s+design artifact/i,
        `${name} does not return changed solutions to solution design`
      );
    }
    assert.match(workspace, /return to solution design when a decision changes/);
    assert.match(workspaceDetails, /return to\s+solution design/i);
    assert.match(workspaceDetails, /solution-design review is ready[\s\S]*implementation-design\s+trigger[\s\S]*task slices/i);

    for (const text of [refiner, refinerContract, technicalDoc]) {
      assert.match(text, /validation intent/i);
      assert.match(text, /change-planner/);
    }
    assert.match(refiner, /Stop at solution design, ambiguities, and validation intent/);
    assert.doesNotMatch(refiner, /concrete implementation statements/);
    assert.doesNotMatch(refiner, /missing implementation contracts/);
    assert.doesNotMatch(refiner, /implementation design readiness/);
    assert.doesNotMatch(refinerContract, /Implementation Task Breakdown/);
    assert.doesNotMatch(refinerContract, /## Implementation Tasks/);

    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    const refinerAsset = manifest.assets.skills.find((skill) => skill.id === "design-doc-refiner");
    const refinerMeta = parseFrontMatter(
      path.join(packageRoot, "skills", "knowledge", "design-doc-refiner", "SKILL.md")
    );
    assert.equal(refinerAsset.description, refinerMeta.description);
    assert(!refinerAsset.triggers.includes("task slices"));
    assert(!refinerAsset.triggers.includes("implementation-ready design"));
    assert(refinerAsset.triggers.includes("solution design refinement"));
  });

  await test("template and user guidance preserve lightweight workflow paths", () => {
    const read = (p) => fs.readFileSync(path.join(packageRoot, p), "utf8").replace(/\s+/g, " ");
    const en = read("README.md"), cn = read("README_CN.md");
    assert.match(en, /no separate no-design\/no-pack justification or task documents/);
    assert.match(en, /ordinary review needs no per-family N\/A/);
    assert.match(cn, /无需另写不需要 design\/pack 的理由或任务文档/);
    assert.match(cn, /普通审阅不要求逐维度 N\/A/);
    const pack = read("templates/changes/implementation-design/README.md");
    assert.match(pack, /Local settled work needs no pack/);
    assert.match(pack, /Review the populated pack before deriving task slices/);
    assert.match(pack, /explicit formal coverage still applies/);
  });

  await test("change evidence skills integrate with the control loop", () => {
    const expectedSkills = [
      "architecture-scout",
      "diagnose",
      "prototype-spike",
      "verification-first"
    ];
    const workflowControl = fs.readFileSync(path.join(packageRoot, "skills", "workflow", "workflow-control", "SKILL.md"), "utf8");
    const manifestJson = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    const byId = Object.fromEntries(manifestJson.assets.skills.map((skill) => [skill.id, skill]));

    for (const skill of expectedSkills) {
      assert.match(workflowControl, new RegExp(skill));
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

    const prototypeSpike = fs.readFileSync(path.join(packageRoot, "skills", "change", "prototype-spike", "SKILL.md"), "utf8");
    assert.match(prototypeSpike, /proposal draft/);
    assert.match(prototypeSpike, /design draft/);
    assert.match(prototypeSpike, /design revision and freeze/);
    assert.match(prototypeSpike, /change-planner task slicing/);

    const verificationFirst = fs.readFileSync(path.join(packageRoot, "skills", "change", "verification-first", "SKILL.md"), "utf8");
    for (const status of ["verified", "not run", "blocked", "partial", "unconfirmed"]) {
      assert.match(verificationFirst, new RegExp(status));
    }
    for (const fidelity of ["exact", "equivalent", "approximate", "remote-only"]) {
      assert.match(verificationFirst, new RegExp(fidelity));
    }
    assert.match(verificationFirst, /Validation Fidelity/);
    assert.match(verificationFirst, /Do not claim an `approximate` check proves the broader gate/);
    assert.match(verificationFirst, /review-packet-gate/);
    // The status vocabulary must name the drift wording it replaces.
    assert.match(verificationFirst, /\| Do not write \|/);
    assert.match(verificationFirst, /should pass/);
    // `unconfirmed` must stay separated from its nearest neighbor.
    assert.match(verificationFirst, /`partial` versus `unconfirmed`/);
    // The evidence template must show where an `unconfirmed` result goes.
    assert.match(verificationFirst, /unconfirmed \(<the confirming method that would settle it>\)/);
    // The pre-finish gate must keep a checklist and an observable stop rule.
    assert.match(verificationFirst, /## Before Reporting/);
    assert.match(verificationFirst, /^\[ \] /m);
    assert.match(verificationFirst, /report the gap instead of the claim/);
  });

  await test("workflow control applies one safe ordered minimal-implementation gate", () => {
    const workflowControl = fs.readFileSync(
      path.join(packageRoot, "skills", "workflow", "workflow-control", "SKILL.md"),
      "utf8"
    );
    const gate = fs.readFileSync(
      path.join(
        packageRoot,
        "skills",
        "workflow",
        "workflow-control",
        "references",
        "minimal-implementation.md"
      ),
      "utf8"
    );
    const behaviorEvaluation = fs.readFileSync(
      path.join(
        packageRoot,
        "skills",
        "workflow",
        "workflow-control",
        "references",
        "minimality-behavior-evaluation.md"
      ),
      "utf8"
    );

    for (const required of [
      "references/minimal-implementation.md",
      "minimal-implementation disposition",
      "Reuse `diagnose`",
      "`verification-first`"
    ]) {
      assert.match(workflowControl, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }
    const loopRule = fs
      .readFileSync(path.join(packageRoot, "rules", "loop-contract.md"), "utf8")
      .replace(/\s+/g, " ");
    assert.match(loopRule, /before choosing the approach/);

    const ladder = [
      "No implementation",
      "Repository capability",
      "Standard library or runtime",
      "Native platform capability",
      "Approved installed dependency",
      "Direct local expression",
      "Minimum custom code"
    ];
    let previous = -1;
    for (const level of ladder) {
      const index = gate.indexOf(level);
      assert(index > previous, `${level} is missing or out of order`);
      previous = index;
    }
    for (const required of [
      "Understand Before Choosing",
      "Root Cause And Shared Ownership",
      "Safety Floor",
      "Runnable check",
      "stop at the first level",
      "A new dependency is a separate architecture choice",
      "Reuse follows semantics",
      "Never rank source lines, file count, or dependency count"
    ]) {
      assert.match(gate, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }
    assert.doesNotMatch(gate, /\b(?:browser|DOM|HTML|CSS|React|frontend|UI component)\b/i);

    const simplify = fs.readFileSync(
      path.join(packageRoot, "skills", "workflow", "simplify", "SKILL.md"),
      "utf8"
    );
    for (const required of [
      "## Pass",
      "workflow-control",
      "references/minimal-implementation.md",
      "custom machinery",
      "validation limits",
      "material keep claim"
    ]) {
      assert.match(simplify, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }

    const designReview = fs.readFileSync(
      path.join(packageRoot, "skills", "review", "multi-lens-design-review", "SKILL.md"),
      "utf8"
    );
    for (const required of [
      "`over_engineering`",
      "independently test",
      "CQ-09/CQ-10",
      "workflow-control/references/minimal-implementation.md",
      "does not prove correctness, safety, completeness, or readiness",
      "second design-quality baseline"
    ]) {
      assert.match(designReview, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }

    for (const required of [
      "references/minimality-behavior-evaluation.md",
      "lightweight consistency evidence",
      "not a measured reduction",
      "Do not create an evaluation framework"
    ]) {
      assert.match(workflowControl, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }
    for (const required of [
      "same agent client",
      "fresh isolated workspace",
      "shared-owner-fix",
      "native-platform-reuse",
      "safety-floor",
      "complete safe reference",
      "plausible short or leaf-only reference",
      "Correctness",
      "Safety and compatibility",
      "Completeness",
      "Minimality signals",
      "LIVE_AB_NOT_RUN",
      "null result"
    ]) {
      assert.match(behaviorEvaluation, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }
    assert.doesNotMatch(
      behaviorEvaluation,
      /\b(?:browser|DOM|HTML|CSS|React|frontend|UI component)\b/i
    );
  });

  await test("core skills include behavior-calibrating examples", () => {
    const expected = [
      ["entry", "ask-harness", "## Example Routes", "SKILL.md"],
      ["workflow", "workflow-control", "## Example Materials", "references/packet-templates.md"],
      ["workflow", "stacked-branch-workflow", "## Output Templates", "SKILL.md"],
      ["workflow", "workflow-packaging-auditor", "## Candidate Qualification Rules", "SKILL.md"],
      ["workflow", "grill-me", "## Example Question", "SKILL.md"],
      ["workflow", "grill-with-docs", "## Decision Record", "SKILL.md"],
      ["workflow", "simplify", "## Example Pass", "SKILL.md"],
      ["change", "change-workspace-operator", "## Example Flows", "references/workspace-details.md"],
      ["change", "change-planner", "## Example Task Slice", "references/slice-template-and-acceptance.md"],
      ["change", "architecture-scout", "## Example Scout", "SKILL.md"],
      ["change", "diagnose", "## Example Diagnosis", "SKILL.md"],
      ["change", "prototype-spike", "## Example Spike Loop", "SKILL.md"],
      ["change", "verification-first", "## Example Validation Record", "SKILL.md"],
      ["knowledge", "memory-context-contract", "## Examples", "SKILL.md"],
      ["knowledge", "design-doc-refiner", "## Mini Example", "SKILL.md"],
      ["knowledge", "design-code-explainer", "## Example Mapping", "SKILL.md"],
      ["knowledge", "technical-doc-refinement", "## Example Edit", "SKILL.md"],
      ["review", "review-packet-gate", "## Minimal Example", "SKILL.md"],
      ["review", "grill-diff", "## Example Chunk", "SKILL.md"],
      ["review", "skill-judge", "## Example Finding", "SKILL.md"],
      ["review", "multi-lens-design-review", "## Example Gate", "SKILL.md"],
      ["review", "multi-lens-review", "## Example Synthesis", "SKILL.md"],
      ["review", "skill-authoring-governance", "## Example Edits", "SKILL.md"],
      ["review", "subagent-projection-review", "## Example Finding", "SKILL.md"],
      ["review", "subagent-judge", "## Anti-Patterns", "SKILL.md"],
      ["operations", "handoff-checkpoint", "## Good vs Bad", "SKILL.md"],
      ["operations", "skill-cleaner", "## Analyzer Notes", "SKILL.md"]
    ];
    for (const [category, skill, heading, relativeFile] of expected) {
      const text = fs.readFileSync(path.join(packageRoot, "skills", category, skill, relativeFile), "utf8");
      assert.match(text, new RegExp(heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `${skill}/${relativeFile} missing ${heading}`);
      if (relativeFile !== "SKILL.md") {
        const entryText = fs.readFileSync(path.join(packageRoot, "skills", category, skill, "SKILL.md"), "utf8");
        assert(entryText.includes(relativeFile), `${skill}/SKILL.md must point at ${relativeFile}`);
      }
    }
  });

  await test("workflow packaging auditor resolves durable knowledge without selecting a provider", () => {
    const text = fs.readFileSync(
      path.join(packageRoot, "skills", "workflow", "workflow-packaging-auditor", "SKILL.md"),
      "utf8"
    );
    assert.match(text, /project-selected durable knowledge provider/);
    assert.match(text, /configured durable knowledge records/);
    assert.doesNotMatch(text, /\.memory\//);
    assert.doesNotMatch(text, /Agent Wiki/);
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

  await test("design doc refiner preserves review-only boundary", () => {
    const text = fs.readFileSync(
      path.join(packageRoot, "skills", "knowledge", "design-doc-refiner", "SKILL.md"),
      "utf8"
    );
    assert.match(text, /review-only/);
    assert.match(text, /do not rewrite the document/i);
    assert.match(text, /multi-lens-design-review/);
    assert.match(text, /## Scope Packet/);
    assert.match(text, /confirmed source facts/);
    assert.match(text, /disputed claims/);
    assert.match(text, /unverifiable claims/);
    assert.match(text, /## Approach Selection/);
    assert.match(text, /status quo and reusable repository patterns/);
    assert.match(text, /1-3 viable alternatives/);
  });

  await test("skill-only distribution docs distinguish full harness install", () => {
    const readme = fs.readFileSync(path.join(packageRoot, "README.md"), "utf8");
    const normalized = readme.replace(/\s+/g, " ");
    assert.match(normalized, /complete harness install/);
    assert.match(normalized, /Skill-only installers/);
    assert.match(normalized, /does not install rules, tools, templates, subagents, hooks, or project memory/);
  });

  await test("newly migrated generic skills avoid project-bound tokens", () => {
    const migrated = [
      ["workflow", "stacked-branch-workflow"],
      ["workflow", "workflow-packaging-auditor"],
      ["workflow", "clarify"],
      ["workflow", "grill-me"],
      ["workflow", "grill-with-docs"],
      ["workflow", "simplify"],
      ["change", "change-planner"],
      ["change", "architecture-scout"],
      ["change", "diagnose"],
      ["change", "prototype-spike"],
      ["change", "verification-first"],
      ["knowledge", "technical-doc-refinement"],
      ["review", "grill-diff"],
      ["review", "skill-judge"],
      ["review", "subagent-judge"],
      ["operations", "skill-cleaner"]
    ];
    const forbidden = [
      "DBackup",
      "dbackup",
      "Redmine",
      "build-dbackup",
      "quick-project",
      "dbackup-change",
      ".skills/skill-cleaner"
    ];
    for (const [category, skill] of migrated) {
      const dir = path.join(packageRoot, "skills", category, skill);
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

  await test("clarify preserves intent and only blocks on material ambiguity", () => {
    const text = fs.readFileSync(
      path.join(packageRoot, "skills", "workflow", "clarify", "SKILL.md"),
      "utf8"
    );
    const examples = fs.readFileSync(
      path.join(packageRoot, "skills", "workflow", "clarify", "references", "examples.md"),
      "utf8"
    );
    assert.match(text, /原意优先/);
    assert.match(text, /关键歧义才提问/);
    assert.match(text, /不制造执行权限/);
    assert.match(text, /双向语义审计/);
    assert.match(examples, /自动调用：清晰指令直接执行/);
    assert.match(text, /references\/examples\.md/);
  });

  await test("second-tier migrations preserve requested boundaries", () => {
    const manifest = fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8");
    assert.doesNotMatch(manifest, /"humanizer"/);

    const grillMe = fs.readFileSync(path.join(packageRoot, "skills", "workflow", "grill-me", "SKILL.md"), "utf8");
    assert.match(grillMe, /ask one question at a time/i);

    const grillWithDocs = fs.readFileSync(path.join(packageRoot, "skills", "workflow", "grill-with-docs", "SKILL.md"), "utf8");
    assert.match(grillWithDocs, /repository-owned artifact/);
    assert.match(grillWithDocs, /Planning Artifact Challenge Pass/);
    assert.match(grillWithDocs, /draft, proposal, plan, design, detailed\s+design/);
    assert.match(grillWithDocs, /multi-lens-design-review/);
    assert.match(grillWithDocs, /architecture-scout/);
    assert.match(grillWithDocs, /design-doc-refiner/);
    assert.match(grillWithDocs, /Extract explicit and implicit assumptions/);
    assert.match(grillWithDocs, /Verify factual claims against artifacts or source/);
    assert.match(grillWithDocs, /Run a pre-mortem/);
    assert.match(grillWithDocs, /Do not create a new task structure, generate a design, or declare a formal\s+freeze\/readiness gate/);
    assert.doesNotMatch(grillWithDocs, /CONTEXT\.md/);
    assert.doesNotMatch(grillWithDocs, /\bADR\b/);

    const simplify = fs.readFileSync(path.join(packageRoot, "skills", "workflow", "simplify", "SKILL.md"), "utf8").replace(/\s+/g, " ");
    assert.match(simplify, /complexity worth revisiting/i);
    assert.match(simplify, /code-simplifier/);
    assert.match(simplify, /review-only/i);
    assert.match(simplify, /externally authored/);

    const codeSimplifier = fs.readFileSync(path.join(packageRoot, ROLE_CONTRACTS_DIR, "code-simplifier.md"), "utf8");
    assert.doesNotMatch(codeSimplifier, /Round 1/);
    assert.match(codeSimplifier, /Unit Inventory/);
    assert.match(codeSimplifier, /behavior-preserving simplification changes/);

    const workflowControl = fs.readFileSync(path.join(packageRoot, "skills", "workflow", "workflow-control", "SKILL.md"), "utf8");
    const loopContract = fs.readFileSync(path.join(packageRoot, "rules", "loop-contract.md"), "utf8");
    assert.match(workflowControl, /simplify pass/);
    assert.match(loopContract, /complexity worth revisiting/);

    const technicalDoc = fs.readFileSync(path.join(packageRoot, "skills", "knowledge", "technical-doc-refinement", "SKILL.md"), "utf8");
    assert.match(technicalDoc, /anti-AI writing pass/);
    assert.match(technicalDoc, /writing-patterns\.md/);
    assert.match(technicalDoc, /PR\/MR descriptions/);
    assert.match(technicalDoc, /release notes/);
    assert.match(technicalDoc, /external `humanizer`/);

    const skillJudge = fs.readFileSync(path.join(packageRoot, "skills", "review", "skill-judge", "SKILL.md"), "utf8");
    assert.match(skillJudge, /90-100/);
    assert.match(skillJudge, /READY_WITH_NOTES/);
    assert.match(skillJudge, /NEEDS_REDESIGN/);

    const manifestJson = JSON.parse(manifest);
    const byId = Object.fromEntries(manifestJson.assets.skills.map((skill) => [skill.id, skill]));
    assert(byId["technical-doc-refinement"].triggers.includes("PR description"));
    assert(byId["technical-doc-refinement"].triggers.includes("release notes"));
    assert(byId["grill-with-docs"].triggers.includes("challenge draft"));
    assert(byId["grill-with-docs"].triggers.includes("challenge proposal"));
    assert(byId["grill-with-docs"].triggers.includes("challenge design"));
    assert(byId["grill-with-docs"].triggers.includes("challenge detailed design"));
    assert(byId["grill-with-docs"].triggers.includes("challenge plan"));
    assert(byId["grill-with-docs"].triggers.includes("poke holes in planning artifact"));
    assert(byId["grill-with-docs"].triggers.includes("devil's advocate planning artifact"));
    assert(byId["grill-with-docs"].triggers.includes("challenge selected approach before implementation"));
    assert(byId.simplify.negativeTriggers.includes("ordinary correctness review without simplification request"));
    assert(byId.simplify.negativeTriggers.includes("routine edit without requested or worthwhile simplification"));
  });

  await test("review duties retain complete semantic coverage across entry points", () => {
    const read = (relative) => fs.readFileSync(path.join(packageRoot, relative), "utf8");
    const workflow = read("skills/workflow/workflow-control/SKILL.md");
    const workflowFormal = read("skills/workflow/workflow-control/references/formal-coverage-acceptance.md");
    const code = read("skills/review/multi-lens-review/SKILL.md");
    const design = read("skills/review/multi-lens-design-review/SKILL.md");
    assert.match(workflow, /dimensions are investigation prompts/);
    assert.match(workflow, /multi-lens-design-review/);
    assert.match(workflow, /references\/formal-coverage-acceptance\.md/);
    assert.match(workflowFormal, /false activation/);
    assert.match(workflow, /runtime verifies declared identities/);
    assert.match(code, /operation-level public capability reuse and block necessity/);
    for (const boundary of ["externally visible state changes", "material failure exits", "owner of cleanup or retry state", "relevant unchanged frameworks"]) {
      assert(code.replace(/\s+/g, " ").includes(boundary), `stateful review execution missing ${boundary}`);
    }
    assert.match(code, /project idioms/);
    assert.doesNotMatch(code, /Use only lenses justified|lenses were skipped|security was skipped/);
    assert.doesNotMatch(design, /Do not run all lenses|Select only lenses|smallest set/);
    for (const family of ["design_quality", "over_engineering", "boundary_contracts", "topology_readiness", "control_lifecycle", "failure_recovery", "verification_observability", "implementation_readiness", "artifact_chain"]) {
      assert.match(design, new RegExp("`" + family + "`"));
    }
    for (const relative of ["commands/harness/review.md", "commands/harness/workflow.md", "rules/loop-contract.md", "skills/workflow/workflow-control/references/role-contracts/reviewer.md", "skills/workflow/workflow-control/references/role-contracts/planning-reviewer.md", "skills/workflow/workflow-control/references/role-contracts/harness-orchestrator.md", "skills/review/review-packet-gate/SKILL.md"]) {
      assert.match(read(relative), /Review Coverage/, relative);
    }
    const minimal = read("skills/workflow/workflow-control/references/minimal-implementation.md");
    for (const marker of ["Operation-Level Discovery", "strongest", "producer -> projection/adaptor -> traversal -> consumer", "final signature", "single-factor ablation", "verification-first"]) {
      assert(minimal.includes(marker), marker);
    }
    const evaluation = read("skills/workflow/workflow-control/references/minimality-behavior-evaluation.md");
    assert.match(evaluation, /Negative control/);
    assert(evaluation.includes("Cross-call failure responsibility"));
    assert(evaluation.includes("The caller already finalizes that failure, or the whole path fails before any externally visible state change"));
    assert(evaluation.includes("Layer-local contract"));
    assert.match(evaluation, /proactive detections separately/);
    assert.match(evaluation, /LIVE_AB_NOT_RUN/);
    for (const text of [minimal, evaluation]) assert.doesNotMatch(text, /string_sprintf|MEMBER_RANGE|OBJECT_OF|DBackup|cnware/);
  });

  await test("capability comparison has one owner and is required across review paths", () => {
    const read = (relative) => fs.readFileSync(path.join(packageRoot, relative), "utf8").replace(/\s+/g, " ");
    const reference = read("skills/workflow/workflow-control/references/minimal-implementation.md");
    for (const fact of ["Block and purpose", "Capability checked", "Alternative and keep reason", "Safety and disposition"]) {
      assert(reference.includes(fact), `comparison owner missing ${fact}`);
    }
    for (const boundary of ["actual interface", "original input and full result combination", "failure propagation", "temporary lifetime", "no per-block record"]) {
      assert(reference.includes(boundary), `comparison owner missing ${boundary}`);
    }
    assert(reference.includes("Explicitly exhaustive or formal coverage assignments"));
    for (const relative of [
      "skills/workflow/simplify/SKILL.md",
      "skills/workflow/workflow-control/SKILL.md",
      "skills/review/review-packet-gate/SKILL.md",
      "skills/workflow/workflow-control/references/role-contracts/reviewer.md",
      "skills/workflow/workflow-control/references/role-contracts/code-simplifier.md",
      "skills/workflow/workflow-control/references/role-contracts/review-verifier.md"
    ]) {
      assert(read(relative).includes("Capability Comparison Evidence"), relative);
      assert(!read(relative).includes("### Capability Comparison Evidence"), relative);
    }
    const workflow = read("skills/workflow/workflow-control/SKILL.md");
    const workflowFormal = read("skills/workflow/workflow-control/references/formal-coverage-acceptance.md");
    assert(workflow.includes("references/formal-coverage-acceptance.md"), "workflow-control must point at formal coverage reference");
    assert(workflowFormal.includes("Do not infer a missed inspection merely from a missing record"));
    assert(workflowFormal.includes("Reject blanket"));
    assert(workflowFormal.includes("source check or bounded follow-up"));
    assert(workflowFormal.includes("comparison targets the retained operations under the same behavior constraints"));
    assert(workflowFormal.includes("mismatched comparisons as unsubstantiated coverage"));
    assert(workflowFormal.includes("The coordinator does not rewrite reviewer-owned outcomes"));
    for (const step of ["explicit unresolved coverage", "no findings does not resolve the named gap", "current source", "actual strongest factual keep premise", "within its declared scope"]) {
      assert(workflowFormal.includes(step), `comparison acceptance execution missing ${step}`);
    }
    const packet = read("skills/review/review-packet-gate/SKILL.md");
    const packetProtocol = read("skills/review/review-packet-gate/references/review-run-protocol.md");
    assert(packet.includes("references/review-run-protocol.md"), "review-packet-gate must point at review-run-protocol.md");
    assert(packetProtocol.includes("it does not read their targets or prove their semantic adequacy"));
    assert(packetProtocol.includes("not a new gate or parallel report"));
    assert(packetProtocol.includes("Do not disclose expected comparisons"));
    assert(packetProtocol.includes("coordinator-rejected comparison against different behavior does not support `covered`"));
    assert(packetProtocol.includes("before `append-attempt` seals the reviewer ledger"));
    assert(packetProtocol.includes("do not edit it or append an overlapping successful retry"));
    const simplifier = read("skills/workflow/workflow-control/references/role-contracts/code-simplifier.md");
    assert(simplifier.includes("explicitly exhaustive assignment"));
    assert(simplifier.includes("Ordinary direct dispatch requires no snapshots or source-read receipts"));
    const reviewer = read("skills/workflow/workflow-control/references/role-contracts/reviewer.md");
    assert(reviewer.includes("Direct role dispatch requires no snapshot"));
    assert(reviewer.includes("Cover all assigned dimensions"));
    const evaluation = read("skills/workflow/workflow-control/references/minimality-behavior-evaluation.md");
    assert(evaluation.includes("coordinator acceptance separately from reviewer discovery"));
    assert(evaluation.includes("an earlier tested fix that the owner later withdrew"));
    assert(evaluation.includes("supplied prior findings in a coordinator packet are not proactive reviewer detections"));
    assert(evaluation.includes("not a text-pattern validator"));
    assert(evaluation.includes("prompted recovery, separately from autonomous discovery"));
    assert(evaluation.includes("no-argument, value-returning member projection"));
    assert(evaluation.includes("explicit unresolved coverage signal"));
    assert(evaluation.includes("exclusions already stated in the report"));
    assert(evaluation.includes("a fresh workspace or fork alone does not prove it"));
    assert(evaluation.includes("invalidate isolation even without a tool read"));
    assert(evaluation.includes("definitions and routing delivered to each arm"));
    assert(evaluation.includes("Delivered context/tools:"));
    assert(evaluation.includes("exclude the arm from the controlled treatment comparison"));
    assert(evaluation.includes("Do not inspect private model reasoning"));
    assert(evaluation.includes("nominal time cap and actual inspection/termination times separately"));
    assert(evaluation.includes("First report and isolation deviations:"));
    assert(evaluation.includes("Fresh rerun:"));
    assert(evaluation.includes("Time: <nominal cap, actual inspection/termination and sealing times>"));
  });

  await test("simplification review resolves task scope before inspecting code", () => {
    const simplify = fs.readFileSync(path.join(packageRoot, "skills", "workflow", "simplify", "SKILL.md"), "utf8").replace(/\s+/g, " ");
    for (const required of ["Scope Packet", "MR target", "candidate bases", "task commits", "edit_authorized", "requested_mode=apply", "requested_mode=opportunities", "behavior_invariants", "validation_target", "an empty current diff"]) {
      assert(simplify.includes(required), required);
    }
    const codeSimplifier = fs.readFileSync(path.join(packageRoot, ROLE_CONTRACTS_DIR, "code-simplifier.md"), "utf8").replace(/\s+/g, " ");
    for (const required of ["edit_authorized=true", "requested_mode=apply", "requested_mode=opportunities", "NEEDS_AUTHORIZATION", "NEEDS_DECISION", "VALIDATION_FAILED", "Do not stage, commit, push, publish", "external systems", "behavior_invariants", "validation_target"]) {
      assert(codeSimplifier.includes(required), required);
    }
    for (const text of [simplify, codeSimplifier]) {
      assert.match(text, /Ordinary.*require.*no complete Unit Inventory/);
      assert.match(text, /explicitly.*(?:exhaustive|unit-by-unit)/);
      assert.match(text, /every class, function, method, and key block/);
      assert.match(text, /NO_SAFE_SIMPLIFICATION/);
    }

    const grillDiff = fs.readFileSync(path.join(packageRoot, "skills", "review", "grill-diff", "SKILL.md"), "utf8");
    for (const required of [
      "Scope Packet",
      "user explicitly asks",
      "review each hunk or change",
      "step through",
      "current uncommitted diff",
      "task commit range",
      "already submitted commits",
      "Read-only by default",
      "Do not edit, stage, commit, push",
      "ordinary PR/MR review",
      "findings-first review",
      "review packet",
      "gate review",
      "broad risk-ordered review",
      "necessity",
      "Do not rely on `git diff` alone"
    ]) {
      assert.match(grillDiff, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }

    const manifestJson = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    const byId = Object.fromEntries(manifestJson.assets.skills.map((skill) => [skill.id, skill]));
    assert(byId.simplify.triggers.includes("user-requested simplification"));
    assert(byId.simplify.requires.includes("resolved scope and edit authority"));
    assert(byId["grill-diff"].requires.includes("task scope packet"));
    assert(byId["grill-diff"].triggers.includes("step through task commit range"));
    assert(!byId["grill-diff"].triggers.includes("review task commit range"));
    assert(byId["grill-diff"].negativeTriggers.includes("ordinary PR/MR review"));
    assert(byId["grill-diff"].negativeTriggers.includes("findings-first review"));
    assert(byId["grill-diff"].negativeTriggers.includes("review packet or gate review"));
    assert(byId["grill-diff"].negativeTriggers.includes("broad risk-ordered review"));
  });

  await test("durable knowledge contract is provider-neutral", () => {
    const skill = fs.readFileSync(
      path.join(packageRoot, "skills", "knowledge", "memory-context-contract", "SKILL.md"),
      "utf8"
    );
    assert.match(skill, /project-selected durable knowledge provider/);
    assert.match(skill, /Core does not select, install, or name a provider/);
    assert.match(skill, /If none is selected, do not guess or initialize one/);

    const manifestJson = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    const memoryAsset = manifestJson.assets.templates.find((asset) => asset.id === "memory-index");
    assert.equal(memoryAsset, undefined);
  });

  await test("loop contract is single-sourced and preserves the reconciled behaviors", () => {
    const loopRule = fs.readFileSync(path.join(packageRoot, "rules", "loop-contract.md"), "utf8");
    const loopRuleText = loopRule.replace(/\s+/g, " ");
    // Preserve behavior rather than a fixed number of workflow steps.
    const expectedLoopSignatures = [
      ["observe and understand", /Observe current state and understand the affected behavior/i],
      ["keep context proportionate", /a short response can suffice for settled local work/i],
      ["understand before implementation selection", /Minimal Implementation Gate[\s\S]*before choosing the approach/i],
      ["respect authorized scope", /Implement only the authorized scope/i],
      ["review scope and formal boundaries", /Ordinary review selects investigation depth by risk/i],
      ["verify and preserve useful state", /smallest credible permitted check/i],
      ["return changed decisions to design", /return to solution design/i],
      ["avoid changing design downstream", /Do not repair a changed design inside a downstream artifact/i]
    ];
    for (const [behavior, pattern] of expectedLoopSignatures) {
      assert.match(loopRuleText, pattern, `loop contract lost the behavior: ${behavior}`);
    }

    const workflow = fs.readFileSync(
      path.join(packageRoot, "skills", "workflow", "workflow-control", "SKILL.md"),
      "utf8"
    );
    assert.match(workflow, /rules\/loop-contract\.md/);

    // Negative duplicate guard. A second document that repeats this many loop
    // signatures is a duplicate contract copy, not a reference. Untracked
    // sources are included so a copy is caught before it is staged; generated
    // projections and regulated change records stay out.
    const excludedPrefixes = [
      ".changes/",
      ".rules/",
      ".agents/",
      ".codex/",
      ".harness/",
      ".claude/",
      ".opencode/",
      ".omp/",
      ".zcode/",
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
      const text = fs.readFileSync(path.join(packageRoot, relative), "utf8").replace(/\s+/g, " ");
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

    // The canonical rule must keep each agreed behavior.
    const signatures = [
      ["one reviewable outcome", /one reviewable outcome/i],
      ["split independent outcomes", /split\s+(independent|unrelated)\s+outcomes?/i],
      ["different risk tiers", /different risk tiers?/i],
      ["hide a second outcome", /hide a second outcome/i],
      ["depends-on delivered as a stack", /depends-on[\s\S]{0,120}?\bas a stack\b/i]
    ];
    for (const [behavior, pattern] of signatures) {
      assert.match(loopRule, pattern, `rules/loop-contract.md lost the one-outcome behavior: ${behavior}`);
    }

    // A restatement copies several signatures at once; a pointer only names the
    // owning rule. Keep this fixture honest so the negative guard below cannot
    // silently degrade into a no-op.
    const restatement = [
      "A change workspace contains one reviewable outcome.",
      "Split independent outcomes, or outcomes with different risk tiers, into separate changes.",
      "Do not hide a second outcome behind a later task slice.",
      "When a change can only land after another change, declare a depends-on relation and deliver the work as a stack."
    ].join(" ");
    const fixtureMatches = signatures.filter(([, pattern]) => pattern.test(restatement));
    assert(
      fixtureMatches.length >= 4,
      `one-outcome restatement fixture matches only ${fixtureMatches.length} signatures`
    );

    // Negative duplicate guard. Untracked sources are included so a copy is
    // caught before staging; generated projections and regulated change
    // records stay out.
    const excludedPrefixes = [
      ".changes/",
      ".rules/",
      ".agents/",
      ".codex/",
      ".harness/",
      ".claude/",
      ".opencode/",
      ".omp/",
      ".zcode/",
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
      const text = fs.readFileSync(path.join(packageRoot, relative), "utf8").replace(/\s+/g, " ");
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

    // The canonical rule must keep each agreed behavior, including the
    // per-rejected-option criterion and reason.
    const signatures = [
      ["open-choice trigger", /meaningful design choice (?:remains?|is left|left) open/i],
      ["proposal-challenged trigger", /after the proposal (?:is|was|has been) challenged/i],
      [
        "two options or written justification",
        /at least two options, or one option with a written justification/i
      ],
      [
        "criteria from accepted requirements",
        /criteria drawn from the accepted requirements or design constraints/i
      ],
      ["per-option evidence", /the evidence for each option/i],
      [
        "rejected criterion and reason",
        /for each rejected option, the criterion and the reason it was rejected/i
      ],
      [
        "assumptions and reopen trigger",
        /the assumptions the choice depends on[\s\S]{0,80}?trigger that reopens the decision/i
      ],
      [
        "low-risk compact exception",
        /low-risk work with a settled direction may record a one-line justification/i
      ],
      ["review judgment", /no validator infers that a choice was meaningful/i]
    ];
    for (const [behavior, pattern] of signatures) {
      assert.match(
        loopRule,
        pattern,
        `rules/loop-contract.md lost the solution decision behavior: ${behavior}`
      );
    }

    // A restatement copies several signatures at once, while a document that
    // points at the rule must not copy any. Keep this fixture honest so the
    // negative guard below cannot silently degrade into a no-op.
    const restatement = [
      "When a meaningful design choice remains open after the proposal is challenged, record the comparison.",
      "At least two options, or one option with a written justification;",
      "Use the criteria drawn from the accepted requirements or design constraints and the evidence for each option.",
      "For each rejected option, record the criterion and the reason it was rejected.",
      "Record the assumptions the choice depends on, and the trigger that reopens the decision.",
      "Low-risk work with a settled direction may record a one-line justification; no validator infers that a choice was meaningful."
    ].join(" ");
    const fixtureMatches = signatures.filter(([, pattern]) => pattern.test(restatement));
    assert(
      fixtureMatches.length >= 6,
      `solution decision restatement fixture matches only ${fixtureMatches.length} signatures`
    );

    // Negative duplicate guard. A document that points at the rule must not
    // repeat any of its behaviors; an unrelated document repeating two or more
    // is copying the contract. Untracked sources are included so a copy is
    // caught before staging; generated projections and regulated change records
    // stay out.
    const pointer = "rules/loop-contract.md:Solution Decision Record";
    const excludedPrefixes = [
      ".changes/",
      ".rules/",
      ".agents/",
      ".codex/",
      ".harness/",
      ".claude/",
      ".opencode/",
      ".omp/",
      ".zcode/",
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
      const text = fs.readFileSync(path.join(packageRoot, relative), "utf8").replace(/\s+/g, " ");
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
    assert.match(
      hook,
      /rules\/worktree-branch-policy\.md/,
      ".githooks/pre-commit must point at rules/worktree-branch-policy.md"
    );
    assert.doesNotMatch(
      hook,
      /\.rules\//,
      ".githooks/pre-commit must point at the source rule, not a projected runtime path"
    );

    // Distinctive policy content: branch-type table, worktree path pattern,
    // integration commands. A README that repeats this content is a second
    // policy copy; it must point at the rule instead.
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
      assert.match(
        readme,
        /rules\/worktree-branch-policy\.md/,
        `${readmeName} must point at rules/worktree-branch-policy.md`
      );
      const development = readme.split(/^## Development$/m)[1]?.split(/^## /m)[0];
      assert(development, `${readmeName} missing the Development section`);
      assert.match(
        development,
        /rules\/worktree-branch-policy\.md/,
        `${readmeName} Development must carry the branch and worktree policy pointer`
      );
      const repeated = restatementSignatures.filter((pattern) => pattern.test(readme)).map(String);
      assert.deepEqual(
        repeated,
        [],
        `${readmeName} restates the branch and worktree policy instead of pointing at rules/worktree-branch-policy.md: ${repeated.join(", ")}`
      );
    }
  });

  await test("multi-lens review and reviewer contract encode proactive cross-surface checks without project leakage", () => {
    const multiLens = fs.readFileSync(
      path.join(packageRoot, "skills/review/multi-lens-review/SKILL.md"),
      "utf8"
    );
    const reviewer = fs.readFileSync(
      path.join(packageRoot, "skills/workflow/workflow-control/references/role-contracts/reviewer.md"),
      "utf8"
    );
    const normMultiLens = multiLens.replace(/\s+/g, " ");
    const normReviewer = reviewer.replace(/\s+/g, " ");

    for (const marker of [
      "### Proactive Cross-Surface Checks",
      "Newly consumed fields (producer lifecycle check)",
      "including unchanged producer lines",
      "Shared invariants (all-writer and double-write sweep)",
      "bypassed sibling paths",
      "stacked double writes",
      "Defensive comments (comment-to-contract check)",
      "Post-fix same-pattern sweep",
      "Triggered check notes",
      "Omit untriggered items instead of adding `N/A` boilerplate",
      "run a proactive same-pattern sweep across the complete task diff",
      "tightens consumer validation on an existing field",
      "### Verifying And Applying External Review Comments",
      "does not silently regress a previously accepted requirement or diagnostic contract",
      "Audit local `suggestion` scope and sibling symmetry",
      "Core-file blast-radius & responsibility creep",
      "~150-200 net lines as a review trigger, not a mechanical split rule",
      "Cross-file structural duplication",
      "Surprise-diff / incidental change audit",
      "covers the mergeability triggers in `Proactive Cross-Surface Checks`"
    ]) {
      assert(normMultiLens.includes(marker), `multi-lens-review missing proactive check marker: ${marker}`);
    }

    for (const marker of [
      "or tightens consumer validation, trace upstream producers across early-failure and skip exits",
      "check all writers in the owning module for bypassed sibling paths and upstream stacked double writes",
      "Question defensive comments that enforce lifetime, concurrency, or immutability by convention",
      "high-fan-in shared core file accumulates a new sub-state-machine or substantial net growth (~150-200 net lines trigger)",
      "evaluate collaborator extraction by responsibility boundary rather than line count alone",
      "Audit non-obvious incidental diffs outside the primary goal",
      "sweep the complete task diff for equivalent occurrences proactively",
      "check sibling-field guard/fallback symmetry and guard against regressing earlier accepted MR requirements",
      "concise triggered check notes"
    ]) {
      assert(normReviewer.includes(marker), `reviewer role contract missing proactive check marker: ${marker}`);
    }

    const designReview = fs.readFileSync(
      path.join(packageRoot, "skills/review/multi-lens-design-review/SKILL.md"),
      "utf8"
    );
    const planningReviewer = fs.readFileSync(
      path.join(packageRoot, "skills/workflow/workflow-control/references/role-contracts/planning-reviewer.md"),
      "utf8"
    );
    const normDesignReview = designReview.replace(/\s+/g, " ");
    const normPlanningReviewer = planningReviewer.replace(/\s+/g, " ");

    for (const marker of [
      "new sub-state-machines or mirrored control flow across sibling components should live in a focused collaborator behind thin hooks instead of bloating a high-fan-in core file",
      "inlines a large sub-state-machine into a high-fan-in core class or duplicates the same control flow across sibling components without evaluating collaborator extraction against CQ-01/CQ-10"
    ]) {
      assert(normDesignReview.includes(marker), `multi-lens-design-review missing mergeability marker: ${marker}`);
    }

    for (const marker of [
      "adds a new sub-state-machine or substantial new responsibility to a high-fan-in core file",
      "collaborator extraction behind thin hooks was explicitly evaluated by responsibility boundary (CQ-01/CQ-10)"
    ]) {
      assert(normPlanningReviewer.includes(marker), `planning-reviewer missing mergeability marker: ${marker}`);
    }

    for (const text of [multiLens, reviewer, designReview, planningReviewer]) {
      assert.doesNotMatch(
        text,
        /DBackup|dbackup2|cnware|Job_Result|Mount_Executor|ACE_ERROR|ACE_INLINE|ACE_SYNCH|json_spirit|merge_vm_entries|cppstyle|cspell|std::unique_ptr/i,
        "core review guidance must stay project-agnostic"
      );
    }
  });
}
