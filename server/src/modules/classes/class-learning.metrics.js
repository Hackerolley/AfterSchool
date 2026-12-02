import { Assignment, AssignmentSubmission } from "../assignments/assignment.model.js";
import { StudentAttendance } from "./student-attendance.model.js";

export function getMonthPeriod(month) {
  const selectedMonth = month || new Date().toISOString().slice(0, 7);
  const start = new Date(`${selectedMonth}-01T00:00:00.000Z`);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  const monthLabel = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(start);
  return { month: selectedMonth, start, end, monthLabel };
}

function emptyAttendance() {
  return { present: 0, late: 0, absent: 0, excused: 0 };
}

export async function getMonthlyClassMetrics(organizationId, classId, studentIds, period) {
  const metricsByStudent = new Map(studentIds.map((studentId) => [studentId.toString(), {
    attendance: emptyAttendance(),
    assignments: { total: 0, submitted: 0, reviewed: 0, averageScore: null },
  }]));
  if (!studentIds.length) return metricsByStudent;

  const [attendance, assignments] = await Promise.all([
    StudentAttendance.find({
      organization: organizationId,
      class: classId,
      student: { $in: studentIds },
      sessionDate: { $gte: period.month + "-01", $lt: period.end.toISOString().slice(0, 10) },
    }).select("student status").lean(),
    Assignment.find({
      organization: organizationId,
      class: classId,
      status: "published",
      $or: [
        { dueAt: { $gte: period.start, $lt: period.end } },
        { createdAt: { $gte: period.start, $lt: period.end } },
      ],
    }).select("_id").lean(),
  ]);
  for (const record of attendance) {
    const metrics = metricsByStudent.get(record.student.toString());
    if (metrics) metrics.attendance[record.status] += 1;
  }
  const assignmentIds = assignments.map((assignment) => assignment._id);
  for (const metrics of metricsByStudent.values()) metrics.assignments.total = assignmentIds.length;
  if (assignmentIds.length) {
    const submissions = await AssignmentSubmission.find({
      organization: organizationId,
      student: { $in: studentIds },
      assignment: { $in: assignmentIds },
      submittedAt: { $lt: period.end },
    }).select("student score").lean();
    const scoreTotals = new Map();
    for (const submission of submissions) {
      const metrics = metricsByStudent.get(submission.student.toString());
      if (!metrics) continue;
      metrics.assignments.submitted += 1;
      if (Number.isFinite(submission.score)) {
        metrics.assignments.reviewed += 1;
        const total = scoreTotals.get(submission.student.toString()) || { sum: 0, count: 0 };
        total.sum += submission.score;
        total.count += 1;
        scoreTotals.set(submission.student.toString(), total);
      }
    }
    for (const [studentId, total] of scoreTotals) {
      metricsByStudent.get(studentId).assignments.averageScore = Math.round(total.sum / total.count);
    }
  }
  return metricsByStudent;
}

export async function getMonthlyStudentMetrics(organizationId, classId, studentId, period) {
  const metrics = await getMonthlyClassMetrics(organizationId, classId, [studentId], period);
  return metrics.get(studentId.toString());
}
