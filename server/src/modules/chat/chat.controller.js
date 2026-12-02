import { Conversation, ChatMessage } from "./chat.model.js";
import { listChatContacts, requireEligibleChatPair } from "./chat.service.js";
import { Membership } from "../memberships/membership.model.js";
import { HttpError } from "../../utils/http-error.js";

function sortedParticipantIds(firstId, secondId) {
  return [firstId.toString(), secondId.toString()].sort();
}

function otherParticipant(conversation, membershipId) {
  return conversation.participants.find(
    (participant) => participant._id.toString() !== membershipId.toString(),
  );
}

function serializeConversation(conversation, membershipId) {
  const participant = otherParticipant(conversation, membershipId);
  return {
    _id: conversation._id,
    participant: participant ? {
      membershipId: participant._id,
      role: participant.role,
      user: participant.user,
    } : null,
    lastMessage: conversation.lastMessage,
    updatedAt: conversation.updatedAt,
  };
}

export async function listContacts(req, res) {
  res.json({
    success: true,
    data: await listChatContacts(req.organization._id, req.membership),
  });
}

export async function listConversations(req, res) {
  const [conversations, contacts] = await Promise.all([
    Conversation.find({
      organization: req.organization._id,
      participants: req.membership._id,
    })
      .sort({ updatedAt: -1 })
      .populate({
        path: "participants",
        select: "_id role user",
        populate: { path: "user", match: { status: "active" }, select: "firstName lastName avatarUrl" },
      }),
    listChatContacts(req.organization._id, req.membership),
  ]);
  const eligibleContactIds = new Set(contacts.map((contact) => contact.membershipId.toString()));
  const eligibleConversations = conversations.filter((conversation) => eligibleContactIds.has(
    otherParticipant(conversation, req.membership._id)?._id.toString(),
  ));
  const unreadCounts = await ChatMessage.aggregate([
    {
      $match: {
        organization: req.organization._id,
        conversation: { $in: eligibleConversations.map((conversation) => conversation._id) },
        sender: { $ne: req.membership._id },
        readAt: { $exists: false },
      },
    },
    { $group: { _id: "$conversation", count: { $sum: 1 } } },
  ]);
  const unreadCountByConversation = new Map(
    unreadCounts.map(({ _id, count }) => [_id.toString(), count]),
  );
  res.json({
    success: true,
    data: eligibleConversations.map((conversation) => ({
      ...serializeConversation(conversation, req.membership._id),
      unreadCount: unreadCountByConversation.get(conversation._id.toString()) || 0,
    })),
  });
}

export async function createConversation(req, res) {
  const [recipient, contacts] = await Promise.all([
    Membership.findOne({
      _id: req.body.participantMembershipId,
      organization: req.organization._id,
      status: "active",
    }),
    listChatContacts(req.organization._id, req.membership),
  ]);
  if (!recipient || !contacts.some(
    (contact) => contact.membershipId.toString() === req.body.participantMembershipId,
  )) {
    throw new HttpError(403, "You cannot start a conversation with this member");
  }
  await requireEligibleChatPair(req.organization._id, req.membership, recipient);

  const [participantLow, participantHigh] = sortedParticipantIds(
    req.membership._id,
    recipient._id,
  );
  const filter = {
    organization: req.organization._id,
    participantLow,
    participantHigh,
  };
  let conversation;
  try {
    conversation = await Conversation.findOneAndUpdate(
      filter,
      {
        $setOnInsert: {
          organization: req.organization._id,
          participants: [participantLow, participantHigh],
          participantLow,
          participantHigh,
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    if (error?.code !== 11000) throw error;
    conversation = await Conversation.findOne(filter);
    if (!conversation) throw error;
  }
  await conversation.populate({
    path: "participants",
    select: "_id role user",
    populate: { path: "user", select: "firstName lastName avatarUrl" },
  });
  res.status(201).json({
    success: true,
    data: serializeConversation(conversation, req.membership._id),
  });
}

export async function listMessages(req, res) {
  const conversation = await Conversation.findOne({
    _id: req.params.conversationId,
    organization: req.organization._id,
    participants: req.membership._id,
  });
  if (!conversation) throw new HttpError(404, "Conversation not found");
  const otherId = conversation.participants.find(
    (participantId) => participantId.toString() !== req.membership._id.toString(),
  );
  const recipient = await Membership.findOne({
    _id: otherId,
    organization: req.organization._id,
    status: "active",
  });
  await requireEligibleChatPair(req.organization._id, req.membership, recipient);

  const messages = await ChatMessage.find({
    organization: req.organization._id,
    conversation: conversation._id,
  })
    .sort({ createdAt: -1 })
    .limit(req.validatedQuery.limit)
    .populate({
      path: "sender",
      select: "_id user",
      populate: { path: "user", select: "firstName lastName" },
    });
  res.json({ success: true, data: messages.reverse() });
}
