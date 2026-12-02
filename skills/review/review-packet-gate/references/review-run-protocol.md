# Review-Run Protocol Details

Authoritative protocol definition: `review-packet-gate:Review-Run Protocol`.
Routing and selection detail lives in `references/review-run-routing.md`.

## Execution Selection

The request's `execution_profile` selects how the existing protocol executes:
`execution_profile=native` is the default for a new formal review, including requests to delegate
a subagent for formal deep review. Use the client's actual subagent API and a
fresh conversation when supported (`fork_turns=none` in Codex). Native requires
source navigation, real returned actor output, capability comparison and
coordinator acceptance; it does not require provider conformance or signing
credentials and does not claim filesystem or cryptographic isolation.

The selected readable source view must cover the complete target and assigned
units, including any required baseline/deleted-file or diff-only material.
Native admission does not materialize that history automatically. If a required
unit has no verifiable source in the selected view, retain the source gap and
`NOT_READY`; never omit it or replace it with a current unrelated file.

Select `isolated` only for an explicit strong-isolation requirement with an
integrated provider. Its existing capability/conformance admission remains
mandatory. Do not substitute native after isolated admission fails. Historical
persisted routing/preflight records without an execution selection retain their
legacy isolated interpretation; do not rewrite their digests or lineage.

Assurance (`quick`, `standard`, `deep`) controls evidence depth, not the execution
profile. Native deep review retains complete scope, independent inventory and
comparison, immutable attempts and all five owner gates. Admission or a
successful child execution does not establish readiness.

The coordinator persists one immutable dispatch contract before dispatch:

```json
{
  "contract_digest": "sha256:<digest>",
  "rules": [{"rule_id": "<id>", "source_ref": "<portable-ref>"}],
  "scope": ["<portable-scope>"],
  "dimensions": [{"dimension_id": "<id>"}],
  "relations": [{
    "relation_id": "<id>",
    "unit_key": {"unit_path": "<path>", "anchor_kind": "<kind>", "anchor_value": "<value>"},
    "dimension_id": "<id>",
    "rule_ref": {"rule_id": "<id>", "source_ref": "<ref>"}
  }]
}
```

The reviewer receives the dispatch digest, exact rules, scope, dimensions, and
target identity. The deep verifier Phase A receives only the machine-built
neutral packet described below, never the expected-lane dispatch. After both
lanes seal, Phase B may compare the dispatch and sealed reviewer evidence.
Discovery may add a target-derived relation, but it may
not remove an assigned relation and every expansion must reference an assigned
rule source and dimension. A relation is identified by
`UnitKey + DimensionId + RuleRef`; a summary, narrative, or row count cannot
replace relation-level evidence.

## Target Identity

For a Git worktree or artifact set, resolve the portable target before
dispatch. The helper writes JSON to stdout and never persists local roots:

```text
node <review-packet-gate-skill-root>/scripts/review-target-digest.mjs target \
  --kind git-worktree --code-root <path> --base <commit> [--head <commit>] \
  [--untracked-scope <path>]... [--include-path <path>]... \
  --declaration <utf8-file> --json

node <review-packet-gate-skill-root>/scripts/review-target-digest.mjs target \
  --kind artifact-set --artifact-root <path> --include-path <path>... \
  --declaration <utf8-file> --json
```

The helper uses `fingerprint_format=review-target`, UTF-8 declarations with one
final LF, and fail-closed target errors. The result is evidence for the
request and discovery record, not a substitute for the dispatch contract.

## Dispatch And Return

```text
reviewer: request + dispatch contract + target
  -> correctness findings + relation-level review-ledger

verifier inventory: machine-built neutral Phase-A packet
  -> original independent inventory + source evidence

coordinator: independent inventory + immutable expected contract
  -> sealed discovery -> separate shard planning -> managed dispatch

verifier compare: sealed discovery + shard closure + reviewer ledger
  -> coverage aggregate only

coordinator: aggregate + review result + implementation evidence
  -> durable gate-result
```

Inventory receives no reviewer ledger, findings, prior comparison, or
conclusion. The reviewer owns correctness findings and the verifier owns
coverage comparison. Neither role emits `overall_gate` or mutates the target.

For deep review, do not hand-author the Phase-A packet. Extract the machine-built
packet with `review-run.mjs phase-a-packet`. Native admission binds the target
and selected source snapshot. Give the actor the separate fixed-root invocation
and neutral source/rule materials; never expected relations, reviewer output,
prior findings or a desired alternative. After discovery seals and planning
completes, use `native-review-packet` for each native deep reviewer assignment.
Admit its attempt before launching the actual host subagent. Include the
machine admission output (actual deadline) and immutable request/routing
records (assurance, discovery policy and retry/checkpoint budgets) with that
assignment; these expected-lane records must never enter Phase A. Save the original returned
report and source-read receipts in the existing change-relative Review Packet
materials. Record the actual child execution identity, input packet digest and
terminal execution status when submitting discovery or the reviewer ledger.
Supply `--code-root` for native discovery/append source checks. The `dispatch`
transition prepares state; it does not launch an actor. Missing, running,
cancelled or failed output cannot be synthesized into a successful return.

