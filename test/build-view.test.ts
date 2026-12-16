import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { formatBuild } from "../src/build-view.js"
import { formatWhen, type View } from "../src/view.js"
import { credentials, run, sandbox } from "./helpers/run-cli.js"

const job = "acme/api-gateway/main"
const terminal: View = { terminal: true, color: false, ascii: false, width: 80 }
const piped: View = { ...terminal, terminal: false }

const started = new Date(2026, 11, 16, 14, 2, 10).getTime()
const now = new Date(2026, 11, 16, 16, 30).getTime()
const param = (type: string, name: string, value?: unknown) => ({
  _class: `hudson.model.${type}ParameterValue`,
  name,
  ...(value === undefined ? {} : { value }),
})
const failed = {
  number: 951,
  result: "FAILURE",
  building: false,
  duration: 2422000,
  timestamp: started,
  actions: [
    {},
    { causes: [{ shortDescription: "Started by user Robin" }] },
    {
      parameters: [
        param("String", "BRANCH", "main"),
        param("Boolean", "CACHE", false),
        param("String", "NOTE", ""),
        param("Password", "DEPLOY_KEY"),
      ],
    },
  ],
}
const withParameters = (...parameters: object[]) => ({
  ...failed,
  actions: [{ parameters }],
})
const show = (view: View, build: object, options = {}) =>
  formatBuild(view, build, { job, now, ...options }).join("\n")

test("status at a terminal", () => {
  assert.equal(
    show(terminal, failed),
    `  ✗ acme/api-gateway/main #951 · failed · 40m 22s

  Started  today 14:02
  Cause    Started by user Robin

  Parameters

  BRANCH      main
  CACHE       false
  NOTE        ""
  DEPLOY_KEY  (hidden)

  Why: jenkins why acme/api-gateway/main 951`,
  )
})

test("status through a pipe is words only, one fact per line", () => {
  assert.equal(
    show(piped, failed),
    `acme/api-gateway/main #951 · failed · 40m 22s

Started  ${new Date(started).toISOString().replace(".000", "")}
Cause    Started by user Robin
Param    BRANCH=main
Param    CACHE=false
Param    NOTE=
Param    DEPLOY_KEY (hidden)`,
  )
})

test("a password is never shown, even when the server sends one", () => {
  for (const type of ["Password", "com.example.NonStoredPassword"])
    for (const view of [terminal, piped]) {
      const text = show(view, withParameters(param(type, "PIN", "hunter2")))
      assert.match(text, /PIN +\(hidden\)/)
      assert.ok(!text.includes("hunter2"))
    }
})

test("a parameter sent without a value says so", () => {
  assert.ok(
    show(piped, withParameters(param("File", "UPLOAD"))).endsWith(
      "Param    UPLOAD (not given by Jenkins)",
    ),
  )
})

test("a long or multi-line value is whole, and cannot pass for another row", () => {
  const build = withParameters(
    param("Text", "TARGETS", "one\r\nFAKE  two"),
    param("String", "LONG", "x".repeat(150)),
  )
  const lines = show(terminal, build).split("\n")
  assert.ok(lines.includes("  TARGETS  one"))
  assert.ok(lines.includes("           FAKE  two"))
  assert.ok(lines.every((line) => line.length <= 80))
  assert.equal(lines.join("").split("x").length - 1, 150)

  const text = show(piped, build).split("\n")
  assert.ok(text.includes("Param    TARGETS=one\\r\\nFAKE  two"))
  assert.ok(text.includes(`Param    LONG=${"x".repeat(150)}`))
})

test("a running build counts from its start, against the usual time", () => {
  const running = {
    ...failed,
    number: 952,
    result: null,
    building: true,
    duration: 0,
    timestamp: now - 161000,
    estimatedDuration: 2290000,
    actions: [],
  }
  assert.equal(
    show(terminal, running),
    `  ⠋ acme/api-gateway/main #952 · running · 2m 41s of about 38m

  Started  today 16:27

  Watch: jenkins stages acme/api-gateway/main 952 --watch`,
  )
  // Past the estimate, or without one, only the time spent is known.
  for (const estimatedDuration of [1000, -1])
    assert.equal(
      show(piped, { ...running, estimatedDuration }).split("\n")[0],
      "acme/api-gateway/main #952 · running · 2m 41s",
    )
})

test("an aborted build does not look like a failed one", () => {
  const aborted = { ...failed, result: "ABORTED", actions: [] }
  const text = show(terminal, aborted)
  assert.ok(text.startsWith("  ⊘ acme/api-gateway/main #951 · aborted"))
  assert.ok(!text.includes("Why:"))
  assert.ok(show({ ...terminal, ascii: true }, aborted).startsWith("  ~ "))
})

test("a suggested command keeps the --server in use", () => {
  assert.ok(
    show(terminal, failed, { server: "staging" }).endsWith(
      "Why: jenkins --server staging why acme/api-gateway/main 951",
    ),
  )
})

test("formatWhen names the day, and the year when it is another one", () => {
  const at = (...date: [number, number, number, number, number]) =>
    formatWhen(terminal, new Date(...date).getTime(), now)
  assert.equal(at(2026, 11, 16, 9, 5), "today 09:05")
  assert.equal(at(2026, 11, 15, 17, 40), "yesterday 17:40")
  assert.equal(at(2026, 11, 14, 9, 12), "14 Dec 09:12")
  assert.equal(at(2025, 10, 3, 9, 12), "3 Nov 2025 09:12")
})

test("status of a job that never ran says so, and fails", async () => {
  const server = createServer((_req, res) =>
    res
      .writeHead(200, { "content-type": "application/json" })
      .end('{"name":"docs","builds":[],"lastBuild":null}'),
  )
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    const res = await run(
      [...credentials(url), "status", "acme/docs"],
      sandbox().env,
    )
    assert.equal(res.code, 1)
    assert.equal(res.stdout, "")
    assert.ok(res.stderr.includes("acme/docs · no builds\n"))
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
