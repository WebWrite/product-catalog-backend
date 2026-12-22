import "dotenv/config"
import { Worker, UnrecoverableError } from "bullmq"
import mongoose from "mongoose"
import bullmqRedis from "../config/bullmqRedis.js"
import { connectDB } from "../config/database.config.js"
import OrderManager from "../managers/orderManager.js"
import InventoryReservationManager from "../managers/inventoryReservationManager.js"
import EmailManager from "../managers/emailManager.js"
import { isNonRetryableEmailError } from "../utils/emailError.utils.js"
import deadEmailQueue from "../queues/deadEmail.queue.js"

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

  const emailWorker = new Worker(
    "emails",
    async (job) => {
      try {
        const { type, ...data } = job.data

        if (type === "welcome") {
          return await EmailManager.sendWelcomeEmail(data)
        }

        throw new UnrecoverableError(`Unsupported email type: ${type}`)
      } catch (error) {
        if (error instanceof UnrecoverableError) {
          throw error
        }

        if (isNonRetryableEmailError(error)) {
          throw new UnrecoverableError(error.message)
        }

        throw error
      }
    },
    {
      connection: bullmqRedis,
      concurrency: 5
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

  emailWorker.on("completed", (job) => {
    console.log(`Email job ${job.id} completed successfully`)
  })

  emailWorker.on("failed", async (job, error) => {
    console.error(`Email job ${job?.id} failed:`, error.message)

    if (!job) return

    const isUnrecoverable = error instanceof UnrecoverableError

    const attemptsExhausted = job.attemptsMade >= (job.opts.attempts ?? 1)

    if (!isUnrecoverable && !attemptsExhausted) {
      return
    }

    try {
      await deadEmailQueue.add(
        "failed-email",
        {
          originalJobId: job.id,
          originalJobName: job.name,
          originalData: job.data,
          attemptsMade: job.attemptsMade,
          failedReason: error.message,
          stacktrace: job.stacktrace,
          failedAt: new Date().toISOString()
        },
        {
          jobId: `dead-${job.id}`
        }
      )

      console.log(`Email job ${job.id} added to DLQ`)
    } catch (dlqError) {
      console.error(
        `Failed to add email job ${job.id} to DLQ:`,
        dlqError.message
      )
    }
  })

  emailWorker.on("error", (error) => {
    console.error("Email worker error:", error.message)
  })

  console.log("Refund, inventory reservation, and email workers started")
  return { refundWorker: worker, inventoryReservationWorker, emailWorker }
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
