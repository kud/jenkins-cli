import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import chalk from "chalk"
import { describeStages, foldToFit, formatStages } from "../src/stages-view.js"
import { formatDuration, viewFor, type View } from "../src/view.js"
import { credentials, run, sandbox } from "./helpers/run-cli.js"

const job = "acme/api-gateway/main"
const terminal: View = { terminal: true, color: false, ascii: false, width: 80 }
const piped: View = { ...terminal, terminal: false }

const stage = (
  id: number,
  name: string,
  status: string,
  durationMillis = 0,
) => ({
  id: String(id),
  name,
  status,
  durationMillis,
})
const skippedLine = (name: string) =>
  `Stage "${name}" skipped due to earlier failure(s)`

const restarted = {
  id: "951",
  status: "FAILED",
  durationMillis: 2422000,
  stages: [
    stage(1, "Checkout", "NOT_EXECUTED"),
    stage(2, "Build", "NOT_EXECUTED"),
    stage(3, "Unit tests", "NOT_EXECUTED"),
    stage(4, "Smoke Tests", "SUCCESS", 122000),
    stage(5, "E2E Tests", "FAILED", 2297000),
    stage(6, "Deploy to staging", "FAILED", 45),
    stage(7, "Deploy to production", "FAILED", 38),
    stage(8, "Post Actions", "SUCCESS", 0),
  ],
}
const causes = [
  "Started by user Robin",
  "Restarted from build #950, stage Smoke Tests",
]
const log = ["Deploy to staging", "Deploy to production"]
  .map(skippedLine)
  .join("\n")

const print = (data: any, evidence = {}, view = terminal, options = {}) =>
  formatStages(
    view,
    { ...data, described: describeStages(data, evidence) },
    { job, ...options },
  ).join("\n")

const states = (stages: any[], evidence = {}) =>
  describeStages({ stages }, evidence).rows.map((r) => [r.name, r.state])

test("a restarted build that failed says what ran and what did not", () => {
  assert.equal(
    print(restarted, { causes, console: log }),
    `  ✗ acme/api-gateway/main #951 · failed at E2E Tests · 40m 22s

  - skipped  3 stages                       restarted from Smoke Tests
  ✓ passed   Smoke Tests             2m 2s
  ✗ failed   E2E Tests             38m 17s
  - not run  Deploy to staging
  - not run  Deploy to production
  ✓ passed   Post Actions               0s

  Why: jenkins why acme/api-gateway/main 951`,
  )
})

test("a pipe gets the same facts in plain text, one row per stage", () => {
  const long = "A stage name that is far too long for a narrow terminal window"
  const data = {
    ...restarted,
    stages: [...restarted.stages, stage(9, long, "SUCCESS", 1000)],
  }
  const out = print(data, { causes, console: log }, { ...piped, width: 40 })
  const lines = out.split("\n")
  assert.equal(
    lines[0],
    "acme/api-gateway/main #951 · failed at E2E Tests · 40m 22s",
  )
  assert.equal(lines.length, 2 + data.stages.length)
  assert.match(out, /^skipped +Checkout +restarted from Smoke Tests$/m)
  assert.match(out, /^failed +E2E Tests +38m 17s$/m)
  assert.match(out, /^not run +Deploy to staging$/m)
  assert.ok(out.includes(long))
  assert.doesNotMatch(out, /[✓✗⚠◆\x1b]|Why:/)
})

test("only the console can say that a stage was not run", () => {
  const stages = [
    stage(1, "Lint", "FAILED", 400),
    stage(2, "Unit tests", "FAILED", 61000),
    stage(3, "Deploy", "FAILED", 41),
  ]
  const deploy = { console: `[12:00:01] ${skippedLine("Deploy")}\r\n` }
  assert.deepEqual(states(stages, deploy), [
    ["Lint", "failed"],
    ["Unit tests", "failed"],
    ["Deploy", "not run"],
  ])
  // Nothing in the console about it: a short failure is still a failure.
  assert.deepEqual(states(stages).at(-1), ["Deploy", "failed"])
  // Quoted by the build rather than written by Jenkins.
  const quoted = { console: `+ echo ${skippedLine("Deploy")}` }
  assert.deepEqual(states(stages, quoted).at(-1), ["Deploy", "failed"])
})

