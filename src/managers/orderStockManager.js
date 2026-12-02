import AppError from "../utils/AppError.js"
import { HTTP_STATUS } from "../constants/statusCodes.js"
import OrderRepository from "../repositories/order.repo.js"

class OrderStockManager {
  static async decreaseStock(items, session) {
    const quantities = new Map()

    for (const item of items) {
      const productId = item.productId.toString()

      quantities.set(
        productId,
        (quantities.get(productId) || 0) + item.quantity
      )
    }

    const operations = [...quantities].map(([productId, quantity]) => ({
      updateOne: {
        filter: {
          _id: productId,
          status: "active",
          $expr: {
            $gte: [{ $subtract: ["$stock", "$reservedStock"] }, quantity]
          }
        },
        update: {
          $inc: {
            stock: -quantity
          }
        }
      }
    }))

    const result = await OrderRepository.decreaseStockForOrder(
      operations,
      session
    )

    if (result.matchedCount !== operations.length) {
      throw new AppError(
        "Insufficient stock or unavailable product",
        HTTP_STATUS.CONFLICT
      )
    }

    return result
  }

  static async createStockHistory(items, session) {
    const productIds = items.map((item) => item.productId)

    const updatedProducts = await OrderRepository.findProductsForOrder(
      productIds,
      session
    )

    const historyEntries = items.map((item) => {
      const product = updatedProducts.find(
        (product) => product._id.toString() === item.productId.toString()
      )

      if (!product) {
        throw new AppError(
          "Product not found while creating stock history.",
          HTTP_STATUS.NOT_FOUND
        )
      }

      return {
        productId: product._id,
        sellerId: item.sellerId,
        previousStock: product.stock + item.quantity,
        newStock: product.stock,
        reason: "order"
      }
    })

    return OrderRepository.createOrderStockHistory(historyEntries, session)
  }

  static async restoreOrderItemStock(item, session) {
    return OrderRepository.restoreOrderItemStock(item, session)
  }

  static async reserveStock(items, session) {
    const quantities = new Map()

    for (const item of items) {
      const productId = item.productId.toString()

      quantities.set(
        productId,
        (quantities.get(productId) || 0) + item.quantity
      )
    }

    const operations = [...quantities].map(([productId, quantity]) => ({
      updateOne: {
        filter: {
          _id: productId,
          status: "active",
          $expr: {
            $gte: [{ $subtract: ["$stock", "$reservedStock"] }, quantity]
          }
        },
        update: {
          $inc: {
            reservedStock: quantity
          }
        }
      }
    }))

    const result = await OrderRepository.decreaseStockForOrder(
      operations,
      session
    )

    if (result.matchedCount !== operations.length) {
      throw new AppError(
        "Insufficient stock or unavailable product",
        HTTP_STATUS.CONFLICT
      )
    }

    return result
  }

  static async releaseReservation(items, session) {
    const quantities = new Map()

    for (const item of items) {
      const productId = item.productId.toString()

      quantities.set(
        productId,
        (quantities.get(productId) || 0) + item.quantity
      )
    }

    const operations = [...quantities].map(([productId, quantity]) => ({
      updateOne: {
        filter: {
          _id: productId,
          reservedStock: { $gte: quantity }
        },
        update: {
          $inc: {
            reservedStock: -quantity
          }
        }
      }
    }))

    const result = await OrderRepository.decreaseStockForOrder(
      operations,
      session
    )

    if (result.matchedCount !== operations.length) {
      throw new AppError(
        "Unable to release inventory reservation",
        HTTP_STATUS.CONFLICT
      )
    }

    return result
  }

  static async commitReservation(items, session) {
    const quantities = new Map()

    for (const item of items) {
      const productId = item.productId.toString()

      quantities.set(
        productId,
        (quantities.get(productId) || 0) + item.quantity
      )
    }

    const operations = [...quantities].map(([productId, quantity]) => ({
      updateOne: {
        filter: {
          _id: productId,
          reservedStock: { $gte: quantity },
          stock: { $gte: quantity }
        },
        update: {
          $inc: {
            stock: -quantity,
            reservedStock: -quantity
          }
        }
      }
    }))

    const result = await OrderRepository.decreaseStockForOrder(
      operations,
      session
    )

    if (result.matchedCount !== operations.length) {
      throw new AppError(
        "Unable to commit inventory reservation",
        HTTP_STATUS.CONFLICT
      )
    }

    return result
  }
}

export default OrderStockManager
