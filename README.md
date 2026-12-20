# Agent Harness Core

Generic multi-client agent harness core for repository-aware AI workflows.

Chinese translation: [README_CN.md](README_CN.md).

This package provides reusable workflow contracts, change workspace tooling,
durable-knowledge contracts, skills, subagent roles, and client projection
utilities. It is the project-agnostic core layer: product, organization,
codebase, build, and domain knowledge belong in an overlay or target
repository, not in this package.

## What It Ships

| Surface | Purpose |
|---|---|
| `harness-project` | Project core harness assets into a repository or user scope, with scoped retirement cleanup. |
| `harness-change-doc` | Create, locate, index, and update regulated change workspace documents. |
| `harness-change-validate` | Validate change workspaces against the package or repository schema. |
| `harness` | Package helper command, including `harness manifest`. |
| `harness.manifest.json` | Source of truth for installable assets, client targets, shared role targets, and capabilities. |
| `agents/` | Two canonical first-class role sources (`reviewer`, `code-worker`). |
| `skills/` | Categorized source skills; runtime skill directories are projected flat. |
| `rules/` | Stable, self-contained workflow contracts. |
| `templates/` | Generic change and spec templates. |

## Install Into A Repository

Use `harness-project` for a complete harness install. Skill-only installers can
install individual skills, but that path does not install rules, templates, or
subagents.

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity \
  --content rules,templates,skills,subagents
```

The default projection mode is a real materialized copy. Use `--mode symlink`
only for explicit local harness development where the target may depend on the
source checkout. Unknown or removed `--clients` and `--content` values fail
closed with exit code 2.

Use `--dry-run --json` before writing into a target repository:

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity \
  --content rules,templates,skills,subagents \
  --dry-run --json
```

Verify an installed projection:

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity \
  --content rules,templates,skills,subagents \
  --verify --json
