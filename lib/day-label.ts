/** "2026-12-05" as "5 Dec". The day is a plain date, so no time zone may move it. */
export const dayLabel = (day: string) => new Date(day + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** A moment as the server stores it, "2026-12-05 09:30:00" in UTC, or an ISO time. Shown in the reader's own time zone. */
export const moment = (stored: string) => new Date(/Z|[+-]\d\d:?\d\d$/.test(stored) ? stored : stored.replace(" ", "T") + "Z");

/** The pause before a step: "Wait 1 day", "Wait 3 days". */
export const waitLabel = (days: number) => `Wait ${days} ${days === 1 ? "day" : "days"}`;

/** "1 email", "0 emails": a figure with its unit, given in the plural. */
export const counted = (n: number, units: string) => `${n} ${n === 1 ? units.replace(/s$/, "") : units}`;
