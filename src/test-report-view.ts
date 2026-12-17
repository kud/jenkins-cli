import { oneLine } from "./build-view.js"
import {
  formatFindings,
  formatHeading,
  formatHint,
  formatNote,
  type Finding,
  type State,
  type View,
} from "./view.js"

// A matrix build or one that gathers other builds nests a report per child.
const suitesOf = (report: any): any[] => [
  ...(report?.suites ?? []),
  ...(report?.childReports ?? []).flatMap((c: any) => suitesOf(c?.result)),
]

const isFailed = (test: any): boolean =>
  ["FAILED", "REGRESSION"].includes(test?.status)

const firstLine = (text: unknown): string =>
  String(text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean) ?? ""

const findingOf = (test: any): Finding => {
  const error = firstLine(test.errorDetails) || firstLine(test.errorStackTrace)
  return {
    state: "failed",
    name: oneLine([test.className, test.name].filter(Boolean).join(".")),
    details: error ? [{ text: error }] : [],
  }
}

const count = (n: number): string => n.toLocaleString("en-GB")
const tests = (n: number): string => (n === 1 ? "test" : "tests")

const outcomeOf = (
  failed: number,
  skipped: number,
  total: number,
): { state: State; said: string; aside?: string } => {
  const aside = skipped ? `${count(skipped)} skipped` : undefined
  if (failed)
    return {
      state: "failed",
      said: `${count(failed)} of ${count(total)} ${tests(total)} failed`,
      aside,
    }
  const passed = total - skipped
  if (passed > 0)
    return { state: "passed", said: `${count(passed)} ${tests(passed)} passed`, aside }
  return total
    ? { state: "skipped", said: `${count(total)} ${tests(total)} skipped` }
    : { state: "not run", said: "no tests" }
}

export interface TestReportOptions {
  job: string
  build: string
  // The --server in use, so that a suggested command reaches the same Jenkins.
  server?: string
}

// The lines `jenkins test-report` prints: every failing test, whole.
export const formatTestReport = (
  view: View,
  report: any,
  { job, build, server }: TestReportOptions,
): string[] => {
  const findings = suitesOf(report)
    .flatMap((suite) => suite?.cases ?? [])
    .filter(isFailed)
    .map(findingOf)
  const failed = Number(report?.failCount ?? findings.length)
  const skipped = Number(report?.skipCount ?? 0)
  // Jenkins leaves the total out of an ordinary report.
  const total = Number(
    report?.totalCount ?? failed + skipped + Number(report?.passCount ?? 0),
  )

  const { state, said, aside } = outcomeOf(failed, skipped, total)
  const unnamed = failed - findings.length
  const blocks = [
    formatFindings(view, findings),
    unnamed > 0
      ? [formatNote(view, `${count(unnamed)} more that Jenkins does not name.`)]
      : [],
    failed && view.terminal
      ? [formatHint(view, "Why", [server && "--server", server, "why", job, build])]
      : [],
  ]
  return [
    formatHeading(view, { state, job, build, said, aside }),
    ...blocks.flatMap((lines) => (lines.length ? ["", ...lines] : [])),
  ]
}

export const formatNoReport = (view: View, job: string, build: string): string =>
  formatHeading(view, { state: "not run", job, build, said: "no test report" })
