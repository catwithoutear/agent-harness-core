import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hasFlag, parseArgs, printJson } from "../cli/args.js";
import {
  ARTIFACTS,
  DECISION_ID_REGEX,
  projectionPolicy,
  statusAllowed
} from "./js-policy.js";
import {
  findDecisionSupersedesCycle,
  frontMatter,
  kebabSlug,
  parseFrontMatter,
  parseFrontMatterText,
  readText,
  splitCsv,
  updateFrontMatter,
  walkFiles
} from "./markdown.js";
import { resolveChangeContextFromArgs, writeRootContextError } from "./root-resolution.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
let packageSchemaCache = null;

const DOC_TOOL_BOOLEAN_FLAGS = new Set(["json", "help", "force", "paths-only"]);
const ROOT_VALUE_OPTIONS = ["state-root", "repo-root", "code-root"];
const COMMAND_OPTION_SPECS = {
  policy: {
    maxPositionals: 1,
    flags: new Set(["json", "help"]),
    values: new Set(ROOT_VALUE_OPTIONS),
    bareValueErrors: new Set(ROOT_VALUE_OPTIONS)
  },
  resolve: {
    maxPositionals: 2,
    flags: new Set(["json", "help"]),
    values: new Set([...ROOT_VALUE_OPTIONS, "change"]),
    bareValueErrors: new Set([...ROOT_VALUE_OPTIONS, "change"])
  },
  status: {
    maxPositionals: 2,
    flags: new Set(["json", "help"]),
    values: new Set([...ROOT_VALUE_OPTIONS, "change"]),
    bareValueErrors: new Set([...ROOT_VALUE_OPTIONS, "change"])
  },
  init: {
    maxPositionals: 2,
    flags: new Set(["json", "help"]),
    values: new Set([...ROOT_VALUE_OPTIONS, "description"]),
    bareValueErrors: new Set(ROOT_VALUE_OPTIONS)
  },
  read: {
    maxPositionals: 2,
    flags: new Set(["json", "help", "paths-only"]),
    values: new Set([...ROOT_VALUE_OPTIONS, "artifact", "status", "tag"]),
    bareValueErrors: new Set([...ROOT_VALUE_OPTIONS, "artifact", "status", "tag"])
  },
  "add-decision": {
    maxPositionals: 2,
    flags: new Set(["json", "help", "force"]),
    values: new Set([...ROOT_VALUE_OPTIONS, "slug", "status", "tags", "description", "supersedes"]),
    bareValueErrors: new Set(ROOT_VALUE_OPTIONS)
  },
  "add-review": {
    maxPositionals: 2,
    flags: new Set(["json", "help", "force"]),
    values: new Set([...ROOT_VALUE_OPTIONS, "slug", "status", "round", "tags", "description", "target"]),
    bareValueErrors: new Set(ROOT_VALUE_OPTIONS)
  },
  "set-status": {
    maxPositionals: 2,
    flags: new Set(["json", "help"]),
    values: new Set([...ROOT_VALUE_OPTIONS, "path", "status", "description", "supersedes"]),
    bareValueErrors: new Set(ROOT_VALUE_OPTIONS)
  }
};

function validateDocCommandOptions(command, args) {
  const spec = COMMAND_OPTION_SPECS[command];
  if (!spec) {
    return 0;
  }
  if (args.positionals.length > spec.maxPositionals) {
    process.stderr.write(`ERROR: unexpected argument: ${args.positionals[spec.maxPositionals]}\n`);
    return 2;
  }
  for (const flag of args.flags) {
    if (spec.bareValueErrors?.has(flag)) {
      process.stderr.write(`ERROR: --${flag} requires a value\n`);
      return 2;
    }
    if (!spec.flags.has(flag) && !spec.values.has(flag)) {
      process.stderr.write(`ERROR: unknown option: --${flag}\n`);
      return 2;
    }
  }
  for (const key of args.values.keys()) {
    if (spec.flags.has(key)) {
      const val = args.values.get(key);
      if (val !== "true" && val !== "false") {
        process.stderr.write(`ERROR: invalid boolean value for --${key}: ${val}\n`);
        return 2;
      }
      continue;
    }
    if (!spec.values.has(key)) {
      process.stderr.write(`ERROR: unknown option: --${key}\n`);
      return 2;
    }
  }
  return 0;
}

