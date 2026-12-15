import test from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { FakeTerminal } from "./helpers/fake-terminal.js"

// See format.test.ts: the glyph set is decided at import time.
for (const key of [
  "CI",
  "JENKINS_CLI_NO_ICONS",
  "JENKINS_CLI_PLAIN",
  "TERM_PROGRAM",
]) {
  delete process.env[key]
}
if (process.env.TERM === "dumb") delete process.env.TERM

const { watchStages } = await import("../src/stages-watch.js")
const { foldStages, formatWatchHeader } = await import("../src/format.js")
const { createLiveFrame } = await import("../src/live-frame.js")

const job = "acme/api-gateway/master"

const build = (
  passed: number,
  { total = 16, id = "42", over = false } = {},
) => ({
  id,
  status: over ? "SUCCESS" : "IN_PROGRESS",
  durationMillis: 60000 + passed * 1000,
  stages: Array.from({ length: total }, (_, i) => ({
    id: String(i),
    name: `Stage ${i + 1}`,
    status:
      i < passed ? "SUCCESS" : i === passed ? "IN_PROGRESS" : "NOT_EXECUTED",
    durationMillis: i < passed ? 4000 : 0,
  })),
})

// Plays `answers` in order, one per poll, with `onTick` run before each repaint.
const watch = async (
  terminal: FakeTerminal,
  answers: any[],
  onTick: (tick: number) => void = () => {},
) => {
  const asked: (string | undefined)[] = []
  let tick = 0
  await watchStages(
    async (number) => {
      asked.push(number)
      const answer = answers[Math.min(asked.length, answers.length) - 1]
      if (answer instanceof Error) throw answer
      return answer
    },
    {
      color: false,
      job,
      out: terminal,
      sleep: async () => onTick(++tick),
    },
  )
  return asked
}

const isFrame = (write: string) => write.includes("\x1b[?2026h")

test("a tick rewrites the spinner row and nothing else", async () => {
  const terminal = new FakeTerminal(100, 40)
  await watch(terminal, [build(9), build(16, { over: true })])
  const ticks = terminal.writes.filter(isFrame).slice(1, 20)
  assert.equal(ticks.length, 19)
  for (const write of ticks) {
    assert.doesNotMatch(write, /\x1b\[[0-9]*J/, "no erase between ticks")
    assert.match(write, /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Stage 10\b/)
    assert.equal(write.match(/Stage \d+/g)?.length, 1)
    assert.doesNotMatch(write, /IN_PROGRESS/)
    assert.ok(write.startsWith("\x1b[?2026h") && write.endsWith("\x1b[?2026l"))
  }
})

test("a poll leaves the same screen as a full redraw would", async () => {
  const terminal = new FakeTerminal(100, 40)
  const last = build(16, { over: true })
  await watch(terminal, [build(8), build(12, { total: 14 }), last])
  const expected = new FakeTerminal(100, 40)
  await watch(expected, [last])
  assert.deepEqual(terminal.text(), expected.text())
  assert.equal(terminal.text()[0], `${job} #42 · SUCCESS · 16/16 · 1m16s`)
  assert.equal(terminal.cursorVisible, true)
})

test("the spinner keeps turning while an answer is awaited", async () => {
  const terminal = new FakeTerminal(100, 40)
  let calls = 0
  let answer: (data: any) => void = () => {}
  let ticks = 0
  await watchStages(
    () =>
      calls++ === 0
        ? Promise.resolve(build(9))
        : new Promise((resolve) => (answer = resolve)),
    {
      color: false,
      job,
      out: terminal,
      sleep: async () => {
        if (++ticks === 70) answer(build(16, { over: true }))
      },
    },
  )
  assert.equal(calls, 2, "polls never overlap")
  assert.ok(terminal.writes.filter(isFrame).length >= 70)
})

test("the first answer pins the build for every later poll", async () => {
  const latest = [build(9, { id: "42" }), build(16, { id: "43", over: true })]
  const asked: (string | undefined)[] = []
  const terminal = new FakeTerminal(100, 40)
  const result = await watchStages(
    async (number) => {
      asked.push(number)
      if (number === "42") return build(16, { id: "42", over: true })
      return latest[Math.min(asked.length, 2) - 1]
    },
    { color: false, job, out: terminal, sleep: async () => {} },
  )
  assert.deepEqual(asked, [undefined, "42"])
  assert.equal(result.id, "42")
  assert.match(terminal.text()[0], /#42 · SUCCESS/)
})

const httpError = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), { status })

test("failed polls keep the last tree under a note, then recover", async () => {
  const terminal = new FakeTerminal(100, 40)
  const seen = new Set<string>()
  const last = build(16, { over: true })
  const asked = await watch(
    terminal,
    [
      build(9),
      httpError(503),
      httpError(0),
      "<html>Jenkins is getting ready</html>",
      build(12),
      httpError(503),
      last,
    ],
    () => {
      const text = terminal.text()
      assert.equal(text.filter((l) => l.includes("Stage ")).length, 16)
      if (text.length > 18) seen.add(text[18])
    },
  )
  assert.deepEqual(asked.slice(1), Array(6).fill("42"))
  assert.deepEqual(
    [...seen],
    [1, 2, 3].map((n) => `Jenkins isn't answering, retrying (${n}/8)`),
  )
  assert.equal(terminal.text().length, 18)
  assert.match(terminal.text()[0], /SUCCESS/)
})

