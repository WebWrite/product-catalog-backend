import mongoose from "mongoose"

const conversationSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ["admin_seller", "buyer_seller", "buyer_admin"],
      required: true
    },

    participants: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
      }
    ],

    lastMessageAt: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: true
  }
)

conversationSchema.index({
  participants: 1,
  lastMessageAt: -1,
  _id: -1
})

conversationSchema.index({
  participants: 1,
  type: 1,
  lastMessageAt: -1,
  _id: -1
})
const Conversation = mongoose.model("Conversation", conversationSchema)

export default Conversation
