import mongoose from "mongoose"
import logger from "../config/logger.js"
import { ERROR_MESSAGES } from "../constants/errorMessages.js"
import { HTTP_STATUS } from "../constants/statusCodes.js"
import AdminRepository from "../repositories/admin.repo.js"
import {
  createStockHistory,
  findProductById
} from "../repositories/product.repo.js"
import AppError from "../utils/AppError.js"
import {
  deleteProductImage,
  uploadProductImage
} from "../utils/cloudinary.util.js"
import OrderRepository from "../repositories/order.repo.js"
import transport from "../config/mailer.config.js"
import StripePaymentManager from "./stripePaymentManager.js"
import InventoryReservationManager from "./inventoryReservationManager.js"

class AdminManager {
  static async getActivityLogs({ filter, page, limit }) {
    const skip = (page - 1) * limit
    const { logs, total } = await AdminRepository.getActivityLogs(
      filter,
      skip,
      limit
    )

    return {
      logs,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    }
  }

  static async getSummary() {
    const [grossValue, totalOrder, totalSeller, totalRgisterAccount] =
      await Promise.all([
        AdminRepository.sumGrossValue(),
        AdminRepository.countOrder(),
        AdminRepository.countSellers(),
        AdminRepository.countAccounts()
      ])
    return { grossValue, totalOrder, totalSeller, totalRgisterAccount }
  }

  static async getRevenueAnalytics() {
    return await AdminRepository.revenueByDay()
  }
  static async getTopCategories() {
    return await AdminRepository.SalesByCategory()
  }

  static async getOrderSummary() {
    return await AdminRepository.orderSummary()
  }

  static async getCustomerSummary() {
    return await AdminRepository.customerSummary()
  }

  static async getSellerSummary() {
    return await AdminRepository.sellerSummary()
  }

  static async findOrder({ filter, page, limit }) {
    const skip = (page - 1) * limit

    const { orders, total } = await AdminRepository.getOrder(
      filter,
      skip,
      limit
    )

    return {
      orders,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
    }
  }

  static async findOrderById(orderId) {
    const order = await AdminRepository.findOrderById(orderId)

    if (!order) {
      throw new AppError(
        ERROR_MESSAGES.RESOURCE_NOT_FOUND,
        HTTP_STATUS.NOT_FOUND
      )
    }

    return order
  }

  static async getProductsSummary() {
    return await AdminRepository.productSummary()
  }
  static getAllProduct(filters) {
    return AdminRepository.findAllProducts(filters)
  }

  static async updateProductByAdmin(productId, data, imageBuffer) {
    const currentProduct = await findProductById(productId)

    if (!currentProduct) {
      throw new AppError(
        ERROR_MESSAGES.PRODUCT_NOT_FOUND,
        HTTP_STATUS.NOT_FOUND
      )
    }

    const updateData = { ...data }
    let newImage

    const stockWasProvided = Object.hasOwn(data, "stock")
    const previousStock = currentProduct.stock
    if (stockWasProvided && data.stock < (currentProduct.reservedStock ?? 0)) {
      throw new AppError(
        ERROR_MESSAGES.STOCK_BELOW_RESERVED,
        HTTP_STATUS.BAD_REQUEST
      )
    }
    const stockChanged = stockWasProvided && data.stock !== previousStock

    if (imageBuffer) {
      newImage = await uploadProductImage(imageBuffer)
      updateData.image = newImage
    }

    let updatedProduct

    try {
      updatedProduct = await AdminRepository.updateProductByAdmin(
        productId,
        updateData
      )
    } catch (error) {
      if (newImage?.publicId) {
        await this.cleanupProductImage(
          newImage.publicId,
          productId,
          "clean up newly uploaded"
        )
      }

      throw error
    }

    if (!updatedProduct) {
      if (newImage?.publicId) {
        await this.cleanupProductImage(
          newImage.publicId,
          productId,
          "clean up newly uploaded"
        )
      }

      throw new AppError(
        ERROR_MESSAGES.PRODUCT_NOT_FOUND,
        HTTP_STATUS.NOT_FOUND
      )
    }

    if (newImage && currentProduct.image?.publicId) {
      await this.cleanupProductImage(
        currentProduct.image.publicId,
        productId,
        "delete old"
      )
    }

    if (stockChanged) {
      await createStockHistory({
        productId: updatedProduct._id,
        sellerId: currentProduct.sellerId,
        previousStock,
        newStock: updatedProduct.stock
      })
    }

    return updatedProduct
  }

  static async cleanupProductImage(publicId, productId, action) {
    try {
      await deleteProductImage(publicId)
    } catch (error) {
      logger.error(`Failed to ${action} product image`, {
        productId,
        publicId,
        error: error.message
      })
    }
  }

  static async deleteProductManager(productId) {
    const product = await AdminRepository.deleteProductByAdmin(productId)

    if (!product) {
      throw new AppError(
        ERROR_MESSAGES.PRODUCT_NOT_FOUND,
        HTTP_STATUS.NOT_FOUND
      )
    }

    return product
  }

