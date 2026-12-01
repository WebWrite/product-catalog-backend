/**
 * @param db {import('mongodb').Db}
 * @param client {import('mongodb').MongoClient}
 * @returns {Promise<void>}
 */
export const up = async (db, client) => {
  const conversations = db.collection("conversations")
  const messages = db.collection("messages")

  await conversations.updateMany({ lastMessageAt: { $exists: false } }, [
    {
      $set: {
        lastMessageAt: "$createdAt"
      }
    }
  ])

  const cursor = messages.aggregate([
    {
      $sort: {
        roomId: 1,
        createdAt: -1,
        _id: -1
      }
    },
    {
      $group: {
        _id: "$roomId",
        lastMessageAt: { $first: "$createdAt" }
      }
    }
  ])

  const operations = []

  for await (const message of cursor) {
    operations.push({
      updateOne: {
        filter: { _id: message._id },
        update: {
          $set: {
            lastMessageAt: message.lastMessageAt
          }
        }
      }
    })
  }

  if (operations.length) {
    await conversations.bulkWrite(operations)
  }
}

/**
 * @param db {import('mongodb').Db}
 * @param client {import('mongodb').MongoClient}
 * @returns {Promise<void>}
 */
export const down = async (db, client) => {
  const conversations = db.collection("conversations")

  await conversations.updateMany(
    {},
    {
      $unset: {
        lastMessageAt: ""
      }
    }
  )
}
