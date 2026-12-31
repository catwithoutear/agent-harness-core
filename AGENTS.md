# Agent Harness Core Instructions

This repository is the source package for a generic agent harness. It must stay
project-agnostic and reusable across target repositories.

## Operating Model

- Treat `harness.manifest.json` as the installable asset index and client
  capability contract.
- Treat `agents/`, `skills/`, `rules/`, `templates/`, `lib/`, and `schemas/` as
  source.
- Treat `.agents/`, `.codex/`, `.omp/`, `.pi/`, `.changes/templates/`, `.rules/`, and
  `.harness/` as projected runtime output when they exist. Do not hand-edit
  projected files.
- For non-trivial work, use the evidence-gated workflow: observe, gather
  source-verified context, plan, review the plan when risk warrants it,
  implement a bounded slice, review, verify, then hand off.
- Do repository work on a task branch in `.worktree/`, never on `main`. Follow
  [`rules/worktree-branch-policy.md`](rules/worktree-branch-policy.md) for branch
  naming, worktree layout, integration, and the verification required before
  merge.

## Content Ownership

Each kind of content has one owner. A contract appears once; other documents
reference it by path instead of restating it.

| Content | Owner |
|---|---|
| Normative contracts | `rules/` |
| Canonical subagent roles | `agents/` |
| Procedures and execution detail | `skills/` |
| Executable policy and tooling | `lib/` |
| Artifact shape | `templates/` |
| Routing and boundaries | `AGENTS.md` |
| User-facing usage | `README.md` |

Projected runtime output (`.rules/`, `.agents/`, `.codex/`, `.omp/`, `.pi/`,
`.harness/`, and the other client roots) mirrors its source and is never the
owner.

## Boundaries

- Do not add project-specific product facts, build commands, private endpoints,
  issue tracker assumptions, or domain workflows to core assets.
- If an instruction only applies to one target repository, it belongs in that
  repository's overlay, selected durable knowledge provider, rules, or skills.
- Core may describe how to resolve and verify durable knowledge, but it must not
  select, install, name, configure, or grant write authority to a provider.
- Do not rely on native client recursive discovery. Source skills may be
  categorized, but runtime skill projection must remain flat.
- Keep optional utility/infrastructure skills in an external skill pack (such as
  `@catwithoutear/agent-harness-skills`), not in Core; project selected pack
  skills via `--skill-pack` and `--pack-skills` (or `--skills`).
- Keep `meta` skills `enabledByDefault: false` in `harness.manifest.json`, and
  project them only through `--skills`, `--skill-categories meta`, or
  `--include-optional-skills`.
- Do not add compatibility aliases for removed command names unless an approved
  design explicitly changes that boundary.

## Editing Guidance

- When adding or renaming an asset, update `harness.manifest.json`, tests, and
  projection expectations in the same change.
- When editing a projected runtime file, stop and edit the corresponding source
  file instead.
- Use `harness-change-doc` and `harness-change-validate` for v4 change
  workspace state (`plan.md`, `decisions/DR-*.md`, `reviews/R<nn>-<slug>.md`)
  when a task needs durable planning, review, or handoff records.
- Keep README material user-facing and stable. Put detailed procedure in skills,
  rules, or implementation docs.
- When changing semantic content in `README.md` or `README_CN.md`, check the
  paired file and keep both synchronized in the same change when meaning,
  commands, sections, installation guidance, warnings, behavior claims, or
  user-facing instructions change. Formatting-only, typo-only,
  punctuation-only, or line-wrap-only edits do not require paired changes unless
  they affect meaning.

## Self-Hosting Projection

Install this repository's own runtime projection from source assets across the
5 supported clients:

```bash
node bin/harness-project.js \
  --target . \
  --clients codex,antigravity,dsh,pi,omp \
  --content rules,templates,skills,subagents \
  --conflict overwrite \
  --json
```

When working on harness skill/subagent governance in this repo, include
`--include-optional-skills` so `meta` skills are also projected alongside
default skills (passing `--skill-categories meta` alone selects only `meta`
skills).

Verify the projection:

```bash
node bin/harness-project.js \
  --target . \
  --clients codex,antigravity,dsh,pi,omp \
  --content rules,templates,skills,subagents \
  --verify --json
```

## Verification

Run these checks before handoff after changing source assets:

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

A clean checkout has no projection to verify, so materialize one first. In v4,
`harness-change-validate` resolves worktree-local `.changes/` first (and
`--change <change-id>` falls back to the git common root if needed), so
`--all-active` validates active workspaces in the current worktree or clean CI
checkout. See [`rules/worktree-branch-policy.md`](rules/worktree-branch-policy.md)
for the matching sequence and the branch protection runbook.