export function runChangeDoc(argv) {
  const args = parseArgs(argv, { booleanFlags: DOC_TOOL_BOOLEAN_FLAGS });
  const command = args.positionals[0];

  if (hasFlag(args, "help") || (!command && args.flags.size === 0 && args.values.size === 0)) {
    process.stdout.write(
      "harness-change-doc <policy|resolve|init|status|read|add-decision|set-status|add-review> [options]\n"
    );
    return 0;
  }
  if (!command) {
    const unknown = [...args.flags, ...args.values.keys()][0];
    process.stderr.write(`ERROR: unknown option: --${unknown}\n`);
    return 2;
  }

  if (command === "policy") {
    const optError = validateDocCommandOptions(command, args);
    if (optError !== 0) return optError;
    printJson(projectionPolicy());
    return 0;
  }

  if (command === "resolve") {
    const optError = validateDocCommandOptions(command, args);
    if (optError !== 0) return optError;
    return commandResolve(args);
  }

  if (command === "status") {
    const optError = validateDocCommandOptions(command, args);
    if (optError !== 0) return optError;
    return commandStatus(args);
  }

  const TASK_COMMANDS = new Set(["init", "read", "add-decision", "set-status", "add-review"]);
  if (!TASK_COMMANDS.has(command)) {
    process.stderr.write(`ERROR: unknown command: ${command}\n`);
    return 2;
  }

  const optError = validateDocCommandOptions(command, args);
  if (optError !== 0) {
    return optError;
  }

  const task = args.positionals[1];
  if (!task) {
    process.stderr.write(`ERROR: ${command} requires a change id\n`);
    return 2;
  }
  if (task === "." || task === ".." || /[\\/]/.test(task)) {
    process.stderr.write(`ERROR: invalid change id: ${task}\n`);
    return 2;
  }

  const rootContext = resolveChangeContextFromArgs(args, {
    changeId: task,
    mode: command === "init" ? "init" : null,
    cwd: process.cwd(),
    env: process.env
  });
  if (rootContext.unresolved_reason) {
    writeRootContextError(rootContext);
    return 2;
  }

  const stateRoot = rootContext.state_root;
  const schemaResult = changeSchema(stateRoot);
  if (schemaResult.error) {
    process.stderr.write(`ERROR: ${schemaResult.error}\n`);
    return 2;
  }
  const { schema } = schemaResult;
  if (!validChangeId(schema, task)) {
    process.stderr.write(`ERROR: invalid change id: ${task}\n`);
    return 2;
  }

  const target = changeDir(stateRoot, task, schema.paths.changes_dir);
  if (command === "init") {
    return commandInit(target, stateRoot, task, args, schema.paths.changes_dir);
  }
  if (!fs.existsSync(target)) {
    process.stderr.write(`ERROR: change not found: ${target}\n`);
    return 2;
  }

  if (command === "read") {
    return commandRead(target, stateRoot, task, args);
  }
  if (command === "add-decision") {
    return commandAddDecision(target, task, args);
  }
  if (command === "set-status") {
    return commandSetStatus(target, task, args);
  }
  if (command === "add-review") {
    return commandAddReview(target, task, args);
  }

  process.stderr.write(`ERROR: unknown command: ${command}\n`);
  return 2;
}

function commandResolve(args) {
  const hasExplicitChange = args.values.has("change") || args.positionals.length >= 2;
  const requestedChange = args.values.get("change") ?? args.positionals[1];
  if (
    hasExplicitChange &&
    (!requestedChange || requestedChange === "." || requestedChange === ".." || /[\\/]/.test(requestedChange))
  ) {
    process.stderr.write(`ERROR: invalid change id: ${requestedChange}\n`);
    return 2;
  }
  const rootContext = resolveChangeContextFromArgs(args, {
    changeId: requestedChange,
    cwd: process.cwd(),
    env: process.env
  });
  if (hasExplicitChange && !rootContext.unresolved_reason && rootContext.state_root) {
    const schemaResult = changeSchema(rootContext.state_root);
    if (schemaResult.error) {
      process.stderr.write(`ERROR: ${schemaResult.error}\n`);
      return 2;
    }
    if (!validChangeId(schemaResult.schema, requestedChange)) {
      process.stderr.write(`ERROR: invalid change id: ${requestedChange}\n`);
      return 2;
    }
  }
  if (hasFlag(args, "json")) {
    printJson(rootContext);
    return rootContext.unresolved_reason ? 2 : 0;
  }
  if (rootContext.unresolved_reason) {
    writeRootContextError(rootContext);
    return 2;
  }
  process.stdout.write(`STATE_ROOT: ${rootContext.state_root}\n`);
  process.stdout.write(`CODE_ROOT: ${rootContext.code_root}\n`);
  if (rootContext.common_root) {
    process.stdout.write(`COMMON_ROOT: ${rootContext.common_root}\n`);
  }
  return 0;
}

function commandStatus(args) {
  const hasExplicitTask = args.positionals.length >= 2 || args.values.has("change");
  const task = args.positionals[1] ?? args.values.get("change") ?? null;
  if (hasExplicitTask && (!task || task === "." || task === ".." || /[\\/]/.test(task))) {
    process.stderr.write(`ERROR: invalid change id: ${task}\n`);
    return 2;
  }
  const rootContext = resolveChangeContextFromArgs(args, {
    changeId: task,
    cwd: process.cwd(),
    env: process.env
  });
  if (rootContext.unresolved_reason) {
    writeRootContextError(rootContext);
    return 2;
  }
  const stateRoot = rootContext.state_root;
  const schemaResult = changeSchema(stateRoot);
  if (schemaResult.error) {
    process.stderr.write(`ERROR: ${schemaResult.error}\n`);
    return 2;
  }
  const { schema } = schemaResult;

  if (task) {
    if (!validChangeId(schema, task)) {
      process.stderr.write(`ERROR: invalid change id: ${task}\n`);
      return 2;
    }
    const target = changeDir(stateRoot, task, schema.paths.changes_dir);
    if (!fs.existsSync(target)) {
      process.stderr.write(`ERROR: change not found: ${target}\n`);
      return 2;
    }
    const summary = buildChangeSummary(target, stateRoot, task);
    if (hasFlag(args, "json")) {
      printJson(summary);
    } else {
      process.stdout.write(formatStatusLine(summary) + "\n");
    }
    return 0;
  }

  const changesDir = path.join(stateRoot, schema.paths.changes_dir);
  const ignored = new Set(schema.paths.ignored_change_dirs ?? [".control", "archive", "templates"]);
  const activeDirs = fs.existsSync(changesDir)
    ? fs
        .readdirSync(changesDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !ignored.has(entry.name))
        .map((entry) => entry.name)
        .sort()
    : [];
  const changes = activeDirs.map((id) => buildChangeSummary(changeDir(stateRoot, id, schema.paths.changes_dir), stateRoot, id));
  if (hasFlag(args, "json")) {
    printJson({ state_root: stateRoot, changes });
  } else if (changes.length === 0) {
    process.stdout.write(`STATE_ROOT: ${stateRoot}\nACTIVE_CHANGES: 0\n`);
  } else {
    for (const summary of changes) {
      process.stdout.write(formatStatusLine(summary) + "\n");
    }
  }
  return 0;
}

