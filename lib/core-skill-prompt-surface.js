import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontMatterText } from "./change/markdown.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Measure the core skill prompt surface in characters.
 *
 * Scope: only the default-enabled skills declared in `harness.manifest.json`.
 * Rules, commands, agents, templates, hooks, and opt-in (`meta`) skills are
 * outside this metric.
 *
 * Characters are JavaScript string lengths (UTF-16 code units), the unit used
 * for the prompt-surface baseline.
 *
 * Load classes reported:
 * - `modelAutoInvocableDescriptionChars`: manifest descriptions for default
 *   skills that are model-auto-invocable (`audience !== "user"` and without
 *   `disable-model-invocation: true`);
 * - `alwaysOnCoreSkillDescriptionChars`: manifest descriptions across all
 *   default-enabled core skills (model + static user opt-in);
 * - `defaultLoadedCoreSkillChars`: whole default core `SKILL.md` files;
 * - `coreSkillPackageChars`: every file in the default core skill packages,
 *   references and scripts included;
 * - `maxSingleCoreSkillChars` / `maxSingleCoreSkillId`: largest default core
 *   `SKILL.md` file.
 */
export function measureCoreSkillPromptSurface(root = packageRoot) {
  const manifestPath = path.join(root, "harness.manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const skills = manifest.assets?.skills;
  if (!Array.isArray(skills)) {
    throw new Error(`${manifestPath} has no assets.skills list`);
  }

  const coreSkills = skills.filter((skill) => skill.enabledByDefault !== false);

  let modelAutoInvocableCount = 0;
  let modelAutoInvocableDescriptionChars = 0;
  let alwaysOnCoreSkillDescriptionChars = 0;
  let defaultLoadedCoreSkillChars = 0;
  let coreSkillPackageChars = 0;
  let maxSingleCoreSkillChars = 0;
  let maxSingleCoreSkillId = null;

  for (const skill of coreSkills) {
    const skillRoot = path.join(root, normalizeSource(skill.source));
    const skillText = fs.readFileSync(path.join(skillRoot, "SKILL.md"), "utf8");
    const skillChars = skillText.length;
    const frontMatter = parseFrontMatterText(skillText) ?? {};
    const disableModelInvocation =
      String(frontMatter["disable-model-invocation"] ?? "").toLowerCase() === "true";

    if (skill.audience !== "user" && !disableModelInvocation) {
      modelAutoInvocableCount += 1;
      modelAutoInvocableDescriptionChars += skill.description.length;
    }

    alwaysOnCoreSkillDescriptionChars += skill.description.length;
    defaultLoadedCoreSkillChars += skillChars;
    coreSkillPackageChars += directoryCharacters(skillRoot);
    if (skillChars > maxSingleCoreSkillChars) {
      maxSingleCoreSkillChars = skillChars;
      maxSingleCoreSkillId = skill.id;
    }
  }

  return {
    coreSkillCount: coreSkills.length,
    modelAutoInvocableCount,
    modelAutoInvocableDescriptionChars,
    alwaysOnCoreSkillDescriptionChars,
    defaultLoadedCoreSkillChars,
    coreSkillPackageChars,
    maxSingleCoreSkillChars,
    maxSingleCoreSkillId
  };
}

function normalizeSource(value) {
  return value.split(path.sep).join("/");
}

function directoryCharacters(root) {
  let total = 0;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      total += directoryCharacters(fullPath);
    } else if (entry.isFile()) {
      total += fs.readFileSync(fullPath, "utf8").length;
    }
  }
  return total;
}
