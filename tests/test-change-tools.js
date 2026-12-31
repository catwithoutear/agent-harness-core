import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runChangeDoc } from "../lib/change/doc-tool.js";
import { gitCommonRoot, resolveChangeContext } from "../lib/change/root-resolution.js";
import { runChangeValidate } from "../lib/change/validator.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function run(test) {
  await test("v4 policy output registers only v4 artifacts, statuses, and 8 commands", () => {
    const result = capture(() => runChangeDoc(["policy", "--json"]));
    assert.equal(result.status, 0, result.stderr);
    const policy = JSON.parse(result.stdout);
    assert.equal(policy.version, 4);
    assert.deepEqual(Object.keys(policy.artifacts).sort(), ["decision-record", "plan", "review-round"]);
    assert.deepEqual(policy.artifacts.plan.allowed_statuses, ["draft", "active", "ready", "done"]);
    assert.deepEqual(policy.artifacts["decision-record"].allowed_statuses, ["draft", "frozen", "superseded"]);
    assert.deepEqual(policy.artifacts["review-round"].allowed_statuses, ["draft", "ready"]);
    assert.equal(policy.artifacts["decision-record"].template, "templates/changes/decisions/decision-record.md");
    assert.equal(policy.artifacts.plan.template, "templates/changes/plan.md");
    assert.deepEqual(Object.keys(policy.child_directories).sort(), ["decisions", "reviews"]);
    assert.equal(policy.child_directories.reviews.pattern, "R<nn>-<kebab-slug>.md");
    assert.deepEqual(Object.keys(policy.commands).sort(), [
      "add_decision",
      "add_review",
      "init",
      "policy",
      "read",
      "resolve",
      "set_status",
      "status"
    ]);
    assert.doesNotMatch(result.stdout, /execution-map|implementation-design|README\.md|migrate/i);
  });

  await test("removed legacy doc commands fail closed with exit 2", () => {
    for (const cmd of [
      "index",
      "relation",
      "list",
      "locate",
      "execution-map",
      "assign-slice",
      "add-terminology",
      "add-implementation-design",
      "add-timeline",
      "add-task-slice",
      "migrate",
      "work"
    ]) {
      const res = capture(() => runChangeDoc([cmd, "some-change"]));
      assert.equal(res.status, 2, `${cmd} must fail closed`);
      assert.match(res.stderr, /unknown command/);
    }
  });

  await test("root resolver is worktree-local-first with git-common-root fallback and allows linked worktrees", () => {
    withGitWorktrees(({ main, linked }) => {
      // gitCommonRoot resolves relative .git in main and absolute gitdir in linked worktree.
      assert.equal(gitCommonRoot(main), fs.realpathSync(main));
      assert.equal(gitCommonRoot(linked), fs.realpathSync(main));

      // Explicit --state-root / --repo-root work on linked worktrees and reject only when conflicting.
      const explicitLinked = resolveChangeContext({
        stateRoot: linked,
        changeId: "wt-change",
        cwd: "/",
        env: {}
      });
      assert.equal(explicitLinked.state_root, fs.realpathSync(linked));
      assert.equal(explicitLinked.unresolved_reason, null);
      assert.equal(explicitLinked.is_linked_worktree, true);

      const repoAlias = resolveChangeContext({
        repoRoot: linked,
        changeId: "wt-change",
        cwd: "/",
        env: {}
      });
      assert.equal(repoAlias.state_root, fs.realpathSync(linked));
      assert.equal(repoAlias.source, "repo-root");

      const conflict = resolveChangeContext({
        stateRoot: main,
        repoRoot: linked,
        changeId: "wt-change",
        cwd: "/",
        env: {}
      });
      assert.equal(conflict.state_root, null);
      assert.equal(conflict.unresolved_reason, "conflicting-explicit-roots");

      // Existing change ONLY in main -> fallback to commonRoot when queried from linked worktree.
      const mainOnly = capture(() => runChangeDoc(["--state-root", main, "init", "main-only", "--json"]));
      assert.equal(mainOnly.status, 0, mainOnly.stderr);
      const fallbackCtx = resolveChangeContext({
        changeId: "main-only",
        cwd: linked,
        env: {}
      });
      assert.equal(fallbackCtx.state_root, fs.realpathSync(main));
      assert.equal(fallbackCtx.source, "git-common-root");

      // init from linked worktree ALWAYS targets worktreeRoot (even when same change id exists in main).
      const initFromLinked = withCwd(linked, () =>
        capture(() => runChangeDoc(["init", "main-only", "--json"]))
      );
      assert.equal(initFromLinked.status, 0, initFromLinked.stderr);
      const initPayload = JSON.parse(initFromLinked.stdout);
      assert.equal(initPayload.state_root, fs.realpathSync(linked));
      assert.equal(fs.existsSync(path.join(linked, ".changes", "main-only", "plan.md")), true);

      // Now that linked has .changes/main-only, existing-change lookup resolves to linked first.
      const localCtx = resolveChangeContext({
        changeId: "main-only",
        cwd: linked,
        env: {}
      });
      assert.equal(localCtx.state_root, fs.realpathSync(linked));
      assert.equal(localCtx.source, "worktree-local");

      // cwd inside .changes/<id>/decisions resolves via cwd-change.
      const decisionsDir = path.join(linked, ".changes", "main-only", "decisions");
      fs.mkdirSync(decisionsDir, { recursive: true });
      const cwdCtx = resolveChangeContext({
        changeId: "main-only",
        cwd: decisionsDir,
        env: {}
      });
      assert.equal(cwdCtx.state_root, fs.realpathSync(linked));
      assert.equal(cwdCtx.source, "cwd-change");

      // validate --all-active defaults to worktreeRoot (linked), not main.
      const linkedValidate = withCwd(linked, () =>
        capture(() => runChangeValidate(["--all-active", "--json"]))
      );
      assert.equal(linkedValidate.status, 0, linkedValidate.stderr);
      const validatePayload = JSON.parse(linkedValidate.stdout);
      assert.equal(validatePayload.state_root, fs.realpathSync(linked));
      assert.equal(validatePayload.summary.validated_changes, 1);
    });
  });

  await test("v4 init, status, read, add-decision, set-status, and add-review lifecycle without README indexes", () => {
    withTempRepo((repo) => {
      // 1. init creates only plan.md and passes validation immediately.
      const initRes = capture(() =>
        runChangeDoc(["--state-root", repo, "init", "feature-v4", "--description", "V4 slim feature.", "--json"])
      );
      assert.equal(initRes.status, 0, initRes.stderr);
      const initJson = JSON.parse(initRes.stdout);
      assert.equal(initJson.change_id, "feature-v4");
      assert.equal(initJson.initialized, true);
      const changeRoot = path.join(repo, ".changes", "feature-v4");
      assert.deepEqual(fs.readdirSync(changeRoot), ["plan.md"]);

      // 2. add-decision creates DR-001 without decisions/README.md.
      const dr1Res = capture(() =>
        runChangeDoc([
          "--state-root",
          repo,
          "add-decision",
          "feature-v4",
          "--slug",
          "first-choice",
          "--status",
          "frozen",
          "--description",
          "First choice.",
          "--json"
        ])
      );
      assert.equal(dr1Res.status, 0, dr1Res.stderr);
      const dr1 = JSON.parse(dr1Res.stdout);
      assert.equal(dr1.id, "DR-001");
      assert.equal(dr1.path, "decisions/DR-001-first-choice.md");
      assert.equal(dr1.status, "frozen");
      assert.equal(fs.existsSync(path.join(changeRoot, "decisions", "README.md")), false);

      // 3. add-decision with --status frozen --supersedes DR-001 cascades atomically.
      const dr2Res = capture(() =>
        runChangeDoc([
          "--state-root",
          repo,
          "add-decision",
          "feature-v4",
          "--slug",
          "second-choice",
          "--status",
          "frozen",
          "--supersedes",
          "DR-001",
          "--description",
          "Second choice.",
          "--json"
        ])
      );
      assert.equal(dr2Res.status, 0, dr2Res.stderr);
      const dr2 = JSON.parse(dr2Res.stdout);
      assert.equal(dr2.id, "DR-002");
      assert.deepEqual(dr2.supersedes, ["DR-001"]);
      assert.equal(dr2.superseded_targets[0].id, "DR-001");
      assert.equal(dr2.superseded_targets[0].status, "superseded");
      assert.match(fs.readFileSync(path.join(changeRoot, dr1.path), "utf8"), /^status: superseded$/m);

      // Cannot un-supersede DR-001 while DR-002 is frozen and supersedes it.
      const revive = capture(() =>
        runChangeDoc([
          "--state-root",
          repo,
          "set-status",
          "feature-v4",
          "--path",
          dr1.path,
          "--status",
          "frozen"
        ])
      );
      assert.equal(revive.status, 2);
      assert.match(revive.stderr, /active frozen decision DR-002/);

      // 4. add-review auto-increments R01, R02 without reviews/README.md and rejects --target.
      const legacyTarget = capture(() =>
        runChangeDoc(["--state-root", repo, "add-review", "feature-v4", "--target", "plan", "--round", "1"])
      );
      assert.equal(legacyTarget.status, 2);

      const rev1Res = capture(() =>
        runChangeDoc([
          "--state-root",
          repo,
          "add-review",
          "feature-v4",
          "--slug",
          "plan-review",
          "--json"
        ])
      );
      assert.equal(rev1Res.status, 0, rev1Res.stderr);
      const rev1 = JSON.parse(rev1Res.stdout);
      assert.equal(rev1.round, 1);
      assert.equal(rev1.path, "reviews/R01-plan-review.md");
      assert.equal(rev1.status, "draft");
      assert.equal(fs.existsSync(path.join(changeRoot, "reviews", "README.md")), false);

      const rev2Res = capture(() =>
        runChangeDoc([
          "--state-root",
          repo,
          "add-review",
          "feature-v4",
          "--slug",
          "code-review",
          "--status",
          "ready",
          "--json"
        ])
      );
      assert.equal(rev2Res.status, 0, rev2Res.stderr);
      const rev2 = JSON.parse(rev2Res.stdout);
      assert.equal(rev2.round, 2);
      assert.equal(rev2.path, "reviews/R02-code-review.md");
      assert.equal(rev2.status, "ready");

      // Explicit --round works and refuses overwrite without --force.
      const dupRev = capture(() =>
        runChangeDoc([
          "--state-root",
          repo,
          "add-review",
          "feature-v4",
          "--slug",
          "code-review",
          "--round",
          "2"
        ])
      );
      assert.equal(dupRev.status, 1);
      const forceRev = capture(() =>
        runChangeDoc([
          "--state-root",
          repo,
          "add-review",
          "feature-v4",
          "--slug",
          "code-review",
          "--round",
          "2",
          "--status",
          "ready",
          "--force",
          "--json"
        ])
      );
      assert.equal(forceRev.status, 0, forceRev.stderr);

      // 5. set-status transitions plan.md through draft -> active -> ready -> done, and rejects reviewed.
      for (const nextStatus of ["active", "ready", "done"]) {
        const res = capture(() =>
          runChangeDoc([
            "--state-root",
            repo,
            "set-status",
            "feature-v4",
            "--path",
            "plan.md",
            "--status",
            nextStatus,
            "--json"
          ])
        );
        assert.equal(res.status, 0, res.stderr);
        assert.equal(JSON.parse(res.stdout).status, nextStatus);
      }
      const badPlanStatus = capture(() =>
        runChangeDoc([
          "--state-root",
          repo,
          "set-status",
          "feature-v4",
          "--path",
          "plan.md",
          "--status",
          "reviewed"
        ])
      );
      assert.equal(badPlanStatus.status, 2);
      assert.match(badPlanStatus.stderr, /status reviewed is not allowed/);

      // 6. status and read commands.
      const statusOne = capture(() => runChangeDoc(["--state-root", repo, "status", "feature-v4", "--json"]));
      assert.equal(statusOne.status, 0, statusOne.stderr);
      const statusPayload = JSON.parse(statusOne.stdout);
      assert.equal(statusPayload.plan.status, "done");
      assert.equal(statusPayload.plan.slices_total, 1);
      assert.equal(statusPayload.plan.slices_done, 0);
      assert.equal(statusPayload.decisions.length, 2);
      assert.equal(statusPayload.reviews.length, 2);

      const statusAll = capture(() => runChangeDoc(["--state-root", repo, "status", "--json"]));
      assert.equal(statusAll.status, 0, statusAll.stderr);
      assert.equal(JSON.parse(statusAll.stdout).changes.length, 1);

      const readRes = capture(() =>
        runChangeDoc(["--state-root", repo, "read", "feature-v4", "--artifact", "review-round", "--json"])
      );
      assert.equal(readRes.status, 0, readRes.stderr);
      assert.equal(JSON.parse(readRes.stdout).files.length, 2);

      // 7. validate standalone --json (without --status) and with --status both succeed.
      const validateStandalone = capture(() =>
        runChangeValidate(["--state-root", repo, "--change", "feature-v4", "--json"])
      );
      assert.equal(validateStandalone.status, 0, validateStandalone.stdout + validateStandalone.stderr);
      const valJson = JSON.parse(validateStandalone.stdout);
      assert.equal(valJson.schema_version, 4);
      assert.equal(valJson.summary.errors, 0);
      assert.equal(valJson.changes[0].plan_status, "done");

      const validateStatus = capture(() =>
        runChangeValidate(["--state-root", repo, "--all-active", "--status", "--json"])
      );
      assert.equal(validateStatus.status, 0, validateStatus.stdout + validateStatus.stderr);
      const valStatusJson = JSON.parse(validateStatus.stdout);
      assert.equal(valStatusJson.changes[0].decisions, 2);
      assert.equal(valStatusJson.changes[0].reviews, 2);
    });
  });

  await test("negative: validator rejects missing ## Slices, missing checkboxes, and status: reviewed on plan.md", () => {
    withTempRepo((repo) => {
      capture(() => runChangeDoc(["--state-root", repo, "init", "bad-plan", "--json"]));
      const planPath = path.join(repo, ".changes", "bad-plan", "plan.md");

      // Case 1: missing ## Slices heading
      fs.writeFileSync(
        planPath,
        [
          "---",
          "artifact: plan",
          "status: draft",
          "tags: [workflow]",
          'description: "Bad plan"',
          "---",
          "",
          "## Goal",
          "- g",
          "## Approach",
          "- a",
          "## Validation",
          "- [ ] v",
          ""
        ].join("\n"),
        "utf8"
      );
      const missingSlices = capture(() =>
        runChangeValidate(["--state-root", repo, "--change", "bad-plan", "--json"])
      );
      assert.equal(missingSlices.status, 1);
      assert(
        JSON.parse(missingSlices.stdout).changes[0].errors.some((e) => e.includes("missing required heading ## Slices"))
      );

      // Case 2: ## Slices present but no checkbox items
      fs.writeFileSync(
        planPath,
        [
          "---",
          "artifact: plan",
          "status: draft",
          "tags: [workflow]",
          'description: "Bad plan"',
          "---",
          "",
          "## Goal",
          "- g",
          "## Approach",
          "- a",
          "## Slices",
          "- plain bullet without checkbox",
          "## Validation",
          "- [ ] v",
          ""
        ].join("\n"),
        "utf8"
      );
      const missingCheckboxes = capture(() =>
        runChangeValidate(["--state-root", repo, "--change", "bad-plan", "--json"])
      );
      assert.equal(missingCheckboxes.status, 1);
      assert(
        JSON.parse(missingCheckboxes.stdout).changes[0].errors.some((e) =>
          e.includes("## Slices requires at least one checkbox item")
        )
      );

      // Case 3: status: reviewed on plan.md
      fs.writeFileSync(
        planPath,
        [
          "---",
          "artifact: plan",
          "status: reviewed",
          "tags: [workflow]",
          'description: "Bad status"',
          "---",
          "",
          "## Goal",
          "- g",
          "## Approach",
          "- a",
          "## Slices",
          "- [ ] s1",
          "## Validation",
          "- [ ] v",
          ""
        ].join("\n"),
        "utf8"
      );
      const badStatus = capture(() =>
        runChangeValidate(["--state-root", repo, "--change", "bad-plan", "--json"])
      );
      assert.equal(badStatus.status, 1);
      assert(
        JSON.parse(badStatus.stdout).changes[0].errors.some((e) => e.includes("status reviewed is not allowed"))
      );
    });
  });

  await test("negative: validator rejects broken and cyclic supersedes in decisions/DR-*.md", () => {
    withTempRepo((repo) => {
      capture(() => runChangeDoc(["--state-root", repo, "init", "bad-dr", "--json"]));
      const decisionsDir = path.join(repo, ".changes", "bad-dr", "decisions");
      fs.mkdirSync(decisionsDir, { recursive: true });

      // Broken supersedes target
      fs.writeFileSync(
        path.join(decisionsDir, "DR-001-broken.md"),
        [
          "---",
          "artifact: decision-record",
          "status: frozen",
          "tags: [decision]",
          'description: "Broken"',
          "supersedes: [DR-999]",
          "---",
          "# DR-001",
          ""
        ].join("\n"),
        "utf8"
      );
      const brokenRes = capture(() =>
        runChangeValidate(["--state-root", repo, "--change", "bad-dr", "--json"])
      );
      assert.equal(brokenRes.status, 1);
      assert(
        JSON.parse(brokenRes.stdout).changes[0].errors.some((e) => e.includes("supersedes target not found: DR-999"))
      );

      // Cyclic supersedes DR-001 <-> DR-002
      fs.writeFileSync(
        path.join(decisionsDir, "DR-001-broken.md"),
        [
          "---",
          "artifact: decision-record",
          "status: superseded",
          "tags: [decision]",
          'description: "Cycle 1"',
          "supersedes: [DR-002]",
          "---",
          "# DR-001",
          ""
        ].join("\n"),
        "utf8"
      );
      fs.writeFileSync(
        path.join(decisionsDir, "DR-002-cycle.md"),
        [
          "---",
          "artifact: decision-record",
          "status: frozen",
          "tags: [decision]",
          'description: "Cycle 2"',
          "supersedes: [DR-001]",
          "---",
          "# DR-002",
          ""
        ].join("\n"),
        "utf8"
      );
      const cycleRes = capture(() =>
        runChangeValidate(["--state-root", repo, "--change", "bad-dr", "--json"])
      );
      assert.equal(cycleRes.status, 1);
      assert(
        JSON.parse(cycleRes.stdout).changes[0].errors.some((e) => e.includes("decision supersedes cycle"))
      );
    });
  });

  await test("negative: validator rejects legacy v1/v2 files and directories in active workspace", () => {
    const legacyFixtures = [
      { type: "file", rel: "proposal.md" },
      { type: "file", rel: "tasks.md" },
      { type: "dir", rel: "specs" },
      { type: "dir", rel: "implementation-design" },
      { type: "file", rel: "README.md" },
      { type: "file", rel: "requirements.md" },
      { type: "file", rel: "design.md" },
      { type: "file", rel: "research.md" },
      { type: "file", rel: "terminology.md" },
      { type: "file", rel: "execution-map.md" },
      { type: "file", rel: "decisions/README.md" },
      { type: "file", rel: "reviews/README.md" },
      { type: "file", rel: "reviews/plan-r01.md" }
    ];

    for (const item of legacyFixtures) {
      withTempRepo((repo) => {
        capture(() => runChangeDoc(["--state-root", repo, "init", "legacy-leak", "--json"]));
        const full = path.join(repo, ".changes", "legacy-leak", item.rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        if (item.type === "dir") {
          fs.mkdirSync(full, { recursive: true });
        } else {
          fs.writeFileSync(full, "# legacy\n", "utf8");
        }
        const res = capture(() =>
          runChangeValidate(["--state-root", repo, "--change", "legacy-leak", "--json"])
        );
        assert.equal(res.status, 1, `validator must reject legacy ${item.rel}`);
        assert(JSON.parse(res.stdout).changes[0].errors.length > 0, `expected errors for ${item.rel}`);
      });
    }
  });

  await test("negative: set-status rejects path traversal and validator rejects symlinks and bad review status", () => {
    withTempRepo((repo) => {
      capture(() => runChangeDoc(["--state-root", repo, "init", "sec-check", "--json"]));
      const outside = path.join(repo, "outside.md");
      fs.writeFileSync(outside, "outside\n", "utf8");
      const changeRoot = path.join(repo, ".changes", "sec-check");

      const traversal = capture(() =>
        runChangeDoc([
          "--state-root",
          repo,
          "set-status",
          "sec-check",
          "--path",
          "../outside.md",
          "--status",
          "active"
        ])
      );
      assert.equal(traversal.status, 2);

      // Invalid review status fails validator.
      const revRes = capture(() =>
        runChangeDoc(["--state-root", repo, "add-review", "sec-check", "--slug", "check", "--json"])
      );
      assert.equal(revRes.status, 0);
      const revFile = path.join(changeRoot, JSON.parse(revRes.stdout).path);
      fs.writeFileSync(revFile, fs.readFileSync(revFile, "utf8").replace("status: draft", "status: frozen"), "utf8");
      const badRevVal = capture(() =>
        runChangeValidate(["--state-root", repo, "--change", "sec-check", "--json"])
      );
      assert.equal(badRevVal.status, 1);
      assert(
        JSON.parse(badRevVal.stdout).changes[0].errors.some((e) => e.includes("status frozen is not allowed"))
      );

      // Symlink inside change workspace fails validator.
      fs.rmSync(revFile);
      fs.symlinkSync(outside, path.join(changeRoot, "link.md"));
      const symlinkVal = capture(() =>
        runChangeValidate(["--state-root", repo, "--change", "sec-check", "--json"])
      );
      assert.equal(symlinkVal.status, 1);
      assert(
        JSON.parse(symlinkVal.stdout).changes[0].errors.some((e) => e.includes("symlinks are not allowed"))
      );
    });
  });

  await test("regression: empty status frontmatter, raw changeId/ignored dirs, R100+ rounds, unknown CLI flags, schema v4 check, and cwd inside ignored .changes dirs", () => {
    withTempRepo((repo) => {
      // Seed ignored .changes directories on disk to ensure they are still rejected as change IDs and ignored by findCwdChange.
      for (const ignoredDir of ["archive", "templates", ".control"]) {
        fs.mkdirSync(path.join(repo, ".changes", ignoredDir, "nested-item"), { recursive: true });
        const ctx = resolveChangeContext({
          cwd: path.join(repo, ".changes", ignoredDir, "nested-item"),
          env: {}
        });
        assert.equal(ctx.change_id, null, `cwd inside .changes/${ignoredDir} must not resolve a change_id`);
      }

      // Raw changeId validation rejects traversal, non-kebab, and ignored_change_dirs with exit 2.
      for (const badId of [".", "..", "../escape", "a/b", "a\\b", "Bad_Case", "archive", "templates", ".control"]) {
        const valBad = capture(() => runChangeValidate(["--state-root", repo, "--change", badId, "--json"]));
        assert.equal(valBad.status, 2, `validator must exit 2 for --change ${badId}`);
        assert.match(valBad.stderr, /invalid change id/);

        const docInitBad = capture(() => runChangeDoc(["--state-root", repo, "init", badId]));
        assert.equal(docInitBad.status, 2, `doc-tool init must exit 2 for ${badId}`);
        assert.match(docInitBad.stderr, /invalid change id/);

        const docStatusBad = capture(() => runChangeDoc(["--state-root", repo, "status", badId]));
        assert.equal(docStatusBad.status, 2, `doc-tool status must exit 2 for ${badId}`);
        assert.match(docStatusBad.stderr, /invalid change id/);
      }

      // Unknown CLI flags/options and extra positionals fail closed with exit 2.
      assert.equal(capture(() => runChangeDoc(["--bogus"])).status, 2);
      assert.equal(capture(() => runChangeDoc(["policy", "--bogus"])).status, 2);
      assert.equal(capture(() => runChangeDoc(["--state-root", repo, "init", "ok-change", "--bogus"])).status, 2);
      assert.equal(capture(() => runChangeDoc(["--state-root", repo, "init", "ok-change", "extra-pos"])).status, 2);
      assert.equal(capture(() => runChangeDoc(["--state-root", repo, "status", "--json=maybe"])).status, 2);

      // Boolean flag before subcommand (--json init ...) works without swallowing subcommand; --json=false emits text.
      const preJsonInit = capture(() => runChangeDoc(["--json", "--state-root", repo, "init", "round-check"]));
      assert.equal(preJsonInit.status, 0, preJsonInit.stderr);
      assert.equal(JSON.parse(preJsonInit.stdout).change_id, "round-check");

      const falseJsonStatus = capture(() =>
        runChangeDoc(["--state-root", repo, "status", "round-check", "--json=false"])
      );
      assert.equal(falseJsonStatus.status, 0, falseJsonStatus.stderr);
      assert.match(falseJsonStatus.stdout, /^round-check\tplan=draft/);

      // Review round R100+ works across add-review (--round 100 and auto-increment 101), status, and validator.
      const r100 = capture(() =>
        runChangeDoc([
          "--state-root",
          repo,
          "add-review",
          "round-check",
          "--slug",
          "century-mark",
          "--round",
          "100",
          "--json"
        ])
      );
      assert.equal(r100.status, 0, r100.stderr);
      assert.equal(JSON.parse(r100.stdout).path, "reviews/R100-century-mark.md");

      const r101 = capture(() =>
        runChangeDoc(["--state-root", repo, "add-review", "round-check", "--slug", "next-round", "--json"])
      );
      assert.equal(r101.status, 0, r101.stderr);
      assert.equal(JSON.parse(r101.stdout).round, 101);
      assert.equal(JSON.parse(r101.stdout).path, "reviews/R101-next-round.md");

      const statusRounds = JSON.parse(
        capture(() => runChangeDoc(["--state-root", repo, "status", "round-check", "--json"])).stdout
      );
      assert.deepEqual(statusRounds.reviews.map((r) => r.round), [100, 101]);

      const valRounds = capture(() =>
        runChangeValidate(["--state-root", repo, "--change", "round-check", "--json"])
      );
      assert.equal(valRounds.status, 0, valRounds.stdout + valRounds.stderr);

      // Empty `status:` frontmatter MUST fail validator (no empty-string bypass).
      const planPath = path.join(repo, ".changes", "round-check", "plan.md");
      const origPlan = fs.readFileSync(planPath, "utf8");
      fs.writeFileSync(planPath, origPlan.replace("status: draft", "status:"), "utf8");
      const emptyStatusVal = capture(() =>
        runChangeValidate(["--state-root", repo, "--change", "round-check", "--json"])
      );
      assert.equal(emptyStatusVal.status, 1);
      assert(
        JSON.parse(emptyStatusVal.stdout).changes[0].errors.some((e) => e.includes("is not allowed for artifact plan"))
      );
      fs.writeFileSync(planPath, origPlan, "utf8");

      // Legacy v2 .rules/change-doc-schema.json (version !== 4) fails closed with exit 2; custom v4 changes_dir works.
      const overlaySchemaPath = path.join(repo, ".rules", "change-doc-schema.json");
      fs.mkdirSync(path.dirname(overlaySchemaPath), { recursive: true });
      fs.writeFileSync(overlaySchemaPath, JSON.stringify({ version: 2, paths: { changes_dir: ".changes" } }), "utf8");
      assert.equal(capture(() => runChangeDoc(["--state-root", repo, "status"])).status, 2);
      assert.equal(capture(() => runChangeValidate(["--state-root", repo, "--all-active"])).status, 2);

      const pkgSchema = JSON.parse(
        fs.readFileSync(path.join(packageRoot, "schemas", "change-workspace.schema.json"), "utf8")
      );
      pkgSchema.paths.changes_dir = ".custom-changes";
      fs.writeFileSync(overlaySchemaPath, JSON.stringify(pkgSchema, null, 2), "utf8");
      const customInit = capture(() =>
        runChangeDoc(["--state-root", repo, "init", "custom-dir-item", "--json"])
      );
      assert.equal(customInit.status, 0, customInit.stderr);
      assert.equal(fs.existsSync(path.join(repo, ".custom-changes", "custom-dir-item", "plan.md")), true);
      const customVal = capture(() =>
        runChangeValidate(["--state-root", repo, "--change", "custom-dir-item", "--json"])
      );
      assert.equal(customVal.status, 0, customVal.stdout + customVal.stderr);
    });
  });
}

function withTempRepo(fn) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "harness-v4-change-"));
  try {
    fn(repo);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

function withGitWorktrees(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "harness-v4-wt-"));
  const main = path.join(root, "main");
  const linked = path.join(root, "linked");
  try {
    fs.mkdirSync(main, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: main });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: main });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: main });
    fs.writeFileSync(path.join(main, "README.md"), "root\n", "utf8");
    execFileSync("git", ["add", "README.md"], { cwd: main });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: main });
    execFileSync("git", ["worktree", "add", "-q", "-b", "feat/linked", linked], { cwd: main });
    fn({ main, linked });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function withCwd(dir, fn) {
  const prev = process.cwd();
  process.chdir(dir);
  try {
    return fn();
  } finally {
    process.chdir(prev);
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
