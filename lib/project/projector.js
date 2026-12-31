import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hasFlag, parseArgs, printJson } from "../cli/args.js";
import { loadManifest, validateManifest } from "../manifest/validate.js";
import { restoreTargetSnapshot, snapshotTarget } from "./backup.js";
import { compileProjectionOperations } from "./operations.js";
import {
  emptyProjectionState,
  normalizeProjectionState,
  projectionOperationId,
  serializeProjectionState
} from "./projection-state.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SHARED_KINDS = new Set(["rules", "templates"]);
const CONTENT_ALIASES = new Map([["subagents", "agents"]]);
const VALID_CONTENT_KINDS = ["rules", "templates", "skills", "agents"];
const VALID_CONTENT_SET = new Set(VALID_CONTENT_KINDS);
const VALID_SCOPES = new Set(["project", "global"]);
const VALID_MODES = new Set(["copy", "symlink"]);
const VALID_CONFLICTS = new Set(["error", "skip", "overwrite", "backup"]);
const GLOBAL_PRUNE_ALLOWED_PREFIXES = [
  ".agents",
  ".codex",
  ".claude",
  path.join(".config", "opencode"),
  ".omp",
  ".pi",
  ".zcode"
];
const PRESERVED_AGENT_CLIENTS = new Set(["codex", "pi", "omp"]);
const PI_CORE_KEYS = new Set(["name", "description", "tools"]);
const PI_ALLOWED_OVERRIDE_KEYS = new Set(["model", "thinking", "prompt_mode"]);
const OMP_CORE_KEYS = new Set(["name", "description", "tools"]);
const OMP_ALLOWED_OVERRIDE_KEYS = new Set([
  "model",
  "thinkingLevel",
  "advisor",
  "prewalk",
  "spawns",
  "mcp",
  "autoloadSkills",
  "skills",
  "memory",
  "blocking",
  "readSummarize"
]);
const GIT_EXCLUDE_START = "# >>> agent-harness-core projection (managed)";
const GIT_EXCLUDE_END = "# <<< agent-harness-core projection (managed)";
const NON_ROLLUP_PREFIXES = new Set([".changes"]);
const MANAGED_GIT_EXCLUDE_PREFIXES = [
  "/.agents/",
  "/.codex/",
  "/.pi/",
  "/.omp/",
  "/.rules/",
  "/.changes/templates/",
  "/.harness/"
];
const DEFAULT_STAGING_FILE_MODE = 0o600;
const DEFAULT_STAGING_DIRECTORY_MODE = 0o700;

class ProjectionTransactionError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "ProjectionTransactionError";
    this.code = code;
    this.details = details;
  }
}

export function runHarnessProject(argv) {
  const args = parseArgs(argv);
  if (hasFlag(args, "help")) {
    process.stdout.write(helpText());
    return 0;
  }

  const configResult = loadConfig(args.values.get("config"));
  if (configResult.error) {
    emitUsageError(args, configResult.error);
    return 2;
  }
  const config = configResult.config ?? {};
  const cliTarget = args.values.get("target");
  const configTarget = config.target;
  if (cliTarget && configTarget && path.resolve(cliTarget) !== path.resolve(configTarget) && !hasFlag(args, "allow-config-target-override")) {
    emitUsageError(args, "--target conflicts with config target; pass --allow-config-target-override to use CLI target");
    return 2;
  }
  const target = cliTarget ?? configTarget;
  if (!target) {
    emitUsageError(args, "harness-project requires --target <path>");
    return 2;
  }

  const { manifest } = loadManifest(packageRoot);
  const manifestValidation = validateManifest(manifest, { packageRoot });
  if (!manifestValidation.ok) {
    emitProjectResult(args, {
      command: "harness-project",
      ok: false,
      action: "manifest",
      errors: manifestValidation.errors,
      warnings: manifestValidation.warnings,
      records: []
    });
    return 1;
  }

  const resolved = resolveOptions(args, config, manifest, target);
  if (resolved.error) {
    emitUsageError(args, resolved.error);
    return 2;
  }
  const options = resolved.options;
  const plan = buildProjectionPlan(manifest, options);
  let result;
  if (hasFlag(args, "dry-run")) {
    result = dryRunProjection(plan, options, manifest);
  } else if (hasFlag(args, "verify")) {
    result = verifyProjection(plan, options, null, manifest);
  } else {
    result = applyProjection(plan, options, manifest);
  }

  emitProjectResult(args, result);
  return result.errors.length > 0 ? 1 : 0;
}

export function buildProjectionPlan(manifest, options) {
  const records = [];
  const assets = manifest.assets ?? {};
  for (const kind of options.content) {
    const assetKind = CONTENT_ALIASES.get(kind) ?? kind;
    const items = assetKind === "skills"
      ? [...(assets[assetKind] ?? []), ...(options.packSkills ?? [])]
      : (assets[assetKind] ?? []);
    if (SHARED_KINDS.has(assetKind)) {
      for (const asset of items) {
        if (!assetMatchesClients(asset, options.clients)) {
          continue;
        }
        if (!sharedAssetAppliesToTarget(asset, options)) {
          continue;
        }
        const targetTemplate = asset.target ?? defaultSharedTarget(assetKind, asset);
        records.push(recordFor(assetKind, asset, "shared", targetTemplate, options));
      }
      continue;
    }
    for (const asset of items) {
      if (assetKind === "skills" && !skillMatchesSelection(asset, options)) {
        continue;
      }
      for (const client of options.clients) {
        if (!asset.clients?.includes(client)) {
          continue;
        }
        const clientDescriptor = manifest.clients?.[client];
        if (assetKind === "agents" && clientDescriptor?.capabilities?.subagents === false) {
          continue;
        }
        const templates = clientDescriptor?.targets?.[options.scope]?.[assetKind] ?? [];
        if (templates.length === 0) {
          const sourceRoot = asset.packRoot ?? packageRoot;
          records.push({
            asset_id: asset.id,
            content_kind: assetKind,
            client,
            source_pack: asset.sourcePack ?? null,
            source: path.join(sourceRoot, asset.source),
            target: null,
            status: "unsupported",
            diagnostic: `client ${client} has no ${options.scope}.${assetKind} target template`
          });
          continue;
        }
        for (const targetTemplate of templates) {
          records.push(recordFor(assetKind, asset, client, targetTemplate, options));
        }
      }
      if (assetKind === "agents" && assetMatchesClients(asset, options.clients)) {
        const sharedAgent = manifest.sharedTargets?.agents;
        const sharedTemplate = sharedAgent?.[options.scope];
        if (typeof sharedTemplate === "string" && sharedTemplate.length > 0) {
          records.push(
            recordFor("agents", asset, "shared", sharedTemplate, options, {
              strategy: sharedAgent.strategy ?? "materialize-copy",
              renderer: null
            })
          );
        }
      }
    }
  }
  return records;
}

function recordFor(kind, asset, client, targetTemplate, options, overrides = {}) {
  const rendered = renderTemplate(targetTemplate, asset, client);
  const target = resolveTargetPath(rendered, options.targetRoot);
  const sourceRoot = asset.packRoot ?? packageRoot;
  const source = path.join(sourceRoot, asset.source);
  const confinementRoot = rendered.startsWith("~/")
    ? path.resolve(os.homedir())
    : path.resolve(options.targetRoot);
  const record = {
    package: "@catwithoutear/agent-harness-core",
    version: options.version,
    asset_id: asset.id,
    runtime_name: asset.runtimeName ?? asset.id,
    content_kind: kind,
    client,
    scope: options.scope,
    source_pack: asset.sourcePack ?? null,
    source,
    target,
    mode: options.mode,
    strategy: overrides.strategy,
    renderer: overrides.renderer,
    description: asset.description,
    writable: typeof asset.writable === "boolean" ? asset.writable : undefined,
    confinementRoot,
    status: "planned"
  };
  return record;
}

function preflightProjectionConfinement(operations, options, io = fs, { skipPreservedLeaf = false } = {}) {
  const checks = [{
    target: projectionStatePath(options.targetRoot),
    root: path.resolve(options.targetRoot),
    allowLeafSymlink: false
  }];
  for (const item of operations) {
    if (!item?.target) {
      continue;
    }
    const root = item.confinementRoot ?? confinementRootForTarget(item.target, options);
    const allowLeafSymlink =
      item.mode === "symlink" ||
      (skipPreservedLeaf && isPreservedAgentOperation(item));
    checks.push({
      target: item.target,
      root,
      allowLeafSymlink
    });
  }
  const seen = new Set();
  for (const { target, root, allowLeafSymlink } of checks) {
    const key = `${root}\0${target}\0${allowLeafSymlink}`;
    if (seen.has(key)) continue;
    seen.add(key);
    assertProjectionConfinement(target, root, io, { allowLeafSymlink });
  }
}

function confinementRootForTarget(target, options) {
  const absTarget = path.resolve(target);
  const absRoot = path.resolve(options.targetRoot);
  if (isWithinRoot(absTarget, absRoot)) {
    return absRoot;
  }
  return path.resolve(os.homedir());
}

function assertProjectionConfinement(target, root, io = fs, { allowLeafSymlink = false } = {}) {
  const absoluteTarget = path.resolve(target);
  const absoluteRoot = path.resolve(root);
  const relative = path.relative(absoluteRoot, absoluteTarget);
  if (
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw projectionConfinementError(target, "path escapes projection root");
  }

  const components = relative ? relative.split(path.sep) : [];
  let current = absoluteRoot;
  for (let index = -1; index < components.length; index += 1) {
    if (index >= 0) {
      current = path.join(current, components[index]);
    }
    const isLeaf = index === components.length - 1;
    let stat;
    try {
      stat = io.lstatSync(current);
    } catch (error) {
      if (error?.code === "ENOENT") {
        return;
      }
      if (error?.code === "ENOTDIR") {
        throw projectionConfinementError(target, "path component is not a directory");
      }
      throw projectionConfinementError(target, "path cannot be inspected");
    }
    if (stat.isSymbolicLink()) {
      if (!(isLeaf && allowLeafSymlink)) {
        throw projectionConfinementError(target, "path contains a symbolic link");
      }
    }
    if (!isLeaf && !stat.isDirectory()) {
      throw projectionConfinementError(target, "path component is not a directory");
    }
  }
}

function projectionConfinementError(target, reason) {
  return new ProjectionTransactionError(
    "projection-target-confinement",
    `${target}: projection target is not confined (${reason})`,
    { target }
  );
}

function dryRunProjection(plan, options, manifest) {
  const warnings = [];
  addPackSelectionWarnings(options, warnings);
  try {
    const stateResult = readState(options.targetRoot, options, fs);
    if (stateResult.error) {
      return projectionFailure("dry-run", options, plan, stateResult.error, warnings);
    }
    const operations = compileProjectionOperations(plan, stateResult.state, manifest, options);
    const selected = operations.selectedOperations ?? operations;
    const retiredOperations = operations.retiredOperations ?? [];
    preflightPreservedAgentOperations(selected, fs);
    const retired = [];
    for (const operation of retiredOperations) {
      const classification = classifyRetiredOperation(operation, options, fs);
      if (classification.eligible) {
        retired.push({
          target: operation.target,
          action: "auto_prune",
          reason: classification.reason
        });
      } else if (classification.exists === false) {
        retired.push({
          target: operation.target,
          action: "detached_absent",
          reason: classification.reason
        });
      } else {
        retired.push({
          target: operation.target,
          action: "manual_cleanup_required",
          reason: classification.reason
        });
        warnings.push(`manual_cleanup_required: ${operation.target} (${classification.reason})`);
      }
    }
    const errors = [];
    const gitExclude = planGitExclude(operations, options, fs, errors);
    return {
      command: "harness-project",
      ok: errors.length === 0,
      action: "dry-run",
      target: options.targetRoot,
      scope: options.scope,
      mode: options.mode,
      conflict: options.conflict,
      summary: summarizePlan(plan, selected),
      records: [...selected.map((operation) => operationResult(operation, "planned")), ...unsupportedRecords(plan, warnings)],
      retired,
      gitExclude,
      errors,
      warnings
    };
  } catch (error) {
    return projectionFailure("dry-run", options, plan, error, warnings);
  }
}

