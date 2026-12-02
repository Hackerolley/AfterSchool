import { z } from "zod";

const membershipId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid membership ID");

export const createConversationSchema = z.object({
  participantMembershipId: membershipId,
}).strict();

export const conversationIdSchema = z.object({
  conversationId: membershipId,
}).strict();

export const chatTypingSchema = z.object({
  conversationId: membershipId,
  isTyping: z.boolean(),
}).strict();

export const sendMessageSchema = z.object({
  conversationId: membershipId,
  content: z.string().trim().min(1).max(2000),
}).strict();

export const listMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();
