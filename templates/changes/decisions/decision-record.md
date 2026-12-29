---
artifact: decision-record
status: draft
tags: [decision]
description: "Recorded comparison for an open solution decision."
---

# Decision Record

`add-decision` creates only the section skeleton; fill the comparison fields
below before the solution-design review.

- Optional front matter `supersedes: [DR-001]` records replaced decisions; use
  `add-decision --status frozen --supersedes DR-001` or `set-status --path
  decisions/DR-<nnn>-<slug>.md --status frozen` so replaced records and
  `decisions/README.md` update atomically.
- For a lightweight mid-implementation user pivot or rejected boundary, keep
  the four headings and record 1-2 concise lines under `## Context`,
  `## Decision`, and `## Consequences` (and mark `status: frozen` once
  user-confirmed).

## Context

- Problem:
- Change and requirement:
- Risk tier:
- Decision owner:

## Decision

- Selected option:
- Assumptions:
- Revisit trigger:

## Alternatives Considered

Compare the options against the criteria, record the evidence for each option,
and name the criterion and the reason each rejected option was rejected.

- Criteria:
  - <criterion from the accepted requirement or design constraint>
- Option A: <direction>
  - Evidence:
  - Disposition: selected
- Option B: <direction>
  - Evidence:
  - Rejected criterion: <criterion from the list above that the option fails>
  - Rejected reason: <evidence or labeled preference that rejected it>

## Consequences

- Positive:
- Negative:
- Follow-up:
