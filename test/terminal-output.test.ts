import test from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createServer, type RequestListener } from "node:http"
import type { AddressInfo } from "node:net"
import { createSpinner } from "../src/spinner.js"
import { FakeTerminal } from "./helpers/fake-terminal.js"
import { cli, credentials, root, run, sandbox } from "./helpers/run-cli.js"

const serve = async (
  handler: RequestListener,
  check: (url: string) => Promise<void>,
) => {
  const server = createServer(handler)
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  try {
    await check(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

// Spinners stay quiet in CI, where these tests run too.
const withoutCi = async (fn: () => Promise<void>) => {
  const { CI, TERM } = process.env
  delete process.env.CI
  process.env.TERM = "xterm-256color"
  try {
    await fn()
  } finally {
    if (CI !== undefined) process.env.CI = CI
    if (TERM === undefined) delete process.env.TERM
    else process.env.TERM = TERM
  }
}

test("a spinner longer than the window leaves nothing behind", () =>
  withoutCi(async () => {
    const terminal = Object.assign(new FakeTerminal(20, 5), { isTTY: true })
    const spinner = createSpinner("Crawling jobs… 1234 found (56)", terminal)
    await new Promise((done) => setTimeout(done, 300))
    assert.match(terminal.text().join("\n"), /^. Crawling jobs… 12$/)
    spinner.stop()
    assert.deepEqual(terminal.text(), [])
    assert.equal(terminal.cursorVisible, true)
  }))

for (const [signal, code] of [
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const)
  test(`${signal} under a spinner gives the cursor back`, async () => {
    const script = `
      process.stderr.isTTY = true
      const { withSpinner } = await import("./src/spinner.ts")
      void withSpinner("Fetching…", () => new Promise((r) => setTimeout(r, 20000)))
    `
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "--input-type=module", "-e", script],
      {
        cwd: root,
        env: { ...sandbox().env, CI: "", TERM: "xterm-256color" },
      },
    )
    let stderr = ""
    child.stderr.on("data", (chunk) => {
      const first = !stderr.includes("Fetching")
      stderr += chunk
      if (first && stderr.includes("Fetching")) child.kill(signal)
    })
    const exit = await new Promise((done) => child.on("close", done))
    assert.equal(exit, code)
    assert.ok(stderr.endsWith("\x1b[?25h"), JSON.stringify(stderr.slice(-40)))
  })

test("a reader that stops early ends the command without a stack trace", () =>
  serve(
    (_req, res) => res.end("a line of the log\n".repeat(200_000)),
    async (url) => {
      const child = spawn(
        process.execPath,
        ["--import", "tsx", cli, ...credentials(url), "console", "job", "1"],
        { cwd: root, env: sandbox().env },
      )
      let stderr = ""
      child.stderr.on("data", (chunk) => (stderr += chunk))
      child.stdout.once("data", () => child.stdout.destroy())
      const exit = await new Promise((done) => child.on("close", done))
      assert.doesNotMatch(stderr, /EPIPE/)
      assert.equal(exit, 141)
    },
  ))

test("logs -f leaves a piped log as Jenkins wrote it", () =>
  serve(
    (req, res) => {
      if (req.url!.includes("progressiveText"))
        return res.end("\x1b[32mBUILD SUCCESS\x1b[0m\n+ docker pull x\n")
      res.setHeader("content-type", "application/json")
      res.end(JSON.stringify({ number: 7, building: false }))
    },
    async (url) => {
      const args = [...credentials(url), "logs", "job", "7", "-f"]
      // Icons are off in CI, in a dumb terminal and in VS Code's.
      const env = {
        ...sandbox().env,
        CI: "",
        TERM: "xterm-256color",
        TERM_PROGRAM: "",
      }
      const plain = await run(args, env)
      assert.equal(
        plain.stdout,
        "\x1b[32mBUILD SUCCESS\x1b[0m\n+ docker pull x\n",
      )
      const pretty = await run(["--pretty", ...args], env)
      assert.match(pretty.stdout, /^✅ BUILD SUCCESS\n🐳/)
    },
  ))

test("logs -f keeps a line whole when it arrives in two parts", () =>
  serve(
    (req, res) => {
      const url = new URL(req.url!, "http://x")
      if (!url.pathname.endsWith("progressiveText")) {
        res.setHeader("content-type", "application/json")
        return res.end(JSON.stringify({ number: 7, building: false }))
      }
      const first = url.searchParams.get("start") === "0"
      res.setHeader("x-text-size", first ? "10" : "20")
      if (first) res.setHeader("x-more-data", "true")
      // Cut inside a colour sequence; the last line has no line break.
      res.end(first ? "one \x1b[3" : "1mred\nlast")
    },
    async (url) => {
      const args = ["--pretty", ...credentials(url), "logs", "job", "7", "-f"]
      const res = await run(args, sandbox().env)
      assert.equal(res.code, 0, res.stderr)
      assert.equal(res.stdout, "one red\nlast")
    },
  ))
