import { z } from "zod";

const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const aiClassParamsSchema = z.object({
  classId: objectId,
}).strict();

export const aiStudentRequestSchema = z.object({
  studentMembershipId: objectId,
  month: monthSchema,
}).strict();

export const aiAssignmentDraftRequestSchema = z.object({
  prompt: z.string().trim().min(3).max(1200),
}).strict();

export const aiInsightsResponseSchema = z.object({
  summary: z.string().trim().min(1).max(500),
  strengths: z.array(z.string().trim().min(1).max(240)).min(1).max(4),
  focusAreas: z.array(z.string().trim().min(1).max(240)).min(1).max(4),
  nextSteps: z.array(z.string().trim().min(1).max(240)).min(1).max(4),
}).strict();

export const aiReportDraftResponseSchema = z.object({
  comment: z.string().trim().min(20).max(1000),
}).strict();

export const aiAssignmentDraftResponseSchema = z.object({
  title: z.string().trim().min(1).max(160),
  instructions: z.string().trim().max(4000),
  contentText: z.string().trim().min(1).max(12000),
}).strict();
