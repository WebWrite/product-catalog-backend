import dns from "node:dns"
dns.setServers(["8.8.8.8", "1.1.1.1"])

import "dotenv/config"
import mongoose from "mongoose"
import Order from "../models/Order.js" // <-- adjust path if needed

const MONGO_URI = process.env.DATABASE_URL
const TOTAL = parseInt(process.argv[2], 10) || 300_000
const APPEND = process.argv.includes("--append")
const BATCH_SIZE = 5_000
const DAYS_BACK = 365

export const SEED_ORDER_PREFIX = "seed-orders-v1-"

const SELLER_ID = new mongoose.Types.ObjectId("6ae4731c5d463e88e3b8057f")

// Real customers (add more real user _ids here if you have them)
const CUSTOMERS = ["6ad62a3c7dfe6809b43f4052", "6ad626a97dfe6809b43f404d"].map(
  (id) => new mongoose.Types.ObjectId(id)
)

const PRODUCTS = [
  {
    _id: "6b07ed16681a3b9c6651b3c0",
    name: "Apple MacBook Pro – M4 Pro Chip, 16-inch Liquid Retina XDR Display",
    price: 100000,
    sizes: ["S", "M", "L", "XL"]
  },
  {
    _id: "6aedcb36dfb6052114a20d70",
    name: "Baby Activity Walker – Interactive Musical Learning Walker",
    price: 8000,
    sizes: ["M"]
  },
  {
    _id: "6ae476955e6be91aa4811c4e",
    name: "Sneakers",
    price: 12000,
    sizes: ["S"]
  },
  {
    _id: "6ae476405e6be91aa4811c4c",
    name: "Classic",
    price: 14999,
    sizes: ["S", "M", "L", "XL"]
  },
  {
    _id: "6ae475e55e6be91aa4811c4a",
    name: "Puma",
    price: 15000,
    sizes: ["S", "M", "L", "XL"]
  },
  {
    _id: "6ae4759a5e6be91aa4811c48",
    name: "Adidas",
    price: 2000,
    sizes: ["S", "M", "L", "XL"]
  },
  {
    _id: "6ae4756a5e6be91aa4811c46",
    name: "Nike Air Max",
    price: 10000,
    sizes: ["S", "M", "L", "XL"]
  }
].map((p) => ({ ...p, _id: new mongoose.Types.ObjectId(p._id) }))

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

/* ------------------------------ address data ------------------------------ */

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

const CITIES = [
  {
    city: "Lahore",
    postal: 54000,
    areas: [
      "Model Town",
      "Gulberg III",
      "DHA Phase 5",
      "Johar Town",
      "Iqbal Town",
      "Garden Town",
      "Bahria Town",
      "Wapda Town",
      "Samanabad"
    ]
  },
  {
    city: "Karachi",
    postal: 74000,
    areas: [
      "Clifton",
      "DHA Phase 6",
      "Gulshan-e-Iqbal",
      "North Nazimabad",
      "PECHS",
      "Korangi",
      "Malir Cantt",
      "Bahadurabad"
    ]
  },
  {
    city: "Islamabad",
    postal: 44000,
    areas: [
      "F-10",
      "G-11",
      "E-11",
      "I-8",
      "F-7",
      "Bahria Enclave",
      "DHA Phase 2",
      "PWD"
    ]
  },
  {
    city: "Rawalpindi",
    postal: 46000,
    areas: [
      "Satellite Town",
      "Saddar",
      "Chaklala Scheme 3",
      "Bahria Town Phase 4",
      "Westridge",
      "Adiala Road"
    ]
  },
  {
    city: "Faisalabad",
    postal: 38000,
    areas: [
      "Peoples Colony",
      "Madina Town",
      "Susan Road",
      "Jinnah Colony",
      "Gulistan Colony"
    ]
  },
  {
    city: "Multan",
    postal: 60000,
    areas: [
      "Cantt",
      "Gulgasht Colony",
      "Shah Rukn-e-Alam Colony",
      "Bosan Road",
      "Nawan Shehr"
    ]
  },
  {
    city: "Peshawar",
    postal: 25000,
    areas: [
      "University Town",
      "Hayatabad Phase 3",
      "Cantt",
      "Gulbahar",
      "Defence Colony"
    ]
  },
  {
    city: "Quetta",
    postal: 87300,
    areas: ["Jinnah Town", "Satellite Town", "Samungli Road", "Brewery Road"]
  },
  {
    city: "Sialkot",
    postal: 51310,
    areas: ["Cantt", "Paris Road", "Model Town", "Kashmir Road"]
  },
  {
    city: "Gujranwala",
    postal: 52250,
    areas: ["Satellite Town", "Model Town", "Civil Lines", "Citi Housing"]
  },
  {
    city: "Hyderabad",
    postal: 71000,
    areas: ["Latifabad", "Qasimabad", "Cantt", "Autobahn Road"]
  },
  {
    city: "Bahawalpur",
    postal: 63100,
    areas: ["Model Town A", "Satellite Town", "Cantt", "Yazman Road"]
  }
]