test("stages after an abort or an unstable one are told apart too", () => {
  assert.deepEqual(
    states(
      [stage(1, "Build", "ABORTED", 9000), stage(2, "Deploy", "ABORTED")],
      {
        console: skippedLine("Deploy"),
      },
    ),
    [
      ["Build", "aborted"],
      ["Deploy", "not run"],
    ],
  )
  assert.deepEqual(
    states(
      [stage(1, "Scan", "UNSTABLE", 9000), stage(2, "Deploy", "SUCCESS")],
      {
        console:
          'Stage "Deploy" skipped due to earlier stage(s) marking the build as unstable',
      },
    ),
    [
      ["Scan", "unstable"],
      ["Deploy", "skipped"],
    ],
  )
})

test("stages sharing a name stay failed, and the doubt is said", () => {
  const stages = [
    stage(1, "Deploy", "FAILED", 9000),
    stage(2, "Deploy", "FAILED", 40),
  ]
  const { rows, note } = describeStages(
    { stages },
    { console: skippedLine("Deploy") },
  )
  assert.deepEqual(
    rows.map((r) => r.state),
    ["failed", "failed"],
  )
  assert.match(note!, /named Deploy and Jenkins does not say which/)
})

test("an unreadable console is said, and nothing is guessed", () => {
  const out = print(restarted, { causes, consoleUnread: true })
  assert.match(out, /✗ failed +Deploy to staging +<1s/)
  assert.match(out, /Could not read the console/)
})

test("'restarted from' needs the build's cause, and stages before the restart", () => {
  const reasons = (evidence: object) =>
    describeStages(
      { stages: [...restarted.stages, stage(9, "Notify", "NOT_EXECUTED")] },
      evidence,
    )
      .rows.filter((r) => r.state === "skipped")
      .map((r) => r.reason)
  const from = "restarted from Smoke Tests"
  assert.deepEqual(reasons({ causes }), [from, from, from, undefined])
  assert.deepEqual(reasons({}), Array(4).fill(undefined))
})

test("--all lists skipped stages, --ids adds the ids", () => {
  const evidence = { causes, console: log }
  const all = print(restarted, evidence, terminal, { all: true })
  assert.match(all, /- skipped +Unit tests +restarted from Smoke Tests/)
  assert.doesNotMatch(all, /3 stages/)
  const ids = print(restarted, evidence, terminal, { ids: true })
  assert.match(ids, /✗ failed +5 {2}E2E Tests/)
  assert.match(ids, /- skipped +3 {2}Unit tests/)
})

