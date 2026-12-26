// What the version in this browser means: whether Linki can read with it, and whether a newer one exists, asked separately.
import test from "node:test";
import assert from "node:assert/strict";
import { EXTENSION_MINIMUM, EXTENSION_PROTOCOL, canRead, compareVersions, extensionState } from "../lib/extension-version.ts";
const release = (latest, minimum = "1.4.2") => ({ latest, minimum, protocol: EXTENSION_PROTOCOL, host: "linki.example.com", file: "x.zip", sha256: "0" });
const seen = (version, more = {}) => ({ version, protocol: EXTENSION_PROTOCOL, on: true, ...more });

test("versions are compared as numbers, part by part", () => {
  for (const [a, b, order] of [["1.4.0", "1.4.2", -1], ["1.4.2", "1.4.0", 1], ["1.4.2", "1.4.2", 0], ["1.10.0", "1.9.9", 1], ["1.4", "1.4.0", 0], ["1.4.2", "1.4.2.1", -1], ["2.0.0", "1.99.99", 1]]) assert.equal(compareVersions(a, b), order, `${a} and ${b}`);
  for (const bad of ["", "1", "1.4.2-beta", "v1.4.2", "1..2", "1.4.x", "1.2.3.4.5", "<b>"]) assert.equal(compareVersions(bad, "1.4.2"), null, bad);
});
test("1.4.0 against 1.4.2: the same protocol does not make it the latest", () => {
  assert.equal(extensionState(seen("1.4.0", { on: undefined }), release("1.4.2")), "required");
  assert.equal(extensionState(seen("1.4.0"), release("1.4.2", "1.3.0")), "available", "where the older one still works it is an update, never up to date");
  assert.equal(extensionState(seen("1.4.2"), release("1.4.2")), "current");
  assert.equal(extensionState(seen("1.4.2"), release("1.5.0")), "available");
  assert.equal(canRead(seen("1.4.0")), false); assert.equal(canRead(seen("1.4.2")), true); assert.equal(EXTENSION_MINIMUM, "1.4.2");
});
test("every other state", () => {
  assert.equal(extensionState(undefined, release("1.5.0")), "looking"); assert.equal(extensionState(null, release("1.5.0")), "missing");
  assert.equal(extensionState(seen("1.5.0", { on: false }), release("1.5.0")), "disabled");
  assert.equal(extensionState(seen("1.5.0"), null), "unchecked", "no answer about updates is said, not passed off as up to date");
  assert.equal(extensionState(seen("1.4.0"), null), "required", "too old is known without asking");
  assert.equal(extensionState(seen("1.5.0"), undefined), "looking");
  for (const protocol of [1, 3, undefined, "2"]) { assert.equal(extensionState(seen("1.6.0", { protocol }), release("1.5.0")), "incompatible"); assert.equal(canRead(seen("1.6.0", { protocol })), false); }
  assert.equal(extensionState(seen("nonsense"), release("1.5.0")), "incompatible"); assert.equal(canRead(seen("nonsense")), false);
  assert.equal(extensionState(seen("1.6.0"), release("1.5.0")), "current", "a newer one that speaks the same protocol works");
});
