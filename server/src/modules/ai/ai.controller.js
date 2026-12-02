import { Enrollment } from "../enrollments/enrollment.model.js";
import { StudentProgress } from "../classes/student-progress.model.js";
import { getVisibleClass } from "../classes/class.controller.js";
import { getMonthPeriod, getMonthlyStudentMetrics } from "../classes/class-learning.metrics.js";
import { HttpError } from "../../utils/http-error.js";
import { generateGeminiJson } from "./ai.service.js";
import {
  aiAssignmentDraftResponseSchema,
  aiInsightsResponseSchema,
  aiReportDraftResponseSchema,
} from "./ai.validator.js";

const insightsResponseSchema = {
  type: "OBJECT",
  properties: {
    summary: { type: "STRING" },
    strengths: { type: "ARRAY", items: { type: "STRING" } },
    focusAreas: { type: "ARRAY", items: { type: "STRING" } },
    nextSteps: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["summary", "strengths", "focusAreas", "nextSteps"],
};

const reportResponseSchema = {
  type: "OBJECT",
  properties: { comment: { type: "STRING" } },
  required: ["comment"],
};

const assignmentResponseSchema = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    instructions: { type: "STRING" },
    contentText: { type: "STRING" },
  },
  required: ["title", "instructions", "contentText"],
};

async function getActiveClass(req) {
  const schoolClass = await getVisibleClass(req);
  if (schoolClass.status !== "active") throw new HttpError(404, "Active class not found");
  return schoolClass;
}

async function getStudentAcademicContext(req, schoolClass) {
  const { studentMembershipId, month } = req.body;
  const enrollment = await Enrollment.exists({
    organization: req.organization._id,
    class: schoolClass._id,
    student: studentMembershipId,
    status: "active",
  });
  if (!enrollment) throw new HttpError(404, "Active student enrollment not found");

  const period = getMonthPeriod(month);
  const [progress, metrics] = await Promise.all([
    StudentProgress.findOne({
      organization: req.organization._id,
      class: schoolClass._id,
      student: studentMembershipId,
      month: period.month,
    }).select("currentTopic nextTopic rating grade").lean(),
    getMonthlyStudentMetrics(req.organization._id, schoolClass._id, studentMembershipId, period),
  ]);
  const attendanceCount = Object.values(metrics.attendance).reduce((total, count) => total + count, 0);
  if (!progress && attendanceCount === 0 && metrics.assignments.total === 0) {
    throw new HttpError(400, "There is not enough monthly progress data to create an AI draft.");
  }

  return {
    month: period.monthLabel,
    progress: progress ? {
      currentTopic: progress.currentTopic,
      nextTopic: progress.nextTopic,
      rating: progress.rating,
      grade: progress.grade ?? null,
    } : null,
    attendance: metrics.attendance,
    assignments: metrics.assignments,
  };
}

export async function createStudentInsights(req, res) {
  const schoolClass = await getActiveClass(req);
  const context = await getStudentAcademicContext(req, schoolClass);
  const data = await generateGeminiJson({
    config: req.app.locals.config,
    systemInstruction: [
      "You are an educational writing assistant for a teacher.",
      "Use only the supplied academic metrics. Do not invent facts, diagnose, infer protected traits, or recommend high-stakes decisions.",
      "Acknowledge limited or missing data. Keep language constructive, specific, and suitable for teacher review.",
      "Do not identify the student; no name or personal identifier is provided.",
    ].join(" "),
    prompt: `Create progress insights for this monthly academic data:\n${JSON.stringify(context)}`,
    responseSchema: insightsResponseSchema,
    outputSchema: aiInsightsResponseSchema,
  });
  res.json({ success: true, data });
}

export async function createReportCommentDraft(req, res) {
  const schoolClass = await getActiveClass(req);
  const context = await getStudentAcademicContext(req, schoolClass);
  const data = await generateGeminiJson({
    config: req.app.locals.config,
    systemInstruction: [
      "You are an educational writing assistant helping a teacher draft a monthly student report comment.",
      "Use only the supplied academic metrics. Do not invent facts, diagnose, infer protected traits, or recommend high-stakes decisions.",
      "Write a supportive, clear comment grounded in the data, about 60 to 100 words. Acknowledge limited data and do not include a name.",
      "The result is a draft for teacher review, not an assessment or decision.",
    ].join(" "),
    prompt: `Draft a monthly report comment from this academic data:\n${JSON.stringify(context)}`,
    responseSchema: reportResponseSchema,
    outputSchema: aiReportDraftResponseSchema,
  });
  res.json({ success: true, data });
}

export async function createAssignmentDraft(req, res) {
  const schoolClass = await getActiveClass(req);
  const data = await generateGeminiJson({
    config: req.app.locals.config,
    systemInstruction: [
      "You are an educational writing assistant drafting classroom assignment material for a teacher.",
      "Follow the teacher's request and the supplied subject/class context. Keep it age-appropriate, clear, and ready for teacher review.",
      "Do not claim to know facts or curriculum standards that were not supplied. Return student-facing content without an answer key unless explicitly requested.",
    ].join(" "),
    prompt: JSON.stringify({
      course: schoolClass.course?.name || "General studies",
      teacherRequest: req.body.prompt,
    }),
    responseSchema: assignmentResponseSchema,
    outputSchema: aiAssignmentDraftResponseSchema,
  });
  res.json({ success: true, data });
}
