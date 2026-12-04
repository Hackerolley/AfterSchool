import assert from "node:assert/strict";
import test from "node:test";
import { findScheduleConflict } from "../src/modules/classes/class-schedule.js";

test("schedule conflicts detect overlapping sessions on the same day", () => {
  const conflict = findScheduleConflict(
    [{ dayOfWeek: 2, startTime: "10:00", endTime: "11:00" }],
    [{ name: "Science", timetable: [{ dayOfWeek: 2, startTime: "10:30", endTime: "11:30" }] }],
  );

  assert.equal(conflict, "Science");
});

test("schedule conflicts allow adjacent sessions and sessions on different days", () => {
  const conflict = findScheduleConflict(
    [{ dayOfWeek: 2, startTime: "10:00", endTime: "11:00" }],
    [{ name: "Science", timetable: [
      { dayOfWeek: 2, startTime: "11:00", endTime: "12:00" },
      { dayOfWeek: 3, startTime: "10:00", endTime: "11:00" },
    ] }],
  );

  assert.equal(conflict, null);
});
