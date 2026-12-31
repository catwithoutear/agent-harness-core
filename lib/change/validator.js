import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hasFlag, parseArgs, printJson } from "../cli/args.js";
import {
  ARTIFACTS,
  DECISION_FILENAME_REGEX,
  DECISION_ID_REGEX,
  REVIEW_FILENAME_REGEX,
  requiredFields
} from "./js-policy.js";
import {
  findDecisionSupersedesCycle,
  parseFrontMatter,
  readText
} from "./markdown.js";
import { resolveChangeContextFromArgs, writeRootContextError } from "./root-resolution.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
let packageSchemaCache = null;

const ALLOWED_FLAG_OPTIONS = new Set(["all-active", "status", "json", "help"]);
const ALLOWED_VALUE_OPTIONS = new Set(["repo-root", "state-root", "code-root", "change", "schema"]);

export function runChangeValidate(argv) {
  const args = parseArgs(argv);
  if (args.positionals.length > 0) {
    process.stderr.write(`ERROR: unexpected argument: ${args.positionals[0]}\n`);
    return 2;
  }
  for (const flag of args.flags) {
    if (!ALLOWED_FLAG_OPTIONS.has(flag)) {
      process.stderr.write(`ERROR: unknown option: --${flag}\n`);
      return 2;
    }
  }
  for (const key of args.values.keys()) {
    if (ALLOWED_FLAG_OPTIONS.has(key)) {
      const val = args.values.get(key);
      if (val !== "true" && val !== "false") {
        process.stderr.write(`ERROR: invalid boolean value for --${key}: ${val}\n`);
        return 2;
      }
      continue;
    }
    if (!ALLOWED_VALUE_OPTIONS.has(key)) {
      process.stderr.write(`ERROR: unknown option: --${key}\n`);
      return 2;
    }
  }
  if (hasFlag(args, "help")) {
    process.stdout.write(
      "harness-change-validate (--change <id> | --all-active) [--state-root <path>] [--code-root <path>] [--repo-root <path>] [--schema <path>] [--status] [--json]\n"
    );
    return 0;
  }

  if (args.values.has("change") && hasFlag(args, "all-active")) {
    process.stderr.write("ERROR: use either --change or --all-active\n");
    return 2;
  }

  const rawChange = args.values.get("change");
  if (
    args.values.has("change") &&
    (!rawChange || rawChange === "." || rawChange === ".." || /[\\/]/.test(rawChange))
  ) {
    process.stderr.write(`ERROR: invalid change id: ${rawChange}\n`);
    return 2;
  }

  const rootContext = resolveChangeContextFromArgs(args, {
    changeId: rawChange,
    cwd: process.cwd(),
    env: process.env
  });
  if (rootContext.unresolved_reason) {
    writeRootContextError(rootContext);
    return 2;
  }
  const stateRoot = rootContext.state_root;
  const repoSchemaPath = path.join(stateRoot, ".rules", "change-doc-schema.json");
  const schemaPath = args.values.get("schema")
    ? path.resolve(process.cwd(), args.values.get("schema"))
    : fs.existsSync(repoSchemaPath)
      ? repoSchemaPath
      : path.join(packageRoot, "schemas", "change-workspace.schema.json");

  if (!fs.existsSync(schemaPath)) {
    process.stderr.write(`ERROR: schema not found: ${schemaPath}\n`);
    return 2;
  }
  let schema;
  try {
    schema = JSON.parse(readText(schemaPath));
  } catch (error) {
    process.stderr.write(`ERROR: cannot parse schema ${schemaPath}: ${error.message}\n`);
    return 2;
  }
  if (!schema || typeof schema !== "object" || schema.version !== 4 || typeof schema.paths?.changes_dir !== "string") {
    process.stderr.write(`ERROR: unsupported or invalid change schema (${schemaPath}): expected version 4\n`);
    return 2;
  }

  const changesDir = path.join(stateRoot, schema.paths.changes_dir);
  const ignoredNames = new Set(schema.paths.ignored_change_dirs ?? [".control", "archive", "templates"]);
  let targets = [];
  if (args.values.has("change")) {
    if (!isValidChangeId(rawChange, schema, ignoredNames)) {
      process.stderr.write(`ERROR: invalid change id: ${rawChange}\n`);
      return 2;
    }
    const target = path.join(changesDir, rawChange);
    if (!fs.existsSync(target)) {
      process.stderr.write(`ERROR: change not found: ${target}\n`);
      return 2;
    }
    targets = [target];
  } else if (hasFlag(args, "all-active")) {
    targets = fs.existsSync(changesDir)
      ? fs
          .readdirSync(changesDir, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && !ignoredNames.has(entry.name))
          .map((entry) => path.join(changesDir, entry.name))
          .sort()
      : [];
  } else {
    process.stderr.write("ERROR: one of --change or --all-active is required\n");
    return 2;
  }

  const report = buildReport(stateRoot, targets, schema, hasFlag(args, "status"));
  if (hasFlag(args, "json")) {
    printJson(report);
    return report.summary.errors > 0 ? 1 : 0;
  }

  if (hasFlag(args, "status")) {
    printStatusText(report);
    return report.summary.errors > 0 ? 1 : 0;
  }

  for (const change of report.changes) {
    process.stdout.write(
      `INFO: ${change.change_id}: schema=v4 errors=${change.errors.length} warnings=${change.warnings.length}\n`
    );
    process.stdout.write(`NEXT_ACTION: ${change.change_id}: ${change.next_action}\n`);
  }
  for (const change of report.changes) {
    for (const error of change.errors) {
      process.stdout.write(`ERROR: ${error}\n`);
    }
    for (const warning of change.warnings) {
      process.stdout.write(`WARN: ${warning}\n`);
    }
  }
  process.stdout.write(
    `INFO: validated_changes=${report.summary.validated_changes} errors=${report.summary.errors} warnings=${report.summary.warnings}\n`
  );
  const summaryAction = nextAction(report.summary.errors, report.summary.warnings);
  process.stdout.write(`NEXT_ACTION: summary: ${summaryAction}\n`);
  return report.summary.errors > 0 ? 1 : 0;
}

