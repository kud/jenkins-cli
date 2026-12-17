import { buildTime, oneLine } from "./build-view.js"
import { listNames } from "./stages-view.js"
import {
  findingWidth,
  formatFindings,
  formatHeading,
  formatHint,
  formatNote,
  formatTitle,
  stateOf,
  type Detail,
  type Finding,
  type State,
  type View,
} from "./view.js"

// Stages that carry no failure of their own. Jenkins reports a stage skipped
// after an earlier failure as FAILED too, with only the notice in its log.
const SKIPPED = /skipped due to earlier failure/
const saysSkipped = (stage: any): boolean =>
  stage.steps.length > 0 &&
  stage.steps.every(
    (s: any) => s.status !== "FAILED" && SKIPPED.test(s.logTail || ""),
  )
// When a wrapper step ran before the body, the notice sits only in the full
// console, which we never download. Such a stage has only successful steps and
// no error lines, and comes after a stage that really failed.
const looksSkipped = (stage: any): boolean =>
  stage.status === "FAILED" &&
  stage.steps.length > 0 &&
  stage.steps.every(
    (s: any) => s.status === "SUCCESS" && !s.errorLines?.length,
  )

const splitStages = (stages: any[]): { broken: any[]; notRun: any[] } => {
  const broken: any[] = []
  const notRun: any[] = []
  for (const stage of stages) {
    const after = broken.some((s) => s.status === "FAILED")
    if (saysSkipped(stage) || (after && looksSkipped(stage))) notRun.push(stage)
    else broken.push(stage)
  }
  return { broken, notRun }
}

const count = (n: number): string => n.toLocaleString("en-GB")

const linesOf = (text = ""): string[] => {
  const trimmed = text.replace(/\s+$/, "")
  return trimmed ? trimmed.split("\n") : []
}

const remark = (text: string): Detail => ({ text, quiet: true })

// An "Error signal" step has no log of its own, only the message it was given.
const isSignal = (step: any): boolean => /^error signal$/i.test(step.name)

const isBroken = (step: any): boolean =>
  ["failed", "unstable", "aborted"].includes(stateOf(step.status))

const stepDetails = (view: View, step: any, tail: boolean): Detail[] => {
  const last = linesOf(step.logTail)
  if (isSignal(step)) return last.slice(-1).map((text) => ({ text }))

  const blocks: any[] = step.errorLines ?? []
  const links: string[] = step.reportLinks ?? []
  const of = step.logLineCount ? ` of ${count(step.logLineCount)}` : ""
  const separator = view.ascii ? " - " : " · "
  const details: Detail[] = isBroken(step)
    ? []
    : [remark(`Jenkins names no failing step. The last one is ${step.name}.`)]

  blocks.forEach((block, i) => {
    details.push(...block.text.map((text: string) => ({ text })))
    const place = `line ${count(block.line)}${of}`
    const link = i === blocks.length - 1 && links.length === 1 ? links[0] : ""
    details.push({ text: place, quiet: true, link, separator })
  })
  if (links.length > 1 || !blocks.length)
    details.push(...links.map((link) => ({ text: "", quiet: true, link })))

  if (last.length && (tail || !blocks.length)) {
    if (step.errorLines)
      details.push(
        remark(
          blocks.length ? "last lines:" : "no error line found, last lines:",
        ),
      )
    details.push(...last.map((text) => ({ text })))
  }
  return details
}

const stageFinding = (view: View, stage: any, tail: boolean): Finding => {
  const [step] = stage.steps
  const within =
    step && isBroken(step) && !isSignal(step) ? `, in ${step.name}` : ""
  return {
    state: stateOf(stage.status),
    name: oneLine(`${stage.name}${within}`),
    details: stage.steps.length
      ? stage.steps.flatMap((s: any) => stepDetails(view, s, tail))
      : [remark("Jenkins gives no step for this stage.")],
  }
}

// What the library remarks on that these lines already say.
const ALREADY_SAID =
  /^(build still running|no pipeline stages|no failing stage found|no stages data)/

const sentence = (text: string): string =>
  text.charAt(0).toUpperCase() + text.slice(1).replace(/\.?$/, ".")