  static async updateAdminOrderItemStatus(orderId, itemId, status) {
    const session = await mongoose.startSession()

    try {
      let shouldExpireStripeSession = false
      let updatedOrder

      await session.withTransaction(async () => {
        const order = await AdminRepository.findOrderItem(
          orderId,
          itemId,
          session
        )
        if (!order) {
          throw new AppError(
            ERROR_MESSAGES.ORDER_ITEM_NOT_FOUND,
            HTTP_STATUS.NOT_FOUND
          )
        }

        const item = order.items.find((item) => item._id.toString() === itemId)

        if (order.paymentMethod === "STRIPE") {
          if (
            (item.status === "pending" && status !== "cancelled") ||
            (item.status === "confirmed" && status !== "delivered")
          ) {
            throw new AppError(
              ERROR_MESSAGES.INVALID_ITEM_TRANSITION,
              HTTP_STATUS.BAD_REQUEST
            )
          }
        } else if (order.paymentMethod === "COD") {
          if (
            item.status !== "pending" ||
            !["cancelled", "delivered"].includes(status)
          ) {
            throw new AppError(
              ERROR_MESSAGES.INVALID_ITEM_TRANSITION,
              HTTP_STATUS.BAD_REQUEST
            )
          }
        } else {
          throw new AppError(
            ERROR_MESSAGES.UNSUPPORT_PAYMENT_METHOD,
            HTTP_STATUS.BAD_REQUEST
          )
        }
        if (status === "cancelled" && order.paymentMethod === "STRIPE") {
          if (
            !order.items.every((orderItem) => orderItem.status === "pending")
          ) {
            throw new AppError(
              "A Stripe order can only be cancelled while all items are pending.",
              HTTP_STATUS.CONFLICT
            )
          }

          updatedOrder = await OrderRepository.cancelAllPendingOrderItems(
            orderId,
            session
          )
          await InventoryReservationManager.releaseActiveForOrder(
            orderId,
            session
          )
        } else {
          updatedOrder = await AdminRepository.updateOrderItemStatus(
            orderId,
            itemId,
            item.status,
            status,
            session
          )
        }

        if (!updatedOrder) {
          throw new AppError(
            ERROR_MESSAGES.ORDER_NOT_UPDATED,
            HTTP_STATUS.CONFLICT
          )
        }
        if (status === "cancelled" && order.paymentMethod === "STRIPE") {
          shouldExpireStripeSession = true
        }

        if (status === "cancelled" && order.paymentMethod === "COD") {
          await OrderRepository.restoreOrderItemStock(item, session)
        }
      })
      if (shouldExpireStripeSession) {
        await StripePaymentManager.expireCheckoutSessionForOrder(orderId)
      }

      const updatedItems =
        status === "cancelled" && updatedOrder.paymentMethod === "STRIPE"
          ? updatedOrder.items.filter(
              (orderItem) => orderItem.status === "cancelled"
            )
          : [
              updatedOrder.items.find(
                (orderItem) => orderItem._id.toString() === itemId
              )
            ]

      return {
        _id: updatedOrder._id,
        items: updatedItems
      }
    } finally {
      await session.endSession()
    }
  }

  static async allSellers({ page, limit, status, category, search }) {
    const ALLOWED_STATUS = ["active", "inactive", "all"]

    const safePage = Math.max(1, Number(page) || 1)
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 10))

    const safeStatus = ALLOWED_STATUS.includes(status) ? status : "all"
    const safeCategory = category?.trim() || undefined
    const safeSearch = search?.trim() || undefined

    return await AdminRepository.allSellers({
      page: safePage,
      limit: safeLimit,
      status: safeStatus,
      category: safeCategory,
      search: safeSearch
    })
  }

  static async finOneSeller(id) {
    return await AdminRepository.findOneSeller(id)
  }

  static async editSeller(id, data) {
    let seller = await AdminRepository.editSeller({ id, ...data })
    if (data.password) {
      await transport.sendMail({
        from: process.env.MAIL_FROM,
        to: seller.userId.email,
        subject: "Your new password",

        html: `
        <h2>Password Change</h2>

        <p>Hello ${seller.userId.name},</p>

        <p>Your password has been change by Admin</p>

        <h1>New Password: ${data.password}</h1>
      `
      })
    }
    return seller
  }

  static async findCustomers(options) {
    return await AdminRepository.findCustomers(options)
  }

  static async findOneCustomerOrder(id, page, limit) {
    return AdminRepository.findOneCustomerOrder(id, page, limit)
  }

  static async updateCustomer(id, data) {
    let user = await AdminRepository.updateCustomer(id, data)
    if (data.password) {
      await transport.sendMail({
        from: process.env.MAIL_FROM,
        to: user.email,
        subject: "Your new password",

        html: `
        <h2>Password Change</h2>

        <p>Hello ${user.name},</p>

        <p>Your password has been change by Admin</p>

        <h1>New Password: ${data.password}</h1>
      `
      })
    }
    return user
  }
}
export default AdminManager
