import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { snapshotTarget } from "../lib/project/backup.js";

function fixture(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "harness-backup-test-"));
  const previous = process.env.HOME;
  process.env.HOME = root;
  try {
    fn(root);
  } finally {
    if (previous === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previous;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
}

export async function run(test) {
  await test("external snapshots preserve sources, links, modes and unique mappings", () =>
    fixture((root) => {
      const directory = path.join(root, "discovery", "skill");
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, "SKILL.md"), "old", { mode: 0o640 });
      fs.symlinkSync("missing", path.join(directory, "link"));

      const first = snapshotTarget(directory);
      const second = snapshotTarget(directory);
      assert.notEqual(first.saved, second.saved);
      assert.equal(fs.readFileSync(path.join(directory, "SKILL.md"), "utf8"), "old");
      assert.equal(fs.readlinkSync(path.join(first.saved, "link")), "missing");
      assert.equal(fs.statSync(path.join(first.saved, "SKILL.md")).mode & 0o777, 0o640);
      assert.equal(fs.statSync(path.dirname(first.saved)).mode & 0o777, 0o700);
      assert.equal(fs.statSync(first.manifest).mode & 0o777, 0o600);
      assert.equal(JSON.parse(fs.readFileSync(first.manifest, "utf8")).original, directory);
      assert(!first.saved.startsWith(path.join(root, "discovery")));
      assert.deepEqual(fs.readdirSync(path.dirname(directory)), ["skill"]);
    }));

  await test("snapshotTarget with move: false preserves source while archiving copy for recovery", () =>
    fixture((root) => {
      const file = path.join(root, "retired", "old-role.toml");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "name = \"old\"\n", { mode: 0o640 });

      const snapshot = snapshotTarget(file, { move: false });
      assert.equal(fs.existsSync(file), true);
      assert.equal(fs.readFileSync(file, "utf8"), "name = \"old\"\n");
      assert.equal(fs.readFileSync(snapshot.saved, "utf8"), "name = \"old\"\n");
      assert.equal(JSON.parse(fs.readFileSync(snapshot.manifest, "utf8")).original, file);
    }));

  await test("failed snapshot leaves original and no partial archive", () =>
    fixture((root) => {
      const target = path.join(root, "source");
      fs.writeFileSync(target, "old");
      const original = fs.cpSync;
      fs.cpSync = () => {
        throw new Error("copy failure");
      };
      try {
        assert.throws(() => snapshotTarget(target), /copy failure/);
      } finally {
        fs.cpSync = original;
      }
      assert.equal(fs.readFileSync(target, "utf8"), "old");
      assert.deepEqual(fs.readdirSync(path.join(root, "backup", "agent-harness-core")), []);
    }));
}
