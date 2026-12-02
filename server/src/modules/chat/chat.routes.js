import { Router } from "express";
import { authenticate, requireOrganization } from "../../middleware/authenticate.js";
import { validate } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  createConversation,
  listContacts,
  listConversations,
  listMessages,
} from "./chat.controller.js";
import {
  conversationIdSchema,
  createConversationSchema,
  listMessagesQuerySchema,
} from "./chat.validator.js";

const router = Router();
router.use(authenticate, requireOrganization);
router.get("/contacts", asyncHandler(listContacts));
router.get("/conversations", asyncHandler(listConversations));
router.post(
  "/conversations",
  validate(createConversationSchema),
  asyncHandler(createConversation),
);
router.get(
  "/conversations/:conversationId/messages",
  validate(conversationIdSchema, "params"),
  validate(listMessagesQuerySchema, "query"),
  asyncHandler(listMessages),
);

export default router;
