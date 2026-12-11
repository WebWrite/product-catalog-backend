import "dotenv/config"
import mongoose from "mongoose"
import User from "../models/User.js"
import Conversation from "../models/Conversation.js"

const SELLER_ID = "6ae4731c5d463e88e3b8057f"

const USER_START = 100
const USER_COUNT = 5000

// false = dry run
// true = actually delete
const CONFIRM_DELETE = true

const deleteChatSeed = async () => {
  try {
    if (!mongoose.isValidObjectId(SELLER_ID)) {
      throw new Error("Invalid seller ID")
    }

    await mongoose.connect(
      "mongodb+srv://mohsinnaveed196_db_user:EqW7D7t57t1PrSRS@cluster0.9qf5h1i.mongodb.net/marketplace?retryWrites=true&w=majority&appName=Cluster0"
    )

    const sellerId = new mongoose.Types.ObjectId(SELLER_ID)

    // Generate exact seeded email addresses.
    const seededEmails = Array.from(
      { length: USER_COUNT },
      (_, index) => `user${USER_START + index}@gmail.com`
    )

    // Find seeded users.
    const seededUsers = await User.find({
      email: { $in: seededEmails }
    })
      .select("_id name email role")
      .lean()

    console.log(`Seeded users found: ${seededUsers.length}`)

    if (!seededUsers.length) {
      console.log("No seeded users found. Nothing to delete.")
      return
    }

    // Validate matched users.
    const invalidUsers = seededUsers.filter((user) => {
      const match = user.email.match(/^user(\d+)@gmail\.com$/)

      if (!match) return true

      const number = Number(match[1])

      return (
        number < USER_START ||
        number >= USER_START + USER_COUNT ||
        user.name !== `user${number}` ||
        user.role !== "customer"
      )
    })

    if (invalidUsers.length) {
      console.error("Unexpected users found:")
      console.table(invalidUsers.slice(0, 10))

      throw new Error("Safety validation failed. Aborting cleanup.")
    }

    const userIds = seededUsers.map((user) => user._id)

    // Find conversations belonging to the seeded users and seller.
    const seededConversations = await Conversation.find({
      $and: [
        { type: "buyer_seller" },
        { participants: sellerId },
        { participants: { $in: userIds } }
      ],
      createdAt: {
        $gte: new Date("2026-09-30T00:00:00.000Z"),
        $lt: new Date("2026-10-04T00:00:00.000Z")
      },
      lastMessageAt: {
        $gte: new Date("2026-10-01T00:00:00.000Z"),
        $lt: new Date("2026-10-05T00:00:00.000Z")
      },
      $expr: {
        $eq: [{ $size: "$participants" }, 2]
      }
    })
      .select("_id participants createdAt lastMessageAt")
      .lean()

    console.log(`Seeded conversations found: ${seededConversations.length}`)

    // Display summary.
    console.log("\nCleanup summary:")
    console.log("-------------------------")
    console.log(`Users: ${seededUsers.length}`)
    console.log(`Conversations: ${seededConversations.length}`)
    console.log("-------------------------")

    if (!CONFIRM_DELETE) {
      console.log("\nDRY RUN: Nothing was deleted.")
      console.log("Change CONFIRM_DELETE to true to perform deletion.")
      return
    }

    // Delete conversations first.
    const conversationIds = seededConversations.map(
      (conversation) => conversation._id
    )

    let deletedConversations = 0

    if (conversationIds.length) {
      const conversationResult = await Conversation.deleteMany({
        _id: { $in: conversationIds }
      })

      deletedConversations = conversationResult.deletedCount
    }

    console.log(`Conversations deleted: ${deletedConversations}`)

    // Delete seeded users.
    const userResult = await User.deleteMany({
      _id: { $in: userIds }
    })

    console.log(`Users deleted: ${userResult.deletedCount}`)

    console.log("\nChat seed cleanup completed successfully.")
  } catch (error) {
    console.error("Chat seed cleanup failed:", error.message)
    process.exitCode = 1
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect()
    }
  }
}

deleteChatSeed()
