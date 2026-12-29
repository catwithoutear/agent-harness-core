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

export function markdownTableAfterHeading(text, heading) {
  return parseMarkdownTable(markdownTableLinesAfterHeading(text, heading));
}

export function markdownTableLinesAfterHeading(text, heading) {
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].trim() !== `## ${heading}`) {
      continue;
    }
    const tableLines = [];
    for (const candidate of lines.slice(index + 1)) {
      if (candidate.startsWith("## ")) {
        break;
      }
      if (candidate.trim().startsWith("|")) {
        tableLines.push(candidate.trim());
      } else if (tableLines.length > 0 && candidate.trim()) {
        break;
      }
    }
    return tableLines;
  }
  return [];
}

function markdownTableRegion(lines, heading, expectedColumns) {
  const headingText = `## ${heading}`;
  const headingIndexes = lines
    .map((line, index) => (line.trim() === headingText ? index : -1))
    .filter((index) => index >= 0);
  const invalid = (reason) => {
    throw new Error(`document requires one valid unique ${heading} table: ${reason}`);
  };
  if (headingIndexes.length !== 1) {
    invalid(`found ${headingIndexes.length} exact headings`);
  }

  let headerIndex = headingIndexes[0] + 1;
  while (headerIndex < lines.length && !lines[headerIndex].trim()) {
    headerIndex += 1;
  }
  if (headerIndex >= lines.length || !lines[headerIndex].trim().startsWith("|")) {
    invalid("table header is missing");
  }
  const actualColumns = splitTableRow(lines[headerIndex]);
  if (actualColumns.length !== expectedColumns.length || actualColumns.some((column, index) => column !== expectedColumns[index])) {
    invalid(`expected columns ${expectedColumns.join(", ")}`);
  }

  const dividerIndex = headerIndex + 1;
  if (dividerIndex >= lines.length || !lines[dividerIndex].trim().startsWith("|")) {
    invalid("table divider is missing");
  }
  const dividerCells = splitTableRow(lines[dividerIndex]);
  if (dividerCells.length !== expectedColumns.length || dividerCells.some((cell) => !/^:?-{3,}:?$/.test(cell))) {
    invalid("table divider is malformed");
  }

  let tableEnd = dividerIndex + 1;
  while (tableEnd < lines.length && lines[tableEnd].trim().startsWith("|")) {
    tableEnd += 1;
  }
  return { dividerIndex, tableEnd };
}

export function markdownHeadingPresent(text, heading) {
  const target = `## ${heading}`;
  return text.split("\n").some((line) => line.trim() === target);
}

// Bring a document that predates a table section up to the current template
// shape: append the heading, an empty table, and the short instruction block.
// Insert before the phase heading when present, otherwise at the end. Existing
// sections are left untouched, so callers stay idempotent.
export function insertMarkdownTableSection(
  text,
  heading,
  expectedColumns,
  instruction,
  anchorHeading = "Current Phase"
) {
  if (markdownHeadingPresent(text, heading)) {
    return text;
  }
  const sectionLines = [
    `## ${heading}`,
    "",
    `| ${expectedColumns.join(" | ")} |`,
    `|${expectedColumns.map(() => "---").join("|")}|`,
    ""
  ];
  if (instruction) {
    sectionLines.push(...instruction.split("\n"), "");
  }
  const lines = text.split("\n");
  const anchor = `## ${anchorHeading}`;
  const anchorIndex = lines.findIndex((line) => line.trim() === anchor);
  if (anchorIndex !== -1) {
    lines.splice(anchorIndex, 0, ...sectionLines);
    return lines.join("\n");
  }
  while (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  lines.push("", ...sectionLines);
  return lines.join("\n");
}

export function insertMarkdownTableRowAfterHeading(text, heading, expectedColumns, row) {
  const lines = text.split("\n");
  const { dividerIndex, tableEnd } = markdownTableRegion(lines, heading, expectedColumns);
  if (lines.slice(dividerIndex + 1, tableEnd).some((line) => line.trim() === row.trim())) {
    return text;
  }
  lines.splice(tableEnd, 0, row);
  return lines.join("\n");
}

export function upsertMarkdownTableRowAfterHeading(text, heading, expectedColumns, row, matchesRow) {
  const lines = text.split("\n");
  const { dividerIndex, tableEnd } = markdownTableRegion(lines, heading, expectedColumns);
  let matchIndex = -1;
  for (let index = dividerIndex + 1; index < tableEnd; index += 1) {
    if (matchesRow(splitTableRow(lines[index]))) {
      matchIndex = index;
      break;
    }
  }
  if (matchIndex === -1) {
    if (lines.slice(dividerIndex + 1, tableEnd).some((line) => line.trim() === row.trim())) {
      return { text, created: false, updated: false };
    }
    lines.splice(tableEnd, 0, row);
    return { text: lines.join("\n"), created: true, updated: false };
  }
  if (lines[matchIndex].trim() === row.trim()) {
    return { text, created: false, updated: false };
  }
  lines[matchIndex] = row;
  return { text: lines.join("\n"), created: false, updated: true };
}

export function updateMarkdownTableRowAfterHeading(text, heading, expectedColumns, matchesRow, buildRow) {
  const lines = text.split("\n");
  const { dividerIndex, tableEnd } = markdownTableRegion(lines, heading, expectedColumns);
  let matchIndex = -1;
  let existingCells = null;
  for (let index = dividerIndex + 1; index < tableEnd; index += 1) {
    const cells = splitTableRow(lines[index]);
    if (matchesRow(cells)) {
      matchIndex = index;
      existingCells = cells;
      break;
    }
  }
  if (matchIndex === -1) {
    return { found: false, text, updated: false, existingCells: null };
  }
  const row = buildRow(existingCells);
  if (lines[matchIndex].trim() === row.trim()) {
    return { found: true, text, updated: false, existingCells };
  }
  lines[matchIndex] = row;
  return { found: true, text: lines.join("\n"), updated: true, existingCells };
}

export function parseMarkdownTable(lines) {
  if (lines.length < 2) {
    return [];
  }
  const headers = splitTableRow(lines[0]);
  return lines.slice(2).map((line) => {
    const cells = splitTableRow(line);
    while (cells.length < headers.length) {
      cells.push("");
    }
    return Object.fromEntries(headers.map((header, index) => [header, cells[index]]));
  });
}

export function splitTableRow(line) {
  let stripped = line.trim();
  if (stripped.startsWith("|")) {
    stripped = stripped.slice(1);
  }
  if (stripped.endsWith("|")) {
    stripped = stripped.slice(0, -1);
  }
  return stripped.split("|").map((cell) => cell.trim().replace(/^`|`$/g, ""));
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
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "item";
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
