import InventoryReservation from "../models/InventoryReservation.js"

class InventoryReservationRepository {
  static createReservation(data, session) {
    return InventoryReservation.create([data], { session })
  }

  static findBySessionId(stripeSessionId, session) {
    return InventoryReservation.findOne({ stripeSessionId }).session(
      session ?? null
    )
  }

  static findByOrderId(orderId, session) {
    return InventoryReservation.find({ orderId }).session(session ?? null)
  }

  static findLatestByOrderId(orderId, session) {
    return InventoryReservation.findOne({ orderId })
      .sort({ createdAt: -1 })
      .session(session ?? null)
  }

  static updateSessionId(reservationId, stripeSessionId, session) {
    return InventoryReservation.findOneAndUpdate(
      {
        _id: reservationId,
        stripeSessionId: null
      },
      {
        $set: { stripeSessionId }
      },
      {
        returnDocument: "after",
        runValidators: true,
        session
      }
    )
  }

  static transitionStatus(id, currentStatus, newStatus, session) {
    return InventoryReservation.findOneAndUpdate(
      {
        _id: id,
        status: currentStatus
      },
      {
        $set: { status: newStatus }
      },
      {
        returnDocument: "after",
        runValidators: true,
        session
      }
    )
  }
  static findActiveByOrderId(orderId, session) {
    return InventoryReservation.findOne({
      orderId,
      status: "reserved"
    }).session(session ?? null)
  }
}

export default InventoryReservationRepository
