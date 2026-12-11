import dns from "node:dns"
dns.setServers(["8.8.8.8", "1.1.1.1"])

import "dotenv/config"
import mongoose from "mongoose"
import Order from "../models/Order.js" // <-- adjust path if needed
import Payment from "../models/Payment.js" // <-- adjust path if needed

const MONGO_URI = process.env.DATABASE_URL
const CONFIRM = process.argv.includes("--confirm")

const SEED_ORDER_PREFIX = "seed-orders-v1-"
const SEED_SESSION_PREFIX = "cs_seed_"

const orderFilter = { idempotencyKey: { $regex: `^${SEED_ORDER_PREFIX}` } }
const paymentFilter = { sessionId: { $regex: `^${SEED_SESSION_PREFIX}` } }

const run = async () => {
  if (!MONGO_URI) throw new Error("Set MONGO_URI (or MONGODB_URI) in your .env")

  await mongoose.connect(MONGO_URI)
  console.log("Connected to MongoDB")

  const orderCount = await Order.countDocuments(orderFilter)
  const paymentCount = await Payment.countDocuments(paymentFilter)
  console.log(`Seeded orders found:   ${orderCount}`)
  console.log(`Seeded payments found: ${paymentCount}`)

  if (!CONFIRM) {
    console.log(
      "\nDry run only. Re-run with --confirm to delete these documents."
    )
    await mongoose.disconnect()
    return
  }

  const paymentResult = await Payment.deleteMany(paymentFilter)
  const orderResult = await Order.deleteMany(orderFilter)

  console.log(`\nDeleted ${paymentResult.deletedCount} payments`)
  console.log(`Deleted ${orderResult.deletedCount} orders`)

  await mongoose.disconnect()
}

run().catch(async (err) => {
  console.error("Rollback failed:", err)
  await mongoose.disconnect()
  process.exit(1)
})
