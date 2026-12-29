import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, printJson } from "../cli/args.js";
import {
  CHANGE_CHILD_DIRECTORIES,
  ARTIFACTS,
  DECISION_ID_REGEX,
  RELATION_SECTION_INSTRUCTION,
  directoryIndexFields,
  projectionPolicy,
  statusAllowed
} from "./js-policy.js";
import {
  findDecisionSupersedesCycle,
  frontMatter,
  insertMarkdownTableRowAfterHeading,
  insertMarkdownTableSection,
  kebabSlug,
  markdownTableAfterHeading,
  markdownTableLinesAfterHeading,
  parseMarkdownTable,
  parseFrontMatter,
  parseFrontMatterText,
  readText,
  splitCsv,
  updateFrontMatter,
  updateMarkdownTableRowAfterHeading,
  upsertMarkdownTableRowAfterHeading,
  walkFiles,
  writeText
} from "./markdown.js";
import { assignSlice, executionMapPayload, ExecutionMapError } from "./execution-map.js";
import { resolveChangeContextFromArgs, writeRootContextError } from "./root-resolution.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
let packageSchemaCache = null;

export function runChangeDoc(argv) {
  const args = parseArgs(argv);
  const command = args.positionals[0];

  if (!command || args.flags.has("help")) {
    process.stdout.write("harness-change-doc <command> [options]\n");
    return 0;
  }

  const globalRootContext = resolveChangeContextFromArgs(args, { cwd: process.cwd(), env: process.env });
  if (globalRootContext.unresolved_reason === "conflicting-explicit-roots") {
    writeRootContextError(globalRootContext);
    return 2;
  }
  const repoRoot = globalRootContext.state_root ?? path.resolve(args.values.get("repo-root") ?? ".");

  if (command === "work") {
    // work <add|update|list> <objective> [options]
    const action = args.positionals[1];
    const objective = args.positionals[2];
    if (!action || !objective) {
      process.stderr.write("ERROR: work requires <add|update|list> <objective>\n");
      return 2;
    }
    const schema = changeSchema(repoRoot);
    if (!validChangeId(changeIdPattern(schema), objective)) {
      process.stderr.write(`ERROR: invalid change id: ${objective}\n`);
      return 2;
    }
    const target = changeDir(repoRoot, objective);
    if (!fs.existsSync(target)) {
      process.stderr.write(`ERROR: change not found: ${target}\n`);
      return 2;
    }
    return commandWork(target, action, args, repoRoot);
  }

  if (command === "policy") {
    printJson(projectionPolicy());
    return 0;
  }

  if (command === "resolve") {
    return commandResolve(args);
  }
  const TASK_COMMANDS = new Set([
    "init",
    "index",
    "relation",
    "list",
    "locate",
    "read",
    "execution-map",
    "assign-slice",
    "add-terminology",
    "add-implementation-design",
    "add-review",
    "add-decision",
    "set-status",
    "add-timeline",
    "add-task-slice",
    "migrate"
  ]);
  if (!TASK_COMMANDS.has(command)) {
    process.stderr.write(`ERROR: unknown command: ${command}\n`);
    return 2;
  }
  const task = args.positionals[1];
  if (!task) {
    process.stderr.write(`ERROR: ${command} requires a change id\n`);
    return 2;
  }
  const rootContext = resolveChangeContextFromArgs(args, { changeId: task, cwd: process.cwd(), env: process.env });
  if (rootContext.unresolved_reason) {
    writeRootContextError(rootContext);
    return 2;
  }
  const taskRepoRoot = rootContext.state_root;
  const taskSchema = changeSchema(taskRepoRoot);
  if (!validChangeId(changeIdPattern(taskSchema), task)) {
    process.stderr.write(`ERROR: invalid change id: ${task}\n`);
    return 2;
  }
  const target = changeDir(taskRepoRoot, task);
  if (command === "init") {
    return commandInit(target, taskRepoRoot, task, args);
  }
  if (!fs.existsSync(target)) {
    process.stderr.write(`ERROR: change not found: ${target}\n`);
    return 2;
  }

  if (command === "index") {
    printJson(buildIndex(taskRepoRoot, task));
    return 0;
  }
  if (command === "relation") {
    return commandRelation(taskRepoRoot, task, args);
  }
  if (command === "list") {
    return commandList(taskRepoRoot, task, args.flags.has("json"));
  }
  if (command === "locate") {
    return commandLocate(taskRepoRoot, task, args);
  }
  if (command === "read") {
    return commandRead(taskRepoRoot, task, args);
  }
  if (command === "execution-map") {
    return commandExecutionMap(target, task, rootContext, args);
  }
  if (command === "assign-slice") {
    return commandAssignSlice(target, rootContext, args);
  }
  if (command === "add-terminology") {
    return commandAddTerminology(target, args);
  }
  if (command === "add-implementation-design") {
    return commandAddImplementationDesign(target, args);
  }
  if (command === "add-review") {
    return commandAddReview(target, args);
  }
  if (command === "add-decision") {
    return commandAddDecision(target, task, args);
  }
  if (command === "set-status") {
    return commandSetStatus(target, task, args);
  }
  if (command === "add-timeline") {
    const dateKey = args.values.get("date-key") ?? new Date().toISOString().slice(0, 10);
    return commandAddChild(target, args, "timeline", {
      artifact: "timeline-event",
      title: args.values.get("slug") ?? "event",
      filename: (directoryPath) =>
        `${dateKey}-${String(nextNumber(directoryPath, new RegExp(`^${dateKey}-(\\d+)`))).padStart(3, "0")}-${kebabSlug(args.values.get("slug"))}.md`,
      order: (filePath) => path.basename(filePath).split("-", 4).join("-"),
      sections: ["## Event", "## Decision", "## Evidence", "## Residual Risk"]
    });
  }
  if (command === "add-task-slice") {
    return commandAddChild(target, args, "tasks", {
      artifact: "task-slice",
      title: `Slice: ${args.values.get("slug") ?? "implementation"}`,
      filename: (directoryPath) =>
        `slice-${String(nextNumber(directoryPath, /^slice-(\d+)/)).padStart(3, "0")}-${kebabSlug(args.values.get("slug"))}.md`,
      order: (filePath) => path.basename(filePath).split("-", 2)[1],
      sections: [
        "## Objective",
        "## Scope\n\n- Source design:\n- Goal:\n- Non-goals:\n- Scope:\n- Subsystem:\n- Module:\n- Changed surfaces:\n- Prerequisites:",
        "## Steps\n\n- [ ] ",
        "## Validation\n\n- [ ] ",
        "## Review\n\n- Review packet:\n- Review owner:",
        "## Rollback\n\n- ",
        "## Open Decisions\n\n- None"
      ]
    });
  }
  if (command === "migrate") {
    return commandMigrate(taskRepoRoot, task, args);
  }

  process.stderr.write(`ERROR: unknown command: ${command}\n`);
  return 2;
}