function buildChangeSummary(target, stateRoot, task) {
  const planPath = path.join(target, "plan.md");
  const planExists = fs.existsSync(planPath);
  const planText = planExists ? readText(planPath) : "";
  const planMeta = planExists ? parseFrontMatterText(planText) : null;
  const sliceStats = countSliceCheckboxes(planText);

  const decisionsDir = path.join(target, "decisions");
  const decisions = fs.existsSync(decisionsDir)
    ? fs
        .readdirSync(decisionsDir)
        .filter((name) => name.endsWith(".md"))
        .sort()
        .map((name) => {
          const meta = parseFrontMatter(path.join(decisionsDir, name)) ?? {};
          const idMatch = name.match(/^(DR-\d{3})-/);
          return {
            id: idMatch ? idMatch[1] : null,
            path: `decisions/${name}`,
            status: meta.status ?? null,
            description: meta.description ?? "",
            ...(Array.isArray(meta.supersedes) && meta.supersedes.length > 0 ? { supersedes: meta.supersedes } : {})
          };
        })
    : [];

  const reviewsDir = path.join(target, "reviews");
  const reviews = fs.existsSync(reviewsDir)
    ? fs
        .readdirSync(reviewsDir)
        .filter((name) => name.endsWith(".md"))
        .sort()
        .map((name) => {
          const meta = parseFrontMatter(path.join(reviewsDir, name)) ?? {};
          const roundMatch = name.match(/^R(\d{2,})-/);
          return {
            round: roundMatch ? Number.parseInt(roundMatch[1], 10) : null,
            path: `reviews/${name}`,
            status: meta.status ?? null,
            description: meta.description ?? ""
          };
        })
    : [];

  return {
    change_id: task,
    state_root: stateRoot,
    change_root: path.relative(stateRoot, target).split(path.sep).join("/"),
    plan: {
      exists: planExists,
      path: "plan.md",
      status: planMeta?.status ?? null,
      description: planMeta?.description ?? "",
      slices_total: sliceStats.total,
      slices_done: sliceStats.done
    },
    decisions,
    reviews
  };
}

function formatStatusLine(summary) {
  return `${summary.change_id}\tplan=${summary.plan.status ?? "missing"}\tslices=${summary.plan.slices_done}/${summary.plan.slices_total}\tdecisions=${summary.decisions.length}\treviews=${summary.reviews.length}`;
}

function countSliceCheckboxes(planText) {
  if (!planText) {
    return { total: 0, done: 0 };
  }
  const lines = planText.split(/\r?\n/);
  let inSlices = false;
  let total = 0;
  let done = 0;
  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      inSlices = line.trim() === "## Slices";
      continue;
    }
    if (!inSlices) {
      continue;
    }
    if (/^- \[x\](?:\s|$)/.test(line)) {
      total += 1;
      done += 1;
    } else if (/^- \[ \](?:\s|$)/.test(line)) {
      total += 1;
    }
  }
  return { total, done };
}

function commandInit(target, stateRoot, task, args, changesDirRel = ".changes") {
  if (fs.existsSync(target)) {
    process.stderr.write(`ERROR: change already exists: ${target}\n`);
    return 1;
  }

  const descOpt = optionState(args, "description");
  let description = "Change implementation plan.";
  if (descOpt.present) {
    const descError = validateDescriptionText(descOpt.value.trim(), "--description");
    if (descError) {
      process.stderr.write(`ERROR: ${descError}\n`);
      return 2;
    }
    description = descOpt.value.trim();
  }

  const changesRoot = path.join(stateRoot, changesDirRel);
  fs.mkdirSync(changesRoot, { recursive: true });
  const changesStat = fs.lstatSync(changesRoot);
  if (!changesStat.isDirectory() || changesStat.isSymbolicLink()) {
    process.stderr.write(`ERROR: managed changes root must be a real directory: ${changesRoot}\n`);
    return 1;
  }

  const temporary = fs.mkdtempSync(path.join(changesRoot, `.init-${task}-`));
  try {
    const templatePath = path.join(packageRoot, "templates", "changes", "plan.md");
    let planContent = readText(templatePath);
    if (descOpt.present) {
      planContent = updateFrontMatter(planContent, { description });
    }
    writeAtomic(path.join(temporary, "plan.md"), planContent);
    fs.renameSync(temporary, target);
  } catch (error) {
    fs.rmSync(temporary, { recursive: true, force: true });
    process.stderr.write(`ERROR: failed to initialize change workspace: ${error.message}\n`);
    return 1;
  }

  const result = {
    change_id: task,
    state_root: stateRoot,
    change_root: path.relative(stateRoot, target).split(path.sep).join("/"),
    initialized: true
  };
  if (hasFlag(args, "json")) {
    printJson(result);
  } else {
    process.stdout.write(`${target}\n`);
  }
  return 0;
}

