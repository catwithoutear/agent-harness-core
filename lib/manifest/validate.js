import fs from "node:fs";
import path from "node:path";

const SUPPORTED_CLIENTS = new Set(["codex", "claude", "opencode", "omp", "zcode", "antigravity"]);
const SKILL_CATEGORIES = new Set([
  "entry",
  "workflow",
  "change",
  "knowledge",
  "operations",
  "review",
  "meta",
  "third-party"
]);
const SKILL_AUDIENCES = new Set(["user", "model"]);
const AGENT_KINDS = new Set(["coordinator", "specialist"]);
const TEMPLATE_VARIABLES = new Set(["runtimeName", "assetId", "client"]);
const COMMAND_RUNTIME_NAME_RE = /^[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)+$/;
const HOOK_METADATA_FIELDS = new Set([
  "support",
  "event",
  "matcher",
  "effect",
  "adapter_runtime_name"
]);
const HOOK_METADATA_SUPPORTS = new Set(["native", "unsupported"]);
const HOOK_METADATA_EVENTS = new Set([
  "SessionStart",
  "UserPromptSubmit",
  "PreToolUse",
  "PermissionRequest",
  "PostToolUse",
  "PostToolUseFailure",
  "Stop"
]);
const HOOK_METADATA_EFFECTS = new Set(["additionalContext"]);
const D_BACKUP_ONLY_TOKENS = [
  "DBackup",
  "dbackup2",
  "dbackup3",
  "dbackup-change-",
  "quick-project",
  "Redmine",
  "Jenkins",
  "Pi default"
];

export function loadManifest(packageRoot) {
  const manifestPath = path.join(packageRoot, "harness.manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  return { manifest, manifestPath };
}

export function validateManifest(manifest, options = {}) {
  const packageRoot = options.packageRoot ?? process.cwd();
  const errors = [];
  const warnings = [];

  requireString(manifest, "name", errors);
  requireString(manifest, "version", errors);
  requireObject(manifest, "clients", errors);
  requireObject(manifest, "commands", errors);
  requireObject(manifest, "assets", errors);

  const clients = manifest.clients && typeof manifest.clients === "object"
    ? manifest.clients
    : {};
  for (const [clientId, descriptor] of Object.entries(clients)) {
    if (!SUPPORTED_CLIENTS.has(clientId)) {
      errors.push(`unsupported client: ${clientId}`);
    }
    validateClientDescriptor(clientId, descriptor, errors);
  }

  const clientIds = new Set(Object.keys(clients));
  const assets = manifest.assets && typeof manifest.assets === "object"
    ? manifest.assets
    : {};
  const projectedTargets = new Map();

  validateRules(assets.rules, { packageRoot, clientIds, errors });
  validateCommands(assets.commands, {
    packageRoot,
    clientIds,
    errors,
    projectedTargets,
    clients
  });
  validateSkills(assets.skills, {
    packageRoot,
    clientIds,
    errors,
    warnings,
    projectedTargets,
    clients
  });
  validateAgents(assets.agents, {
    packageRoot,
    clientIds,
    errors,
    projectedTargets,
    clients
  });
  validateHooks(assets.hooks, { packageRoot, clientIds, errors });
  validateTemplates(assets.templates, { packageRoot, clientIds, errors });
  validateOptionalArray(assets.tools, "assets.tools", errors);
  validateIntegrations(manifest.integrations, { packageRoot, errors });

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      clients: clientIds.size,
      rules: countArray(assets.rules),
      commands: countArray(assets.commands),
      skills: countArray(assets.skills),
      agents: countArray(assets.agents),
      hooks: countArray(assets.hooks),
      templates: countArray(assets.templates),
      tools: countArray(assets.tools)
    }
  };
}

export function validateCurrentManifest(packageRoot = process.cwd()) {
  const { manifest, manifestPath } = loadManifest(packageRoot);
  return {
    manifestPath,
    ...validateManifest(manifest, { packageRoot })
  };
}

