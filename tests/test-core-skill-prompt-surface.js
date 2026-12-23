import assert from "node:assert/strict";
import { measureCoreSkillPromptSurface } from "../lib/core-skill-prompt-surface.js";

// Core 3.0.0 workflow & review subsystem refactor baseline:
// Retires workflow-control, review-packet-gate, multi-lens-review,
// multi-lens-design-review, and simplify; renames grill-me/grill-diff to
// grill-with-human/grill-with-diff; introduces compact harness-review and
// elevates agents/{reviewer,code-worker}.md out of skills/.
// Pre-refactor 2.0.0 baseline:
//   coreSkillCount: 24, alwaysOnCoreSkillDescriptionChars: 4054,
//   defaultLoadedCoreSkillChars: 137153, coreSkillPackageChars: 584504,
//   maxSingleCoreSkillChars: 11128 (workflow-control).
// A core skill's prompt surface may grow only when the same change updates the
// matching baseline and records why. Never round a measurement down to fit a
// baseline.
// Post-3.0.0 baseline update (+536 chars on defaultLoadedCoreSkillChars and
// coreSkillPackageChars): adds second-order/disconfirmation checks in
// grill-with-docs (+231) and delayed-feedback settling, confirming/disconfirming
// hypothesis signals/table header, and invariant-vs-symptom escalation in
// diagnose (+305).
const V2_PACKAGE_BASELINE_CHARS = 584504;

const BASELINES = Object.freeze({
  alwaysOnCoreSkillDescriptionChars: 3470,
  defaultLoadedCoreSkillChars: 97707,
  coreSkillPackageChars: 154558,
  maxSingleCoreSkillChars: 8619
});

const LOAD_CLASSES = Object.freeze({
  alwaysOnCoreSkillDescriptionChars: "always-on core skill descriptions",
  defaultLoadedCoreSkillChars: "default-loaded core SKILL.md files",
  coreSkillPackageChars: "core skill packages including references",
  maxSingleCoreSkillChars: "largest single default-loaded core SKILL.md"
});

const BASELINE_HELP =
  "Update BASELINES in tests/test-core-skill-prompt-surface.js in the same change and record why the prompt surface grew.";

export async function run(test) {
  await test("core skill prompt surface stays within the recorded baselines", () => {
    const measured = measureCoreSkillPromptSurface();
    assert.equal(measured.coreSkillCount, 20, "unexpected default core skill count");
    assert(
      measured.coreSkillPackageChars <= Math.floor(V2_PACKAGE_BASELINE_CHARS * 0.4),
      `expected >=60% reduction from 2.0.0 baseline ${V2_PACKAGE_BASELINE_CHARS}, got ${measured.coreSkillPackageChars}`
    );
    const failures = surfaceFailures(measured);
    assert.deepEqual(failures, [], failures.join("\n"));
  });

  await test("core skill prompt surface check reports growth beyond a baseline", () => {
    const inflated = {
      ...BASELINES,
      alwaysOnCoreSkillDescriptionChars: BASELINES.alwaysOnCoreSkillDescriptionChars + 1,
      maxSingleCoreSkillChars: BASELINES.maxSingleCoreSkillChars + 1,
      maxSingleCoreSkillId: "verification-first"
    };
    const failures = surfaceFailures(inflated);
    assert.equal(failures.length, 2);
    assert.match(failures[0], /always-on core skill descriptions/);
    assert.match(failures[0], new RegExp(String(inflated.alwaysOnCoreSkillDescriptionChars)));
    assert.match(failures[0], /\+1\)/);
    assert(failures[0].includes("tests/test-core-skill-prompt-surface.js"));
    assert.match(failures[1], /largest single default-loaded core SKILL\.md \(verification-first\)/);
  });
}

function surfaceFailures(measured, baselines = BASELINES) {
  const failures = [];
  for (const [loadClass, baseline] of Object.entries(baselines)) {
    const value = measured[loadClass];
    if (value > baseline) {
      const subject =
        loadClass === "maxSingleCoreSkillChars" && measured.maxSingleCoreSkillId
          ? `${LOAD_CLASSES[loadClass]} (${measured.maxSingleCoreSkillId})`
          : LOAD_CLASSES[loadClass];
      failures.push(
        `${subject}: measured ${value} > baseline ${baseline} (+${value - baseline}). ${BASELINE_HELP}`
      );
    }
  }
  return failures;
}
