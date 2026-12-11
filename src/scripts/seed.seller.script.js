import dns from "node:dns"
dns.setServers(["8.8.8.8", "1.1.1.1"])

import "dotenv/config"
import mongoose from "mongoose"
import User from "../models/User.js"
import SellerProfile from "../models/seller.profile.model.js"
const MONGO_URI = process.env.DATABASE_URL
const TOTAL =
  parseInt(
    process.argv.find((a) => /^\d+$/.test(a)),
    10
  ) || 400_000
const APPEND = process.argv.includes("--append")
const BATCH_SIZE = 5_000
const DAYS_BACK = 365

export const SEED_EMAIL_DOMAIN = "seedsellers.test"
const PLAIN_PASSWORD = "Test@12345"

const hashPassword = async (plain) => {
  let bcrypt
  try {
    bcrypt = (await import("bcryptjs")).default
  } catch {
    bcrypt = (await import("bcrypt")).default
  }
  return bcrypt.hash(plain, 10)
}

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

const STORE_TYPES = [
  "Clothing",
  "Electronics",
  "Beauty",
  "Furniture",
  "Sports",
  "Toys",
  "Food"
]

const STORE_PREFIXES = [
  "Prime",
  "Urban",
  "Royal",
  "Elite",
  "Golden",
  "Metro",
  "Star",
  "Classic",
  "Smart",
  "Fresh",
  "Alpha",
  "Crown",
  "Bright",
  "Nova",
  "Zenith",
  "Pioneer",
  "Rapid",
  "Grand",
  "Pearl",
  "Orbit"
]

const STORE_SUFFIXES = {
  Clothing: ["Fashion House", "Threads", "Boutique", "Wear", "Garments"],
  Electronics: [
    "Electronics",
    "Tech Hub",
    "Gadgets",
    "Digital Mart",
    "Circuits"
  ],
  Beauty: ["Beauty", "Glow", "Cosmetics", "Skin Studio", "Salon Supplies"],
  Furniture: ["Furniture", "Interiors", "Home Decor", "Woodworks", "Living"],
  Sports: ["Sports", "Athletics", "Fitness Gear", "Sportswear", "Outdoors"],
  Toys: ["Toys", "Kids Corner", "Play Zone", "Toy Land", "Baby World"],
  Food: ["Foods", "Kitchen", "Grocers", "Bakery", "Fresh Market"]
}

const buildOne = (now, runId, index, passwordHash) => {
  const first = pick(FIRST_NAMES)
  const last = pick(LAST_NAMES)
  const storeType = pick(STORE_TYPES)

  const createdAt = new Date(now - Math.random() * DAYS_BACK * 86_400_000)
  const updatedAt = new Date(
    Math.min(now, createdAt.getTime() + randInt(0, 30) * 86_400_000)
  )

  const id = new mongoose.Types.ObjectId()

  const user = {
    _id: id,
    name: `${first} ${last}`,
    email:
      `${first}.${last}.${runId}${index}@${SEED_EMAIL_DOMAIN}`.toLowerCase(),
    password: passwordHash,
    refreshToken: null,
    role: "seller",
    isVerified: weighted([
      [true, 90],
      [false, 10]
    ]),
    status: weighted([
      ["active", 92],
      ["inactive", 8]
    ]),
    createdAt,
    updatedAt,
    __v: 0
  }

  const profile = {
    _id: id,
    storeName: `${pick(STORE_PREFIXES)} ${pick(STORE_SUFFIXES[storeType])} ${last}`,
    storeType,
    userId: id,
    __v: 0
  }

  return { user, profile }
}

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
      `Found ${existing} seeded sellers already. Run the rollback first, or pass --append.`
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
    const profiles = []

    for (let i = 0; i < size; i++) {
      const { user, profile } = buildOne(now, runId, start + i, passwordHash)
      users.push(user)
      profiles.push(profile)
    }

    await User.collection.insertMany(users, { ordered: false })
    await SellerProfile.collection.insertMany(profiles, { ordered: false })

    inserted += size
    console.log(`Inserted ${inserted}/${TOTAL} sellers (users + profiles)`)
  }

  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)}s`)
  console.log(`Login password for all seeded sellers: ${PLAIN_PASSWORD}`)
  await mongoose.disconnect()
}

run().catch(async (err) => {
  console.error("Seeding failed:", err)
  await mongoose.disconnect()
  process.exit(1)
})
