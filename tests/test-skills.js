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

  await test("solution decisions record a comparison before design review", () => {
    const rule = fs
      .readFileSync(path.join(packageRoot, "rules", "loop-contract.md"), "utf8")
      .replace(/\s+/g, " ");
    const planner = fs
      .readFileSync(path.join(packageRoot, "skills", "change", "change-planner", "SKILL.md"), "utf8")
      .replace(/\s+/g, " ");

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

    const pointer = "rules/loop-contract.md:Solution Decision Record";
    assert(planner.includes(pointer), "change-planner must point at the solution decision rule");
    assert.doesNotMatch(planner, /at least two options/i, "change-planner restates the comparison rule");
    assert.doesNotMatch(planner, /one-line justification/i, "change-planner restates the compact exception");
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

  await test("harness-review owns pull-dispatch, inline fallback, and 4-state finding lifecycle", () => {
    const skill = fs.readFileSync(path.join(packageRoot, "skills", "review", "harness-review", "SKILL.md"), "utf8");
    for (const required of [
      "## Pull-Dispatch & Input Stripping",
      "USER_ADJUDICATED",
      "Strip parent-agent reasoning",
      "## Inline Execution (No Subagent)",
      ".agents/roles/reviewer.md",
      "~/.agents/roles/reviewer.md",
      "## Finding Lifecycle",
      "defect",
      "project-style",
      "false",
      "replied",
      "modified",
      "verified",
      "reviewer_resolved",
      "READY",
      "READY_WITH_NOTES",
      "NOT_READY",
      "NEEDS_USER_DECISION",
      "[PREMISE_BROKEN]"
    ]) {
      assert(skill.includes(required), `harness-review missing ${required}`);
    }
    assert.doesNotMatch(skill, /\b(?:NEEDS_COUNCIL|BLOCK|APPROVE)\b/);

    const normalize = (text) => text.replace(/\s+/g, " ");
    const discuss = fs.readFileSync(path.join(packageRoot, "skills", "third-party", "glab-mr-discuss", "SKILL.md"), "utf8");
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

  await test("execution completion is consistent in rules/loop-contract.md without magic words", () => {
    const text = fs.readFileSync(path.join(packageRoot, "rules/loop-contract.md"), "utf8").replace(/\s+/g, " ");
    assert.match(text, /no workflow keyword or fixed phrase is required/i);
    for (const boundary of ["plan-only", "review-only", "budget", "staged-stop", "acceptance criteria", "external blocker"]) {
      assert(text.includes(boundary), `rules/loop-contract.md missing ${boundary}`);
    }
    assert.doesNotMatch(text, /both signals|combines both|no workflow-use signal/i);
    assert.match(text, /NEEDS_USER_DECISION/);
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
    assert.match(clarify, /少量彼此独立且必要的问题可以一次提出/);
    assert.match(clarify, /未收到回答、超时或预选项均不构成答案或审批/);
    const archify = read("skills/third-party/archify/SKILL.md");
    assert.match(archify, /never reuse the old receipt for changed bytes/);
    assert.match(archify, /stop repeating the same repair strategy/);
    const pve = read("skills/third-party/pve-vm-operations/SKILL.md");
    assert.match(pve, /Ask for explicit user confirmation immediately before execution/);
  });

  await test("change workspace skill documents tool entrypoints and folded ledger rules", () => {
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
      "scoping confidence",
      "Objective Work Ledger"
    ]) {
      assert.match(text, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `change-workspace-operator missing ${required}`);
    }
    assert.doesNotMatch(text, /--memory/);
  });

  await test("worktree workflow assets document shared-state execution map contract", () => {
    const workspace = fs.readFileSync(path.join(packageRoot, "skills", "change", "change-workspace-operator", "SKILL.md"), "utf8");
    const planner = fs.readFileSync(path.join(packageRoot, "skills", "change", "change-planner", "SKILL.md"), "utf8");
    const checkpoint = fs.readFileSync(path.join(packageRoot, "skills", "operations", "handoff-checkpoint", "SKILL.md"), "utf8");

    for (const [name, text] of [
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

    assert.match(planner, /dependency-ordered/);
    assert.match(checkpoint, /stale Worktree path/);
  });

  await test("change planner turns design artifacts into regulated task slices and owns folded planning gates", () => {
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
      "Implementation-Design Trigger Rule",
      "Required Materials",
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
      assert.match(text, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `change-planner missing ${required}`);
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

    assert.doesNotMatch(
      `${planner}\n${plannerRef}`,
      /and one `#### Scenario/,
      "planner must not imply exactly one acceptance scenario per requirement"
    );
  });

  await test("workflow guidance preserves canonical design stage order", () => {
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
    const loopRule = fs.readFileSync(path.join(packageRoot, "rules", "loop-contract.md"), "utf8");

    for (const [name, text] of [
      ["change-planner", planner],
      ["loop contract", loopRule]
    ]) {
      assert.match(text, /\b(?:settled|local)\b/i, `${name} missing settled-local path`);
      assert.match(text, /validation|verify/i, `${name} missing validation expectation`);
    }
    assert.match(planner, /plan-only[\s\S]*Do not\s+create formal task slices or require a\s+task-set review/i);
    assert.match(planner, /plan-only[\s\S]*risk warrants review/i);

    for (const [name, text] of [
      ["loop contract", loopRule],
      ["change-planner", planner]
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
    assert.match(en, /harness-review/);
    assert.match(cn, /无需另写不需要 design\/pack 的理由或任务文档/);
    assert.match(cn, /harness-review/);
    const pack = read("templates/changes/implementation-design/README.md");
    assert.match(pack, /Local settled work needs no pack/);
    assert.match(pack, /Review the populated pack before deriving task slices/);
  });

  await test("change evidence skills retain core contract sections", () => {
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
    assert.match(verificationFirst, /harness-review/);
    assert.match(verificationFirst, /\| Do not write \|/);
    assert.match(verificationFirst, /should pass/);
    assert.match(verificationFirst, /`partial` versus `unconfirmed`/);
    assert.match(verificationFirst, /unconfirmed \(<the confirming method that would settle it>\)/);
    assert.match(verificationFirst, /## Before Reporting/);
    assert.match(verificationFirst, /^\[ \] /m);
    assert.match(verificationFirst, /report the gap instead of the claim/);
  });

  await test("core skills include behavior-calibrating examples", () => {
    const expected = [
      ["entry", "ask-harness", "## Example Routes", "SKILL.md"],
      ["workflow", "stacked-branch-workflow", "## Output Templates", "SKILL.md"],
      ["workflow", "workflow-packaging-auditor", "## Candidate Qualification Rules", "SKILL.md"],
      ["workflow", "grill-with-human", "## Example Question", "SKILL.md"],
      ["workflow", "grill-with-docs", "## Decision Record", "SKILL.md"],
      ["workflow", "grill-with-diff", "## Example Chunk", "SKILL.md"],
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
    assert.match(text, /harness-review/);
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
    assert.match(normalized, /does not install rules, templates, or subagents/);
  });

  await test("core skills avoid project-bound tokens", () => {
    const checked = [
      ["workflow", "stacked-branch-workflow"],
      ["workflow", "workflow-packaging-auditor"],
      ["workflow", "clarify"],
      ["workflow", "grill-with-human"],
      ["workflow", "grill-with-docs"],
      ["workflow", "grill-with-diff"],
      ["change", "change-planner"],
      ["change", "architecture-scout"],
      ["change", "diagnose"],
      ["change", "prototype-spike"],
      ["change", "verification-first"],
      ["knowledge", "technical-doc-refinement"],
      ["review", "harness-review"],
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
    for (const [category, skill] of checked) {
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

  await test("grill family and second-tier skills preserve requested boundaries", () => {
    const manifest = fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8");
    assert.doesNotMatch(manifest, /"humanizer"/);

    const grillHuman = fs.readFileSync(path.join(packageRoot, "skills", "workflow", "grill-with-human", "SKILL.md"), "utf8");
    assert.match(grillHuman, /ask one question at a time/i);

    const grillWithDocs = fs.readFileSync(path.join(packageRoot, "skills", "workflow", "grill-with-docs", "SKILL.md"), "utf8");
    assert.match(grillWithDocs, /repository-owned artifact/);
    assert.match(grillWithDocs, /Planning Artifact Challenge Pass/);
    assert.match(grillWithDocs, /draft, proposal, plan, design, detailed\s+design/);
    assert.match(grillWithDocs, /harness-review/);
    assert.match(grillWithDocs, /architecture-scout/);
    assert.match(grillWithDocs, /design-doc-refiner/);
    assert.match(grillWithDocs, /Extract explicit and implicit assumptions/);
    assert.match(grillWithDocs, /Verify factual claims against artifacts or source/);
    assert.match(grillWithDocs, /Run a pre-mortem/);
    assert.match(grillWithDocs, /Do not create a new task structure, generate a design, or declare a formal\s+freeze\/readiness gate/);
    assert.doesNotMatch(grillWithDocs, /CONTEXT\.md/);
    assert.doesNotMatch(grillWithDocs, /\bADR\b/);

    const grillDiff = fs.readFileSync(path.join(packageRoot, "skills", "workflow", "grill-with-diff", "SKILL.md"), "utf8");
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
      "Ordinary PR/MR review",
      "findings-first review",
      "harness-review",
      "broad risk-ordered review",
      "necessity",
      "Do not rely on `git diff` alone"
    ]) {
      assert.match(grillDiff, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `grill-with-diff missing ${required}`);
    }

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
    assert(byId["grill-with-human"].triggers.includes("grill me"));
    assert(byId["grill-with-diff"].triggers.includes("grill diff"));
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
      ["observe and understand", /Observe current state and understand the affected behavior/i],
      ["keep context proportionate", /a short response can suffice for settled local work/i],
      ["understand before implementation selection", /Before choosing the approach[\s\S]*minimal-implementation/i],
      ["respect authorized scope", /Implement only the authorized scope/i],
      ["review scope and formal boundaries", /Ordinary review selects investigation depth by risk/i],
      ["verify and preserve useful state", /smallest credible permitted check/i],
      ["return changed decisions to design", /return to solution design/i],
      ["avoid changing design downstream", /Do not repair a changed design inside a downstream artifact/i]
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
      ["split independent outcomes", /split\s+(independent|unrelated)\s+outcomes?/i],
      ["different risk tiers", /different risk tiers?/i],
      ["hide a second outcome", /hide a second outcome/i],
      ["depends-on delivered as a stack", /depends-on[\s\S]{0,120}?\bas a stack\b/i]
    ];
    for (const [behavior, pattern] of signatures) {
      assert.match(loopRule, pattern, `rules/loop-contract.md lost the one-outcome behavior: ${behavior}`);
    }

    const restatement = [
      "A change workspace contains one reviewable outcome.",
      "Split independent outcomes, or outcomes with different risk tiers, into separate changes.",
      "Do not hide a second outcome behind a later task slice.",
      "When a change can only land after another change, declare a depends-on relation and deliver the work as a stack."
    ].join(" ");
    const fixtureMatches = signatures.filter(([, pattern]) => pattern.test(restatement));
    assert(fixtureMatches.length >= 4, `one-outcome restatement fixture matches only ${fixtureMatches.length} signatures`);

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

    const restatement = [
      "When a meaningful design choice remains open after the proposal is challenged, record the comparison.",
      "At least two options, or one option with a written justification;",
      "Use the criteria drawn from the accepted requirements or design constraints and the evidence for each option.",
      "For each rejected option, record the criterion and the reason it was rejected.",
      "Record the assumptions the choice depends on, and the trigger that reopens the decision.",
      "Low-risk work with a settled direction may record a one-line justification; no validator infers that a choice was meaningful."
    ].join(" ");
    const fixtureMatches = signatures.filter(([, pattern]) => pattern.test(restatement));
    assert(fixtureMatches.length >= 6, `solution decision restatement fixture matches only ${fixtureMatches.length} signatures`);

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
      "agents/reviewer.md",
      "agents/code-worker.md",
      "skills/review/harness-review/SKILL.md",
      "rules/loop-contract.md",
      "templates/user-global/AGENTS.md",
      "templates/changes/implementation-design/07-constraints.md"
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
    assert.match(loop, /cap consecutive document-only design revision or review rounds at 2/i);
    assert.match(loop, /`reviewer` \(`Mode: design`\) deletion audit/);
    assert.match(loop, /re-evaluate the whole indirection chain from the goal/i);

    const reviewer = read("agents/reviewer.md");
    assert.match(reviewer, /speculative defenses\/quotas\/NFRs added in earlier review rounds/i);
    assert.match(reviewer, /In `Mode: design`, test every new class, virtual hook, registry/i);
    assert.match(reviewer, /separating deletable bloat from load-bearing invariants/i);
    assert.match(reviewer, /never to `Mode: design` docs proposing code, interface, concurrency, or build changes/i);

    const reviewSkill = read("skills/review/harness-review/SKILL.md");
    assert.match(reviewSkill, /already simplified \/ fixed \/ do not overturn/i);

    const constraints = read("templates/changes/implementation-design/07-constraints.md");
    assert.match(constraints, /deletion\/existing-seam check/i);
    assert.match(constraints, /comply with repo rules and target toolchains/i);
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
      "resolved `state_root`",
      "never `review-only`/`plan-only` or new workspaces",
      "record user-confirmed pivots, rejections, or rollbacks as `frozen` `DR-*`",
      "mark replaced `DR-*` `superseded`",
      "no parallel guardrail section",
      "Re-read active `frozen` `DR-*` after compaction",
      "pause with `NEEDS_USER_DECISION` on conflict"
    ]) {
      assert(loop.includes(required), `rules/loop-contract.md missing active guardrail clause: ${required}`);
    }
    assert.doesNotMatch(loop, /Confirmed Guardrails|guarded_paths|supersede-decision/i);

    const operator = read("skills/change/change-workspace-operator/SKILL.md");
    for (const required of [
      "rules/loop-contract.md:Active Decision Guardrails",
      "`review-only`, `plan-only`, or read-only tasks",
      "locate\\|read <change-id> --artifact decision-record --status frozen",
      "add-decision <change-id> --slug <slug> --status frozen [--supersedes DR-nnn]",
      "set-status <change-id> --path <path> --status <draft\\|reviewed\\|frozen\\|superseded>",
      "optional summary text, not tool-managed state"
    ]) {
      assert(operator.includes(required), `change-workspace-operator missing ${required}`);
    }
    assert.doesNotMatch(operator, /Confirmed Guardrails|guarded_paths|supersede-decision/i);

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
      ["non-readonly-workspace guard", /never `review-only`\/`plan-only` or new workspaces/i],
      ["record pivots as frozen DR", /record user-confirmed pivots, rejections, or rollbacks as `frozen` `DR-\*`/i],
      ["no parallel guardrail section", /no parallel guardrail section/i],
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
