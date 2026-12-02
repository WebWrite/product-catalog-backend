import mongoose from "mongoose"

const reservationItemSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true
    },
    quantity: {
      type: Number,
      required: true,
      min: 1
    }
  },
  { _id: false }
)

const inventoryReservationSchema = new mongoose.Schema(
  {
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      required: true,
      index: true
    },
    items: {
      type: [reservationItemSchema],
      required: true,
      validate: {
        validator: (items) => items.length > 0,
        message: "At least one reservation item is required"
      }
    },
    stripeSessionId: {
      type: String,
      required: true,
      unique: true
    },
    status: {
      type: String,
      enum: ["reserved", "committed", "released"],
      default: "reserved",
      required: true
    }
  },
  { timestamps: true }
)

inventoryReservationSchema.index({ status: 1, createdAt: 1 })

const InventoryReservation = mongoose.model(
  "InventoryReservation",
  inventoryReservationSchema
)

export default InventoryReservation
