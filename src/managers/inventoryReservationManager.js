import mongoose from "mongoose"
import InventoryReservationRepository from "../repositories/inventoryReservation.repo.js"
import OrderStockManager from "./orderStockManager.js"

class InventoryReservationManager {
  static async releaseActiveForOrder(orderId, session) {
    const reservation =
      await InventoryReservationRepository.findActiveByOrderId(orderId, session)

    if (!reservation) return false

    const released = await InventoryReservationRepository.transitionStatus(
      reservation._id,
      "reserved",
      "released",
      session
    )

    if (!released) return false

    await OrderStockManager.releaseReservation(reservation.items, session)
    return true
  }

  static async releaseIfStillReserved(reservationId) {
    if (!mongoose.isValidObjectId(reservationId)) {
      throw new Error("Invalid inventory reservation ID")
    }

    const session = await mongoose.startSession()

    try {
      let released = false

      await session.withTransaction(async () => {
        const reservation =
          await InventoryReservationRepository.transitionStatus(
            reservationId,
            "reserved",
            "released",
            session
          )

        if (!reservation) return

        await OrderStockManager.releaseReservation(reservation.items, session)
        released = true
      })

      return { released }
    } finally {
      await session.endSession()
    }
  }
}

export default InventoryReservationManager
