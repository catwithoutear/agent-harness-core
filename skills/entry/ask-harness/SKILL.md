---
name: ask-harness
description: Use when choosing a harness skill, agent role, client projection, core-vs-overlay path, or manifest route for agent workflow work.
disable-model-invocation: true
---

# Ask Harness

Use this as the routing front door for the harness. The answer should help the
user or next agent pick the smallest correct entrypoint before any installation,
migration, implementation, or review work starts.

## Inputs to Check

- User goal and exact wording.
- Current repository root and whether it is a core source checkout or a
  project-local deployment.
- Available core skills, overlay skills, agents, and clients.
- Active `.changes` workspace when the request is change-bound.
- Domain boundaries and client capabilities in the manifest, especially domain
  implementation requests that do not need harness routing.

## Evidence Resolution

Resolve evidence from the current repository root in this order:

1. `harness.manifest.json` is the canonical package contract in a core source
   checkout.
2. `.harness/core/harness.manifest.json` is the same package contract in a
   project-local deployment.
3. `.harness/projection-state.json` records which core assets were actually
   projected into the target. It is historical inventory.
   It does not prove that its target still exists or matches. Corroborate the
   target and recorded hash, or run the applicable projector or deployer with
   `--verify`, before a current installed-state claim.
4. `.harness/*-overlay/` and the client-visible skill directories show overlay
   assets when the overlay does not provide its own manifest.

Before treating either manifest candidate as Core, confirm its `name` is
`@catwithoutear/agent-harness-core`. A differently named root manifest may own
project or overlay policy, but it must not supersede the deployed Core manifest;
use each authority only for the assets it owns.

When a self-hosted core checkout has both manifest paths, use the repository
manifest for source-authoring decisions and projection state for installed-state
decisions. Trust the matching manifest over memory or old conversation state.

Do not report that the repository has no manifest until both manifest paths
have been checked and identity-validated. Do not copy the deployed manifest to
the repository root to make discovery succeed. Only call the result best-effort
when no manifest candidate exists that passes Core identity validation; then
name the missing authority and route from projection state and visible files.

## Routing Order

1. Prefer a single command when the user needs deterministic status, creation,
   validation, projection, or inventory output.
2. Prefer one core skill when the task is generic harness work.
3. Prefer one overlay skill when the task is project-domain work and the overlay
   explicitly owns that domain.
4. Combine skills only when the task naturally crosses boundaries, such as
   skill authoring plus projection review.
5. Ask a clarification only when the safe entrypoint depends on information that
   cannot be discovered from the repo.

Do not treat an orchestration skill as a substitute for the specialist skills it
routes to. If an orchestration skill says to activate a lower-level skill, name
that lower-level skill explicitly in the recommendation.

## Example Routes

| User asks | Recommended route |
|---|---|
| "Which command validates this change workspace?" | `harness-change-validate` first; use `change-planner` when planning or updating `.changes/<change>/plan.md` or `decisions/DR-*.md`. |
| "Review this project-domain MR." | Use the overlay MR review skill and the overlay domain skill named by the manifest; do not route to a generic core review skill as a replacement. |
| "Improve a core skill and its projections." | Use `skill-authoring-governance`, then `subagent-projection-review` if client-visible role or projection behavior changes. |
| "Deploy or update Harness with no duplicate skills or roles." | Use `harness-deploy` for scope, existing discovery roots, backups and verification; it routes to the existing projector or project deployer. |
| "Protect the integration branch or check protection drift?" | Use `harness-branch-protection` dry run first, then `--apply` as an owner action; `--check` is read-only drift detection. |

For integration-branch protection, use `commands.branchProtection`
(`harness-branch-protection`): dry run is the default, `--apply` is an owner
action that needs an authenticated `gh` with admin rights, and `--check` reports
drift. Core registers five projection clients (`codex`, `antigravity`, `dsh`,
`pi`, and `omp`) and projects three canonical capability envelopes (`explorer`,
`code-worker`, `reviewer`) into client-native paths (when
`capabilities.subagents` is `true`) plus the shared Markdown role layer
(`.agents/roles/<role>.md`, global `~/.agents/roles/<role>.md`).
For DSH (`capabilities.subagents: false`), delegate through the host's native
subagent facility: open the shared role file at `.agents/roles/<role>.md`
(fallback `~/.agents/roles/<role>.md`) and pass it to the subagent or teammate
call. Core ships no DSH host plugin and no `integrations.dsh` entry; do not
embed personas in presets.
Use `harness-deploy` for installation, backups, `--skill-pack` composition,
and verification. All five clients share `.agents/skills/` (global
`~/.agents/skills/`). Preserve native settings and user model/thinking
overrides; do not invent `.dsh/agents` or duplicate skill roots.

For review and questioning routes: use `harness-review` (with `reviewer`) for
code, diff, design, plan, or re-review passes; use `grill` (`human`, `docs`,
or `diff` mode) for interactive interrogation; use `architecture-scout`,
`diagnose`, `prototype-spike`, and `verification-first` for focused evidence
gathering.

## Output

Answer in this shape:

- Recommended entry: skill, CLI tool, or agent name.
- Audience: user or model.
- Why: the trigger or manifest field that matched.
- Required context: files, manifest data, or current state needed before use.
- Next prompt: one concrete prompt the user can run.
- Related commands: read-only or status commands first.
- Do not use: common confusion or negative trigger.

Keep the answer short. This skill chooses a path; it does not perform the path.

## Optional Meta Skills

Meta-governance and research skills (`category: "meta"`, `enabledByDefault: false`)
stay out of default project skill lists to keep turn-1 context lean. Project
them explicitly with `--skill-categories meta`, or read them on demand from
`.harness/core/<source>/SKILL.md` in deployed repositories:

| Skill | Use when | Source |
|---|---|---|
| `skill-authoring-governance` | authoring or routing skills and manifest entries | `skills/review/skill-authoring-governance/SKILL.md` |
| `skill-judge` | evaluating skill quality before migration or release | `skills/review/skill-judge/SKILL.md` |
| `skill-cleaner` | auditing client skill roots for bloat or duplicates | `skills/operations/skill-cleaner/SKILL.md` |
| `subagent-judge` | evaluating subagent prompt quality and contracts | `skills/review/subagent-judge/SKILL.md` |
| `subagent-projection-review` | reviewing canonical roles vs client projections | `skills/review/subagent-projection-review/SKILL.md` |
| `workflow-packaging-auditor` | auditing work history for repeatable automation | `skills/workflow/workflow-packaging-auditor/SKILL.md` |
| `novelty-assessment` | judging research idea novelty against prior work | `skills/workflow/novelty-assessment/SKILL.md` |

## Common Mistakes

- Recommending a skill only because its name matches one word in the request.
- Treating the absence of a root manifest as evidence that a project-local
  harness deployment has no manifest.
- Ignoring client capability boundaries or domain ownership.
- Recommending overlay-specific skills for a core-only harness task.
- Recommending a destructive or write command before a read-only status command.
- Claiming a skill is installed without checking the manifest or filesystem.

## Never

- Install, migrate, commit, push, or run external installers unless the user
  explicitly asks.
- Invent skill names.
- Hide uncertainty about missing manifests, missing overlays, or unavailable
  clients.
