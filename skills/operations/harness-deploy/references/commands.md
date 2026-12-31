# Deployment Commands

Run the current source package's CLI, or its verified installed equivalent.
Resolve paths and capabilities before substituting the placeholders below.
These examples do not authorize new targets, clients or writes.

## Selected Core Skills

Use `harness-project --help` and the current manifest for available options.
`--target` owns projection state even with `--scope global`: native global
targets expand under the home directory, while state stays at
`<state-owner-root>/.harness/projection-state.json`. Reuse the established root;
an unknown/incompatible home state is not permission to overwrite it.

```bash
node <core-root>/bin/harness-project.js \
  --target <state-owner-root> --scope global --clients codex \
  --content skills --skills <selected-skill-names> --conflict backup \
  --dry-run --json
```

Inspect the listed files, scope and conflicts, then apply the same arguments
without `--dry-run` if authorized. Verify with the same selection plus
`--verify --json`. Resolve user-global roots from the selected client's manifest;
Codex currently projects shared skills to `~/.agents/skills/<runtimeName>/`.
Do not also copy them into a project or another client's skill root when that
client already consumes the shared directory.

Core `--conflict backup` snapshots conflicting targets under
`~/backup/agent-harness-core/`; it does **not** archive every managed,
unmodified target before a source update. Preserve all selected prior targets
and the affected state when rollback requires them. `skip`, unmanaged or
unsupported records are not proof that the requested installation completed.
Do not manufacture ownership by editing stored hashes to match a new payload.

For a full install, select only required manifest content kinds and supported
clients. `--content subagents` uses the client agent renderer. A project overlay
may own its own filtering and migration; use its documented deployer and
verify the installed Core/overlay runtime, without a source override, when
that is an actual shipped capability.

## Supported Clients & Shared Role Layer

Core registers five projection clients (`codex`, `antigravity`, `dsh`, `pi`,
and `omp`). Invalid or removed client/content names fail closed.
`--content subagents` renders client-native agents where `capabilities.subagents`
is `true` (`.codex/agents/<name>.toml`, `.agents/antigravity/agents/<name>.md`,
`.pi/agents/<name>.md`, `.omp/agents/<name>.md`, plus their global equivalents)
and materializes the shared Markdown role layer at `.agents/roles/<name>.md`
(global: `~/.agents/roles/<name>.md`) for the three canonical envelopes
(`explorer`, `code-worker`, `reviewer`).

## DSH Delegation

Core ships no DSH host plugin and requires no `.dsh/agents` directory. DSH
(`capabilities.subagents: false`) consumes shared `.rules/`, `.agents/skills/`,
and opens role definitions from `.agents/roles/<role>.md` (fallback
`~/.agents/roles/<role>.md`) before passing them to its native `subagent`
facility.

For a DSH-only workspace, materialize the shared roots via:

```bash
node bin/harness-project.js \
  --target <client-root> \
  --clients dsh \
  --content rules,templates,skills,subagents \
  --conflict overwrite \
  --json
```

Verify the selected profile's effective configuration with
`dsh --profile <profile-name> --dump-config`; protect output that may contain
private settings. Inventory host and preset tools to exclude duplicate Harness
roles. In a new or explicitly reloaded session, check role visibility for the
lead and a teammate, read-only restrictions, leaf/depth behavior, and
dispatch/output. Package checks and configuration dumps do not prove live reload
or model behavior. Never restart services as an incidental deployment step.
