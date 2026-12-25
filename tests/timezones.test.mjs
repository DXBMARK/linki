import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { browserZone, TIMEZONES, zoneChoices } from "../lib/timezones.ts";

test("the time zone that is saved is always the one that is shown", () => {
  for (const zone of ["Europe/Berlin", "America/Argentina/Buenos_Aires"]) { const [first, ...rest] = zoneChoices(zone); assert.deepEqual([first.value, rest], [zone, TIMEZONES]); }
  assert.equal(zoneChoices("America/Argentina/Buenos_Aires")[0].label, "America/Argentina/Buenos Aires");
  for (const { value } of TIMEZONES) { assert.equal(zoneChoices(value), TIMEZONES); assert.doesNotThrow(() => new Intl.DateTimeFormat("en-GB", { timeZone: value })); }
  assert.equal(browserZone(), Intl.DateTimeFormat().resolvedOptions().timeZone);
});

test("a new LinkedIn account keeps the hours, days and zone of its form", () => {
  const route = readFileSync(new URL("../pages/api/accounts/index.ts", import.meta.url), "utf8");
  const [, columns, values] = /INSERT INTO accounts \(([^)]+)\) VALUES \(([^)]+)\)/.exec(route);
  for (const name of ["active_hours_start", "active_hours_end", "timezone", "working_days"]) assert.ok(columns.split(", ").includes(name), name);
  assert.equal(columns.split(", ").length, values.split(", ").length);
});
