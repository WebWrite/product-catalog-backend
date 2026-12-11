import dns from "node:dns"
dns.setServers(["8.8.8.8", "1.1.1.1"])

import { randomUUID } from "node:crypto"
import "dotenv/config"
import mongoose from "mongoose"
import ActivityLog from "../models/AcitivtyLog.js"

const MONGO_URI = process.env.DATABASE_URL
const TOTAL =
  parseInt(
    process.argv.find((a) => /^\d+$/.test(a)),
    10
  ) || 300_000
const APPEND = process.argv.includes("--append")
const BATCH_SIZE = 5_000
const DAYS_BACK = 365

export const SEED_REQUEST_PREFIX = "seed-v1-"

const oid = (id) => new mongoose.Types.ObjectId(id)

// Real users (add more real user _ids here, any of: customer | seller | admin)
const ACTORS = [
  { userId: oid("6ad224123efa4c29e947af35"), role: "seller" },
  { userId: oid("6ae4731c5d463e88e3b8057f"), role: "seller" },
  { userId: oid("6ad62a3c7dfe6809b43f4052"), role: "customer" },
  { userId: oid("6ad626a97dfe6809b43f404d"), role: "customer" }
]

// Real products (used in metadata)
const PRODUCT_IDS = [
  "6b07ed16681a3b9c6651b3c0",
  "6aedcb36dfb6052114a20d70",
  "6ae476955e6be91aa4811c4e",
  "6ae476405e6be91aa4811c4c",
  "6ae475e55e6be91aa4811c4a",
  "6ae4759a5e6be91aa4811c48",
  "6ae4756a5e6be91aa4811c46"
].map(oid)

/* ----------------------------- random helpers ----------------------------- */

const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)]
const weighted = (pairs) => {
  const total = pairs.reduce((s, [, w]) => s + w, 0)
  let r = Math.random() * total
  for (const [value, w] of pairs) {
    if ((r -= w) <= 0) return value
  }
  return pairs[pairs.length - 1][0]
}

/* ------------------------------ action templates --------------------------- */

const ORDER_STATUSES = ["confirmed", "delivered", "cancelled"]

const TEMPLATES = {
  seller: [
    {
      weight: 20,
      action: "PRODUCT_CREATED",
      target: "Product",
      message: "Seller created a product",
      failMessage: "Seller failed to create a product",
      metadata: () => ({ productId: pick(PRODUCT_IDS) })
    },
    {
      weight: 20,
      action: "PRODUCT_UPDATED",
      target: "Product",
      message: "Seller updated a product",
      failMessage: "Seller failed to update a product",
      metadata: () => ({ productId: pick(PRODUCT_IDS) })
    },
    {
      weight: 25,
      action: "PRODUCT_STOCK_UPDATED",
      target: "Product",
      message: "Seller updated product stock",
      failMessage: "Seller failed to update product stock",
      metadata: () => ({
        productId: pick(PRODUCT_IDS),
        newStock: randInt(0, 200)
      })
    },
    {
      weight: 5,
      action: "PRODUCT_DELETED",
      target: "Product",
      message: "Seller deleted a product",
      failMessage: "Seller failed to delete a product",
      metadata: () => ({ productId: pick(PRODUCT_IDS) })
    },
    {
      weight: 20,
      action: "ORDER_ITEM_STATUS_UPDATED",
      target: "Order",
      message: "Seller updated order item status",
      failMessage: "Seller failed to update order item status",
      metadata: () => ({
        orderId: new mongoose.Types.ObjectId(),
        status: pick(ORDER_STATUSES)
      })
    },
    {
      weight: 10,
      action: "USER_LOGIN",
      target: "Auth",
      message: "Seller logged in",
      failMessage: "Seller login failed",
      metadata: null
    }
  ],
  customer: [
    {
      weight: 30,
      action: "ORDER_PLACED",
      target: "Order",
      message: "Customer placed an order",
      failMessage: "Customer failed to place an order",
      metadata: () => ({
        orderId: new mongoose.Types.ObjectId(),
        total: randInt(2000, 120000)
      })
    },
    {
      weight: 10,
      action: "ORDER_CANCELLED",
      target: "Order",
      message: "Customer cancelled an order",
      failMessage: "Customer failed to cancel an order",
      metadata: () => ({ orderId: new mongoose.Types.ObjectId() })
    },
    {
      weight: 25,
      action: "USER_LOGIN",
      target: "Auth",
      message: "Customer logged in",
      failMessage: "Customer login failed",
      metadata: null
    },
    {
      weight: 20,
      action: "USER_LOGOUT",
      target: "Auth",
      message: "Customer logged out",
      failMessage: "Customer logout failed",
      metadata: null
    },
    {
      weight: 15,
      action: "PROFILE_UPDATED",
      target: "User",
      message: "Customer updated profile",
      failMessage: "Customer failed to update profile",
      metadata: null
    }
  ],
  admin: [
    {
      weight: 40,
      action: "USER_STATUS_UPDATED",
      target: "User",
      message: "Admin updated user status",
      failMessage: "Admin failed to update user status",
      metadata: () => ({ status: pick(["active", "inactive"]) })
    },
    {
      weight: 30,
      action: "PRODUCT_STATUS_UPDATED",
      target: "Product",
      message: "Admin updated product status",
      failMessage: "Admin failed to update product status",
      metadata: () => ({ productId: pick(PRODUCT_IDS) })
    },
    {
      weight: 30,
      action: "USER_LOGIN",
      target: "Auth",
      message: "Admin logged in",
      failMessage: "Admin login failed",
      metadata: null
    }
  ]
}

