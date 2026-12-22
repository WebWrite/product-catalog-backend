import transport from "../config/mailer.config.js"

const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      })[char]
  )

class EmailManager {
  static async sendWelcomeEmail({ email, name }) {
    const safeName = escapeHtml(name)

    return transport.sendMail({
      from: process.env.MAIL_FROM,
      to: email,
      subject: "Welcome to Product Catalog! 🎉",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 25px; color: #333; line-height: 1.6;">

          <h2 style="color: #2563eb;">Welcome to Product Catalog! 🎉</h2>

         <p>
  Hello
  <strong style="color: #29b100; font-size: 18px;">
    ${safeName}
  </strong>,
</p>

          <p>
            We're delighted to have you on board! Thank you for joining
            Product Catalog. We're excited to be part of your shopping journey.
          </p>

          <p>Enjoy a shopping experience with:</p>

          <ul style="padding-left: 22px;">
            <li>Verified and trusted sellers</li>
            <li>Secure payment options</li>
            <li>Reliable shipping and delivery</li>
          </ul>

          <p>
            We hope you enjoy exploring and discovering products you'll love!
          </p>

          <p>Happy Shopping! 🛍️</p>

          <p style="margin-top: 25px;">
            Kind regards,<br/>
            <strong>The Product Catalog Team</strong>
          </p>

        </div>
      `
    })
  }
}

export default EmailManager
