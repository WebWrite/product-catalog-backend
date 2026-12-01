import IORedis from "ioredis"

const bullmqRedis = new IORedis(process.env.REDIS_URL, {
  maxRetriesPerRequest: null
})

bullmqRedis.on("error", (error) => {
  console.error("Refund Redis connection error:", error.message)
})

export const disconnectBullmqRedis = async () => {
  if (bullmqRedis.status === "end" || bullmqRedis.status === "wait") return

  try {
    await bullmqRedis.quit()
  } catch (error) {
    if (String(error?.message).includes("Connection is closed")) return
    throw error
  }
}

export default bullmqRedis