test("the note fits a terminal shorter than the tree", async () => {
  const terminal = new FakeTerminal(100, 11)
  await watch(
    terminal,
    [build(9), httpError(503), build(16, { over: true })],
    () => {
      assert.equal(terminal.scrollback.length, 0)
      assert.match(terminal.text()[0], /#42/)
    },
  )
})

test("several failures in a row give up with a clear error", async () => {
  const terminal = new FakeTerminal(100, 40)
  let asked = 0
  await assert.rejects(
    watchStages(
      async () => {
        if (asked++ === 0) return build(9)
        throw httpError(503)
      },
      { color: false, job, out: terminal, sleep: async () => {} },
    ),
    /stopped answering: gave up after 8 failed attempts in a row \(HTTP 503\)/,
  )
  assert.equal(asked, 9)
  assert.equal(terminal.text().length, 18, "the last tree stays, the note goes")
  assert.equal(terminal.cursorVisible, true)
})

test("a refused login or an unknown build ends the watch at once", async () => {
  for (const status of [401, 403, 404]) {
    const terminal = new FakeTerminal(100, 40)
    const error = httpError(status)
    const answers = [build(9), error, build(16, { over: true })]
    await assert.rejects(watch(terminal, answers), error)
    assert.doesNotMatch(terminal.text().join("\n"), /retrying/)
    assert.equal(terminal.cursorVisible, true)
  }
})

test("a terminal shorter than the tree folds it, then prints it whole at the end", async () => {
  const terminal = new FakeTerminal(100, 12)
  let live: string[] = []
  await watch(terminal, [build(9), build(16, { over: true })], (tick) => {
    if (tick === 5) live = terminal.text()
  })
  assert.deepEqual(
    live.map((l) => l.replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/, "*")),
    [
      `${job} #42 · IN_PROGRESS · 9/16 · 1m9s`,
      "",
      "┌─ ✓ 9 stages done",
      "├─ * Stage 10       0s",
      "├─ ○ Stage 11       0s",
      "├─ ○ Stage 12       0s",
      "├─ ○ Stage 13       0s",
      "├─ ○ Stage 14       0s",
      "├─ ○ Stage 15       0s",
      "└─ ○ Stage 16       0s",
    ],
  )
  const closing = terminal.text()
  assert.equal(closing.length, 18)
  assert.equal(closing.filter((l) => l.includes(job)).length, 1)
})

test("running and failed stages are the last to leave a folded tree", () => {
  const stages = build(9).stages
  stages[3].status = "FAILED"
  const names = (max: number) => foldStages(stages, max).map((s) => s.name)
  assert.deepEqual(names(16).length, 16)
  assert.deepEqual(names(5), [
    "8 stages done",
    "Stage 4",
    "Stage 10",
    "6 stages not run",
  ])
  assert.deepEqual(names(3), ["Stage 4", "Stage 10", "14 more stages"])
})

test("resizing mid-watch leaves one clean tree", async () => {
  const terminal = new FakeTerminal(100, 40)
  await watch(terminal, [build(9), build(16, { over: true })], (tick) => {
    if (tick === 4) terminal.rows = 30
    if (tick === 8) terminal.columns = 120
  })
  const text = terminal.text()
  assert.equal(text.length, 18)
  assert.equal(text.filter((l) => l.includes(job)).length, 1)
})

test("a line as wide as the terminal keeps its last character", () => {
  const terminal = new FakeTerminal(10, 5)
  const frame = createLiveFrame(terminal)
  frame.draw(["short", "0123456789", "0123456789abc"])
  frame.draw(["0123456789", "short", "9876543210abc"])
  assert.deepEqual(terminal.text(), ["0123456789", "short", "9876543210"])
})

test("the header gives up the job, then the time, to stay on one line", () => {
  const data = { ...build(9), durationMillis: 1111000 }
  const at = (width: number) =>
    formatWatchHeader(data, { width, job, build: "42" })
  assert.equal(
    at(100),
    "acme/api-gateway/master #42 · IN_PROGRESS · 9/16 · 18m31s",
  )
  assert.equal(at(56), "…/api-gateway/master #42 · IN_PROGRESS · 9/16 · 18m31s")
  assert.equal(at(50), "…/master #42 · IN_PROGRESS · 9/16 · 18m31s")
  assert.equal(at(36), "#42 · IN_PROGRESS · 9/16 · 18m31s")
  assert.equal(at(28), "#42 · IN_PROGRESS · 9/16")
})

test("Ctrl-C keeps the last frame, says the build goes on and exits 130", async () => {
  const script = `
    const { watchStages } = await import("./src/stages-watch.ts")
    await watchStages(async () => (${JSON.stringify(build(9))}), { color: false, job: "${job}" })
  `
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", script],
    { stdio: ["ignore", "pipe", "inherit"] },
  )
  let output = ""
  child.stdout.on("data", (chunk) => {
    const started = output.includes("Stage 16")
    output += chunk
    if (!started && output.includes("Stage 16")) child.kill("SIGINT")
  })
  const [code] = await once(child, "close")
  assert.equal(code, 130)
  assert.ok(
    output.endsWith("\r\x1b[Kstopped watching, build continues\n\x1b[?25h"),
  )
})
