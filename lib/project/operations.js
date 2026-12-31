import os from "node:os";
import path from "node:path";
import {
  DEFAULT_PACKAGE_NAME,
  emptyProjectionState,
  normalizeProjectionState,
  projectionOperationId,
  ProjectionStateError
} from "./projection-state.js";

const RENDER_KINDS = new Set(["agents"]);
const OPERATION_STRATEGIES = new Set([
  "materialize-copy",
  "materialize-render"
]);

export class ProjectionOperationError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "ProjectionOperationError";
    this.code = code;
    this.details = details;
  }
}

/**
 * Compile logical manifest bindings into one deterministic operation per
 * physical target. When `manifest` and `options` are supplied, prior state
 * entries are partitioned strictly within `options.scope` into:
 *   - `selectedOperations` (active targets being written/verified now)
 *   - `retainedOperations` (still-valid unselected or other-scope targets)
 *   - `retiredOperations`  (current-scope targets whose consumers are all retired)
 * Calling with 1 or 2 arguments preserves backward-compatible behavior with no
 * retirement classification.
 */
export function compileProjectionOperations(bindings, priorState = null, manifest = null, options = null) {
  if (!Array.isArray(bindings)) {
    throw new ProjectionOperationError(
      "projection-binding-invalid",
      "projection bindings must be an array"
    );
  }

  const state = priorState === null || priorState === undefined
    ? emptyProjectionState({ packageName: DEFAULT_PACKAGE_NAME })
    : normalizeProjectionState(priorState);
  const groups = new Map();

  for (const binding of bindings) {
    if (!binding || binding.target === null || binding.target === undefined) {
      continue;
    }
    const candidate = operationDescriptor(binding);
    const group = groups.get(candidate.target);
    if (!group) {
      groups.set(candidate.target, {
        candidate,
        bindings: [binding]
      });
      continue;
    }
    if (!sameMaterial(group.candidate, candidate) || !sameLogicalIdentity(group.bindings[0], binding)) {
      throw targetCollision(group.bindings[0], binding, candidate.target);
    }
    group.bindings.push(binding);
    group.candidate = mergeCandidateHashes(group.candidate, candidate);
  }

  const canEvaluateRetirement = Boolean(
    manifest && options && typeof options.scope === "string" && typeof options.targetRoot === "string"
  );
  const priorByTarget = new Map(state.operations.map((operation) => [operation.target, operation]));
  const selectedOperations = [];
  for (const group of [...groups.values()].sort((left, right) =>
    left.candidate.target.localeCompare(right.candidate.target)
  )) {
    const prior = priorByTarget.get(group.candidate.target);
    if (prior && !samePriorMaterial(prior, group)) {
      throw targetCollision(
        operationRepresentative(prior),
        group.bindings[0],
        group.candidate.target
      );
    }
    const filteredPrior = prior && canEvaluateRetirement
      ? {
          ...prior,
          consumers: (prior.consumers ?? []).filter(
            (consumer) => !isConsumerRetired(consumer, prior.target, manifest, options)
          )
        }
      : prior;
    selectedOperations.push(buildOperation(group, filteredPrior));
  }

  const selectedTargets = new Set(selectedOperations.map((operation) => operation.target));
  const retainedOperations = [];
  const retiredOperations = [];

  for (const operation of state.operations) {
    if (selectedTargets.has(operation.target)) {
      continue;
    }
    if (!canEvaluateRetirement) {
      retainedOperations.push(operation);
      continue;
    }
    const survivingConsumers = (operation.consumers ?? []).filter(
      (consumer) => !isConsumerRetired(consumer, operation.target, manifest, options)
    );
    if (survivingConsumers.length === 0) {
      retiredOperations.push(operation);
    } else if (survivingConsumers.length === operation.consumers.length) {
      retainedOperations.push(operation);
    } else {
      retainedOperations.push({
        ...operation,
        consumers: survivingConsumers
      });
    }
  }

  const operations = [...retainedOperations, ...selectedOperations].sort((left, right) =>
    left.target.localeCompare(right.target) || left.id.localeCompare(right.id)
  );
  Object.defineProperties(operations, {
    selectedTargets: {
      value: selectedTargets,
      enumerable: false
    },
    selectedOperations: {
      value: selectedOperations,
      enumerable: false
    },
    retainedOperations: {
      value: retainedOperations.sort((left, right) =>
        left.target.localeCompare(right.target) || left.id.localeCompare(right.id)
      ),
      enumerable: false
    },
    retiredOperations: {
      value: retiredOperations.sort((left, right) =>
        left.target.localeCompare(right.target) || left.id.localeCompare(right.id)
      ),
      enumerable: false
    }
  });
  return operations;
}