For a native deep request, omit isolated `provider_policy`/`deep_preflight` and
set `native_preflight: {source_snapshot: <source-snapshot result>}`. The local
root stays in the invocation, outside portable records. The managed sequence is:

```text
accept --input <request.json>
phase-a-packet                     # launch fresh native inventory with this output
discover --input <discovery.json> --code-root <root>
begin-planning / plan --input <plan.json> / dispatch
native-review-packet --shard-id <id> --attempt-id <id>
admit-attempt --input <admission.json>  # input_digest = reviewer packet.record_digest
# launch actual native reviewer, then inspect its comparison evidence
append-attempt --input <ledger.json> --code-root <root>
aggregate --input <owner-gates.json>
```

Each invocation uses `review-run.mjs <action> --run-root <managed run> --json`.
Native successful submissions carry `native_execution` with the actual host
`execution_id`, `execution_status: "completed"`, machine `input_digest`, and
`output_ref`/`source_receipts_ref`. Each material ref is exactly
`{path: "reviews/materials/<run-id>/<name>.json", digest: "sha256:<raw-byte hash>"}`
relative to the owning change. The receipt material is an array of unchanged
`source-read` results. The reviewer raw JSON is the original ledger body without
the coordinator's `native_execution` wrapper.

Raw narrative reports may be JSON material bodies referenced by that ledger.
If a managed Markdown review is needed, create it through the existing change
document tool and its review-round template/index contract. An arbitrary raw
Markdown filename or frontmatter is not a valid regulated review artifact;
preserve original returns separately when preparing the managed document.

The Phase-A raw JSON has only `observed_units`, `observations`, and `source_refs`.
Each unit is a `UnitKey`; each observation has `unit_key`, a neutral
`dimension_id`, `disposition`, and nonempty `evidence_refs`. Preserve this as
`native_inventory` in discovery and map each observation exactly once through
`native_observation_mapping: [{observation_index, relation_ids, reason?}]`.
Context observations may have no relation IDs with an explicit reason; assigned
relations must all have a mapping. Mapping completeness is structural evidence:
the verifier must still check whether mapped observations support those rows.
Do not rewrite child observations or author a successful reviewer ledger on its
behalf. See the schema for the existing discovery/ledger fields.

The coordinator resolves bounded comparison returns before sealing the ledger,
then the verifier compares the sealed inventory against the assigned relations
and reviewer evidence. Preserve original reports and all named gaps. Native
execution records and matching hashes are traceability, not strong isolation or
automatic semantic validation. Keep neutral Phase A and expected Phase B
materials separate even though the host may expose shared filesystem/tools.

For explicitly isolated execution, accept the run only after the provider has
a current runtime conformance receipt and a complete capability matrix. Its
closed schema binds the exact protocol,
run id, phase, target fingerprint, provider, target-view capability and
firewall policy. Unknown fields—including expected relations, dispatch,
ledger, findings or a prior conclusion—are contamination and fail closed. A
new run id does not sanitize an execution identity that already saw the
expected lane; the two lane attestations must prove distinct execution,
broker-token, read-log and result-channel identities.

## Relation Ledger

Every expected relation has exactly one explicit status: `covered`,
`not-covered`, or `not-applicable`. Each entry requires evidence;
`not-applicable` additionally requires reviewer authority and a rationale. It
can never be inferred from an omission. Missing, duplicate, unknown, stale, or
unassigned relations remain visible as typed gaps:
`RULE_SOURCE_GAP`, `UNIT_IDENTITY_GAP`, `RULE_COVERAGE_GAP`,
`APPLICABILITY_GAP`, `EVIDENCE_GAP`, `STALE_REVIEW`, and
`CONCLUSION_CONFLICT`.

For reuse/necessity relations, reviewer evidence must reference the compact
`Capability Comparison Evidence` owned by
`workflow-control/references/minimal-implementation.md`. Carry this authority
in the existing rule source and dimension mapping; use existing ledger
evidence references, not a new gate or parallel report. In Phase B, check that
the referenced evidence is available and addresses the assigned block; missing
or unrelated evidence is an `EVIDENCE_GAP`. Correctness of the comparison remains
the reviewer's responsibility, with coordinator acceptance under
`workflow-control:Review Coverage`. A coordinator-rejected comparison against
different behavior does not support `covered`; the reviewer must supply a
corrected comparison or record `not-covered`. Structural closure cannot
rehabilitate that result.
Do not disclose expected comparisons to
the isolated Phase-A lane.