function commandRead(target, stateRoot, task, args) {
  const files = walkFiles(target, (filePath) => filePath.endsWith(".md")).map((filePath) => {
    const relPath = path.relative(target, filePath).split(path.sep).join("/");
    const content = readText(filePath);
    const meta = parseFrontMatterText(content) ?? {};
    return {
      path: relPath,
      fullPath: filePath,
      artifact: meta.artifact ?? inferArtifact(relPath),
      status: meta.status ?? null,
      tags: Array.isArray(meta.tags) ? meta.tags : [],
      description: meta.description ?? "",
      content
    };
  });

  const matches = files.filter((entry) => {
    if (args.values.get("artifact") && entry.artifact !== args.values.get("artifact")) {
      return false;
    }
    if (args.values.get("status") && entry.status !== args.values.get("status")) {
      return false;
    }
    if (args.values.get("tag") && !entry.tags.includes(args.values.get("tag"))) {
      return false;
    }
    return true;
  });

  if (hasFlag(args, "paths-only")) {
    for (const entry of matches) {
      process.stdout.write(`${entry.fullPath}\n`);
    }
    return 0;
  }
  if (hasFlag(args, "json")) {
    printJson({
      change_id: task,
      state_root: stateRoot,
      files: matches.map(({ fullPath: _fullPath, ...rest }) => rest)
    });
    return 0;
  }
  for (const entry of matches) {
    process.stdout.write(`===== ${entry.fullPath} =====\n`);
    process.stdout.write(entry.content);
    if (!entry.content.endsWith("\n")) {
      process.stdout.write("\n");
    }
  }
  return 0;
}

function commandAddDecision(target, task, args) {
  const slugOpt = optionState(args, "slug");
  if (!slugOpt.present || !slugOpt.value.trim()) {
    process.stderr.write("ERROR: add-decision requires --slug\n");
    return 2;
  }
  const slug = slugOpt.value.trim();

  const statusOpt = optionState(args, "status");
  if (statusOpt.present && !statusOpt.value.trim()) {
    process.stderr.write("ERROR: --status requires a value\n");
    return 2;
  }
  const status = statusOpt.present ? statusOpt.value.trim() : "draft";
  if (!statusAllowed("decision-record", status)) {
    const allowed = ARTIFACTS["decision-record"].allowedStatuses.join(", ");
    process.stderr.write(`ERROR: status ${status} is not allowed for artifact decision-record; allowed: ${allowed}\n`);
    return 2;
  }

  const tagsOpt = optionState(args, "tags");
  if (tagsOpt.present && !tagsOpt.value.trim()) {
    process.stderr.write("ERROR: --tags requires one or more tags\n");
    return 2;
  }
  const tags = splitCsv(tagsOpt.present ? tagsOpt.value : "decision");
  if (tags.length === 0) {
    process.stderr.write("ERROR: --tags requires one or more tags\n");
    return 2;
  }

  const title = `DR: ${slug}`;
  const descOpt = optionState(args, "description");
  const description = descOpt.present ? descOpt.value.trim() : title;
  const descError = validateDescriptionText(description, descOpt.present ? "--description" : "--slug");
  if (descError) {
    process.stderr.write(`ERROR: ${descError}\n`);
    return 2;
  }

  const supersedesOpt = optionState(args, "supersedes");
  let supersedes = [];
  if (supersedesOpt.present) {
    const parsed = parseSupersedesList(supersedesOpt.value);
    if (parsed.error) {
      process.stderr.write(`ERROR: ${parsed.error}\n`);
      return 2;
    }
    supersedes = parsed.ids;
  }

  const decisionsDir = path.join(target, "decisions");
  const scanResult = scanDecisionRecords(decisionsDir);
  const orderKey = String(nextNumber(decisionsDir, /^DR-(\d+)/)).padStart(3, "0");
  const drId = `DR-${orderKey}`;
  const filename = `${drId}-${kebabSlug(slug)}.md`;
  const relPath = `decisions/${filename}`;
  const filePath = path.join(decisionsDir, filename);
  if (fs.existsSync(filePath) && !hasFlag(args, "force")) {
    process.stderr.write(`ERROR: document already exists: ${filePath}\n`);
    return 1;
  }

  if (supersedes.length > 0) {
    const targetError = validateSupersedesTargets(drId, supersedes, scanResult);
    if (targetError) {
      process.stderr.write(`ERROR: ${targetError}\n`);
      return 2;
    }
  }

  const plannedWrites = [];
  const supersededTargets = [];
  if (status === "frozen" && supersedes.length > 0) {
    const cascade = planCascadeSupersede(supersedes, scanResult);
    if (cascade.error) {
      process.stderr.write(`ERROR: ${cascade.error}\n`);
      return 1;
    }
    plannedWrites.push(...cascade.targetWrites);
    supersededTargets.push(...cascade.supersededTargets);
  }

  const extraFields = supersedes.length > 0 ? { supersedes } : {};
  const sections = ["## Context", "## Decision", "## Alternatives Considered", "## Consequences"];
  const newDrText =
    frontMatter("decision-record", status, tags, description, extraFields) +
    `# ${title}\n\n${sections.join("\n\n")}\n`;

  plannedWrites.push({ filePath, content: newDrText });

  try {
    writeFilesAtomicallyWithRollback(plannedWrites, !fs.existsSync(decisionsDir) ? [decisionsDir] : []);
  } catch (error) {
    process.stderr.write(`ERROR: ${error.message}\n`);
    return 1;
  }

  if (hasFlag(args, "json")) {
    printJson({
      change_id: task,
      id: drId,
      path: relPath,
      artifact: "decision-record",
      status,
      description,
      ...(supersedes.length > 0 ? { supersedes } : {}),
      superseded_targets: supersededTargets
    });
  } else {
    process.stdout.write(`${filePath}\n`);
  }
  return 0;
}

