import { Queue } from "bullmq"
import bullmqRedis from "../config/bullmqRedis.js"

const emailQueue = new Queue("emails", {
  connection: bullmqRedis,
  defaultJobOptions: {
    attempts: 5,
    backoff: {
      type: "exponential",
      delay: 2000,
      jitter: 0.5
    },
    removeOnComplete: true,
    removeOnFail: false
  }
})

export default emailQueue
