import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { formatBuilds, formatItems } from "../src/list-view.js"
import type { View } from "../src/view.js"
import { credentials, run, sandbox } from "./helpers/run-cli.js"

const terminal: View = { terminal: true, color: false, ascii: false, width: 80 }
const piped: View = { ...terminal, terminal: false }

const now = new Date(2026, 11, 16, 16, 30).getTime()
const at = (day: number, hour: number, minute: number) =>
  new Date(2026, 11, day, hour, minute).getTime()
const utc = (ms: number) => new Date(ms).toISOString().replace(".000", "")

const job = "acme/api-gateway/main"
const builds = [
  {
    number: 952,
    building: true,
    result: null,
    duration: 0,
    timestamp: now - 161000,
  },
  {
    number: 951,
    result: "FAILURE",
    duration: 2422000,
    timestamp: at(16, 14, 2),
  },
  {
    number: 950,
    result: "SUCCESS",
    duration: 2284000,
    timestamp: at(15, 17, 40),
  },
  { number: 949, result: "ABORTED", duration: 61000, timestamp: at(14, 9, 12) },
]

const folder = "acme/api-gateway"
const items = [
  { fullName: `${folder}/tools` },
  {
    fullName: `${folder}/main`,
    color: "red",
    lastBuild: { number: 951, result: "FAILURE" },
  },
  {
    fullName: `${folder}/develop`,
    color: "blue_anime",
    lastBuild: { number: 88, result: null },
  },
  { fullName: `${folder}/docs`, color: "notbuilt", lastBuild: null },
  { fullName: `${folder}/old`, color: "disabled", lastBuild: null },
]

test("the builds of a job at a terminal", () => {
  assert.equal(
    formatBuilds(terminal, job, builds, { now }).join("\n"),
    `  acme/api-gateway/main · last 4 builds

  ⠋ running  #952   2m 41s  today 16:27
  ✗ failed   #951  40m 22s  today 14:02
  ✓ passed   #950   38m 4s  yesterday 17:40
  ⊘ aborted  #949    1m 1s  14 Dec 09:12

  Why: jenkins why acme/api-gateway/main 951`,
  )
})

test("the builds of a job through a pipe are rows and nothing else", () => {
  assert.equal(
    formatBuilds(piped, job, builds, { now }).join("\n"),
    `running  #952   2m 41s  ${utc(now - 161000)}
failed   #951  40m 22s  ${utc(at(16, 14, 2))}
passed   #950   38m 4s  ${utc(at(15, 17, 40))}
aborted  #949    1m 1s  ${utc(at(14, 9, 12))}`,
  )
})

test("an old failure that was built over gets no hint", () => {
  const text = formatBuilds(terminal, job, [builds[2], builds[1]], { now })
  assert.ok(!text.join("\n").includes("Why:"))
})

test("a folder at a terminal: names inside it, folders last", () => {
  assert.equal(
    formatItems(terminal, folder, items).join("\n"),
    `  acme/api-gateway · 4 jobs, 1 folder

  ✗ failed     main     #951
  ⠋ running    develop  #88
  - no builds  docs
  - disabled   old
    folder     tools/

  Builds: jenkins list acme/api-gateway/main`,
  )
})

test("a folder through a pipe: the full path first, tabs, Jenkins' order", () => {
  assert.equal(
    formatItems(piped, folder, items).join("\n"),
    `acme/api-gateway/tools/\tfolder
acme/api-gateway/main\tfailed\t#951
acme/api-gateway/develop\trunning\t#88
acme/api-gateway/docs\tno builds
acme/api-gateway/old\tdisabled`,
  )
})

test("a long name in a narrow terminal keeps its build number", () => {
  const name = "feature-".repeat(12)
  const [, , row] = formatItems({ ...terminal, width: 40 }, folder, [
    {
      fullName: `${folder}/${name}`,
      color: "red",
      lastBuild: { number: 7, result: "FAILURE" },
    },
  ])
  assert.ok(row.length <= 40, row)
  assert.ok(row.endsWith("#7"), row)
})

test("list reaches the right view, and says when there is nothing", async () => {
  const replies: Record<string, object> = {
    "/job/acme/job/empty/api/json": { name: "empty", jobs: [] },
    "/job/acme/job/docs/api/json": { name: "docs", builds: [] },
    "/api/json": { jobs: [{ name: "acme" }, { name: "site", color: "blue" }] },
  }
  const server = createServer((req, res) => {
    const reply = replies[new URL(req.url!, "http://x").pathname]
    res
      .writeHead(reply ? 200 : 404, { "content-type": "application/json" })
      .end(JSON.stringify(reply ?? {}))
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const list = (...args: string[]) =>
    run([...credentials(url), "list", ...args], sandbox().env)
  try {
    // Piped, the top level stays names only: `list | grep` depends on it.
    const top = await list()
    assert.equal(top.stdout, "acme/\nsite\n")
    for (const [target, said] of [
      ["acme/empty", "acme/empty · no jobs\n"],
      ["acme/docs", "acme/docs · no builds\n"],
    ]) {
      const res = await list(target)
      assert.equal(res.code, 0)
      assert.equal(res.stdout, "")
      assert.ok(res.stderr.includes(said), res.stderr)
    }
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