function buildReport(stateRoot, targets, schema, includeStatusDetails) {
  const changes = [];
  let totalErrors = 0;
  let totalWarnings = 0;
  for (const target of targets) {
    const result = validateChange(target, schema);
    totalErrors += result.errors.length;
    totalWarnings += result.warnings.length;
    const entry = {
      change_id: path.basename(target),
      path: target,
      plan_status: result.planStatus,
      errors: result.errors,
      warnings: result.warnings,
      next_action: nextAction(result.errors.length, result.warnings.length)
    };
    if (includeStatusDetails) {
      entry.decisions = result.decisionCount;
      entry.reviews = result.reviewCount;
    }
    changes.push(entry);
  }
  return {
    schema_version: 4,
    state_root: stateRoot,
    summary: {
      validated_changes: targets.length,
      errors: totalErrors,
      warnings: totalWarnings
    },
    changes
  };
}

function validateChange(changeDir, schema) {
  const errors = [];
  const warnings = [];
  let planStatus = null;
  let decisionCount = 0;
  let reviewCount = 0;

  validateChangeId(changeDir, schema, errors);

  let changeStat;
  try {
    changeStat = fs.lstatSync(changeDir);
  } catch (error) {
    errors.push(`${changeDir}: cannot stat change workspace (${error.message})`);
    return { planStatus, decisionCount, reviewCount, errors, warnings };
  }
  if (changeStat.isSymbolicLink() || !changeStat.isDirectory()) {
    errors.push(`${changeDir}: change workspace must be a real directory`);
    return { planStatus, decisionCount, reviewCount, errors, warnings };
  }

  validateWorkspaceLayout(changeDir, schema, errors);
  planStatus = validatePlan(changeDir, schema, errors);
  decisionCount = validateDecisionsDir(changeDir, schema, errors);
  reviewCount = validateReviewsDir(changeDir, schema, errors);

  return { planStatus, decisionCount, reviewCount, errors, warnings };
}