function commandAddReview(target, task, args) {
  if (args.values.has("target") || args.flags.has("target")) {
    process.stderr.write("ERROR: add-review --target was removed in v4; use --slug [--round <n>]\n");
    return 2;
  }
  const slugOpt = optionState(args, "slug");
  if (!slugOpt.present || !slugOpt.value.trim()) {
    process.stderr.write("ERROR: add-review requires --slug\n");
    return 2;
  }
  const slug = slugOpt.value.trim();

  const statusOpt = optionState(args, "status");
  if (statusOpt.present && !statusOpt.value.trim()) {
    process.stderr.write("ERROR: --status requires a value\n");
    return 2;
  }
  const status = statusOpt.present ? statusOpt.value.trim() : "draft";
  if (!statusAllowed("review-round", status)) {
    const allowed = ARTIFACTS["review-round"].allowedStatuses.join(", ");
    process.stderr.write(`ERROR: status ${status} is not allowed for artifact review-round; allowed: ${allowed}\n`);
    return 2;
  }

  const reviewsDir = path.join(target, "reviews");
  const roundOpt = optionState(args, "round");
  let round;
  if (roundOpt.present) {
    if (!/^\d+$/.test(roundOpt.value.trim())) {
      process.stderr.write("ERROR: --round must be a positive integer\n");
      return 2;
    }
    round = Number.parseInt(roundOpt.value.trim(), 10);
    if (!Number.isInteger(round) || round < 1) {
      process.stderr.write("ERROR: --round must be a positive integer\n");
      return 2;
    }
  } else {
    round = nextNumber(reviewsDir, /^R(\d{2,})-/);
  }

  const roundStr = String(round).padStart(2, "0");
  const filename = `R${roundStr}-${kebabSlug(slug)}.md`;
  const relPath = `reviews/${filename}`;
  const filePath = path.join(reviewsDir, filename);
  if (fs.existsSync(filePath) && !hasFlag(args, "force")) {
    process.stderr.write(`ERROR: review already exists: ${filePath}\n`);
    return 1;
  }

  const tagsOpt = optionState(args, "tags");
  if (tagsOpt.present && !tagsOpt.value.trim()) {
    process.stderr.write("ERROR: --tags requires one or more tags\n");
    return 2;
  }
  const tags = splitCsv(tagsOpt.present ? tagsOpt.value : "review");
  if (tags.length === 0) {
    process.stderr.write("ERROR: --tags requires one or more tags\n");
    return 2;
  }

  const descOpt = optionState(args, "description");
  const description = descOpt.present ? descOpt.value.trim() : `Review R${roundStr}: ${slug}`;
  const descError = validateDescriptionText(description, descOpt.present ? "--description" : "--slug");
  if (descError) {
    process.stderr.write(`ERROR: ${descError}\n`);
    return 2;
  }

  const content =
    frontMatter("review-round", status, tags, description) +
    [
      `# Review R${roundStr}: ${slug}`,
      "",
      "## Verdict",
      "",
      "`DRAFT`",
      "",
      "## Findings",
      "",
      "| ID | Severity | Resolution |",
      "|---|---|---|",
      ""
    ].join("\n");

  try {
    writeFilesAtomicallyWithRollback([{ filePath, content }], !fs.existsSync(reviewsDir) ? [reviewsDir] : []);
  } catch (error) {
    process.stderr.write(`ERROR: ${error.message}\n`);
    return 1;
  }

  if (hasFlag(args, "json")) {
    printJson({
      change_id: task,
      round,
      path: relPath,
      artifact: "review-round",
      status,
      description
    });
  } else {
    process.stdout.write(`${filePath}\n`);
  }
  return 0;
}

