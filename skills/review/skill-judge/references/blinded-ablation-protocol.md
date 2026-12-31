# Blinded Ablation Protocol

Use this protocol when evaluating whether a new or revised skill produces real
behavioral delta rather than prompt bloat or author wishful thinking.

## Setup

1. Select 2–4 representative tasks inside the skill's stated trigger domain plus
   1–2 near-boundary negative tasks where the skill should NOT alter behavior.
2. Prepare two isolated evaluation runs per task under identical repository
   commits and tool permissions:
   - **Baseline (`A`)**: without the skill (or with the prior stable version).
   - **Treatment (`B`)**: with the candidate skill loaded.
3. Strip skill names, branch names, commit messages, and author rationales from
   the run outputs before evaluation, and randomize `A`/`B` labels per task.

## Scoring & Decision Gate

Evaluate each anonymized pair against the task's acceptance checks and failure
invariants:

- **Knowledge delta**: did `B` catch a real failure mode, edge case, or command
  invariant that `A` missed?
- **False-trigger / bloat cost**: did `B` over-trigger on negative tasks, invent
  extra ceremony, or increase prompt size without measurable gain?
- **Keep criterion**: retain or merge the skill change only if `B` wins on
  objective checks or failure prevention without regressing negative-boundary
  tasks; otherwise drop prose bloat or promote the constraint into a schema,
  validator, or test.
