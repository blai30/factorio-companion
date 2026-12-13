import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { watchSaves } from "../src/watcher.ts";

async function startWatcher(dir: string) {
  const changes: string[] = [];
  const controller = new AbortController();
  const done = watchSaves(dir, { signal: controller.signal, debounceMs: 100, onChange: (file) => changes.push(file) });
  // Give the watcher time to attach before writing.
  await sleep(50);
  return { changes, controller, done };
}

describe("watchSaves", () => {
  it("turns a burst of writes into one change", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "fc-watch-"));
    const watcher = await startWatcher(dir.path);
    for (let i = 0; i < 5; i++) {
      fs.writeFileSync(path.join(dir.path, "_autosave1.zip"), "x".repeat(i + 1));
      await sleep(20);
    }
    await sleep(400);
    watcher.controller.abort();
    await watcher.done;
    assert.deepEqual(watcher.changes, ["_autosave1.zip"]);
  });

  it("ignores files that aren't zips", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "fc-watch-"));
    const watcher = await startWatcher(dir.path);
    fs.writeFileSync(path.join(dir.path, "notes.txt"), "x");
    fs.writeFileSync(path.join(dir.path, "MyGame.zip.tmp"), "x");
    await sleep(400);
    watcher.controller.abort();
    await watcher.done;
    assert.deepEqual(watcher.changes, []);
  });

  it("stops when the signal aborts", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "fc-watch-"));
    const watcher = await startWatcher(dir.path);
    watcher.controller.abort();
    await watcher.done;
    fs.writeFileSync(path.join(dir.path, "MyGame.zip"), "x");
    await sleep(300);
    assert.deepEqual(watcher.changes, []);
  });
});
