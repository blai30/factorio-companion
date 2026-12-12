import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { buildCommand, GameError, parseResponse, SnapshotBackend } from "../src/backend.ts";
import { settingsFromEnv } from "../src/config.ts";

describe("backend", () => {
  it("embeds args in a Lua long string that can't be closed by the payload", () => {
    const args = { tag: "weird ]] text ]=] here" };
    const cmd = buildCommand("out(args)", args);
    assert.ok(cmd.startsWith("/sc local args"));
    assert.ok(cmd.includes("[==["));
    assert.ok(cmd.includes(JSON.stringify(args)));
  });

  it("strips Lua chunk-name noise from errors", () => {
    const raw = 'Cannot execute command. Error: [string "local args = helpers.json_to_table([[{"window..."]:40: Unknown surface \'x\'.\n';
    assert.throws(() => parseResponse(raw), (err: unknown) => err instanceof GameError && err.message === "Unknown surface 'x'.");
    assert.deepEqual(parseResponse('{"a": 1}\n'), { a: 1 });
  });

  it("refuses an agent folder inside the Factorio data folder", () => {
    const user = path.join(os.tmpdir(), "Factorio");
    assert.throws(() => new SnapshotBackend(settingsFromEnv({ userDataDir: user, agentHome: path.join(user, "agent") })), GameError);
  });
});
