# Agent Harness Core

Generic multi-client agent harness core for repository-aware AI workflows.

Chinese translation: [README_CN.md](README_CN.md).

This package provides reusable workflow contracts, change workspace tooling,
memory contracts, skills, subagents, hooks, slash command prompts, and client
projection utilities. It is the project-agnostic core layer: product,
organization, codebase, build, and domain knowledge belong in an overlay or
target repository, not in this package.

## What It Ships

| Surface | Purpose |
|---|---|
| `harness-project` | Project core harness assets into a repository or user scope. |
| `harness-change-doc` | Create, locate, index, and update regulated change workspace documents. |
| `harness-change-validate` | Validate change workspaces and memory contracts. |
| `harness` | Package helper command, including `harness manifest`. |
| `harness.manifest.json` | Source of truth for installable assets, client targets, and capabilities. |
| `skills/` | Categorized source skills; runtime skill directories are projected flat. |
| `skills/workflow/workflow-control/references/role-contracts/` | Canonical role contracts; client agent files are rendered from these sources and loaded on demand. |
| `rules/` | Stable workflow contracts. |
| `hooks/intents/` | Hook intent descriptions rendered into client-specific hook payloads. |
| `commands/harness/` | Slash command prompt sources for clients with command projection support. |
| `templates/` | Generic change, memory, and spec templates. |

## Install Into A Repository

Use `harness-project` for a complete harness install. Skill-only installers can
install individual skills, but that path does not install rules, tools,
templates, subagents, hooks, or project memory. Commands are also outside the
skill-only installation path.

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,claude,opencode,omp,zcode,antigravity \
  --content rules,templates,skills,subagents,hooks
```

The default projection mode is a real materialized copy. Use
`--mode symlink` only for explicit local harness development where the target
may depend on the source checkout.

Use `--dry-run --json` before writing into a target repository:

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex \
  --content rules,templates,skills,subagents,hooks \
  --dry-run --json
```

Verify an installed projection:

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex \
  --content rules,templates,skills,subagents,hooks \
  --verify --json
```

## ZCode Projection

ZCode is a first-class projection target. The paths and capabilities below are
pinned to the installed ZCode desktop 3.10.2 and embedded CLI 0.16.5. Public
ZCode Hooks documentation may lag this installed runtime; do not infer support
for another version from that page.

| Content | Project target | User-global target | Behavior |
|---|---|---|---|
| Skills | `.agents/skills/<runtimeName>/` | `~/.agents/skills/<runtimeName>/` | Shared public path; no `.zcode/skills` copy or symlink. |
| Commands | `.agents/commands/<runtimeName>.md` | `~/.agents/commands/<runtimeName>.md` | Shared byte-for-byte command source. |
| Subagents | `.zcode/agents/<runtimeName>.md` | `~/.zcode/agents/<runtimeName>.md` | ZCode front matter with the canonical role body; existing model and reasoning metadata is preserved on overwrite. |
| Hooks | `.zcode/config.json#hooks` | `~/.zcode/cli/config.json#hooks` | Managed JSON merge; adapters live under the scoped `.zcode/harness/hooks/`. |

Skills and commands deliberately use the shared `.agents` roots. When Codex
and ZCode select the same skill, the projector records two logical consumers
and performs one physical materialization. It never creates a duplicate under
`.zcode/skills`.

ZCode copies shared command files without changing their bytes. The installed
CLI discovers a nested command such as `harness:route` and retains its
description and argument hint. It warns that the canonical `name` front-matter
key is unknown; that warning is accepted so the shared command remains
identical for other clients.

Native Hook support is limited to the current five intents:

- `session-bootstrap`, `active-change-guard`, and `projection-health-check` use
  `SessionStart` with context-only adapters.
- `tool-safety-guard` and `regulated-structure-guard` use `PreToolUse` with the
  matcher `Bash|Write|Edit|ApplyPatch` and context-only adapters.
