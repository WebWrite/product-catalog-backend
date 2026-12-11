import dns from "node:dns"
dns.setServers(["8.8.8.8", "1.1.1.1"])

import "dotenv/config"
import mongoose from "mongoose"
import User from "../models/User.js" // <-- adjust path if needed

const MONGO_URI = process.env.DATABASE_URL
const CONFIRM = process.argv.includes("--confirm")

const SEED_EMAIL_DOMAIN = "seedusers.test"
const userFilter = {
  email: { $regex: `@${SEED_EMAIL_DOMAIN.replace(".", "\\.")}$` }
}

const run = async () => {
  if (!MONGO_URI) throw new Error("Set DATABASE_URL in your .env")

  await mongoose.connect(MONGO_URI)
  console.log("Connected to MongoDB")

  const count = await User.countDocuments(userFilter)
  console.log(`Seeded users found: ${count}`)

  if (!CONFIRM) {
    console.log("\nDry run only. Re-run with --confirm to delete these users.")
    await mongoose.disconnect()
    return
  }

  const result = await User.deleteMany(userFilter)
  console.log(`\nDeleted ${result.deletedCount} seeded users`)

  await mongoose.disconnect()
}

run().catch(async (err) => {
  console.error("Rollback failed:", err)
  await mongoose.disconnect()
  process.exit(1)
})