function commandSetStatus(target, task, args) {
  const pathOpt = optionState(args, "path");
  const statusOpt = optionState(args, "status");
  if (!pathOpt.present || !pathOpt.value.trim() || !statusOpt.present || !statusOpt.value.trim()) {
    process.stderr.write("ERROR: set-status requires --path and --status\n");
    return 2;
  }
  const requestedRelPath = pathOpt.value.trim();
  const newStatus = statusOpt.value.trim();

  const pathCheck = assertSafeChangeRelativePath(target, requestedRelPath);
  if (pathCheck.error) {
    process.stderr.write(`ERROR: ${pathCheck.error}\n`);
    return 2;
  }
  const { filePath, relPath } = pathCheck;
  const currentText = readText(filePath);
  const metadata = parseFrontMatterText(currentText);
  if (!metadata) {
    process.stderr.write(`ERROR: ${filePath}: missing YAML front matter\n`);
    return 1;
  }
  const artifactName = metadata.artifact;
  if (!artifactName || !ARTIFACTS[artifactName]) {
    process.stderr.write(`ERROR: ${filePath}: unknown artifact ${artifactName}\n`);
    return 1;
  }
  if (!statusAllowed(artifactName, newStatus)) {
    const allowed = ARTIFACTS[artifactName].allowedStatuses.join(", ");
    process.stderr.write(`ERROR: status ${newStatus} is not allowed for artifact ${artifactName}; allowed: ${allowed}\n`);
    return 2;
  }

  const descOpt = optionState(args, "description");
  let newDescription = undefined;
  if (descOpt.present) {
    const descError = validateDescriptionText(descOpt.value.trim(), "--description");
    if (descError) {
      process.stderr.write(`ERROR: ${descError}\n`);
      return 2;
    }
    newDescription = descOpt.value.trim();
  }

  const supersedesOpt = optionState(args, "supersedes");
  let parsedSupersedes = undefined;
  if (supersedesOpt.present) {
    if (artifactName !== "decision-record") {
      process.stderr.write("ERROR: --supersedes is only supported for decision-record\n");
      return 2;
    }
    const parsed = parseSupersedesList(supersedesOpt.value);
    if (parsed.error) {
      process.stderr.write(`ERROR: ${parsed.error}\n`);
      return 2;
    }
    parsedSupersedes = parsed.ids;
  }

  let effectiveSupersedes = [];
  let scanResult = null;
  if (artifactName === "decision-record") {
    const idMatch = path.basename(filePath).match(/^DR-(\d{3})-/);
    const selfId = idMatch ? `DR-${idMatch[1]}` : null;
    if (parsedSupersedes !== undefined) {
      effectiveSupersedes = parsedSupersedes;
    } else if (Object.hasOwn(metadata, "supersedes")) {
      if (!Array.isArray(metadata.supersedes)) {
        if (newStatus === "frozen") {
          process.stderr.write(`ERROR: ${filePath}: front matter supersedes must be a list of DR IDs (e.g. [DR-001])\n`);
          return 2;
        }
      } else {
        if (newStatus === "frozen" && metadata.supersedes.length > 0) {
          const seen = new Set();
          for (const id of metadata.supersedes) {
            if (!DECISION_ID_REGEX.test(id)) {
              process.stderr.write(`ERROR: ${filePath}: invalid supersedes id ${id}; expected DR-<nnn>\n`);
              return 2;
            }
            if (seen.has(id)) {
              process.stderr.write(`ERROR: ${filePath}: duplicate supersedes id ${id}\n`);
              return 2;
            }
            seen.add(id);
          }
        }
        effectiveSupersedes = metadata.supersedes;
      }
    }

    if (newStatus !== "superseded" && selfId) {
      scanResult = scanDecisionRecords(path.join(target, "decisions"));
      const superseder = findActiveSuperseder(selfId, scanResult);
      if (superseder) {
        process.stderr.write(
          `ERROR: cannot set ${selfId} to ${newStatus}; active frozen decision ${superseder.id} (${superseder.relPath}) supersedes ${selfId} (supersede or demote ${superseder.id} first, or create a new DR)\n`
        );
        return 2;
      }
    }

    if (parsedSupersedes !== undefined || (newStatus === "frozen" && effectiveSupersedes.length > 0)) {
      if (!selfId) {
        process.stderr.write(`ERROR: ${filePath}: decision-record filename must start with DR-<nnn>-\n`);
        return 1;
      }
      if (!relPath.startsWith("decisions/")) {
        process.stderr.write(`ERROR: ${filePath}: decision-record with supersedes must live under decisions/\n`);
        return 1;
      }
      scanResult ??= scanDecisionRecords(path.join(target, "decisions"));
      const targetError = validateSupersedesTargets(selfId, effectiveSupersedes, scanResult);
      if (targetError) {
        process.stderr.write(`ERROR: ${targetError}\n`);
        return 2;
      }
    }
  }

  const updates = { status: newStatus };
  if (newDescription !== undefined) {
    updates.description = newDescription;
  }
  if (parsedSupersedes !== undefined) {
    updates.supersedes = parsedSupersedes;
  }
  const nextTargetText = updateFrontMatter(currentText, updates);
  const effectiveDescription = newDescription ?? metadata.description ?? "";

  const plannedWrites = [];
  const supersededTargets = [];

  if (artifactName === "decision-record" && newStatus === "frozen" && effectiveSupersedes.length > 0) {
    const cascade = planCascadeSupersede(effectiveSupersedes, scanResult);
    if (cascade.error) {
      process.stderr.write(`ERROR: ${cascade.error}\n`);
      return 1;
    }
    plannedWrites.push(...cascade.targetWrites);
    supersededTargets.push(...cascade.supersededTargets);
  }

  if (nextTargetText !== currentText) {
    plannedWrites.push({ filePath, content: nextTargetText });
  }

  const changed = plannedWrites.length > 0;
  if (changed) {
    try {
      writeFilesAtomicallyWithRollback(plannedWrites);
    } catch (error) {
      process.stderr.write(`ERROR: ${error.message}\n`);
      return 1;
    }
  }

  const previousStatus = metadata.status ?? null;
  if (hasFlag(args, "json")) {
    printJson({
      change_id: task,
      path: relPath,
      artifact: artifactName,
      previous_status: previousStatus,
      status: newStatus,
      description: effectiveDescription,
      ...(artifactName === "decision-record" && effectiveSupersedes.length > 0 ? { supersedes: effectiveSupersedes } : {}),
      changed,
      superseded_targets: supersededTargets
    });
  } else if (!changed) {
    process.stdout.write(`${filePath}\tunchanged\n`);
  } else {
    process.stdout.write(`${filePath}\t${previousStatus ?? "-"} -> ${newStatus}\n`);
    for (const item of supersededTargets) {
      if (item.changed) {
        process.stdout.write(
          `SUPERSEDED\t${path.join(target, item.path)}\t${item.previous_status || "-"} -> superseded\n`
        );
      }
    }
  }
  return 0;
}

