#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hasFlag, parseArgs, printJson } from "../lib/cli/args.js";
import { validateCurrentManifest } from "../lib/manifest/validate.js";
import { runWorktreesCommand } from "../lib/worktree-audit.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rawArgv = process.argv.slice(2);
const args = parseArgs(rawArgv);
const [subcommand] = args.positionals;

if (!subcommand || (subcommand === "help") || (hasFlag(args, "help") && args.positionals.length === 0)) {
  process.stdout.write(
    "harness <command>\n\nCommands:\n" +
    "  manifest   Validate and summarize harness.manifest.json\n" +
    "  worktrees  Audit git worktrees, merge status, dirty counts, size, and .changes\n"
  );
  process.exit(0);
}

if (subcommand === "manifest") {
  if (hasFlag(args, "help")) {
    process.stdout.write("harness manifest [--json]\n");
    process.exit(0);
  }
  const result = validateCurrentManifest(packageRoot);
  if (hasFlag(args, "json")) {
    printJson({
      command: "harness manifest",
      manifestPath: result.manifestPath,
      ok: result.ok,
      summary: result.summary,
      errors: result.errors,
      warnings: result.warnings
    });
  } else {
    process.stdout.write(result.ok ? "manifest ok\n" : "manifest invalid\n");
    for (const error of result.errors) {
      process.stderr.write(`error: ${error}\n`);
    }
  }
  process.exit(result.ok ? 0 : 1);
}

if (subcommand === "worktrees") {
  const subcommandIndex = args.positionalIndices[0];
  const subArgv = [
    ...rawArgv.slice(0, subcommandIndex),
    ...rawArgv.slice(subcommandIndex + 1)
  ];
  process.exit(runWorktreesCommand(subArgv));
}

process.stderr.write(`Unknown harness command: ${subcommand}\n`);
process.exit(2);
