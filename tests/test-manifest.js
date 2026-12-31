import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateCurrentManifest, validateManifest } from "../lib/manifest/validate.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function run(test) {
  await test("manifest validates", () => {
    const result = validateCurrentManifest(packageRoot);
    assert.deepEqual(result.errors, []);
    assert.equal(result.ok, true);
    assert.deepEqual(result.summary, {
      clients: 5,
      rules: 2,
      skills: 23,
      agents: 3,
      templates: 2
    });
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    assert.equal(manifest.assets.commands, undefined);
    assert.equal(manifest.assets.hooks, undefined);
    assert.equal(manifest.assets.tools, undefined);
    assert.equal(manifest.commands.nativeRoles, undefined);
    assert.deepEqual(manifest.sharedTargets, {
      agents: {
        project: ".agents/roles/<runtimeName>.md",
        global: "~/.agents/roles/<runtimeName>.md",
        strategy: "materialize-copy"
      }
    });
  });

  await test("rule assets reject a non-boolean selfOnly", () => {
    const source = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    const manifest = {
      ...source,
      assets: {
        ...source.assets,
        rules: source.assets.rules.map((rule) => ({ ...rule, selfOnly: "yes" }))
      }
    };
    const result = validateManifest(manifest, { packageRoot });
    assert.equal(result.ok, false);
    assert(
      result.errors.some((error) => /selfOnly must be a boolean/.test(error)),
      JSON.stringify(result.errors)
    );
  });

  await test("manifest validator rejects retired clients, asset classes, and agent fields", () => {
    const source = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));

    for (const retiredClient of ["claude", "opencode", "zcode"]) {
      const result = validateManifest(
        { ...source, clients: { ...source.clients, [retiredClient]: source.clients.codex } },
        { packageRoot }
      );
      assert.equal(result.ok, false, `${retiredClient} must be rejected`);
      assert(result.errors.some((error) => error.includes(`unsupported client: ${retiredClient}`)));
    }

    const subagentCapWithoutAgents = validateManifest(
      {
        ...source,
        clients: {
          ...source.clients,
          dsh: {
            ...source.clients.dsh,
            capabilities: { skills: true, subagents: true, config: true }
          }
        }
      },
      { packageRoot }
    );
    assert.equal(subagentCapWithoutAgents.ok, false);
    assert(
      subagentCapWithoutAgents.errors.some((error) =>
        error.includes("targets.project.agents must be a non-empty array when capabilities.subagents is true")
      )
    );

    for (const retiredKey of ["commands", "hooks", "tools"]) {
      const result = validateManifest(
        { ...source, assets: { ...source.assets, [retiredKey]: [] } },
        { packageRoot }
      );
      assert.equal(result.ok, false, `assets.${retiredKey} must be rejected`);
      assert(result.errors.some((error) => error.includes(`assets.${retiredKey} is retired`)));
    }

    const withKind = validateManifest(
      {
        ...source,
        assets: {
          ...source.assets,
          agents: source.assets.agents.map((agent) => ({ ...agent, kind: "read-only" }))
        }
      },
      { packageRoot }
    );
    assert.equal(withKind.ok, false);
    assert(withKind.errors.some((error) => error.includes("kind is retired")));

    const missingWritable = validateManifest(
      {
        ...source,
        assets: {
          ...source.assets,
          agents: source.assets.agents.map(({ writable: _writable, ...rest }) => rest)
        }
      },
      { packageRoot }
    );
    assert.equal(missingWritable.ok, false);
    assert(missingWritable.errors.some((error) => error.includes("must declare boolean writable")));

    const badSource = validateManifest(
      {
        ...source,
        assets: {
          ...source.assets,
          agents: [{ ...source.assets.agents[0], source: "rules/loop-contract.md" }]
        }
      },
      { packageRoot }
    );
    assert.equal(badSource.ok, false);
    assert(badSource.errors.some((error) => error.includes("source must live under agents/")));

    const badShared = validateManifest(
      { ...source, sharedTargets: { agents: { project: ".agents/roles/<runtimeName>.md", global: "~/.agents/roles/<runtimeName>.md", strategy: "symlink" } } },
      { packageRoot }
    );
    assert.equal(badShared.ok, false);
    assert(badShared.errors.some((error) => error.includes("sharedTargets.agents.strategy must be materialize-copy")));

    const withThirdParty = validateManifest(
      {
        ...source,
        assets: {
          ...source.assets,
          skills: source.assets.skills.map((skill, index) =>
            index === 0 ? { ...skill, category: "third-party" } : skill
          )
        }
      },
      { packageRoot }
    );
    assert.equal(withThirdParty.ok, false);
    assert(withThirdParty.errors.some((error) => error.includes("unsupported category: third-party")));
  });

  await test("manifest and package versions agree", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"));
    assert.equal(manifest.version, pkg.version, "harness.manifest.json version must match package.json");
    assert.equal(manifest.version, "4.0.0");
  });

  await test("the DSH host plugin integration is removed", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    assert.equal(manifest.integrations, undefined, "integrations.dsh must not survive the plugin removal");
    const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"));
    assert.equal(pkg.main, undefined, "package main entry pointed at the removed plugin");
    assert.equal(pkg.dsh, undefined, "package dsh bundle wiring pointed at the removed plugin");
    assert.equal(fs.existsSync(path.join(packageRoot, "lib", "dsh")), false, "lib/dsh must be deleted");
  });

  await test("all 5 client descriptors declare only active targets and capabilities", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8")
    );
    const expectedClients = ["antigravity", "codex", "dsh", "omp", "pi"];
    assert.deepEqual(Object.keys(manifest.clients).sort(), expectedClients);

    const codex = manifest.clients.codex;
    assert.deepEqual(codex.targets.project.skills, [".agents/skills/<runtimeName>/"]);
    assert.deepEqual(codex.targets.global.skills, ["~/.agents/skills/<runtimeName>/"]);
    assert.deepEqual(codex.targets.project.agents, [".codex/agents/<runtimeName>.toml"]);
    assert.deepEqual(codex.targets.global.agents, ["~/.codex/agents/<runtimeName>.toml"]);
    assert.deepEqual(codex.targets.project.config, [".codex/"]);
    assert.deepEqual(codex.targets.global.config, ["~/.codex/"]);
    assert.equal(codex.targets.project.hooks, undefined);
    assert.equal(codex.targets.global.commands, undefined);
    assert.deepEqual(codex.capabilities, { skills: true, subagents: true, config: true });

    const agy = manifest.clients.antigravity;
    assert.deepEqual(agy.targets.project.skills, [".agents/skills/<runtimeName>/"]);
    assert.deepEqual(agy.targets.global.skills, ["~/.agents/skills/<runtimeName>/"]);
    assert.deepEqual(agy.targets.project.agents, [".agents/antigravity/agents/<runtimeName>.md"]);
    assert.deepEqual(agy.targets.global.agents, ["~/.agents/antigravity/agents/<runtimeName>.md"]);
    assert.deepEqual(agy.targets.project.config, [".agents/"]);
    assert.deepEqual(agy.targets.global.config, ["~/.gemini/config/"]);
    assert.deepEqual(agy.capabilities, { skills: true, subagents: true, config: true });
    assert(
      agy.targets.global.skills.every((target) => !target.includes(".gemini/config/skills"))
    );

    const dsh = manifest.clients.dsh;
    assert.deepEqual(dsh.targets.project.skills, [".agents/skills/<runtimeName>/"]);
    assert.deepEqual(dsh.targets.global.skills, ["~/.agents/skills/<runtimeName>/"]);
    assert.equal(dsh.targets.project.agents, undefined);
    assert.equal(dsh.targets.global.agents, undefined);
    assert.deepEqual(dsh.targets.project.config, [".agents/"]);
    assert.deepEqual(dsh.targets.global.config, ["~/.agents/"]);
    assert.deepEqual(dsh.capabilities, { skills: true, subagents: false, config: true });

    const pi = manifest.clients.pi;
    assert.deepEqual(pi.targets.project.skills, [".agents/skills/<runtimeName>/"]);
    assert.deepEqual(pi.targets.global.skills, ["~/.agents/skills/<runtimeName>/"]);
    assert.deepEqual(pi.targets.project.agents, [".pi/agents/<runtimeName>.md"]);
    assert.deepEqual(pi.targets.global.agents, ["~/.pi/agent/agents/<runtimeName>.md"]);
    assert.deepEqual(pi.targets.project.config, [".pi/"]);
    assert.deepEqual(pi.targets.global.config, ["~/.pi/agent/"]);
    assert.deepEqual(pi.capabilities, { skills: true, subagents: true, config: true });

    const omp = manifest.clients.omp;
    assert.deepEqual(omp.targets.project.skills, [".agents/skills/<runtimeName>/"]);
    assert.deepEqual(omp.targets.global.skills, ["~/.agents/skills/<runtimeName>/"]);
    assert.deepEqual(omp.targets.project.agents, [".omp/agents/<runtimeName>.md"]);
    assert.deepEqual(omp.targets.global.agents, ["~/.omp/agent/agents/<runtimeName>.md"]);
    assert.deepEqual(omp.targets.project.config, [".omp/"]);
    assert.deepEqual(omp.targets.global.config, ["~/.omp/agent/"]);
    assert.deepEqual(omp.capabilities, { skills: true, subagents: true, config: true });

    for (const kind of ["rules", "templates", "agents", "skills"]) {
      for (const asset of manifest.assets[kind]) {
        assert.deepEqual(
          asset.clients,
          ["codex", "antigravity", "dsh", "pi", "omp"],
          `${kind}/${asset.id} clients must be [codex, antigravity, dsh, pi, omp]`
        );
      }
    }
  });

  await test("manifest uses core command names", () => {
    const text = fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8");
    assert.match(text, /harness-project/);
    assert.match(text, /harness-change-doc/);
    assert.match(text, /harness-change-validate/);
    assert.doesNotMatch(text, /dbackup-change-/i);
    assert.doesNotMatch(text, /quick-project/i);
  });

  await test("runtime skill sources are flat after category source", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8")
    );
    for (const skill of manifest.assets.skills) {
      assert.match(skill.runtimeName, /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
      assert.doesNotMatch(skill.runtimeName, /\//);
    }
  });

  await test("show-me is a default knowledge skill that delegates to archify by name", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8")
    );
    const showMe = manifest.assets.skills.find((skill) => skill.id === "show-me");
    assert(showMe, "show-me manifest entry missing");
    assert.equal(showMe.category, "knowledge");
    assert.equal(showMe.enabledByDefault, undefined, "show-me should be default, not opt-in");
    assert.equal(fs.existsSync(path.join(packageRoot, showMe.source, "SKILL.md")), true);
    const body = fs.readFileSync(path.join(packageRoot, showMe.source, "SKILL.md"), "utf8");
    assert.match(body, /`archify`/);
    assert.match(body, /`archify` is not available/i);
    assert.match(body, /re-state or approximate\s+Archify/);
    assert.equal(
      manifest.assets.skills.find((skill) => skill.id === "archify"),
      undefined,
      "archify lives in external skills pack, not Core manifest"
    );
  });

  await test("core manifest excludes third-party skills and dead routing fields", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8")
    );
    const thirdParty = manifest.assets.skills.filter((skill) => skill.category === "third-party");
    assert.equal(thirdParty.length, 0);
    for (const externalId of [
      "archify",
      "architecture-diagram",
      "environment-profile-vault",
      "glab",
      "glab-mr-description",
      "glab-mr-discuss",
      "mermaid-diagrams",
      "pve-vm-operations",
      "redmine",
      "repomix-explorer"
    ]) {
      assert.equal(
        manifest.assets.skills.some((skill) => skill.id === externalId),
        false,
        `${externalId} must not be in Core manifest`
      );
    }
    for (const skill of manifest.assets.skills) {
      for (const deadField of ["triggers", "negativeTriggers", "requires", "priority"]) {
        assert.equal(skill[deadField], undefined, `${skill.id} must not declare ${deadField}`);
      }
    }
  });

  await test("meta skills are opt-in and default skills converge to 9 model + 7 user", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8")
    );
    const defaultSkills = manifest.assets.skills.filter((skill) => skill.enabledByDefault !== false);
    assert.equal(defaultSkills.length, 16);
    assert.equal(defaultSkills.filter((skill) => skill.audience === "model").length, 9);
    assert.equal(defaultSkills.filter((skill) => skill.audience === "user").length, 7);

    const metaSkills = manifest.assets.skills.filter((skill) => skill.category === "meta");
    assert.equal(metaSkills.length, 7);
    assert.equal(metaSkills.filter((skill) => skill.audience === "user").length, 1);
    assert.equal(metaSkills.filter((skill) => skill.audience === "model").length, 6);
    for (const skill of metaSkills) {
      assert.equal(skill.enabledByDefault, false, `${skill.id} should be opt-in`);
    }
    assert.deepEqual(
      manifest.assets.agents.map((agent) => agent.id).sort(),
      ["code-worker", "explorer", "reviewer"]
    );
  });

  await test("command registry entries resolve to package binaries", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8")
    );
    const packageJson = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"));
    assert.equal(manifest.commands.branchProtection, "harness-branch-protection");
    for (const [entry, binary] of Object.entries(manifest.commands)) {
      const target = packageJson.bin?.[binary];
      assert.equal(typeof target, "string", `${entry} -> ${binary} is missing from package.json bin`);
      assert.equal(
        fs.existsSync(path.join(packageRoot, target)),
        true,
        `${entry} -> ${binary} target ${target} is missing`
      );
    }
  });

  await test("install documentation includes templates in full projection", () => {
    const required = "--content rules,templates,skills,subagents";
    const readme = fs.readFileSync(path.join(packageRoot, "README.md"), "utf8");
    const readmeCn = fs.readFileSync(path.join(packageRoot, "README_CN.md"), "utf8");
    const agents = fs.readFileSync(path.join(packageRoot, "AGENTS.md"), "utf8");
    assert.equal(occurrences(readme, required), 8);
    assert.equal(occurrences(readmeCn, required), 8);
    assert.equal(occurrences(agents, required), 4);
  });
}

function occurrences(text, value) {
  return text.split(value).length - 1;
}
