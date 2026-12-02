---
name: verification-first
description: Use when choosing, writing, running, or reporting the smallest credible validation loop for a change, including tests, builds, artifact checks, command evidence, or verification gaps.
---

# Verification First

Choose the smallest credible feedback loop before claiming a design, fix, or
implementation is safe. If validation did not run, say so and record the gap.

## Core Rule

Validation is part of the plan, not a final decoration. Every task slice should
know what evidence would prove it and how to report missing evidence honestly.

## Boundaries

Use this skill for:

- selecting validation while writing proposal, design, or task slices;
- choosing a reproducer command for a known behavior;
- deciding whether a build, unit test, integration scenario, artifact validator,
  or manual/source check is the minimum credible loop;
- reporting `verified`, `not run`, `blocked`, `partial`, or `unconfirmed`
  evidence.

Do not use it to diagnose an unknown failure by itself; use `diagnose` first.
Do not treat document validation, formatting, or a broad build as behavioral
proof unless that is the whole change surface.

## Feedback Loop Selection

Choose among the following by the property to establish; this is not a required
sequence. Respect task and project restrictions on execution, including
review-only prohibitions on builds, tests, lint or CI. A prohibited or unneeded
command is not by itself incomplete review. Prefer the narrowest credible loop:

1. artifact/schema validation for `.changes`, specs, generated docs, or package
   manifests;
2. formatting/static sanity checks;
3. focused unit tests or direct command checks;
4. integration or API scenario;
5. end-to-end or remote/product scenario only when lower-level evidence cannot
   cover the behavior;
6. source reasoning when it can establish the specific claim; name any runtime
   behavior it does not establish.

Do not run tests before the relevant build or generated artifact exists. If a
pre-existing build or fixture is reused, record that assumption.

When selecting, writing, or assessing a behavior, regression, or fault-path
check, including a deliberate perturbation of its target or input, read
[test-design.md](references/test-design.md). It covers test boundaries,
independent expected results, substitutions, and regression closure;
`diagnose` owns causal investigation. Artifact-only checks do not need it.

## Validation Fidelity

When a local or narrower check stands in for a broader release, CI, integration,
or product gate, label how much it can prove:

| Fidelity | Meaning |
|---|---|
| `exact` | Same repository-owned command, configuration, fixture class, and execution surface as the target gate. |
| `equivalent` | Different wrapper, but materially the same executable, inputs, environment contract, and assertions. |
| `approximate` | Useful early signal, but it omits part of the target environment, generated inputs, external service, template, or orchestration path. |
| `remote-only` | No credible local substitute exists; the target remote/product gate remains authoritative. |

Rules:

- For structured evidence records, pair status with fidelity, such as
  `verified (exact)` or `not run (remote-only)`. Ordinary explanations may state
  the result and material limits in plain language.
- Do not claim an `approximate` check proves the broader gate.
- Do not upgrade fidelity because a check passed; fidelity describes coverage
  shape, not outcome.
- If a repository-owned script reports fidelity, quote that label rather than
  inventing a stronger one.
- If no fidelity can be determined, say so and name the coverage fact that is
  missing, instead of claiming a fidelity.

## Change Shape Matrix

| Change shape | Minimum credible loop |
|---|---|
| `.changes`, skill, rule, or docs only | applicable artifact validation or source consistency check |
| bug fix or regression | a check that reaches the reported failure pattern; plan to rerun an existing original scenario after the fix |
| parser/helper behavior | focused unit or command check for the changed behavior |
| API/CLI contract | contract artifact validation plus focused scenario |
| state transition or lifecycle logic | success and failure scenario where feasible |
| migration/compatibility behavior | old and new data/config examples |
| remote integration behavior | local checks first, then remote/product scenario if required |

## Evidence Format

Use an existing authorized task record, report or response. No new document is
required solely to report validation. Structured records may use this format:

```text
Validation:
- <command or check>: verified (exact)
- <command or check>: verified (equivalent)
- <command or check>: not run (remote-only; <reason>)
- <command or check>: blocked (<environment, approval, dependency, or missing build>)
- <command or check>: unconfirmed (<the confirming method that would settle it>)
- <evidence source>: partial / approximate (<what it proves and does not prove>)
```

When a substitution or internal seam materially limits what a check proves,
record its reason, observable assertion, fidelity, and remaining gap in the
existing evidence record. A failed command is useful only when its failure
matches the prediction being tested.

When a machine schema or formal evidence record uses these statuses, preserve
its required vocabulary. In ordinary explanations, use accurate plain language
without forcing every conclusion into a status label:

| Status | Meaning | Must report | Do not write |
|---|---|---|---|
| `verified` | command/check ran and passed | the command or check, and its result | "should pass", "looks fine", "probably works" |
| `not run` | skipped intentionally, with reason | the reason it was skipped | "should be ok", "untested but likely fine" |
| `blocked` | could not run because of environment, dependency, approval, or missing artifact | which of those applies | "failed", "not run" |
| `partial` | only lower-level, indirect, or source-review evidence exists | what that evidence proves and does not prove | "verified" |
| `unconfirmed` | the record does not show whether the check ran or what it returned, and no confirming method has been applied | the confirming method that would settle it | "partial", "unknown", "probably fine" |

Boundaries for `unconfirmed`, so it is neither a softer `partial` nor a skipped
check:

- `not run` versus `unconfirmed`: `not run` means the check is known not to have
  run; `unconfirmed` means the record does not establish whether it ran.
- `blocked` versus `unconfirmed`: `blocked` names a known blocker; `unconfirmed`
  needs no blocker, only a missing record or method.
- `partial` versus `unconfirmed`: `partial` has lower-fidelity evidence;
  `unconfirmed` has no evidence status until the confirming method is applied.

## Before Reporting

Use these questions to check material claims about a fix effect, runtime
behavior or check result. They require no separate checklist report.

```text
[ ] Does each conclusion name the range it covers?
[ ] Does each executed check name its command and result?
[ ] Does each skipped or blocked check name its reason or blocker?
[ ] Does each unknown judgment name the method that would confirm it?
[ ] Is fidelity stated when a local check stands in for a broader gate?
[ ] Does any structured evidence record follow its required status schema?
```

If an item cannot be answered, report the gap instead of the claim.

## Integration Points

- Feed validation targets into `change-planner` task slices.
- Feed executed evidence into `review-packet-gate`.
- Re-run after implementation fixes or review-driven replanning.
- Use `change-workspace-operator` for artifact validation commands in
  repositories that provide regulated change tooling.

## Example Validation Record

```text
Validation:
- harness-change-validate --repo-root . --change change-123: verified (exact)
- unit test for parser preserving unknown fields: verified (equivalent)
- API compatibility scenario: not run (remote-only; requires deployed service)
- source review of rollback path: partial / approximate (confirms branch path, not runtime behavior)
```

## Common Mistakes

- Saying "should pass" after only reading code.
- Running a broad build and calling it behavioral verification.
- Reporting a local approximation as if it proves the remote or product gate.
- Omitting exact command, environment, or reason a check was skipped.
- Omitting fidelity when a check stands in for a broader gate.
- Failing to rerun validation after review fixes.
