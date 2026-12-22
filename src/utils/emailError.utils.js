const NON_RETRYABLE_CODES = ["EAUTH", "EENVELOPE"]

export const isNonRetryableEmailError = (error) => {
  const responseCode = Number(error.responseCode)

  if (responseCode >= 500 && responseCode < 600) {
    return true
  }

  if (NON_RETRYABLE_CODES.includes(error.code)) {
    return true
  }

  return false
}