function preflightPreservedAgentOperations(operations, io) {
  for (const operation of operations.filter(isPreservedAgentOperation)) {
    renderManagedContent(operationRepresentative(operation), io);
  }
}

function applyProjection(plan, options, manifest) {
  return applyProjectionTransaction(plan, options, manifest);
}

/**
 * Apply a projection through one target/state transaction, followed by narrow
 * safe post-commit retirement cleanup for the active scope. `fsOverrides` is an
 * internal test seam.
 */
export function applyProjectionTransaction(plan, options, manifest, fsOverrides = null) {
  const io = fsOverrides ? { ...fs, ...fsOverrides } : fs;
  const warnings = [];
  addPackSelectionWarnings(options, warnings);
  try {
    preflightProjectionConfinement(plan, options, io, { skipPreservedLeaf: true });
  } catch (error) {
    return projectionFailure("project", options, plan, error, warnings);
  }
  const stateResult = readState(options.targetRoot, options, io);
  if (stateResult.error) {
    return projectionFailure("project", options, plan, stateResult.error, warnings);
  }

  let preparedPlan;
  try {
    preparedPlan = prepareProjection(plan, options, stateResult.state, io, manifest);
  } catch (error) {
    return projectionFailure("project", options, plan, error, warnings);
  }
  const selected = preparedPlan.operations;
  const errors = [...preparedPlan.errors];
  if (errors.length > 0) {
    return projectionResult(
      "project",
      options,
      plan,
      selected,
      preparedPlan.records,
      errors,
      [...warnings, ...preparedPlan.warnings]
    );
  }

  try {
    preflightProjectionConfinement(selected, options, io, { skipPreservedLeaf: false });
  } catch (error) {
    return projectionFailure("project", options, plan, error, warnings);
  }

  const gitExcludePreflight = preflightGitExclude(options, io);
  if (!gitExcludePreflight.ok) {
    return projectionResult(
      "project",
      options,
      plan,
      selected,
      preparedPlan.records,
      [gitExcludePreflight.error],
      [...warnings, ...preparedPlan.warnings],
      [],
      { state: "malformed", path: gitExcludePreflight.ctx.excludePath, entries: [] }
    );
  }

  // Keep retiredOperations in the committed state during the write transaction
  // so that any crash or failure during post-commit cleanup leaves them visible
  // to --verify and retryable on the next run.
  const intermediateState = buildFinalState(
    stateResult.state,
    preparedPlan,
    preparedPlan.retiredOperations
  );
  let serializedIntermediate;
  try {
    serializedIntermediate = serializeProjectionState(intermediateState);
  } catch (error) {
    return projectionFailure("project", options, plan, error, warnings);
  }

  const transaction = {
    operations: preparedPlan.stagedOperations,
    confinementRoot: path.resolve(options.targetRoot),
    state: {
      target: projectionStatePath(options.targetRoot),
      desiredText: serializedIntermediate,
      desiredHash: sha256(serializedIntermediate),
      sourceHash: null
    }
  };
  const transactionResult = commitProjectionTransaction(transaction, io);
  const transactionRecords = applyTransactionRecordStatuses(
    preparedPlan.records,
    transactionResult.recordStatuses
  );
  if (!transactionResult.ok) {
    return projectionResult(
      "project",
      options,
      plan,
      selected,
      transactionRecords,
      [transactionFailureMessage(transactionResult.error)],
      [...warnings, ...preparedPlan.warnings]
    );
  }

  const postCommit = runPostCommitRetirement(preparedPlan.retiredOperations, options, io);
  const allWarnings = [...warnings, ...preparedPlan.warnings, ...postCommit.warnings];
  const allErrors = [...postCommit.errors];
  let resultingOperations = intermediateState.operations;

  if (preparedPlan.retiredOperations.length > 0) {
    const finalizedState = buildFinalState(
      stateResult.state,
      preparedPlan,
      postCommit.failedOperations
    );
    try {
      const serializedFinal = serializeProjectionState(finalizedState);
      const finalizeResult = commitProjectionTransaction(
        {
          operations: [],
          confinementRoot: path.resolve(options.targetRoot),
          state: {
            target: projectionStatePath(options.targetRoot),
            desiredText: serializedFinal,
            desiredHash: sha256(serializedFinal),
            sourceHash: null
          }
        },
        io
      );
      if (finalizeResult.ok) {
        resultingOperations = finalizedState.operations;
      } else {
        allErrors.push(transactionFailureMessage(finalizeResult.error));
      }
    } catch (error) {
      allErrors.push(transactionFailureMessage(error));
    }
  }

  const gitExclude = syncGitExclude(resultingOperations, options, io, allErrors);

  return projectionResult(
    "project",
    options,
    plan,
    selected,
    transactionRecords,
    allErrors,
    allWarnings,
    postCommit.retired,
    gitExclude
  );
}

function prepareProjection(plan, options, priorState, io, manifest = null) {
  const errors = [];
  const warnings = [];
  const stagedOperations = [];
  const operations = [];
  const records = [];
  const skippedTargets = new Set();

  const compiled = compileProjectionOperations(plan, priorState, manifest, options);
  const selected = compiled.selectedOperations ?? compiled;
  const retainedOperations = compiled.retainedOperations ?? [];
  const retiredOperations = compiled.retiredOperations ?? [];

  for (const operation of selected) {
    const prepared = prepareMaterializedOperation(operation, priorState, options, io);
    if (prepared.error) {
      errors.push(prepared.error);
      continue;
    }
    operations.push(prepared.operation);
    if (prepared.conflict && options.conflict === "error") {
      errors.push(`${operation.target}: existing unmanaged or modified target`);
      records.push(operationResult(operation, "planned"));
      continue;
    }
    if (prepared.conflict && options.conflict === "skip") {
      skippedTargets.add(operation.target);
      records.push(operationResult(operation, "skipped"));
      continue;
    }
    stagedOperations.push(prepared.descriptor);
    records.push(operationResult(prepared.operation, "planned", prepared.sourceHash, prepared.desiredHash));
  }

  return {
    operations: operations.sort(compareOperations),
    stagedOperations: stagedOperations.sort(compareStagedOperations),
    retainedOperations,
    retiredOperations,
    skippedTargets,
    records,
    errors,
    warnings,
    version: options.version
  };
}

function prepareMaterializedOperation(operation, priorState, options, io) {
  const source = operation.sources[0]?.path;
  if (!source || !pathExists(source, io)) {
    return { error: `${operation.asset_id}: source missing: ${source}` };
  }
  let rendered = null;
  let sourceHash;
  let desiredHash;
  try {
    rendered = operation.mode === "render"
      ? renderManagedContent(operationRepresentative(operation), io)
      : null;
    sourceHash = hashPath(source, io);
    desiredHash = operation.mode === "symlink"
      ? null
      : rendered !== null
        ? managedRenderedHash(operation, rendered)
        : sourceHash;
  } catch (error) {
    return { error: `${operation.target}: cannot prepare projection: ${safeErrorMessage(error)}` };
  }
  const plannedOperation = {
    ...operation,
    sources: [{ path: source, hash: sourceHash }],
    desired_hash: desiredHash
  };
  const conflict = classifyConflict(plannedOperation, priorState, options, io);
  const confinementRoot = operation.confinementRoot ?? confinementRootForTarget(plannedOperation.target, options);
  return {
    operation: plannedOperation,
    conflict,
    sourceHash,
    desiredHash,
    descriptor: {
      operation: plannedOperation,
      desiredText: rendered,
      desiredSource: rendered === null && operation.mode !== "symlink" ? source : null,
      desiredKind: operation.mode === "symlink"
        ? "symlink"
        : rendered !== null
          ? "file"
          : sourceKind(source, io),
      preserveBackup: conflict && options.conflict === "backup",
      sourceHash,
      desiredHash,
      target: plannedOperation.target,
      confinementRoot,
      allowLeafSymlink: operation.mode === "symlink"
    }
  };
}

function runPostCommitRetirement(retiredOperations, options, io) {
  const retired = [];
  const warnings = [];
  const errors = [];
  const failedOperations = [];

  for (const operation of retiredOperations) {
    const classification = classifyRetiredOperation(operation, options, io);
    if (!classification.eligible) {
      if (classification.exists === false) {
        retired.push({
          target: operation.target,
          action: "detached_absent",
          reason: classification.reason
        });
      } else {
        retired.push({
          target: operation.target,
          action: "manual_cleanup_required",
          reason: classification.reason
        });
        warnings.push(`manual_cleanup_required: ${operation.target} (${classification.reason})`);
      }
      continue;
    }

    try {
      const snapshot = snapshotTarget(operation.target, { move: false });
      removeTarget(operation.target, io);
      retired.push({
        target: operation.target,
        action: "pruned",
        reason: classification.reason,
        backup: snapshot.saved
      });
    } catch (error) {
      const message = safeErrorMessage(error);
      failedOperations.push(operation);
      retired.push({
        target: operation.target,
        action: "prune_failed",
        reason: message
      });
      errors.push(`post-commit-prune-failed: ${operation.target}: ${message}`);
    }
  }

  return { retired, warnings, errors, failedOperations };
}

function classifyRetiredOperation(operation, options, io) {
  if (operation.strategy === "json-merge" || operation.mode === "json-merge") {
    return { eligible: false, exists: pathExists(operation.target, io), reason: "json_merge_protected" };
  }
  if (operation.mode === "symlink") {
    return { eligible: false, exists: pathExists(operation.target, io), reason: "symlink_protected" };
  }
  const root = retiredConfinementRoot(operation, options);
  if (!root) {
    return { eligible: false, exists: pathExists(operation.target, io), reason: "outside_allowed_prefix" };
  }
  try {
    assertProjectionConfinement(operation.target, root, io, { allowLeafSymlink: false });
  } catch {
    return { eligible: false, exists: pathExists(operation.target, io), reason: "confinement_failed" };
  }
  if (!pathExists(operation.target, io)) {
    return { eligible: false, exists: false, reason: "already_absent" };
  }
  const treeCheck = inspectTreeForSafePrune(operation.target, io);
  if (!treeCheck.safe) {
    return { eligible: false, exists: true, reason: treeCheck.reason };
  }
  if (typeof operation.desired_hash !== "string" || operation.desired_hash.length === 0) {
    return { eligible: false, exists: true, reason: "missing_desired_hash" };
  }
  let actualHash;
  try {
    actualHash = hashPath(operation.target, io);
  } catch {
    return { eligible: false, exists: true, reason: "hash_read_failed" };
  }
  if (actualHash !== operation.desired_hash) {
    return { eligible: false, exists: true, reason: "modified_on_disk" };
  }
  return { eligible: true, exists: true, reason: "unmodified_retired_asset" };
}

function retiredConfinementRoot(operation, options) {
  const absTarget = path.resolve(operation.target);
  const absProjectRoot = path.resolve(options.targetRoot);
  if (options.scope === "project") {
    return isStrictProperDescendant(absTarget, absProjectRoot) ? absProjectRoot : null;
  }
  const home = path.resolve(os.homedir());
  if (isStrictProperDescendant(absTarget, home)) {
    const allowedPrefix = GLOBAL_PRUNE_ALLOWED_PREFIXES.some((prefix) =>
      isStrictProperDescendant(absTarget, path.join(home, prefix))
    );
    if (allowedPrefix) {
      return home;
    }
  }
  if (
    operation.consumers?.every((consumer) => consumer.client === "shared") &&
    isStrictProperDescendant(absTarget, absProjectRoot)
  ) {
    return absProjectRoot;
  }
  return null;
}

