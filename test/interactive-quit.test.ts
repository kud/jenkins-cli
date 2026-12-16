import test from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtempSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const cli = join(root, "bin", "jenkins-cli.ts")

// Ink needs a terminal on stdin; the pipe only has to claim to be one.
const asTerminal = `data:text/javascript,${encodeURIComponent(
  "process.stdin.isTTY = process.stdout.isTTY = true; process.stdin.setRawMode = () => process.stdin",
)}`

for (const args of [["interactive", "api-gateway"], ["--interactive"]])
  test(
    `q leaves \`jenkins ${args.join(" ")}\` while a request is pending`,
    { timeout: 20000 },
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "jenkins-cli-quit-"))
      let asked = () => {}
      const request = new Promise<void>((done) => (asked = done))
      const server = createServer(() => asked()) // never answers
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
      const { port } = server.address() as AddressInfo
      const child = spawn(
        process.execPath,
        ["--import", "tsx", "--import", asTerminal, cli, ...args],
        {
          cwd: root,
          env: {
            PATH: dir, // an empty folder: no browser can be opened
            HOME: dir,
            XDG_CONFIG_HOME: dir,
            JENKINS_URL: `http://127.0.0.1:${port}`,
            JENKINS_USER: "demo",
            JENKINS_API_TOKEN: "demo",
            JENKINS_TIMEOUT: "60000",
          },
        },
      )
      let output = ""
      child.stdout.on("data", (d) => (output += d))
      child.stderr.on("data", (d) => (output += d))
      const closed = new Promise<number | null>((done) =>
        child.on("close", done),
      )
      try {
        await Promise.race([request, closed])
        const start = Date.now()
        child.stdin.write("q")
        const code = await Promise.race([
          closed,
          new Promise((done) => setTimeout(done, 5000, "still running")),
        ])
        assert.equal(code, 0, output)
        assert.ok(Date.now() - start < 5000)
        assert.match(output.slice(-60), /\x1b\[\?1049l/, "screen is restored")
      } finally {
        child.kill("SIGKILL")
        server.closeAllConnections()
        server.close()
      }
    },
  )
