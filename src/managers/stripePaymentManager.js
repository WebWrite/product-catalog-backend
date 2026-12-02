import AppError from "../utils/AppError.js"
import { HTTP_STATUS } from "../constants/statusCodes.js"
import OrderRepository from "../repositories/order.repo.js"
import CartRepository from "../repositories/cart.repo.js"
import PaymentRepository from "../repositories/payment.repo.js"
import ActivityLog from "../models/AcitivtyLog.js"
import stripe from "../config/stripe.js"
import {
  SHIPPING_COST,
  getProductSize,
  generateRequestHash
} from "../utils/order.helper.js"
import mongoose from "mongoose"
import OrderStockManager from "./orderStockManager.js"
import InventoryReservationRepository from "../repositories/inventoryReservation.repo.js"

class StripePaymentManager {
  static async createStripeCheckout(
    customerId,
    data,
    requestId,
    idempotencyKey
  ) {
    const requestHash = generateRequestHash(data)

    const existingOrder = await OrderRepository.findByIdempotencyKey(
      customerId,
      idempotencyKey
    )

    if (existingOrder) {
      if (existingOrder.requestHash !== requestHash) {
        throw new AppError(
          "Idempotency key already used with different checkout data.",
          HTTP_STATUS.CONFLICT
        )
      }

      const reservation =
        await InventoryReservationRepository.findActiveByOrderId(
          existingOrder._id
        )

      if (!reservation) {
        throw new AppError(
          "No active inventory reservation found for this order.",
          HTTP_STATUS.CONFLICT
        )
      }

      const payment = await PaymentRepository.findByOrderId(existingOrder._id)

      if (payment?.sessionId) {
        const checkoutSession = await stripe.checkout.sessions.retrieve(
          payment.sessionId
        )

        if (checkoutSession.status === "open" && checkoutSession.url) {
          return {
            orderId: existingOrder._id,
            checkoutUrl: checkoutSession.url,
            replayed: true
          }
        }
      }

      if (reservation.stripeSessionId) {
        const checkoutSession = await stripe.checkout.sessions.retrieve(
          reservation.stripeSessionId
        )

        if (checkoutSession.status === "open" && checkoutSession.url) {
          return {
            orderId: existingOrder._id,
            checkoutUrl: checkoutSession.url,
            replayed: true
          }
        }
      }

      throw new AppError(
        "Existing checkout session is no longer available.",
        HTTP_STATUS.CONFLICT
      )
    }
    const cart = await CartRepository.getCartForOrder(customerId)

    if (!cart?.items?.length) {
      throw new AppError("Your cart is empty.", HTTP_STATUS.BAD_REQUEST)
    }

    const products = await OrderRepository.findProductsForOrder(
      cart.items.map((item) => item.productId)
    )

    const items = cart.items.map((cartItem) => {
      const product = products.find(
        (item) => item._id.toString() === cartItem.productId.toString()
      )

      if (!product || product.status !== "active") {
        throw new AppError(
          "One or more products are unavailable.",
          HTTP_STATUS.BAD_REQUEST
        )
      }

      if (product.stock - product.reservedStock < cartItem.quantity) {
        throw new AppError(
          `Insufficient stock for ${product.name}.`,
          HTTP_STATUS.CONFLICT
        )
      }

      return {
        productId: product._id,
        sellerId: product.sellerId,
        name: product.name,
        price: product.price,
        quantity: cartItem.quantity,
        itemTotal: product.price * cartItem.quantity,
        size: getProductSize(product, cartItem.size),
        status: "pending"
      }
    })

    const subtotal = items.reduce((sum, item) => sum + item.itemTotal, 0)

    const total = subtotal + SHIPPING_COST

    const paymentExpiresAt = new Date(Date.now() + 30 * 60 * 1000)

    let order
    let reservation

    const dbSession = await mongoose.startSession()

    try {
      await dbSession.withTransaction(async () => {
        await OrderStockManager.reserveStock(items, dbSession)

        const [createdOrder] = await OrderRepository.createOrder(
          {
            customerId,
            items,
            shippingAddress: {
              ...data.shippingAddress,
              phone: `+92${data.shippingAddress.phone}`
            },
            subtotal,
            shippingCost: SHIPPING_COST,
            total,
            paymentMethod: "STRIPE",
            paymentStatus: "pending",
            paymentExpiresAt,
            idempotencyKey,
            requestHash
          },
          dbSession
        )

        order = createdOrder

        const [createdReservation] =
          await InventoryReservationRepository.createReservation(
            {
              orderId: order._id,
              items: OrderStockManager.aggregateItems(items),
              stripeSessionId: null,
              status: "reserved"
            },
            dbSession
          )

        reservation = createdReservation
      })
    } finally {
      await dbSession.endSession()
    }

    const lineItems = items.map((item) => ({
      price_data: {
        currency: "pkr",
        product_data: { name: item.name },
        unit_amount: Math.round(item.price * 100)
      },
      quantity: item.quantity
    }))

    lineItems.push({
      price_data: {
        currency: "pkr",
        product_data: { name: "Delivery" },
        unit_amount: Math.round(SHIPPING_COST * 100)
      },
      quantity: 1
    })

    const checkoutSession = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        line_items: lineItems,
        expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
        success_url: `${process.env.CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${process.env.CLIENT_URL}/payment/cancelled`,
        metadata: {
          orderId: order._id.toString(),
          reservationId: reservation._id.toString()
        }
      },
      {
        idempotencyKey: `checkout-create:${order._id}`
      }
    )
    const reserveSession = await mongoose.startSession()

    try {
      await reserveSession.withTransaction(async () => {
        const updatedReservation =
          await InventoryReservationRepository.updateSessionId(
            reservation._id,
            checkoutSession.id,
            reserveSession
          )

        if (!updatedReservation) {
          throw new AppError(
            "Unable to attach Stripe session to inventory reservation.",
            HTTP_STATUS.CONFLICT
          )
        }

        await PaymentRepository.createPayment(
          {
            orderId: order._id,
            provider: "stripe",
            sessionId: checkoutSession.id,
            amount: total,
            currency: "PKR",
            status: "pending",
            paymentExpiresAt
          },
          reserveSession
        )
      })
    } finally {
      await reserveSession.endSession()
    }
    await ActivityLog.create({
      userId: customerId,
      action: "STRIPE_CHECKOUT_CREATED",
      target: "Payment",
      role: "customer",
      status: "success",
      message: "Customer created a Stripe checkout session",
      requestId,
      metadata: {
        orderId: order._id,
        sessionId: checkoutSession.id,
        paymentMethod: "STRIPE",
        total
      }
    })

    return {
      orderId: order._id,
      checkoutUrl: checkoutSession.url
    }
  }

  static async retryStripePayment(customerId, orderId, requestId) {
    if (!mongoose.isValidObjectId(orderId)) {
      throw new AppError("Invalid order ID.", HTTP_STATUS.BAD_REQUEST)
    }

    const order = await OrderRepository.findCustomerOrder(orderId, customerId)

    if (!order) {
      throw new AppError("Order not found.", HTTP_STATUS.NOT_FOUND)
    }

    const payment = await PaymentRepository.findByOrderId(order._id)

    if (!payment) {
      throw new AppError(
        "Payment record not found for this order.",
        HTTP_STATUS.NOT_FOUND
      )
    }
    const reservations = await InventoryReservationRepository.findByOrderId(
      order._id
    )

    let activeReservation = reservations.find(
      (reservation) => reservation.status === "reserved"
    )

    if (
      ["refund_pending", "refund_failed", "refunded"].includes(payment?.status)
    ) {
      throw new AppError(
        "Payment cannot be retried because a refund is pending or has already been issued.",
        HTTP_STATUS.CONFLICT
      )
    }

    const allItemsPending =
      order.items.length > 0 &&
      order.items.every((item) => item.status === "pending")

    if (!allItemsPending) {
      throw new AppError(
        "Payment cannot be retried because some order items are no longer pending.",
        HTTP_STATUS.CONFLICT
      )
    }
    if (order.paymentMethod !== "STRIPE") {
      throw new AppError(
        "This order does not use Stripe.",
        HTTP_STATUS.BAD_REQUEST
      )
    }

    if (order.paymentStatus === "completed") {
      throw new AppError(
        "This order has already been paid.",
        HTTP_STATUS.CONFLICT
      )
    }

    if (order.paymentStatus !== "pending" && order.paymentStatus !== "failed") {
      throw new AppError(
        "Payment cannot be retried for this order.",
        HTTP_STATUS.CONFLICT
      )
    }

    const sessionId = activeReservation?.stripeSessionId || payment.sessionId

    if (sessionId) {
      const existingSession = await stripe.checkout.sessions.retrieve(sessionId)

      if (existingSession.status === "open" && existingSession.url) {
        return {
          orderId: order._id,
          checkoutUrl: existingSession.url
        }
      }

      if (existingSession.status === "complete") {
        throw new AppError(
          "This checkout session is already completed. Payment confirmation is pending.",
          HTTP_STATUS.CONFLICT
        )
      }

      if (existingSession.status === "expired" && activeReservation) {
        const dbSession = await mongoose.startSession()

        try {
          await dbSession.withTransaction(async () => {
            const released =
              await InventoryReservationRepository.transitionStatus(
                activeReservation._id,
                "reserved",
                "released",
                dbSession
              )

            if (!released) {
              throw new AppError(
                "Reservation was already processed. Please retry.",
                HTTP_STATUS.CONFLICT
              )
            }

            await OrderStockManager.releaseReservation(
              activeReservation.items,
              dbSession
            )
          })

          activeReservation = null
        } finally {
          await dbSession.endSession()
        }
      }
    }

    if (activeReservation) {
      throw new AppError(
        "An active inventory reservation already exists for this order.",
        HTTP_STATUS.CONFLICT
      )
    }

    let reservation

    const dbSession = await mongoose.startSession()

    try {
      await dbSession.withTransaction(async () => {
        const existingReservation =
          await InventoryReservationRepository.findActiveByOrderId(
            order._id,
            dbSession
          )

        if (existingReservation) {
          throw new AppError(
            "An active inventory reservation already exists for this order.",
            HTTP_STATUS.CONFLICT
          )
        }

        await OrderStockManager.reserveStock(order.items, dbSession)

        const [createdReservation] =
          await InventoryReservationRepository.createReservation(
            {
              orderId: order._id,
              items: OrderStockManager.aggregateItems(order.items),
              stripeSessionId: null,
              status: "reserved"
            },
            dbSession
          )

        reservation = createdReservation

        const updatedOrder = await OrderRepository.updateOrderForPaymentRetry(
          order._id,
          paymentExpiresAt,
          dbSession
        )

        if (!updatedOrder) {
          throw new AppError(
            "Unable to prepare order for payment retry.",
            HTTP_STATUS.CONFLICT
          )
        }
      })
    } finally {
      await dbSession.endSession()
    }

    const lineItems = order.items.map((item) => ({
      price_data: {
        currency: "pkr",
        product_data: {
          name: item.name
        },
        unit_amount: Math.round(item.price * 100)
      },
      quantity: item.quantity
    }))
    lineItems.push({
      price_data: {
        currency: "pkr",
        product_data: {
          name: "Delivery"
        },
        unit_amount: Math.round(order.shippingCost * 100)
      },
      quantity: 1
    })

    const checkoutSession = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: lineItems,
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
      success_url: `${process.env.CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.CLIENT_URL}/payment/cancelled`,
      metadata: {
        orderId: order._id.toString()
      }
    })

    const paymentExpiresAt = new Date(Date.now() + 30 * 60 * 1000)

    const updatedPayment = await PaymentRepository.updatePaymentByOrderId(
      order._id,
      {
        sessionId: checkoutSession.id,
        status: "pending",
        paymentExpiresAt
      }
    )

    if (!updatedPayment) {
      throw new AppError(
        "Payment record not found for this order.",
        HTTP_STATUS.NOT_FOUND
      )
    }

    const updatedOrder = await OrderRepository.updateOrderForPaymentRetry(
      order._id,
      paymentExpiresAt
    )

    if (!updatedOrder) {
      throw new AppError(
        "Unable to prepare order for payment retry.",
        HTTP_STATUS.CONFLICT
      )
    }

    await ActivityLog.create({
      userId: customerId,
      action: "STRIPE_PAYMENT_RETRY_CREATED",
      target: "Payment",
      role: "customer",
      status: "success",
      message: "Customer retried Stripe payment",
      requestId,
      metadata: {
        orderId: order._id,
        sessionId: checkoutSession.id
      }
    })

    return {
      orderId: order._id,
      checkoutUrl: checkoutSession.url
    }
  }
}

export default StripePaymentManager