function inspectTreeForSafePrune(target, io) {
  let stat;
  try {
    stat = io.lstatSync(target);
  } catch {
    return { safe: false, reason: "unreadable_target" };
  }
  if (stat.isSymbolicLink()) {
    return { safe: false, reason: "symlink_protected" };
  }
  if (stat.isFile()) {
    return { safe: true };
  }
  if (!stat.isDirectory()) {
    return { safe: false, reason: "non_regular_target" };
  }
  for (const entry of io.readdirSync(target, { withFileTypes: true })) {
    const child = path.join(target, entry.name);
    let childStat;
    try {
      childStat = io.lstatSync(child);
    } catch {
      return { safe: false, reason: "unreadable_nested_entry" };
    }
    if (childStat.isSymbolicLink()) {
      return { safe: false, reason: "nested_symlink_protected" };
    }
    if (childStat.isDirectory()) {
      const nested = inspectTreeForSafePrune(child, io);
      if (!nested.safe) {
        return nested;
      }
    } else if (!childStat.isFile()) {
      return { safe: false, reason: "non_regular_nested_entry" };
    }
  }
  return { safe: true };
}

function isWithinRoot(target, root) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function isStrictProperDescendant(target, root) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return Boolean(relative) && relative !== "." && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function verifyProjection(plan, options, fsOverrides = null, manifest = null) {
  const io = fsOverrides ? { ...fs, ...fsOverrides } : fs;
  const warnings = [];
  addPackSelectionWarnings(options, warnings);
  try {
    assertProjectionConfinement(
      projectionStatePath(options.targetRoot),
      path.resolve(options.targetRoot),
      io,
      { allowLeafSymlink: false }
    );
  } catch (error) {
    return projectionFailure("verify", options, plan, error, warnings);
  }
  const stateResult = readState(options.targetRoot, options, io);
  if (stateResult.error) {
    return projectionFailure("verify", options, plan, stateResult.error, warnings);
  }
  const state = stateResult.state;
  let compiled;
  try {
    compiled = compileProjectionOperations(plan, state, manifest, options);
  } catch (error) {
    return projectionFailure("verify", options, plan, error, warnings);
  }
  const selected = compiled.selectedOperations ?? compiled;
  const retiredOperations = compiled.retiredOperations ?? [];
  try {
    preflightPreservedAgentOperations(selected, io);
  } catch (error) {
    return projectionFailure("verify", options, plan, error, warnings);
  }
  const errors = [];
  const records = [];
  for (const operation of selected) {
    verifyMaterializedOperation(operation, state, options, io, errors, records, warnings);
  }
  for (const retiredOp of retiredOperations) {
    errors.push(`retired_orphan_present: ${retiredOp.target}`);
  }
  const gitExclude = verifyGitExclude(state.operations, options, io, errors);

  records.push(...unsupportedRecords(plan, warnings));
  return projectionResult("verify", options, plan, selected, records, errors, warnings, [], gitExclude);
}

function verifyMaterializedOperation(operation, state, options, io, errors, records, warnings = []) {
  const representative = operationRepresentative(operation);
  const confinementRoot = operation.confinementRoot ?? confinementRootForTarget(operation.target, options);
  try {
    assertProjectionConfinement(operation.target, confinementRoot, io, {
      allowLeafSymlink: operation.mode === "symlink"
    });
  } catch (error) {
    errors.push(transactionFailureMessage(error));
    records.push(operationResult(operation, "mismatch"));
    return;
  }
  if (!pathExists(operation.target, io)) {
    errors.push(`${operation.target}: missing projected target`);
    records.push(operationResult(operation, "missing"));
    return;
  }
  const source = operation.sources[0]?.path;
  if (!source || !pathExists(source, io)) {
    errors.push(`${operation.asset_id}: source missing: ${source}`);
    records.push(operationResult(operation, "missing"));
    return;
  }
  const stateRecord = state.operations.find((entry) => entry.target === operation.target);
  if (!stateRecord) {
    warnings.push(`${operation.target}: exists but is not recorded in projection state`);
    records.push(operationResult(operation, "unmanaged"));
    return;
  }
  if (stateRecord.strategy !== operation.strategy || stateRecord.mode !== operation.mode) {
    errors.push(`${operation.target}: projection operation does not match expected strategy or mode`);
    records.push(operationResult(operation, "mismatch"));
    return;
  }
  if (!operation.selectedConsumers.every((consumer) => hasConsumer(stateRecord.consumers, consumer))) {
    errors.push(`${operation.target}: projection state is missing a requested consumer`);
    records.push(operationResult(operation, "mismatch"));
    return;
  }
  const sourceRecord = stateRecord.sources[0];
  if (!sourceRecord) {
    errors.push(`${operation.target}: projection source is not recorded`);
    records.push(operationResult(operation, "mismatch"));
    return;
  }
  let sourceHash;
  try {
    sourceHash = hashPath(source, io);
  } catch (error) {
    errors.push(`${operation.target}: cannot read source: ${safeErrorMessage(error)}`);
    records.push(operationResult(operation, "missing"));
    return;
  }
  if (sourceHash !== sourceRecord.hash) {
    errors.push(`${operation.target}: source hash mismatch`);
    records.push(operationResult(operation, "mismatch"));
    return;
  }
  if (operation.mode === "copy" || operation.mode === "render") {
    const actualHash = managedTargetHash(operation, io);
    if (actualHash !== stateRecord.desired_hash) {
      errors.push(`${operation.target}: ${operation.mode} target hash mismatch`);
      records.push(operationResult(operation, "mismatch"));
      return;
    }
  }
  if (operation.mode === "render") {
    const expectedContent = operation.desired_text ?? renderManagedContent(representative, io);
    const actualContent = io.readFileSync(operation.target, "utf8");
    if (
      expectedContent === null ||
      normalizeManagedRenderedContent(operation, actualContent) !==
        normalizeManagedRenderedContent(operation, expectedContent)
    ) {
      errors.push(`${operation.target}: rendered target does not match current renderer`);
      records.push(operationResult(operation, "mismatch"));
      return;
    }
  }
  if (operation.mode === "symlink") {
    const link = io.lstatSync(operation.target);
    if (!link.isSymbolicLink()) {
      errors.push(`${operation.target}: expected symlink`);
      records.push(operationResult(operation, "mismatch"));
      return;
    }
    const resolved = path.resolve(path.dirname(operation.target), io.readlinkSync(operation.target));
    if (resolved !== source) {
      errors.push(`${operation.target}: symlink points to ${resolved}, expected ${source}`);
      records.push(operationResult(operation, "mismatch"));
      return;
    }
  }
  records.push(operationResult(operation, "verified", sourceHash, stateRecord.desired_hash));
}

function operationRepresentative(operation) {
  const consumer = operation.consumers?.[0] ?? {};
  return {
    ...operation,
    asset_id: operation.asset_id ?? consumer.asset_id,
    content_kind: operation.content_kind ?? consumer.kind,
    client: operation.client ?? consumer.client,
    scope: operation.scope ?? consumer.scope,
    source: operation.source ?? operation.sources?.[0]?.path,
    writable: operation.writable
  };
}

function operationResult(operation, status, sourceHash = null, targetHash = null) {
  const representative = operationRepresentative(operation);
  const {
    desired_text: _desiredText,
    desiredSource: _desiredSource,
    selectedConsumers: _selectedConsumers,
    logicalBindings: _logicalBindings,
    confinementRoot: _confinementRoot,
    ...publicRepresentative
  } = representative;
  return {
    ...publicRepresentative,
    id: operation.id,
    strategy: operation.strategy,
    mode: operation.mode,
    renderer: operation.renderer,
    sources: operation.sources.map((source, index) => ({
      path: source.path,
      hash: index === 0 ? sourceHash ?? source.hash : source.hash
    })),
    desired_hash: targetHash ?? operation.desired_hash ?? null,
    consumers: operation.consumers,
    source_hash: sourceHash ?? operation.sources?.[0]?.hash ?? null,
    target_hash: targetHash ?? operation.desired_hash ?? null,
    status
  };
}

function stateOperation(operation, sourceHash, targetHash) {
  const result = {
    id: operation.id,
    target: operation.target,
    strategy: operation.strategy,
    mode: operation.mode,
    sources: operation.sources.map((source, index) => ({
      path: source.path,
      hash: index === 0 ? sourceHash : source.hash
    })),
    desired_hash: targetHash,
    renderer: operation.renderer,
    consumers: operation.consumers
  };
  if (operation.managed_fragments !== undefined) {
    result.managed_fragments = operation.managed_fragments;
  }
  if (operation.introduced !== undefined) {
    result.introduced = operation.introduced;
  }
  return result;
}

function buildFinalState(priorState, preparedPlan, retiredToKeep = []) {
  const byTarget = new Map();
  for (const retained of preparedPlan.retainedOperations ?? []) {
    byTarget.set(retained.target, retained);
  }
  for (const retired of retiredToKeep) {
    if (!byTarget.has(retired.target)) {
      byTarget.set(retired.target, retired);
    }
  }
  const priorByTarget = new Map(priorState.operations.map((operation) => [operation.target, operation]));
  for (const skippedTarget of preparedPlan.skippedTargets ?? []) {
    const prior = priorByTarget.get(skippedTarget);
    if (prior) {
      byTarget.set(skippedTarget, prior);
    }
  }
  for (const descriptor of preparedPlan.stagedOperations) {
    byTarget.set(
      descriptor.operation.target,
      stateOperation(descriptor.operation, descriptor.sourceHash, descriptor.desiredHash)
    );
  }
  const operations = [...byTarget.values()].sort(compareOperations);
  return {
    schema_version: 2,
    package: "@catwithoutear/agent-harness-core",
    package_version: preparedPlan.version ?? "unknown",
    operations
  };
}

function projectionResult(action, options, plan, selected, records, errors, warnings, retired = [], gitExclude = undefined) {
  const allWarnings = [...warnings];
  const unsupported = unsupportedRecords(plan, allWarnings);
  const result = {
    command: "harness-project",
    ok: errors.length === 0,
    action,
    target: options.targetRoot,
    scope: options.scope,
    mode: options.mode,
    conflict: options.conflict,
    summary: summarizePlan(plan, selected),
    records: [...records, ...unsupported],
    retired,
    errors,
    warnings: allWarnings
  };
  if (gitExclude !== undefined) {
    result.gitExclude = gitExclude;
  }
  return result;
}

function applyTransactionRecordStatuses(records, statuses) {
  if (!(statuses instanceof Map)) {
    return records;
  }
  return records.map((record) => {
    const status = statuses.get(record.target);
    return status && record.status === "planned"
      ? { ...record, status }
      : record;
  });
}