```

## Supported Clients And Shared Role Layer

Core 3.0.0 registers two projection clients (`codex` and `antigravity`) and
materializes shared Markdown roots consumed by Codex, Antigravity, and DSH:

| Content | Shared target | Codex target | Antigravity target |
|---|---|---|---|
| Rules | `<target>/.rules/*.md` | Shared | Shared |
| Templates | `<target>/.changes/templates/**` | Shared | Shared |
| Skills | `.agents/skills/<runtimeName>/` (global: `~/.agents/skills/<runtimeName>/`) | Shared | Shared |
| Subagents (`--content subagents`) | `.agents/roles/<runtimeName>.md` (global: `~/.agents/roles/<runtimeName>.md`, verbatim Markdown copy) | `.codex/agents/<runtimeName>.toml` (global: `~/.codex/agents/<runtimeName>.toml`, preserves user `model`/`model_reasoning_effort`) | `.agents/antigravity/agents/<runtimeName>.md` (global: `~/.agents/antigravity/agents/<runtimeName>.md`, `model: inherit`, `commandExecutionPolicy: auto\|sandbox` from manifest `writable`) |

Core no longer ships a `hooks/` projection layer or slash command prompts;
project-specific Codex hooks belong in the target repository or its overlay.

### DSH Delegation

DSH has no Core host plugin and needs no `.dsh/agents` directory. DSH reads
shared `.rules/` and `.agents/skills/`, and resolves canonical Markdown roles
using two-level lookup: `.agents/roles/<role>.md` first, falling back to
`~/.agents/roles/<role>.md`, then passes the role contract to its native
`subagent` tool. For a DSH-only workspace, run standard `--clients codex
--content rules,templates,skills,subagents` (or `--scope global`) to
materialize the shared roots.

## Optional Third-Party And Meta Skills

Core workflow skills are installed by default when `--content skills` is used.
Utility skills under `skills/third-party/` (`category: "third-party"`) and
harness governance/research skills (`category: "meta"`) are opt-in
(`enabledByDefault: false`) so default target projections stay lean; in
deployed repositories, `meta` skills remain available on demand under
`.harness/core/skills/` via `ask-harness`.

Install all optional third-party or meta skills:

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity \
  --content skills \
  --skill-categories third-party

npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity \
  --content skills \
  --skill-categories meta
```

Install only selected third-party skills:

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity \
  --content skills \
  --skills glab,redmine
```

Use `--include-optional-skills` only when the target should receive every
default and optional skill in one projection. New third-party skills must stay
project-agnostic and declare `enabledByDefault: false` in
`harness.manifest.json`.

## AI Installation Prompts

Copy one of these prompts into an AI coding agent when you want it to install
the core harness. Replace placeholders before running commands.

### Project Scope

```text
Install Agent Harness Core into this repository.

Use a real copy install, not symlinks. First inspect the current git status and
do not overwrite unrelated user changes. Then run a dry-run:

node <agent-harness-core>/bin/harness-project.js \
  --target <repo> \
  --clients codex,antigravity \
  --scope project \
  --content rules,templates,skills,subagents \
  --mode copy \
  --conflict backup \
  --dry-run --json

Explain the planned targets, conflicts, and any manual_cleanup_required items.
If the plan is acceptable, run the same command without --dry-run. Then verify
by replacing --dry-run --json with --verify --json.

Keep generated runtime files as projection outputs. Edit source assets and
rerun the projector instead of hand-editing projected files.
```

### User Global Scope

```text
Install Agent Harness Core into my user-global agent environment.

Confirm this is intended because global assets affect every repository for this
user. Use a real copy install, not symlinks. Use <state-target> only for
projection state; do not choose an unrelated repository unless it is acceptable
to write .harness/projection-state.json there.

First run:

node <agent-harness-core>/bin/harness-project.js \
  --target <state-target> \
  --clients codex,antigravity \
  --scope global \
  --content skills,subagents \
  --mode copy \
  --conflict backup \
  --dry-run --json

If the dry-run is acceptable, run the same command without --dry-run. Then
verify by replacing --dry-run --json with --verify --json.
```

## Upgrading To 3.0.0 And Downgrade Notes

Re-running `harness-project` against a `2.0.0` projection cleans unmodified
retired assets within the active `--scope` after backing up copies under
`~/backup/agent-harness-core/snapshot-*/`. Modified retired files, symlinks,
and historical `json-merge` files (such as `.zcode/config.json`) are never
deleted automatically; they are detached from projection state and reported
under `manual_cleanup_required`.

- For historical pre-state global leftovers or retired clients, clean them
  manually after review (for example: `rm -rf ~/.omp/skills ~/.codex/agents/review-verifier.toml ~/.codex/agents/planning-reviewer.toml ~/.codex/agents/harness-orchestrator.toml`).
- If a repository maintains a custom `.rules/change-doc-schema.json`, remove
  retired `review-runs` / `reviews/materials` patterns when convenient; the
  validator already ignores legacy `review-runs/` and `reviews/materials/`
  directories read-only from package defaults.
- To downgrade a target repository from `3.0.0` back to `2.0.0`, remove the
  `3.0.0`-only `.agents/roles/` (or `~/.agents/roles/`) and
  `.harness/projection-state.json`, then re-project with `2.0.0` (and restore
  any retired files from `~/backup/agent-harness-core/snapshot-*/` if needed).

## User-Global Agent Constitution

The reusable user-global instruction template lives at
`templates/user-global/AGENTS.md`.

This template is documentation-only. It is not listed in
`harness.manifest.json`, is not projected by `harness-project`, and does not
write to any user-global `AGENTS.md` automatically.

Use it only when the user explicitly asks to install or update global agent
instructions:

```text
Install the Agent Harness Core user-global constitution into my user-global
agent instructions.