function validateIntegrations(integrations, { packageRoot, errors }) {
  if (integrations === undefined) return;
  if (!integrations || typeof integrations !== "object" || Array.isArray(integrations)) {
    errors.push("integrations must be an object"); return;
  }
  const dsh = integrations.dsh;
  if (dsh === undefined) return; // host-plugin integrations are optional
  if (!dsh || typeof dsh !== "object" || Array.isArray(dsh)) {
    errors.push("integrations.dsh must be an object when present"); return;
  }
  if (dsh.kind !== "host-plugin" || dsh.enabledByDefault !== false) {
    errors.push("integrations.dsh must be an optional host-plugin");
  }
  for (const field of ["entry", "bundle"]) {
    const value = dsh[field];
    if (typeof value !== "string" || value === "" || path.isAbsolute(value)
      || value.split(/[\\/]/).includes("..")) {
      errors.push(`integrations.dsh ${field} must be a package-relative path`); continue;
    }
    const target = path.join(packageRoot, value);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) errors.push(`integrations.dsh ${field} is missing: ${value}`);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"));
  if (pkg.main !== `./${dsh.entry}` || pkg.dsh?.bundle?.patch !== `./${dsh.bundle}`) {
    errors.push("integrations.dsh entry/bundle must match package main/dsh.bundle.patch");
  }
  for (const directory of ["lib/", "locale/"]) {
    if (!pkg.files?.includes(directory)) errors.push(`DSH package files must include ${directory}`);
  }
  for (const locale of ["en", "zh"]) {
    if (!fs.existsSync(path.join(packageRoot, `locale/${locale}.json`))) errors.push(`DSH locale is missing: ${locale}`);
  }
}

function validateClientDescriptor(clientId, descriptor, errors) {
  if (!descriptor || typeof descriptor !== "object" || Array.isArray(descriptor)) {
    errors.push(`client ${clientId} descriptor must be an object`);
    return;
  }
  requireObject(descriptor, "targets", errors, `client ${clientId}`);
  requireObject(descriptor, "capabilities", errors, `client ${clientId}`);
  validateClientCapabilities(clientId, descriptor.capabilities, errors);

  const targets = descriptor.targets ?? {};
  for (const scope of ["project", "global"]) {
    const scopeTargets = targets[scope];
    if (!scopeTargets || typeof scopeTargets !== "object" || Array.isArray(scopeTargets)) {
      errors.push(`client ${clientId} targets.${scope} must be an object`);
      continue;
    }
    for (const [kind, templates] of Object.entries(scopeTargets)) {
      if (!Array.isArray(templates) || templates.length === 0) {
        errors.push(`client ${clientId} targets.${scope}.${kind} must be a non-empty array`);
        continue;
      }
      for (const template of templates) {
        validateTargetTemplate(`client ${clientId} targets.${scope}.${kind}`, template, errors);
      }
    }
  }
}

function validateClientCapabilities(clientId, capabilities, errors) {
  if (!capabilities || typeof capabilities !== "object" || Array.isArray(capabilities)) {
    return;
  }
  validateProjectionCapability(`client ${clientId} capabilities.commands`, capabilities.commands, errors);
  validateHookCapabilities(clientId, capabilities.hooks, errors);
}

function validateHookCapabilities(clientId, hooks, errors) {
  if (hooks === undefined) {
    return;
  }
  const label = `client ${clientId} capabilities.hooks`;
  if (!hooks || typeof hooks !== "object" || Array.isArray(hooks)) {
    errors.push(`${label} must be an object`);
    return;
  }
  for (const [intent, value] of Object.entries(hooks)) {
    if (isCapabilityValue(value)) {
      continue;
    }
    validateHookMetadata(`${label}.${intent}`, value, errors);
  }
}

