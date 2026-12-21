import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyProjectionTransaction,
  buildProjectionPlan,
  runHarnessProject
} from "../lib/project/projector.js";
import { compileProjectionOperations } from "../lib/project/operations.js";
import {
  normalizeProjectionState,
  serializeProjectionState
} from "../lib/project/projection-state.js";
import { loadManifest } from "../lib/manifest/validate.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function withBackupHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "harness-backup-home-"));
  const previous = process.env.HOME;
  process.env.HOME = home;
  try {
    return fn(home);
  } finally {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

function readOnlySnapshot(home) {
  const root = path.join(home, "backup", "agent-harness-core");
  const snapshots = fs.readdirSync(root).filter((entry) => entry.startsWith("snapshot-"));
  assert.equal(snapshots.length, 1, `expected one durable snapshot, found ${snapshots.length}`);
  const directory = path.join(root, snapshots[0]);
  return { directory, manifest: JSON.parse(fs.readFileSync(path.join(directory, "manifest.json"), "utf8")) };
}

function readAllSnapshots(home) {
  const root = path.join(home, "backup", "agent-harness-core");
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .filter((entry) => entry.startsWith("snapshot-"))
    .sort()
    .map((entry) => {
      const directory = path.join(root, entry);
      return { directory, manifest: JSON.parse(fs.readFileSync(path.join(directory, "manifest.json"), "utf8")) };
    });
}

function hashFile(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function hashDirectory(dirPath) {
  const hash = crypto.createHash("sha256");
  const files = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) files.push(full);
    }
  };
  walk(dirPath);
  files.sort();
  for (const file of files) {
    const rel = path.relative(dirPath, file).split(path.sep).join("/");
    hash.update(rel);
    hash.update("\0");
    hash.update(fs.readFileSync(file));
    hash.update("\0");
  }
  return hash.digest("hex");
}

