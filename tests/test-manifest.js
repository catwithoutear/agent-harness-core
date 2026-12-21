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
      clients: 2,
      rules: 2,
      skills: 53,
      agents: 2,
      templates: 12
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

    for (const retiredClient of ["claude", "opencode", "zcode", "omp"]) {
      const result = validateManifest(
        { ...source, clients: { ...source.clients, [retiredClient]: source.clients.codex } },
        { packageRoot }
      );
      assert.equal(result.ok, false, `${retiredClient} must be rejected`);
      assert(result.errors.some((error) => error.includes(`unsupported client: ${retiredClient}`)));
    }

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
  });

  await test("manifest and package versions agree", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"));
    assert.equal(manifest.version, pkg.version, "harness.manifest.json version must match package.json");
    assert.equal(manifest.version, "3.0.0");
  });

  await test("the DSH host plugin integration is removed", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8"));
    assert.equal(manifest.integrations, undefined, "integrations.dsh must not survive the plugin removal");
    const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"));
    assert.equal(pkg.main, undefined, "package main entry pointed at the removed plugin");
    assert.equal(pkg.dsh, undefined, "package dsh bundle wiring pointed at the removed plugin");
    assert.equal(fs.existsSync(path.join(packageRoot, "lib", "dsh")), false, "lib/dsh must be deleted");
  });

  await test("Codex and Antigravity descriptors declare only active targets and capabilities", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8")
    );
    assert.deepEqual(Object.keys(manifest.clients).sort(), ["antigravity", "codex"]);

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

    for (const kind of ["rules", "templates", "agents", "skills"]) {
      for (const asset of manifest.assets[kind]) {
        assert.deepEqual(asset.clients, ["codex", "antigravity"], `${kind}/${asset.id} clients must be [codex, antigravity]`);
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

  await test("show-me is a default knowledge skill that routes to archify", () => {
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
    const archify = manifest.assets.skills.find((skill) => skill.id === "archify");
    assert(archify, "archify should exist for show-me routing");
    assert.equal(archify.category, "third-party");
    assert.equal(archify.enabledByDefault, false, "archify must stay opt-in");
  });

  await test("third-party skills are optional manifest assets", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8")
    );
    const thirdParty = manifest.assets.skills.filter((skill) => skill.category === "third-party");
    assert.equal(thirdParty.length, 26);
    for (const skill of thirdParty) {
      assert.equal(skill.enabledByDefault, false, `${skill.id} should be opt-in`);
      assert.match(skill.source, /^skills\/third-party\//);
    }
    assert(thirdParty.some((skill) => skill.id === "glab"));
    assert(thirdParty.some((skill) => skill.id === "glab-mr-description"));
    assert(thirdParty.some((skill) => skill.id === "redmine"));
    assert(thirdParty.some((skill) => skill.id === "repomix-explorer"));
    assert(thirdParty.some((skill) => skill.id === "mermaid-diagrams"));
    assert(thirdParty.some((skill) => skill.id === "environment-profile-vault"));
    assert(thirdParty.some((skill) => skill.id === "archify"));
    assert(thirdParty.some((skill) => skill.id === "architecture-diagram"));
    const pveVmOperations = thirdParty.find((skill) => skill.id === "pve-vm-operations");
    assert(pveVmOperations);
    assert(
      pveVmOperations.requires.some((requirement) =>
        requirement.includes("environment-profile-vault")
      )
    );
    assert(!manifest.assets.skills.some((skill) => skill.id === "pretty-mermaid"));
  });

  await test("meta skills are opt-in manifest assets", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(packageRoot, "harness.manifest.json"), "utf8")
    );
    const metaSkills = manifest.assets.skills.filter((skill) => skill.category === "meta");
    assert.equal(metaSkills.length, 7);
    for (const skill of metaSkills) {
      assert.equal(skill.enabledByDefault, false, `${skill.id} should be opt-in`);
    }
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
    assert.equal(occurrences(readme, required), 9);
    assert.equal(occurrences(readmeCn, required), 9);
    assert.equal(occurrences(agents, required), 4);
  });
}

function occurrences(text, value) {
  return text.split(value).length - 1;
}