function validateHookMetadata(label, metadata, errors) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    errors.push(`${label} must be a capability value or metadata object`);
    return;
  }
  for (const field of Object.keys(metadata)) {
    if (!HOOK_METADATA_FIELDS.has(field)) {
      errors.push(`${label}.${field} is not a supported Hook metadata field`);
    }
  }

  if (!HOOK_METADATA_SUPPORTS.has(metadata.support)) {
    errors.push(`${label}.support must be native or unsupported`);
  }
  if (metadata.event !== undefined && !HOOK_METADATA_EVENTS.has(metadata.event)) {
    errors.push(`${label}.event must be a supported native Hook event`);
  }
  if (
    metadata.matcher !== undefined &&
    metadata.matcher !== null &&
    typeof metadata.matcher !== "string"
  ) {
    errors.push(`${label}.matcher must be a string or null`);
  }
  if (metadata.effect !== undefined && !HOOK_METADATA_EFFECTS.has(metadata.effect)) {
    errors.push(`${label}.effect must be additionalContext`);
  }
  if (
    metadata.adapter_runtime_name !== undefined &&
    (typeof metadata.adapter_runtime_name !== "string" || metadata.adapter_runtime_name.length === 0)
  ) {
    errors.push(`${label}.adapter_runtime_name must be a non-empty string`);
  }

  if (metadata.support === "native") {
    if (!HOOK_METADATA_EVENTS.has(metadata.event)) {
      errors.push(`${label}.event is required for native Hook metadata`);
    }
    if (metadata.effect !== "additionalContext") {
      errors.push(`${label}.effect is required for native Hook metadata`);
    }
    if (
      typeof metadata.adapter_runtime_name !== "string" ||
      metadata.adapter_runtime_name.length === 0
    ) {
      errors.push(`${label}.adapter_runtime_name is required for native Hook metadata`);
    }
  }
}

function validateProjectionCapability(label, value, errors) {
  if (value === undefined) {
    return;
  }
  if (isCapabilityValue(value)) {
    return;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    errors.push(`${label} must be a boolean, status string, or scope object`);
    return;
  }
  for (const scope of ["project", "global"]) {
    if (!(scope in value)) {
      errors.push(`${label}.${scope} must be declared`);
      continue;
    }
    if (!isCapabilityValue(value[scope])) {
      errors.push(`${label}.${scope} must be a boolean or status string`);
    }
  }
}

function isCapabilityValue(value) {
  return typeof value === "boolean" || value === "warning" || value === "deprecated" || value === "source-confirmed";
}

function validateRules(rules, context) {
  validateOptionalArray(rules, "assets.rules", context.errors);
  for (const rule of rules ?? []) {
    requireAssetFields(rule, "rule", context);
    if (rule.selfOnly !== undefined && typeof rule.selfOnly !== "boolean") {
      context.errors.push(`rule ${rule.id} selfOnly must be a boolean`);
    }
  }
}

function validateCommands(commands, context) {
  validateOptionalArray(commands, "assets.commands", context.errors);
  for (const command of commands ?? []) {
    requireAssetFields(command, "command", context);
    if (!COMMAND_RUNTIME_NAME_RE.test(command.runtimeName ?? "")) {
      context.errors.push(`command ${command.id} runtimeName must be namespaced like namespace/name`);
    }
    validateProjectionCollisions(command, "commands", context);
  }
}

function validateSkills(skills, context) {
  validateOptionalArray(skills, "assets.skills", context.errors);
  for (const skill of skills ?? []) {
    requireAssetFields(skill, "skill", context);
    if (!isKebabCase(skill.runtimeName)) {
      context.errors.push(`skill ${skill.id} runtimeName must be kebab-case`);
    }
    if (!SKILL_CATEGORIES.has(skill.category)) {
      context.errors.push(`skill ${skill.id} has unsupported category: ${skill.category}`);
    }
    if (!SKILL_AUDIENCES.has(skill.audience)) {
      context.errors.push(`skill ${skill.id} has unsupported audience: ${skill.audience}`);
    }
    if (!Array.isArray(skill.triggers) || skill.triggers.length === 0) {
      context.errors.push(`skill ${skill.id} must declare triggers`);
    }
    validateProjectionCollisions(skill, "skills", context);
  }
}

function validateAgents(agents, context) {
  validateOptionalArray(agents, "assets.agents", context.errors);
  for (const agent of agents ?? []) {
    requireAssetFields(agent, "agent", context);
    if (!isKebabCase(agent.runtimeName)) {
      context.errors.push(`agent ${agent.id} runtimeName must be kebab-case`);
    }
    if (!AGENT_KINDS.has(agent.kind)) {
      context.errors.push(`agent ${agent.id} has unsupported kind: ${agent.kind}`);
    }
    validateProjectionCollisions(agent, "agents", context);
  }
}

