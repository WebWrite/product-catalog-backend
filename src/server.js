import "dotenv/config"
import { app } from "./app.js"
import { ERROR_MESSAGES } from "./constants/errorMessages.js"
import { connectDB, disconnectDB } from "./config/database.config.js"
import { SUCCESS_MESSAGES } from "./constants/successMessages.js"
import { connectRedis, disconnectRedis } from "./config/redis.config.js"
import { createServer } from "node:http"
import initializeSocket from "./sockets/socket.js"
import logger from "./config/logger.js"
import refundQueue from "./queues/refundQueue.js"
import { disconnectBullmqRedis } from "./config/bullmqRedis.js"

const PORT = process.env.PORT
if (!PORT) {
  logger.error(ERROR_MESSAGES.SERVER_PORT_IS_MISSING)
  process.exit(1)
}

const httpServer = createServer(app)

let io
let isShuttingDown = false

const errorDetails = (error) =>
  error instanceof Error
    ? { error: error.message, stack: error.stack }
    : { error: String(error) }

const closeServers = () =>
  new Promise((resolve, reject) => {
    const finish = (err) => {
      if (err && err.code !== "ERR_SERVER_NOT_RUNNING") {
        reject(err)
        return
      }

      logger.info("Socket.IO and HTTP server closed")
      resolve()
    }

    if (io) {
      io.close(finish)
    } else if (httpServer.listening) {
      httpServer.close(finish)
    } else {
      resolve()
      return
    }

    httpServer.closeIdleConnections?.()
  })

const graceFullShutdown = async (signal, exitCode = 0) => {
  if (isShuttingDown) return
  isShuttingDown = true
  app.set("isShuttingDown", true)

  logger.info(`${signal} received. Starting graceful shutdown...`)
  const shutdownTimer = setTimeout(() => {
    logger.error("Graceful shutdown timed out")
    process.exit(1)
  }, 15000)

  shutdownTimer.unref()

  try {
    await closeServers()
    await refundQueue.close()
    await disconnectDB()
    await disconnectRedis()
    await disconnectBullmqRedis()
    logger.info("Graceful shutdown completed")

    clearTimeout(shutdownTimer)
    process.exit(exitCode)
  } catch (error) {
    logger.error("Graceful shutdown failed", errorDetails(error))

    clearTimeout(shutdownTimer)
    process.exit(1)
  }
}

process.on("SIGTERM", () => {
  graceFullShutdown("SIGTERM")
})

process.on("SIGINT", () => {
  graceFullShutdown("SIGINT")
})

process.on("uncaughtException", (error) => {
  logger.error("Uncaught Exception", errorDetails(error))
  graceFullShutdown("uncaughtException", 1)
})

process.on("unhandledRejection", (reason) => {
  const error = reason instanceof Error ? reason : new Error(String(reason))
  logger.error("Unhandled Rejection", errorDetails(error))
  graceFullShutdown("unhandledRejection", 1)
})

const runServer = async () => {
  try {
    await connectDB()
    await connectRedis()

    io = initializeSocket(httpServer)
    app.set("io", io)

    httpServer.on("error", (error) => {
      logger.error("HTTP server error", errorDetails(error))
      graceFullShutdown("httpServer.error", 1)
    })

    httpServer.listen(PORT, () => {
      logger.info(`${SUCCESS_MESSAGES.SERVER_IS_RUNNING} on PORT :: ${PORT}`)
    })
  } catch (error) {
    logger.error("Server startup failed", errorDetails(error))
    await graceFullShutdown("startup", 1)
  }
}
runServer()
