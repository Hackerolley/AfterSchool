import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { authenticate, authorize, requireOrganization } from "../../middleware/authenticate.js";
import { validate } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  createAssignmentDraft,
  createReportCommentDraft,
  createStudentInsights,
} from "./ai.controller.js";
import {
  aiAssignmentDraftRequestSchema,
  aiClassParamsSchema,
  aiStudentRequestSchema,
} from "./ai.validator.js";

const router = Router();
const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 12,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `${req.organization._id}:${req.membership._id}`,
  handler: (req, res) => res.status(429).json({
    success: false,
    message: "AI request limit reached. Try again later.",
  }),
});

router.use(authenticate, requireOrganization);
router.post(
  "/classes/:classId/student-insights",
  authorize("admin", "teacher"),
  validate(aiClassParamsSchema, "params"),
  validate(aiStudentRequestSchema),
  aiLimiter,
  asyncHandler(createStudentInsights),
);
router.post(
  "/classes/:classId/report-comment",
  authorize("admin", "teacher"),
  validate(aiClassParamsSchema, "params"),
  validate(aiStudentRequestSchema),
  aiLimiter,
  asyncHandler(createReportCommentDraft),
);
router.post(
  "/classes/:classId/assignment-draft",
  authorize("teacher"),
  validate(aiClassParamsSchema, "params"),
  validate(aiAssignmentDraftRequestSchema),
  aiLimiter,
  asyncHandler(createAssignmentDraft),
);

export default router;
