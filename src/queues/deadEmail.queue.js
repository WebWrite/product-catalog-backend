import { Queue } from "bullmq"
import bullmqRedis from "../config/bullmqRedis.js"

const deadEmailQueue = new Queue("emails-dead", {
  connection: bullmqRedis,
  defaultJobOptions: {
    removeOnComplete: false,
    removeOnFail: false
  }
})

export default deadEmailQueue
