import mongoose from "mongoose"

const attachmentSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ["image", "pdf"],
      required: true
    },
    url: {
      type: String,
      required: true,
      trim: true
    },
    publicId: {
      type: String,
      required: true
    }
  },
  { _id: false }
)

const messageSchema = new mongoose.Schema(
  {
    roomId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      required: true
    },

    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },

    recipientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },

    text: {
      type: String,
      trim: true,
      maxlength: 5000,
      default: null
    },

    attachment: {
      type: attachmentSchema,
      default: null
    },

    seen: {
      type: Boolean,
      default: false
    }
  },
  {
    timestamps: true
  }
)

messageSchema.index({ roomId: 1, createdAt: -1, _id: -1 })

messageSchema.index(
  { recipientId: 1, seen: 1, roomId: 1 },
  { partialFilterExpression: { seen: false } }
)

messageSchema.index(
  { recipientId: 1, roomId: 1 },
  { partialFilterExpression: { seen: false } }
)
const Message = mongoose.model("Message", messageSchema)

export default Message
