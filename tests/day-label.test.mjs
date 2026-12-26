// Dates and times on the Dashboard, in the campaign charts and on Email Health.
import test from "node:test"; import assert from "node:assert/strict";
for (const zone of ["Europe/London", "Asia/Dubai", "Pacific/Auckland", "America/Los_Angeles"]) test(`days and moments in ${zone}`, async () => {
  const before = process.env.TZ; process.env.TZ = zone;
  try {
    const { dayLabel, moment } = await import("../lib/day-label.ts");
    assert.deepEqual(["2026-12-05", "2026-07-31"].map(dayLabel), ["5 Dec", "31 Jul"], "a plain date stays the same day everywhere");
    // What the server stores is UTC without saying so. Read as local time it would be hours off.
    for (const stored of ["2026-12-25 21:46:22", "2026-12-25T21:46:22Z", "2026-12-25T21:46:22.000Z", "2026-12-26T01:46:22+04:00"]) assert.equal(moment(stored).getTime(), Date.UTC(2026, 11, 25, 21, 46, 22), stored);
  } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
});
test("a pause is written out", async () => { const { waitLabel } = await import("../lib/day-label.ts"); assert.deepEqual([1, 3].map(waitLabel), ["Wait 1 day", "Wait 3 days"]); });
test("one is one", async () => { const { counted } = await import("../lib/day-label.ts"); assert.deepEqual([0, 1, 2].map(n => counted(n, "emails")), ["0 emails", "1 email", "2 emails"]); });
test("how far off a planned email is, in days of the calendar", async () => {
  const { untilLabel } = await import("../lib/day-label.ts"), saturday = new Date(2026, 11, 26, 6, 20), at = (...t) => untilLabel(new Date(2026, 11, ...t), saturday);
  assert.deepEqual([at(28, 9), at(28, 21, 59), at(29, 0, 5), at(27, 9)], ["in 2 days", "in 2 days", "in 3 days", "in 1 day"]);
  assert.deepEqual([at(26, 6, 40), at(26, 11, 20), at(27, 5), at(26, 6)], ["in 1 hour", "in 5 hours", "in 23 hours", "Now"]);
});
