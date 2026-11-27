import dns from "node:dns"
dns.setServers(["8.8.8.8", "1.1.1.1"])

import "dotenv/config"
import mongoose from "mongoose"
import User from "../models/User.js" // <-- adjust path if needed

const MONGO_URI = process.env.DATABASE_URL
const TOTAL =
  parseInt(
    process.argv.find((a) => /^\d+$/.test(a)),
    10
  ) || 10_000
const APPEND = process.argv.includes("--append")
const ROLE_ARG = process.argv.find((a) => a.startsWith("--role="))
const ROLE = ROLE_ARG ? ROLE_ARG.split("=")[1] : "customer"
const BATCH_SIZE = 5_000
const DAYS_BACK = 365

export const SEED_EMAIL_DOMAIN = "seedusers.test"
const PLAIN_PASSWORD = "Test@12345" // shared password for all seeded users

if (!["customer", "admin", "seller"].includes(ROLE)) {
  console.error(`Invalid role "${ROLE}". Use customer, admin or seller.`)
  process.exit(1)
}

/* ------------------------------ password hash ----------------------------- */

const hashPassword = async (plain) => {
  let bcrypt
  try {
    bcrypt = (await import("bcryptjs")).default
  } catch {
    bcrypt = (await import("bcrypt")).default
  }
  return bcrypt.hash(plain, 10)
}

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

const FIRST_NAMES = [
  "Ahmed",
  "Ali",
  "Hassan",
  "Hussain",
  "Usman",
  "Bilal",
  "Hamza",
  "Zain",
  "Fahad",
  "Imran",
  "Kamran",
  "Saad",
  "Talha",
  "Waqas",
  "Zeeshan",
  "Danish",
  "Faisal",
  "Omar",
  "Rehan",
  "Shahid",
  "Ayesha",
  "Fatima",
  "Sana",
  "Hira",
  "Maryam",
  "Zainab",
  "Noor",
  "Iqra",
  "Sadia",
  "Mahnoor",
  "Areeba",
  "Laiba",
  "Khadija",
  "Amna",
  "Rabia",
  "Mehwish",
  "Anum",
  "Bushra",
  "Nimra",
  "Sidra"
]
const LAST_NAMES = [
  "Khan",
  "Ahmed",
  "Malik",
  "Sheikh",
  "Butt",
  "Chaudhry",
  "Raza",
  "Siddiqui",
  "Qureshi",
  "Mirza",
  "Naveed",
  "Anwar",
  "Hussain",
  "Iqbal",
  "Javed",
  "Akram",
  "Farooq",
  "Rehman",
  "Shah",
  "Baig",
  "Ansari",
  "Gill",
  "Cheema",
  "Bhatti",
  "Rana",
  "Abbasi",
  "Hashmi",
  "Zaidi",
  "Niazi",
  "Yousaf"
]

/* ------------------------------ user builder ------------------------------ */

const buildOne = (now, runId, index, passwordHash) => {
  const first = pick(FIRST_NAMES)
  const last = pick(LAST_NAMES)

  const createdAt = new Date(now - Math.random() * DAYS_BACK * 86_400_000)
  const updatedAt = new Date(
    Math.min(now, createdAt.getTime() + randInt(0, 30) * 86_400_000)
  )

  return {
    _id: new mongoose.Types.ObjectId(),
    name: `${first} ${last}`,
    email:
      `${first}.${last}.${runId}${index}@${SEED_EMAIL_DOMAIN}`.toLowerCase(),
    password: passwordHash,
    refreshToken: null,
    role: ROLE,
    isVerified: weighted([
      [true, 85],
      [false, 15]
    ]),
    status: weighted([
      ["active", 92],
      ["inactive", 8]
    ]),
    createdAt,
    updatedAt,
    __v: 0
  }
}

/* ---------------------------------- main ---------------------------------- */

const run = async () => {
  if (!MONGO_URI) throw new Error("Set DATABASE_URL in your .env")

  await mongoose.connect(MONGO_URI)
  console.log("Connected to MongoDB")

  const emailFilter = {
    email: { $regex: `@${SEED_EMAIL_DOMAIN.replace(".", "\\.")}$` }
  }
  const existing = await User.countDocuments(emailFilter)
  if (existing > 0 && !APPEND) {
    console.log(
      `Found ${existing} seeded users already. Run the rollback first, or pass --append.`
    )
    await mongoose.disconnect()
    return
  }

  const passwordHash = await hashPassword(PLAIN_PASSWORD)
  const runId = Date.now().toString(36)
  const now = Date.now()
  const started = Date.now()

  let inserted = 0

  for (let start = 0; start < TOTAL; start += BATCH_SIZE) {
    const size = Math.min(BATCH_SIZE, TOTAL - start)
    const users = []

    for (let i = 0; i < size; i++) {
      users.push(buildOne(now, runId, start + i, passwordHash))
    }

    await User.collection.insertMany(users, { ordered: false })

    inserted += users.length
    console.log(`Inserted ${inserted}/${TOTAL} ${ROLE} users`)
  }

  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)}s`)
  console.log(`Login password for all seeded users: ${PLAIN_PASSWORD}`)
  await mongoose.disconnect()
}

run().catch(async (err) => {
  console.error("Seeding failed:", err)
  await mongoose.disconnect()
  process.exit(1)
})
