---
name: skill-cleaner
description: Use when auditing Codex, Pi, or OMP skills for loaded roots, duplicates, unused skills, prompt-budget cost, compact descriptions, or cleanup candidates.
---

# Skill Cleaner

Use this when trimming skill prompt budget, finding duplicate skills, auditing
enabled/disabled skill roots, comparing skills across Codex/Pi/OMP,
or deciding which skills/plugins to remove.

## Workflow

1. Run the analyzer from this skill directory:

```bash
python3 scripts/skill-cleaner.py --months 3
```

Useful variants:

```bash
python3 scripts/skill-cleaner.py --no-logs
python3 scripts/skill-cleaner.py --agent codex --agent pi --no-logs
python3 scripts/skill-cleaner.py --agent pi --agent omp --months 6 --deep-logs
python3 scripts/skill-cleaner.py --context-tokens 272000 --budget-percent 2 --no-logs
python3 scripts/skill-cleaner.py --root ~/example/skills --no-logs
python3 scripts/skill-cleaner.py --json --no-logs
```

When using the source package instead of an installed skill, run:

```bash
python3 skills/operations/skill-cleaner/scripts/skill-cleaner.py --no-logs
```

2. Read the report in this order:
- `Skill Budget`: context size, skills budget, budgeted usage, and pre-budget full-list pressure.
- `Description candidates`: long descriptions where relaxed grammar saves prompt budget.
- `Duplicates`: same skill name or near-identical description/body across selected agent roots.
- `Unused candidates`: no recent `$skill` mention, `SKILL.md` read, or explicit skill-use trace in selected agent logs.
- `Root summary`: where skills came from and whether config marks them disabled.

3. Before deleting or editing:
- Verify the kept copy exists and is loaded.
- Prefer deleting shared-path duplicates when an agent built-in covers the same behavior.
- Keep repo-local maintainer skills when they encode repo policy or live operations.
- Preserve trigger nouns in descriptions: product, tool, action, object.

## Analyzer Notes

- Supported agents in `scripts/skill-cleaner.py`: `codex`, `pi`, and `omp`
  (`antigravity` is **not** a CLI `--agent` flag; audit Antigravity using the
  manual read-only checklist below).
- Pi (`~/.pi/agent/{skills,sessions,settings.json}`, `.pi/skills`, `.agents/skills`)
  and OMP (`~/.omp/agent/{sessions,history.db,config.yml}`, `.agent/skills`,
  `.agents/skills`) include their own roots plus shared `~/.agents/skills`.
- `--root <path>` adds an explicit extra skill root and is useful for archives or repo-local experiments.
- It applies Codex-like frontmatter rules: YAML frontmatter only, default name from parent dir, single-line sanitized `name` and `description`.
- It estimates prompt budget with token cost `ceil(utf8_bytes / 4)`, then full descriptions -> equal description truncation -> omitted minimum lines.
- It uses the first selected adapter that reports a context window; fallback is 272,000 tokens and 2%.
- It realpath-dedupes roots, so symlinked roots such as `~/.codex/skills/agent-scripts -> ~/Projects/agent-scripts/skills` do not create false duplicates.
- For duplicate names, it reports description/body similarity and suggests deletion candidates only when bodies are near copies.
- It scans recent known history/session folders for the selected agents. Add `--deep-logs` for archived sessions and less common log folders.
- Usage evidence is heuristic: `$skill`, `Use $skill`, and paths like `skills/<name>/SKILL.md`.

## Antigravity Manual Read-Only Checklist

Because `scripts/skill-cleaner.py` does not model Antigravity plugins or
`.harness/projection-state.json`, inspect these roots manually (read-only;
never hand-edit `~/.gemini/config/config.json`):

- Compare `~/.agents/skills/` against `~/.harness/projection-state.json` to
  spot unmanaged third-party drift, missing CLI dependencies, or cross-project
  skills.
- Inspect `~/.agents/antigravity/agents/` for retired orphan subagent files not
  present in `.harness/projection-state.json`.
- Inspect installed plugins under `~/.gemini/config/plugins/` (or via
  Antigravity's `GetAllPlugins` inventory) for enabled plugins shipping broken
  MCP-less skills or competing subagents.
- After removing global skills, check sibling client roots (`~/.codex/skills/`,
  `~/.pi/agent/skills/`, `~/.omp/agent/skills/`, `~/.agents/skills/`) for
  dangling symlinks.

## Rule Codification Promotion Ladder

When cleaning bloated skills or repeated prompt rules, promote rules up the
ladder instead of leaving prose patches behind:

1. **Architecture / Boundary**: eliminate invalid states or split packs (`--skill-pack`, `enabledByDefault: false`).
2. **Types / Schemas**: validate frontmatter, `disable-model-invocation: true` + `agents/openai.yaml`, or manifest fields in schema/code.
3. **Linter / Hook / CLI Guard**: fail closed in preflight or validators.
4. **Automated Tests**: lock prompt-surface budgets and cross-client parity in CI.
5. **Prose (Skill / Rule)**: keep prose only for what tooling cannot enforce; once codified in layers 1–4, **delete the obsolete prose**.

## Output Policy

- Suggest first; edit only when the user asks.
- If asked to apply cleanup, make small grouped commits: descriptions, deletes, config disables.
- Do not delete ignored/untracked skill dirs without naming the destination or confirming they are disposable.