The reviewer records a missing comparison as `not-covered`, not `covered`.
If Phase B finds that a claimed comparison is unavailable or unrelated, retain
that required difference and `independent_review_gate=NOT_READY` until the
reviewer supplies current evidence and the comparison closes. The coordinator
must consume that owner result; structural ledger closure cannot override it.

`validateLedger` checks identity, status and nonempty portable evidence
references; it does not read their targets or prove their semantic adequacy.
A machine-closed ledger cannot by itself certify capability discovery or a keep
reason. Preserve this limit when reporting `coverage_gate` and the final gate;
do not use a passing validator to override a known evidence gap.

Resolve coordinator acceptance returns before `append-attempt` seals the
reviewer ledger. Preserve the raw report and return with evidence references;
the reviewer supplies the terminal ledger, recording unresolved required
comparisons as `not-covered`. An execution may have succeeded while coverage
remains incomplete. If the reviewer has not returned, keep the admitted
attempt open and use its existing timeout/cancellation policy; do not synthesize
a successful ledger. A non-gating `coordinator_source_assessment` cannot stand
in for this owner response or close the gap.

If the ledger is already immutable, do not edit it or append an overlapping
successful retry: aggregation treats duplicate relations as gaps, not as a
newest-result selection. Finish an already recorded `not-covered` run with
`NOT_READY`, or invalidate an erroneously accepted run, and obtain corrected
owner evidence in a successor run. Preserve the prior report, rejection and
run lineage in the existing Review Packet. The filesystem lifecycle does not
validate this cross-run lineage; the coordinator checks those references.
Before consuming a gate, read the latest fenced control revision. An
`invalidated` run's old `READY` file is historical and must not authorize
progress; invalidation does not rewrite it. `completed` describes lifecycle
termination, not gate acceptance.
Recheck the returned comparison and current target before accepting the
successor; a new run id alone supplies no missing semantic evidence.

Discovery must be sealed before planning, and the sealed discovery plus shard
closure must exist before dispatch, comparison or aggregation. The runtime
state machine rejects skipped barriers. A failed child, unavailable source,
target mismatch, provider gap, expired attempt or unresolved boundary produces
`coverage_gate=NOT_READY` for deep review.

## Durable Lifecycle

Records are canonical JSON with a self-digest, portable relative references,
immutable parent lineage, and fenced control revisions. The regulated document
tool owns the run root:

```text
harness-change-doc --state-root <state-root> --code-root <code-root> \
  init-review-run <change> --run-id <request-id> --json
```

The protocol store owns child records below
`.changes/<change>/review-runs/<run-id>/`; validators are read-only. The
minimum lifecycle is:

```text
created -> discovering -> discovery-sealed -> planning -> dispatch-ready
        -> running -> aggregating -> completed | cancelled | invalidated
```

Use the machine transitions `discover`, `begin-planning`, `plan`, and
`dispatch`; do not combine discovery with shard planning in one unsealed agent
phase. Every request declares discovery, run, attempt, checkpoint, relation,
shard and retry budgets. Admit each reviewer before launch, record diagnostic
checkpoints, and sweep timeouts into typed failed ledgers. Diagnostic
checkpoints are explicitly ineligible for coverage and independent evidence.
Failed or cancelled attempts remain visible, retries are bounded, and terminal
cancelled/invalidated runs require a successor rather than same-run resume. A
completed or cancelled run has an aggregate report, including pre-dispatch
closure or cancellation failures.

## Separate Gates

| Gate | Owner | Meaning |
|---|---|---|
| `coverage_gate` | protocol aggregator | Scope, rules, dimensions, relations, evidence, and staleness are adequate; deep coverage is capped when independent discovery is not closed. |
| `review_gate` | reviewer | Correctness findings permit or block progress. |
| `independent_review_gate` | review-verifier | Fresh independent discovery and required comparison differences are closed. |
| `style_gate` | reviewer | Required changed-line style evidence is closed. |
| `implementation_verification_gate` | verification workflow | Tests, builds, and source/runtime checks pass independently. |
| `overall_gate` | coordinator | Synthesis of all required decisions. |

Every `gate-result` emits all five evidence gates plus `overall_gate`. The
aggregator accepts each non-coverage gate only from its declared owner, with a
canonical owner receipt and the required evidence kind (`review-ledger`,
`discovery-barrier`, `style-ledger`, or `verification-report`), and never
invents correctness or implementation results. A coordinator source
inspection travels separately as non-gating
`coordinator_source_assessment`; it cannot populate `review_gate`.
`overall_gate` is fail-closed when any required gate is absent or `NOT_READY`.
