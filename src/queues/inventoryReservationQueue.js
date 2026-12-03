import { Queue } from "bullmq"
import bullmqRedis from "../config/bullmqRedis.js"

const inventoryReservationQueue = new Queue("inventory-reservations", {
  connection: bullmqRedis,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: "exponential",
      delay: 5000
    },
    removeOnComplete: true,
    removeOnFail: false
  }
})

export default inventoryReservationQueue