function commitProjectionTransaction(transaction, io) {
  const stateDescriptor = stateStagingDescriptor(transaction);
  const allDescriptors = [...transaction.operations, stateDescriptor];
  try {
    for (const descriptor of allDescriptors) {
      if (descriptor.confinementRoot) {
        assertProjectionConfinement(descriptor.target, descriptor.confinementRoot, io, {
          allowLeafSymlink: descriptor.allowLeafSymlink === true
        });
      }
    }
  } catch (error) {
    return {
      ok: false,
      error,
      recordStatuses: statusesFor(allDescriptors, "not-applied")
    };
  }
  const staged = [];
  try {
    for (const descriptor of allDescriptors) {
      staged.push(stageProjectionOperation(descriptor, io));
    }
  } catch (error) {
    const failedDescriptor = error.stageDescriptor;
    const cleanupDescriptors = [failedDescriptor, ...staged].filter(Boolean);
    const cleanupErrors = [
      ...(error.stageCleanupErrors ?? []),
      ...cleanupTemps(staged, io),
      ...cleanupCreatedDirectories(cleanupDescriptors, io)
    ];
    if (error?.code === "projection-target-confinement") {
      return {
        ok: false,
        error,
        recordStatuses: statusesFor(allDescriptors, "not-applied")
      };
    }
    return {
      ok: false,
      error: new ProjectionTransactionError(
        "projection-commit-failed",
        formatStageFailure(error, error.stageDescriptor, cleanupErrors),
        { action: "stage", cause: safeErrorMessage(error), cleanup: cleanupErrors }
      ),
      recordStatuses: statusesFor(allDescriptors, "not-applied")
    };
  }

  const committed = [];
  let current = null;
  try {
    for (const descriptor of staged) {
      current = descriptor;
      commitStagedOperation(descriptor, io);
      committed.push(descriptor);
    }
  } catch (error) {
    const rollbackCandidates = staged.filter((descriptor) =>
      descriptor.backupCreated || descriptor.targetReplaced || descriptor.desiredInstalled
    );
    const rollbackErrors = rollbackStaged(rollbackCandidates, io);
    const cleanupErrors = cleanupTemps(staged, io);
    const directoryErrors = cleanupCreatedDirectories(staged, io);
    const allRollbackErrors = [...rollbackErrors, ...cleanupErrors, ...directoryErrors];
    const recordStatuses = statusesForCommitFailure(staged, rollbackCandidates, allRollbackErrors);
    if (allRollbackErrors.length > 0) {
      return {
        ok: false,
        error: new ProjectionTransactionError(
          "projection-transaction-rollback-failed",
          formatRollbackFailure(error, allRollbackErrors),
          { cause: safeErrorMessage(error), rollback: allRollbackErrors }
        ),
        recordStatuses
      };
    }
    if (error?.code === "projection-target-confinement") {
      return {
        ok: false,
        error,
        recordStatuses
      };
    }
    return {
      ok: false,
      error: new ProjectionTransactionError(
        "projection-commit-failed",
        formatCommitFailure(error, current, committed),
        { cause: safeErrorMessage(error) }
      ),
      recordStatuses
    };
  }

  const cleanupErrors = cleanupCommittedStaged(staged, io);
  const recordStatuses = statusesFor(staged, "projected");
  if (cleanupErrors.length > 0) {
    return {
      ok: false,
      error: new ProjectionTransactionError(
        "projection-cleanup-failed",
        formatCleanupFailure(cleanupErrors),
        { action: "cleanup", cleanup: cleanupErrors }
      ),
      recordStatuses
    };
  }
  return { ok: true, recordStatuses };
}

function stateStagingDescriptor(transaction) {
  return {
    operation: {
      id: projectionOperationId("materialize-render", transaction.state.target),
      target: transaction.state.target,
      strategy: "materialize-render",
      mode: "render",
      renderer: "projection-state@2",
      sources: [{ path: transaction.state.target, hash: "projection-state" }],
      consumers: [{ asset_id: "projection-state", kind: "state", client: "harness", scope: "project" }]
    },
    desiredText: transaction.state.desiredText,
    desiredSource: null,
    desiredKind: "file",
    sourceHash: null,
    desiredHash: transaction.state.desiredHash,
    target: transaction.state.target,
    confinementRoot: transaction.confinementRoot,
    allowLeafSymlink: false
  };
}

function statusesFor(descriptors, status) {
  const statuses = new Map();
  for (const descriptor of descriptors) {
    statuses.set(descriptor.target, status);
  }
  return statuses;
}

function statusesForCommitFailure(staged, rollbackCandidates, rollbackErrors) {
  const statuses = statusesFor(staged, "not-applied");
  const failedTargets = new Set(rollbackErrors.map((entry) => entry.target));
  for (const descriptor of rollbackCandidates) {
    statuses.set(
      descriptor.target,
      failedTargets.has(descriptor.target) ? "rollback-failed" : "rolled-back"
    );
  }
  return statuses;
}

function stageProjectionOperation(descriptor, io) {
  const target = descriptor.target;
  let staged = null;
  try {
    if (descriptor.confinementRoot) {
      assertProjectionConfinement(target, descriptor.confinementRoot, io, {
        allowLeafSymlink: descriptor.allowLeafSymlink === true
      });
    }
    const createdDirectories = missingParentDirectories(target, io);
    const targetExists = pathExists(target, io);
    const prior = targetExists
      ? {
          exists: true,
          kind: targetKind(target, io),
          mode: targetMode(target, io),
          hash: safeHashPath(target, io)
        }
      : { exists: false, kind: null, mode: null, hash: null };
    const desiredTemp = uniqueSibling(target, "tmp", io);
    const backupTemp = prior.exists ? uniqueSibling(target, "backup", io) : null;
    const stagingMode = stagingModeFor(descriptor, prior);
    staged = {
      ...descriptor,
      target,
      desiredTemp,
      backupTemp,
      persistentBackup: null,
      persistentBackupPath: null,
      backupPath: null,
      stagingMode,
      createdDirectories,
      prior,
      backupCreated: false,
      targetReplaced: false,
      desiredInstalled: false
    };
    io.mkdirSync(path.dirname(target), { recursive: true });
    if (descriptor.desiredKind === "symlink") {
      const sourceType = sourceKind(descriptor.operation.sources[0].path, io);
      io.symlinkSync(descriptor.operation.sources[0].path, desiredTemp, sourceType === "directory" ? "dir" : "file");
    } else if (descriptor.desiredSource) {
      try {
        copyPath(descriptor.desiredSource, desiredTemp, io);
      } finally {
        applyStagingMode(staged, io);
      }
    } else {
      io.writeFileSync(desiredTemp, descriptor.desiredText ?? "", {
        encoding: "utf8",
        mode: stagingMode ?? DEFAULT_STAGING_FILE_MODE
      });
    }
    if (descriptor.desiredKind !== "symlink") {
      applyStagingMode(staged, io);
    }
    return staged;
  } catch (error) {
    const cleanupErrors = staged ? cleanupTemps([staged], io) : [];
    if (staged) {
      error.stageDescriptor = staged;
    }
    error.stageCleanupErrors = cleanupErrors;
    throw error;
  }
}

function stagingModeFor(descriptor, prior) {
  if (descriptor.desiredKind === "symlink") {
    return null;
  }
  if (prior.mode !== null) {
    return prior.mode;
  }
  return descriptor.desiredKind === "directory"
    ? DEFAULT_STAGING_DIRECTORY_MODE
    : DEFAULT_STAGING_FILE_MODE;
}

function applyStagingMode(descriptor, io) {
  if (descriptor.stagingMode !== null && pathExists(descriptor.desiredTemp, io)) {
    io.chmodSync(descriptor.desiredTemp, descriptor.stagingMode);
  }
}

function commitStagedOperation(descriptor, io) {
  if (descriptor.confinementRoot) {
    assertProjectionConfinement(descriptor.target, descriptor.confinementRoot, io, {
      allowLeafSymlink: descriptor.allowLeafSymlink === true
    });
  }
  if (descriptor.prior.exists) {
    io.renameSync(descriptor.target, descriptor.backupTemp);
    descriptor.backupCreated = true;
    descriptor.targetReplaced = true;
    descriptor.backupPath = descriptor.backupTemp;
    if (descriptor.preserveBackup) {
      descriptor.persistentBackup = snapshotTarget(descriptor.backupTemp, {
        move: true,
        original: descriptor.target
      });
      descriptor.persistentBackupPath = descriptor.persistentBackup.saved;
      descriptor.backupPath = descriptor.persistentBackup.saved;
      descriptor.backupTemp = null;
    }
  }
  io.renameSync(descriptor.desiredTemp, descriptor.target);
  descriptor.desiredInstalled = true;
}

function rollbackStaged(descriptors, io) {
  const errors = [];
  for (const descriptor of [...descriptors].reverse()) {
    const requiresBackup = descriptor.prior.exists && (
      descriptor.backupCreated || descriptor.targetReplaced
    );
    try {
      const backupPath = descriptor.backupPath ?? descriptor.backupTemp;
      if (requiresBackup && (!backupPath || !pathExists(backupPath, io))) {
        errors.push({
          target: descriptor.target,
          residue: backupPath,
          action: "restore-backup",
          expected_prior_hash: descriptor.prior.hash,
          observed_hash: safeHashPath(descriptor.target, io),
          cause: "required rollback backup is missing"
        });
        continue;
      }
      if (descriptor.desiredInstalled && pathExists(descriptor.target, io)) {
        removeTarget(descriptor.target, io);
      } else if (descriptor.targetReplaced && pathExists(descriptor.target, io)) {
        removeTarget(descriptor.target, io);
      }
      if (requiresBackup) {
        if (descriptor.persistentBackup) {
          restoreTargetSnapshot(descriptor.persistentBackup, descriptor.target);
          descriptor.persistentBackup = null;
          descriptor.persistentBackupPath = null;
        } else {
          io.renameSync(backupPath, descriptor.target);
        }
        descriptor.backupCreated = false;
        descriptor.backupPath = null;
      }
    } catch (error) {
      errors.push({
        target: descriptor.target,
        residue: descriptor.persistentBackupPath ?? descriptor.backupPath ?? descriptor.backupTemp,
        action: requiresBackup ? "restore-backup" : "remove-installed",
        expected_prior_hash: descriptor.prior.hash,
        observed_hash: safeHashPath(descriptor.target, io),
        cause: safeErrorMessage(error)
      });
    }
  }
  return errors;
}

function cleanupCommittedStaged(descriptors, io) {
  const errors = cleanupTemps(descriptors, io);
  for (const descriptor of descriptors) {
    if (!descriptor.backupTemp) {
      continue;
    }
    try {
      if (pathExists(descriptor.backupTemp, io)) {
        removeTarget(descriptor.backupTemp, io);
      }
    } catch (error) {
      errors.push({
        target: descriptor.target,
        residue: descriptor.backupTemp,
        action: "cleanup-backup",
        expected_prior_hash: descriptor.prior.hash,
        observed_hash: safeHashPath(descriptor.target, io),
        cause: safeErrorMessage(error)
      });
    }
  }
  return errors;
}

function cleanupTemps(descriptors, io) {
  const errors = [];
  for (const descriptor of descriptors) {
    if (!descriptor.desiredTemp) {
      continue;
    }
    try {
      if (pathExists(descriptor.desiredTemp, io)) {
        removeTarget(descriptor.desiredTemp, io);
      }
    } catch (error) {
      errors.push({
        target: descriptor.target,
        residue: descriptor.desiredTemp,
        action: "cleanup-temp",
        expected_prior_hash: descriptor.prior.hash,
        observed_hash: safeHashPath(descriptor.target, io),
        cause: safeErrorMessage(error)
      });
    }
  }
  return errors;
}

function missingParentDirectories(target, io) {
  const missing = [];
  let current = path.dirname(target);
  while (current !== path.dirname(current)) {
    if (pathExists(current, io)) {
      break;
    }
    missing.push(current);
    current = path.dirname(current);
  }
  return missing.reverse();
}