export async function run(test) {
  await test("shared physical targets coalesce compatible consumers deterministically", () => {
    const bindings = [
      projectionBinding({ client: "antigravity" }),
      projectionBinding({ client: "codex" })
    ];
    const operations = compileProjectionOperations(bindings);
    assert.equal(operations.length, 1);
    assert.deepEqual(operations[0].consumers, [
      { asset_id: "shared-skill", kind: "skills", client: "antigravity", scope: "project" },
      { asset_id: "shared-skill", kind: "skills", client: "codex", scope: "project" }
    ]);
    assert.equal(operations.selectedTargets.has("/tmp/project/.agents/skills/shared-skill"), true);
  });

  await test("incompatible bindings at one physical target fail before materialization", () => {
    assert.throws(
      () => compileProjectionOperations([
        projectionBinding({ client: "codex", source: "/source/one" }),
        projectionBinding({ client: "antigravity", source: "/source/two" })
      ]),
      (error) => error.code === "projection-target-collision"
    );
  });

  await test("same target rejects different logical assets even when source is shared", () => {
    assert.throws(
      () => compileProjectionOperations([
        projectionBinding({ asset_id: "asset-one", source: "/source/shared" }),
        projectionBinding({ asset_id: "asset-two", client: "antigravity", source: "/source/shared" })
      ]),
      (error) => error.code === "projection-target-collision"
    );
  });

  await test("source-root migration accepts v1 and v2 state, verifies, and refreshes source ownership", () => {
    const sourceB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "entry", "ask-harness");
    for (const stateFormat of ["v1", "v2"]) {
      withTempTarget((target) => {
        const sourceRootA = fs.mkdtempSync(path.join(os.tmpdir(), "harness-source-root-"));
        try {
          const sourceA = path.join(sourceRootA, "ask-harness");
          fs.cpSync(sourceB, sourceA, { recursive: true });
          const initial = capture(() =>
            runHarnessProject([
              "--target", target,
              "--mode", "copy",
              "--conflict", "overwrite",
              "--clients", "codex",
              "--content", "skills",
              "--skills", "ask-harness",
              "--json"
            ])
          );
          assert.equal(initial.status, 0, initial.stdout + initial.stderr);

          const statePath = path.join(target, ".harness", "projection-state.json");
          const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
          const operation = state.operations.find((entry) => entry.target.endsWith("/.agents/skills/ask-harness"));
          assert(operation, "initial ask-harness operation missing");
          if (stateFormat === "v1") {
            fs.writeFileSync(statePath, `${JSON.stringify({
              package: state.package,
              version: state.package_version,
              records: [{
                package: state.package,
                version: state.package_version,
                asset_id: "ask-harness",
                content_kind: "skills",
                client: "codex",
                scope: "project",
                source: sourceA,
                target: operation.target,
                mode: "copy",
                source_hash: operation.sources[0].hash,
                target_hash: operation.desired_hash
              }]
            }, null, 2)}\n`, "utf8");
          } else {
            operation.sources[0].path = sourceA;
            fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
          }

          const verify = capture(() =>
            runHarnessProject([
              "--target", target,
              "--verify",
              "--mode", "copy",
              "--clients", "codex",
              "--content", "skills",
              "--skills", "ask-harness",
              "--json"
            ])
          );
          assert.equal(verify.status, 0, `${stateFormat}: ${verify.stdout}${verify.stderr}`);

          const apply = capture(() =>
            runHarnessProject([
              "--target", target,
              "--mode", "copy",
              "--conflict", "overwrite",
              "--clients", "antigravity",
              "--content", "skills",
              "--skills", "ask-harness",
              "--json"
            ])
          );
          assert.equal(apply.status, 0, `${stateFormat}: ${apply.stdout}${apply.stderr}`);
          const refreshed = JSON.parse(fs.readFileSync(statePath, "utf8"));
          const refreshedOperation = refreshed.operations.find((entry) => entry.target === operation.target);
          assert.equal(refreshedOperation.sources[0].path, sourceB);
          assert.deepEqual(refreshedOperation.consumers, [
            { asset_id: "ask-harness", kind: "skills", client: "antigravity", scope: "project" },
            { asset_id: "ask-harness", kind: "skills", client: "codex", scope: "project" }
          ]);
        } finally {
          fs.rmSync(sourceRootA, { recursive: true, force: true });
        }
      });
    }
  });

  await test("different prior asset at one target is a zero-write preflight failure", () => {
    withTempTarget((target) => {
      const initial = capture(() =>
        runHarnessProject([
          "--target", target,
          "--mode", "copy",
          "--conflict", "overwrite",
          "--clients", "codex",
          "--content", "skills",
          "--skills", "ask-harness",
          "--json"
        ])
      );
      assert.equal(initial.status, 0, initial.stdout + initial.stderr);
      const statePath = path.join(target, ".harness", "projection-state.json");
      const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
      const operation = state.operations.find((entry) => entry.target.endsWith("/.agents/skills/ask-harness"));
      assert(operation, "initial ask-harness operation missing");
      operation.consumers[0].asset_id = "clarify";
      fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
      const beforeState = fs.readFileSync(statePath, "utf8");
      const targetText = fs.readFileSync(path.join(operation.target, "SKILL.md"), "utf8");

      const result = capture(() =>
        runHarnessProject([
          "--target", target,
          "--mode", "copy",
          "--conflict", "overwrite",
          "--clients", "antigravity",
          "--content", "skills",
          "--skills", "ask-harness",
          "--json"
        ])
      );
      assert.equal(result.status, 1);
      assert.match(result.stdout, /projection-target-collision/);
      assert.equal(fs.readFileSync(statePath, "utf8"), beforeState);
      assert.equal(fs.readFileSync(path.join(operation.target, "SKILL.md"), "utf8"), targetText);
    });
  });

  await test("v1 projection records normalize to canonical timestamp-free v2 bytes", () => {
    const v1 = {
      records: [{
        package: "@catwithoutear/agent-harness-core",
        version: "1.0.0",
        asset_id: "shared-skill",
        content_kind: "skills",
        client: "codex",
        source: "/source/shared-skill",
        target: "/tmp/project/.agents/skills/shared-skill",
        mode: "copy",
        source_hash: "source-hash",
        target_hash: "target-hash",
        timestamp: "2099-01-01T00:00:00.000Z"
      }]
    };
    const normalized = normalizeProjectionState(v1);
    assert.equal(normalized.schema_version, 2);
    assert.equal(normalized.operations.length, 1);
    assert.deepEqual(normalized.operations[0].consumers, [
      { asset_id: "shared-skill", kind: "skills", client: "codex", scope: "project" }
    ]);
    const first = serializeProjectionState(normalized);
    const second = serializeProjectionState(normalizeProjectionState(JSON.parse(first)));
    assert.equal(first, second);
    assert.doesNotMatch(first, /timestamp/);
    assert.match(first, /"schema_version": 2/);
  });

  await test("Codex and Antigravity shared skill projection reports two logical consumers and one operation", () => {
    withTempTarget((target) => {
      const result = capture(() =>
        runHarnessProject([
          "--target", target,
          "--mode", "copy",
          "--conflict", "overwrite",
          "--clients", "codex,antigravity",
          "--content", "skills",
          "--skills", "ask-harness",
          "--json"
        ])
      );
      assert.equal(result.status, 0, result.stdout + result.stderr);
      const payload = JSON.parse(result.stdout);
      assert.equal(payload.summary.logical_total, 2);
      assert.equal(payload.summary.physical_total, 1);
      assert.equal(payload.records.length, 1);
      assert.deepEqual(
        payload.records[0].consumers.map((consumer) => consumer.client),
        ["antigravity", "codex"]
      );
      const state = JSON.parse(
        fs.readFileSync(path.join(target, ".harness", "projection-state.json"), "utf8")
      );
      assert.equal(state.schema_version, 2);
      assert.equal(state.operations.length, 1);
      assert.equal(state.operations[0].consumers.length, 2);
    });
  });

  await test("opposite selection orders converge and preserve unselected operations", () => {
    const project = (clients, target) => {
      const result = capture(() =>
        runHarnessProject([
          "--target", target,
          "--mode", "copy",
          "--conflict", "overwrite",
          "--clients", clients,
          "--content", "skills",
          "--skills", "ask-harness",
          "--json"
        ])
      );
      assert.equal(result.status, 0, result.stdout + result.stderr);
    };
    withTempTarget((codexThenAgy) => {
      withTempTarget((agyThenCodex) => {
        project("codex", codexThenAgy);
        project("antigravity", codexThenAgy);
        project("antigravity", agyThenCodex);
        project("codex", agyThenCodex);
        const left = JSON.parse(fs.readFileSync(
          path.join(codexThenAgy, ".harness", "projection-state.json"),
          "utf8"
        ));
        const right = JSON.parse(fs.readFileSync(
          path.join(agyThenCodex, ".harness", "projection-state.json"),
          "utf8"
        ));
        for (const state of [left, right]) {
          for (const operation of state.operations) {
            operation.id = "operation-id";
            operation.target = "<target>";
          }
        }
        assert.deepEqual(left, right);
      });
    });
  });

  await test("a later narrow selection retains prior unselected operations", () => {
    withTempTarget((target) => {
      const project = (clients, skills) => {
        const result = capture(() =>
          runHarnessProject([
            "--target", target,
            "--mode", "copy",
            "--conflict", "overwrite",
            "--clients", clients,
            "--content", "skills",
            "--skills", skills,
            "--json"
          ])
        );
        assert.equal(result.status, 0, result.stdout + result.stderr);
        return JSON.parse(result.stdout);
      };
      project("codex", "ask-harness,clarify");
      const narrow = project("antigravity", "ask-harness");
      assert.equal(narrow.summary.physical_total, 1);
      const state = JSON.parse(
        fs.readFileSync(path.join(target, ".harness", "projection-state.json"), "utf8")
      );
      assert.equal(state.operations.length, 2);
      assert.equal(
        state.operations.some((operation) =>
          operation.consumers.some((consumer) => consumer.asset_id === "clarify")
        ),
        true
      );
    });
  });

  await test("malformed v1 state is a zero-write preflight failure", () => {
    withTempTarget((target) => {
      const statePath = path.join(target, ".harness", "projection-state.json");
      fs.mkdirSync(path.dirname(statePath), { recursive: true });
      fs.writeFileSync(statePath, JSON.stringify({ records: [{ target: 42 }] }), "utf8");
      const before = fs.readFileSync(statePath, "utf8");
      const result = capture(() =>
        runHarnessProject([
          "--target", target,
          "--conflict", "overwrite",
          "--clients", "codex",
          "--content", "skills",
          "--skills", "ask-harness",
          "--json"
        ])
      );
      assert.equal(result.status, 1);
      assert.match(result.stdout, /projection-state-migration-invalid/);
      assert.equal(fs.readFileSync(statePath, "utf8"), before);
      assert.equal(fs.existsSync(path.join(target, ".agents")), false);
    });
  });

  await test("dry-run reports flat skill, client agent, and shared role targets", () => {
    withTempTarget((target) => {
      const result = capture(() =>
        runHarnessProject([
          "--target", target,
          "--dry-run",
          "--json",
          "--clients", "codex,antigravity",
          "--content", "skills,subagents"
        ])
      );
      assert.equal(result.status, 0, result.stderr);
      const payload = JSON.parse(result.stdout);
      const targets = payload.records.map((record) => record.target);
      assert(targets.some((entry) => entry.endsWith(".agents/skills/ask-harness")));
      assert(targets.some((entry) => entry.endsWith(".agents/skills/harness-review")));
      assert(targets.some((entry) => entry.endsWith(".codex/agents/reviewer.toml")));
      assert(targets.some((entry) => entry.endsWith(".agents/antigravity/agents/reviewer.md")));
      assert(targets.some((entry) => entry.endsWith(".agents/roles/reviewer.md")));
      assert(targets.some((entry) => entry.endsWith(".agents/roles/code-worker.md")));
      assert(!targets.some((entry) => entry.includes("skills/entry/")));
      assert(!targets.some((entry) => entry.includes("harness-orchestrator")));
    });
  });

  await test("copy projection writes state and verifies for codex and antigravity", () => {
    withTempTarget((target) => {
      const project = capture(() =>
        runHarnessProject([
          "--target", target,
          "--mode", "copy",
          "--conflict", "overwrite",
          "--clients", "codex,antigravity",
          "--content", "rules,skills,templates,subagents",
          "--json"
        ])
      );
      assert.equal(project.status, 0, project.stdout + project.stderr);
      assert.equal(fs.existsSync(path.join(target, ".rules", "loop-contract.md")), true);
      assert.equal(fs.existsSync(path.join(target, ".agents", "skills", "ask-harness", "SKILL.md")), true);
      assert.equal(fs.existsSync(path.join(target, ".agents", "skills", "harness-review", "SKILL.md")), true);
      assert.equal(fs.existsSync(path.join(target, ".agents", "skills", "grill-with-human", "SKILL.md")), true);
      assert.equal(fs.existsSync(path.join(target, ".agents", "skills", "grill-with-diff", "SKILL.md")), true);
      assert.equal(fs.existsSync(path.join(target, ".agents", "roles", "reviewer.md")), true);
      assert.equal(fs.existsSync(path.join(target, ".agents", "roles", "code-worker.md")), true);
      assert.equal(fs.existsSync(path.join(target, ".codex", "agents", "reviewer.toml")), true);
      assert.equal(fs.existsSync(path.join(target, ".agents", "antigravity", "agents", "reviewer.md")), true);

      const plannerSkill = fs.readFileSync(path.join(target, ".agents", "skills", "change-planner", "SKILL.md"), "utf8");
      const refinerSkill = fs.readFileSync(path.join(target, ".agents", "skills", "design-doc-refiner", "SKILL.md"), "utf8");
      const loopRule = fs.readFileSync(path.join(target, ".rules", "loop-contract.md"), "utf8");
      const designTemplate = fs.readFileSync(
        path.join(target, ".changes", "templates", "implementation-design", "README.md"),
        "utf8"
      );
      assert.match(plannerSkill, /Required Materials/);
      assert.match(plannerSkill, /Use `plan-only` for compact work/);
      assert.match(loopRule, /## Continuous Convergence/);
      assert.match(refinerSkill, /Stop at solution design, ambiguities, and validation intent/);
      assert.match(designTemplate, /Review the populated pack before deriving task slices/);
      assert.equal(fs.existsSync(path.join(target, ".harness", "projection-state.json")), true);

      const verify = capture(() =>
        runHarnessProject([
          "--target", target,
          "--verify",
          "--mode", "copy",
          "--clients", "codex,antigravity",
          "--content", "rules,skills,templates,subagents",
          "--json"
        ])
      );
      assert.equal(verify.status, 0, verify.stdout + verify.stderr);
      const payload = JSON.parse(verify.stdout);
      assert.equal(payload.action, "verify");
      assert.equal(payload.errors.length, 0);
    });
  });

  await test("copy projection verify fails when recorded source hash is stale", () => {
    withTempTarget((target) => {
      const project = capture(() =>
        runHarnessProject([
          "--target", target,
          "--mode", "copy",
          "--conflict", "overwrite",
          "--clients", "codex",
          "--content", "skills",
          "--skills", "handoff-checkpoint",
          "--json"
        ])
      );
      assert.equal(project.status, 0, project.stdout + project.stderr);

      const statePath = path.join(target, ".harness", "projection-state.json");
      const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
      const skillRecord = state.operations.find((operation) =>
        operation.consumers.some((consumer) => consumer.asset_id === "handoff-checkpoint")
      );
      assert(skillRecord, "handoff-checkpoint projection state missing");
      skillRecord.sources[0].hash = "stale-source-hash";
      fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");

      const verify = capture(() =>
        runHarnessProject([
          "--target", target,
          "--verify",
          "--mode", "copy",
          "--clients", "codex",
          "--content", "skills",
          "--skills", "handoff-checkpoint",
          "--json"
        ])
      );
      assert.equal(verify.status, 1, verify.stdout + verify.stderr);
      const payload = JSON.parse(verify.stdout);
      assert(payload.errors.some((error) => error.includes("source hash mismatch")));
    });
  });

  await test("verify restores the unmanaged existing-target warning for generic clients", () => {
    withTempTarget((target) => {
      const rulePath = path.join(target, ".rules", "loop-contract.md");
      fs.mkdirSync(path.dirname(rulePath), { recursive: true });
      fs.writeFileSync(rulePath, "user rule\n", "utf8");
      const verify = capture(() =>
        runHarnessProject([
          "--target", target,
          "--verify",
          "--mode", "copy",
          "--clients", "codex",
          "--content", "rules",
          "--json"
        ])
      );
      assert.equal(verify.status, 0, verify.stdout + verify.stderr);
      const payload = JSON.parse(verify.stdout);
      assert(payload.warnings.includes(`${rulePath}: exists but is not recorded in projection state`));
      const record = payload.records.find((entry) => entry.target === rulePath);
      assert(record, "unmanaged target record missing");
      assert.equal(record.status, "unmanaged");
    });
  });

  await test("selfOnly shared assets stay inside the package checkout", () => {
    const ruleIds = (target) => {
      const result = capture(() =>
        runHarnessProject([
          "--target", target,
          "--dry-run",
          "--clients", "codex",
          "--content", "rules",
          "--json"
        ])
      );
      assert.equal(result.status, 0, result.stdout + result.stderr);
      return JSON.parse(result.stdout).records
        .filter((record) => record.content_kind === "rules")
        .map((record) => record.asset_id);
    };

    withTempTarget((target) => {
      const external = ruleIds(target);
      assert(!external.includes("worktree-branch-policy"), "selfOnly asset leaked into another target");
      assert(external.includes("loop-contract"), "distributable rule must still project");
    });

    const own = ruleIds(packageRoot);
    assert(own.includes("worktree-branch-policy"), "selfOnly asset must project into the package checkout");
  });

  await test("render projection verify rejects output from an obsolete renderer", () => {
    withTempTarget((target) => {
      const project = capture(() =>
        runHarnessProject([
          "--target", target,
          "--mode", "copy",
          "--conflict", "overwrite",
          "--clients", "antigravity",
          "--content", "subagents",
          "--json"
        ])
      );
      assert.equal(project.status, 0, project.stdout + project.stderr);

      const agentPath = path.join(target, ".agents", "antigravity", "agents", "reviewer.md");
      const statePath = path.join(target, ".harness", "projection-state.json");
      const current = fs.readFileSync(agentPath, "utf8");
      const stale = current.replace("commandExecutionPolicy: sandbox\n", "commandExecutionPolicy: off\n");
      assert.notEqual(stale, current, "fixture must mutate rendered Antigravity metadata");
      fs.writeFileSync(agentPath, stale, "utf8");

      const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
      const agentRecord = state.operations.find(
        (operation) => operation.consumers.some(
          (consumer) => consumer.client === "antigravity" && consumer.asset_id === "reviewer"
        )
      );
      assert(agentRecord, "reviewer projection state missing");
      const originalSourceHash = agentRecord.sources[0].hash;
      const staleTargetHash = hashFile(agentPath);
      agentRecord.desired_hash = staleTargetHash;
      fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");

      const recorded = JSON.parse(fs.readFileSync(statePath, "utf8")).operations.find(
        (operation) => operation.consumers.some(
          (consumer) => consumer.client === "antigravity" && consumer.asset_id === "reviewer"
        )
      );
      assert.equal(recorded.sources[0].hash, originalSourceHash);
      assert.equal(recorded.desired_hash, staleTargetHash);

      const verify = capture(() =>
        runHarnessProject([
          "--target", target,
          "--verify",
          "--mode", "copy",
          "--clients", "antigravity",
          "--content", "subagents",
          "--json"
        ])
      );
      assert.equal(verify.status, 1, verify.stdout + verify.stderr);
      const payload = JSON.parse(verify.stdout);
      const reviewer = payload.records.find(
        (record) => record.client === "antigravity" && record.asset_id === "reviewer"
      );
      assert.equal(reviewer?.status, "mismatch");
      assert(
        payload.errors.some((error) => error.includes("does not match current renderer")),
        payload.errors.join("\n")
      );
    });
  });

  await test("third-party and meta skills are opt-in and default core skills count is 20", () => {
    withTempTarget((target) => {
      const defaultRun = capture(() =>
        runHarnessProject([
          "--target", target,
          "--dry-run",
          "--json",
          "--clients", "codex",
          "--content", "skills"
        ])
      );
      assert.equal(defaultRun.status, 0, defaultRun.stderr);
      const defaultPayload = JSON.parse(defaultRun.stdout);
      assert.equal(defaultPayload.summary.skills, 20);
      assert(defaultPayload.records.some((record) => record.asset_id === "harness-review"));
      assert(defaultPayload.records.some((record) => record.asset_id === "grill-with-human"));
      assert(defaultPayload.records.some((record) => record.asset_id === "grill-with-diff"));
      assert(defaultPayload.records.some((record) => record.asset_id === "harness-deploy"));
      assert(defaultPayload.records.some((record) => record.asset_id === "show-me"));
      assert(!defaultPayload.records.some((record) => record.asset_id === "archify"));
      assert(!defaultPayload.records.some((record) => record.asset_id === "glab"));
      assert(!defaultPayload.records.some((record) => record.asset_id === "skill-judge"));
      assert(!defaultPayload.records.some((record) => record.source.includes("skills/third-party")));

      const categoryRun = capture(() =>
        runHarnessProject([
          "--target", target,
          "--dry-run",
          "--json",
          "--clients", "codex",
          "--content", "skills",
          "--skill-categories", "third-party"
        ])
      );
      assert.equal(categoryRun.status, 0, categoryRun.stderr);
      const categoryPayload = JSON.parse(categoryRun.stdout);
      assert.equal(categoryPayload.summary.skills, 26);
      assert(categoryPayload.records.every((record) => record.source.includes("skills/third-party")));

      const metaRun = capture(() =>
        runHarnessProject([
          "--target", target,
          "--dry-run",
          "--json",
          "--clients", "codex",
          "--content", "skills",
          "--skill-categories", "meta"
        ])
      );
      assert.equal(metaRun.status, 0, metaRun.stderr);
      const metaPayload = JSON.parse(metaRun.stdout);
      assert.equal(metaPayload.summary.skills, 7);
      assert(metaPayload.records.some((record) => record.asset_id === "skill-judge"));
      assert(metaPayload.records.some((record) => record.asset_id === "skill-cleaner"));

      const project = capture(() =>
        runHarnessProject([
          "--target", target,
          "--mode", "copy",
          "--conflict", "overwrite",
          "--clients", "codex,antigravity",
          "--content", "skills",
          "--skills", "environment-profile-vault,pve-vm-operations",
          "--json"
        ])
      );
      assert.equal(project.status, 0, project.stdout + project.stderr);
      const pveDir = path.join(target, ".agents", "skills", "pve-vm-operations");
      assert.equal(fs.existsSync(path.join(pveDir, "SKILL.md")), true);
      assert.equal(fs.existsSync(path.join(pveDir, "scripts", "pve_vm.py")), true);
      assert.equal(fs.existsSync(path.join(pveDir, "scripts", "__pycache__")), false);
    });
  });

  await test("projection includes change workspace templates", () => {
    withTempTarget((target) => {
      const dryRun = capture(() =>
        runHarnessProject(["--target", target, "--dry-run", "--json", "--clients", "codex", "--content", "templates"])
      );
      assert.equal(dryRun.status, 0, dryRun.stderr);
      const dryRunPayload = JSON.parse(dryRun.stdout);
      const targets = dryRunPayload.records.map((record) => record.target);
      assert.equal(dryRunPayload.summary.templates, 12);
      assert(targets.some((entry) => entry.endsWith(".changes/templates/README.md")));
      assert(targets.some((entry) => entry.endsWith(".changes/templates/specs/capability-template.md")));
      assert(targets.some((entry) => entry.endsWith(".changes/templates/decisions/decision-record.md")));
      assert(targets.some((entry) => entry.endsWith(".changes/templates/implementation-design/README.md")));
      assert(targets.some((entry) => entry.endsWith(".changes/templates/implementation-design/07-constraints.md")));
      assert(!targets.some((entry) => entry.endsWith(".memory/INDEX.md")));

      const project = capture(() =>
        runHarnessProject([
          "--target", target,
          "--mode", "copy",
          "--conflict", "overwrite",
          "--clients", "codex",
          "--content", "templates",
          "--json"
        ])
      );
      assert.equal(project.status, 0, project.stdout + project.stderr);
      assert.equal(fs.existsSync(path.join(target, ".changes", "templates", "README.md")), true);

      const verify = capture(() =>
        runHarnessProject([
          "--target", target,
          "--verify",
          "--mode", "copy",
          "--clients", "codex",
          "--content", "templates",
          "--json"
        ])
      );
      assert.equal(verify.status, 0, verify.stdout + verify.stderr);
      assert.equal(JSON.parse(verify.stdout).errors.length, 0);
    });
  });

  await test("default projection materializes files instead of symlinking and --mode symlink works when requested", () => {
    withTempTarget((target) => {
      const project = capture(() =>
        runHarnessProject([
          "--target", target,
          "--conflict", "overwrite",
          "--clients", "codex",
          "--content", "rules,skills",
          "--json"
        ])
      );
      assert.equal(project.status, 0, project.stdout + project.stderr);
      const rulePath = path.join(target, ".rules", "loop-contract.md");
      const skillPath = path.join(target, ".agents", "skills", "ask-harness");
      assert.equal(fs.lstatSync(rulePath).isSymbolicLink(), false);
      assert.equal(fs.lstatSync(skillPath).isSymbolicLink(), false);
    });

    withTempTarget((target) => {
      const project = capture(() =>
        runHarnessProject([
          "--target", target,
          "--mode", "symlink",
          "--conflict", "overwrite",
          "--clients", "codex",
          "--content", "rules,skills",
          "--skills", "ask-harness",
          "--json"
        ])
      );
      assert.equal(project.status, 0, project.stdout + project.stderr);
      assert.equal(fs.lstatSync(path.join(target, ".rules", "loop-contract.md")).isSymbolicLink(), true);
      assert.equal(fs.lstatSync(path.join(target, ".agents", "skills", "ask-harness")).isSymbolicLink(), true);
      const verify = capture(() =>
        runHarnessProject([
          "--target", target,
          "--mode", "symlink",
          "--verify",
          "--clients", "codex",
          "--content", "rules,skills",
          "--skills", "ask-harness",
          "--json"
        ])
      );
      assert.equal(verify.status, 0, verify.stdout + verify.stderr);
    });
  });

  // --- Generic transaction, rollback, backup, confinement, foreign-state tests (migrated to codex/antigravity) ---

  await test("state commit failure rolls back all targets and cleans transaction paths", () => {
    withTempTarget((target) => {
      const { manifest } = loadManifest(packageRoot);
      const options = coreProjectionOptions(target);
      const plan = buildProjectionPlan(manifest, options);
      const originalRename = fs.renameSync.bind(fs);
      const failingFs = {
        renameSync(source, destination, ...rest) {
          if (destination.endsWith(path.join(".harness", "projection-state.json")) && source.includes(".harness-tmp-")) {
            const error = new Error("injected state commit failure");
            error.code = "EIO";
            throw error;
          }
          return originalRename(source, destination, ...rest);
        }
      };
      const result = applyProjectionTransaction(plan, options, manifest, failingFs);
      assert.equal(result.ok, false);
      assert.match(result.errors.join("\n"), /projection-commit-failed/);
      assert.equal(result.records.some((record) => record.status === "projected"), false);
      assert(result.records.some((record) => ["not-applied", "rolled-back"].includes(record.status)));
      assert.equal(fs.existsSync(path.join(target, ".rules", "loop-contract.md")), false);
      assert.equal(fs.existsSync(path.join(target, ".codex", "agents", "reviewer.toml")), false);
      assert.equal(fs.existsSync(path.join(target, ".harness", "projection-state.json")), false);
      assert.equal(transactionArtifacts(target).length, 0);
    });
  });

  await test("state-committed cleanup failure preserves new targets and reports residue", () => {
    withTempTarget((target) => {
      const initial = capture(() =>
        runHarnessProject([
          "--target", target, "--conflict", "overwrite", "--clients", "codex", "--content", "rules,subagents", "--json"
        ])
      );
      assert.equal(initial.status, 0, initial.stdout + initial.stderr);
      const rulePath = path.join(target, ".rules", "loop-contract.md");
      const rolePath = path.join(target, ".codex", "agents", "reviewer.toml");
      const statePath = path.join(target, ".harness", "projection-state.json");
      const expectedRule = fs.readFileSync(rulePath, "utf8");
      const expectedRole = fs.readFileSync(rolePath, "utf8");
      fs.writeFileSync(rulePath, "old rule\n", "utf8");

      const { manifest } = loadManifest(packageRoot);
      const options = { ...coreProjectionOptions(target), version: "3.0.1" };
      const plan = buildProjectionPlan(manifest, options);
      const originalRmSync = fs.rmSync.bind(fs);
      let backupRemovals = 0;
      const failingFs = {
        rmSync(targetPath, ...rest) {
          if (targetPath.includes(".harness-backup-")) {
            backupRemovals += 1;
            if (backupRemovals === 2) {
              const error = new Error("injected backup cleanup failure");
              error.code = "EIO";
              throw error;
            }
          }
          return originalRmSync(targetPath, ...rest);
        }
      };
      const result = applyProjectionTransaction(plan, options, manifest, failingFs);
      assert.equal(result.ok, false);
      assert.match(result.errors.join("\n"), /projection-cleanup-failed/);
      assert.equal(fs.readFileSync(rulePath, "utf8"), expectedRule);
      assert.equal(fs.readFileSync(rolePath, "utf8"), expectedRole);
      assert.equal(JSON.parse(fs.readFileSync(statePath, "utf8")).package_version, "3.0.1");
      const residue = transactionArtifacts(target);
      assert(residue.some((entry) => entry.includes(".harness-backup-")), "failed cleanup residue should be visible");
    });
  });

  await test("staging write and cleanup failures report temp residue without mutating targets", () => {
    withTempTarget((target) => {
      const initial = capture(() =>
        runHarnessProject([
          "--target", target, "--conflict", "overwrite", "--clients", "codex", "--content", "rules,subagents", "--json"
        ])
      );
      assert.equal(initial.status, 0, initial.stdout + initial.stderr);
      const rolePath = path.join(target, ".codex", "agents", "reviewer.toml");
      fs.chmodSync(rolePath, 0o640);
      const priorMode = fs.statSync(rolePath).mode & 0o7777;
      const beforeRole = fs.readFileSync(rolePath, "utf8");
      const statePath = path.join(target, ".harness", "projection-state.json");
      const beforeState = fs.readFileSync(statePath, "utf8");

      const originalWriteFileSync = fs.writeFileSync.bind(fs);
      const originalRmSync = fs.rmSync.bind(fs);
      let writeFailureInjected = false;
      let cleanupFailureInjected = false;
      const failingFs = {
        writeFileSync(tempPath, data, ...rest) {
          if (!writeFailureInjected && tempPath.includes(".reviewer.toml.harness-tmp-")) {
            writeFailureInjected = true;
            originalWriteFileSync(tempPath, data, ...rest);
            const error = new Error("injected staging write failure");
            error.code = "EIO";
            throw error;
          }
          return originalWriteFileSync(tempPath, data, ...rest);
        },
        rmSync(tempPath, ...rest) {
          if (!cleanupFailureInjected && tempPath.includes(".reviewer.toml.harness-tmp-")) {
            cleanupFailureInjected = true;
            const error = new Error("EACCES: injected staging cleanup failure");
            error.code = "EACCES";
            throw error;
          }
          return originalRmSync(tempPath, ...rest);
        }
      };
      const { manifest } = loadManifest(packageRoot);
      const options = coreProjectionOptions(target);
      const plan = buildProjectionPlan(manifest, options);
      const result = applyProjectionTransaction(plan, options, manifest, failingFs);
      assert.equal(result.ok, false);
      const diagnostics = result.errors.join("\n");
      assert.match(diagnostics, /projection-commit-failed/);
      assert.match(diagnostics, /residue=.*\.harness-tmp-/);
      assert.match(diagnostics, /action=cleanup-temp/);
      assert.match(diagnostics, /EACCES/);
      assert.equal(result.records.some((record) => record.status === "projected"), false);
      assert.equal(fs.readFileSync(rolePath, "utf8"), beforeRole);
      assert.equal(fs.readFileSync(statePath, "utf8"), beforeState);
      const residues = transactionArtifacts(target).filter((entry) => entry.includes(".reviewer.toml.harness-tmp-"));
      assert.equal(residues.length, 1);
      assert.equal(fs.statSync(residues[0]).mode & 0o7777, priorMode);
    });
  });

  await test("staging failure removes transaction-created empty directories", () => {
    withTempTarget((target) => {
      const { manifest } = loadManifest(packageRoot);
      const options = coreProjectionOptions(target);
      const plan = buildProjectionPlan(manifest, options);
      const originalWriteFileSync = fs.writeFileSync.bind(fs);
      const failingFs = {
        writeFileSync(tempPath, data, ...rest) {
          if (tempPath.includes(".reviewer.toml.harness-tmp-")) {
            const error = new Error("injected staging failure");
            error.code = "EIO";
            throw error;
          }
          return originalWriteFileSync(tempPath, data, ...rest);
        }
      };
      const result = applyProjectionTransaction(plan, options, manifest, failingFs);
      assert.equal(result.ok, false);
      assert.match(result.errors.join("\n"), /projection-commit-failed/);
      assert.equal(result.records.some((record) => record.status === "projected"), false);
      assert.equal(fs.existsSync(path.join(target, ".codex")), false);
      assert.equal(fs.existsSync(path.join(target, ".harness")), false);
    });
  });

  await test("generic conflict backup retains a durable user backup", () => {
    withTempTarget((target) => {
      withBackupHome((backupHome) => {
        const rulePath = path.join(target, ".rules", "loop-contract.md");
        fs.mkdirSync(path.dirname(rulePath), { recursive: true });
        fs.writeFileSync(rulePath, "user rule\n", "utf8");
        const result = capture(() =>
          runHarnessProject([
            "--target", target, "--mode", "copy", "--conflict", "backup", "--clients", "codex", "--content", "rules", "--json"
          ])
        );
        assert.equal(result.status, 0, result.stdout + result.stderr);
        const source = fs.readFileSync(path.join(packageRoot, "rules", "loop-contract.md"), "utf8");
        assert.equal(fs.readFileSync(rulePath, "utf8"), source);
        const saved = readOnlySnapshot(backupHome);
        assert.equal(saved.manifest.original, rulePath);
        assert.equal(fs.readFileSync(saved.manifest.saved, "utf8"), "user rule\n");
        assert.equal(fs.readdirSync(path.dirname(rulePath)).filter((entry) => entry.includes(".bak.")).length, 0);
        assert.equal(transactionArtifacts(target).length, 0);
      });
    });
  });

  await test("rollback failure returns typed redacted diagnostics and retains old state", () => {
    withTempTarget((target) => {
      const initial = capture(() =>
        runHarnessProject([
          "--target", target, "--conflict", "overwrite", "--clients", "codex", "--content", "rules,subagents", "--json"
        ])
      );
      assert.equal(initial.status, 0, initial.stdout + initial.stderr);
      const statePath = path.join(target, ".harness", "projection-state.json");
      const beforeState = fs.readFileSync(statePath, "utf8");
      const { manifest } = loadManifest(packageRoot);
      const options = coreProjectionOptions(target);
      const plan = buildProjectionPlan(manifest, options);
      const originalRename = fs.renameSync.bind(fs);
      let stateCommitFailure = true;
      let restoreFailure = true;
      const failingFs = {
        renameSync(source, destination, ...rest) {
          if (stateCommitFailure && destination.endsWith(path.join(".harness", "projection-state.json")) && source.includes(".harness-tmp-")) {
            stateCommitFailure = false;
            const error = new Error("injected state commit failure");
            error.code = "EIO";
            throw error;
          }
          if (restoreFailure && source.includes(".harness-backup-") && !destination.endsWith(path.join(".harness", "projection-state.json"))) {
            restoreFailure = false;
            const error = new Error("injected rollback failure");
            error.code = "EACCES";
            throw error;
          }
          return originalRename(source, destination, ...rest);
        }
      };
      const result = applyProjectionTransaction(plan, options, manifest, failingFs);
      assert.equal(result.ok, false);
      assert.match(result.errors.join("\n"), /projection-transaction-rollback-failed/);
      assert.equal(fs.readFileSync(statePath, "utf8"), beforeState);
      assert.equal(transactionArtifacts(target).filter((entry) => entry.includes(".harness-tmp-")).length, 0);
    });
  });

  await test("missing required rollback backup fails closed and retains the new affected target", () => {
    withTempTarget((target) => {
      const initial = capture(() =>
        runHarnessProject([
          "--target", target, "--conflict", "overwrite", "--clients", "codex", "--content", "rules,subagents", "--json"
        ])
      );
      assert.equal(initial.status, 0, initial.stdout + initial.stderr);
      const affectedTarget = path.join(target, ".rules", "loop-contract.md");
      const expectedNewTarget = fs.readFileSync(affectedTarget, "utf8");
      fs.writeFileSync(affectedTarget, "old rule\n", "utf8");
      const statePath = path.join(target, ".harness", "projection-state.json");
      const beforeState = fs.readFileSync(statePath, "utf8");
      const { manifest } = loadManifest(packageRoot);
      const options = coreProjectionOptions(target);
      const plan = buildProjectionPlan(manifest, options);
      const originalRename = fs.renameSync.bind(fs);
      const originalRmSync = fs.rmSync.bind(fs);
      let stateCommitFailure = true;
      const failingFs = {
        renameSync(source, destination, ...rest) {
          if (
            stateCommitFailure &&
            destination.endsWith(path.join(".harness", "projection-state.json")) &&
            source.includes(".harness-tmp-")
          ) {
            stateCommitFailure = false;
            const backup = fs.readdirSync(path.dirname(affectedTarget))
              .find((entry) => entry.startsWith(".loop-contract.md.harness-backup-"));
            assert(backup, "affected target rollback backup was not staged");
            originalRmSync(path.join(path.dirname(affectedTarget), backup), { recursive: true, force: true });
            const error = new Error("injected state commit failure");
            error.code = "EIO";
            throw error;
          }
          return originalRename(source, destination, ...rest);
        }
      };
      const result = applyProjectionTransaction(plan, options, manifest, failingFs);
      assert.equal(result.ok, false);
      const diagnostics = result.errors.join("\n");
      assert.match(diagnostics, /projection-transaction-rollback-failed/);
      assert.match(diagnostics, /required rollback backup is missing/);
      assert.equal(fs.readFileSync(affectedTarget, "utf8"), expectedNewTarget);
      assert.equal(fs.readFileSync(statePath, "utf8"), beforeState);
      const affectedRecord = result.records.find((record) => record.target === affectedTarget);
      assert(affectedRecord, "affected target record missing");
      assert.equal(affectedRecord.status, "rollback-failed");
      assert.equal(result.records.some((record) => record.status === "projected"), false);
    });
  });

  await test("project rejects symlinked parent, direct symlink target, and symlinked state paths", () => {
    // 1. Symlinked parent
    withTempTarget((target) => {
      const external = fs.mkdtempSync(path.join(os.tmpdir(), "harness-parent-ext-"));
      try {
        const externalRule = path.join(external, "loop-contract.md");
        fs.writeFileSync(externalRule, "external rule\n", "utf8");
        fs.symlinkSync(external, path.join(target, ".rules"), "dir");
        const result = capture(() =>
          runHarnessProject([
            "--target", target, "--conflict", "overwrite", "--clients", "codex", "--content", "rules", "--json"
          ])
        );
        assert.equal(result.status, 1);
        assert.match(JSON.parse(result.stdout).errors.join("\n"), /projection-target-confinement/);
        assert.equal(fs.readFileSync(externalRule, "utf8"), "external rule\n");
        assert.equal(fs.existsSync(path.join(target, ".harness", "projection-state.json")), false);
      } finally {
        fs.rmSync(external, { recursive: true, force: true });
      }
    });

    // 2. Direct symlink leaf in copy mode
    withTempTarget((target) => {
      const external = fs.mkdtempSync(path.join(os.tmpdir(), "harness-leaf-ext-"));
      try {
        const externalRule = path.join(external, "loop-contract.md");
        fs.writeFileSync(externalRule, "external leaf\n", "utf8");
        fs.mkdirSync(path.join(target, ".rules"), { recursive: true });
        const ruleLink = path.join(target, ".rules", "loop-contract.md");
        fs.symlinkSync(externalRule, ruleLink, "file");
        const result = capture(() =>
          runHarnessProject([
            "--target", target, "--mode", "copy", "--conflict", "overwrite", "--clients", "codex", "--content", "rules", "--json"
          ])
        );
        assert.equal(result.status, 1);
        assert.match(JSON.parse(result.stdout).errors.join("\n"), /projection-target-confinement/);
        assert.equal(fs.readFileSync(externalRule, "utf8"), "external leaf\n");
        assert.equal(fs.lstatSync(ruleLink).isSymbolicLink(), true);
      } finally {
        fs.rmSync(external, { recursive: true, force: true });
      }
    });

    // 3. Symlinked state parent and state file
    for (const kind of ["state-parent", "state-file"]) {
      withTempTarget((target) => {
        const external = fs.mkdtempSync(path.join(os.tmpdir(), "harness-state-ext-"));
        try {
          const stateRoot = path.join(target, ".harness");
          const statePath = path.join(stateRoot, "projection-state.json");
          const externalStateRoot = path.join(external, "state");
          const externalState = path.join(externalStateRoot, "projection-state.json");
          fs.mkdirSync(externalStateRoot, { recursive: true });
          fs.writeFileSync(externalState, `${JSON.stringify({
            schema_version: 2,
            package: "@catwithoutear/agent-harness-core",
            package_version: "3.0.0",
            operations: []
          }, null, 2)}\n`, "utf8");
          if (kind === "state-parent") {
            fs.symlinkSync(externalStateRoot, stateRoot, "dir");
          } else {
            fs.mkdirSync(stateRoot, { recursive: true });
            fs.symlinkSync(externalState, statePath, "file");
          }
          const beforeState = fs.readFileSync(externalState, "utf8");
          const result = capture(() =>
            runHarnessProject([
              "--target", target, "--conflict", "overwrite", "--clients", "codex", "--content", "rules", "--json"
            ])
          );
          assert.equal(result.status, 1, `${kind}: ${result.stdout}${result.stderr}`);
          assert.match(JSON.parse(result.stdout).errors.join("\n"), /projection-target-confinement/);
          assert.equal(fs.readFileSync(externalState, "utf8"), beforeState);
          assert.equal(fs.existsSync(path.join(target, ".rules")), false);
        } finally {
          fs.rmSync(external, { recursive: true, force: true });
        }
      });
    }
  });

  await test("schema-valid foreign operation at same target rejects before writes", () => {
    withTempTarget((target) => {
      const rulePath = path.join(target, ".rules", "loop-contract.md");
      const statePath = path.join(target, ".harness", "projection-state.json");
      fs.mkdirSync(path.dirname(rulePath), { recursive: true });
      fs.mkdirSync(path.dirname(statePath), { recursive: true });
      fs.writeFileSync(rulePath, "foreign rule\n", "utf8");
      const foreignState = {
        schema_version: 2,
        package: "@catwithoutear/agent-harness-core",
        package_version: "3.0.0",
        operations: [{
          id: crypto.createHash("sha256").update(`projection-operation\0materialize-copy\0${rulePath}`).digest("hex"),
          target: rulePath,
          strategy: "materialize-copy",
          mode: "copy",
          sources: [{ path: path.join(packageRoot, "rules", "loop-contract.md"), hash: crypto.createHash("sha256").update("foreign-source").digest("hex") }],
          desired_hash: crypto.createHash("sha256").update("foreign-desired").digest("hex"),
          renderer: null,
          consumers: [{ asset_id: "loop-contract", kind: "rules", client: "codex", scope: "project" }]
        }]
      };
      // Mutate strategy/renderer so samePriorMaterial fails while consumer stays active
      foreignState.operations[0].renderer = "foreign-renderer@9";
      fs.writeFileSync(statePath, serializeProjectionState(foreignState), "utf8");
      const beforeRule = fs.readFileSync(rulePath, "utf8");
      const beforeState = fs.readFileSync(statePath, "utf8");

      const result = capture(() =>
        runHarnessProject([
          "--target", target, "--conflict", "overwrite", "--clients", "codex", "--content", "rules", "--json"
        ])
      );
      assert.equal(result.status, 1, result.stdout + result.stderr);
      const payload = JSON.parse(result.stdout);
      assert.match(payload.errors.join("\n"), /projection-target-collision/);
      assert.equal(fs.readFileSync(rulePath, "utf8"), beforeRule);
      assert.equal(fs.readFileSync(statePath, "utf8"), beforeState);
    });
  });

  // --- New Core 3.0.0 test groups (1-7) ---

  await test("v3-1: invalid or empty --clients and --content fail closed with exit 2 (CLI and --config)", () => {
    withTempTarget((target) => {
      for (const badArgs of [
        ["--clients", "zcode"],
        ["--clients", "claude"],
        ["--clients", "opencode"],
        ["--clients", "omp"],
        ["--clients", ""],
        ["--clients", " , "],
        ["--content", "hooks"],
        ["--content", "commands"],
        ["--content", ""],
        ["--content", " , "]
      ]) {
        const result = capture(() =>
          runHarnessProject(["--target", target, "--dry-run", "--json", ...badArgs])
        );
        assert.equal(result.status, 2, `expected exit 2 for ${badArgs.join(" ")}, got ${result.status}`);
        assert.match(result.stdout + result.stderr, /unsupported|at least one supported|must not be empty|invalid/i);
      }

      // Config file validation must also fail closed with exit 2.
      const badClientCfg = path.join(target, "bad-client.json");
      fs.writeFileSync(badClientCfg, JSON.stringify({ clients: ["zcode"], content: ["rules"] }), "utf8");
      assert.equal(
        capture(() => runHarnessProject(["--target", target, "--dry-run", "--config", badClientCfg, "--json"])).status,
        2
      );

      const badContentCfg = path.join(target, "bad-content.json");
      fs.writeFileSync(badContentCfg, JSON.stringify({ clients: ["codex"], content: ["hooks"] }), "utf8");
      assert.equal(
        capture(() => runHarnessProject(["--target", target, "--dry-run", "--config", badContentCfg, "--json"])).status,
        2
      );

      // Compatibility alias: --content agents still maps to subagents cleanly.
      const aliasResult = capture(() =>
        runHarnessProject(["--target", target, "--dry-run", "--clients", "codex", "--content", "agents", "--json"])
      );
      assert.equal(aliasResult.status, 0, aliasResult.stderr);
      assert(JSON.parse(aliasResult.stdout).summary.agents > 0);
    });
  });

  await test("v3-2: partial --content skills preserves shared roles, optional skills, and cross-scope retired entries", () => {
    withTempTarget((target) => {
      const full = capture(() =>
        runHarnessProject([
          "--target", target,
          "--conflict", "overwrite",
          "--clients", "codex,antigravity",
          "--content", "rules,templates,skills,subagents",
          "--skills", "ask-harness,glab",
          "--json"
        ])
      );
      assert.equal(full.status, 0, full.stdout + full.stderr);

      // Inject a global-scope retired entry into projection-state.json.
      const statePath = path.join(target, ".harness", "projection-state.json");
      const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
      const globalRetiredTarget = path.join(os.homedir(), ".codex", "agents", "planning-reviewer.toml");
      state.operations.push({
        id: crypto.createHash("sha256").update(`projection-operation\0materialize-render\0${globalRetiredTarget}`).digest("hex"),
        target: globalRetiredTarget,
        strategy: "materialize-render",
        mode: "render",
        sources: [{ path: "/legacy/planning-reviewer.md", hash: "deadbeef" }],
        desired_hash: "cafebabe",
        renderer: "codex-agent@1",
        consumers: [{ asset_id: "planning-reviewer", kind: "agents", client: "codex", scope: "global" }]
      });
      fs.writeFileSync(statePath, serializeProjectionState(state), "utf8");

      // Partial project-scope skills update must NOT drop shared roles, optional glab, rules, or global retired entry.
      const partial = capture(() =>
        runHarnessProject([
          "--target", target,
          "--scope", "project",
          "--conflict", "overwrite",
          "--clients", "codex",
          "--content", "skills",
          "--skills", "ask-harness",
          "--json"
        ])
      );
      assert.equal(partial.status, 0, partial.stdout + partial.stderr);
      const after = JSON.parse(fs.readFileSync(statePath, "utf8"));
      const targets = new Set(after.operations.map((op) => op.target));
      assert.equal(targets.has(path.join(target, ".agents", "roles", "reviewer.md")), true);
      assert.equal(targets.has(path.join(target, ".agents", "roles", "code-worker.md")), true);
      assert.equal(targets.has(path.join(target, ".agents", "skills", "glab")), true);
      assert.equal(targets.has(path.join(target, ".rules", "loop-contract.md")), true);
      assert.equal(targets.has(globalRetiredTarget), true, "project scope must not prune global retired entry");
      assert.equal(fs.existsSync(path.join(target, ".agents", "roles", "reviewer.md")), true);
      assert.equal(fs.existsSync(path.join(target, ".agents", "skills", "glab", "SKILL.md")), true);
    });
  });

  await test("v3-3: --scope global --content rules,skills,subagents succeeds with targetRoot external to HOME", () => {
    withTempTarget((root) => {
      const globalHome = path.join(root, "home");
      const externalTarget = path.join(root, "repo-state");
      fs.mkdirSync(globalHome, { recursive: true });
      fs.mkdirSync(externalTarget, { recursive: true });
      const previousHome = process.env.HOME;
      process.env.HOME = globalHome;
      try {
        const apply = capture(() =>
          runHarnessProject([
            "--target", externalTarget,
            "--scope", "global",
            "--conflict", "overwrite",
            "--clients", "codex,antigravity",
            "--content", "rules,skills,subagents",
            "--json"
          ])
        );
        assert.equal(apply.status, 0, apply.stdout + apply.stderr);
        assert.equal(fs.existsSync(path.join(externalTarget, ".rules", "loop-contract.md")), true);
        assert.equal(fs.existsSync(path.join(globalHome, ".agents", "skills", "harness-review", "SKILL.md")), true);
        assert.equal(fs.existsSync(path.join(globalHome, ".agents", "roles", "reviewer.md")), true);
        assert.equal(fs.existsSync(path.join(globalHome, ".codex", "agents", "reviewer.toml")), true);
        assert.equal(fs.existsSync(path.join(globalHome, ".agents", "antigravity", "agents", "reviewer.md")), true);

        const verify = capture(() =>
          runHarnessProject([
            "--target", externalTarget,
            "--scope", "global",
            "--clients", "codex,antigravity",
            "--content", "rules,skills,subagents",
            "--verify",
            "--json"
          ])
        );
        assert.equal(verify.status, 0, verify.stdout + verify.stderr);
        assert.deepEqual(JSON.parse(verify.stdout).errors, []);
      } finally {
        if (previousHome === undefined) delete process.env.HOME;
        else process.env.HOME = previousHome;
      }
    });
  });

  await test("v3-4: 2.0.0 -> 3.0.0 post-commit prunes unmodified retired files/dirs with backup and strips dead consumers", () => {
    withTempTarget((target) => {
      withBackupHome((backupHome) => {
        // Seed a realistic 2.0.0 layout + projection state.
        const retiredAgent = path.join(target, ".codex", "agents", "planning-reviewer.toml");
        const retiredHook = path.join(target, ".codex", "hooks", "session-bootstrap.json");
        const retiredClaudeAgent = path.join(target, ".claude", "agents", "reviewer.md");
        const retiredSkillDir = path.join(target, ".agents", "skills", "workflow-control");
        const retainedSkillDir = path.join(target, ".agents", "skills", "ask-harness");

        fs.mkdirSync(path.dirname(retiredAgent), { recursive: true });
        fs.mkdirSync(path.dirname(retiredHook), { recursive: true });
        fs.mkdirSync(path.dirname(retiredClaudeAgent), { recursive: true });
        fs.mkdirSync(path.join(retiredSkillDir, "references"), { recursive: true });
        fs.cpSync(path.join(packageRoot, "skills", "entry", "ask-harness"), retainedSkillDir, { recursive: true });

        fs.writeFileSync(retiredAgent, 'name = "planning-reviewer"\n', "utf8");
        fs.writeFileSync(retiredHook, '{"intent":"session-bootstrap"}\n', "utf8");
        fs.writeFileSync(retiredClaudeAgent, "# Legacy Claude Reviewer\n", "utf8");
        fs.writeFileSync(path.join(retiredSkillDir, "SKILL.md"), "# Legacy Workflow Control\n", "utf8");
        fs.writeFileSync(path.join(retiredSkillDir, "references", "old.md"), "old ref\n", "utf8");

        const askHash = hashDirectory(retainedSkillDir);
        const statePath = path.join(target, ".harness", "projection-state.json");
        fs.mkdirSync(path.dirname(statePath), { recursive: true });
        const v2State = {
          schema_version: 2,
          package: "@catwithoutear/agent-harness-core",
          package_version: "2.0.0",
          operations: [
            {
              id: crypto.createHash("sha256").update(`projection-operation\0materialize-render\0${retiredAgent}`).digest("hex"),
              target: retiredAgent,
              strategy: "materialize-render",
              mode: "render",
              sources: [{ path: "/old/planning-reviewer.md", hash: "1111" }],
              desired_hash: hashFile(retiredAgent),
              renderer: "codex-agent@1",
              consumers: [{ asset_id: "planning-reviewer", kind: "agents", client: "codex", scope: "project" }]
            },
            {
              id: crypto.createHash("sha256").update(`projection-operation\0materialize-render\0${retiredHook}`).digest("hex"),
              target: retiredHook,
              strategy: "materialize-render",
              mode: "render",
              sources: [{ path: "/old/session-bootstrap.md", hash: "2222" }],
              desired_hash: hashFile(retiredHook),
              renderer: "hook-json@1",
              consumers: [{ asset_id: "session-bootstrap", kind: "hooks", client: "codex", scope: "project" }]
            },
            {
              id: crypto.createHash("sha256").update(`projection-operation\0materialize-render\0${retiredClaudeAgent}`).digest("hex"),
              target: retiredClaudeAgent,
              strategy: "materialize-render",
              mode: "render",
              sources: [{ path: "/old/reviewer.md", hash: "3333" }],
              desired_hash: hashFile(retiredClaudeAgent),
              renderer: "markdown-agent@1",
              consumers: [{ asset_id: "reviewer", kind: "agents", client: "claude", scope: "project" }]
            },
            {
              id: crypto.createHash("sha256").update(`projection-operation\0materialize-copy\0${retiredSkillDir}`).digest("hex"),
              target: retiredSkillDir,
              strategy: "materialize-copy",
              mode: "copy",
              sources: [{ path: "/old/workflow-control", hash: "4444" }],
              desired_hash: hashDirectory(retiredSkillDir),
              renderer: null,
              consumers: [
                { asset_id: "workflow-control", kind: "skills", client: "codex", scope: "project" },
                { asset_id: "workflow-control", kind: "skills", client: "zcode", scope: "project" }
              ]
            },
            {
              id: crypto.createHash("sha256").update(`projection-operation\0materialize-copy\0${retainedSkillDir}`).digest("hex"),
              target: retainedSkillDir,
              strategy: "materialize-copy",
              mode: "copy",
              sources: [{ path: path.join(packageRoot, "skills", "entry", "ask-harness"), hash: askHash }],
              desired_hash: askHash,
              renderer: null,
              consumers: [
                { asset_id: "ask-harness", kind: "skills", client: "codex", scope: "project" },
                { asset_id: "ask-harness", kind: "skills", client: "zcode", scope: "project" }
              ]
            }
          ]
        };
        fs.writeFileSync(statePath, serializeProjectionState(v2State), "utf8");

        // Dry-run previews retired items and mutates nothing.
        const dryRun = capture(() =>
          runHarnessProject([
            "--target", target,
            "--dry-run",
            "--clients", "codex,antigravity",
            "--content", "rules,templates,skills,subagents",
            "--json"
          ])
        );
        assert.equal(dryRun.status, 0, dryRun.stdout + dryRun.stderr);
        const dryPayload = JSON.parse(dryRun.stdout);
        assert.equal(dryPayload.retired.length, 4);
        assert.equal(fs.existsSync(retiredAgent), true);
        assert.equal(fs.existsSync(retiredSkillDir), true);

        // Apply prunes all 4 unmodified retired targets after snapshotting them, and strips dead zcode consumer.
        const apply = capture(() =>
          runHarnessProject([
            "--target", target,
            "--conflict", "overwrite",
            "--clients", "codex,antigravity",
            "--content", "rules,templates,skills,subagents",
            "--json"
          ])
        );
        assert.equal(apply.status, 0, apply.stdout + apply.stderr);
        const applyPayload = JSON.parse(apply.stdout);
        assert.equal(applyPayload.retired.filter((r) => r.action === "pruned").length, 4);

        for (const gone of [retiredAgent, retiredHook, retiredClaudeAgent, retiredSkillDir]) {
          assert.equal(fs.existsSync(gone), false, `${gone} should have been pruned`);
        }

        const snapshots = readAllSnapshots(backupHome);
        assert.equal(snapshots.length, 4, "each pruned retired asset must have a durable backup snapshot");
        const skillSnap = snapshots.find((s) => s.manifest.original === retiredSkillDir);
        assert(skillSnap, "missing snapshot for retired skill directory");
        assert.equal(
          fs.readFileSync(path.join(skillSnap.manifest.saved, "references", "old.md"), "utf8"),
          "old ref\n"
        );

        const afterState = JSON.parse(fs.readFileSync(statePath, "utf8"));
        const askOp = afterState.operations.find((op) => op.target === retainedSkillDir);
        assert(askOp, "ask-harness operation missing");
        assert.deepEqual(
          askOp.consumers.map((c) => c.client),
          ["antigravity", "codex"],
          "dead zcode consumer must be stripped"
        );

        const verify = capture(() =>
          runHarnessProject([
            "--target", target,
            "--clients", "codex,antigravity",
            "--content", "rules,templates,skills,subagents",
            "--verify",
            "--json"
          ])
        );
        assert.equal(verify.status, 0, verify.stdout + verify.stderr);
        assert.deepEqual(JSON.parse(verify.stdout).errors, []);
      });
    });
  });

  await test("v3-5: json-merge, symlink, modified file, and nested-symlink/dirty dir detach with manual_cleanup_required", () => {
    withTempTarget((target) => {
      withBackupHome(() => {
        const zcodeConfig = path.join(target, ".zcode", "config.json");
        const symlinkTarget = path.join(target, ".claude", "agents", "code-simplifier.md");
        const symlinkReal = path.join(target, "keep-me.md");
        const modifiedFile = path.join(target, ".codex", "agents", "repo-mapper.toml");
        const dirtySkillDir = path.join(target, ".agents", "skills", "simplify");
        const nestedSymlinkSkillDir = path.join(target, ".agents", "skills", "review-packet-gate");

        fs.mkdirSync(path.dirname(zcodeConfig), { recursive: true });
        fs.mkdirSync(path.dirname(symlinkTarget), { recursive: true });
        fs.mkdirSync(path.dirname(modifiedFile), { recursive: true });
        fs.mkdirSync(dirtySkillDir, { recursive: true });
        fs.mkdirSync(nestedSymlinkSkillDir, { recursive: true });

        fs.writeFileSync(zcodeConfig, '{"mcpServers":{"user":{"enabled":true}}}\n', "utf8");
        fs.writeFileSync(symlinkReal, "real file\n", "utf8");
        fs.symlinkSync(symlinkReal, symlinkTarget, "file");
        fs.writeFileSync(modifiedFile, 'name = "repo-mapper"\n# user edit\n', "utf8");
        fs.writeFileSync(path.join(dirtySkillDir, "SKILL.md"), "# Simplify\n", "utf8");
        const origDirtyHash = hashDirectory(dirtySkillDir);
        // Add untracked bytecode file after state recording so hash mismatches.
        fs.writeFileSync(path.join(dirtySkillDir, "extra.pyc"), "bytecode", "utf8");

        fs.writeFileSync(path.join(nestedSymlinkSkillDir, "SKILL.md"), "# RPG\n", "utf8");
        fs.symlinkSync(symlinkReal, path.join(nestedSymlinkSkillDir, "escape.md"), "file");

        const statePath = path.join(target, ".harness", "projection-state.json");
        fs.mkdirSync(path.dirname(statePath), { recursive: true });
        const v2State = {
          schema_version: 2,
          package: "@catwithoutear/agent-harness-core",
          package_version: "2.0.0",
          operations: [
            {
              id: crypto.createHash("sha256").update(`projection-operation\0json-merge\0${zcodeConfig}`).digest("hex"),
              target: zcodeConfig,
              strategy: "json-merge",
              mode: "json-merge",
              sources: [{ path: "/old/zcode-hook.md", hash: "aaaa" }],
              desired_hash: hashFile(zcodeConfig),
              renderer: "zcode-config@1",
              consumers: [{ asset_id: "session-bootstrap", kind: "hooks", client: "zcode", scope: "project" }],
              managed_fragments: [{
                identity: "zcode:session-bootstrap",
                event: "SessionStart",
                matcher: null,
                recognition_hash: "bbbb",
                prior_hash: null,
                desired_hash: "cccc"
              }],
              introduced: { hooks_enabled: true }
            },
            {
              id: crypto.createHash("sha256").update(`projection-operation\0materialize-copy\0${symlinkTarget}`).digest("hex"),
              target: symlinkTarget,
              strategy: "materialize-copy",
              mode: "symlink",
              sources: [{ path: "/old/code-simplifier.md", hash: "dddd" }],
              desired_hash: null,
              renderer: null,
              consumers: [{ asset_id: "code-simplifier", kind: "agents", client: "claude", scope: "project" }]
            },
            {
              id: crypto.createHash("sha256").update(`projection-operation\0materialize-render\0${modifiedFile}`).digest("hex"),
              target: modifiedFile,
              strategy: "materialize-render",
              mode: "render",
              sources: [{ path: "/old/repo-mapper.md", hash: "eeee" }],
              desired_hash: "stale-hash-before-user-edit",
              renderer: "codex-agent@1",
              consumers: [{ asset_id: "repo-mapper", kind: "agents", client: "codex", scope: "project" }]
            },
            {
              id: crypto.createHash("sha256").update(`projection-operation\0materialize-copy\0${dirtySkillDir}`).digest("hex"),
              target: dirtySkillDir,
              strategy: "materialize-copy",
              mode: "copy",
              sources: [{ path: "/old/simplify", hash: origDirtyHash }],
              desired_hash: origDirtyHash,
              renderer: null,
              consumers: [{ asset_id: "simplify", kind: "skills", client: "codex", scope: "project" }]
            },
            {
              id: crypto.createHash("sha256").update(`projection-operation\0materialize-copy\0${nestedSymlinkSkillDir}`).digest("hex"),
              target: nestedSymlinkSkillDir,
              strategy: "materialize-copy",
              mode: "copy",
              sources: [{ path: "/old/review-packet-gate", hash: "ffff" }],
              desired_hash: "ffff",
              renderer: null,
              consumers: [{ asset_id: "review-packet-gate", kind: "skills", client: "codex", scope: "project" }]
            }
          ]
        };
        fs.writeFileSync(statePath, serializeProjectionState(v2State), "utf8");

        const apply = capture(() =>
          runHarnessProject([
            "--target", target,
            "--conflict", "overwrite",
            "--clients", "codex",
            "--content", "rules",
            "--json"
          ])
        );
        assert.equal(apply.status, 0, apply.stdout + apply.stderr);
        const payload = JSON.parse(apply.stdout);
        const manual = payload.retired.filter((r) => r.action === "manual_cleanup_required");
        assert.equal(manual.length, 5, JSON.stringify(payload.retired));
        assert.equal(payload.warnings.filter((w) => w.startsWith("manual_cleanup_required:")).length, 5);

        // None of the 5 protected targets may be deleted or modified.
        assert.equal(fs.readFileSync(zcodeConfig, "utf8"), '{"mcpServers":{"user":{"enabled":true}}}\n');
        assert.equal(fs.lstatSync(symlinkTarget).isSymbolicLink(), true);
        assert.equal(fs.readFileSync(symlinkReal, "utf8"), "real file\n");
        assert.equal(fs.readFileSync(modifiedFile, "utf8"), 'name = "repo-mapper"\n# user edit\n');
        assert.equal(fs.existsSync(path.join(dirtySkillDir, "extra.pyc")), true);
        assert.equal(fs.lstatSync(path.join(nestedSymlinkSkillDir, "escape.md")).isSymbolicLink(), true);

        // All 5 must be detached from state so subsequent --verify passes cleanly.
        const afterState = JSON.parse(fs.readFileSync(statePath, "utf8"));
        assert.equal(afterState.operations.length, 1);
        assert.equal(afterState.operations[0].target, path.join(target, ".rules", "loop-contract.md"));

        const verify = capture(() =>
          runHarnessProject([
            "--target", target,
            "--clients", "codex",
            "--content", "rules",
            "--verify",
            "--json"
          ])
        );
        assert.equal(verify.status, 0, verify.stdout + verify.stderr);
      });
    });
  });

  await test("v3-6 & v3-7: post-commit prune failure retains retired entry, fails verify with retired_orphan_present, and retries cleanly", () => {
    withTempTarget((target) => {
      withBackupHome(() => {
        const retiredFile = path.join(target, ".codex", "agents", "planning-reviewer.toml");
        fs.mkdirSync(path.dirname(retiredFile), { recursive: true });
        fs.writeFileSync(retiredFile, 'name = "planning-reviewer"\n', "utf8");
        const retiredHash = hashFile(retiredFile);

        const statePath = path.join(target, ".harness", "projection-state.json");
        fs.mkdirSync(path.dirname(statePath), { recursive: true });
        fs.writeFileSync(statePath, serializeProjectionState({
          schema_version: 2,
          package: "@catwithoutear/agent-harness-core",
          package_version: "2.0.0",
          operations: [{
            id: crypto.createHash("sha256").update(`projection-operation\0materialize-render\0${retiredFile}`).digest("hex"),
            target: retiredFile,
            strategy: "materialize-render",
            mode: "render",
            sources: [{ path: "/old/planning-reviewer.md", hash: "1111" }],
            desired_hash: retiredHash,
            renderer: "codex-agent@1",
            consumers: [{ asset_id: "planning-reviewer", kind: "agents", client: "codex", scope: "project" }]
          }]
        }), "utf8");

        const { manifest } = loadManifest(packageRoot);
        const options = { ...coreProjectionOptions(target), content: ["rules"] };
        const plan = buildProjectionPlan(manifest, options);
        const originalRmSync = fs.rmSync.bind(fs);
        const failingFs = {
          rmSync(targetPath, ...rest) {
            if (targetPath === retiredFile) {
              const error = new Error("EACCES: injected prune error");
              error.code = "EACCES";
              throw error;
            }
            return originalRmSync(targetPath, ...rest);
          }
        };

        // First apply: new rule commits, retired prune fails -> ok: false, retired entry stays in state.
        const first = applyProjectionTransaction(plan, options, manifest, failingFs);
        assert.equal(first.ok, false);
        assert.match(first.errors.join("\n"), /post-commit-prune-failed/);
        assert.equal(first.retired[0].action, "prune_failed");
        assert.equal(fs.existsSync(path.join(target, ".rules", "loop-contract.md")), true);
        assert.equal(fs.existsSync(retiredFile), true);
        const midState = JSON.parse(fs.readFileSync(statePath, "utf8"));
        assert(midState.operations.some((op) => op.target === retiredFile), "failed prune must keep entry in state for retry");

        // Verify while retired entry remains in same scope -> fails with retired_orphan_present.
        const verifyFail = capture(() =>
          runHarnessProject([
            "--target", target,
            "--clients", "codex",
            "--content", "rules",
            "--verify",
            "--json"
          ])
        );
        assert.equal(verifyFail.status, 1);
        assert.match(JSON.parse(verifyFail.stdout).errors.join("\n"), /retired_orphan_present/);

        // Retry apply without injected failure -> prunes cleanly and verify passes!
        const retry = capture(() =>
          runHarnessProject([
            "--target", target,
            "--conflict", "overwrite",
            "--clients", "codex",
            "--content", "rules",
            "--json"
          ])
        );
        assert.equal(retry.status, 0, retry.stdout + retry.stderr);
        assert.equal(fs.existsSync(retiredFile), false);
        const verifyPass = capture(() =>
          runHarnessProject([
            "--target", target,
            "--clients", "codex",
            "--content", "rules",
            "--verify",
            "--json"
          ])
        );
        assert.equal(verifyPass.status, 0, verifyPass.stdout + verifyPass.stderr);
      });
    });
  });
}

