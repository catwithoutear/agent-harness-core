---
name: grill
description: Use when the user asks for an interactive grill session, stress-test of a plan/design against repo evidence, or hunk-by-hunk review of a local diff or commit range.
disable-model-invocation: true
---

# Grill

Stress-test an idea, planning artifact, or scoped code diff interactively.
Select one mode from the user's request (`human`, `docs`, or `diff`). Explore
the repository first whenever source or artifacts can settle a question.

## Authority & Boundaries

Read-only by default across all modes: do not edit, stage, commit, push, or
mutate external systems during grilling. Update `.changes/<change>/plan.md` or
`decisions/DR-*.md` only when the user asks to apply resolved decisions.

Do not use `grill` as a substitute for formal readiness or PR/MR findings-first
review (`harness-review` with `reviewer`), broad discovery (`architecture-scout`),
planning/slicing (`change-planner`), or prose polish (`technical-doc-refinement`).

## Mode: `human` (Interactive Plan Interview)

Interview the user until the plan is precise enough to execute or reject:

- Ask **one question at a time** (wait for the answer unless the user asks for a batch).
- Focus on decisions, not trivia; provide your recommended answer with each question.
- Question order: (1) goal and non-goals, (2) user-visible contract, (3) state,
  ownership, and lifecycle, (4) failure modes and recovery, (5) compatibility
  and rollback, (6) validation and observability, (7) slice boundaries.
- Stop when remaining uncertainty is product judgment or missing external input;
  summarize resolved decisions, changed assumptions, blockers, and next step.

## Mode: `docs` (Planning Artifact Challenge Pass)

Challenge a draft, plan, or decision against `.changes/<change>/plan.md`,
`decisions/DR-*.md`, rules, and source before coding:

1. Extract explicit and implicit assumptions as the attack surface.
2. Verify factual claims against source paths, APIs, call paths, and configs;
   mark unverified claims `unknown`.
3. Run a pre-mortem: assume the change failed later and name 3-5 failure modes.
4. Classify concerns (`Blocking | Significant | Minor`) by correctness,
   completeness, performance, maintainability, compatibility, or validation risk;
   propose an alternative or fix for every `Blocking` concern.
5. Output compact `Assumptions`, `Pre-mortem`, `Concerns`, and
   `Verdict: READY | READY_WITH_NOTES | NOT_READY | NEEDS_USER_DECISION`
   (and compact `Decision` / `Evidence` / `Rejected alternative` blocks if writing back).

## Mode: `diff` (Hunk-by-Hunk Diff Review)

Review scoped changes chunk-by-chunk when the user asks to grill or step
through each hunk. Narrow diffs over 20 files or 500 lines first; skip pure
formatting, lockfiles, or already-merged code.

1. Build a **Scope Packet** (do not rely on `git diff` alone): uncommitted/staged
   diff, task commit range vs base/merge-base, already-submitted task commits,
   active `.changes/<task>/` context, and excluded files/commits with reasons.
2. Step through chunks in dependency order (interfaces -> data -> control flow ->
   persistence -> errors -> tests -> docs), reading surrounding callers/callees.
3. Inspect six gaps: `Dependency` (who relied on old behavior), `Intent`,
   `Completeness`, `Necessity` (essential vs redundant), `Approach`, `Craft`.
4. Ask one question + recommended answer only when source cannot settle it.
5. Track chunks as `confirmed | needs change | unclear | skipped` and summarize
   needs-change items, unresolved blockers, highest-risk areas, and next actions.
