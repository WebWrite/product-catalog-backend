import UserRepository from "../repositories/user.repo.js"
import UserUtil from "../utils/user.util.js"
import bcrypt from "bcryptjs"
import Token from "../helpers/token.js"
import mongoose from "mongoose"
import OtpUtils from "../utils/otp.util.js"
import { ERROR_MESSAGES } from "../constants/errorMessages.js"
import AppError from "../utils/AppError.js"
import { HTTP_STATUS } from "../constants/statusCodes.js"
import CartRepository from "../repositories/cart.repo.js"
import CartManager from "./cartManager.js"
import emailQueue from "../queues/email.queue.js"

class UserManager {
  static async registerUser(data, session, { sendOtp = true } = {}) {
    let isUser = await UserUtil.findUserWitEmail(data.email)
    if (isUser) {
      throw new AppError(
        ERROR_MESSAGES.EMAIL_ALREADY_EXISTS,
        HTTP_STATUS.CONFLICT
      )
    }
    const hashedPassword = await bcrypt.hash(data.password, 10)
    data.password = hashedPassword
    const user = await UserRepository.createUser(data, session)
    if (sendOtp && !session) {
      await OtpUtils.sendOtp(data.name, data.email, "signup")
    }
    return user
  }

  static async createSellerProfile(data) {
    const { name, email, password, storeName, storeType } = data

    const session = await mongoose.startSession()
    let createdUser
    try {
      await session.withTransaction(async () => {
        const user = await this.registerUser(
          {
            name,
            email,
            password,
            role: "seller"
          },
          session,
          { sendOtp: false }
        )
        createdUser = user
        await UserRepository.createSellerProfile(
          {
            storeName,
            storeType,
            userId: user._id
          },
          session
        )
      })
      await OtpUtils.sendOtp(name, email, "signup")
    } finally {
      await session.endSession()
    }
    return {
      id: createdUser.id,
      email: createdUser.email,
      role: createdUser.role
    }
  }
  static async Login(data) {
    const user = await UserUtil.verifyCredentialsForLogin(data)
    if (user.status == "inactive") {
      throw new AppError(ERROR_MESSAGES.ACCOUNT_INACTIVE, HTTP_STATUS.FORBIDDEN)
    }
    const accessToken = Token.getAccessToken(user._id, user.role)
    const refreshToken = Token.getRefreshToken(user._id, user.role)
    await UserRepository.updateRefreshToken(user._id, refreshToken)
    if (data.items?.length && user.role === "customer") {
      await CartManager.merge(user._id, data.items)
    }
    const cart = await CartRepository.findUserCartCount(user._id)
    return {
      user,
      cart,
      accessToken,
      refreshToken
    }
  }
  static async invalidateRefreshToken(refreshToken) {
    await UserRepository.invalidateRefreshToken(refreshToken)
  }
  static async updateRefreshToken(user) {
    const accessToken = Token.getAccessToken(user.id, user.role)
    const refreshToken = Token.getRefreshToken(user.id, user.role)
    await UserRepository.updateRefreshToken(user.id, refreshToken)
    return {
      accessToken,
      refreshToken
    }
  }
  static async verifyEmail(data) {
    const { email, otp } = data
    await OtpUtils.verifyOtp(email, otp, "signup")
    let user = await UserRepository.updateVerifyStatus(email)
    await emailQueue.add(
      "send-email",
      {
        type: "welcome",
        userId: user.id,
        name: user.name,
        email: user.email
      },
      {
        jobId: `welcome-${user.id}`
      }
    )
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      isVerified: user.isVerified,
      status: user.status
    }
  }
  static async sendLoginOtp(data) {
    const user = await UserUtil.findUserWitEmail(data.email)
    if (!user) {
      throw new AppError(ERROR_MESSAGES.USER_NOT_FOUND, HTTP_STATUS.NOT_FOUND)
    }
    if (user.status == "inactive") {
      throw new AppError(ERROR_MESSAGES.ACCOUNT_INACTIVE, HTTP_STATUS.FORBIDDEN)
    }
    if (!user.isVerified) {
      throw new AppError(ERROR_MESSAGES.VERIFY_EMAIL, HTTP_STATUS.BAD_REQUEST)
    }
    await OtpUtils.sendOtp(user.name, user.email, "signin")
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      isVerified: user.isVerified,
      status: user.status
    }
  }

  static async verifyLoginOtp(data) {
    const { email, otp } = data
    const user = await UserUtil.findUserWitEmail(email)
    if (!user) {
      throw new AppError(ERROR_MESSAGES.USER_NOT_FOUND, HTTP_STATUS.NOT_FOUND)
    }
    if (user.status == "inactive") {
      throw new AppError(ERROR_MESSAGES.ACCOUNT_INACTIVE, HTTP_STATUS.FORBIDDEN)
    }
    await OtpUtils.verifyOtp(email, otp, "signin")
    const accessToken = Token.getAccessToken(user._id, user.role)
    const refreshToken = Token.getRefreshToken(user._id, user.role)
    await UserRepository.updateRefreshToken(user._id, refreshToken)
    if (data.items?.length && user.role === "customer") {
      await CartManager.merge(user._id, data.items)
    }
    const cart = await CartRepository.findUserCartCount(user._id)

    return {
      user,
      cart,
      accessToken,
      refreshToken
    }
  }

  static async resendEmailOtp(data) {
    let user = await UserUtil.findUserWitEmail(data.email)
    if (!user) {
      throw new AppError(ERROR_MESSAGES.USER_NOT_FOUND, HTTP_STATUS.NOT_FOUND)
    }
    await OtpUtils.sendOtp(user.name, data.email, "signup")
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      isVerified: user.isVerified,
      status: user.status
    }
  }

  static async findUserById(id) {
    const [user, cart] = await Promise.all([
      UserRepository.finUserbyId(id),
      CartRepository.findUserCartCount(id)
    ])

    if (!user) {
      throw new AppError("User not found", 404)
    }

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      isVerified: user.isVerified,
      status: user.status,
      cart,
      createdAt: user.createdAt
    }
  }

  static async UpdateProfile(id, data) {
    let user = await UserRepository.finUserbyId(id)
    if (!user) {
      throw new AppError(ERROR_MESSAGES.USER_NOT_FOUND, HTTP_STATUS.NOT_FOUND)
    }
    const passwordChanged = Boolean(data.oldPassword)
    if (passwordChanged) {
      let verify = await bcrypt.compare(data.oldPassword, user.password)
      if (!verify) {
        throw new AppError(
          ERROR_MESSAGES.INVALID_PASSWORD,
          HTTP_STATUS.BAD_REQUEST
        )
      }
      const hashedPassword = await bcrypt.hash(data.newPassword, 10)
      data.newPassword = hashedPassword
    }
    let updatedUser = await UserRepository.UpdateUser(id, data)
    if (!updatedUser) {
      throw new AppError(ERROR_MESSAGES.USER_NOT_FOUND, HTTP_STATUS.NOT_FOUND)
    }
    let cart = await CartRepository.findUserCartCount(id)

    return {
      id: updatedUser.id,
      name: updatedUser.name,
      email: updatedUser.email,
      role: updatedUser.role,
      isVerified: updatedUser.isVerified,
      status: updatedUser.status,
      cart,
      createdAt: updatedUser.createdAt
    }
  }
}

export default UserManager
