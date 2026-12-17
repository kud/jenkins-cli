import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { formatWhy, type WhyOptions } from "../src/why-view.js"
import type { View } from "../src/view.js"
import { credentials, run, sandbox } from "./helpers/run-cli.js"

const terminal: View = { terminal: true, color: false, ascii: false, width: 80 }
const piped: View = { ...terminal, terminal: false }

const job = "acme/api-gateway/main"
const url = "https://ci.example.com/job/acme/job/api-gateway/job/main/951/"
const report = "https://reports.example.com/runs/951"

const step = (over = {}) => ({
  name: "Shell Script",
  status: "FAILED",
  logTail: "Uploaded report/1.png\n",
  logLineCount: 8930,
  errorLines: [
    {
      line: 4211,
      text: [
        "AssertionError: expected 200, got 502",
        "    at checkout.spec.ts:48",
      ],
    },
  ],
  reportLinks: [report],
  ...over,
})
const e2e = { name: "E2E Tests", status: "FAILED", steps: [step()] }
const skippedStage = (name: string) => ({
  name,
  status: "FAILED",
  steps: [
    step({
      status: "SUCCESS",
      logTail: `Stage "${name}" skipped due to earlier failure(s)\n`,
      errorLines: [],
      reportLinks: [],
    }),
  ],
})
const failed = {
  job,
  build: 951,
  result: "FAILURE",
  url,
  failedStages: [
    e2e,
    skippedStage("Deploy to staging"),
    skippedStage("Deploy to production"),
  ],
  tests: {
    failed: 2,
    total: 412,
    first: [
      {
        name: "checkout.pays with a saved card",
        error: "expected 200, got 502\nat x",
        stackHead: null,
      },
      {
        name: "checkout.keeps the basket",
        error: "expected 200, got 502",
        stackHead: null,
      },
    ],
  },
  hints: [],
}
const build = { number: 951, duration: 2422000 }
const show = (view: View, diagnosis: object, options: WhyOptions = {}) =>
  formatWhy(view, diagnosis, { build, ...options }).join("\n")

test("why at a terminal", () => {
  assert.equal(
    show(terminal, failed),
    `  ✗ acme/api-gateway/main #951 · failed at E2E Tests · 40m 22s
  ${url}

  ✗ failed   E2E Tests, in Shell Script
             AssertionError: expected 200, got 502
                 at checkout.spec.ts:48
             line 4,211 of 8,930 · https://reports.example.com/runs/951

  - not run  Deploy to staging
  - not run  Deploy to production

  Tests · 2 of 412 failed

  ✗ failed   checkout.pays with a saved card
             expected 200, got 502
  ✗ failed   checkout.keeps the basket
             expected 200, got 502

  Log: jenkins why acme/api-gateway/main 951 --tail`,
  )
})

test("why through a pipe says the same in words, without the hint", () => {
  assert.equal(
    show(piped, failed),
    `acme/api-gateway/main #951 · failed at E2E Tests · 40m 22s
${url}

failed   E2E Tests, in Shell Script
         AssertionError: expected 200, got 502
             at checkout.spec.ts:48
         line 4,211 of 8,930 · https://reports.example.com/runs/951

not run  Deploy to staging
not run  Deploy to production

Tests · 2 of 412 failed

failed   checkout.pays with a saved card
         expected 200, got 502
failed   checkout.keeps the basket
         expected 200, got 502`,
  )
})

test("--tail adds the last lines of the step", () => {
  const text = show(terminal, failed, { tail: true })
  assert.ok(
    text.includes(
      "             last lines:\n             Uploaded report/1.png\n",
    ),
  )
  assert.ok(!text.includes("--tail"))
})

test("without an error line, the last lines are shown unasked", () => {
  const stage = { ...e2e, steps: [step({ errorLines: [], reportLinks: [] })] }
  const text = show(piped, { ...failed, failedStages: [stage] })
  assert.ok(
    text.includes(
      "\n        no error line found, last lines:\n        Uploaded report/1.png\n",
    ),
    text,
  )
})

test("a stage that only raised an error signal shows its message", () => {
  const scan = {
    name: "Image scan",
    status: "UNSTABLE",
    steps: [
      step({
        name: "Error signal",
        status: "UNSTABLE",
        logTail: "3 high vulnerabilities\n",
        errorLines: [],
        reportLinks: [],
      }),
    ],
  }
  const text = show(piped, { ...failed, failedStages: [scan, e2e] })
  assert.ok(
    text.includes(
      "\nunstable  Image scan\n          3 high vulnerabilities\n\nfailed    E2E Tests",
    ),
    text,
  )
  // The build failed at the stage that failed, not at the unstable one.
  assert.ok(text.startsWith(`${job} #951 · failed at E2E Tests · `))
})