function packageSchema() {
  packageSchemaCache ??= JSON.parse(
    readText(path.join(packageRoot, "schemas", "change-workspace.schema.json"))
  );
  return packageSchemaCache;
}

function changeSchema(stateRoot) {
  const overlayPath = path.join(stateRoot, ".rules", "change-doc-schema.json");
  const schemaPath = fs.existsSync(overlayPath)
    ? overlayPath
    : path.join(packageRoot, "schemas", "change-workspace.schema.json");
  let schema;
  try {
    schema = JSON.parse(readText(schemaPath));
  } catch (error) {
    return { error: `cannot parse change schema ${schemaPath}: ${error.message}` };
  }
  if (!schema || typeof schema !== "object" || schema.version !== 4 || typeof schema.paths?.changes_dir !== "string") {
    return { error: `unsupported or invalid change schema (${schemaPath}): expected version 4` };
  }
  return { schema };
}

function changeIdPattern(schema) {
  return schema.change_id?.pattern ?? packageSchema().change_id.pattern;
}

function validChangeId(schema, value) {
  const pattern = changeIdPattern(schema);
  const ignored = new Set(schema?.paths?.ignored_change_dirs ?? [".control", "archive", "templates"]);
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

function inferArtifact(relPath) {
  if (relPath === "plan.md") {
    return "plan";
  }
  if (relPath.startsWith("decisions/") && relPath.endsWith(".md")) {
    return "decision-record";
  }
  if (relPath.startsWith("reviews/") && relPath.endsWith(".md")) {
    return "review-round";
  }
  return null;
}

function optionState(args, name) {
  if (args.values.has(name)) {
    return { present: true, value: args.values.get(name) };
  }
  if (args.flags.has(name)) {
    return { present: true, value: "" };
  }
  return { present: false, value: undefined };
}

function validateDescriptionText(value, label = "--description") {
  if (typeof value !== "string" || !value.trim()) {
    return `${label} must be a non-empty single-line string`;
  }
  if (/[\r\n|"]/.test(value)) {
    return `${label} must be one line and must not contain '|', '"', or newlines`;
  }
  return null;
}

function parseSupersedesList(rawValue) {
  if (typeof rawValue !== "string" || !rawValue.trim()) {
    return { error: "--supersedes requires one or more DR IDs (clearing via empty value is not supported)" };
  }
  const items = splitCsv(rawValue);
  if (items.length === 0) {
    return { error: "--supersedes requires one or more DR IDs (clearing via empty value is not supported)" };
  }
  const seen = new Set();
  for (const id of items) {
    if (!DECISION_ID_REGEX.test(id)) {
      return { error: `invalid supersedes id ${id}; expected DR-<nnn>` };
    }
    if (seen.has(id)) {
      return { error: `duplicate supersedes id ${id}` };
    }
    seen.add(id);
  }
  return { ids: items };
}

function scanDecisionRecords(decisionsDir) {
  const byId = new Map();
  const duplicateIds = new Set();
  const entries = [];
  if (!fs.existsSync(decisionsDir)) {
    return { byId, duplicateIds, entries };
  }
  const names = fs
    .readdirSync(decisionsDir)
    .filter((name) => name.endsWith(".md"))
    .sort();
  for (const filename of names) {
    const match = filename.match(/^DR-(\d{3})-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/);
    if (!match) {
      continue;
    }
    const id = `DR-${match[1]}`;
    const filePath = path.join(decisionsDir, filename);
    const text = readText(filePath);
    const metadata = parseFrontMatterText(text);
    const entry = {
      id,
      filename,
      relPath: `decisions/${filename}`,
      filePath,
      text,
      metadata
    };
    entries.push(entry);
    if (byId.has(id)) {
      duplicateIds.add(id);
    } else {
      byId.set(id, entry);
    }
  }
  return { byId, duplicateIds, entries };
}

function validateSupersedesTargets(sourceId, supersedesIds, scanResult) {
  for (const targetId of supersedesIds) {
    if (targetId === sourceId) {
      return `decision record must not supersede itself (${targetId})`;
    }
    if (scanResult.duplicateIds.has(targetId)) {
      return `ambiguous supersedes target (duplicate id): ${targetId}`;
    }
    if (!scanResult.byId.has(targetId)) {
      return `supersedes target not found: ${targetId}`;
    }
  }
  const graph = new Map();
  for (const entry of scanResult.entries) {
    if (scanResult.duplicateIds.has(entry.id) || graph.has(entry.id)) {
      continue;
    }
    const edges = Array.isArray(entry.metadata?.supersedes) ? entry.metadata.supersedes : [];
    graph.set(entry.id, edges);
  }
  graph.set(sourceId, supersedesIds);
  const cycle = findDecisionSupersedesCycle(sourceId, graph);
  if (cycle) {
    return `decision supersedes cycle: ${cycle.join(" -> ")}`;
  }
  return null;
}

function findActiveSuperseder(targetId, scanResult) {
  for (const entry of scanResult.entries) {
    if (entry.id === targetId) {
      continue;
    }
    if (entry.metadata?.status !== "frozen") {
      continue;
    }
    const edges = entry.metadata?.supersedes;
    if (Array.isArray(edges) && edges.includes(targetId)) {
      return entry;
    }
  }
  return null;
}

function planCascadeSupersede(supersedes, scanResult) {
  const targetWrites = [];
  const supersededTargets = [];
  for (const targetId of supersedes) {
    const targetEntry = scanResult.byId.get(targetId);
    if (!targetEntry.metadata) {
      return { error: `${targetEntry.filePath}: missing YAML front matter` };
    }
    const prevTargetStatus = targetEntry.metadata.status ?? "";
    const nextSupersededText = updateFrontMatter(targetEntry.text, { status: "superseded" });
    const targetChanged = nextSupersededText !== targetEntry.text;
    if (targetChanged) {
      targetWrites.push({ filePath: targetEntry.filePath, content: nextSupersededText });
    }
    supersededTargets.push({
      id: targetId,
      path: targetEntry.relPath,
      previous_status: prevTargetStatus,
      status: "superseded",
      changed: targetChanged
    });
  }
  return { targetWrites, supersededTargets, error: null };
}

function assertSafeChangeRelativePath(targetDir, relPath) {
  if (
    typeof relPath !== "string" ||
    !relPath ||
    relPath.startsWith("/") ||
    relPath.startsWith("\\") ||
    /^[A-Za-z]:[\\/]/.test(relPath) ||
    relPath.includes("\\")
  ) {
    return { error: `path must be change-relative POSIX path: ${relPath}` };
  }
  const segments = relPath.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    return { error: `path must be normalized without '.' or '..' segments: ${relPath}` };
  }
  let current = path.resolve(targetDir);
  for (const segment of segments) {
    current = path.join(current, segment);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      if (error.code === "ENOENT") {
        return { error: `artifact not found: ${current}` };
      }
      throw error;
    }
    if (stat.isSymbolicLink()) {
      return { error: `path must not traverse a symlink: ${current}` };
    }
  }
  const finalStat = fs.lstatSync(current);
  if (!finalStat.isFile() || path.extname(current) !== ".md") {
    return { error: `path must be a Markdown file: ${current}` };
  }
  return { filePath: current, relPath };
}

