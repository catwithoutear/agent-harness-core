---
name: stacked-branch-workflow
description: Use when planning, splitting, inspecting, rebasing, cascading, merging, or force-pushing stacked branches, stacked MR/PR chains, dependent branches, or large changes needing reviewable branch boundaries.
---

# Stacked Branch Workflow

## Core Principle

A branch stack is a reviewable dependency chain: each branch answers one review
question, depends only on lower branches, and remains safe to rebuild when a
lower branch changes.

## Mode Selection

| User intent | Mode | Mutate refs? |
|---|---|---|
| Split a large change or decide whether to split | Planning | No |
| Review or inspect an existing stack's topology/status | Maintenance report | No |
| Rebase, replay, cascade, merge, or push a stack | Maintenance execution | Only after safety checks |

For review, status, or planning, stop at a report; never mutate Git refs unless
explicitly authorized.

## When Not To Use

- Single-commit fixes with no dependent branches.
- Repository-specific documentation, validation, packaging, or memory policy
  (follow active repo instructions).
- Code-correctness review (use a review skill after the stack shape is clear).

## Stack Invariants

1. **Dependency direction**: foundation before consumers.
2. **Behavior boundary**: pure refactors and behavior changes do not share a branch.
3. **Review boundary**: one branch, one question a reviewer can hold in mind.
4. **Test boundary**: tests live on the lowest branch that validates the behavior.
5. **Rollback boundary**: riskier or broader changes sit higher in the stack.
6. **Independent validity**: each branch compiles and is explainable on its own.

## Execution Flow

- **Planning**: separate refactor, interface, core logic, integration, and tests;
  verify each layer builds and tests independently (see
  `references/example-session-expire.md` only if needed).
- **Maintenance**: map ancestry and local/remote SHAs first; record pre-rewrite
  parent SHAs before rebase; cascade bottom-up (`--onto`); verify each layer's
  `<parent>..<branch>` range with `git diff --check`, `git range-diff`,
  `git patch-id --stable` (identical patch-ids + unchanged lower interface
  allow Verdict inheritance; any drift requires `harness-review` `re-review`),
  and repo format/static/test checks (not worktree-only diffs).
- **Push & merge**: use `--force-with-lease` only after fetching remote SHAs and
  inspecting replayed deltas; merge bottom-to-top (`L1 -> rebase L2 -> merge L2`).

Load [`references/recipes.md`](references/recipes.md) for splitting steps,
checklists, and `git` recipes.

## Output Templates

### Stack Plan

```text
Stack plan:
- Base:
- Layers:
- Review question per layer:
- Tests per layer:
- Rollback boundary:
- Open decisions:
```

### Maintenance Report

```text
Stack status:
- Base:
- Topology:
- Local/remote divergence:
- Layers needing cascade:
- Proposed rebase/replay sequence:
- Checks before push:
- Push order:
- Risks / unknowns:
- Confidence:
```

## Common Mistakes

- Treating sibling branches as a linear stack because diffs overlap; ancestry defines a stack.
- Rewriting a pushed branch without fetching the expected remote SHA first.
- Patching only the top branch after a lower-layer API change instead of cascading.
- Splitting by directory labels ("models, managers, handlers") rather than reviewable behavior.
- Deferring all tests to the top branch or leaking repo-specific policies into this skill.
