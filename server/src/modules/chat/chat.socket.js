import { Server } from "socket.io";
import { User } from "../users/user.model.js";
import { Membership } from "../memberships/membership.model.js";
import { Conversation, ChatMessage } from "./chat.model.js";
import {
  chatTypingSchema,
  sendMessageSchema,
  conversationIdSchema,
} from "./chat.validator.js";
import { requireEligibleChatPair } from "./chat.service.js";
import { HttpError } from "../../utils/http-error.js";

const memberRoom = (membershipId) => `member:${membershipId}`;
const conversationRoom = (conversationId) => `conversation:${conversationId}`;

function getStoredSession(sessionStore, sessionId) {
  return new Promise((resolve, reject) => {
    sessionStore.get(sessionId, (error, session) => {
      if (error) reject(error);
      else resolve(session);
    });
  });
}

async function activeSocketMembership(socket, sessionStore) {
  const session = await getStoredSession(sessionStore, socket.request.sessionID);
  if (!session || session.userId !== socket.data.userId) {
    throw new HttpError(401, "Authentication required");
  }
  const [user, membership] = await Promise.all([
    User.findOne({ _id: socket.data.userId, status: "active" }).select("_id"),
    Membership.findOne({
      _id: socket.data.membershipId,
      organization: socket.data.organizationId,
      status: "active",
    }).select("_id role organization"),
  ]);
  if (!user || !membership) throw new HttpError(403, "Active school membership required");
  return membership;
}

function socketFailure(error, fallback) {
  if (error instanceof HttpError) return error.message;
  console.error("Chat socket operation failed", error);
  return fallback;
}

function sendAck(ack, result) {
  if (typeof ack === "function") ack(result);
}

