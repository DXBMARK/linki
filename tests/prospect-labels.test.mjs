import { test } from "node:test";
import assert from "node:assert/strict";
import { lacksAddress, prospectStatus, prospectStep } from "../lib/prospect-labels.ts";

test("somebody who answered is shown as replied, with the follow-ups stopped", () => {
  const p = { state: "skipped", step_type: "delay", error_message: "Lead replied" };
  assert.deepEqual(prospectStatus(p), { label: "replied", tone: "success" });
  assert.equal(prospectStep(p), "Follow-ups stopped");
});

test("somebody without an address is shown as such, not only as skipped", () => {
  assert.equal(prospectStatus({ state: "skipped", error_message: "No email address found" }).label, "no email address");
});

test("somebody without an address is never shown as about to receive an email", () => {
  const waiting = { state: "in_progress", step_type: "email", has_email: 0 };
  assert.deepEqual(prospectStatus(waiting), { label: "no email address", tone: "warning" }); assert.equal(lacksAddress(waiting), true);
  assert.equal(prospectStatus({ ...waiting, has_email: 1 }).label, "in progress");
  assert.equal(prospectStatus({ ...waiting, step_type: "connect" }).label, "in progress", "a LinkedIn step needs no address");
  assert.equal(prospectStatus({ state: "in_progress", step_type: "email" }).label, "in progress", "unknown is not the same as missing");
});

test("a bounced address keeps its own label, and other reasons stay as they were", () => {
  assert.equal(prospectStatus({ state: "skipped", error_message: "Email bounced — invalid address" }).label, "email invalid");
  assert.equal(prospectStatus({ state: "in_progress" }).label, "in progress");
  assert.equal(prospectStatus({ state: "skipped", error_message: null }).label, "skipped");
});

test("the wait between two emails has a name, and other steps keep theirs", () => {
  assert.equal(prospectStep({ state: "in_progress", step_type: "delay" }), "Waiting");
  assert.equal(prospectStep({ state: "in_progress", step_type: "email" }), null);
});