function validateTemplates(templates, context) {
  validateOptionalArray(templates, "assets.templates", context.errors);
  for (const template of templates ?? []) {
    requireAssetFields(template, "template", context);
    if (typeof template.target !== "string" || template.target.length === 0) {
      context.errors.push(`template ${template.id} must declare target`);
    }
  }
}

function validateHooks(hooks, context) {
  validateOptionalArray(hooks, "assets.hooks", context.errors);
  for (const hook of hooks ?? []) {
    requireAssetFields(hook, "hook", context);
    if (typeof hook.intent !== "string" || hook.intent.length === 0) {
      context.errors.push(`hook ${hook.id ?? "<unknown>"} must declare intent`);
    }
  }
}

function requireAssetFields(asset, kind, context) {
  if (!asset || typeof asset !== "object" || Array.isArray(asset)) {
    context.errors.push(`${kind} asset must be an object`);
    return;
  }
  for (const field of ["id", "source", "description", "clients"]) {
    if (field === "clients") {
      if (!Array.isArray(asset.clients) || asset.clients.length === 0) {
        context.errors.push(`${kind} ${asset.id ?? "<unknown>"} must declare clients`);
      }
      continue;
    }
    if (typeof asset[field] !== "string" || asset[field].length === 0) {
      context.errors.push(`${kind} ${asset.id ?? "<unknown>"} must declare ${field}`);
    }
  }
  for (const client of asset.clients ?? []) {
    if (!context.clientIds.has(client)) {
      context.errors.push(`${kind} ${asset.id} references unknown client: ${client}`);
    }
  }
  if (typeof asset.source === "string") {
    const sourcePath = path.join(context.packageRoot, asset.source);
    if (!fs.existsSync(sourcePath)) {
      context.errors.push(`${kind} ${asset.id} source is missing: ${asset.source}`);
    }
    for (const token of D_BACKUP_ONLY_TOKENS) {
      if (asset.source.includes(token)) {
        context.errors.push(`${kind} ${asset.id} source contains project-only token: ${token}`);
      }
    }
  }
}

function validateProjectionCollisions(asset, kind, context) {
  for (const clientId of asset.clients ?? []) {
    const templates = context.clients[clientId]?.targets?.project?.[kind] ?? [];
    for (const template of templates) {
      const rendered = template
        .replaceAll("<runtimeName>", asset.runtimeName)
        .replaceAll("<assetId>", asset.id)
        .replaceAll("<client>", clientId);
      const key = `${clientId}:${rendered}`;
      const existing = context.projectedTargets.get(key);
      if (existing) {
        context.errors.push(`projection collision: ${asset.id} and ${existing} both target ${key}`);
      } else {
        context.projectedTargets.set(key, asset.id);
      }
    }
  }
}

function validateTargetTemplate(label, template, errors) {
  if (typeof template !== "string" || template.length === 0) {
    errors.push(`${label} target template must be a string`);
    return;
  }
  const matches = template.matchAll(/<([^>]+)>/g);
  for (const match of matches) {
    if (!TEMPLATE_VARIABLES.has(match[1])) {
      errors.push(`${label} target template uses unsupported variable: ${match[1]}`);
    }
  }
}

function requireString(object, field, errors, prefix = "manifest") {
  if (typeof object?.[field] !== "string" || object[field].length === 0) {
    errors.push(`${prefix} must declare string ${field}`);
  }
}

function requireObject(object, field, errors, prefix = "manifest") {
  if (!object?.[field] || typeof object[field] !== "object" || Array.isArray(object[field])) {
    errors.push(`${prefix} must declare object ${field}`);
  }
}

function validateOptionalArray(value, label, errors) {
  if (value !== undefined && !Array.isArray(value)) {
    errors.push(`${label} must be an array`);
  }
}

function countArray(value) {
  return Array.isArray(value) ? value.length : 0;
}

function isKebabCase(value) {
  return typeof value === "string" && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value);
}