function cleanupCreatedDirectories(descriptors, io) {
  const directories = [];
  const seen = new Set();
  for (const descriptor of [...descriptors].reverse()) {
    for (const directory of [...(descriptor.createdDirectories ?? [])].reverse()) {
      if (!seen.has(directory)) {
        seen.add(directory);
        directories.push({ descriptor, directory });
      }
    }
  }
  const errors = [];
  for (const { descriptor, directory } of directories) {
    let stat;
    try {
      stat = io.lstatSync(directory);
    } catch (error) {
      if (error?.code === "ENOENT") {
        continue;
      }
      errors.push({
        target: descriptor.target,
        residue: directory,
        action: "cleanup-directory",
        expected_prior_hash: descriptor.prior?.hash ?? null,
        observed_hash: safeHashPath(descriptor.target, io),
        cause: safeErrorMessage(error)
      });
      continue;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      continue;
    }
    try {
      io.rmdirSync(directory);
    } catch (error) {
      if (["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error?.code)) {
        continue;
      }
      errors.push({
        target: descriptor.target,
        residue: directory,
        action: "cleanup-directory",
        expected_prior_hash: descriptor.prior?.hash ?? null,
        observed_hash: safeHashPath(descriptor.target, io),
        cause: safeErrorMessage(error)
      });
    }
  }
  return errors;
}

let stagingSequence = 0;

function uniqueSibling(target, label, io) {
  const base = path.basename(target);
  const directory = path.dirname(target);
  let candidate;
  do {
    stagingSequence += 1;
    candidate = path.join(
      directory,
      `.${base}.harness-${label}-${process.pid}-${stagingSequence}`
    );
  } while (pathExists(candidate, io));
  return candidate;
}

function formatCommitFailure(error, current, committed) {
  const target = current?.target ?? committed.at(-1)?.target ?? "unknown";
  return `projection-commit-failed: target=${target} action=commit cause=${safeErrorMessage(error)}`;
}

function formatStageFailure(error, failedDescriptor, cleanupErrors) {
  const target = failedDescriptor?.target ?? "unknown";
  const residue = cleanupErrors.map((entry) =>
    `residue=${entry.residue ?? entry.target} action=${entry.action} cause=${entry.cause}`
  ).join("; ");
  return `projection-commit-failed: staging failed: target=${target} action=stage cause=${safeErrorMessage(error)}${residue ? `; ${residue}` : ""}`;
}

function formatRollbackFailure(error, rollbackErrors) {
  const details = rollbackErrors.map((entry) =>
    `${entry.target}: ${entry.residue ? `residue=${entry.residue} ` : ""}action=${entry.action} expected_prior_hash=${entry.expected_prior_hash ?? "null"} observed_hash=${entry.observed_hash ?? "unknown"} cause=${entry.cause}`
  ).join("; ");
  return `projection-transaction-rollback-failed: commit=${safeErrorMessage(error)}; rollback=${details}`;
}

function formatCleanupFailure(cleanupErrors) {
  const details = cleanupErrors.map((entry) =>
    `${entry.target}: ${entry.residue ? `residue=${entry.residue} ` : ""}action=${entry.action} expected_prior_hash=${entry.expected_prior_hash ?? "null"} observed_hash=${entry.observed_hash ?? "unknown"} cause=${entry.cause}`
  ).join("; ");
  return `projection-cleanup-failed: committed state retained; cleanup=${details}`;
}

function transactionFailureMessage(error) {
  const code = error?.code;
  const message = error?.message ?? String(error);
  return code && !message.startsWith(`${code}:`)
    ? `${code}: ${message}`
    : message;
}

function unsupportedRecords(plan, warnings) {
  return plan
    .filter((record) => !record.target)
    .map((record) => {
      pushUnique(warnings, record.diagnostic);
      return { ...record, status: "unsupported" };
    });
}

function projectionFailure(action, options, plan, error, warnings = []) {
  const code = error?.code ?? "projection-error";
  const message = `${code}: ${error?.message ?? String(error)}`;
  return {
    command: "harness-project",
    ok: false,
    action,
    target: options.targetRoot,
    scope: options.scope,
    mode: options.mode,
    conflict: options.conflict,
    summary: summarizePlan(plan, []),
    records: unsupportedRecords(plan, warnings),
    retired: [],
    errors: [message],
    warnings
  };
}

function hasConsumer(consumers, expected) {
  return consumers.some((consumer) =>
    consumer.asset_id === expected.asset_id &&
    consumer.kind === expected.kind &&
    consumer.client === expected.client &&
    consumer.scope === expected.scope &&
    (consumer.source_pack ?? null) === (expected.source_pack ?? null)
  );
}

function renderManagedContent(record, io = fs) {
  if (record.content_kind === "agents") {
    return renderAgent(record, io);
  }
  return null;
}

function renderAgent(record, io = fs) {
  const source = io.readFileSync(record.source, "utf8");
  const body = stripFrontMatter(source).trimEnd();
  const description = record.description ?? record.asset_id;
  if (record.client === "codex") {
    return [
      `name = ${JSON.stringify(record.runtime_name)}`,
      `description = ${JSON.stringify(description)}`,
      ...codexRoleOverrides(record.target, io),
      "developer_instructions = '''",
      body,
      "'''",
      ""
    ].join("\n");
  }
  if (record.client === "antigravity") {
    return renderAntigravityAgent(record, body);
  }
  if (record.client === "pi") {
    return renderPiAgent(record, body, io);
  }
  if (record.client === "omp") {
    return renderOmpAgent(record, body, io);
  }
  throw new Error(`unsupported agent render client: ${record.client}`);
}

function renderPiAgent(record, body, io = fs) {
  const description = record.description ?? record.asset_id;
  const writable = record.writable === true;
  const tools = writable
    ? "read, bash, edit, write, grep, find, ls"
    : "read, grep, find, ls, bash";
  const overrides = markdownAgentOverrides(
    record.target,
    "Pi",
    PI_CORE_KEYS,
    PI_ALLOWED_OVERRIDE_KEYS,
    io
  );
  const frontMatter = [
    "---",
    `name: ${record.runtime_name}`,
    `description: ${JSON.stringify(description)}`,
    `tools: ${tools}`,
    ...overrides,
    "---",
    ""
  ].join("\n");
  return `${frontMatter}${body}\n`;
}

function renderOmpAgent(record, body, io = fs) {
  const description = record.description ?? record.asset_id;
  const writable = record.writable === true;
  const overrides = markdownAgentOverrides(
    record.target,
    "OMP",
    OMP_CORE_KEYS,
    OMP_ALLOWED_OVERRIDE_KEYS,
    io
  );
  const frontMatter = [
    "---",
    `name: ${record.runtime_name}`,
    `description: ${JSON.stringify(description)}`,
    ...(writable ? [] : ["tools: [read, grep, glob, find, bash, lsp, ast_grep]"]),
    ...overrides,
    "---",
    ""
  ].join("\n");
  return `${frontMatter}${body}\n`;
}

function renderAntigravityAgent(record, body) {
  const description = record.description ?? record.asset_id;
  const writable = record.writable === true;
  const policy = writable ? "auto" : "sandbox";
  const toolsList = writable
    ? ["read_file", "edit_file", "write_file", "run_command", "send_message"]
    : ["read_file", "run_command", "send_message"];
  const tools = `[${toolsList.join(", ")}]`;
  const frontMatter = [
    "---",
    `name: ${record.runtime_name}`,
    `description: ${JSON.stringify(description)}`,
    "subagent: true",
    "mainAgent: false",
    "model: inherit",
    `commandExecutionPolicy: ${policy}`,
    `tools: ${tools}`,
    "---",
    ""
  ].join("\n");
  return `${frontMatter}${body}\n`;
}

/**
 * Read the Codex role configuration a user may have set on an existing managed
 * role. Only user-owned model selection survives re-projection; anything else
 * is refused rather than silently discarded.
 */
function codexRoleOverrides(target, io = fs) {
  if (!target || !pathExists(target, io)) {
    return [];
  }
  const info = io.lstatSync(target);
  if (info.isSymbolicLink()) {
    throw new Error("refusing to replace a linked Codex role");
  }
  if (!info.isFile()) {
    throw new Error("refusing to replace a non-file Codex role");
  }
  const text = io.readFileSync(target, "utf8");
  const wrapper = text.match(/^name = [^\n]+\ndescription = [^\n]+\n([\s\S]*?)developer_instructions = '''\n/);
  const rest = wrapper ? text.slice(wrapper[0].length) : "";
  const closing = rest.indexOf("'''");
  if (!wrapper || closing < 1 || rest[closing - 1] !== "\n" || rest.slice(closing) !== "'''\n") {
    throw new Error("unsupported Codex role wrapper; preserve and reconcile its configuration before projection");
  }
  const overrides = wrapper[1].split("\n").filter((line) => line.trim());
  const keys = new Set();
  for (const line of overrides) {
    const match = line.match(/^(model|model_reasoning_effort) = (?:"(?:[^"\\\n]|\\[^\n])*"|'[^'\n]*')$/);
    if (!match || keys.has(match[1])) {
      throw new Error("unsupported or duplicate Codex role configuration; refusing to discard custom fields");
    }
    keys.add(match[1]);
  }
  return overrides;
}

function markdownAgentOverrides(target, clientLabel, coreKeys, allowedOverrideKeys, io = fs) {
  if (!target || !pathExists(target, io)) {
    return [];
  }
  const info = io.lstatSync(target);
  if (info.isSymbolicLink()) {
    throw new Error(`refusing to replace a linked ${clientLabel} role`);
  }
  if (!info.isFile()) {
    throw new Error(`refusing to replace a non-file ${clientLabel} role`);
  }
  const text = io.readFileSync(target, "utf8");
  const { blocks } = parseMarkdownAgentFrontmatter(text, clientLabel, coreKeys, allowedOverrideKeys);
  return blocks
    .filter((block) => allowedOverrideKeys.has(block.key))
    .flatMap((block) => block.lines);
}

function parseMarkdownAgentFrontmatter(text, clientLabel, coreKeys, allowedOverrideKeys) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) {
    throw new Error(
      `unsupported ${clientLabel} role frontmatter; preserve and reconcile its configuration before projection`
    );
  }
  const blocks = [];
  const seenKeys = new Set();
  let current = null;
  for (const line of match[1].split("\n")) {
    if (line.startsWith(" ") || line.startsWith("\t")) {
      if (!current) {
        throw new Error(
          `unsupported ${clientLabel} role frontmatter; preserve and reconcile its configuration before projection`
        );
      }
      current.lines.push(line);
      continue;
    }
    if (line.trim() === "") {
      continue;
    }
    const keyMatch = line.match(/^([A-Za-z_][A-Za-z0-9_-]*):(?:[ \t]+(.*)|[ \t]*)$/);
    if (!keyMatch) {
      throw new Error(
        `unsupported ${clientLabel} role frontmatter; preserve and reconcile its configuration before projection`
      );
    }
    const key = keyMatch[1];
    if (seenKeys.has(key)) {
      throw new Error(
        `unsupported or duplicate ${clientLabel} role configuration; refusing to discard custom fields`
      );
    }
    if (!coreKeys.has(key) && !allowedOverrideKeys.has(key)) {
      throw new Error(
        `unsupported or duplicate ${clientLabel} role configuration; refusing to discard custom fields`
      );
    }
    seenKeys.add(key);
    current = { key, afterColon: keyMatch[2] ?? "", lines: [line] };
    blocks.push(current);
  }
  if (!seenKeys.has("name") || !seenKeys.has("description")) {
    throw new Error(
      `unsupported ${clientLabel} role frontmatter; preserve and reconcile its configuration before projection`
    );
  }
  for (const block of blocks) {
    if (
      allowedOverrideKeys.has(block.key) &&
      block.afterColon.trim() === "" &&
      !block.lines.slice(1).some((l) => l.trim() !== "")
    ) {
      throw new Error(
        `unsupported or duplicate ${clientLabel} role configuration; refusing to discard custom fields`
      );
    }
  }
  return {
    blocks,
    body: text.slice(match[0].length)
  };
}

function stripMarkdownRoleOverrides(content, clientLabel, coreKeys, allowedOverrideKeys) {
  const { blocks, body } = parseMarkdownAgentFrontmatter(
    content,
    clientLabel,
    coreKeys,
    allowedOverrideKeys
  );
  const coreLines = blocks
    .filter((block) => coreKeys.has(block.key))
    .flatMap((block) => block.lines);
  return ["---", ...coreLines, "---", body].join("\n");
}