function projectionBinding(overrides = {}) {
  return {
    package: "@catwithoutear/agent-harness-core",
    version: "3.0.0",
    asset_id: "shared-skill",
    runtime_name: "shared-skill",
    content_kind: "skills",
    client: "codex",
    scope: "project",
    source: "/source/shared-skill",
    target: "/tmp/project/.agents/skills/shared-skill",
    mode: "copy",
    status: "planned",
    ...overrides
  };
}

function withTempTarget(fn) {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), "harness-project-"));
  try {
    fn(target);
  } finally {
    fs.rmSync(target, { recursive: true, force: true });
  }
}

function capture(fn) {
  const stdoutWrite = process.stdout.write;
  const stderrWrite = process.stderr.write;
  let stdout = "";
  let stderr = "";
  process.stdout.write = (chunk) => {
    stdout += String(chunk);
    return true;
  };
  process.stderr.write = (chunk) => {
    stderr += String(chunk);
    return true;
  };
  try {
    return { status: fn(), stdout, stderr };
  } finally {
    process.stdout.write = stdoutWrite;
    process.stderr.write = stderrWrite;
  }
}

function coreProjectionOptions(target, scope = "project") {
  return {
    targetRoot: path.resolve(target),
    scope,
    clients: ["codex"],
    content: ["rules", "subagents"],
    mode: "copy",
    conflict: "overwrite",
    version: "3.0.0",
    selectedSkills: null,
    selectedSkillCategories: null,
    includeOptionalSkills: false
  };
}

function transactionArtifacts(target) {
  const result = [];
  const walk = (directory) => {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(fullPath);
      else if (entry.name.includes(".harness-tmp-") || entry.name.includes(".harness-backup-")) result.push(fullPath);
    }
  };
  walk(target);
  return result;
}
