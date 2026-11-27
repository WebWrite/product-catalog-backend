import dns from "node:dns"
dns.setServers(["8.8.8.8", "1.1.1.1"])

import "dotenv/config"
import mongoose from "mongoose"
import User from "../models/User.js"
import SellerProfile from "../models/seller.profile.model.js"

const MONGO_URI = process.env.DATABASE_URL
const CONFIRM = process.argv.includes("--confirm")
const LIMIT_ARG = process.argv.find((a) => a.startsWith("--limit="))
const LIMIT = LIMIT_ARG
  ? parseInt(LIMIT_ARG.split("=")[1].replace(/_/g, ""), 10)
  : 0
const CHUNK = 10_000

const SEED_EMAIL_DOMAIN = "seedsellers.test"
const userFilter = {
  email: { $regex: `@${SEED_EMAIL_DOMAIN.replace(".", "\\.")}$` }
}
const forEachIdChunk = async (fn) => {
  let query = User.find(userFilter).select("_id").sort({ _id: 1 }).lean()
  if (LIMIT > 0) query = query.limit(LIMIT)
  const cursor = query.cursor()
  let ids = []
  for await (const doc of cursor) {
    ids.push(doc._id)
    if (ids.length >= CHUNK) {
      await fn(ids)
      ids = []
    }
  }
  if (ids.length) await fn(ids)
}

const run = async () => {
  if (!MONGO_URI) throw new Error("Set DATABASE_URL in your .env")
  if (LIMIT_ARG && !(LIMIT > 0))
    throw new Error("--limit must be a positive number")

  await mongoose.connect(MONGO_URI)
  console.log("Connected to MongoDB")

  const totalSeeded = await User.countDocuments(userFilter)
  const targetUsers = LIMIT > 0 ? Math.min(LIMIT, totalSeeded) : totalSeeded
  let targetProfiles = 0
  await forEachIdChunk(async (ids) => {
    targetProfiles += await SellerProfile.countDocuments({ _id: { $in: ids } })
  })

  console.log(`Seeded seller users in DB: ${totalSeeded}`)
  console.log(
    `Will delete: ${targetUsers} users and ${targetProfiles} profiles`
  )

  if (!CONFIRM) {
    console.log(
      "\nDry run only. Re-run with --confirm to delete these documents."
    )
    await mongoose.disconnect()
    return
  }

  let deletedProfiles = 0
  let deletedUsers = 0
  await forEachIdChunk(async (ids) => {
    const p = await SellerProfile.deleteMany({ _id: { $in: ids } })
    const u = await User.deleteMany({ _id: { $in: ids } })
    deletedProfiles += p.deletedCount
    deletedUsers += u.deletedCount
    console.log(
      `Deleted ${deletedUsers} users / ${deletedProfiles} profiles so far...`
    )
  })

  console.log(`\nDeleted ${deletedProfiles} seller profiles`)
  console.log(`Deleted ${deletedUsers} seller users`)

  await mongoose.disconnect()
}

run().catch(async (err) => {
  console.error("Rollback failed:", err)
  await mongoose.disconnect()
  process.exit(1)
})