export function attachChatSocket(server, { config, sessionMiddleware, sessionStore }) {
  const io = new Server(server, {
    cors: {
      origin: config.clientOrigins,
      credentials: true,
      methods: ["GET", "POST"],
    },
  });
  io.engine.use(sessionMiddleware);

  io.use(async (socket, next) => {
    try {
      const session = socket.request.session;
      const organizationId = socket.handshake.auth?.organizationId;
      const origin = socket.handshake.headers.origin;
      if (origin && !config.clientOrigins.includes(origin)) {
        next(new Error("Origin is not allowed"));
        return;
      }
      if (!session?.userId || typeof organizationId !== "string" || !/^[a-f\d]{24}$/i.test(organizationId)) {
        next(new Error("Authentication required"));
        return;
      }
      const [user, membership] = await Promise.all([
        User.findOne({ _id: session.userId, status: "active" }).select("_id"),
        Membership.findOne({
          user: session.userId,
          organization: organizationId,
          status: "active",
        }).select("_id role organization"),
      ]);
      if (!user || !membership) {
        next(new Error("Active school membership required"));
        return;
      }
      socket.data.userId = user._id.toString();
      socket.data.membershipId = membership._id.toString();
      socket.data.organizationId = membership.organization.toString();
      next();
    } catch (error) {
      console.error("Chat socket authentication failed", error);
      next(new Error("Chat authentication failed"));
    }
  });

  io.on("connection", (socket) => {
    socket.join(memberRoom(socket.data.membershipId));

    socket.on("chat:join", async (payload, ack) => {
      try {
        await activeSocketMembership(socket, sessionStore);
        const parsed = conversationIdSchema.safeParse(payload);
        if (!parsed.success) {
          sendAck(ack, { success: false, message: "Invalid conversation ID" });
          return;
        }
        const conversation = await Conversation.findOne({
          _id: parsed.data.conversationId,
          organization: socket.data.organizationId,
          participants: socket.data.membershipId,
        });
        if (!conversation) {
          sendAck(ack, { success: false, message: "Conversation not found" });
          return;
        }
        const otherId = conversation.participants.find(
          (participant) => participant.toString() !== socket.data.membershipId,
        );
        const [membership, other] = await Promise.all([
          Membership.findById(socket.data.membershipId),
          Membership.findOne({
            _id: otherId,
            organization: socket.data.organizationId,
            status: "active",
          }),
        ]);
        if (!membership || !other) {
          sendAck(ack, { success: false, message: "Conversation members must be active" });
          return;
        }
        await requireEligibleChatPair(socket.data.organizationId, membership, other);
        await socket.join(conversationRoom(parsed.data.conversationId));
        sendAck(ack, { success: true });
      } catch (error) {
        sendAck(ack, {
          success: false,
          message: socketFailure(error, "Unable to join conversation"),
        });
      }
    });

    socket.on("chat:read", async (payload, ack) => {
      try {
        const membership = await activeSocketMembership(socket, sessionStore);
        const parsed = conversationIdSchema.safeParse(payload);
        if (!parsed.success) {
          sendAck(ack, { success: false, message: "Invalid conversation ID" });
          return;
        }
        const conversation = await Conversation.findOne({
          _id: parsed.data.conversationId,
          organization: socket.data.organizationId,
          participants: membership._id,
        });
        if (!conversation || !socket.rooms.has(conversationRoom(parsed.data.conversationId))) {
          sendAck(ack, { success: false, message: "Join the conversation before marking messages read" });
          return;
        }
        const otherId = conversation.participants.find(
          (participant) => participant.toString() !== membership._id.toString(),
        );
        const other = await Membership.findOne({
          _id: otherId,
          organization: socket.data.organizationId,
          status: "active",
        });
        await requireEligibleChatPair(socket.data.organizationId, membership, other);

        const readAt = new Date();
        await ChatMessage.updateMany(
          {
            organization: socket.data.organizationId,
            conversation: conversation._id,
            sender: { $ne: membership._id },
            readAt: { $exists: false },
          },
          { $set: { readAt } },
        );
        const data = {
          conversationId: conversation._id.toString(),
          readerUserId: socket.data.userId,
          readAt: readAt.toISOString(),
        };
        socket.to(conversationRoom(conversation._id.toString())).emit("chat:read", data);
        sendAck(ack, { success: true, data });
      } catch (error) {
        sendAck(ack, {
          success: false,
          message: socketFailure(error, "Unable to mark messages read"),
        });
      }
    });

    socket.on("chat:typing", async (payload, ack) => {
      try {
        const membership = await activeSocketMembership(socket, sessionStore);
        const parsed = chatTypingSchema.safeParse(payload);
        if (!parsed.success) {
          sendAck(ack, { success: false, message: "Invalid typing status" });
          return;
        }
        const conversation = await Conversation.findOne({
          _id: parsed.data.conversationId,
          organization: socket.data.organizationId,
          participants: membership._id,
        });
        if (!conversation || !socket.rooms.has(conversationRoom(parsed.data.conversationId))) {
          sendAck(ack, { success: false, message: "Join the conversation before updating typing status" });
          return;
        }
        const otherId = conversation.participants.find(
          (participant) => participant.toString() !== membership._id.toString(),
        );
        const other = await Membership.findOne({
          _id: otherId,
          organization: socket.data.organizationId,
          status: "active",
        });
        await requireEligibleChatPair(socket.data.organizationId, membership, other);

        socket.to(conversationRoom(conversation._id.toString())).emit("chat:typing", {
          conversationId: conversation._id.toString(),
          senderUserId: socket.data.userId,
          isTyping: parsed.data.isTyping,
        });
        sendAck(ack, { success: true });
      } catch (error) {
        sendAck(ack, {
          success: false,
          message: socketFailure(error, "Unable to update typing status"),
        });
      }
    });

    socket.on("chat:message", async (payload, ack) => {
      try {
        const membership = await activeSocketMembership(socket, sessionStore);
        const parsed = sendMessageSchema.safeParse(payload);
        if (!parsed.success) {
          sendAck(ack, { success: false, message: "Enter a message of up to 2,000 characters" });
          return;
        }
        const conversation = await Conversation.findOne({
          _id: parsed.data.conversationId,
          organization: socket.data.organizationId,
          participants: membership._id,
        });
        if (!conversation) {
          sendAck(ack, { success: false, message: "Conversation not found" });
          return;
        }
        if (!socket.rooms.has(conversationRoom(parsed.data.conversationId))) {
          sendAck(ack, { success: false, message: "Join the conversation before sending messages" });
          return;
        }
        const otherId = conversation.participants.find(
          (participant) => participant.toString() !== membership._id.toString(),
        );
        const other = await Membership.findOne({
          _id: otherId,
          organization: socket.data.organizationId,
          status: "active",
        });
        await requireEligibleChatPair(socket.data.organizationId, membership, other);

        const message = await ChatMessage.create({
          organization: socket.data.organizationId,
          conversation: conversation._id,
          sender: membership._id,
          content: parsed.data.content,
        });
        await Conversation.updateOne(
          {
            _id: conversation._id,
            $or: [
              { "lastMessage.createdAt": { $exists: false } },
              { "lastMessage.createdAt": { $lte: message.createdAt } },
            ],
          },
          {
            $set: {
              lastMessage: {
                sender: membership._id,
                content: message.content,
                createdAt: message.createdAt,
              },
            },
          },
        );
        await message.populate({
          path: "sender",
          select: "_id user",
          populate: { path: "user", select: "firstName lastName" },
        });
        const data = message.toObject();
        io.to(conversationRoom(conversation._id.toString())).emit("chat:message", data);
        for (const participantId of conversation.participants) {
          io.to(memberRoom(participantId.toString())).emit("chat:updated", {
            conversationId: conversation._id.toString(),
          });
        }
        sendAck(ack, { success: true, data });
      } catch (error) {
        sendAck(ack, {
          success: false,
          message: socketFailure(error, "Unable to send message"),
        });
      }
    });
  });

  return io;
}
