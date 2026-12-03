import "dotenv/config"
import { Worker } from "bullmq"
import mongoose from "mongoose"
import bullmqRedis from "../config/bullmqRedis.js"
import { connectDB } from "../config/database.config.js"
import OrderManager from "../managers/orderManager.js"
import InventoryReservationManager from "../managers/inventoryReservationManager.js"

const refundWorker = async () => {
  await connectDB()

  const worker = new Worker(
    "stripe-refunds",
    async (job) => {
      const { paymentId } = job.data

      return OrderManager.processStripeRefund(paymentId)
    },
    {
      connection: bullmqRedis,
      concurrency: 3
    }
  )

  const inventoryReservationWorker = new Worker(
    "inventory-reservations",
    async (job) => {
      const { reservationId } = job.data
      return InventoryReservationManager.releaseIfStillReserved(reservationId)
    },
    {
      connection: bullmqRedis,
      concurrency: 3
    }
  )

  worker.on("completed", (job) => {
    console.log(`Refund job ${job.id} completed successfully`)
  })

  worker.on("failed", (job, error) => {
    console.error(`Refund job ${job?.id} failed:`, error.message)
  })

  worker.on("error", (error) => {
    console.error("Refund worker error:", error.message)
  })

  inventoryReservationWorker.on("completed", (job, result) => {
    console.log(
      `Inventory reservation job ${job.id} completed (${result.released ? "released" : "already processed"})`
    )
  })

  inventoryReservationWorker.on("failed", (job, error) => {
    console.error(`Inventory reservation job ${job?.id} failed:`, error.message)
  })

  inventoryReservationWorker.on("error", (error) => {
    console.error("Inventory reservation worker error:", error.message)
  })

  console.log("Refund and inventory reservation workers started")

  return { refundWorker: worker, inventoryReservationWorker }
}

const workers = await refundWorker()

const shutdown = async () => {
  console.log("Shutting down refund worker...")

  await Promise.all(Object.values(workers).map((worker) => worker.close()))
  await mongoose.disconnect()
  await bullmqRedis.quit()

  process.exit(0)
}

process.on("SIGTERM", shutdown)
process.on("SIGINT", shutdown)
