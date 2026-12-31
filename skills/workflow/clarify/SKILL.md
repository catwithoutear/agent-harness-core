---
name: clarify
description: Use when explicitly asked to clarify or rewrite an instruction, or when material ambiguity, conflicting constraints, unresolved references, missing critical context, or an unclear action boundary blocks safe execution.
disable-model-invocation: true
---

# Clarify

Rewrite an ambiguous user instruction into a semantically equivalent, execution-ready
prompt without expanding scope or manufacturing new authority.

## Core Rules

1. **Intent-first**: preserve the user's goal, action, target, qualifiers, negations,
   priority, and requirement strength ("must" stays "must"; "only/unless/at most" stay intact).
2. **No scope creep or new authority**: never add extra deliverables, frameworks,
   review gates, or write/deploy permissions. Read-only verbs ("inspect, explain,
   review") never expand into edit/commit/send permissions.
3. **Evidence-first**: resolve references from the message, conversation history,
   and read-only checks of named files/environment before asking the user.
4. **Block only on material ambiguity**: ask only if different reasonable interpretations
   would materially change the deliverable, scope, external side effects, or
   action boundary. Keep non-blocking details unspecified.
5. **Minimal questions & zero silent guesses**: ask the fewest high-gain questions
   (batch independent ones); if constraints conflict and context cannot resolve them,
   preserve both sides as blocking confirmation items. Timeout/no-reply is never approval.

## Workflow

1. **Extract semantic inventory**: goal, action, object/scope, deliverable,
   constraints/prohibitions, success criteria, provided context, and open items.
2. **Disambiguate from context**: check current message, active decisions, and
   explicitly referenced files (read-only; no unbounded exploration).
3. **Classify open items**:
   - *Context-resolved*: fill directly with cited source.
   - *Safe unspecified*: leave open in the rewritten instruction.
   - *Blocking ambiguity*: different answers materially alter outcome or authority.
4. **Draft & run bidirectional semantic audit** before answering:
   - Original -> Rewritten: was every requirement, constraint, and negation kept?
   - Rewritten -> Original: does every obligation trace to the input or verified context?
   - Did strength, scope, or read/write authority shift? If audit fails, revise first.

## Output

If blocking ambiguity or conflicting constraints remain:

```markdown
## Current Understanding

<Complete rewritten instruction preserving all settled constraints; mark blockers as "Pending confirmation: ...">

## Please Confirm

<Minimal independent questions, each stating how the choice changes the outcome.>
```

Otherwise, return the standalone rewrite in the user's language (unless translation
was requested) without AI boilerplate ("best practices", "production-grade"):

```markdown
## Rewritten Instruction

<Standalone, execution-ready instruction>

## Preserved & Unspecified (only when needed for verification)

- Preserved: <critical qualifiers or negative bounds>
- Left unspecified: <non-blocking details intentionally left open>
```

Wait for explicit confirmation if blocking ambiguity exists or unless the user
explicitly asked to clarify and immediately execute.
