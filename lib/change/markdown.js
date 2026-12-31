import fs from "node:fs";
import path from "node:path";

const FRONT_MATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

export function readText(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

export function writeText(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, text, "utf8");
}

export function parseFrontMatterText(text) {
  const match = text.match(FRONT_MATTER_RE);
  if (!match) {
    return null;
  }
  const data = {};
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#") || !line.includes(":")) {
      continue;
    }
    const index = line.indexOf(":");
    data[line.slice(0, index).trim()] = parseScalar(line.slice(index + 1));
  }
  return data;
}

export function parseFrontMatter(filePath) {
  if (!fs.existsSync(filePath) || path.extname(filePath) !== ".md") {
    return null;
  }
  return parseFrontMatterText(readText(filePath));
}

export function stripOuterQuotes(value) {
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

export function parseScalar(value) {
  const trimmed = value.trim();
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const body = trimmed.slice(1, -1).trim();
    if (!body) {
      return [];
    }
    return body.split(",").map((item) => stripOuterQuotes(item.trim()));
  }
  return stripOuterQuotes(trimmed);
}

export function formatFrontMatterLine(key, value) {
  if (Array.isArray(value)) {
    return `${key}: [${value.join(", ")}]`;
  }
  if (key === "description") {
    return `${key}: "${value}"`;
  }
  return `${key}: ${value}`;
}

export function frontMatter(artifact, status, tags, description, extraFields = {}) {
  const lines = [
    "---",
    `artifact: ${artifact}`,
    `status: ${status}`,
    `tags: [${tags.join(", ")}]`,
    `description: "${description}"`
  ];
  for (const [key, value] of Object.entries(extraFields)) {
    if (value === undefined || value === null) {
      continue;
    }
    if (Array.isArray(value) && value.length === 0) {
      continue;
    }
    lines.push(formatFrontMatterLine(key, value));
  }
  lines.push("---", "");
  return lines.join("\n");
}

export function updateFrontMatter(text, updates) {
  const match = text.match(/^---(\r?\n)([\s\S]*?)(\r?\n)---(\r?\n|$)/);
  if (!match) {
    throw new Error("missing YAML front matter");
  }
  const newline = match[1];
  const headerLines = match[2].split(/\r?\n/);
  const pending = new Map();
  for (const [key, value] of Object.entries(updates)) {
    if (value !== undefined) {
      pending.set(key, formatFrontMatterLine(key, value));
    }
  }
  const nextHeaderLines = headerLines.map((line) => {
    if (!line.trim() || line.trimStart().startsWith("#") || !line.includes(":")) {
      return line;
    }
    const key = line.slice(0, line.indexOf(":")).trim();
    if (pending.has(key)) {
      const replacement = pending.get(key);
      pending.delete(key);
      return replacement;
    }
    return line;
  });
  for (const line of pending.values()) {
    nextHeaderLines.push(line);
  }
  const rest = text.slice(match[0].length);
  return `---${newline}${nextHeaderLines.join(newline)}${match[3]}---${match[4]}${rest}`;
}

export function walkFiles(root, predicate = () => true) {
  if (!fs.existsSync(root)) {
    return [];
  }
  const result = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      result.push(...walkFiles(fullPath, predicate));
    } else if (entry.isFile() && predicate(fullPath)) {
      result.push(fullPath);
    }
  }
  return result.sort();
}

export function splitCsv(value) {
  return String(value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function kebabSlug(value) {
  return (
    String(value ?? "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "item"
  );
}

export function findDecisionSupersedesCycle(startId, graph) {
  const pathStack = [];
  const onPath = new Set();
  const visited = new Set();
  let cycle = null;
  const visit = (nodeId) => {
    pathStack.push(nodeId);
    onPath.add(nodeId);
    visited.add(nodeId);
    for (const nextId of graph.get(nodeId) ?? []) {
      if (!graph.has(nextId)) {
        continue;
      }
      if (nextId === startId) {
        cycle = [...pathStack, startId];
        break;
      }
      if (onPath.has(nextId) || visited.has(nextId)) {
        continue;
      }
      visit(nextId);
      if (cycle) {
        break;
      }
    }
    if (!cycle) {
      pathStack.pop();
      onPath.delete(nodeId);
    }
  };
  visit(startId);
  return cycle;
}