function nextNumber(directoryPath, regex) {
  if (!fs.existsSync(directoryPath)) {
    return 1;
  }
  let maxSeen = 0;
  for (const name of fs.readdirSync(directoryPath)) {
    const match = name.match(regex);
    if (match) {
      maxSeen = Math.max(maxSeen, Number.parseInt(match[1], 10));
    }
  }
  return maxSeen + 1;
}

function writeAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp-${process.pid}`;
  const bytes = typeof value === "string" ? Buffer.from(value, "utf8") : value;
  let descriptor;
  try {
    descriptor = fs.openSync(temporary, "w");
    fs.writeSync(descriptor, bytes);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temporary, filePath);
  } catch (error) {
    if (descriptor !== undefined) {
      try {
        fs.closeSync(descriptor);
      } catch {
        // ignore secondary close error
      }
    }
    try {
      fs.rmSync(temporary, { force: true });
    } catch {
      // ignore secondary cleanup error
    }
    throw error;
  }
}

function writeFilesAtomicallyWithRollback(plannedWrites, newlyCreatedDirs = []) {
  const snapshots = plannedWrites.map(({ filePath }) => {
    const existed = fs.existsSync(filePath);
    return {
      filePath,
      existed,
      previousBytes: existed ? fs.readFileSync(filePath) : null
    };
  });
  const written = [];
  try {
    for (let index = 0; index < plannedWrites.length; index += 1) {
      const { filePath, content } = plannedWrites[index];
      writeAtomic(filePath, content);
      written.push(snapshots[index]);
    }
  } catch (error) {
    for (let index = written.length - 1; index >= 0; index -= 1) {
      const snapshot = written[index];
      try {
        if (snapshot.existed) {
          writeAtomic(snapshot.filePath, snapshot.previousBytes);
        } else {
          fs.rmSync(snapshot.filePath, { force: true });
        }
      } catch {
        // best-effort rollback
      }
    }
    for (let index = newlyCreatedDirs.length - 1; index >= 0; index -= 1) {
      try {
        fs.rmdirSync(newlyCreatedDirs[index]);
      } catch {
        // directory non-empty or already absent
      }
    }
    throw error;
  }
}

function changeDir(stateRoot, task, changesDir = ".changes") {
  return path.join(stateRoot, changesDir, task);
}