function commandResolve(args) {
  const rootContext = resolveChangeContextFromArgs(args, {
    changeId: args.values.get("change") ?? args.positionals[1],
    cwd: process.cwd(),
    env: process.env
  });
  if (args.flags.has("json")) {
    printJson(rootContext);
    return rootContext.unresolved_reason === "conflicting-explicit-roots" ? 2 : 0;
  }
  if (rootContext.unresolved_reason) {
    writeRootContextError(rootContext);
    return 2;
  }
  process.stdout.write(`STATE_ROOT: ${rootContext.state_root}\n`);
  process.stdout.write(`CODE_ROOT: ${rootContext.code_root}\n`);
  return 0;
}

function commandExecutionMap(target, task, rootContext, args) {
  if (!args.flags.has("json")) {
    process.stderr.write("ERROR: execution-map requires --json\n");
    return 2;
  }
  printJson(executionMapPayload(target, rootContext));
  return 0;
}

function commandAssignSlice(target, rootContext, args) {
  try {
    const result = assignSlice(target, args, rootContext, process.cwd());
    if (args.flags.has("json")) {
      printJson(result);
    } else {
      process.stdout.write(`${result.path}\n`);
    }
    return 0;
  } catch (error) {
    if (error instanceof ExecutionMapError) {
      process.stderr.write(`ERROR: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

export function buildIndex(repoRoot, task) {
  const target = changeDir(repoRoot, task);
  const taskTags = parseTagRegistry(path.join(target, "README.md"), "Task Tag Registry");
  const childIndexCache = new Map();
  const artifacts = walkFiles(target, (filePath) => filePath.endsWith(".md")).map((filePath) => {
    const relPath = path.relative(target, filePath).split(path.sep).join("/");
    const meta = parseFrontMatter(filePath) ?? {};
    const entry = {
      path: relPath,
      artifact: meta.artifact ?? inferChangeArtifact(relPath),
      status: meta.status,
      tags: meta.tags ?? [],
      description: meta.description ?? "",
      indexed: isIndexedChild(target, relPath, childIndexCache)
    };
    if (Array.isArray(meta.supersedes) && meta.supersedes.length > 0) {
      entry.supersedes = meta.supersedes;
    }
    return entry;
  });
  const { schema, policy } = relationPolicyFor(repoRoot);
  const relations = readRelations(path.join(target, "README.md"), policy).map((relation) => ({
    ...relation,
    resolved: resolveRelationTarget(repoRoot, schema, relation.change)
  }));
  return {
    change_id: task,
    task_tags: taskTags,
    relations,
    artifacts,
    diagnostics: []
  };
}

function commandRelation(repoRoot, task, args) {
  const targetId = args.values.get("target");
  const type = args.values.get("type");
  const reason = (args.values.get("reason") ?? "").trim();
  if (!targetId || !type || !reason) {
    process.stderr.write("ERROR: relation requires --target, --type, and --reason\n");
    return 2;
  }
  const { schema, policy } = relationPolicyFor(repoRoot);
  if (!policy) {
    process.stderr.write("ERROR: relations policy is not available in the repository or package schema\n");
    return 1;
  }
  if (!validChangeId(changeIdPattern(schema), targetId)) {
    process.stderr.write(`ERROR: invalid relation target: ${targetId}\n`);
    return 2;
  }
  if (targetId === task) {
    process.stderr.write(`ERROR: relation target must not be the change itself: ${targetId}\n`);
    return 2;
  }
  if (!policy.allowed_types.includes(type)) {
    process.stderr.write(
      `ERROR: unknown relation type ${type}; allowed: ${policy.allowed_types.join(", ")}\n`
    );
    return 2;
  }
  if (/[|\r\n]/.test(reason)) {
    process.stderr.write("ERROR: relation reason must be one line and must not contain '|'\n");
    return 2;
  }
  const targetState = resolveRelationTarget(repoRoot, schema, targetId);
  if (targetState === "missing") {
    process.stderr.write(`ERROR: relation target not found (active or archived): ${targetId}\n`);
    return 2;
  }
  const readme = path.join(changeDir(repoRoot, task), "README.md");
  if (!fs.existsSync(readme)) {
    process.stderr.write(`ERROR: change index not found: ${readme}\n`);
    return 1;
  }
  const row = `| \`${targetId}\` | ${type} | ${reason} |`;
  let result;
  try {
    let text = readText(readme);
    text = insertMarkdownTableSection(text, policy.heading, policy.columns, RELATION_SECTION_INSTRUCTION);
    result = upsertMarkdownTableRowAfterHeading(
      text,
      policy.heading,
      policy.columns,
      row,
      (cells) => cells[0] === targetId
    );
    if (result.text !== text) {
      writeText(readme, result.text);
    }
  } catch (error) {
    process.stderr.write(`ERROR: ${error.message}\n`);
    return 1;
  }
  printJson({
    change_id: task,
    target: targetId,
    type,
    reason,
    target_state: targetState,
    path: path.relative(repoRoot, readme).split(path.sep).join("/"),
    created: result.created,
    updated: result.updated
  });
  return 0;
}

function packageSchema() {
  packageSchemaCache ??= JSON.parse(
    readText(path.join(packageRoot, "schemas", "change-workspace.schema.json"))
  );
  return packageSchemaCache;
}

function changeSchema(repoRoot) {
  const overlayPath = path.join(repoRoot, ".rules", "change-doc-schema.json");
  const schemaPath = fs.existsSync(overlayPath)
    ? overlayPath
    : path.join(packageRoot, "schemas", "change-workspace.schema.json");
  return JSON.parse(readText(schemaPath));
}

function changeIdPattern(schema) {
  return schema.change_id?.pattern ?? packageSchema().change_id.pattern;
}

function fullMatch(pattern, value) {
  return new RegExp(`^(?:${pattern})$`).test(value);
}

function validChangeId(pattern, value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value !== "." &&
    value !== ".." &&
    !/[\\/]/.test(value) &&
    fullMatch(pattern, value)
  );
}

function relationPolicyFor(repoRoot) {
  const schema = changeSchema(repoRoot);
  return { schema, policy: schema.relations ?? packageSchema().relations };
}

function readRelations(readmePath, policy) {
  if (!fs.existsSync(readmePath) || !policy) {
    return [];
  }
  return markdownTableAfterHeading(readText(readmePath), policy.heading).map((row) => ({
    change: row.change ?? "",
    type: row.type ?? "",
    reason: row.reason ?? ""
  }));
}

function resolveRelationTarget(repoRoot, schema, targetId) {
  const changesDir = path.join(repoRoot, schema.paths.changes_dir);
  const ignoredNames = new Set(schema.paths.ignored_change_dirs ?? []);
  const activeTarget = path.join(changesDir, targetId);
  if (!ignoredNames.has(targetId) && isRealDirectory(activeTarget)) {
    return "active";
  }
  const archiveDir = path.join(repoRoot, schema.paths.archive_dir ?? path.join(schema.paths.changes_dir, "archive"));
  if (isRealDirectory(path.join(archiveDir, targetId))) {
    return "archived";
  }
  const prefix = schema.archive?.directory_prefix_pattern;
  if (prefix && fs.existsSync(archiveDir)) {
    const prefixPattern = new RegExp(prefix);
    const archived = fs
      .readdirSync(archiveDir, { withFileTypes: true })
      .some(
        (entry) =>
          entry.isDirectory() &&
          prefixPattern.test(entry.name) &&
          entry.name.replace(prefixPattern, "") === targetId
      );
    if (archived) {
      return "archived";
    }
  }
  return "missing";
}

function isRealDirectory(candidate) {
  try {
    const stat = fs.lstatSync(candidate);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch (error) {
    if (error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

function commandList(repoRoot, task, json) {
  const index = buildIndex(repoRoot, task);
  if (json) {
    printJson(index);
    return 0;
  }
  for (const artifact of index.artifacts) {
    process.stdout.write(`${artifact.path}\t${artifact.artifact ?? "-"}\t${artifact.status ?? "-"}\n`);
  }
  for (const relation of index.relations) {
    process.stdout.write(`relation\t${relation.change}\t${relation.type}\t${relation.resolved}\n`);
  }
  return 0;
}

function commandLocate(repoRoot, task, args) {
  const matches = filterArtifacts(buildIndex(repoRoot, task).artifacts, args);
  if (args.flags.has("json")) {
    printJson({ change_id: task, matches });
  } else {
    const target = changeDir(repoRoot, task);
    for (const artifact of matches) {
      process.stdout.write(`${path.join(target, artifact.path)}\n`);
    }
  }
  return 0;
}

function commandRead(repoRoot, task, args) {
  const target = changeDir(repoRoot, task);
  const matches = filterArtifacts(buildIndex(repoRoot, task).artifacts, args);
  if (args.flags.has("paths-only")) {
    for (const artifact of matches) {
      process.stdout.write(`${path.join(target, artifact.path)}\n`);
    }
    return 0;
  }
  for (const artifact of matches) {
    const filePath = path.join(target, artifact.path);
    process.stdout.write(`===== ${filePath} =====\n`);
    process.stdout.write(readText(filePath));
    if (!readText(filePath).endsWith("\n")) {
      process.stdout.write("\n");
    }
  }
  return 0;
}

const CHANGE_WORKSPACE_TEMPLATES = [
  ["README.md", "change-index", ["workflow"], "Change workspace index."],
  ["requirements.md", "requirements", ["requirements"], "Settled requirements and constraints."],
  ["research.md", "research", ["research"], "Source-backed change research."],
  ["proposal.md", "proposal", ["proposal"], "Change proposal."],
  ["design.md", "design", ["design"], "Change design."],
  ["plan.md", "plan", ["workflow"], "Change implementation plan."],
  ["tasks.md", "tasks", ["implementation"], "Change task checklist."],
  ["specs/README.md", "specs-index", ["workflow"], "Change specification index."]
];

function commandInit(target, repoRoot, task, args) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(task)) {
    process.stderr.write(`ERROR: invalid change id: ${task}\n`);
    return 2;
  }
  if (fs.existsSync(target)) {
    process.stderr.write(`ERROR: change already exists: ${target}\n`);
    return 1;
  }

  const changesRoot = path.join(repoRoot, ".changes");
  fs.mkdirSync(changesRoot, { recursive: true });
  const changesStat = fs.lstatSync(changesRoot);
  if (!changesStat.isDirectory() || changesStat.isSymbolicLink()) {
    process.stderr.write(`ERROR: managed changes root must be a real directory: ${changesRoot}\n`);
    return 1;
  }

  const temporary = fs.mkdtempSync(path.join(changesRoot, `.init-${task}-`));
  try {
    const workspaceDescription = args.values.get("description") ?? "Change workspace index.";
    for (const [relPath, artifact, tags, defaultDescription] of CHANGE_WORKSPACE_TEMPLATES) {
      const description = relPath === "README.md" ? workspaceDescription : defaultDescription;
      let body = stripFrontMatter(readText(path.join(packageRoot, "templates", "changes", relPath)));
      if (relPath === "README.md") {
        body = body.replace("- Task:", `- Task: \`${task}\``);
      }
      writeText(path.join(temporary, relPath), frontMatter(artifact, "draft", tags, description) + body);
    }
    for (const directory of Object.keys(CHANGE_CHILD_DIRECTORIES)) {
      ensureChildIndex(path.join(temporary, directory), directory);
    }
    fs.renameSync(temporary, target);
  } catch (error) {
    fs.rmSync(temporary, { recursive: true, force: true });
    process.stderr.write(`ERROR: failed to initialize change workspace: ${error.message}\n`);
    return 1;
  }

  const result = {
    change_id: task,
    change_root: path.relative(repoRoot, target).split(path.sep).join("/"),
    initialized: true
  };
  if (args.flags.has("json")) printJson(result);
  else process.stdout.write(`${target}\n`);
  return 0;
}

function commandAddTerminology(target, args) {
  const filePath = path.join(target, "terminology.md");
  if (fs.existsSync(filePath) && !args.flags.has("force")) {
    process.stderr.write(`ERROR: terminology already exists: ${filePath}\n`);
    return 1;
  }
  const status = args.values.get("status") ?? "draft";
  const tags = splitCsv(args.values.get("tags") ?? "terminology");
  const description = args.values.get("description") ?? "Task-local terminology.";
  writeText(
    filePath,
    frontMatter("terminology", status, tags, description) +
      ["# Terminology", "", "## Terms", "", "| Term | Meaning | Scope |", "|---|---|---|", ""].join("\n")
  );
  process.stdout.write(`${filePath}\n`);
  return 0;
}

function commandAddReview(target, args) {
  const reviewTarget = args.values.get("target");
  const round = Number.parseInt(args.values.get("round") ?? "", 10);
  if (!reviewTarget || !Number.isInteger(round)) {
    process.stderr.write("ERROR: add-review requires --target and --round\n");
    return 2;
  }
  const reviewsDir = path.join(target, "reviews");
  ensureChildIndex(reviewsDir, "reviews");
  const roundId = `r${String(round).padStart(2, "0")}`;
  const filename = `${reviewTarget}-${roundId}.md`;
  const filePath = path.join(reviewsDir, filename);
  if (fs.existsSync(filePath) && !args.flags.has("force")) {
    process.stderr.write(`ERROR: review already exists: ${filePath}\n`);
    return 1;
  }
  const status = args.values.get("status") ?? "draft";
  const tags = splitCsv(args.values.get("tags") ?? "review");
  const description = args.values.get("description") ?? `${reviewTarget} review round ${round}`;
  try {
    appendChildIndex(path.join(reviewsDir, "README.md"), "reviews", filename, "review-round", status, roundId, description);
  } catch (error) {
    process.stderr.write(`ERROR: ${error.message}\n`);
    return 1;
  }
  writeText(
    filePath,
    frontMatter("review-round", status, tags, description) +
      [
        `# ${reviewTarget} Review Round ${round}`,
        "",
        "## Decision",
        "",
        "`DRAFT`",
        "",
        "## Findings",
        "",
        "| ID | Severity | Resolution |",
        "|---|---|---|",
        ""
      ].join("\n")
  );
  process.stdout.write(`${filePath}\n`);
  return 0;
}

const IMPLEMENTATION_DESIGN_DOCS = [
  {
    file: "01-problem.md",
    description: "Detailed design problem, goals, non-goals, and boundaries."
  },
  {
    file: "02-code-topology.md",
    description: "Subsystem and module topology, dependency direction, and forbidden dependencies."
  },
  {
    file: "03-class-design.md",
    description: "Class/interface design, responsibility table, ownership, lifecycle, and test seams."
  },
  {
    file: "04-runtime-flow.md",
    description: "Object lifecycle, normal flow, failure flow, rollback flow, and state transitions."
  },
  {
    file: "05-error-model.md",
    description: "Error contract, retry, rollback, idempotency, and observability model."
  },
  {
    file: "06-implementation-plan.md",
    description: "Smallest verifiable implementation steps mapped to subsystems, modules, files, and tests."
  },
  {
    file: "07-constraints.md",
    description: "Design constraints, anti-pattern checks, and readiness self-review."
  }
];

function commandAddImplementationDesign(target, args) {
  if (!isStructuredChangeWorkspace(target)) {
    process.stderr.write(
      `ERROR: add-implementation-design requires a structured change workspace with README.md and specs/README.md: ${target}\n`
    );
    process.stderr.write("GUIDE: create or migrate the structured workspace before adding implementation-design.\n");
    return 1;
  }
  const directoryPath = path.join(target, "implementation-design");
  fs.mkdirSync(directoryPath, { recursive: true });
  const status = args.values.get("status") ?? "draft";
  const tags = splitCsv(args.values.get("tags") ?? "design,implementation");
  const created = [];
  const skipped = [];
  const indexPath = path.join(directoryPath, "README.md");
  const indexDescription = args.values.get("description") ?? "Detailed implementation design pack.";
  const indexBody =
    frontMatter("implementation-design-index", status, tags, indexDescription) +
    implementationDesignTemplateBody("README.md");
  writeDesignFile(indexPath, indexBody, args.flags.has("force"), created, skipped);

  for (const doc of IMPLEMENTATION_DESIGN_DOCS) {
    const body =
      frontMatter("implementation-design-detail", status, tags, doc.description) +
      implementationDesignTemplateBody(doc.file);
    writeDesignFile(path.join(directoryPath, doc.file), body, args.flags.has("force"), created, skipped);
  }
  for (const filePath of created) {
    process.stdout.write(`${filePath}\n`);
  }
  for (const filePath of skipped) {
    process.stdout.write(`SKIP existing: ${filePath}\n`);
  }
  return 0;
}

function isStructuredChangeWorkspace(target) {
  return fs.existsSync(path.join(target, "README.md")) && fs.existsSync(path.join(target, "specs", "README.md"));
}

function implementationDesignTemplateBody(file) {
  const templatePath = path.join(packageRoot, "templates", "changes", "implementation-design", file);
  return stripFrontMatter(readText(templatePath));
}

function stripFrontMatter(text) {
  return text.replace(/^---\n[\s\S]*?\n---\n+/, "");
}

function writeDesignFile(filePath, body, force, created, skipped) {
  if (fs.existsSync(filePath) && !force) {
    skipped.push(filePath);
    return;
  }
  writeText(filePath, body);
  created.push(filePath);
}

function commandAddChild(target, args, directory, options) {
  if (!args.values.get("slug")) {
    process.stderr.write(`ERROR: add document in ${directory} requires --slug\n`);
    return 2;
  }
  const directoryPath = path.join(target, directory);
  ensureChildIndex(directoryPath, directory);
  const filePath = path.join(directoryPath, options.filename(directoryPath));
  if (fs.existsSync(filePath) && !args.flags.has("force")) {
    process.stderr.write(`ERROR: document already exists: ${filePath}\n`);
    return 1;
  }
  const status = args.values.get("status") ?? "draft";
  const tags = splitCsv(args.values.get("tags") ?? defaultTagsForArtifact(options.artifact).join(","));
  const description = args.values.get("description") ?? options.title;
  try {
    appendChildIndex(
      path.join(directoryPath, "README.md"),
      directory,
      path.basename(filePath),
      options.artifact,
      status,
      options.order(filePath),
      description
    );
  } catch (error) {
    process.stderr.write(`ERROR: ${error.message}\n`);
    return 1;
  }
  writeText(
    filePath,
    frontMatter(options.artifact, status, tags, description) +
      `# ${options.title}\n\n${options.sections.join("\n\n")}\n`
  );
  process.stdout.write(`${filePath}\n`);
  return 0;
}

function renderChildIndex(directory) {
  const contract = CHANGE_CHILD_DIRECTORIES[directory];
  const title = directory.replaceAll("-", " ").replace(/\b\w/g, (value) => value.toUpperCase());
  const columns = contract.columns;
  return (
    frontMatter(contract.indexArtifact, "draft", defaultTagsForArtifact(contract.indexArtifact), `${title} index.`) +
    [
      `# ${title}`,
      "",
      "## Responsibility",
      "",
      `This directory indexes ${directory} child documents.`,
      "",
      "## Child Index",
      "",
      `| ${columns.join(" | ")} |`,
      `|${columns.map(() => "---").join("|")}|`,
      ""
    ].join("\n")
  );
}

function ensureChildIndex(directoryPath, directory) {
  const indexPath = path.join(directoryPath, "README.md");
  if (fs.existsSync(indexPath)) {
    return;
  }
  writeText(indexPath, renderChildIndex(directory));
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
    .filter((name) => name.endsWith(".md") && name !== "README.md" && !name.endsWith("-template.md"))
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

function formatChildIndexRow(directory, filename, artifactName, status, existingCells, description) {
  if (/[\r\n|]/.test(String(description ?? ""))) {
    throw new Error(
      `${filename}: Child Index description must be one line and must not contain '|' (fix front matter description or pass --description)`
    );
  }
  const columns = directoryIndexFields(directory);
  const existingRow = Object.fromEntries(columns.map((column, index) => [column, existingCells[index] ?? ""]));
  const values = {
    path: `\`${filename}\``,
    artifact: existingRow.artifact || artifactName,
    status,
    order: existingRow.order || "",
    date_key: existingRow.date_key || "",
    description
  };
  return `| ${columns.map((column) => values[column] ?? "").join(" | ")} |`;
}

function planCascadeSupersede(workingIndexText, indexPath, supersedes, scanResult) {
  const columns = directoryIndexFields("decisions");
  const targetWrites = [];
  const supersededTargets = [];
  let nextIndexText = workingIndexText;

  for (const targetId of supersedes) {
    const targetEntry = scanResult.byId.get(targetId);
    if (!targetEntry.metadata) {
      return { error: `${targetEntry.filePath}: missing YAML front matter` };
    }
    const prevTargetStatus = targetEntry.metadata.status ?? "";
    let rowResult;
    try {
      rowResult = updateMarkdownTableRowAfterHeading(
        nextIndexText,
        "Child Index",
        columns,
        (cells) => cells[0] === targetEntry.filename,
        (existingCells) => {
          const existingRow = Object.fromEntries(columns.map((column, idx) => [column, existingCells[idx] ?? ""]));
          const rowDesc = targetEntry.metadata.description || existingRow.description || "";
          return formatChildIndexRow(
            "decisions",
            targetEntry.filename,
            "decision-record",
            "superseded",
            existingCells,
            rowDesc
          );
        }
      );
    } catch (error) {
      return { error: error.message };
    }
    if (!rowResult.found) {
      return { error: `${indexPath}: missing Child Index entry for ${targetEntry.filename}` };
    }
    nextIndexText = rowResult.text;
    const nextSupersededText = updateFrontMatter(targetEntry.text, { status: "superseded" });
    const targetFileChanged = nextSupersededText !== targetEntry.text;
    const targetChanged = targetFileChanged || rowResult.updated;
    if (targetFileChanged) {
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

  return { workingIndexText: nextIndexText, targetWrites, supersededTargets, error: null };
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

function commandAddDecision(target, task, args) {
  const slugOpt = optionState(args, "slug");
  if (!slugOpt.present || !slugOpt.value.trim()) {
    process.stderr.write("ERROR: add document in decisions requires --slug\n");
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
  if (fs.existsSync(filePath) && !args.flags.has("force")) {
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

  const indexPath = path.join(decisionsDir, "README.md");
  const indexExisted = fs.existsSync(indexPath);
  const originalIndexText = indexExisted ? readText(indexPath) : "";
  let workingIndexText = indexExisted ? originalIndexText : renderChildIndex("decisions");
  const columns = directoryIndexFields("decisions");
  const plannedWrites = [];
  const supersededTargets = [];

  if (status === "frozen" && supersedes.length > 0) {
    const cascade = planCascadeSupersede(workingIndexText, indexPath, supersedes, scanResult);
    if (cascade.error) {
      process.stderr.write(`ERROR: ${cascade.error}\n`);
      return 1;
    }
    workingIndexText = cascade.workingIndexText;
    plannedWrites.push(...cascade.targetWrites);
    supersededTargets.push(...cascade.supersededTargets);
  }

  const newRow = `| \`${filename}\` | decision-record | ${status} | ${orderKey} | ${description} |`;
  try {
    workingIndexText = insertMarkdownTableRowAfterHeading(workingIndexText, "Child Index", columns, newRow);
  } catch (error) {
    process.stderr.write(`ERROR: ${error.message}\n`);
    return 1;
  }

  const extraFields = supersedes.length > 0 ? { supersedes } : {};
  const sections = ["## Context", "## Decision", "## Alternatives Considered", "## Consequences"];
  const newDrText =
    frontMatter("decision-record", status, tags, description, extraFields) +
    `# ${title}\n\n${sections.join("\n\n")}\n`;

  plannedWrites.push({ filePath, content: newDrText });
  const indexUpdated = !indexExisted || workingIndexText !== originalIndexText;
  if (indexUpdated) {
    plannedWrites.push({ filePath: indexPath, content: workingIndexText });
  }

  try {
    writeFilesAtomicallyWithRollback(plannedWrites, !fs.existsSync(decisionsDir) ? [decisionsDir] : []);
  } catch (error) {
    process.stderr.write(`ERROR: ${error.message}\n`);
    return 1;
  }

  if (args.flags.has("json")) {
    const payload = {
      change_id: task,
      id: drId,
      path: relPath,
      artifact: "decision-record",
      status,
      description,
      ...(supersedes.length > 0 ? { supersedes } : {}),
      index_updated: indexUpdated,
      superseded_targets: supersededTargets
    };
    printJson(payload);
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

  const parts = relPath.split("/");
  const isManagedChild =
    parts.length === 2 &&
    parts[1] !== "README.md" &&
    Object.hasOwn(CHANGE_CHILD_DIRECTORIES, parts[0]);
  const managedDir = isManagedChild ? parts[0] : null;
  const childFilename = isManagedChild ? parts[1] : null;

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
      if (managedDir !== "decisions") {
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

  let indexPath = null;
  let originalIndexText = "";
  let workingIndexText = "";
  const plannedWrites = [];
  const supersededTargets = [];

  if (isManagedChild) {
    indexPath = path.join(target, managedDir, "README.md");
    if (!fs.existsSync(indexPath)) {
      process.stderr.write(`ERROR: ${indexPath}: missing required file\n`);
      return 1;
    }
    originalIndexText = readText(indexPath);
    const columns = directoryIndexFields(managedDir);
    let rowResult;
    try {
      rowResult = updateMarkdownTableRowAfterHeading(
        originalIndexText,
        "Child Index",
        columns,
        (cells) => cells[0] === childFilename,
        (existingCells) => {
          const existingRow = Object.fromEntries(columns.map((column, idx) => [column, existingCells[idx] ?? ""]));
          const rowDesc = newDescription ?? (metadata.description || existingRow.description || "");
          return formatChildIndexRow(managedDir, childFilename, artifactName, newStatus, existingCells, rowDesc);
        }
      );
    } catch (error) {
      process.stderr.write(`ERROR: ${error.message}\n`);
      return 1;
    }
    if (!rowResult.found) {
      process.stderr.write(`ERROR: ${indexPath}: missing Child Index entry for ${childFilename}\n`);
      return 1;
    }
    workingIndexText = rowResult.text;
  }

  if (artifactName === "decision-record" && newStatus === "frozen" && effectiveSupersedes.length > 0) {
    const cascade = planCascadeSupersede(workingIndexText, indexPath, effectiveSupersedes, scanResult);
    if (cascade.error) {
      process.stderr.write(`ERROR: ${cascade.error}\n`);
      return 1;
    }
    workingIndexText = cascade.workingIndexText;
    plannedWrites.push(...cascade.targetWrites);
    supersededTargets.push(...cascade.supersededTargets);
  }

  if (nextTargetText !== currentText) {
    plannedWrites.push({ filePath, content: nextTargetText });
  }
  const indexUpdated = Boolean(indexPath && workingIndexText !== originalIndexText);
  if (indexUpdated) {
    plannedWrites.push({ filePath: indexPath, content: workingIndexText });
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
  if (args.flags.has("json")) {
    const payload = {
      change_id: task,
      path: relPath,
      artifact: artifactName,
      previous_status: previousStatus,
      status: newStatus,
      description: effectiveDescription,
      ...(artifactName === "decision-record" && effectiveSupersedes.length > 0 ? { supersedes: effectiveSupersedes } : {}),
      changed,
      index_updated: indexUpdated,
      superseded_targets: supersededTargets
    };
    printJson(payload);
  } else if (!changed) {
    process.stdout.write(`${filePath}\tunchanged\n`);
  } else {
    const indexLabel = !indexPath ? "none" : indexUpdated ? "updated" : "unchanged";
    process.stdout.write(`${filePath}\t${previousStatus ?? "-"} -> ${newStatus}\tindex=${indexLabel}\n`);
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

function appendChildIndex(indexPath, directory, relPath, artifact, status, orderKey, description) {
  const columns = directoryIndexFields(directory);
  const values = {
    path: `\`${relPath}\``,
    artifact,
    status,
    order: orderKey,
    date_key: orderKey,
    description
  };
  const row = `| ${columns.map((column) => values[column] ?? "").join(" | ")} |`;
  const text = readText(indexPath);
  const updated = insertMarkdownTableRowAfterHeading(text, "Child Index", columns, row);
  if (updated !== text) {
    writeText(indexPath, updated);
  }
}

function filterArtifacts(artifacts, args) {
  return artifacts.filter((artifact) => {
    if (args.values.get("artifact") && artifact.artifact !== args.values.get("artifact")) {
      return false;
    }
    if (args.values.get("status") && artifact.status !== args.values.get("status")) {
      return false;
    }
    if (args.values.get("tag") && !(artifact.tags ?? []).includes(args.values.get("tag"))) {
      return false;
    }
    return true;
  });
}

function parseTagRegistry(indexPath, heading) {
  if (!fs.existsSync(indexPath)) {
    return [];
  }
  return markdownTableAfterHeading(readText(indexPath), heading)
    .filter((row) => row.tag)
    .map((row) => ({ tag: row.tag, description: row.description ?? "" }));
}

function inferChangeArtifact(relPath) {
  for (const [artifactName, artifactPolicy] of Object.entries(ARTIFACTS)) {
    if (artifactPolicy.naming === relPath) {
      return artifactName;
    }
  }
  if (relPath.startsWith("specs/") && relPath.endsWith(".md") && relPath !== "specs/README.md") {
    return "delta-spec";
  }
  if (
    relPath.startsWith("implementation-design/") &&
    relPath.endsWith(".md") &&
    relPath !== "implementation-design/README.md"
  ) {
    return "implementation-design-detail";
  }
  return null;
}

function isIndexedChild(target, relPath, cache = null) {
  const [directory, child] = relPath.split("/", 2);
  if (!child || !CHANGE_CHILD_DIRECTORIES[directory] || child === "README.md") {
    return true;
  }
  if (cache?.has(directory)) {
    return cache.get(directory).has(child);
  }
  const indexPath = path.join(target, directory, "README.md");
  if (!fs.existsSync(indexPath)) {
    cache?.set(directory, new Set());
    return false;
  }
  const indexedSet = new Set(markdownTableAfterHeading(readText(indexPath), "Child Index").map((row) => row.path));
  cache?.set(directory, indexedSet);
  return indexedSet.has(child);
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

function defaultTagsForArtifact(artifactName) {
  if (["reviews-index", "review-round"].includes(artifactName)) {
    return ["review"];
  }
  if (["decision-index", "decision-record"].includes(artifactName)) {
    return ["decision"];
  }
  if (["tasks-index", "task-slice"].includes(artifactName)) {
    return ["implementation"];
  }
  return ["workflow"];
}

function commandMigrate(repoRoot, task, args) {
  const dryRun = args.flags.has("dry-run");
  const apply = args.flags.has("apply");
  if (dryRun === apply) {
    process.stderr.write("ERROR: migrate requires exactly one of --dry-run or --apply\n");
    return 2;
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(task)) {
    process.stderr.write(`ERROR: invalid change id: ${task}\n`);
    return 2;
  }
  try {
    const plan = buildMigrationPlan(repoRoot, task);
    printJson(dryRun ? plan : applyMigration(repoRoot, task, plan));
    return 0;
  } catch (error) {
    process.stderr.write(`ERROR: ${error.message}\n`);
    return 1;
  }
}



const LEGACY_MIGRATION_PATHS = [
  ["review-log.md", "reviews"],
  ["timeline.md", "timeline"],
  ["tasks.md", "tasks"]
];

function buildMigrationPlan(repoRoot, task) {
  const target = changeDir(repoRoot, task);
  assertMigrationPath(repoRoot, target);
  assertMigrationPath(repoRoot, path.join(target, "proposal.md"));
  if (!fs.existsSync(path.join(target, "proposal.md"))) {
    throw new Error("migration requires a legacy proposal workspace with proposal.md");
  }

  const legacySources = migrationLegacySources(repoRoot, target, task);
  if (legacySources.length === 0) {
    throw new Error("migration requires a legacy review-log.md, timeline.md, tasks.md, or archived equivalent");
  }

  const alreadyMigrated = legacySources.every((source) => source.source_state === "absent");
  const outputs = alreadyMigrated ? new Map() : buildMigrationOutputs(repoRoot, target, task, legacySources);
  return {
    mode: "dry-run",
    change_id: task,
    legacy_sources: legacySources,
    generated_paths: [...outputs.keys()].sort(),
    already_migrated: alreadyMigrated
  };
}

function migrationLegacySources(repoRoot, target, task) {
  const sources = [];
  for (const [relPath, targetDirectory] of LEGACY_MIGRATION_PATHS) {
    const sourcePath = path.join(target, relPath);
    const archivePath = path.join(repoRoot, ".changes", "archive", task, "legacy", relPath);
    assertMigrationPath(repoRoot, sourcePath);
    assertMigrationPath(repoRoot, archivePath);
    const sourceState = migrationFileState(sourcePath);
    const archiveState = migrationFileState(archivePath);
    if (sourceState === "absent" && archiveState === "absent") {
      continue;
    }
    if (
      sourceState === "present" &&
      archiveState === "present" &&
      !fs.readFileSync(sourcePath).equals(fs.readFileSync(archivePath))
    ) {
      throw new Error(`legacy source conflicts with archive: ${relPath}`);
    }
    sources.push({
      path: relPath,
      archive_path: path.join(".changes", "archive", task, "legacy", relPath).split(path.sep).join("/"),
      target_directory: targetDirectory,
      source_state: sourceState,
      archive_state: archiveState
    });
  }
  return sources;
}

function assertMigrationPath(repoRoot, candidatePath) {
  const root = path.resolve(repoRoot);
  const candidate = path.resolve(candidatePath);
  const relative = path.relative(root, candidate);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`migration path escapes state root: ${candidatePath}`);
  }
  let current = root;
  for (const segment of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) {
        throw new Error(`migration path must not traverse a symlink: ${current}`);
      }
    } catch (error) {
      if (error.code === "ENOENT") {
        return;
      }
      throw error;
    }
  }
}

function migrationFileState(filePath) {
  let stat;
  try {
    stat = fs.lstatSync(filePath);
  } catch (error) {
    if (error.code === "ENOENT") {
      return "absent";
    }
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error(`migration path must be a regular file: ${filePath}`);
  }
  return "present";
}

function buildMigrationOutputs(repoRoot, target, task, legacySources) {
  const outputs = new Map();
  const readExisting = (relPath) => {
    const filePath = path.join(target, relPath);
    if (migrationFileState(filePath) === "absent") {
      return "";
    }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(filePath));
    } catch {
      throw new Error(`migration Markdown must be valid UTF-8: ${filePath}`);
    }
  };
  const writeOutput = (relPath, text, mode) => {
    outputs.set(relPath, { bytes: Buffer.from(text, "utf8"), mode });
  };

  const readme = ensureTaskTagRegistry(
    ensureFrontMatter(
      readExisting("README.md") || "# Change\n",
      "change-index",
      ["workflow", "migration"],
      "Structured change workspace migrated from legacy artifacts."
    )
  );
  writeOutput("README.md", ensureMigrationStatus(readme, task), "transform");

  for (const [relPath, artifact, tags] of [
    ["proposal.md", "proposal", ["proposal", "migration"]],
    ["requirements.md", "requirements", ["requirements", "migration"]],
    ["research.md", "research", ["research", "migration"]],
    ["terminology.md", "terminology", ["terminology", "migration"]],
    ["design.md", "design", ["design", "migration"]],
    ["plan.md", "plan", ["workflow", "migration"]],
    ["execution-map.md", "execution-map", ["execution-map", "migration"]]
  ]) {
    const existing = readExisting(relPath);
    if (existing) {
      writeOutput(relPath, ensureFrontMatter(existing, artifact, tags, `Migrated ${artifact} artifact.`), "transform");
    }
  }

  const specsRoot = path.join(target, "specs");
  assertMigrationDirectory(specsRoot);
  writeOutput(
    "specs/README.md",
    ensureFrontMatter(readExisting("specs/README.md") || "# Specs\n", "specs-index", ["workflow", "migration"], "Structured specification index."),
    "transform"
  );
  for (const specPath of walkFiles(specsRoot, (filePath) => filePath.endsWith(".md"))) {
    const relPath = path.relative(target, specPath).split(path.sep).join("/");
    if (relPath !== "specs/README.md") {
      writeOutput(relPath, ensureStructuredSpec(readExisting(relPath), relPath), "transform");
    }
  }

  for (const directory of ["decisions", "reviews", "tasks"]) {
    assertMigrationDirectory(path.join(target, directory));
  }
  writeOutput(
    "decisions/README.md",
    migrationChildIndex("decisions", [
      ["DR-001-migration-provenance.md", "decision-record", "frozen", "001", "Archived legacy artifact provenance."]
    ]),
    "create"
  );
  writeOutput("decisions/DR-001-migration-provenance.md", migrationProvenance(task, legacySources), "create");
  writeOutput("reviews/README.md", migrationChildIndex("reviews", []), "create");
  writeOutput("tasks/README.md", migrationChildIndex("tasks", []), "create");
  return outputs;
}

function assertMigrationDirectory(directoryPath) {
  if (!fs.existsSync(directoryPath)) {
    return;
  }
  const stat = fs.lstatSync(directoryPath);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error(`migration path must be a directory: ${directoryPath}`);
  }
  for (const entry of fs.readdirSync(directoryPath, { withFileTypes: true })) {
    const child = path.join(directoryPath, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`migration path must not be a symlink: ${child}`);
    }
    if (entry.isDirectory()) {
      assertMigrationDirectory(child);
    }
  }
}

function applyMigration(repoRoot, task, plan) {
  if (plan.already_migrated) {
    return { ...plan, mode: "applied" };
  }

  const target = changeDir(repoRoot, task);
  const outputs = buildMigrationOutputs(repoRoot, target, task, plan.legacy_sources);
  for (const [relPath, output] of outputs) {
    const destination = path.join(target, relPath);
    const state = migrationFileState(destination);
    if (output.mode === "create" && state === "present" && !fs.readFileSync(destination).equals(output.bytes)) {
      throw new Error(`migration generated file conflicts with existing content: ${relPath}`);
    }
  }

  for (const source of plan.legacy_sources) {
    const sourcePath = path.join(target, source.path);
    const archivePath = path.join(repoRoot, source.archive_path);
    const bytes = source.source_state === "present" ? fs.readFileSync(sourcePath) : fs.readFileSync(archivePath);
    installMissingOrEqual(archivePath, bytes);
  }
  for (const [relPath, output] of outputs) {
    const destination = path.join(target, relPath);
    if (output.mode === "transform") {
      writeAtomic(destination, output.bytes);
    } else {
      installMissingOrEqual(destination, output.bytes);
    }
  }
  for (const source of plan.legacy_sources) {
    if (source.source_state === "absent") {
      continue;
    }
    const sourcePath = path.join(target, source.path);
    const archivePath = path.join(repoRoot, source.archive_path);
    if (!fs.readFileSync(sourcePath).equals(fs.readFileSync(archivePath))) {
      throw new Error(`legacy source changed before removal: ${source.path}`);
    }
    fs.unlinkSync(sourcePath);
  }
  return { ...plan, mode: "applied" };
}

function installMissingOrEqual(filePath, bytes) {
  const state = migrationFileState(filePath);
  if (state === "absent") {
    writeAtomic(filePath, bytes);
    return;
  }
  if (!fs.readFileSync(filePath).equals(bytes)) {
    throw new Error(`migration destination conflicts with existing content: ${filePath}`);
  }
}

function ensureFrontMatter(text, artifact, tags, description) {
  if (/^---\n[\s\S]*?\n---\n/.test(text)) {
    return text;
  }
  return `${frontMatter(artifact, "draft", tags, description)}${text}`;
}

function ensureTaskTagRegistry(text) {
  if (/^## Task Tag Registry\s*$/m.test(text)) {
    return text.endsWith("\n") ? text : `${text}\n`;
  }
  const suffix = text.endsWith("\n") ? "" : "\n";
  return `${text}${suffix}\n## Task Tag Registry\n\n| tag | description |\n|---|---|\n| \`migration-history\` | Archived legacy artifact provenance. |\n`;
}

function ensureMigrationStatus(text, task) {
  const status = [
    "<!-- harness-migration-status:start -->",
    "## Migration Status",
    "",
    "- Workspace mode: `structured`, established by direct legacy file migration.",
    "- Provenance: `decisions/DR-001-migration-provenance.md`.",
    `- Historical legacy evidence: \`.changes/archive/${task}/legacy/\`.`,
    "<!-- harness-migration-status:end -->",
    ""
  ].join("\n");
  const marker = /<!-- harness-migration-status:start -->[\s\S]*?<!-- harness-migration-status:end -->\n?/;
  if (marker.test(text)) {
    return text.replace(marker, status);
  }
  return `${text.endsWith("\n") ? text : `${text}\n`}\n${status}`;
}

function ensureStructuredSpec(text, relPath) {
  const withMetadata = ensureFrontMatter(text, "delta-spec", ["workflow", "migration"], `Migrated legacy specification ${relPath}.`);
  const frontMatterMatch = withMetadata.match(/^---\n[\s\S]*?\n---\n/);
  const metadata = frontMatterMatch?.[0] ?? "";
  const body = withMetadata.slice(metadata.length);
  const prefix = [];
  if (!body.includes("## Purpose")) {
    prefix.push("## Purpose\n\nMigrated legacy specification; refine its contract before implementation.\n");
  }
  if (!body.includes("## Traceability")) {
    prefix.push(`## Traceability\n\n- Migration source: ${relPath}\n`);
  }
  return `${metadata}${prefix.length > 0 ? `${prefix.join("\n")}\n` : ""}${body}`;
}

function migrationChildIndex(directory, rows) {
  const contract = CHANGE_CHILD_DIRECTORIES[directory];
  const title = directory.replace("-", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  const header = `| ${contract.columns.join(" | ")} |`;
  const divider = `|${contract.columns.map(() => "---").join("|")}|`;
  const entries = rows.map((row) => `| ${row.join(" | ")} |`);
  return `${frontMatter(contract.indexArtifact, "draft", defaultTagsForArtifact(contract.indexArtifact), `${title} index.`)}# ${title}\n\n## Responsibility\n\nThis directory indexes ${directory} child documents.\n\n## Child Index\n\n${header}\n${divider}\n${entries.join("\n")}${entries.length > 0 ? "\n" : ""}`;
}

function migrationProvenance(task, legacySources) {
  const rows = legacySources.map(
    (entry) => `| \`${entry.path}\` | \`${entry.archive_path}\` |`
  );
  return `${frontMatter("decision-record", "frozen", ["decision", "migration"], "Archived legacy artifact provenance.")}# Migration Provenance\n\n## Context\n\nThe legacy workspace was converted by archiving its top-level history and creating the structured workspace layout.\n\n## Decision\n\n- Change ID: \`${task}\`\n- Archive root: \`.changes/archive/${task}/legacy/\`\n- Current structured indexes do not reinterpret archived review decisions.\n\n## Archived Legacy Evidence\n\n| Source | Archive Path |\n|---|---|\n${rows.join("\n")}\n\n## Consequences\n\n- Historical references resolve to the same-change archive path.\n- New review work must use the structured review directory and its index.\n`;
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

export function writeFilesAtomicallyWithRollback(plannedWrites, newlyCreatedDirs = []) {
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

function changeDir(repoRoot, task) {
  return path.join(repoRoot, ".changes", task);
}

// ---- Derived work ledger -------------------------------------------------

const LEDGER_TEMPLATE = [
  "| work | outcome | owner | status | next action | depends on | evidence | change | updated |",
  "|---|---|---|---|---|---|---|---|---|"
].join("\n");

function ledgerFile(target) {
  // Objectives may be plan-only workspaces, where the ledger lives in plan.md.
  const requirements = path.join(target, "requirements.md");
  if (fs.existsSync(requirements)) return requirements;
  const plan = path.join(target, "plan.md");
  if (fs.existsSync(plan)) return plan;
  return requirements;
}

function ensureLedgerSection(text) {
  let next = text;
  if (!/^derived_work:/m.test(next.split("\n---")[0] ?? "")) {
    next = next.replace(/^---\n([\s\S]*?)\n---/, (match, body) => `---\n${body}\nderived_work: v1\n---`);
  }
  if (!next.split("\n").some((line) => line.trim() === "## Derived Work")) {
    next = `${next.trimEnd()}\n\n## Derived Work\n\n${LEDGER_TEMPLATE}\n`;
  } else if (!next.includes("| work | outcome |")) {
    next = next.replace(/^## Derived Work\s*$/m, `## Derived Work\n\n${LEDGER_TEMPLATE}\n`);
  }
  return next;
}

function localDate(now = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function trimmed(value) {
  if (value === undefined || value === null) return value;
  return String(value).trim();
}

function ledgerRow(values) {
  const cells = [
    values.work,
    trimmed(values.outcome) ?? "-",
    trimmed(values.owner) ?? "-",
    trimmed(values.status) ?? "open",
    trimmed(values.nextAction) ?? "-",
    trimmed(values.dependsOn) ?? "-",
    trimmed(values.evidence) ?? "-",
    trimmed(values.change) ?? "-",
    trimmed(values.updated) ?? localDate()
  ];
  for (const cell of cells) {
    if (/[\n|]/.test(String(cell))) {
      throw new Error(`ledger cells must be single line and must not contain '|': ${cell}`);
    }
  }
  return `| ${cells.join(" | ")} |`;
}

function readLedgerRows(filePath) {
  const text = readText(filePath);
  const lines = markdownTableLinesAfterHeading(text, "Derived Work");
  if (lines.length < 2) return [];
  return parseMarkdownTable(lines);
}

function commandWork(target, action, args, repoRoot) {
  const filePath = ledgerFile(target);
  if (!fs.existsSync(filePath)) {
    process.stderr.write(`ERROR: objective requirements not found: ${filePath}\n`);
    return 1;
  }
  const text = readText(filePath);

  if (action === "list") {
    const rows = readLedgerRows(filePath);
    if (args.flags.has("json")) {
      printJson({ file: filePath, rows });
      return 0;
    }
    for (const row of rows) {
      process.stdout.write(`${row.work}\t${row.status}\t${row.owner}\t${row["next action"]}\n`);
    }
    return 0;
  }

  if (action === "add" || action === "update") {
    const policy = ledgerPolicyFor(repoRoot);
    const columns = policy?.columns ?? ["work", "outcome", "owner", "status", "next action", "depends on", "evidence", "change", "updated"];
    const existing = readLedgerRows(filePath);
    const requestedId = args.values.get("id");
    const numbers = existing
      .map((row) => /^W-(\d+)$/.exec(row.work ?? ""))
      .filter(Boolean)
      .map((match) => Number(match[1]));
    const nextId = `W-${String(Math.max(0, ...numbers) + 1).padStart(2, "0")}`;
    const workId = requestedId ?? (action === "add" ? nextId : null);
    if (!workId) {
      process.stderr.write("ERROR: work update requires --id\n");
      return 2;
    }
    const current = existing.find((row) => row.work === workId) ?? {};
    if (action === "add" && existing.some((row) => row.work === workId)) {
      process.stderr.write(`ERROR: work id already exists: ${workId}; use update\n`);
      return 2;
    }
    if (action === "update" && existing.length > 0 && existing.findIndex((row) => row.work === workId) === -1) {
      process.stderr.write(`ERROR: unknown work id: ${workId}\n`);
      return 2;
    }
    const merged = {
      work: workId,
      outcome: trimmed(args.values.get("outcome")) || current.outcome,
      owner: trimmed(args.values.get("owner")) || current.owner,
      status: trimmed(args.values.get("status")) || current.status || "open",
      nextAction: trimmed(args.values.get("next-action")) || current["next action"],
      dependsOn: trimmed(args.values.get("depends-on")) || current["depends on"],
      evidence: trimmed(args.values.get("evidence")) || current.evidence,
      change: trimmed(args.values.get("change")) || current.change,
      updated: trimmed(args.values.get("updated")) || localDate()
    };
    for (const key of ["outcome", "owner"]) {
      if (!merged[key] || merged[key] === "-") {
        process.stderr.write(`ERROR: work ${workId} requires --${key}\n`);
        return 2;
      }
    }
    if (["open", "blocked", "waiting-human"].includes(merged.status) && (!merged.nextAction || merged.nextAction === "-")) {
      process.stderr.write(`ERROR: work ${workId} is ${merged.status} and requires --next-action\n`);
      return 2;
    }
    let row;
    try {
      row = ledgerRow(merged);
    } catch (error) {
      process.stderr.write(`ERROR: ${error.message}\n`);
      return 2;
    }
    const next = ensureLedgerSection(text);
    const result = upsertMarkdownTableRowAfterHeading(next, "Derived Work", columns, row, (cells) => cells[0] === workId);
    if (!result.created && !result.updated) {
      process.stdout.write(`${filePath}\tunchanged\n`);
      return 0;
    }
    writeText(filePath, ensureLedgerSection(result.text));
    process.stdout.write(`${filePath}\t${result.created ? "created" : "updated"}\t${workId}\n`);
    return 0;
  }

  process.stderr.write("ERROR: work requires add, update, or list\n");
  return 2;
}

function ledgerPolicyFor(repoRoot) {
  // The overlay may customise the ledger columns; fall back to the package
  // policy when the repository does not declare one.
  try {
    const schema = changeSchema(repoRoot);
    const base = packageSchema().derived_work ?? null;
    const override = schema?.derived_work;
    if (!base && !override) return null;
    return { ...(base ?? {}), ...(override ?? {}) };
  } catch {
    return null;
  }
}
