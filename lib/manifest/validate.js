import fs from "node:fs";
import path from "node:path";

const SUPPORTED_CLIENTS = new Set(["codex", "antigravity", "dsh", "pi", "omp"]);
const SKILL_CATEGORIES = new Set([
  "entry",
  "workflow",
  "change",
  "knowledge",
  "operations",
  "review",
  "meta"
]);
const SKILL_AUDIENCES = new Set(["user", "model"]);
const TEMPLATE_VARIABLES = new Set(["runtimeName", "assetId", "client"]);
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
  requireObject(manifest, "sharedTargets", errors);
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

  validateSharedTargets(manifest.sharedTargets, errors);

  const clientIds = new Set(Object.keys(clients));
  const assets = manifest.assets && typeof manifest.assets === "object"
    ? manifest.assets
    : {};
  const projectedTargets = new Map();

  for (const retiredKey of ["commands", "hooks", "tools"]) {
    if (assets[retiredKey] !== undefined) {
      errors.push(`assets.${retiredKey} is retired and must not be declared`);
    }
  }

  validateRules(assets.rules, { packageRoot, clientIds, errors });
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
    clients,
    sharedTargets: manifest.sharedTargets
  });
  validateTemplates(assets.templates, { packageRoot, clientIds, errors });

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      clients: clientIds.size,
      rules: countArray(assets.rules),
      skills: countArray(assets.skills),
      agents: countArray(assets.agents),
      templates: countArray(assets.templates)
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

function validateSharedTargets(sharedTargets, errors) {
  if (!sharedTargets || typeof sharedTargets !== "object" || Array.isArray(sharedTargets)) {
    return;
  }
  const agents = sharedTargets.agents;
  if (!agents || typeof agents !== "object" || Array.isArray(agents)) {
    errors.push("sharedTargets.agents must be an object");
    return;
  }
  for (const scope of ["project", "global"]) {
    validateTargetTemplate(`sharedTargets.agents.${scope}`, agents[scope], errors);
  }
  if (agents.strategy !== "materialize-copy") {
    errors.push("sharedTargets.agents.strategy must be materialize-copy");
  }
}

function validateClientDescriptor(clientId, descriptor, errors) {
  if (!descriptor || typeof descriptor !== "object" || Array.isArray(descriptor)) {
    errors.push(`client ${clientId} descriptor must be an object`);
    return;
  }
  requireObject(descriptor, "targets", errors, `client ${clientId}`);
  requireObject(descriptor, "capabilities", errors, `client ${clientId}`);

  const capabilities = descriptor.capabilities ?? {};
  for (const retired of ["commands", "hooks"]) {
    if (capabilities[retired] !== undefined) {
      errors.push(`client ${clientId} capabilities.${retired} is retired and must not be declared`);
    }
  }

  const targets = descriptor.targets ?? {};
  for (const scope of ["project", "global"]) {
    const scopeTargets = targets[scope];
    if (!scopeTargets || typeof scopeTargets !== "object" || Array.isArray(scopeTargets)) {
      errors.push(`client ${clientId} targets.${scope} must be an object`);
      continue;
    }
    if (capabilities.subagents === true) {
      if (!Array.isArray(scopeTargets.agents) || scopeTargets.agents.length === 0) {
        errors.push(`client ${clientId} targets.${scope}.agents must be a non-empty array when capabilities.subagents is true`);
      }
    }
    for (const [kind, templates] of Object.entries(scopeTargets)) {
      if (kind === "commands" || kind === "hooks") {
        errors.push(`client ${clientId} targets.${scope}.${kind} is retired and must not be declared`);
        continue;
      }
      if (kind === "agents" && capabilities.subagents === false) {
        if (!Array.isArray(templates) || templates.length === 0) {
          continue;
        }
      }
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

function validateRules(rules, context) {
  validateOptionalArray(rules, "assets.rules", context.errors);
  for (const rule of rules ?? []) {
    requireAssetFields(rule, "rule", context);
    if (rule.selfOnly !== undefined && typeof rule.selfOnly !== "boolean") {
      context.errors.push(`rule ${rule.id} selfOnly must be a boolean`);
    }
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
    validateProjectionCollisions(skill, "skills", context);
  }
}

function validateAgents(agents, context) {
  validateOptionalArray(agents, "assets.agents", context.errors);
  const sharedSeen = new Map();
  for (const agent of agents ?? []) {
    requireAssetFields(agent, "agent", context);
    if (!isKebabCase(agent.runtimeName)) {
      context.errors.push(`agent ${agent.id} runtimeName must be kebab-case`);
    }
    if (typeof agent.writable !== "boolean") {
      context.errors.push(`agent ${agent.id} must declare boolean writable`);
    }
    if (agent.kind !== undefined) {
      context.errors.push(`agent ${agent.id} kind is retired and must not be declared`);
    }
    if (typeof agent.source === "string" && !agent.source.startsWith("agents/")) {
      context.errors.push(`agent ${agent.id} source must live under agents/: ${agent.source}`);
    }
    validateProjectionCollisions(agent, "agents", context);
    const sharedTemplate = context.sharedTargets?.agents?.project;
    if (typeof sharedTemplate === "string") {
      const rendered = sharedTemplate
        .replaceAll("<runtimeName>", agent.runtimeName)
        .replaceAll("<assetId>", agent.id)
        .replaceAll("<client>", "shared");
      const existing = sharedSeen.get(rendered);
      if (existing) {
        context.errors.push(`shared agent projection collision: ${agent.id} and ${existing} both target ${rendered}`);
      } else {
        sharedSeen.set(rendered, agent.id);
      }
    }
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
