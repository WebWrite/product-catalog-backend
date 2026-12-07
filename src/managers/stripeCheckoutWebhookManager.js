import mongoose from "mongoose"
import AppError from "../utils/AppError.js"
import { HTTP_STATUS } from "../constants/statusCodes.js"
import OrderRepository from "../repositories/order.repo.js"
import CartRepository from "../repositories/cart.repo.js"
import PaymentRepository from "../repositories/payment.repo.js"
import InventoryReservationRepository from "../repositories/inventoryReservation.repo.js"
import ActivityLog from "../models/AcitivtyLog.js"
import OrderStockManager from "./orderStockManager.js"
import RefundManager from "./refundManager.js"
import refundQueue from "../queues/refundQueue.js"

class StripeCheckoutWebhookManager {
  static async findCheckoutRecords(checkoutSession, dbSession) {
    const reservation = await InventoryReservationRepository.findBySessionId(
      checkoutSession.id,
      dbSession
    )

    if (!reservation) return null

    const payment = await PaymentRepository.findByOrderAndSessionId(
      reservation.orderId,
      checkoutSession.id,
      dbSession
    )

    if (!payment) return null

    const order = await OrderRepository.findOrderById(
      reservation.orderId,
      dbSession
    )

    if (!order) return null

    return { reservation, payment, order }
  }

