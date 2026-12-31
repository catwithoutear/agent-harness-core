---
name: prototype-spike
description: Use when a proposal or design has unresolved feasibility risk that needs a bounded experiment, throwaway prototype, API probe, parser trial, or proof of concept before implementation.
---

# Prototype Spike

Use a spike as a bounded evidence loop for proposal or design uncertainty. A
prototype answers a question; it is not production implementation.

## Core Rule

Run the smallest experiment that can decide a proposal/design question, then
write the result back to the owning change artifact and discard, reimplement, or
explicitly route any kept work through the normal implementation workflow.

## Lifecycle Placement

`prototype-spike` resolves approach or feasibility risks before locking
`.changes/<change>/plan.md` (and `decisions/DR-*.md`):

```text
scouting / question
  -> candidate approach in plan.md (or chat draft)
  -> spike for unresolved direction, parser, migration, or integration risk
  -> update plan.md / decisions/DR-*.md with spike evidence
  -> change-planner slice locking
```

Default trigger points:

- before drafting `plan.md` when no candidate direction can be chosen from source
  reading alone;
- during `plan.md` / `DR-*` drafting when a specific assumption needs proof;
- after review only when a `[PREMISE_BROKEN]` or failed design forces reopening;
- not during normal implementation, unless the coordinator explicitly replans.

## Boundaries

Do not use this skill when repository-native precedent or source reading already
answers the question. Do not use it to bypass review or task planning. Avoid
editing production paths unless the user approves and the worktree is isolated.

Preferred locations:

- `.changes/<change>/prototype/` (ephemeral scratch, clean before handoff) or
  `$TMPDIR/<change>-prototype/` for throwaway scripts, fixtures, or logs.

## Arena Multi-Worktree Competition (Optional)

When two or more genuinely distinct architectures compete on an unsettled high-risk
boundary:

1. Freeze one shared contract, fixture suite, and acceptance predicate first.
2. Run each candidate in its own isolated linked worktree (`code-worker` with
   `Mode: prototype`, `Commit: checkpoint` if authorized) against the identical
   contract.
3. Run a **blinded synthesis** via `reviewer` (strip author/branch preference;
   compare diffs, failure handling, complexity, and check results on the shared
   contract) and record the winner in `decisions/DR-*.md` before discarding or
   re-implementing cleanly via `change-planner`.

## Spike Brief

Write a brief in `plan.md` (or the active draft) before running the experiment:

```text
Spike:
- Question:
- Why source reading is insufficient:
- Location:
- Timebox/scope:
- Success signal:
- Discard/absorb decision:
```

## Execution

1. State the question and the artifact it will update.
2. Build the narrowest experiment that answers the question.
3. Use real repository types, payloads, protocols, or representative fixtures
   where possible.
4. Keep generated output and logs out of production directories.
5. Record the result in `plan.md` or `decisions/DR-*.md`.
6. Before production use, pass the chosen behavior to `change-planner` and
   implement in repository-native style.

## Example Spike Loop

```text
Spike:
- Question: Can the existing parser preserve unknown fields during rewrite?
- Why source reading is insufficient: callers use two serialization paths.
- Location: /tmp/change-123-parser-spike
- Timebox/scope: one fixture and two parser entry points.
- Success signal: unknown fields survive parse -> modify -> serialize.
- Discard/absorb decision: discard script; add production test if behavior is chosen.

Spike result:
- Answer: path A preserves fields; path B drops them.
- Evidence: fixture output diff.
- Production decision: reimplement chosen path through normal task slice.
- Follow-up plan change: `plan.md` must route rewrite through path A or define field loss.
```

## Common Mistakes

- Letting exploratory code become production code without redesign and review.
- Running a broad experiment without a single decision question.
- Treating a mock-only success as proof of integration behavior.
- Forgetting to update `plan.md` or `decisions/DR-*.md` after the spike answers the question.
