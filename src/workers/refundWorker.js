import "dotenv/config"
import { Worker } from "bullmq"
import bullmqRedis, { disconnectBullmqRedis } from "../config/bullmqRedis.js"
import refundQueue from "../queues/refundQueue.js"
import { connectDB, disconnectDB } from "../config/database.config.js"
import logger from "../config/logger.js"
import OrderManager from "../managers/orderManager.js"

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

  worker.on("completed", (job) => {
    console.log(`Refund job ${job.id} completed successfully`)
  })

  worker.on("failed", (job, error) => {
    console.error(`Refund job ${job?.id} failed:`, error.message)
  })

  worker.on("error", (error) => {
    console.error("Refund worker error:", error.message)
  })

  console.log("Refund worker started")

  return worker
}

let worker
let isShuttingDown = false

const shutdown = async (signal, exitCode = 0) => {
  if (isShuttingDown) return
  isShuttingDown = true

  const shutdownTimer = setTimeout(() => {
    logger.error("Refund worker shutdown timed out")
    process.exit(1)
  }, 15000)

  shutdownTimer.unref()

  try {
    logger.info(`${signal} received. Shutting down refund worker...`)

    if (worker) {
      await worker.close()
    }

    await refundQueue.close()
    await disconnectDB()
    await disconnectBullmqRedis()

    clearTimeout(shutdownTimer)
    process.exit(exitCode)
  } catch (error) {
    logger.error("Refund worker shutdown failed", {
      error: error instanceof Error ? error.message : String(error)
    })
    clearTimeout(shutdownTimer)
    process.exit(1)
  }
}

process.on("SIGTERM", () => {
  shutdown("SIGTERM")
})

process.on("SIGINT", () => {
  shutdown("SIGINT")
})

process.on("uncaughtException", (error) => {
  logger.error("Uncaught Exception", {
    error: error?.message,
    stack: error?.stack
  })
  shutdown("uncaughtException", 1)
})

process.on("unhandledRejection", (reason) => {
  const error = reason instanceof Error ? reason : new Error(String(reason))
  logger.error("Unhandled Rejection", {
    error: error.message,
    stack: error.stack
  })
  shutdown("unhandledRejection", 1)
})

try {
  worker = await refundWorker()
} catch (error) {
  logger.error("Refund worker startup failed", {
    error: error instanceof Error ? error.message : String(error)
  })
  await shutdown("startup", 1)
}