test("a running build shows what runs, for how long, and how to watch it", () => {
  const data = {
    id: "952",
    status: "IN_PROGRESS",
    durationMillis: 161000,
    stages: [
      stage(1, "Checkout", "SUCCESS", 3000),
      stage(2, "Smoke Tests", "IN_PROGRESS", 64000),
    ],
  }
  const out = print(data, {}, terminal, { server: "staging" })
  assert.match(out, /^ {2}⠋ acme.* #952 · running Smoke Tests · 2m 41s\n/)
  assert.match(out, /⠋ running +Smoke Tests +1m 4s/)
  assert.ok(
    out.endsWith(
      "Watch: jenkins --server staging stages acme/api-gateway/main 952 --watch",
    ),
  )
})

test("a build without stages says so", () => {
  for (const stages of [[], undefined])
    assert.equal(
      print({ id: "4", status: "SUCCESS", durationMillis: 3000, stages }),
      `  ✓ ${job} #4 · passed · 3s\n\n  No stages in this build.`,
    )
})

test("every line fits the terminal, wide characters included", () => {
  const data = {
    ...restarted,
    stages: [
      ...restarted.stages,
      stage(9, "Déploiement 東京リージョン ".repeat(6), "SUCCESS", 4000000),
    ],
  }
  for (const width of [60, 80, 120])
    for (const ids of [false, true]) {
      const view = { ...terminal, width }
      const out = print(data, { causes, console: log }, view, {
        all: true,
        ids,
      })
      for (const line of out.split("\n")) {
        const cells = [...line].reduce(
          (n, c) => n + (/[　-鿿]/.test(c) ? 2 : 1),
          0,
        )
        assert.ok(cells <= width, `${cells} > ${width}: ${line}`)
      }
      assert.match(out, /#951 · failed/)
      assert.match(out, /1h 6m/)
    }
})

test("a job name that needs quoting is quoted in the suggested command", () => {
  const out = print(restarted, {}, terminal, { job: "acme/it's (old)" })
  assert.ok(out.endsWith(`Why: jenkins why 'acme/it'\\''s (old)' 951`))
})

test("running and failed stages are the last to leave a short screen", () => {
  const rows = Array.from({ length: 16 }, (_, i) => ({
    name: `Stage ${i + 1}`,
    state: (i === 3
      ? "failed"
      : i < 9
        ? "passed"
        : i === 9
          ? "running"
          : "skipped") as "passed",
  }))
  const names = (max: number) => foldToFit(rows, max).map((r) => r.name)
  assert.equal(names(16).length, 16)
  assert.deepEqual(names(5), ["8 stages", "Stage 4", "Stage 10", "6 stages"])
  assert.deepEqual(names(3), ["Stage 4", "Stage 10", "14 more stages"])
})

test("colour adds nothing the words do not say, and a failure stands out", () => {
  const level = chalk.level
  chalk.level = 1
  try {
    const evidence = { causes, console: log }
    const coloured = print(restarted, evidence, { ...terminal, color: true })
    assert.equal(
      coloured.replace(/\x1b\[[0-9;]*m/g, ""),
      print(restarted, evidence),
    )
    const row = (name: string) =>
      coloured.split("\n").slice(2).find((l) => l.includes(name) && !l.includes("from"))!
    assert.match(row("E2E Tests"), /\x1b\[1m/)
    assert.doesNotMatch(row("Smoke Tests"), /\x1b\[1m/)
  } finally {
    chalk.level = level
  }
})

test("the output is chosen on stdout, the glyphs on the locale", () => {
  const utf8 = { LANG: "en_GB.UTF-8" }
  assert.equal(viewFor({ isTTY: false }, {}, utf8).terminal, false)
  assert.equal(viewFor({ isTTY: true }, {}, utf8).terminal, true)
  assert.equal(viewFor({ isTTY: true }, {}, utf8).ascii, false)
  assert.equal(viewFor({ isTTY: true }, {}, { LC_ALL: "C" }).ascii, true)
  const out = print(restarted, {}, { ...terminal, ascii: true })
  assert.match(out, /^[\x00-\x7f]*$/)
})

test("durations read as a person would say them", () => {
  assert.deepEqual([0, 400, 3000, 122000, 3960000].map(formatDuration), [
    "0s",
    "<1s",
    "3s",
    "2m 2s",
    "1h 6m",
  ])
})

test("the command reads the cause and the console, and --json neither", async () => {
  const requests: string[] = []
  const server = createServer((req, res) => {
    requests.push(req.url!)
    if (req.url!.includes("consoleText")) return res.end(log)
    res.setHeader("content-type", "application/json")
    res.end(
      JSON.stringify(
        req.url!.includes("wfapi")
          ? restarted
          : {
              number: 951,
              actions: [
                { causes: causes.map((c) => ({ shortDescription: c })) },
              ],
            },
      ),
    )
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const { env } = sandbox()
  const stages = (...flags: string[]) =>
    run([...credentials(url), "stages", "api-gateway", "951", ...flags], {
      ...env,
      LC_ALL: "en_GB.UTF-8",
      TERM: "xterm",
      JENKINS_CLI_PLAIN: "",
      JENKINS_CLI_NO_ICONS: "",
    })
  try {
    const plain = await stages()
    assert.equal(plain.code, 0)
    assert.match(plain.stdout, /^not run +Deploy to staging$/m)
    assert.match(plain.stdout, /^skipped +Build +restarted from Smoke Tests$/m)
    assert.doesNotMatch(plain.stdout, /\x1b/)
    assert.match((await stages("--pretty")).stdout, /✗ /)
    assert.equal((await stages("--graph")).stdout, plain.stdout)

    requests.length = 0
    const json = await stages("--json")
    assert.equal(json.stdout, JSON.stringify(restarted, null, 2) + "\n")
    assert.ok(requests.every((path) => !/console|causes/.test(path)))
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
