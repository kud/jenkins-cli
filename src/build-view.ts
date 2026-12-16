import wrapAnsi from "wrap-ansi"
import {
  dim,
  formatDuration,
  formatHeading,
  formatHint,
  formatWhen,
  indentOf,
  pad,
  stateOf,
  widest,
  type State,
  type View,
} from "./view.js"

// How `status`, `list` and `why` read a build.

export const buildState = (build: any): State =>
  build?.building ? "running" : stateOf(build?.result)

// Jenkins gives a duration of 0 until the build ends.
export const buildTime = (build: any, now: number): number | undefined => {
  if (!build?.building) return Number(build?.duration) || 0
  const started = Number(build.timestamp)
  return started ? Math.max(0, now - started) : undefined
}

const estimateOf = (build: any, spent = 0): string | undefined => {
  const estimate = Number(build?.estimatedDuration)
  if (!build?.building || !(estimate > spent)) return
  // Only an average of earlier builds, so no seconds beyond the first minute.
  const rounded =
    estimate < 60_000 ? estimate : Math.round(estimate / 60_000) * 60_000
  return `about ${formatDuration(rounded).replace(/ 0[sm]$/, "")}`
}

const SECRET = /password|secret/i

interface Parameter {
  name: string
  // Absent when there is nothing to show, and `instead` says why.
  value?: string
  instead?: string
}

export const parametersOf = (build: any): Parameter[] =>
  (build?.actions ?? [])
    .flatMap((action: any) => action?.parameters ?? [])
    .map(({ _class, name: raw, value }: any): Parameter => {
      const name = oneLine(raw)
      if (SECRET.test(_class ?? "")) return { name, instead: "(hidden)" }
      if (value === undefined || value === null)
        return { name, instead: "(not given by Jenkins)" }
      return {
        name,
        value: typeof value === "object" ? JSON.stringify(value) : String(value),
      }
    })

const causesOf = (build: any): string[] => [
  ...new Set<string>(
    (build?.actions ?? [])
      .flatMap((action: any) => action?.causes ?? [])
      .map((cause: any) => oneLine(cause?.shortDescription))
      .filter(Boolean),
  ),
]

export const oneLine = (text: unknown): string =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()

const escapeBreaks = (text: string) =>
  text.replace(/\r/g, "\\r").replace(/\n/g, "\\n")

// Label and value in two columns. At a terminal a long value goes on under
// itself, so that no part of it can pass for another row.
const formatFacts = (view: View, facts: [string, string][]): string[] => {
  const width = widest(facts.map(([label]) => label))
  const indent = indentOf(view)
  return facts.flatMap(([label, value]) => {
    const start = `${indent}${dim(view, pad(label, width))}  `
    if (!view.terminal) return [(start + value).trimEnd()]
    const room = Math.max(10, view.width - indent.length - width - 2)
    const lines = wrapAnsi(value, room, { hard: true, trim: false }).split("\n")
    const under = " ".repeat(indent.length + width + 2)
    return lines.map((line, i) => ((i ? under : start) + line).trimEnd())
  })
}

export interface BuildOptions {
  job: string
  // The --server in use, so that a suggested command reaches the same Jenkins.
  server?: string
  now?: number
}

// The lines `jenkins status` prints.
export const formatBuild = (
  view: View,
  build: any,
  { job, server, now = Date.now() }: BuildOptions,
): string[] => {
  const state = buildState(build)
  const number = String(build?.number ?? "")
  const spent = buildTime(build, now)
  const heading = formatHeading(view, {
    state,
    job,
    build: number,
    duration: spent,
    estimate: estimateOf(build, spent),
  })

  const started = Number(build?.timestamp)
  const facts: [string, string][] = [
    ...(started
      ? [["Started", formatWhen(view, started, now)] as [string, string]]
      : []),
    ...causesOf(build).map((cause): [string, string] => ["Cause", cause]),
  ]
  const parameters = parametersOf(build)

  const command = (...args: string[]) => [server && "--server", server, ...args]
  const hint =
    state === "failed" || state === "unstable"
      ? formatHint(view, "Why", command("why", job, number))
      : state === "running"
        ? formatHint(view, "Watch", command("stages", job, number, "--watch"))
        : ""

  const blocks = view.terminal
    ? [
        formatFacts(view, facts),
        parameters.length
          ? [
              `${indentOf(view)}${dim(view, "Parameters")}`,
              "",
              ...formatFacts(
                view,
                parameters.map(({ name, value, instead }) => [
                  name,
                  instead ?? (value || '""').replace(/\r\n?/g, "\n"),
                ]),
              ),
            ]
          : [],
        hint ? [hint] : [],
      ]
    : [
        formatFacts(view, [
          ...facts,
          ...parameters.map(({ name, value, instead }): [string, string] => [
            "Param",
            instead ? `${name} ${instead}` : `${name}=${escapeBreaks(value!)}`,
          ]),
        ]),
      ]
  return [
    heading,
    ...blocks.flatMap((lines) => (lines.length ? ["", ...lines] : [])),
  ]
}
