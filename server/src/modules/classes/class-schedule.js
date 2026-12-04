export function findScheduleConflict(timetable, otherClasses) {
  for (const slot of timetable) {
    for (const otherClass of otherClasses) {
      const conflictingSlot = (otherClass.timetable || []).find((otherSlot) =>
        slot.dayOfWeek === otherSlot.dayOfWeek
        && slot.startTime < otherSlot.endTime
        && otherSlot.startTime < slot.endTime
      );
      if (conflictingSlot) return otherClass.name || "another class";
    }
  }
  return null;
}
