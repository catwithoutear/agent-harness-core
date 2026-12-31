export const DEFAULT_BOOLEAN_FLAGS = new Set([
  "json",
  "help",
  "dry-run",
  "verify",
  "status",
  "all-active",
  "prune-packs",
  "no-git-exclude",
  "include-optional-skills",
  "force",
  "apply",
  "check",
  "paths-only",
  "allow-config-target-override"
]);

export function parseArgs(argv, options = {}) {
  const booleanFlags = options.booleanFlags
    ? new Set(options.booleanFlags)
    : DEFAULT_BOOLEAN_FLAGS;
  const positionalIndices = [];
  const result = {
    flags: new Set(),
    values: new Map(),
    multiValues: new Map(),
    positionals: []
  };
  Object.defineProperty(result, "positionalIndices", {
    value: positionalIndices,
    enumerable: false
  });

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      result.positionals.push(token);
      positionalIndices.push(index);
      continue;
    }

    const eq = token.indexOf("=");
    if (eq !== -1) {
      const name = token.slice(2, eq);
      const value = token.slice(eq + 1);
      result.values.set(name, value);
      appendMultiValue(result.multiValues, name, value);
      continue;
    }

    const name = token.slice(2);
    if (booleanFlags.has(name)) {
      result.flags.add(name);
      continue;
    }

    const next = argv[index + 1];
    if (next !== undefined && !next.startsWith("-")) {
      result.values.set(name, next);
      appendMultiValue(result.multiValues, name, next);
      index += 1;
    } else {
      result.flags.add(name);
    }
  }

  return result;
}

function appendMultiValue(multiValues, name, value) {
  const list = multiValues.get(name);
  if (list) {
    list.push(value);
  } else {
    multiValues.set(name, [value]);
  }
}

export function hasFlag(parsed, name) {
  if (parsed.values.has(name)) {
    return parsed.values.get(name) === "true";
  }
  return parsed.flags.has(name);
}

export function printJson(payload) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}