- `pre-compact-handoff` has no supported native ZCode event and remains
  unsupported.

Adapters emit only `additionalContext`. If `hooks.enabled` is absent, the
projector sets it to `true` only when Hooks are explicitly selected. An
existing `hooks.enabled: false` remains false and produces a
`configured-disabled` warning. Project workspace Hook trust and admission stay
ZCode-owned; the projector writes declarations but never grants or revokes
trust.

## Antigravity Projection

Antigravity shares the public `.agents/skills/<runtimeName>/` (project) and
`~/.agents/skills/<runtimeName>/` (global) roots without creating duplicates
under `.gemini/config/skills/`. Subagents render to dedicated single-level
`.agents/antigravity/agents/<runtimeName>.md` (project) or
`~/.agents/antigravity/agents/<runtimeName>.md` (global) files with
Antigravity-native front matter (`subagent: true`, `mainAgent: false`,
`model: inherit`, `commandExecutionPolicy: auto|sandbox`, and mapped native
`tools:` allowlists) so they do not collide with legacy `~/.agents/agents/*.md`
profiles. Native commands and hooks are not projected for Antigravity (`false`).

## Optional Third-Party And Meta Skills

Core workflow skills are installed by default when `--content skills` is used.
Utility skills under `skills/third-party/` (`category: "third-party"`) and
harness governance/research skills (`category: "meta"`) are opt-in (`enabledByDefault: false`)
so default target projections stay lean; in deployed repositories, `meta` skills
remain available on demand under `.harness/core/skills/` via `ask-harness`.

Install all optional third-party or meta skills:

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex \
  --content skills \
  --skill-categories third-party

npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex \
  --content skills \
  --skill-categories meta
```

Install only selected third-party skills:

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex \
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
  --clients codex,claude,opencode,omp,zcode \
  --scope project \
  --content rules,templates,skills,subagents,hooks,commands \
  --mode copy \
  --conflict backup \
  --dry-run --json

Explain the planned targets, conflicts, and unsupported-client warnings. If the
plan is acceptable, run the same command without --dry-run. Then verify by
replacing --dry-run --json with --verify --json.

Keep generated runtime files as projection outputs. Edit source assets and
rerun the projector instead of hand-editing projected files.
```

### User Global Scope

```text
Install Agent Harness Core into my user-global agent environment.

Confirm this is intended because global assets affect every repository for this
user. Do not project repository rules or templates globally. Use a real copy
install, not symlinks. Use <state-target> only for projection state; do not
choose an unrelated repository unless it is acceptable to write
.harness/projection-state.json there.

First run:

node <agent-harness-core>/bin/harness-project.js \
  --target <state-target> \
  --clients codex,claude,opencode,omp,zcode \
  --scope global \
  --content skills,subagents,hooks,commands \
  --mode copy \
  --conflict backup \
  --dry-run --json

For Codex, command prompts project to ~/.codex/prompts/ and are deprecated
personal shortcuts; prefer skills for shared reusable behavior. If the dry-run
is acceptable, run the same command without --dry-run. Then verify by replacing
--dry-run --json with --verify --json.
```

## Existing ZCode Roles and DSH Delegation

Use the `harness-deploy` skill to choose the smallest authorized installation,
resolve loaded roots, preserve external backups and verify that skills and roles
are not duplicated. It uses the existing projector or owning overlay deployer.

ZCode Desktop and DSH can consume the shared `.agents/skills` roots in their
verified installed versions. Project those skills once through Codex. ZCode native role refresh is separate from the generic four-client projector:

```bash
node bin/harness-native-roles.js --client zcode --agents-dir ~/.zcode/agents --dry-run --json > zcode-plan.json
node bin/harness-native-roles.js --client zcode --agents-dir ~/.zcode/agents --from-plan zcode-plan.json --json
node bin/harness-native-roles.js --client zcode --agents-dir ~/.zcode/agents --verify --json
```