const buildShippingAddress = () => {
  const c = pick(CITIES)
  const house = randInt(1, 999)
  const street = randInt(1, 60)
  const block = pick(["A", "B", "C", "D", "E", "F", "G", "H"])
  return {
    fullName: `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`,
    phone: `+923${randInt(0, 99).toString().padStart(2, "0")}${randInt(0, 9999999).toString().padStart(7, "0")}`,
    address: `House ${house}, Street ${street}, Block ${block}, ${pick(c.areas)}`,
    city: c.city,
    postalCode: String(c.postal + randInt(0, 99))
  }
}

/* ------------------------------ order builder ----------------------------- */

const SHIPPING_OPTIONS = [150, 200, 250, 300]

const sampleProducts = (count) => {
  const pool = [...PRODUCTS]
  const out = []
  for (let i = 0; i < count && pool.length; i++) {
    out.push(pool.splice(randInt(0, pool.length - 1), 1)[0])
  }
  return out
}

const buildOne = (now, runId, index) => {
  const itemCount = weighted([
    [1, 55],
    [2, 28],
    [3, 12],
    [4, 5]
  ])

  // COD only: item status drives payment status
  const itemStatus = weighted([
    ["pending", 25],
    ["confirmed", 20],
    ["delivered", 45],
    ["cancelled", 10]
  ])
  const paymentStatus = itemStatus === "delivered" ? "completed" : "pending"

  const items = sampleProducts(itemCount).map((p) => {
    const quantity = weighted([
      [1, 60],
      [2, 25],
      [3, 10],
      [4, 5]
    ])
    return {
      productId: p._id,
      sellerId: SELLER_ID, // same seller for every item
      name: p.name,
      price: p.price,
      quantity,
      itemTotal: p.price * quantity,
      size: pick(p.sizes),
      status: itemStatus,
      _id: new mongoose.Types.ObjectId()
    }
  })

  const subtotal = items.reduce((s, i) => s + i.itemTotal, 0)
  const shippingCost = pick(SHIPPING_OPTIONS)

  const createdAt = new Date(now - Math.random() * DAYS_BACK * 86_400_000)
  const updatedAt =
    itemStatus === "pending"
      ? createdAt
      : new Date(
          Math.min(now, createdAt.getTime() + randInt(1, 240) * 3_600_000)
        )

  return {
    _id: new mongoose.Types.ObjectId(),
    customerId: pick(CUSTOMERS), // real customers only
    items,
    shippingAddress: buildShippingAddress(),
    subtotal,
    shippingCost,
    total: subtotal + shippingCost,
    paymentMethod: "COD",
    paymentStatus,
    paymentExpiresAt: null,
    idempotencyKey: `${SEED_ORDER_PREFIX}${runId}-${index}`,
    requestHash: "seed",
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

  const existing = await Order.countDocuments({
    idempotencyKey: { $regex: `^${SEED_ORDER_PREFIX}` }
  })
  if (existing > 0 && !APPEND) {
    console.log(
      `Found ${existing} seeded orders already. Run the rollback first, or pass --append.`
    )
    await mongoose.disconnect()
    return
  }

  const runId = Date.now().toString(36)
  const now = Date.now()
  const started = Date.now()

  let insertedOrders = 0

  for (let start = 0; start < TOTAL; start += BATCH_SIZE) {
    const size = Math.min(BATCH_SIZE, TOTAL - start)
    const orders = []

    for (let i = 0; i < size; i++) {
      orders.push(buildOne(now, runId, start + i))
    }

    await Order.collection.insertMany(orders, { ordered: false })

    insertedOrders += orders.length
    console.log(`Inserted ${insertedOrders}/${TOTAL} COD orders`)
  }

  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)}s`)
  await mongoose.disconnect()
}

run().catch(async (err) => {
  console.error("Seeding failed:", err)
  await mongoose.disconnect()
  process.exit(1)
})
