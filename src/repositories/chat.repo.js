import User from "../models/User.js"
import Message from "../models/Message.js"
import Conversation from "../models/Conversation.js"
import mongoose from "mongoose"
import AppError from "../utils/AppError.js"
import { HTTP_STATUS } from "../constants/statusCodes.js"

class ChatRepository {
  static findSellerById(sellerId) {
    return User.findOne({ _id: sellerId, role: "seller" })
      .select("_id role")
      .lean()
  }

  static findConversationById(roomId) {
    return Conversation.findById(roomId).select("_id type participants").lean()
  }

  static async findOrCreateConversation({ type, participantIds }) {
    let conversation = await Conversation.findOne({
      type,
      participants: { $all: participantIds }
    })

    if (!conversation) {
      conversation = await Conversation.create({
        type,
        participants: participantIds
      })
    }

    return conversation
  }

  static async getMessages(roomId, { limit = 50, before = null } = {}) {
    const filter = { roomId }

    if (before) {
      const cursorMessage = await Message.findOne({
        _id: before,
        roomId
      })
        .select("createdAt")
        .lean()

      if (!cursorMessage) {
        throw new AppError("Invalid message cursor", HTTP_STATUS.BAD_REQUEST)
      }

      filter.$or = [
        { createdAt: { $lt: cursorMessage.createdAt } },
        {
          createdAt: cursorMessage.createdAt,
          _id: { $lt: cursorMessage._id }
        }
      ]
    }

    const results = await Message.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean()

    const hasMore = results.length > limit
    const messages = results.slice(0, limit).reverse()

    return {
      messages,
      hasMore,
      nextCursor: hasMore ? messages[0]._id.toString() : null
    }
  }

  static async getUserConversations(
    userId,
    {
      lastMessageAt,
      lastId,
      limit = 20,
      types = null,
      otherRoles = null,
      search = null
    } = {}
  ) {
    const userObjectId = new mongoose.Types.ObjectId(userId)

    const and = [{ participants: userObjectId }]

    if (search) {
      const searchFilter = []
      if (otherRoles?.length) {
        searchFilter.push({ in: { path: "role", value: otherRoles } })
      }

      const compound = {
        must: [{ autocomplete: { query: search, path: "name" } }],
        mustNot: [{ equals: { path: "_id", value: userObjectId } }]
      }
      if (searchFilter.length) compound.filter = searchFilter

      const matched = await User.aggregate([
        { $search: { index: "customer_user_search", compound } },
        { $limit: 500 },
        { $project: { _id: 1 } }
      ])

      if (!matched.length) {
        return { conversations: [], hasMore: false, nextCursor: null }
      }

      and.push({ participants: { $in: matched.map((u) => u._id) } })
    }

    const filter = { $and: and }

    if (types?.length) {
      filter.type = types.length === 1 ? types[0] : { $in: types }
    }

    if (lastMessageAt && lastId) {
      filter.$or = [
        { lastMessageAt: { $lt: new Date(lastMessageAt) } },
        {
          lastMessageAt: new Date(lastMessageAt),
          _id: { $lt: new mongoose.Types.ObjectId(lastId) }
        }
      ]
    }

    const conversations = await Conversation.find(filter)
      .sort({ lastMessageAt: -1, _id: -1 })
      .limit(limit + 1)
      .populate("participants", "name role")
      .lean()

    const hasMore = conversations.length > limit
    const paginatedConversations = conversations.slice(0, limit)

    const roomIds = paginatedConversations.map(({ _id }) => _id)

    const unreadCounts = await Message.aggregate([
      {
        $match: {
          recipientId: new mongoose.Types.ObjectId(userId),
          seen: false,
          roomId: { $in: roomIds }
        }
      },
      {
        $group: {
          _id: "$roomId",
          unreadCount: { $sum: 1 }
        }
      }
    ])

    const unreadCountMap = new Map(
      unreadCounts.map((item) => [item._id.toString(), item.unreadCount])
    )

    const data = paginatedConversations.map((conversation) => {
      const otherParticipant = conversation.participants.find(
        (participant) => participant._id.toString() !== userId.toString()
      )

      return {
        roomId: conversation._id,
        lastMessageAt: conversation.lastMessageAt,
        otherParticipant: otherParticipant
          ? {
              name: otherParticipant.name,
              role: otherParticipant.role
            }
          : null,
        unreadCount: unreadCountMap.get(conversation._id.toString()) || 0
      }
    })

    const lastConversation = paginatedConversations.at(-1)

    return {
      conversations: data,
      hasMore,
      nextCursor:
        hasMore && lastConversation
          ? {
              lastMessageAt: lastConversation.lastMessageAt,
              lastId: lastConversation._id
            }
          : null
    }
  }

  static markMessagesAsSeen(roomId, userId) {
    return Message.updateMany(
      {
        roomId,
        recipientId: userId,
        seen: false
      },
      {
        $set: { seen: true }
      }
    )
  }

  static findConversationByParticipants(type, participantIds) {
    return Conversation.findOne({
      type,
      participants: { $all: participantIds }
    })
      .select("_id type participants")
      .lean()
  }

  static async createMessage(messageData) {
    const message = await Message.create(messageData)

    await Conversation.updateOne(
      { _id: message.roomId },
      {
        $max: { lastMessageAt: message.createdAt }
      }
    )

    return message
  }

  static markMessageAsSeen(messageId, userId) {
    return Message.findOneAndUpdate(
      {
        _id: messageId,
        recipientId: userId,
        seen: false
      },
      {
        $set: { seen: true }
      },
      { returnDocument: "after" }
    )
      .select("_id roomId")
      .lean()
  }

  static getTotalUnreadCount(userId) {
    return Message.countDocuments({
      recipientId: userId,
      seen: false
    })
  }
  static findAdmin() {
    return User.findOne({ role: "admin" }).select("_id role").lean()
  }

  static findUserById(userId) {
    return User.findById(userId).select("_id role").lean()
  }
}

export default ChatRepository