Inspect the plan and existing bodies, and resolve ZCode's actual Desktop storage
before applying. The tool preserves metadata except canonical name/description,
rejects stale plans and reports partial writes with backup mappings.

DSH delegates through native subagents. Core no longer ships a DSH host plugin:
as of 2.0.0 the `harness-roles` bundle, its `subagent_<role>` tools and the
`lib/dsh` entry points are removed, because delegating from the role contract
through the host's native subagent facility needs no registration.

When a task plainly matches a role, open
`skills/workflow/workflow-control/references/role-contracts/<role>.md` and pass
that contract to the host's subagent or teammate facility. The contract carries
the objective, inputs, evidence duties, authority boundaries, output contract and
completion criteria; the host supplies the process. Clients that need static
agent files (Codex, Claude, OpenCode, OMP, ZCode) still receive generated files
from the same contract through `harness-project`.

Migration from the removed bundle: remove the `harness-roles` entry and the
`@catwithoutear/agent-harness-core` bundle dependency from the profile package
manifest (or uninstall it with `dsh plugin --profile <profile-name> remove`), then
upgrade Core. Removing the profile entry first
avoids a bundle that points at deleted entry points. Verify with
`dsh --profile <profile-name> --dump-config` that no role tools remain.

`--conflict backup` stores generic projection snapshots under
`~/backup/agent-harness-core/`, outside discovery roots. Each private snapshot
contains its original-to-saved mapping; native role refresh uses the same owner.
Retain these mappings for recovery, and remove reviewed plan files when done.
Choose deployment clients explicitly to avoid updating clients you have stopped.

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

Use one workflow loop with materials proportional to the work. Settled local
changes can use a short plan naming the goal, affected source and validation;
no separate no-design/no-pack justification or task documents are required.
For material unresolved solution decisions, use
`rules/loop-contract.md:Solution Decision Record` and settle the design before
dependent implementation. A topology pack is useful when it resolves material
ownership, dependency order, lifecycle/failure or handoff questions, or project
policy explicitly requires it. Review required designs and tasks substantively.

Review the requested task scope, including committed changes and necessary
context. Code/design dimension families are investigation prompts; ordinary
review needs no per-family N/A, complete unit inventory, source receipts or
formal gate. Explicit formal assignments retain their declared coverage and
evidence duties. See `workflow-control` and the applicable multi-lens skill.

Solution design decides behavior and boundaries. A required pack maps the
accepted solution to ownership, dependencies, runtime/failure flow and tests.
File presence or structural validation is not approval. When a solution choice
changes, return to solution design and revisit dependent evidence.

A legacy proposal workspace must first enter the structured layout through the
migration command; do not use pack or task-slice writers as an
implicit migration:

```bash
harness-change-doc --state-root /path/to/repo migrate <change-id> --dry-run
harness-change-doc --state-root /path/to/repo migrate <change-id> --apply
harness-change-validate --state-root /path/to/repo --change <change-id>
```

Dry run lists the legacy sources, archive destinations, and structured paths.
Apply preserves exact top-level legacy review, timeline, and task bytes under
`.changes/archive/<change-id>/legacy/`, creates indexes and migration
provenance, then removes only sources that match their archive. Existing
conflicting archive or generated files stop the operation before source
removal. If a process stops partway through, run apply again; once all
top-level legacy sources are gone, repeat apply is a no-op and preserves later
workspace edits. Run migration with one writer. It does not create an
implementation-design pack or task slice.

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

## Self-Host The Core For Codex

This repository can install its own Codex-facing runtime projection from its
source assets. That is useful when developing the harness with the same harness.

```bash
node bin/harness-project.js \
  --target . \
  --clients codex \
  --content rules,templates,skills,subagents,hooks \
  --conflict overwrite \
  --json
```

Then verify:

```bash
node bin/harness-project.js \
  --target . \
  --clients codex \
  --content rules,templates,skills,subagents,hooks \
  --verify --json
```