export function isConsumerRetired(consumer, target, manifest, options) {
  if (!consumer || consumer.scope !== options.scope) {
    return false;
  }
  const sourcePack = consumer.source_pack ?? null;
  if (sourcePack !== null) {
    if (options.prunePacks === true) {
      return true;
    }
    const loadedPack = options.loadedPacks instanceof Map
      ? options.loadedPacks.get(sourcePack)
      : null;
    if (!loadedPack) {
      return false;
    }
    if (consumer.kind !== "skills") {
      return true;
    }
    const packSkills = loadedPack.manifest?.skills;
    if (!Array.isArray(packSkills)) {
      return true;
    }
    const packSkill = packSkills.find((entry) => entry.id === consumer.asset_id);
    if (!packSkill) {
      return true;
    }
    const clientDescriptor = manifest.clients?.[consumer.client];
    if (!clientDescriptor) {
      return true;
    }
    if (Array.isArray(packSkill.clients) && !packSkill.clients.includes(consumer.client)) {
      return true;
    }
    const templates = clientDescriptor.targets?.[options.scope]?.[consumer.kind] ?? [];
    if (!Array.isArray(templates) || templates.length === 0) {
      return true;
    }
    const legalTargets = new Set(
      templates.map((template) =>
        normalizeComparableTarget(resolveManifestTarget(template, packSkill, consumer.client, options.targetRoot))
      )
    );
    return !legalTargets.has(normalizeComparableTarget(target));
  }

  const assetsOfKind = manifest.assets?.[consumer.kind];
  if (!Array.isArray(assetsOfKind)) {
    return true;
  }
  const asset = assetsOfKind.find((entry) => entry.id === consumer.asset_id);
  if (!asset) {
    return true;
  }
  if (consumer.client === "shared") {
    const legalTargets = legalSharedTargets(consumer.kind, asset, manifest, options);
    return !legalTargets.has(normalizeComparableTarget(target));
  }
  const clientDescriptor = manifest.clients?.[consumer.client];
  if (!clientDescriptor) {
    return true;
  }
  if (!asset.clients?.includes(consumer.client)) {
    return true;
  }
  const templates = clientDescriptor.targets?.[options.scope]?.[consumer.kind] ?? [];
  if (!Array.isArray(templates) || templates.length === 0) {
    return true;
  }
  const legalTargets = new Set(
    templates.map((template) =>
      normalizeComparableTarget(resolveManifestTarget(template, asset, consumer.client, options.targetRoot))
    )
  );
  return !legalTargets.has(normalizeComparableTarget(target));
}

function legalSharedTargets(kind, asset, manifest, options) {
  const result = new Set();
  if (kind === "rules" || kind === "templates") {
    const template = asset.target ?? `${kind}/${asset.runtimeName ?? asset.id}`;
    result.add(normalizeComparableTarget(resolveManifestTarget(template, asset, "shared", options.targetRoot)));
  } else if (kind === "agents") {
    const template = manifest.sharedTargets?.agents?.[options.scope];
    if (typeof template === "string" && template.length > 0) {
      result.add(normalizeComparableTarget(resolveManifestTarget(template, asset, "shared", options.targetRoot)));
    }
  }
  return result;
}

function resolveManifestTarget(template, asset, client, targetRoot) {
  const rendered = template
    .replaceAll("<runtimeName>", asset.runtimeName ?? asset.id)
    .replaceAll("<assetId>", asset.id)
    .replaceAll("<client>", client);
  const resolved = rendered.startsWith("~/")
    ? path.join(os.homedir(), rendered.slice(2))
    : path.join(targetRoot, rendered);
  return stripTrailingSeparators(path.resolve(resolved));
}

function normalizeComparableTarget(target) {
  return stripTrailingSeparators(path.resolve(target));
}

