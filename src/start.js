import { spawn } from "node:child_process"

const scripts = ["src/server.js", "src/workers/refundWorker.js"]
const children = scripts.map((script) =>
  spawn(process.execPath, [script], { stdio: "inherit" })
)

let exitCode
let running = children.length

function stop(code) {
  exitCode ??= code
  children.forEach((child) => child.kill("SIGTERM"))
}

for (const child of children) {
  child.on("error", (err) => {
    console.error("Unable to start process:", err)
    stop(1)
  })

  child.on("exit", (code) => {
    stop(code || 1)
    if (--running === 0) process.exit(exitCode)
  })
}

process.on("SIGINT", () => stop(0))
process.on("SIGTERM", () => stop(0))
