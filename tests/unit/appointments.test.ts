import { describe, expect, it } from "vitest";

import { freeSlots, localParts, parseClock, weekdayOf, weekStart, zonedTime } from "@/modules/appointments/policy";
import { actionsFor, token } from "@/modules/queue/policy";

const zone = "Asia/Kolkata";
const session = { startMinute: 540, endMinute: 660, breakStartMinute: 600, breakEndMinute: 630, slotMinutes: 30 };
const before = new Date("2030-01-01T00:00:00Z");
const times = (busy: { startsAt: Date; endsAt: Date }[] = [], now = before) =>
  freeSlots({ date: "2030-03-04", timeZone: zone, sessions: [session], busy, now }).map((s) => s.time);

describe("branch time", () => {
  it("converts to and from the branch's time zone", () => {
    const at = zonedTime("2030-03-04", 30, zone);
    expect(at.toISOString()).toBe("2030-03-03T19:00:00.000Z");
    expect(localParts(at, zone)).toEqual({ date: "2030-03-04", minute: 30 });
    // Across a change of offset.
    expect(zonedTime("2030-07-01", 720, "Europe/London").toISOString()).toBe("2030-07-01T11:00:00.000Z");
  });
  it("knows weekdays and reads clock times", () => {
    expect([weekdayOf("2030-03-04"), weekStart("2030-03-10")]).toEqual([1, "2030-03-04"]);
    expect([parseClock("09:30"), parseClock("24:00"), parseClock("9:30")]).toEqual([570, null, null]);
  });
});

describe("free times", () => {
  it("leaves out the break", () => expect(times()).toEqual(["09:00", "09:30", "10:30"]));
  it("leaves out anything overlapping leave or a booking", () => {
    expect(times([{ startsAt: zonedTime("2030-03-04", 555, zone), endsAt: zonedTime("2030-03-04", 565, zone) }])).toEqual(["09:30", "10:30"]);
  });
  it("leaves out the past", () => expect(times([], zonedTime("2030-03-04", 570, zone))).toEqual(["10:30"]));
});

describe("queue", () => {
  it("offers only the steps possible from a state", () => {
    expect(actionsFor("WAITING")).toEqual(["call", "hold", "cancel"]);
    expect(actionsFor("IN_SERVICE")).toEqual([]);
    expect(actionsFor("DONE")).toEqual([]);
  });
  it("writes tokens with their prefix", () => expect(token({ tokenPrefix: "GEN", tokenNumber: 7 })).toBe("GEN-007"));
});
