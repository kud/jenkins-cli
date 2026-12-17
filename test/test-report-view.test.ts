import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { formatTestReport } from "../src/test-report-view.js"
import type { View } from "../src/view.js"
import { credentials, run, sandbox } from "./helpers/run-cli.js"

const terminal: View = { terminal: true, color: false, ascii: false, width: 80 }
const piped: View = { ...terminal, terminal: false }

const job = "acme/api-gateway/main"
const long =
  "checkout.payment.SavedCardTest.pays with a saved card when the basket holds a discount"
const suites = [
  {
    name: "checkout",
    cases: [
      { className: "checkout.Cart", name: "adds an item", status: "PASSED" },
      {
        className: "checkout.payment.SavedCardTest",
        name: "pays with a saved card when the basket holds a discount",
        status: "REGRESSION",
        errorDetails: "\nexpected 200, got 502\nat checkout.spec.ts:48",
      },
    ],
  },
  {
    name: "basket",
    cases: [
      {
        className: "checkout.basket.BasketTest",
        name: "keeps the basket",
        status: "FAILED",
        errorDetails: null,
        errorStackTrace: "expected 200, got 502\n  at x",
      },
    ],
  },
]
// Jenkins gives an ordinary report no total.
const report = { failCount: 2, passCount: 407, skipCount: 3, suites }
const show = (view: View, data: object, server?: string) =>
  formatTestReport(view, data, { job, build: "951", server }).join("\n")

test("test-report at a terminal", () => {
  assert.equal(
    show(terminal, report),
    `  ✗ acme/api-gateway/main #951 · 2 of 412 tests failed · 3 skipped

  ✗ failed  checkout.payment.SavedCardTest.pays with a saved card when the
            basket holds a discount
            expected 200, got 502
  ✗ failed  checkout.basket.BasketTest.keeps the basket
            expected 200, got 502

  Why: jenkins why acme/api-gateway/main 951`,
  )
})

test("test-report through a pipe keeps every name on one line", () => {
  assert.equal(
    show(piped, report),
    `acme/api-gateway/main #951 · 2 of 412 tests failed · 3 skipped

failed  ${long}
        expected 200, got 502
failed  checkout.basket.BasketTest.keeps the basket
        expected 200, got 502`,
  )
})

test("every failing test is listed, however many", () => {
  const cases = Array.from({ length: 300 }, (_, i) => ({
    className: "acme.Many",
    name: `case ${i}`,
    status: "FAILED",
  }))
  const text = show(piped, {
    failCount: 300,
    passCount: 0,
    suites: [{ cases }],
  })
  assert.equal(text.split("\nfailed  acme.Many.case ").length - 1, 300)
})

test("a narrow heading keeps the count, not the skipped ones", () => {
  const [heading] = show({ ...terminal, width: 44 }, report).split("\n")
  assert.equal(heading, "  ✗ …/main #951 · 2 of 412 tests failed")
})

test("reports without a failure, and one Jenkins gathers from other builds", () => {
  const first = (data: object) => show(terminal, data)
  const none = { failCount: 0, suites: [] }
  assert.equal(
    first({ ...none, passCount: 409, skipCount: 3 }),
    `  ✓ ${job} #951 · 409 tests passed · 3 skipped`,
  )
  assert.equal(
    first({ ...none, passCount: 1, skipCount: 0 }),
    `  ✓ ${job} #951 · 1 test passed`,
  )
  assert.equal(
    first({ ...none, passCount: 0, skipCount: 3 }),
    `  - ${job} #951 · 3 tests skipped`,
  )
  assert.equal(
    first({ ...none, passCount: 0, skipCount: 0 }),
    `  - ${job} #951 · no tests`,
  )

  const gathered = show(piped, {
    failCount: 3,
    skipCount: 0,
    totalCount: 10,
    childReports: [{ child: { number: 4 }, result: { suites } }],
  })
  assert.ok(gathered.startsWith(`${job} #951 · 3 of 10 tests failed\n`))
  assert.ok(gathered.includes(`failed  ${long}\n`))
  assert.ok(gathered.endsWith("\n\n1 more that Jenkins does not name."))
})

test("no report is told apart from a build that does not exist", async () => {
  const server = createServer((req, res) => {
    const path = new URL(req.url!, "http://x").pathname
    const ok = path === "/job/acme/job/docs/7/api/json"
    res
      .writeHead(ok ? 200 : 404, { "content-type": "application/json" })
      .end(JSON.stringify(ok ? { number: 7, result: "SUCCESS" } : {}))
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const testReport = (build: string) =>
    run([...credentials(url), "test-report", "acme/docs", build], sandbox().env)
  try {
    const none = await testReport("7")
    assert.equal(none.code, 1)
    assert.equal(none.stdout, "")
    assert.ok(none.stderr.includes("acme/docs #7 · no test report\n"))

    const wrong = await testReport("99")
    assert.equal(wrong.code, 1)
    assert.ok(wrong.stderr.includes("Not found (404)."), wrong.stderr)
    assert.ok(!wrong.stderr.includes("no test report"))
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