function validateWorkspaceLayout(changeDir, schema, errors) {
  const allowedDirs = new Set(schema.allowed_directories ?? ["decisions", "reviews"]);
  const legacyRejected = new Set(schema.legacy_rejected_paths ?? []);

  for (const entry of fs.readdirSync(changeDir, { withFileTypes: true })) {
    const fullPath = path.join(changeDir, entry.name);
    if (entry.isSymbolicLink()) {
      errors.push(`${fullPath}: symlinks are not allowed inside change workspace`);
      continue;
    }
    if (entry.isDirectory()) {
      if (legacyRejected.has(entry.name) || !allowedDirs.has(entry.name)) {
        errors.push(`${fullPath}: unsupported or legacy directory inside v4 change workspace`);
      }
      continue;
    }
    if (entry.isFile()) {
      if (entry.name !== "plan.md") {
        const label = legacyRejected.has(entry.name)
          ? "legacy v1/v2 artifact rejected in v4 change workspace"
          : "unexpected file in v4 change workspace (allowed: plan.md, decisions/DR-*.md, reviews/R*.md)";
        errors.push(`${fullPath}: ${label}`);
      }
      continue;
    }
    errors.push(`${fullPath}: unsupported entry type in change workspace`);
  }
}

function validatePlan(changeDir, schema, errors) {
  const planPath = path.join(changeDir, "plan.md");
  if (!fs.existsSync(planPath)) {
    errors.push(`${planPath}: missing required file`);
    return null;
  }
  const stat = fs.lstatSync(planPath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    errors.push(`${planPath}: must be a regular file`);
    return null;
  }
  const allowedStatuses = schema.plan?.allowed_statuses ?? ARTIFACTS.plan.allowedStatuses;
  const metadata = validateFrontMatter(planPath, "plan", allowedStatuses, errors);
  const text = readText(planPath);
  const lines = text.split(/\r?\n/);

  for (const heading of schema.plan?.required_headings ?? ["## Goal", "## Approach", "## Slices", "## Validation"]) {
    if (!lines.some((line) => line.trim() === heading)) {
      errors.push(`${planPath}: missing required heading ${heading}`);
    }
  }

  if (schema.plan?.require_slice_checkboxes !== false) {
    validateCheckboxesInSection(planPath, lines, "## Slices", true, errors);
  }
  validateCheckboxesInSection(planPath, lines, "## Validation", false, errors);

  return metadata?.status ?? null;
}

function validateCheckboxesInSection(filePath, lines, heading, requireAtLeastOne, errors) {
  const headingIndex = lines.findIndex((line) => line.trim() === heading);
  if (headingIndex === -1) {
    return;
  }
  const sectionLines = [];
  for (let i = headingIndex + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) {
      break;
    }
    sectionLines.push(lines[i]);
  }
  let validCheckboxes = 0;
  for (const line of sectionLines) {
    if (line.startsWith("- [")) {
      if (/^- \[( |x)\](?:\s|$)/.test(line)) {
        validCheckboxes += 1;
      } else {
        errors.push(`${filePath}: invalid checkbox line under ${heading}: ${line}`);
      }
    }
  }
  if (requireAtLeastOne && validCheckboxes === 0) {
    errors.push(`${filePath}: ${heading} requires at least one checkbox item (- [ ] / - [x])`);
  }
}