export interface WhyOptions {
  // The build itself, for its duration, and the stages it is running.
  build?: any
  running?: string[]
  tail?: boolean
  // The --server in use, so that a suggested command reaches the same Jenkins.
  server?: string
  now?: number
}

// The lines `jenkins why` prints: the stages and tests that failed, and where.
export const formatWhy = (
  view: View,
  diagnosis: any,
  { build, running = [], tail = false, server, now = Date.now() }: WhyOptions,
): string[] => {
  const { job, tests } = diagnosis
  const number = String(diagnosis.build)
  const state: State = diagnosis.result ? stateOf(diagnosis.result) : "running"
  const { broken, notRun } = splitStages(diagnosis.failedStages ?? [])

  const culprits = broken
    .filter((stage) => stateOf(stage.status) === state)
    .map((stage) => oneLine(stage.name))
  const detail = culprits.length
    ? `${state} at ${listNames(culprits)}`
    : state === "running" && running.length
      ? `running ${listNames(running.map(oneLine))}`
      : undefined

  const stages = broken.map((stage) => stageFinding(view, stage, tail))
  const skipped = notRun.map(
    (stage): Finding => ({ state: "not run", name: oneLine(stage.name) }),
  )
  const failures = (tests?.first ?? []).map((t: any): Finding => {
    const [error] = linesOf(t.error ?? "").filter((line) => line.trim())
    return {
      state: "failed",
      name: oneLine(t.name),
      details: error ? [{ text: error.trim() }] : [],
    }
  })
  const width = findingWidth([...stages, ...skipped, ...failures])
  const draw = (findings: Finding[]) => formatFindings(view, findings, width)

  const blocks: string[][] = stages.map((stage) => draw([stage]))
  if (skipped.length) blocks.push(draw(skipped))

  const remarks: string[] = (diagnosis.hints ?? [])
    .filter((hint: string) => !ALREADY_SAID.test(hint))
    .map(sentence)
  const noReport =
    !tests && !remarks.length && state !== "running"
      ? "This build has no test report."
      : ""
  const isClean = !stages.length && !tests?.failed
  if (isClean) {
    const said =
      state === "failed" || state === "unstable"
        ? "Jenkins names no failing stage or test."
        : state === "running"
          ? "Nothing has failed so far."
          : tests
            ? `Nothing failed. The test report has no failure among ${count(tests.total)} tests.`
            : ["Nothing failed.", noReport].filter(Boolean).join(" ")
    blocks.push([formatNote(view, said)])
  } else if (tests) {
    blocks.push([
      formatTitle(
        view,
        "Tests",
        `${count(tests.failed)} of ${count(tests.total)} failed`,
      ),
    ])
    if (failures.length) blocks.push(draw(failures))
    const more = tests.failed - failures.length
    if (more > 0) blocks.push([formatNote(view, `and ${count(more)} more`)])
    // A stage can fail outside the report (remote runners, scripts): say so
    // rather than let "0 failed" read as a clean build.
    if (!tests.failed)
      blocks.push([
        formatNote(view, "The failing stages above are not in this report."),
      ])
  } else if (noReport) blocks.push([formatNote(view, noReport)])
  if (remarks.length) blocks.push(remarks.map((r) => formatNote(view, r)))

  const command = (name: string, ...rest: string[]) => [
    server && "--server",
    server,
    name,
    job,
    number,
    ...rest,
  ]
  const steps = broken.flatMap((stage) => stage.steps)
  const hidesTail =
    !tail &&
    steps.some(
      (s) => !isSignal(s) && s.errorLines?.length && linesOf(s.logTail).length,
    )
  const hint =
    state === "running"
      ? formatHint(view, "Watch", command("stages", "--watch"))
      : hidesTail
        ? formatHint(view, "Log", command("why", "--tail"))
        : !steps.length && (state === "failed" || state === "unstable")
          ? formatHint(view, "Log", command("console"))
          : ""
  if (hint) blocks.push([hint])

  return [
    formatHeading(view, {
      state,
      job,
      build: number,
      detail,
      duration: build && buildTime(build, now),
    }),
    ...(diagnosis.url ? [formatNote(view, diagnosis.url)] : []),
    ...blocks.flatMap((lines) => ["", ...lines]),
  ]
}
