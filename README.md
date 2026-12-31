# Agent Harness Core

Generic multi-client agent harness core for repository-aware AI workflows.

Chinese translation: [README_CN.md](README_CN.md).

This package provides reusable workflow contracts, v4 change workspace tooling,
durable-knowledge contracts, skills, subagent capability envelopes, and
five-client projection utilities. It is the project-agnostic core layer:
product, organization, codebase, build, and domain knowledge belong in an
overlay or target repository, not in this package.

## What It Ships

| Surface | Purpose |
|---|---|
| `harness-project` | Project core harness assets (and optional `--skill-pack` assets) into project or global scope, with scoped retirement cleanup and safe `.git/info/exclude` management. |
| `harness-change-doc` | Create, resolve, inspect, and update v4 change workspace documents (`plan.md`, `decisions/DR-*.md`, `reviews/R<nn>-<slug>.md`). |
| `harness-change-validate` | Validate v4 change workspaces against the package or repository schema. |
| `harness` | Package helper command, including `harness manifest` and `harness worktrees`. |
| `harness.manifest.json` | Source of truth for installable assets, client targets, shared role targets, and capabilities. |
| `agents/` | Three canonical capability envelopes (`explorer`, `code-worker`, `reviewer`) paired with dynamic Mission Packets. |
| `skills/` | Categorized source skills (`16` default core skills: `9` model + `7` user; `7` opt-in `meta` skills); runtime skill directories are projected flat. |
| `rules/` | Stable, self-contained workflow contracts (`loop-contract.md`, `worktree-branch-policy.md`). |
| `templates/` | Generic v4 change templates (`plan.md`, `decisions/decision-record.md`) and documentation-only global `AGENTS.md` template. |

## Install Into A Repository

Use `harness-project` for a complete harness install. Skill-only installers can
install individual skills, but that path does not install rules, templates, or
subagents.

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity,dsh,pi,omp \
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
  --clients codex,antigravity,dsh,pi,omp \
  --content rules,templates,skills,subagents \
  --dry-run --json
```

Verify an installed projection:

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity,dsh,pi,omp \
  --content rules,templates,skills,subagents \
  --verify --json
```

## Supported Clients And Shared Role Layer

Core 4.0.0 registers five projection clients (`codex`, `antigravity`, `dsh`,
`pi`, `omp`) sharing unified `.agents/skills/` and `.agents/roles/` roots:

| Client | Skills (`--content skills`) | Subagents (`--content subagents`) | Config / Shared |
|---|---|---|---|
| Shared | `.agents/skills/<runtimeName>/` (`~/.agents/skills/<runtimeName>/`) | `.agents/roles/<runtimeName>.md` (`~/.agents/roles/<runtimeName>.md`, verbatim Markdown copy) | `<target>/.rules/*.md`, `<target>/.changes/templates/**` |
| `codex` | Shared `.agents/skills/` | `.codex/agents/<runtimeName>.toml` (`~/.codex/agents/<runtimeName>.toml`, preserves `model` / `model_reasoning_effort`) | `.codex/` (`~/.codex/`) |
| `antigravity` | Shared `.agents/skills/` | `.agents/antigravity/agents/<runtimeName>.md` (`~/.agents/antigravity/agents/<runtimeName>.md`, `model: inherit`, `commandExecutionPolicy: auto\|sandbox`) | `.agents/` (`~/.gemini/config/`) |
| `dsh` | Shared `.agents/skills/` | Uses shared `.agents/roles/` (`capabilities.subagents: false`) | `.agents/` (`~/.agents/`) |
| `pi` | Shared `.agents/skills/` | `.pi/agents/<runtimeName>.md` (`~/.pi/agent/agents/<runtimeName>.md`, preserves `model` / `thinking` / `prompt_mode`) | `.pi/` (`~/.pi/agent/`) |
| `omp` | Shared `.agents/skills/` | `.omp/agents/<runtimeName>.md` (`~/.omp/agent/agents/<runtimeName>.md`, preserves multiline `model` and `omp` overrides) | `.omp/` (`~/.omp/agent/`) |

Core no longer ships a `hooks/` projection layer or slash command prompts;
project-specific hooks belong in the target repository or its overlay. In
project scope at a Git top-level root, `harness-project` maintains a single
managed block in `<git-common-dir>/info/exclude` for untracked projected
directories (pass `--no-git-exclude` to disable).

### DSH Delegation

DSH declares `capabilities.subagents: false` and needs no client-specific agent
directory. DSH reads shared `.rules/` and `.agents/skills/`, resolves canonical
Markdown roles using two-level lookup (`.agents/roles/<role>.md` first, falling
back to `~/.agents/roles/<role>.md`), and passes the role contract and dynamic
5-field Mission Packet to its native `subagent` tool.

## Optional Meta Skills And External Skill Packs

Core installs `16` default workflow skills (`9` model-auto-invocable skills plus
`7` user-invocable skills marked statically with `disable-model-invocation: true`
and `agents/openai.yaml`). Governance/audit skills (`category: "meta"`) are
opt-in (`enabledByDefault: false`, inspectable on demand via `ask-harness`),
while general utility/infrastructure skills live in the separate
`@catwithoutear/agent-harness-skills` pack and are loaded explicitly via
`--skill-pack` and `--pack-skills` (or `--skills`).

Project optional `meta` skills or selected external pack skills:

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity,dsh,pi,omp \
  --content skills \
  --skill-categories meta

npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity,dsh,pi,omp \
  --content skills \
  --skill-pack /path/to/agent-harness-skills \
  --pack-skills glab,redmine