const pickTemplate = (role) => {
  const list = TEMPLATES[role]
  return weighted(list.map((t) => [t, t.weight]))
}

/* ------------------------------- log builder ------------------------------ */

const buildOne = (now) => {
  const actor = pick(ACTORS)
  const t = pickTemplate(actor.role)
  const success = Math.random() < 0.93

  const createdAt = new Date(now - Math.random() * DAYS_BACK * 86_400_000)

  const doc = {
    _id: new mongoose.Types.ObjectId(),
    userId: actor.userId,
    action: t.action,
    target: t.target,
    role: actor.role,
    status: success ? "success" : "failure",
    message: success ? t.message : t.failMessage,
    requestId: `${SEED_REQUEST_PREFIX}${randomUUID()}`,
    createdAt,
    updatedAt: createdAt,
    __v: 0
  }

  if (t.metadata) doc.metadata = t.metadata()
  return doc
}

/* ---------------------------------- main ---------------------------------- */

const run = async () => {
  if (!MONGO_URI) throw new Error("Set DATABASE_URL in your .env")

  await mongoose.connect(MONGO_URI)
  console.log("Connected to MongoDB")

  const existing = await ActivityLog.countDocuments({
    requestId: { $regex: `^${SEED_REQUEST_PREFIX}` }
  })
  if (existing > 0 && !APPEND) {
    console.log(
      `Found ${existing} seeded logs already. Run the rollback first, or pass --append.`
    )
    await mongoose.disconnect()
    return
  }

  const now = Date.now()
  const started = Date.now()
  let inserted = 0

  for (let start = 0; start < TOTAL; start += BATCH_SIZE) {
    const size = Math.min(BATCH_SIZE, TOTAL - start)
    const logs = []

    for (let i = 0; i < size; i++) logs.push(buildOne(now))

    await ActivityLog.collection.insertMany(logs, { ordered: false })

    inserted += logs.length
    console.log(`Inserted ${inserted}/${TOTAL} activity logs`)
  }

  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)}s`)
  await mongoose.disconnect()
}

run().catch(async (err) => {
  console.error("Seeding failed:", err)
  await mongoose.disconnect()
  process.exit(1)
})
