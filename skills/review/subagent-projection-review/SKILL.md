---
name: subagent-projection-review
description: Use when reviewing canonical subagent roles, client projections, authority boundaries, packet contracts, or projection metadata drift.
---

# Subagent Projection Review

Review canonical role sources and rendered client projections as one contract.
The goal is to catch drift before a client-specific projection grants extra
authority, loses packet requirements, or stops matching the canonical role.

## Inputs

- Canonical role source.
- Rendered client projection files.
- Client metadata requirements.
- Manifest entry for the agent, when packaged.
- Any shared packet or authority contract referenced by the role.

## Check

- Authority boundaries are explicit.
- Input and output packet requirements match the role.
- Forbidden actions are stated for read-only or review roles.
- Client metadata is valid for the target client.
- Runtime names are client-native but map back to one canonical role.
- Project-specific context is passed through packets, not patched into generic
  role bodies.
- Tool permissions match the role's authority.
- Model or effort hints are client-specific metadata, not behavioral drift.
- On Antigravity, audit `~/.agents/antigravity/agents/` (and project
  `.agents/antigravity/agents/`) for unmanaged/retired orphan definitions not
  tracked in `.harness/projection-state.json`, check enabled plugins for
  competing review subagent roles, and confirm read-only roles explicitly bound
  host-injected MCP tools to read-only lookups.

## Authority Review

Classify the canonical capability envelope before judging permissions:

- `explorer` (`writable: false`): read-only discovery, log distillation, and
  `$TMPDIR` probes with zero worktree mutations.
- `code-worker` (`writable: true`): bounded edits under `Mode: implement | prototype | bisect`;
  default `implement` does not commit, and `git commit -- <authorized-paths>`
  is allowed only when `Commit: checkpoint` is explicit.
- `reviewer` (`writable: false`): read-only adversarial code/design/re-review
  plus `$TMPDIR` breakage probes, emitting 4-state verdicts.

Verify all 5 client projections (`codex`, `antigravity`, `dsh` shared
`.agents/roles/`, `pi`, `omp`), preserving client-native user overrides (`model`,
`thinking`/`thinkingLevel`, etc.) without weakening write boundaries. Ensure
5-field Mission Packet pointers are never replaced by role-copy prose.

If a projection grants write authority to `explorer` or `reviewer`, report it
as high severity unless the canonical role explicitly allows it.

## Example Finding

High severity: canonical role says "read-only reviewer", but the Antigravity,
Pi, OMP, or Codex projection enables write tools or omits the read-only boundary.
Required fix: remove write authority or change the canonical role first.

Non-finding: Antigravity, Pi, and OMP use YAML frontmatter (with client-native
`tools` and preserved user overrides), Codex uses TOML metadata, DSH consumes
`.agents/roles/` (`capabilities.subagents: false`), and `.agents/roles/` copies
canonical Markdown while the same instruction body and authority contract stay
intact.

## Output

Report drift by:

- role,
- client,
- file,
- severity,
- evidence,
- required fix.

State `no drift found` only after checking every selected client projection.

## Common Mistakes

- Comparing rendered projections only to each other and not to the canonical
  role.
- Treating metadata differences as drift when behavior is identical.
- Forgetting that project context belongs in task packets, not generic role
  bodies.
- Leaving one client unreviewed after changing shared role text.
