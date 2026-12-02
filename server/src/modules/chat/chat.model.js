import mongoose from "mongoose";

const conversationSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    participants: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: "Membership",
      required: true,
    }],
    participantLow: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Membership",
      required: true,
    },
    participantHigh: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Membership",
      required: true,
    },
    lastMessage: {
      sender: { type: mongoose.Schema.Types.ObjectId, ref: "Membership" },
      content: { type: String, maxlength: 2000 },
      createdAt: { type: Date },
    },
  },
  { timestamps: true, strict: "throw" },
);

conversationSchema.index(
  { organization: 1, participantLow: 1, participantHigh: 1 },
  { unique: true },
);

const messageSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    conversation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      required: true,
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Membership",
      required: true,
    },
    content: { type: String, required: true, trim: true, maxlength: 2000 },
    readAt: { type: Date },
  },
  { timestamps: true, strict: "throw" },
);

messageSchema.index({ conversation: 1, createdAt: -1 });

export const Conversation = mongoose.model("Conversation", conversationSchema);
export const ChatMessage = mongoose.model("ChatMessage", messageSchema);