function validateDecisionsDir(changeDir, schema, errors) {
  const dirPath = path.join(changeDir, "decisions");
  if (!fs.existsSync(dirPath)) {
    return 0;
  }
  const filenameRe = schema.decisions?.pattern
    ? new RegExp(schema.decisions.pattern)
    : DECISION_FILENAME_REGEX;
  const allowedStatuses = schema.decisions?.allowed_statuses ?? ARTIFACTS["decision-record"].allowedStatuses;
  const entries = [];

  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const childPath = path.join(dirPath, entry.name);
    if (entry.isSymbolicLink() || entry.isDirectory() || !entry.isFile()) {
      errors.push(`${childPath}: decisions/ may only contain regular DR-*.md files`);
      continue;
    }
    if (!filenameRe.test(entry.name)) {
      errors.push(`${childPath}: invalid decision filename (expected DR-<nnn>-<kebab-slug>.md; README.md indexes are removed in v4)`);
      continue;
    }
    const metadata = validateFrontMatter(childPath, "decision-record", allowedStatuses, errors);
    const idMatch = entry.name.match(/^DR-(\d{3})-/);
    if (idMatch) {
      entries.push({
        id: `DR-${idMatch[1]}`,
        filename: entry.name,
        filePath: childPath,
        metadata
      });
    }
  }

  validateDecisionRecords(entries, errors);
  return entries.length;
}

function validateReviewsDir(changeDir, schema, errors) {
  const dirPath = path.join(changeDir, "reviews");
  if (!fs.existsSync(dirPath)) {
    return 0;
  }
  const filenameRe = schema.reviews?.pattern
    ? new RegExp(schema.reviews.pattern)
    : REVIEW_FILENAME_REGEX;
  const allowedStatuses = schema.reviews?.allowed_statuses ?? ARTIFACTS["review-round"].allowedStatuses;
  let count = 0;

  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const childPath = path.join(dirPath, entry.name);
    if (entry.isSymbolicLink() || entry.isDirectory() || !entry.isFile()) {
      errors.push(`${childPath}: reviews/ may only contain regular R<nn>-<slug>.md files`);
      continue;
    }
    if (!filenameRe.test(entry.name)) {
      errors.push(`${childPath}: invalid review filename (expected R<nn>-<kebab-slug>.md; README.md indexes are removed in v4)`);
      continue;
    }
    validateFrontMatter(childPath, "review-round", allowedStatuses, errors);
    count += 1;
  }
  return count;
}

function validateDecisionRecords(entries, errors) {
  const drById = new Map();
  const duplicateIds = new Set();
  for (const entry of entries) {
    if (drById.has(entry.id)) {
      duplicateIds.add(entry.id);
      errors.push(`${entry.filePath}: duplicate decision id ${entry.id}; already used by ${drById.get(entry.id).filename}`);
    } else {
      drById.set(entry.id, entry);
    }
  }

  const validEdges = new Map();
  for (const entry of entries) {
    const metadata = entry.metadata ?? {};
    const edges = [];
    if (Object.hasOwn(metadata, "supersedes")) {
      const raw = metadata.supersedes;
      if (!Array.isArray(raw)) {
        errors.push(`${entry.filePath}: front matter supersedes must be a list of DR IDs (e.g. [DR-001])`);
      } else {
        const seen = new Set();
        for (const targetId of raw) {
          if (!DECISION_ID_REGEX.test(targetId)) {
            errors.push(`${entry.filePath}: invalid supersedes id ${targetId}; expected DR-<nnn>`);
            continue;
          }
          if (seen.has(targetId)) {
            errors.push(`${entry.filePath}: duplicate supersedes id ${targetId}`);
            continue;
          }
          seen.add(targetId);
          if (targetId === entry.id) {
            errors.push(`${entry.filePath}: decision record must not supersede itself (${targetId})`);
            continue;
          }
          if (!drById.has(targetId)) {
            errors.push(`${entry.filePath}: supersedes target not found: ${targetId}`);
            continue;
          }
          edges.push(targetId);
        }
      }
    }
    if (!duplicateIds.has(entry.id) && !validEdges.has(entry.id)) {
      validEdges.set(entry.id, edges);
    }
  }

  const reportedCycleKeys = new Set();
  for (const startId of [...validEdges.keys()].sort()) {
    const cycle = findDecisionSupersedesCycle(startId, validEdges);
    if (!cycle) {
      continue;
    }
    const cycleKey = [...new Set(cycle)].sort().join(",");
    if (reportedCycleKeys.has(cycleKey)) {
      continue;
    }
    reportedCycleKeys.add(cycleKey);
    errors.push(`${drById.get(startId).filePath}: decision supersedes cycle: ${cycle.join(" -> ")}`);
  }

  for (const entry of entries) {
    const metadata = entry.metadata ?? {};
    if (metadata.status !== "frozen") {
      continue;
    }
    const edges = validEdges.get(entry.id) ?? [];
    for (const targetId of edges) {
      if (duplicateIds.has(targetId)) {
        continue;
      }
      const target = drById.get(targetId);
      const targetStatus = target?.metadata?.status ?? "";
      if (targetStatus !== "superseded") {
        errors.push(
          `${entry.filePath}: frozen decision ${entry.id} supersedes ${targetId}, but ${targetId} is ${targetStatus || "(missing status)"} (expected superseded)`
        );
      }
    }
  }
}

