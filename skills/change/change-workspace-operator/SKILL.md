---
name: change-workspace-operator
description: Use when creating, locating, validating, or updating regulated .changes workspaces, terminology.md, task docs, reviews, timelines, or change indexes.
---

# Change Workspace Operator

Use `harness-change-doc` for regulated writes and discovery, and
`harness-change-validate` for policy checks, inventory, and cleanup hints.
Prefer these tools over hand-created files so front matter, tags, and index
links stay consistent.

Resolve `--state-root <state-root>` (legacy alias `--repo-root <repo>`) for the
canonical `.changes` owner (`state_root`) before regulated writes; use
`--code-root <code-root>` when the implementation checkout (`code_root`)
differs. Regulated writes reject symlinks and linked worktrees as state root.
For linked worktrees, run
`harness-change-doc --state-root <state-root> --code-root <code-root> resolve --change <change> --json`
or record why the active change is unresolved; never pick a change solely from
dirty git status or `--all-active`.

## Write Authority

Tool availability and non-trivial scope do not authorize creating a new
`.changes/` workspace or writing artifacts during `review-only`, `plan-only`,
or read-only tasks. Pre-authorized `decisions/DR-*.md` and `decisions/README.md`
updates in an existing workspace via `harness-change-doc` follow
`rules/loop-contract.md:Active Decision Guardrails`.

## Commands

| Need | Command |
|---|---|
| Read policy | `harness-change-doc --state-root <state-root> policy --json` |
| Create structured workspace | `harness-change-doc --state-root <state-root> --code-root <code-root> init <change-id> --description "..." --json` |
| Resolve roots | `harness-change-doc --state-root <state-root> --code-root <code-root> resolve --change <change> --json` |
| Index / list / locate / read | `harness-change-doc --state-root <state-root> index\|list\|locate\|read <change-id> [--artifact <artifact>] [--status <status>] [--json]` |
| Active frozen decisions | `harness-change-doc --state-root <state-root> locate\|read <change-id> --artifact decision-record --status frozen` |
| Freeze / transition DR status | `harness-change-doc --state-root <state-root> add-decision <change-id> --slug <slug> --status frozen [--supersedes DR-nnn]` / `set-status <change-id> --path <path> --status <draft\|reviewed\|frozen\|superseded>` |
| Execution map | `harness-change-doc --state-root <state-root> execution-map <change> --json` |
| Assign slice | `harness-change-doc --state-root <state-root> assign-slice <change> --slice <slice> --status planned` |
| Add regulated artifact | `harness-change-doc --state-root <state-root> add-terminology\|add-implementation-design\|add-review\|add-decision\|add-timeline\|add-task-slice <change-id> ...` |
| Declare change relation | `harness-change-doc --state-root <state-root> relation <change-id> --target <change-id> --type depends-on --reason "..."` |
| Objective work ledger | `harness-change-doc --state-root <state-root> work add\|update\|list <objective> ...` |
| Legacy migration | `harness-change-doc --state-root <state-root> migrate <change-id> --dry-run\|--apply` |
| Validate change / worktrees | `harness-change-validate --state-root <state-root> --change <change> --worktrees` / `--change <change-id> [--status --json]` |
| Inventory / cleanup / strict | `harness-change-validate --state-root <state-root> --change <change-id> --inventory --json \| --suggest-cleanup --json \| --strict-layout` |

Use `--all-active` only for repository audits; resolve the active change before
injecting validator output into a prompt.

## Detailed Procedures

Load `references/workspace-details.md` when working with:

- **Legacy migration**: `--dry-run` / `--apply` archive-first rules;
- **Example flows**: scope packets (`confirmed, disputed, and unverifiable`
  claims and `scoping confidence`), solution design -> pack -> task order
  (and return to solution design when a decision changes), and `add-review` /
  `add-timeline` hygiene;
- **Execution map contract**: V1 shared-state scheduling (`Worktree` local
  coordinate, `Last Evidence` change-relative pointers, `parallel` vs `stacked`
  rules with `stacked-branch-workflow`; never `branch-local-state`).

## Requirement Intake, Change Relations, And Objective Work Ledger

- When an authorized change workspace uses solution design, fill
  `requirements.md` with the request, problem/workaround, observable success
  signal, non-goals, and open questions (marking guesses as inferred; low-risk
  work may use a compact form). Intake completeness is a review judgment.
- Declare change coupling in `## Change Relations` via
  `harness-change-doc relation` before task-set review closes
  (`schemas/change-workspace.schema.json`; standalone changes leave it empty).
  Apply `rules/loop-contract.md:One Reviewable Outcome Per Change` rather than
  restating it.
- Long-running objectives record derived work (`W-01`, `derived_work: v1`,
  `templates/changes/objective-requirements.md`) in `requirements.md` under
  `## Derived Work` via `harness-change-doc work add|update|list <objective>`.
  Active rows need owner, next action, and `updated` date; `done` needs
  evidence or a change, with bidirectional `spawned-from <objective>` links
  validated by `harness-change-validate`.

## Review And Timeline Discipline

Read `README.md` first for current phase, authoritative review round, open
blockers, and superseded events. Keep `reviews/` and `timeline/` as
low-frequency evidence nodes for decision-changing events, not command logs.
Top-level `review-log.md` and `timeline.md` are legacy migration input only.

## Reading Output

`ERROR` fails validation; `WARN` requires a human or coordinator decision before
freeze; `NEXT_ACTION: ready` means no blocking issue for that mode; `GUIDE` and
cleanup suggestions are routing candidates—read files before moving or deleting.

## Regulated Writes

Use `harness-change-doc` to create `terminology.md`, `implementation-design/`,
`reviews/*.md`, `decisions/*.md`, `timeline/*.md`, and `tasks/*.md`, and use
`set-status` or `add-decision --status frozen --supersedes DR-nnn` so
`decisions/DR-*.md` and `decisions/README.md` stay synchronized (`README.md`
`- Confirmed decisions:` is optional summary text, not tool-managed state). Hand
edits afterward must keep front matter and README indexes synchronized.

## Common Mistakes

- Hand-creating review/timeline/task files without updating README indexes.
- Treating top-level `review-log.md` / `timeline.md` or `--all-active` as
  current active-change authority.
- Ignoring `terminology.md` or leaving warnings unresolved at freeze.
