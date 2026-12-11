import dns from "node:dns"
dns.setServers(["8.8.8.8", "1.1.1.1"])

import "dotenv/config"
import mongoose from "mongoose"
import ActivityLog from "../models/AcitivtyLog.js"

const MONGO_URI = process.env.DATABASE_URL
const CONFIRM = process.argv.includes("--confirm")
const LIMIT_ARG = process.argv.find((a) => a.startsWith("--limit="))
const LIMIT = LIMIT_ARG
  ? parseInt(LIMIT_ARG.split("=")[1].replace(/_/g, ""), 10)
  : 0
const CHUNK = 10_000

const SEED_REQUEST_PREFIX = "seed-v1-"
const logFilter = { requestId: { $regex: `^${SEED_REQUEST_PREFIX}` } }

const forEachIdChunk = async (fn) => {
  let query = ActivityLog.find(logFilter).select("_id").sort({ _id: 1 }).lean()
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

  const totalSeeded = await ActivityLog.countDocuments(logFilter)
  const target = LIMIT > 0 ? Math.min(LIMIT, totalSeeded) : totalSeeded
  console.log(`Seeded activity logs in DB: ${totalSeeded}`)
  console.log(`Will delete: ${target}`)

  if (!CONFIRM) {
    console.log("\nDry run only. Re-run with --confirm to delete these logs.")
    await mongoose.disconnect()
    return
  }

  let deleted = 0
  await forEachIdChunk(async (ids) => {
    const res = await ActivityLog.deleteMany({ _id: { $in: ids } })
    deleted += res.deletedCount
    console.log(`Deleted ${deleted} logs so far...`)
  })

  console.log(`\nDeleted ${deleted} seeded activity logs`)
  await mongoose.disconnect()
}

run().catch(async (err) => {
  console.error("Rollback failed:", err)
  await mongoose.disconnect()
  process.exit(1)
})