The self-hosted projection creates runtime files such as `.agents/skills/`,
`.codex/agents/`, `.codex/hooks/`, `.changes/templates/`, `.rules/`, and
`.harness/projection-state.json`. Core does not select or install a durable
knowledge provider; the target repository owns that decision. Edit the source
directories and manifest, then re-run the projector; do not hand-edit projected
runtime files.

## Slash Commands

The core package ships workflow command prompts under `commands/harness/`.
`harness-project --content commands` projects only to client command surfaces
that have an explicit capability entry in `harness.manifest.json`.

| Prompt | Purpose |
|---|---|
| `harness route` | Choose the smallest correct skill, command, agent, hook, or projection path. |
| `harness workflow` | Run the evidence-gated workflow loop over a non-trivial task. |
| `harness plan` | Convert settled design artifacts into bounded task slices and validation gates. |
| `harness verify` | Select, run, and report the smallest credible validation loop. |
| `harness review` | Review a target with evidence-first findings and gate decisions. |
| `harness handoff` | Produce a compact handoff packet for another agent or future session. |

These prompts do not replace skills. They route the model to the right skill or
command and keep execution shape consistent across clients.

Client command support is intentionally not uniform:

| Client | Projection target | Invocation |
|---|---|---|
| Claude | `.claude/commands/harness/*.md` or `~/.claude/commands/harness/*.md` | `/harness:workflow` |
| OMP | `.omp/commands/harness-*.md` or `~/.omp/agent/commands/harness-*.md` | `/harness-workflow` |
| Codex | global only: `~/.codex/prompts/harness-*.md` | `/prompts:harness-workflow` |
| OpenCode | not file-projected yet; OpenCode uses `opencode.json` `command` entries | use projected skills |
| ZCode | `.agents/commands/harness/*.md` or `~/.agents/commands/harness/*.md` | `/harness:workflow` |

Codex custom prompts are deprecated by Codex and should be treated as personal
shortcuts, not the primary shared workflow surface. OpenCode command support
needs config merge semantics before core can project it safely.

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
node bin/harness-project.js --target "$PROJECTION_TARGET" --clients codex --content rules,templates,skills,subagents,hooks --conflict overwrite --json
node bin/harness-project.js --target "$PROJECTION_TARGET" --clients codex --content rules,templates,skills,subagents,hooks --verify --json
rm -rf "$PROJECTION_TARGET"
STATE_ROOT="$(git rev-parse --path-format=absolute --git-common-dir)/.."
node bin/harness-change-validate.js --state-root "$STATE_ROOT" --change <change-id> --schema "$PWD/schemas/change-workspace.schema.json"
git diff --check
```

A clean checkout has no projection to verify, so materialize one first. Validate
the change you are handing off with an explicit canonical state root and change
id: `$(git rev-parse --path-format=absolute --git-common-dir)/..` resolves the
shared checkout from the main checkout or from a linked worktree. `--all-active`
is a clean-checkout/CI check only: it scans every active workspace under the
state root, which is ambiguous in a linked worktree and includes unrelated local
workspaces that may already be red.

### Continuous integration

`.github/workflows/verify.yml` runs the verification jobs on every pull request
and uses `--all-active` against the clean checkout; the local sequence above also
runs `git diff --check` and validates the change explicitly. The required checks
are the workflow job names (`test`, `manifest`, `projection`, `change-schema`). Protect
the integration branch with `node bin/harness-branch-protection.js` (dry run),
`--apply` (owner action), or `--check` (drift). `--apply` needs an authenticated
`gh` with admin rights; classic protection is the default and `--mode ruleset`
manages a ruleset instead. A classic `--apply` replaces the full protection
settings object, so review the dry-run plan first. The workflow cannot protect
its own definition: changes to `.github/`, `tests/`, `schemas/`, or `bin/` still
need owner review.

## Ownership Rules

See [`AGENTS.md`](AGENTS.md) for the content ownership map, source boundaries,
and runtime-projection rules.
