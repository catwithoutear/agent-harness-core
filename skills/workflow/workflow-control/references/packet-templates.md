# Workflow Example Materials And Packets

Reference shapes for `workflow-control`. Ordinary settled work needs no
separate document for these; keep only material facts in the response or
owning artifact.

## Example Materials

Low-risk docs wording:

- Observe: read the target doc and current status.
- Packet: one sentence naming file, goal, and validation.
- Plan: edit one paragraph.
- Verify: run formatting or validator if the repo owns one.
- Persist: final answer can be enough when no change workspace is active.

Medium-risk skill update:

- Observe: read the skill, manifest entry, and current tests.
- Packet: name the behavior gap and trigger boundary.
- Plan: one bounded edit plus one regression check.
- Review: compare the example against the failure mode it should prevent.
- Verify: run skill validation and package tests.

## Packets

Context packet:

- goal and non-goals,
- active change when applicable,
- relevant source files and current state,
- minimal-implementation disposition when custom code is proposed,
- constraints, risks, and owner questions,
- planned validation.

Review packet:

- scope reviewed,
- intended behavior and design source,
- owning subsystem and module when implementation-design exists,
- diff or artifact paths,
- validation already run,
- findings and residual risks.

Handoff packet:

- current phase,
- changed files,
- exact commands and results,
- unresolved questions,
- next checkpoint.