test("a failed stage whose steps all passed did not run, after a failure only", () => {
  const wrapper = {
    name: "Deploy",
    status: "FAILED",
    steps: [
      step({
        name: "Load context",
        status: "SUCCESS",
        logTail: "loaded\n",
        errorLines: [],
        reportLinks: [],
      }),
    ],
  }
  const after = show(piped, { ...failed, failedStages: [e2e, wrapper] })
  assert.ok(after.includes("\nnot run  Deploy\n"))

  // With no earlier failure nothing explains it, so it is shown in full.
  const alone = show(piped, { ...failed, failedStages: [wrapper] })
  assert.ok(alone.includes("\nfailed  Deploy\n"), alone)
  assert.ok(alone.includes("The last one is Load context."), alone)
  assert.ok(!alone.includes("not run"))
})

test("long names and errors wrap under themselves, a link stays whole", () => {
  const name = `checkout.${"keeps the basket ".repeat(8)}`.trim()
  const link = `https://reports.example.com/${"a".repeat(80)}`
  const diagnosis = {
    ...failed,
    failedStages: [{ ...e2e, steps: [step({ reportLinks: [link] })] }],
    tests: { failed: 1, total: 2, first: [{ name, error: null }] },
  }
  const lines = show(terminal, diagnosis).split("\n")
  assert.ok(lines.includes(`            ${link}`))
  assert.ok(lines.every((line) => line.length <= 80 || line.includes(link)))
  assert.ok(lines.join(" ").replace(/ +/g, " ").includes(name))
  assert.ok(show(piped, diagnosis).includes(`failed  ${name}`))
})

test("failures outside the test report, missing tests and unshown ones are said", () => {
  const outside = { failed: 0, total: 5306, first: [] }
  assert.ok(
    show(piped, { ...failed, tests: outside }).endsWith(
      "Tests · 0 of 5,306 failed\n\nThe failing stages above are not in this report.",
    ),
  )
  assert.ok(
    show(piped, { ...failed, tests: null }).endsWith(
      "\n\nThis build has no test report.",
    ),
  )
  assert.ok(
    show(piped, { ...failed, tests: { ...failed.tests, failed: 14 } }).endsWith(
      "\n\nand 12 more",
    ),
  )
})

test("a test report that could not be read is not called missing", () => {
  const text = show(piped, {
    ...failed,
    tests: null,
    hints: ["build still running", "test report unavailable (HTTP 500)"],
  })
  assert.ok(text.endsWith("\n\nTest report unavailable (HTTP 500)."), text)
  assert.ok(!text.includes("no test report"))
  assert.ok(!text.includes("still running"))
})

test("a build with nothing to explain says so", () => {
  const clean = { ...failed, failedStages: [], tests: null }
  const [passed, aborted, running, unexplained] = [
    show(terminal, { ...clean, result: "SUCCESS" }),
    show(terminal, { ...clean, result: "ABORTED" }),
    show(
      terminal,
      { ...clean, result: null },
      {
        build: { building: true, timestamp: 1000 },
        now: 162000,
        running: ["Smoke Tests"],
      },
    ),
    show(terminal, clean),
  ]
  assert.equal(
    passed,
    `  ✓ ${job} #951 · passed · 40m 22s
  ${url}

  Nothing failed. This build has no test report.`,
  )
  assert.ok(aborted.startsWith(`  ⊘ ${job} #951 · aborted · `))
  assert.ok(aborted.endsWith("Nothing failed. This build has no test report."))
  assert.equal(
    running,
    `  ⠋ ${job} #951 · running Smoke Tests · 2m 41s
  ${url}

  Nothing has failed so far.

  Watch: jenkins stages ${job} 951 --watch`,
  )
  assert.equal(
    unexplained,
    `  ✗ ${job} #951 · failed · 40m 22s
  ${url}

  Jenkins names no failing stage or test.

  Log: jenkins console ${job} 951`,
  )
})

test("why still answers when the build's duration cannot be read", async () => {
  let reads = 0
  const server = createServer((req, res) => {
    const path = new URL(req.url!, "http://x").pathname
    const isBuild = path === "/job/acme/job/docs/7/api/json"
    // The diagnosis reads the build first; only the second read fails.
    const ok = isBuild && reads++ === 0
    res
      .writeHead(ok ? 200 : 404, { "content-type": "application/json" })
      .end(JSON.stringify(ok ? { number: 7, result: "SUCCESS", url } : {}))
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const why = (...args: string[]) =>
    run([...credentials(base), ...args, "why", "acme/docs", "7"], sandbox().env)
  try {
    const text = await why()
    assert.equal(text.code, 0, text.stderr)
    assert.ok(text.stdout.startsWith(`acme/docs #7 · passed\n${url}\n`))

    reads = 0
    const json = await why("--json")
    assert.deepEqual(Object.keys(JSON.parse(json.stdout)), [
      "job",
      "build",
      "result",
      "url",
      "failedStages",
      "tests",
      "hints",
    ])
    assert.equal(reads, 1, "--json asks for nothing more than before")
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