```

Use `--skills` to project an exact allowlist across Core and loaded packs,
`--include-optional-skills` to include all Core default and `meta` skills, and
`--prune-packs` to retire previously projected external pack skills:

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity,dsh,pi,omp \
  --content skills \
  --skill-pack /path/to/agent-harness-skills \
  --skills environment-profile-vault
```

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
  --clients codex,antigravity,dsh,pi,omp \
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
  --clients codex,antigravity,dsh,pi,omp \
  --scope global \
  --content skills,subagents \
  --mode copy \
  --conflict backup \
  --dry-run --json

If the dry-run is acceptable, run the same command without --dry-run. Then
verify by replacing --dry-run --json with --verify --json.
```

## Upgrading To 4.0.0

Core `4.0.0` removes in-repo utility skills (moved to
`@catwithoutear/agent-harness-skills`), converges default skills to `16` (`9`
model + `7` user), replaces specialized roles with three capability envelopes
(`explorer`, `code-worker`, `reviewer`), adds `dsh`/`pi`/`omp` client support,
and streamlines `.changes` to the v4 schema (`plan.md`, `decisions/DR-*.md`,
`reviews/R<nn>-<slug>.md`).

- Re-running `harness-project` with `--skill-pack` and `--pack-skills` upgrades
  existing global external-skill consumers in place with `source_pack` metadata
  without target collisions; unmodified Core-retired targets (such as merged
  skills or retired templates) are backed up to
  `~/backup/agent-harness-core/snapshot-*/` and pruned safely, while modified
  files are detached with `manual_cleanup_required`.
- Use `--prune-packs` only when you intend to remove previously projected
  external-pack skills that are no longer requested.
- Existing v1/v2 `.changes/*` workspaces should be archived under
  `.changes/archive/` before validating active workspaces with the v4 schema.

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

## Change Workspaces

Use one workflow loop (`rules/loop-contract.md`) with materials proportional to
the work. Settled local changes can use a short plan naming the goal, affected
source, and validation; no separate no-design/no-pack justification or task
documents are required. For material unresolved solution decisions, use
`rules/loop-contract.md:Solution Decision Record` and settle the design before
dependent implementation.

Review code, designs, plans, and re-reviews through `harness-review` (with the
read-only `reviewer` capability envelope) using source evidence and the 4-line
diagnostic header. For interactive interrogation (`human`, `docs`, or `diff`
modes), use `grill`.

Each active v4 workspace under `.changes/<change-id>/` holds `plan.md`
(`draft|active|ready|done`), optional `decisions/DR-<nnn>-<slug>.md`, and
optional `reviews/R<nn>-<slug>.md`. Resolution is worktree-local-first: `init`
writes to the current worktree, and existing change lookup checks the current
worktree before falling back to the git common root:

```bash
harness-change-doc init <change-id> --json
harness-change-doc add-decision <change-id> --slug <slug>
harness-change-doc add-review <change-id> --slug <slug>
harness-change-validate --change <change-id>
```

## Self-Host The Core

This repository can install its own runtime projection from source assets:

```bash
node bin/harness-project.js \
  --target . \
  --clients codex,antigravity,dsh,pi,omp \
  --content rules,templates,skills,subagents \
  --include-optional-skills \
  --conflict overwrite \
  --json
```

Then verify:

```bash
node bin/harness-project.js \
  --target . \
  --clients codex,antigravity,dsh,pi,omp \
  --content rules,templates,skills,subagents \
  --include-optional-skills \
  --verify --json
```

The self-hosted projection creates runtime files under `.agents/skills/`,
`.agents/roles/`, `.codex/agents/`, `.agents/antigravity/agents/`,
`.pi/agents/`, `.omp/agents/`, `.changes/templates/`, `.rules/`, and
`.harness/projection-state.json`. Core does not select or install a durable
knowledge provider; the target repository owns that decision. Edit source
directories and manifest, then re-run the projector; do not hand-edit projected
runtime files.

## Development

Repository work happens on a task branch in a linked worktree; follow
[`rules/worktree-branch-policy.md`](rules/worktree-branch-policy.md) for branch
naming, worktree layout, integration, and pre-merge verification.

Run the default test suite:

```bash
npm test
```

Validate the manifest and audit repository worktrees directly:

```bash
node bin/harness.js manifest --json
node bin/harness.js worktrees --json
```

Recommended pre-handoff checks after changing source assets:

```bash
npm test
node bin/harness.js manifest --json
node bin/harness.js worktrees --json
PROJECTION_TARGET="$(mktemp -d)"
node bin/harness-project.js --target "$PROJECTION_TARGET" --clients codex,antigravity,dsh,pi,omp --content rules,templates,skills,subagents --conflict overwrite --json
node bin/harness-project.js --target "$PROJECTION_TARGET" --clients codex,antigravity,dsh,pi,omp --content rules,templates,skills,subagents --verify --json
rm -rf "$PROJECTION_TARGET"
node bin/harness-change-validate.js --all-active --schema "$PWD/schemas/change-workspace.schema.json"
git diff --check
```

A clean checkout has no projection to verify, so materialize one first.
`harness-change-validate` resolves worktree-local `.changes/` first (or checks
a specific `--change <change-id>` across worktree and git common root).

### Continuous integration

`.github/workflows/verify.yml` runs the verification jobs on every pull request
and uses `--all-active` against the clean checkout; the local sequence above
also runs `harness worktrees` and `git diff --check`. The required checks are
the workflow job names (`test`, `manifest`, `projection`, `change-schema`).
Protect the integration branch with `node bin/harness-branch-protection.js`
(dry run), `--apply` (owner action), or `--check` (drift).

## Ownership Rules

See [`AGENTS.md`](AGENTS.md) for the content ownership map, source boundaries,
and runtime-projection rules.