function stripCodexRoleOverrides(content) {
  const match = content.match(
    /^(name = [^\n]*\ndescription = [^\n]*\n)([\s\S]*?)(developer_instructions = '''\n)/
  );
  if (!match) {
    return content;
  }
  return `${match[1]}${match[3]}${content.slice(match[0].length)}`;
}

function isPreservedAgentOperation(operation) {
  const representative = operationRepresentative(operation);
  return representative.content_kind === "agents" && PRESERVED_AGENT_CLIENTS.has(representative.client);
}

function managedRenderedHash(operation, content) {
  return sha256(normalizeManagedRenderedContent(operation, content));
}

function managedTargetHash(operation, io) {
  if (!isPreservedAgentOperation(operation)) {
    return hashPath(operation.target, io);
  }
  return managedRenderedHash(operation, io.readFileSync(operation.target, "utf8"));
}

function normalizeManagedRenderedContent(operation, content) {
  const representative = operationRepresentative(operation);
  if (representative.content_kind !== "agents") {
    return content;
  }
  if (representative.client === "codex") {
    return stripCodexRoleOverrides(content);
  }
  if (representative.client === "pi") {
    return stripMarkdownRoleOverrides(content, "Pi", PI_CORE_KEYS, PI_ALLOWED_OVERRIDE_KEYS);
  }
  if (representative.client === "omp") {
    return stripMarkdownRoleOverrides(content, "OMP", OMP_CORE_KEYS, OMP_ALLOWED_OVERRIDE_KEYS);
  }
  return content;
}

function stripFrontMatter(text) {
  return text.replace(/^---\n[\s\S]*?\n---\n/, "");
}

function resolveOptions(args, config, manifest, target) {
  const validClients = Object.keys(manifest.clients ?? {});
  const validClientSet = new Set(validClients);
  const rawClients = args.values.has("clients")
    ? args.values.get("clients")
    : args.flags.has("clients")
      ? ""
      : config.clients !== undefined
        ? config.clients
        : "all";
  let clients;
  if (rawClients === "all") {
    clients = validClients;
  } else {
    const parsedClients = splitRawList(rawClients);
    if (parsedClients.length === 0) {
      return { error: `clients must specify at least one supported client (${validClients.join(", ")})` };
    }
    const invalidClients = parsedClients.filter((client) => !validClientSet.has(client));
    if (invalidClients.length > 0) {
      return {
        error: `unsupported client(s): ${invalidClients.join(", ")}; supported clients: ${validClients.join(", ")}`
      };
    }
    clients = [...new Set(parsedClients)];
  }

  const rawContent = args.values.has("content")
    ? args.values.get("content")
    : args.flags.has("content")
      ? ""
      : config.content !== undefined
        ? config.content
        : "all";
  let content;
  if (rawContent === "all") {
    content = [...VALID_CONTENT_KINDS];
  } else {
    const parsedContent = splitRawList(rawContent);
    if (parsedContent.length === 0) {
      return { error: "content must specify at least one supported type (rules, templates, skills, subagents)" };
    }
    const invalidContent = [];
    const normalizedContent = [];
    for (const rawItem of parsedContent) {
      const mapped = CONTENT_ALIASES.get(rawItem) ?? rawItem;
      if (!VALID_CONTENT_SET.has(mapped)) {
        invalidContent.push(rawItem);
      } else if (!normalizedContent.includes(mapped)) {
        normalizedContent.push(mapped);
      }
    }
    if (invalidContent.length > 0) {
      return {
        error: `unsupported content type(s): ${invalidContent.join(", ")}; supported content: rules, templates, skills, subagents`
      };
    }
    content = normalizedContent;
  }

  const scope = args.values.get("scope") ?? config.scope ?? "project";
  if (!VALID_SCOPES.has(scope)) {
    return { error: `unsupported scope: ${scope}; supported scopes: project, global` };
  }
  const mode = args.values.get("mode") ?? config.mode ?? "copy";
  if (!VALID_MODES.has(mode)) {
    return { error: `unsupported mode: ${mode}; supported modes: copy, symlink` };
  }
  const conflict = args.values.get("conflict") ?? config.conflict ?? "error";
  if (!VALID_CONFLICTS.has(conflict)) {
    return { error: `unsupported conflict policy: ${conflict}; supported policies: error, skip, overwrite, backup` };
  }

  if (args.flags.has("skill-pack")) {
    return { error: "--skill-pack requires a non-empty directory path" };
  }
  const rawSkillPacks = args.multiValues?.get("skill-pack")
    ?? (Array.isArray(config.skillPacks)
      ? config.skillPacks
      : typeof config.skillPack === "string"
        ? [config.skillPack]
        : []);
  const skillPackDirs = [];
  for (const entry of rawSkillPacks) {
    const trimmed = String(entry ?? "").trim();
    if (!trimmed) {
      return { error: "--skill-pack requires a non-empty directory path" };
    }
    skillPackDirs.push(path.resolve(trimmed));
  }

  if (args.flags.has("pack-skills")) {
    return { error: "--pack-skills requires at least one skill id or runtimeName" };
  }
  let selectedPackSkills = null;
  if (args.multiValues?.has("pack-skills") || config.packSkills !== undefined) {
    const rawList = args.multiValues?.has("pack-skills")
      ? args.multiValues.get("pack-skills")
      : Array.isArray(config.packSkills)
        ? config.packSkills
        : [config.packSkills];
    const parsedPackSkills = rawList.flatMap((item) => splitRawList(item));
    if (parsedPackSkills.length === 0) {
      return { error: "--pack-skills must specify at least one skill id or runtimeName" };
    }
    selectedPackSkills = new Set(parsedPackSkills);
  }
  if (selectedPackSkills && skillPackDirs.length === 0) {
    return { error: "--pack-skills requires --skill-pack <dir>" };
  }

  const packLoadResult = loadSkillPacks(skillPackDirs, manifest);
  if (packLoadResult.error) {
    return { error: packLoadResult.error };
  }

  if (args.flags.has("skills")) {
    return { error: "--skills must specify at least one skill id or runtimeName" };
  }
  let selectedSkills = null;
  if (args.multiValues?.has("skills") || args.values.has("skills") || config.skills !== undefined) {
    const rawSkills = args.multiValues?.has("skills")
      ? args.multiValues.get("skills")
      : args.values.has("skills")
        ? [args.values.get("skills")]
        : Array.isArray(config.skills)
          ? config.skills
          : [config.skills];
    const parsedSkills = rawSkills.flatMap((item) => splitRawList(item));
    if (parsedSkills.length === 0) {
      return { error: "--skills must specify at least one skill id or runtimeName" };
    }
    selectedSkills = new Set(parsedSkills);
  }

  if (args.flags.has("skill-categories")) {
    return { error: "--skill-categories must specify at least one skill category" };
  }
  let selectedSkillCategories = null;
  if (
    args.multiValues?.has("skill-categories") ||
    args.values.has("skill-categories") ||
    config.skillCategories !== undefined
  ) {
    const rawCategories = args.multiValues?.has("skill-categories")
      ? args.multiValues.get("skill-categories")
      : args.values.has("skill-categories")
        ? [args.values.get("skill-categories")]
        : Array.isArray(config.skillCategories)
          ? config.skillCategories
          : [config.skillCategories];
    const parsedCategories = rawCategories.flatMap((item) => splitRawList(item));
    if (parsedCategories.length === 0) {
      return { error: "--skill-categories must specify at least one skill category" };
    }
    selectedSkillCategories = new Set(parsedCategories);
  }

  const validSkillCategories = new Set(
    (manifest.assets?.skills ?? []).map((skill) => skill.category).filter(Boolean)
  );
  if (selectedSkillCategories) {
    const unknownCategories = [...selectedSkillCategories].filter(
      (category) => !validSkillCategories.has(category)
    );
    if (unknownCategories.length > 0) {
      return {
        error: `unknown skill category: ${unknownCategories.join(", ")}; supported categories: ${[...validSkillCategories].join(", ")}`
      };
    }
  }

  const coreSkillTokens = new Set();
  for (const skill of manifest.assets?.skills ?? []) {
    coreSkillTokens.add(skill.id);
    coreSkillTokens.add(skill.runtimeName ?? skill.id);
  }
  const packSkillTokens = new Set();
  for (const skill of packLoadResult.packSkills) {
    packSkillTokens.add(skill.id);
    packSkillTokens.add(skill.runtimeName ?? skill.id);
  }

  if (selectedPackSkills) {
    const unknownPackSkills = [...selectedPackSkills].filter((id) => !packSkillTokens.has(id));
    if (unknownPackSkills.length > 0) {
      return { error: `unknown pack skill(s): ${unknownPackSkills.join(", ")}` };
    }
  }
  if (selectedSkills) {
    const allowedPool = selectedPackSkills
      ? coreSkillTokens
      : new Set([...coreSkillTokens, ...packSkillTokens]);
    const unknownSkills = [...selectedSkills].filter((id) => !allowedPool.has(id));
    if (unknownSkills.length > 0) {
      return { error: `unknown skill(s): ${unknownSkills.join(", ")}` };
    }
  }

  return {
    options: {
      targetRoot: path.resolve(target),
      scope,
      clients,
      content,
      mode,
      conflict,
      version: manifest.version,
      selectedSkills,
      selectedPackSkills,
      selectedSkillCategories,
      includeOptionalSkills: hasFlag(args, "include-optional-skills") || config.includeOptionalSkills === true,
      prunePacks: hasFlag(args, "prune-packs") || config.prunePacks === true,
      noGitExclude: hasFlag(args, "no-git-exclude") || config.gitExclude === false,
      loadedPacks: packLoadResult.loadedPacks,
      packSkills: packLoadResult.packSkills
    }
  };
}

function addPackSelectionWarnings(options, warnings) {
  if (
    options.loadedPacks instanceof Map &&
    options.loadedPacks.size > 0 &&
    !options.selectedSkills &&
    !options.selectedPackSkills
  ) {
    pushUnique(
      warnings,
      "--skill-pack loaded with 0 selected pack skills; pass --pack-skills or --skills to select pack skills"
    );
  }
}

function loadSkillPacks(packDirs, coreManifest) {
  const loadedPacks = new Map();
  const packSkills = [];
  const seenIds = new Map();
  const seenRuntimeNames = new Map();

  for (const coreSkill of coreManifest.assets?.skills ?? []) {
    seenIds.set(coreSkill.id, "core");
    seenRuntimeNames.set(coreSkill.runtimeName ?? coreSkill.id, "core");
  }

  const coreClients = Object.keys(coreManifest.clients ?? {});

  for (const packRoot of packDirs) {
    const manifestPath = path.join(packRoot, "harness-skills.manifest.json");
    if (!fs.existsSync(manifestPath)) {
      return { error: `skill pack manifest missing: ${manifestPath}` };
    }
    let packManifest;
    try {
      packManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    } catch (error) {
      return { error: `cannot parse skill pack manifest ${manifestPath}: ${error.message}` };
    }
    if (!packManifest || typeof packManifest !== "object" || Array.isArray(packManifest)) {
      return { error: `skill pack manifest must be an object: ${manifestPath}` };
    }
    if (typeof packManifest.name !== "string" || packManifest.name.trim().length === 0) {
      return { error: `skill pack manifest must declare non-empty string name: ${manifestPath}` };
    }
    if (typeof packManifest.version !== "string" || packManifest.version.trim().length === 0) {
      return { error: `skill pack manifest must declare non-empty string version: ${manifestPath}` };
    }
    if (!Array.isArray(packManifest.skills)) {
      return { error: `skill pack manifest must declare skills array: ${manifestPath}` };
    }
    if (loadedPacks.has(packManifest.name)) {
      return { error: `duplicate skill pack loaded: ${packManifest.name}` };
    }

    const normalizedSkills = [];
    for (let index = 0; index < packManifest.skills.length; index += 1) {
      const entry = packManifest.skills[index];
      const label = `${packManifest.name} skills[${index}]`;
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        return { error: `${label} must be an object` };
      }
      for (const field of ["id", "runtimeName", "source", "description"]) {
        if (typeof entry[field] !== "string" || entry[field].trim().length === 0) {
          return { error: `${label} must declare non-empty string ${field}` };
        }
      }
      if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(entry.runtimeName)) {
        return { error: `${label} runtimeName must be kebab-case: ${entry.runtimeName}` };
      }
      const resolvedSource = path.resolve(packRoot, entry.source);
      if (!isStrictProperDescendant(resolvedSource, packRoot)) {
        return { error: `${label} source escapes pack root: ${entry.source}` };
      }

      const existingIdOwner = seenIds.get(entry.id);
      if (existingIdOwner) {
        return { error: `skill id collision (${entry.id}) between ${existingIdOwner} and ${packManifest.name}` };
      }
      const existingRuntimeOwner = seenRuntimeNames.get(entry.runtimeName);
      if (existingRuntimeOwner) {
        return {
          error: `skill runtimeName collision (${entry.runtimeName}) between ${existingRuntimeOwner} and ${packManifest.name}`
        };
      }
      seenIds.set(entry.id, packManifest.name);
      seenRuntimeNames.set(entry.runtimeName, packManifest.name);

      const clients = Array.isArray(entry.clients) && entry.clients.length > 0
        ? entry.clients
        : coreClients;
      const normalized = {
        ...entry,
        clients,
        sourcePack: packManifest.name,
        packRoot
      };
      normalizedSkills.push(normalized);
      packSkills.push(normalized);
    }

    loadedPacks.set(packManifest.name, {
      name: packManifest.name,
      version: packManifest.version,
      packRoot,
      manifest: {
        ...packManifest,
        skills: normalizedSkills
      }
    });
  }

  return { loadedPacks, packSkills };
}

function loadConfig(configPath) {
  if (!configPath) {
    return { config: null };
  }
  try {
    return { config: JSON.parse(fs.readFileSync(configPath, "utf8")) };
  } catch (error) {
    return { error: `cannot read config ${configPath}: ${error.message}` };
  }
}

function emitUsageError(args, message) {
  if (hasFlag(args, "json")) {
    printJson({
      command: "harness-project",
      ok: false,
      action: "options",
      errors: [message],
      warnings: [],
      records: []
    });
  } else {
    process.stderr.write(`ERROR: ${message}\n`);
  }
}

function emitProjectResult(args, result) {
  if (hasFlag(args, "json")) {
    printJson(result);
    return;
  }
  process.stdout.write(`${result.command}: ${result.action} ${result.ok ? "ok" : "failed"}\n`);
  process.stdout.write(`summary: ${JSON.stringify(result.summary)}\n`);
  for (const error of result.errors) {
    process.stdout.write(`ERROR: ${error}\n`);
  }
  for (const warning of result.warnings) {
    process.stdout.write(`WARN: ${warning}\n`);
  }
}

function splitRawList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  return String(value)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function assetMatchesClients(asset, clients) {
  if (!asset.clients?.length) {
    return true;
  }
  return asset.clients.some((client) => clients.includes(client));
}

/**
 * A `selfOnly` shared asset describes this package's own checkout, not a
 * capability the package offers. Project it only when the target is the package
 * root, so installing the package into another repository never writes
 * repository-local policy there.
 */
function sharedAssetAppliesToTarget(asset, options) {
  return asset.selfOnly !== true || options.targetRoot === packageRoot;
}

function skillMatchesSelection(asset, options) {
  if (asset.sourcePack) {
    if (options.selectedPackSkills) {
      return options.selectedPackSkills.has(asset.id) || options.selectedPackSkills.has(asset.runtimeName);
    }
    if (options.selectedSkills) {
      return options.selectedSkills.has(asset.id) || options.selectedSkills.has(asset.runtimeName);
    }
    return false;
  }
  if (options.selectedSkills) {
    return options.selectedSkills.has(asset.id) || options.selectedSkills.has(asset.runtimeName);
  }
  if (options.selectedSkillCategories) {
    return options.selectedSkillCategories.has(asset.category);
  }
  if (options.includeOptionalSkills) {
    return true;
  }
  return asset.enabledByDefault !== false;
}

function renderTemplate(template, asset, client) {
  return template
    .replaceAll("<runtimeName>", asset.runtimeName ?? asset.id)
    .replaceAll("<assetId>", asset.id)
    .replaceAll("<client>", client);
}

function resolveTargetPath(rendered, targetRoot) {
  const target = rendered.startsWith("~/")
    ? path.join(os.homedir(), rendered.slice(2))
    : path.join(targetRoot, rendered);
  return stripTrailingSeparators(target);
}

function stripTrailingSeparators(target) {
  const parsed = path.parse(target);
  let normalized = target;
  while (normalized.length > parsed.root.length && /[/\\]$/.test(normalized)) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

function defaultSharedTarget(kind, asset) {
  if (kind === "templates") {
    return `templates/${asset.runtimeName ?? asset.id}`;
  }
  return asset.target ?? `${kind}/${asset.runtimeName ?? asset.id}`;
}

function classifyConflict(operation, state, options, io = fs) {
  if (!pathExists(operation.target, io)) {
    return false;
  }
  const stateRecord = state.operations.find((entry) => entry.target === operation.target);
  if (!stateRecord) {
    return true;
  }
  if (stateRecord.strategy !== operation.strategy || stateRecord.mode !== operation.mode) {
    return true;
  }
  if (stateRecord.mode === "copy" || stateRecord.mode === "render") {
    if (!stateRecord.desired_hash) {
      return true;
    }
    return managedTargetHash(operation, io) !== stateRecord.desired_hash;
  }
  if (stateRecord.mode === "symlink") {
    return !io.lstatSync(operation.target).isSymbolicLink();
  }
  return true;
}

function readState(targetRoot, options = {}, io = fs) {
  const statePath = projectionStatePath(targetRoot);
  if (!pathExists(statePath, io)) {
    return {
      state: emptyProjectionState({
        packageName: "@catwithoutear/agent-harness-core",
        packageVersion: options.version ?? "unknown"
      })
    };
  }
  try {
    return {
      state: normalizeProjectionState(JSON.parse(io.readFileSync(statePath, "utf8")), {
        packageName: "@catwithoutear/agent-harness-core",
        packageVersion: options.version ?? "unknown",
        scope: options.scope
      })
    };
  } catch (error) {
    return {
      error: error?.code
        ? error
        : {
            code: "projection-state-migration-invalid",
            message: `cannot read projection state: ${error.message}`
          }
    };
  }
}

function projectionStatePath(targetRoot) {
  return path.join(targetRoot, ".harness", "projection-state.json");
}

function isIgnoredRuntimeArtifact(name) {
  return name === "__pycache__" || name.endsWith(".pyc") || name.endsWith(".pyo");
}

function copyPath(source, target, io = fs) {
  const stat = io.statSync(source);
  if (stat.isDirectory()) {
    io.cpSync(source, target, {
      recursive: true,
      filter: (src) => !isIgnoredRuntimeArtifact(path.basename(src))
    });
  } else {
    io.copyFileSync(source, target);
  }
}

function removeTarget(target, io = fs) {
  io.rmSync(target, { recursive: true, force: true });
}

function hashPath(target, io = fs) {
  const stat = io.statSync(target);
  if (stat.isDirectory()) {
    const hash = crypto.createHash("sha256");
    const files = listFiles(target, io);
    for (const file of files) {
      const relPath = path.relative(target, file).split(path.sep).join("/");
      hash.update(relPath);
      hash.update("\0");
      hash.update(io.readFileSync(file));
      hash.update("\0");
    }
    return hash.digest("hex");
  }
  return crypto.createHash("sha256").update(io.readFileSync(target)).digest("hex");
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function listFiles(root, io = fs) {
  const result = [];
  for (const entry of io.readdirSync(root, { withFileTypes: true })) {
    if (isIgnoredRuntimeArtifact(entry.name)) {
      continue;
    }
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      result.push(...listFiles(fullPath, io));
    } else if (entry.isFile()) {
      result.push(fullPath);
    }
  }
  return result.sort();
}

function pathExists(target, io = fs) {
  try {
    io.lstatSync(target);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
      return false;
    }
    throw error;
  }
}

function safeHashPath(target, io = fs) {
  try {
    return pathExists(target, io) ? hashPath(target, io) : null;
  } catch {
    return null;
  }
}

function targetKind(target, io = fs) {
  const stat = io.lstatSync(target);
  if (stat.isSymbolicLink()) return "symlink";
  if (stat.isDirectory()) return "directory";
  if (stat.isFile()) return "file";
  return "other";
}

function sourceKind(source, io = fs) {
  const stat = io.statSync(source);
  return stat.isDirectory() ? "directory" : "file";
}

function targetMode(target, io = fs) {
  const stat = io.statSync(target);
  return stat.mode & 0o7777;
}

function compareOperations(left, right) {
  return left.target.localeCompare(right.target) || left.id.localeCompare(right.id);
}

function compareStagedOperations(left, right) {
  return left.target.localeCompare(right.target) || left.operation.id.localeCompare(right.operation.id);
}

function safeErrorMessage(error) {
  return String(error?.message ?? error ?? "unknown error")
    .replace(/[\r\n]+/g, " ")
    .slice(0, 1000);
}

function summarizePlan(logicalRecords, physicalOperations = []) {
  const records = logicalRecords ?? [];
  const summary = {
    total: records.length,
    logical_total: records.length,
    physical_total: physicalOperations.length,
    rules: 0,
    templates: 0,
    skills: 0,
    agents: 0,
    unsupported: 0
  };
  for (const record of records) {
    if (record.status === "unsupported") {
      summary.unsupported += 1;
    }
    if (record.content_kind in summary) {
      summary[record.content_kind] += 1;
    }
  }
  return summary;
}

function pushUnique(values, value) {
  if (!values.includes(value)) {
    values.push(value);
  }
}

function cleanGitEnv() {
  const env = { ...process.env };
  for (const key of [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES"
  ]) {
    delete env[key];
  }
  return env;
}

function runGitReadOnly(targetRoot, args) {
  return execFileSync("git", ["-C", targetRoot, ...args], {
    encoding: "utf8",
    env: cleanGitEnv(),
    stdio: ["ignore", "pipe", "pipe"]
  });
}

function resolveGitExcludeContext(options, io = fs) {
  if (options.noGitExclude) {
    return { enabled: false, reason: "disabled", path: null, entries: [] };
  }
  if (options.scope !== "project") {
    return { enabled: false, reason: "non_project_scope", path: null, entries: [] };
  }
  if (!pathExists(options.targetRoot, io)) {
    return { enabled: false, reason: "not_git_repo", path: null, entries: [] };
  }
  let topLevelRaw;
  try {
    topLevelRaw = runGitReadOnly(options.targetRoot, ["rev-parse", "--show-toplevel"]).trim();
  } catch {
    return { enabled: false, reason: "not_git_repo", path: null, entries: [] };
  }
  if (!topLevelRaw) {
    return { enabled: false, reason: "not_git_repo", path: null, entries: [] };
  }
  let realTopLevel;
  let realTargetRoot;
  try {
    realTopLevel = io.realpathSync(topLevelRaw);
    realTargetRoot = io.realpathSync(options.targetRoot);
  } catch {
    return { enabled: false, reason: "not_git_repo", path: null, entries: [] };
  }
  if (realTopLevel !== realTargetRoot) {
    return { enabled: false, reason: "not_git_toplevel", path: null, entries: [] };
  }

  try {
    const excludeRelOrAbs = runGitReadOnly(options.targetRoot, ["rev-parse", "--git-path", "info/exclude"]).trim();
    if (!excludeRelOrAbs) {
      return { enabled: false, reason: "git_error", path: null, entries: [] };
    }
    const excludePath = path.resolve(options.targetRoot, excludeRelOrAbs);
    const lsFilesOut = runGitReadOnly(options.targetRoot, ["ls-files", "-z"]);
    const trackedFiles = new Set(lsFilesOut.split("\0").filter(Boolean));
    return {
      enabled: true,
      excludePath,
      trackedFiles
    };
  } catch {
    return { enabled: false, reason: "git_error", path: null, entries: [] };
  }
}

function buildTrackedPrefixes(trackedFiles) {
  const trackedPrefixes = new Set();
  for (const file of trackedFiles) {
    const parts = file.split("/");
    let prefix = "";
    for (let index = 0; index < parts.length; index += 1) {
      prefix = prefix ? `${prefix}/${parts[index]}` : parts[index];
      trackedPrefixes.add(prefix);
    }
  }
  return trackedPrefixes;
}

function computeGitExcludeEntries(operations, targetRoot, trackedFiles, io = fs, { includeStateFile = true } = {}) {
  const trackedPrefixes = buildTrackedPrefixes(trackedFiles);
  const candidateMap = new Map();

  for (const operation of operations ?? []) {
    if (!operation?.target) {
      continue;
    }
    if (!isStrictProperDescendant(operation.target, targetRoot)) {
      continue;
    }
    const consumers = operation.consumers ?? [];
    if (consumers.length > 0 && !consumers.some((consumer) => consumer.scope === "project")) {
      continue;
    }
    const rel = path.relative(path.resolve(targetRoot), path.resolve(operation.target)).split(path.sep).join("/");
    if (rel && !candidateMap.has(rel)) {
      candidateMap.set(rel, operation);
    }
  }

  if (includeStateFile || candidateMap.size > 0 || pathExists(projectionStatePath(targetRoot), io)) {
    if (!candidateMap.has(".harness/projection-state.json")) {
      candidateMap.set(".harness/projection-state.json", null);
    }
  }

  const entries = new Set();
  for (const [rel, operation] of candidateMap.entries()) {
    if (trackedFiles.has(rel) || trackedPrefixes.has(rel)) {
      continue;
    }
    const parts = rel.split("/");
    let added = false;
    if (parts.length > 1) {
      let prefix = "";
      for (let index = 0; index < parts.length - 1; index += 1) {
        prefix = prefix ? `${prefix}/${parts[index]}` : parts[index];
        if (NON_ROLLUP_PREFIXES.has(prefix)) {
          continue;
        }
        if (!trackedPrefixes.has(prefix)) {
          entries.add(`/${prefix}/`);
          added = true;
          break;
        }
      }
    }
    if (!added) {
      const targetPath = path.join(targetRoot, rel);
      let isDir = false;
      if (pathExists(targetPath, io)) {
        isDir = io.lstatSync(targetPath).isDirectory();
      } else if (operation?.strategy === "materialize-copy" && operation?.mode !== "symlink") {
        const sourcePath = operation.sources?.[0]?.path ?? operation.source;
        if (sourcePath && pathExists(sourcePath, io)) {
          isDir = io.lstatSync(sourcePath).isDirectory();
        }
      }
      entries.add(isDir ? `/${rel}/` : `/${rel}`);
    }
  }

  return [...entries].sort((left, right) => left.localeCompare(right));
}

function mergeManagedGitExcludeEntries(entries, existingEntries, trackedFiles) {
  if (entries.length === 0 || !existingEntries?.length) {
    return entries;
  }
  const trackedPrefixes = buildTrackedPrefixes(trackedFiles);
  const merged = new Set(entries);
  for (const existing of existingEntries) {
    if (!MANAGED_GIT_EXCLUDE_PREFIXES.some((prefix) => existing.startsWith(prefix))) {
      continue;
    }
    const rel = existing.replace(/^\/+/, "").replace(/\/+$/, "");
    if (!rel || trackedFiles.has(rel) || trackedPrefixes.has(rel)) {
      continue;
    }
    merged.add(existing);
  }
  return [...merged].sort((left, right) => left.localeCompare(right));
}

function preflightGitExclude(options, io = fs) {
  const ctx = resolveGitExcludeContext(options, io);
  if (!ctx.enabled) {
    return { ok: true, ctx };
  }
  let existingText = "";
  try {
    if (pathExists(ctx.excludePath, io)) {
      existingText = io.readFileSync(ctx.excludePath, "utf8");
    }
  } catch (error) {
    return {
      ok: false,
      ctx,
      error: `${ctx.excludePath}: cannot read git exclude file: ${safeErrorMessage(error)}`
    };
  }
  const parsed = parseManagedGitExcludeBlock(existingText);
  if (parsed.malformed) {
    return {
      ok: false,
      ctx,
      error: `${ctx.excludePath}: managed git exclude block is malformed`
    };
  }
  return { ok: true, ctx, existingText, parsed };
}

function parseManagedGitExcludeBlock(text) {
  const lines = text.split(/\r?\n/);
  const startIndices = [];
  const endIndices = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index] === GIT_EXCLUDE_START) {
      startIndices.push(index);
    } else if (lines[index] === GIT_EXCLUDE_END) {
      endIndices.push(index);
    }
  }
  if (startIndices.length === 0 && endIndices.length === 0) {
    return { found: false, malformed: false, entries: [], lines };
  }
  if (
    startIndices.length !== 1 ||
    endIndices.length !== 1 ||
    endIndices[0] <= startIndices[0]
  ) {
    return { found: true, malformed: true, entries: [], lines };
  }
  const start = startIndices[0];
  const end = endIndices[0];
  const entries = lines
    .slice(start + 1, end)
    .map((line) => line.trim())
    .filter(Boolean);
  return { found: true, malformed: false, start, end, entries, lines };
}

function renderManagedGitExcludeText(existingText, entries, excludePath) {
  const parsed = parseManagedGitExcludeBlock(existingText);
  if (parsed.malformed) {
    throw new Error(`${excludePath}: managed git exclude markers are malformed`);
  }
  const eol = existingText.includes("\r\n") ? "\r\n" : "\n";
  const blockLines = entries.length > 0 ? [GIT_EXCLUDE_START, ...entries, GIT_EXCLUDE_END] : [];
  if (parsed.found) {
    const before = parsed.lines.slice(0, parsed.start);
    const after = parsed.lines.slice(parsed.end + 1);
    while (after.length > 0 && after[after.length - 1] === "") {
      after.pop();
    }
    const merged = [...before, ...blockLines, ...after];
    if (blockLines.length === 0) {
      while (merged.length > 0 && merged[merged.length - 1] === "") {
        merged.pop();
      }
    }
    return merged.length > 0 ? `${merged.join(eol)}${eol}` : "";
  }
  if (blockLines.length === 0) {
    return existingText;
  }
  const trimmed = existingText.replace(/[\r\n]+$/, "");
  if (!trimmed) {
    return `${blockLines.join(eol)}${eol}`;
  }
  return `${trimmed}${eol}${eol}${blockLines.join(eol)}${eol}`;
}

function planGitExclude(operations, options, io = fs, errors = []) {
  const preflight = preflightGitExclude(options, io);
  if (!preflight.ctx.enabled) {
    return { state: "skipped", reason: preflight.ctx.reason, path: null, entries: [] };
  }
  const { ctx } = preflight;
  const rawEntries = computeGitExcludeEntries(operations, options.targetRoot, ctx.trackedFiles, io, {
    includeStateFile: true
  });
  if (!preflight.ok) {
    errors.push(preflight.error);
    return { state: "malformed", path: ctx.excludePath, entries: rawEntries };
  }
  const entries = mergeManagedGitExcludeEntries(rawEntries, preflight.parsed.entries, ctx.trackedFiles);
  const nextText = renderManagedGitExcludeText(preflight.existingText, entries, ctx.excludePath);
  return {
    state: nextText === preflight.existingText ? "up-to-date" : "planned",
    path: ctx.excludePath,
    entries
  };
}

function syncGitExclude(operations, options, io = fs, errors = []) {
  const ctx = resolveGitExcludeContext(options, io);
  if (!ctx.enabled) {
    return { state: "skipped", reason: ctx.reason, path: null, entries: [] };
  }
  try {
    const existingText = pathExists(ctx.excludePath, io) ? io.readFileSync(ctx.excludePath, "utf8") : "";
    const parsed = parseManagedGitExcludeBlock(existingText);
    if (parsed.malformed) {
      throw new Error(`${ctx.excludePath}: managed git exclude block is malformed`);
    }
    const rawEntries = computeGitExcludeEntries(operations, options.targetRoot, ctx.trackedFiles, io, {
      includeStateFile: true
    });
    const entries = mergeManagedGitExcludeEntries(rawEntries, parsed.entries, ctx.trackedFiles);
    const nextText = renderManagedGitExcludeText(existingText, entries, ctx.excludePath);
    if (nextText === existingText) {
      return { state: "up-to-date", path: ctx.excludePath, entries };
    }
    io.mkdirSync(path.dirname(ctx.excludePath), { recursive: true });
    io.writeFileSync(ctx.excludePath, nextText, "utf8");
    return {
      state: entries.length > 0 ? "updated" : "removed",
      path: ctx.excludePath,
      entries
    };
  } catch (error) {
    errors.push(`git-exclude-failed: ${safeErrorMessage(error)}`);
    return { state: "error", path: ctx.excludePath, entries: [] };
  }
}

function verifyGitExclude(operations, options, io = fs, errors = []) {
  const ctx = resolveGitExcludeContext(options, io);
  if (!ctx.enabled) {
    return { state: "skipped", reason: ctx.reason, path: null, entries: [] };
  }
  const entries = computeGitExcludeEntries(operations, options.targetRoot, ctx.trackedFiles, io, {
    includeStateFile: false
  });
  const existingText = pathExists(ctx.excludePath, io) ? io.readFileSync(ctx.excludePath, "utf8") : "";
  const parsed = parseManagedGitExcludeBlock(existingText);
  if (parsed.malformed) {
    errors.push(`${ctx.excludePath}: managed git exclude block is malformed`);
    return { state: "mismatch", path: ctx.excludePath, entries };
  }
  const parsedSet = new Set(parsed.found ? parsed.entries : []);
  const matches = entries.every((entry) => parsedSet.has(entry));
  if (!matches) {
    errors.push(`${ctx.excludePath}: managed git exclude block is missing or out of date`);
    return { state: "mismatch", path: ctx.excludePath, entries };
  }
  return { state: "verified", path: ctx.excludePath, entries };
}

function helpText() {
  return [
    "harness-project --target <path>",
    "harness-project --target <path> --dry-run --json",
    "harness-project --target <path> --verify --json",
    "harness-project --target <path> --clients codex,antigravity,dsh,pi,omp",
    "harness-project --target <path> --scope project|global",
    "harness-project --target <path> --content rules,templates,skills,subagents",
    "harness-project --target <path> --content skills --skill-pack <dir> --pack-skills glab,redmine",
    "harness-project --target <path> --content skills --skill-categories meta",
    "harness-project --target <path> --content skills --include-optional-skills",
    "harness-project --target <path> --prune-packs",
    "harness-project --target <path> --no-git-exclude",
    "harness-project --target <path> --mode copy|symlink (default: copy)",
    "harness-project --target <path> --conflict error|skip|overwrite|backup",
    "harness-project --target <path> --config <harness-project.json>",
    ""
  ].join("\n");
}
