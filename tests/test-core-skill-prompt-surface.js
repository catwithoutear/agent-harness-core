import assert from "node:assert/strict";
import { measureCoreSkillPromptSurface } from "../lib/core-skill-prompt-surface.js";

// Core 4.0.0 skill convergence dual baseline:
// - 16 default core skills total (down from 24 in 2.0.0 and 20 in 3.0.0)
// - 9 model-auto-invocable skills (audience !== "user" and no disable-model-invocation: true)
// - 7 static user-invocable skills (disable-model-invocation: true + agents/openai.yaml)
// Pre-refactor 2.0.0 baseline:
//   coreSkillCount: 24, alwaysOnCoreSkillDescriptionChars: 4054,
//   defaultLoadedCoreSkillChars: 137153, coreSkillPackageChars: 584504,
//   maxSingleCoreSkillChars: 11128 (workflow-control).
// A core skill's prompt surface may grow only when the same change updates the
// matching baseline and records why. Never round a measurement down to fit a
// baseline.
const V2_PACKAGE_BASELINE_CHARS = 584504;

const BASELINES = Object.freeze({
  modelAutoInvocableDescriptionChars: 1496,
  alwaysOnCoreSkillDescriptionChars: 2734,
  defaultLoadedCoreSkillChars: 76480,
  coreSkillPackageChars: 119376,
  maxSingleCoreSkillChars: 8491
});

const LOAD_CLASSES = Object.freeze({
  modelAutoInvocableDescriptionChars: "model-auto-invocable core skill descriptions",
  alwaysOnCoreSkillDescriptionChars: "always-on core skill descriptions",
  defaultLoadedCoreSkillChars: "default-loaded core SKILL.md files",
  coreSkillPackageChars: "core skill packages including references",
  maxSingleCoreSkillChars: "largest single default-loaded core SKILL.md"
});

const BASELINE_HELP =
  "Update BASELINES in tests/test-core-skill-prompt-surface.js in the same change and record why the prompt surface grew.";

export async function run(test) {
  await test("core skill prompt surface stays within the recorded dual baselines", () => {
    const measured = measureCoreSkillPromptSurface();
    assert.equal(measured.coreSkillCount, 16, "unexpected default core skill count");
    assert.equal(measured.modelAutoInvocableCount, 9, "unexpected model-auto-invocable core skill count");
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
      modelAutoInvocableDescriptionChars: BASELINES.modelAutoInvocableDescriptionChars + 1,
      alwaysOnCoreSkillDescriptionChars: BASELINES.alwaysOnCoreSkillDescriptionChars + 1,
      maxSingleCoreSkillChars: BASELINES.maxSingleCoreSkillChars + 1,
      maxSingleCoreSkillId: "verification-first"
    };
    const failures = surfaceFailures(inflated);
    assert.equal(failures.length, 3);
    assert.match(failures[0], /model-auto-invocable core skill descriptions/);
    assert.match(failures[1], /always-on core skill descriptions/);
    assert.match(failures[1], new RegExp(String(inflated.alwaysOnCoreSkillDescriptionChars)));
    assert.match(failures[1], /\+1\)/);
    assert(failures[1].includes("tests/test-core-skill-prompt-surface.js"));
    assert.match(failures[2], /largest single default-loaded core SKILL\.md \(verification-first\)/);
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
