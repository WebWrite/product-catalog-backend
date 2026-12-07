import AppError from "../utils/AppError.js"
import { HTTP_STATUS } from "../constants/statusCodes.js"
import stripe from "../config/stripe.js"
import RefundManager from "./refundManager.js"
import StripeCheckoutWebhookManager from "./stripeCheckoutWebhookManager.js"

class StripeWebhookManager {
  static async handleStripeWebhook(rawBody, signature, requestId) {
    let event

    try {
      event = stripe.webhooks.constructEvent(
        rawBody,
        signature,
        process.env.STRIPE_WEBHOOK_SECRET
      )
    } catch {
      throw new AppError(
        "Invalid Stripe webhook signature.",
        HTTP_STATUS.BAD_REQUEST
      )
    }

    const refundEvents = ["refund.created", "refund.updated", "refund.failed"]
    if (event.type === "payment_intent.payment_failed") {
      return StripeCheckoutWebhookManager.handlePaymentIntentFailed(
        event,
        requestId
      )
    }
    if (refundEvents.includes(event.type)) {
      return RefundManager.handleStripeRefundWebhook(event)
    }
    return StripeCheckoutWebhookManager.handleCheckoutEvent(event, requestId)
  }
}

export default StripeWebhookManager
