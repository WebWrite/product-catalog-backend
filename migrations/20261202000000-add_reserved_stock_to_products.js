/**
 * @param db {import('mongodb').Db}
 * @param client {import('mongodb').MongoClient}
 * @returns {Promise<void>}
 */
export const up = async (db, client) => {
  await db
    .collection("products")
    .updateMany(
      { reservedStock: { $exists: false } },
      { $set: { reservedStock: 0 } }
    )
}

/**
 * @param db {import('mongodb').Db}
 * @param client {import('mongodb').MongoClient}
 * @returns {Promise<void>}
 */
export const down = async (db, client) => {
  await db
    .collection("products")
    .updateMany({ reservedStock: 0 }, { $unset: { reservedStock: "" } })
}