  static validateCheckoutPayment(checkoutSession, order, payment) {
    if (
      checkoutSession.amount_total !== Math.round(order.total * 100) ||
      checkoutSession.amount_total !== Math.round(payment.amount * 100) ||
      checkoutSession.currency?.toLowerCase() !== payment.currency.toLowerCase()
    ) {
      throw new AppError("Invalid payment details.", HTTP_STATUS.BAD_REQUEST)
    }
  }
  static async handleCheckoutEvent(event, requestId) {
    const checkoutSession = event.data.object

    const isSuccess =
      [
        "checkout.session.completed",
        "checkout.session.async_payment_succeeded"
      ].includes(event.type) && checkoutSession.payment_status === "paid"

    const isAsyncFailed = event.type === "checkout.session.async_payment_failed"

    const isExpired = event.type === "checkout.session.expired"

    const isFailed = isAsyncFailed || isExpired

    if (!isSuccess && !isFailed) return

    const dbSession = await mongoose.startSession()

    let payment
    let order
    let stockFailure = false
    let refundPaymentId = null
    try {
      try {
        await dbSession.withTransaction(async () => {
          stockFailure = false

          const records = await this.findCheckoutRecords(
            checkoutSession,
            dbSession
          )

          if (!records) return

          const {
            reservation,
            payment: checkoutPayment,
            order: checkoutOrder
          } = records

          payment = checkoutPayment
          order = checkoutOrder

          if (payment.status === "refund_pending") {
            refundPaymentId = payment._id
            return
          }

          if (!["pending", "failed"].includes(payment.status)) return

          if (!order || !["pending", "failed"].includes(order.paymentStatus)) {
            return
          }

          if (isFailed) {
            if (isAsyncFailed) {
              if (payment.status === "pending") {
                const updatedPayment =
                  await PaymentRepository.markPaymentFailed(
                    order._id,
                    checkoutSession.id,
                    checkoutSession.payment_intent,
                    dbSession
                  )

                if (!updatedPayment) return
              }

              if (order.paymentStatus === "pending") {
                const updatedOrder =
                  await OrderRepository.markOrderPaymentFailed(
                    order._id,
                    dbSession
                  )

                if (!updatedOrder) {
                  throw new AppError(
                    "Unable to update order payment status.",
                    HTTP_STATUS.CONFLICT
                  )
                }
              }
            }
            if (reservation.status === "reserved") {
              await OrderStockManager.releaseReservation(
                reservation.items,
                dbSession
              )

              const releasedReservation =
                await InventoryReservationRepository.transitionStatus(
                  reservation._id,
                  "reserved",
                  "released",
                  dbSession
                )

              if (!releasedReservation) {
                throw new AppError(
                  "Unable to release inventory reservation.",
                  HTTP_STATUS.CONFLICT
                )
              }
            }

            await ActivityLog.create(
              [
                {
                  userId: order.customerId,
                  action: "STRIPE_PAYMENT_FAILED",
                  target: "Payment",
                  role: "customer",
                  status: "failure",
                  message: isExpired
                    ? "Stripe checkout session expired"
                    : "Stripe asynchronous payment failed",
                  requestId,
                  metadata: {
                    orderId: order._id,
                    paymentId: payment._id,
                    sessionId: checkoutSession.id,
                    stripeEventId: event.id,
                    eventType: event.type
                  }
                }
              ],
              { session: dbSession }
            )

            return
          }
          if (
            checkoutSession.amount_total !== Math.round(order.total * 100) ||
            checkoutSession.amount_total !== Math.round(payment.amount * 100) ||
            checkoutSession.currency?.toLowerCase() !==
              payment.currency.toLowerCase()
          ) {
            throw new AppError(
              "Invalid payment details.",
              HTTP_STATUS.BAD_REQUEST
            )
          }

          if (reservation.status !== "reserved") {
            throw new AppError(
              "Inventory reservation is no longer active.",
              HTTP_STATUS.CONFLICT
            )
          }

          try {
            await OrderStockManager.commitReservation(
              reservation.items,
              dbSession
            )
          } catch (error) {
            if (error.statusCode === HTTP_STATUS.CONFLICT) {
              stockFailure = true
            }

            throw error
          }

          const committedReservation =
            await InventoryReservationRepository.transitionStatus(
              reservation._id,
              "reserved",
              "committed",
              dbSession
            )

          if (!committedReservation) {
            throw new AppError(
              "Unable to commit inventory reservation.",
              HTTP_STATUS.CONFLICT
            )
          }

          await OrderStockManager.createStockHistory(order.items, dbSession)

          await OrderRepository.updateOrderPaymentStatus(
            order._id,
            "completed",
            dbSession
          )

          const updatedPayment =
            await PaymentRepository.updatePaymentByOrderAndSessionId(
              order._id,
              checkoutSession.id,
              { status: "completed" },
              dbSession
            )

          if (!updatedPayment) {
            throw new AppError(
              "Unable to update payment for this Checkout Session.",
              HTTP_STATUS.CONFLICT
            )
          }

          const cart = await CartRepository.getCartForOrder(
            order.customerId,
            dbSession
          )

          const isCartUnchanged = (cartItems, orderItems) => {
            if (cartItems.length !== orderItems.length) return false

            return cartItems.every((cartItem) =>
              orderItems.some(
                (orderItem) =>
                  orderItem.productId.toString() ===
                    cartItem.productId.toString() &&
                  orderItem.quantity === cartItem.quantity
              )
            )
          }

          if (cart?.items?.length && isCartUnchanged(cart.items, order.items)) {
            await CartRepository.clearCartForOrder(order.customerId, dbSession)
          }
          await ActivityLog.create(
            [
              {
                userId: order.customerId,
                action: "STRIPE_PAYMENT_COMPLETED",
                target: "Payment",
                role: "customer",
                status: "success",
                message: "Stripe payment completed successfully",
                requestId,
                metadata: {
                  orderId: order._id,
                  paymentId: payment._id,
                  sessionId: checkoutSession.id,
                  stripeEventId: event.id,
                  amount: payment.amount,
                  currency: payment.currency
                }
              }
            ],
            { session: dbSession }
          )
        })
      } catch (error) {
        if (!stockFailure) throw error

        const paymentIntentId = checkoutSession.payment_intent

        if (!paymentIntentId) {
          throw new Error(
            "PaymentIntent ID is missing for a paid Checkout Session.",
            {
              cause: error
            }
          )
        }
        const refundSession = await mongoose.startSession()

        try {
          await refundSession.withTransaction(async () => {
            const updatedPayment =
              await PaymentRepository.markRefundPendingByOrderId(
                order._id,
                checkoutSession.id,
                paymentIntentId,
                refundSession
              )

            const updatedOrder = await OrderRepository.markOrderRefundPending(
              order._id,
              refundSession
            )
            if (!updatedPayment || !updatedOrder) {
              throw new Error("Unable to persist refund-required state.", {
                cause: error
              })
            }
            const activeReservation =
              await InventoryReservationRepository.findBySessionId(
                checkoutSession.id,
                refundSession
              )

            if (activeReservation) {
              await OrderStockManager.releaseReservation(
                activeReservation.items,
                refundSession
              )

              const releasedReservation =
                await InventoryReservationRepository.transitionStatus(
                  activeReservation._id,
                  "reserved",
                  "released",
                  refundSession
                )

              if (!releasedReservation) {
                throw new Error("Unable to release inventory reservation.")
              }
            }
            await ActivityLog.create(
              [
                {
                  userId: order.customerId,
                  action: "STRIPE_REFUND_REQUIRED",
                  target: "Payment",
                  role: "customer",
                  status: "failure",
                  message:
                    "Stripe payment succeeded but stock was unavailable. Refund required.",
                  requestId,
                  metadata: {
                    orderId: order._id,
                    paymentId: payment._id,
                    sessionId: checkoutSession.id,
                    paymentIntentId,
                    stripeEventId: event.id
                  }
                }
              ],
              { session: refundSession }
            )
          })
        } finally {
          await refundSession.endSession()
        }
        refundPaymentId = payment._id
      }
    } finally {
      await dbSession.endSession()
    }
    if (refundPaymentId) {
      try {
        await RefundManager.processStripeRefund(refundPaymentId)
      } catch (error) {
        if (RefundManager.isRetryableStripeError(error)) {
          await refundQueue.add(
            "process-refund",
            { paymentId: refundPaymentId.toString() },
            { jobId: `refund-${refundPaymentId}` }
          )
          console.error(
            "Immediate refund failed. Added retry job:",
            error.message
          )
        } else {
          throw error
        }
      }
    }
  }
  static async handlePaymentIntentFailed(event, requestId) {
    const paymentIntent = event.data.object
    const { orderId, reservationId } = paymentIntent.metadata || {}

    if (!orderId || !reservationId) return

    const dbSession = await mongoose.startSession()

    try {
      await dbSession.withTransaction(async () => {
        const reservations = await InventoryReservationRepository.findByOrderId(
          orderId,
          dbSession
        )

        const reservation = reservations.find(
          (item) => item._id.toString() === reservationId
        )

        if (!reservation || reservation.status !== "reserved") return

        const payment = await PaymentRepository.findByOrderAndSessionId(
          orderId,
          reservation.stripeSessionId,
          dbSession
        )

        const order = await OrderRepository.findOrderById(orderId, dbSession)

        if (!payment || !order) return

        if (
          !["pending", "failed"].includes(payment.status) ||
          !["pending", "failed"].includes(order.paymentStatus)
        ) {
          return
        }

        if (
          payment.paymentIntentId &&
          payment.paymentIntentId !== paymentIntent.id
        ) {
          return
        }

        // Duplicate failed event: no additional updates or logs.
        if (payment.status === "failed" && order.paymentStatus === "failed") {
          return
        }

        if (payment.status === "pending") {
          const updatedPayment = await PaymentRepository.markPaymentFailed(
            orderId,
            reservation.stripeSessionId,
            paymentIntent.id,
            dbSession
          )

          if (!updatedPayment) return
        }

        if (order.paymentStatus === "pending") {
          const updatedOrder = await OrderRepository.markOrderPaymentFailed(
            orderId,
            dbSession
          )

          if (!updatedOrder) {
            throw new AppError(
              "Unable to update order payment status.",
              HTTP_STATUS.CONFLICT
            )
          }
        }

        await ActivityLog.create(
          [
            {
              userId: order.customerId,
              action: "STRIPE_PAYMENT_FAILED",
              target: "Payment",
              role: "customer",
              status: "failure",
              message: "Stripe card payment attempt failed",
              requestId,
              metadata: {
                orderId: order._id,
                paymentId: payment._id,
                sessionId: reservation.stripeSessionId,
                paymentIntentId: paymentIntent.id,
                stripeEventId: event.id,
                eventType: event.type
              }
            }
          ],
          { session: dbSession }
        )
      })
    } finally {
      await dbSession.endSession()
    }
  }
}

export default StripeCheckoutWebhookManager