function validateFrontMatter(filePath, expectedArtifact, allowedStatuses, errors) {
  const metadata = parseFrontMatter(filePath);
  if (!metadata) {
    errors.push(`${filePath}: missing YAML front matter`);
    return {};
  }
  if (metadata.artifact !== expectedArtifact) {
    errors.push(`${filePath}: expected artifact ${expectedArtifact}, got ${metadata.artifact ?? "<missing>"}`);
  }
  for (const field of requiredFields(expectedArtifact)) {
    if (!(field in metadata)) {
      errors.push(`${filePath}: front matter missing required field ${field}`);
    }
  }
  if ("status" in metadata) {
    if (
      typeof metadata.status !== "string" ||
      metadata.status.length === 0 ||
      !allowedStatuses.includes(metadata.status)
    ) {
      errors.push(
        `${filePath}: status ${metadata.status || "<empty>"} is not allowed for artifact ${expectedArtifact}; allowed: ${allowedStatuses.join(", ")}`
      );
    }
  }
  if (!Array.isArray(metadata.tags) || metadata.tags.length === 0 || metadata.tags.some((t) => typeof t !== "string" || !t)) {
    errors.push(`${filePath}: front matter tags must be a non-empty list`);
  }
  return metadata;
}

function isValidChangeId(value, schema, ignoredNames = null) {
  const pattern = schema.change_id?.pattern ?? packageSchema().change_id.pattern;
  const ignored = ignoredNames ?? new Set(schema.paths?.ignored_change_dirs ?? [".control", "archive", "templates"]);
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value !== "." &&
    value !== ".." &&
    !/[\\/]/.test(value) &&
    !ignored.has(value) &&
    new RegExp(`^(?:${pattern})$`).test(value)
  );
}

function validateChangeId(changeDir, schema, errors) {
  const name = path.basename(changeDir);
  if (!isValidChangeId(name, schema)) {
    errors.push(`${changeDir}: invalid change id`);
  }
}

function packageSchema() {
  packageSchemaCache ??= JSON.parse(
    readText(path.join(packageRoot, "schemas", "change-workspace.schema.json"))
  );
  return packageSchemaCache;
}

function printStatusText(report) {
  for (const change of report.changes) {
    process.stdout.write(
      `STATUS: ${change.change_id}: plan_status=${change.plan_status ?? "missing"} next_action=${change.next_action} errors=${change.errors.length} warnings=${change.warnings.length}\n`
    );
  }
  process.stdout.write(
    `STATUS: validated_changes=${report.summary.validated_changes} errors=${report.summary.errors} warnings=${report.summary.warnings}\n`
  );
}

function nextAction(errorCount, warningCount) {
  if (errorCount > 0) {
    return "fix_errors";
  }
  if (warningCount > 0) {
    return "review_warnings";
  }
  return "ready";
}