function stripTrailingSeparators(target) {
  const parsed = path.parse(target);
  let normalized = target;
  while (normalized.length > parsed.root.length && /[/\\]$/.test(normalized)) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

function operationDescriptor(binding) {
  const target = requiredString(binding.target, "binding.target");
  const source = requiredString(binding.source, `binding ${target} source`);
  const strategy = binding.strategy ?? defaultStrategy(binding);
  const mode = binding.physical_mode ?? defaultMode(binding, strategy);
  const renderer = binding.renderer === undefined
    ? defaultRenderer(binding, strategy)
    : nullableString(binding.renderer, `binding ${target} renderer`);
  if (!OPERATION_STRATEGIES.has(strategy)) {
    throw new ProjectionOperationError(
      "projection-binding-invalid",
      `${target}: unsupported projection operation strategy ${strategy}`,
      { target, strategy }
    );
  }
  return {
    target,
    strategy,
    mode,
    renderer,
    source,
    source_hash: nullableHash(binding.source_hash),
    desired_hash: nullableHash(binding.desired_hash)
  };
}

function defaultStrategy(binding) {
  return RENDER_KINDS.has(binding.content_kind)
    ? "materialize-render"
    : "materialize-copy";
}

function defaultMode(binding, strategy) {
  if (strategy === "materialize-render") {
    return "render";
  }
  return binding.mode ?? "copy";
}

function defaultRenderer(binding, strategy) {
  if (strategy === "materialize-render") {
    if (binding.content_kind === "agents") {
      return `${binding.client ?? "generic"}-agent@1`;
    }
    return "managed-render@1";
  }
  return null;
}

function buildOperation(group, prior) {
  const representativeBinding = [...group.bindings].sort(compareBindings)[0];
  const candidate = group.candidate;
  const consumers = mergeConsumers(
    prior?.consumers ?? [],
    group.bindings.map(consumerForBinding)
  );
  const sourceHash = candidate.source_hash ?? prior?.sources?.[0]?.hash ?? null;
  const desiredHash = candidate.desired_hash ?? prior?.desired_hash ?? null;
  const operation = {
    ...representativeBinding,
    id: projectionOperationId(candidate.strategy, candidate.target),
    target: candidate.target,
    strategy: candidate.strategy,
    mode: candidate.mode,
    renderer: candidate.renderer,
    sources: [{ path: candidate.source, hash: sourceHash }],
    desired_hash: desiredHash,
    consumers,
    status: "planned"
  };
  const selectedConsumers = mergeConsumers([], group.bindings.map(consumerForBinding));
  Object.defineProperties(operation, {
    selectedConsumers: {
      value: selectedConsumers,
      enumerable: false
    },
    logicalBindings: {
      value: [...group.bindings].sort(compareBindings),
      enumerable: false
    }
  });
  return operation;
}

function sameMaterial(left, right) {
  if (
    left.target !== right.target ||
    left.strategy !== right.strategy ||
    left.mode !== right.mode ||
    left.renderer !== right.renderer ||
    left.source !== right.source
  ) {
    return false;
  }
  if (left.desired_hash !== null && right.desired_hash !== null && left.desired_hash !== right.desired_hash) {
    return false;
  }
  return true;
}

function samePriorMaterial(prior, group) {
  const candidate = group.candidate;
  if (
    prior.target !== candidate.target ||
    prior.strategy !== candidate.strategy ||
    prior.mode !== candidate.mode ||
    (prior.renderer ?? null) !== (candidate.renderer ?? null)
  ) {
    return false;
  }
  const priorConsumers = prior.consumers ?? [];
  return group.bindings.every((binding) => {
    const id = bindingIdentity(binding);
    const matching = priorConsumers.filter((consumer) => consumerIdentity(consumer) === id);
    if (matching.length === 0) {
      return false;
    }
    const incomingPack = binding.source_pack ?? null;
    return matching.every(
      (consumer) =>
        (consumer.source_pack ?? null) === null ||
        incomingPack === consumer.source_pack
    );
  });
}

function sameLogicalIdentity(left, right) {
  return (
    bindingIdentity(left) === bindingIdentity(right) &&
    (left.source_pack ?? null) === (right.source_pack ?? null)
  );
}

function bindingIdentity(binding) {
  return consumerIdentity(consumerForBinding(binding));
}

function consumerIdentity(consumer) {
  return [consumer.asset_id, consumer.kind ?? consumer.content_kind].join("\0");
}

function mergeCandidateHashes(left, right) {
  return {
    ...left,
    source_hash: left.source_hash ?? right.source_hash,
    desired_hash: left.desired_hash ?? right.desired_hash
  };
}

function consumerForBinding(binding) {
  const consumer = {
    asset_id: requiredString(binding.asset_id, `binding ${binding.target} asset_id`),
    kind: requiredString(binding.content_kind ?? binding.kind, `binding ${binding.target} kind`),
    client: requiredString(binding.client, `binding ${binding.target} client`),
    scope: typeof binding.scope === "string" && binding.scope.length > 0 ? binding.scope : "project"
  };
  if (binding.source_pack !== undefined && binding.source_pack !== null) {
    consumer.source_pack = requiredString(binding.source_pack, `binding ${binding.target} source_pack`);
  }
  return consumer;
}

function mergeConsumers(prior, current) {
  const byKey = new Map();
  for (const consumer of [...prior, ...current]) {
    const normalized = consumerForState(consumer);
    byKey.set(consumerDedupeKey(normalized), normalized);
  }
  return [...byKey.values()].sort((left, right) => consumerKey(left).localeCompare(consumerKey(right)));
}

function consumerForState(consumer) {
  if (!consumer || typeof consumer !== "object") {
    throw new ProjectionStateError(
      "projection-state-migration-invalid",
      "projection operation consumer must be an object"
    );
  }
  const normalized = {
    asset_id: requiredString(consumer.asset_id, "consumer.asset_id"),
    kind: requiredString(consumer.kind ?? consumer.content_kind, "consumer.kind"),
    client: requiredString(consumer.client, "consumer.client"),
    scope: requiredString(consumer.scope, "consumer.scope")
  };
  if (consumer.source_pack !== undefined && consumer.source_pack !== null) {
    if (typeof consumer.source_pack !== "string" || consumer.source_pack.length === 0) {
      throw new ProjectionStateError(
        "projection-state-migration-invalid",
        "consumer.source_pack must be a non-empty string"
      );
    }
    normalized.source_pack = consumer.source_pack;
  }
  return normalized;
}

function operationRepresentative(operation) {
  const source = operation.sources?.[0];
  const consumer = operation.consumers?.[0];
  return {
    asset_id: consumer?.asset_id ?? operation.id,
    content_kind: consumer?.kind ?? "unknown",
    client: consumer?.client ?? "unknown",
    scope: consumer?.scope ?? "unknown",
    source_pack: consumer?.source_pack ?? null,
    source: source?.path ?? "unknown",
    target: operation.target,
    mode: operation.mode,
    strategy: operation.strategy,
    renderer: operation.renderer,
    desired_hash: operation.desired_hash
  };
}

function targetCollision(existing, incoming, target) {
  return new ProjectionOperationError(
    "projection-target-collision",
    `${target}: incompatible logical bindings cannot share one physical target`,
    {
      target,
      existing: bindingDetails(existing),
      incoming: bindingDetails(incoming)
    }
  );
}

function bindingDetails(binding) {
  return {
    asset_id: binding.asset_id,
    client: binding.client,
    scope: binding.scope,
    source_pack: binding.source_pack ?? null,
    source: binding.source,
    mode: binding.mode,
    strategy: binding.strategy,
    renderer: binding.renderer
  };
}

function compareBindings(left, right) {
  return consumerKey(consumerForBinding(left)).localeCompare(consumerKey(consumerForBinding(right))) ||
    String(left.source).localeCompare(String(right.source));
}

function consumerDedupeKey(consumer) {
  return [consumer.asset_id, consumer.kind, consumer.client, consumer.scope].join("\0");
}

function consumerKey(consumer) {
  return [
    consumer.asset_id,
    consumer.kind,
    consumer.client,
    consumer.scope,
    consumer.source_pack ?? ""
  ].join("\0");
}

function requiredString(value, label) {
  if (typeof value !== "string" || value.length === 0) {
    throw new ProjectionOperationError("projection-binding-invalid", `${label} must be a non-empty string`);
  }
  return value;
}

function nullableString(value, label) {
  if (value === null || value === undefined) {
    return null;
  }
  return requiredString(value, label);
}

function nullableHash(value) {
  if (value === null || value === undefined) {
    return null;
  }
  return requiredString(value, "projection hash");
}