Read templates/user-global/AGENTS.md first. Compare it with my existing
user-global AGENTS.md or equivalent global instruction file. Propose the exact
merge, explain conflicts or duplicated rules, and wait for confirmation before
writing any global file.
```

## Change Workspace Design Packs

Use one workflow loop (`rules/loop-contract.md`) with materials proportional to
the work. Settled local changes can use a short plan naming the goal, affected
source, and validation; no separate no-design/no-pack justification or task
documents are required. For material unresolved solution decisions, use
`rules/loop-contract.md:Solution Decision Record` and settle the design before
dependent implementation. A topology pack is useful when it resolves material
ownership, dependency order, lifecycle/failure, or handoff questions, or
project policy explicitly requires it.

Review code, designs, plans, and re-reviews through `harness-review` (with the
read-only `reviewer` role) using source evidence and the 4-line diagnostic
header instead of manual JSON receipts. For interactive interrogation, use
`grill-with-human`, `grill-with-docs`, or `grill-with-diff`.

A legacy proposal workspace must first enter the structured layout through the
migration command; do not use pack or task-slice writers as an implicit
migration:

```bash
harness-change-doc --state-root /path/to/repo migrate <change-id> --dry-run
harness-change-doc --state-root /path/to/repo migrate <change-id> --apply
harness-change-validate --state-root /path/to/repo --change <change-id>
```

Only after that validation succeeds and the solution-design review is ready,
create the pack when the trigger applies:

```bash
harness-change-doc --state-root /path/to/repo add-implementation-design <change-id>
```

The generated `implementation-design/` pack separates `Subsystem` capability or
runtime boundaries from `Module` code organization boundaries, then captures
code topology, file/class mapping, runtime flow, error model, implementation
order, constraints, and traceability. Review the populated pack before deriving
task slices.

## Self-Host The Core

This repository can install its own runtime projection from source assets:

```bash
node bin/harness-project.js \
  --target . \
  --clients codex,antigravity \
  --content rules,templates,skills,subagents \
  --conflict overwrite \
  --json
```

Then verify:

```bash
node bin/harness-project.js \
  --target . \
  --clients codex,antigravity \
  --content rules,templates,skills,subagents \
  --verify --json
```

The self-hosted projection creates runtime files under `.agents/skills/`,
`.agents/roles/`, `.codex/agents/`, `.agents/antigravity/agents/`,
`.changes/templates/`, `.rules/`, and `.harness/projection-state.json`. Core
does not select or install a durable knowledge provider; the target repository
owns that decision. Edit source directories and manifest, then re-run the
projector; do not hand-edit projected runtime files.

## Development

Repository work happens on a task branch in a linked worktree; follow
[`rules/worktree-branch-policy.md`](rules/worktree-branch-policy.md) for branch
naming, worktree layout, integration, and pre-merge verification.

Run the default test suite:

```bash
npm test
```

Validate the manifest directly:

```bash
node bin/harness.js manifest --json
```

Recommended pre-handoff checks after changing source assets:

```bash
npm test
node bin/harness.js manifest --json
PROJECTION_TARGET="$(mktemp -d)"
node bin/harness-project.js --target "$PROJECTION_TARGET" --clients codex,antigravity --content rules,templates,skills,subagents --conflict overwrite --json
node bin/harness-project.js --target "$PROJECTION_TARGET" --clients codex,antigravity --content rules,templates,skills,subagents --verify --json
rm -rf "$PROJECTION_TARGET"
STATE_ROOT="$(git rev-parse --path-format=absolute --git-common-dir)/.."
node bin/harness-change-validate.js --state-root "$STATE_ROOT" --change <change-id> --schema "$PWD/schemas/change-workspace.schema.json"
git diff --check
```

A clean checkout has no projection to verify, so materialize one first. Validate
the change you are handing off with an explicit canonical state root and change
id: `$(git rev-parse --path-format=absolute --git-common-dir)/..` resolves the
shared checkout from the main checkout or from a linked worktree. `--all-active`
is a clean-checkout/CI check only.

### Continuous integration

`.github/workflows/verify.yml` runs the verification jobs on every pull request
and uses `--all-active` against the clean checkout; the local sequence above
also runs `git diff --check` and validates the change explicitly. The required
checks are the workflow job names (`test`, `manifest`, `projection`,
`change-schema`). Protect the integration branch with
`node bin/harness-branch-protection.js` (dry run), `--apply` (owner action), or
`--check` (drift).

## Ownership Rules

See [`AGENTS.md`](AGENTS.md) for the content ownership map, source boundaries,
and runtime-projection rules.
