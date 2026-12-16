import type { JenkinsClient } from "@kud/jenkins"
import {
  formatHeading,
  formatHint,
  formatNote,
  formatRows,
  stateOf,
  type Row,
  type State,
  type View,
} from "./view.js"

// What Jenkins says about stages, beyond the status `wfapi/describe` gives them.
//
// A declarative pipeline throws the first error again from every stage that
// follows, so a stage it skipped is reported as FAILED (or ABORTED), like one
// that ran and failed. What tells them apart is the line it writes to the console for each
// stage it skips, never the duration.
export interface StageEvidence {
  // Short descriptions of what started the build.
  causes?: string[]
  console?: string
  consoleUnread?: boolean
}

type Skip = "failure" | "unstable" | "condition"

// The whole line, after any `[timestamp]` or `[branch]` prefix: a build that
// merely quotes the sentence does not match.
const SKIP_NOTICE =
  /^(?:\[[^\]]*\] ?)*Stage "(.+)" skipped due to (earlier failure\(s\)|earlier stage\(s\) marking the build as unstable|when conditional)\s*$/
const RESTARTED = /^Restarted from build #\d+, stage (.+)$/

const readNotices = (text = ""): Map<string, Skip[]> => {
  const notices = new Map<string, Skip[]>()
  for (const line of text.split("\n")) {
    const [, name, why] = line.match(SKIP_NOTICE) ?? []
    if (!name) continue
    const skip: Skip = why.startsWith("earlier failure")
      ? "failure"
      : why.startsWith("when")
        ? "condition"
        : "unstable"
    notices.set(name, [...(notices.get(name) ?? []), skip])
  }
  return notices
}

// The state a skipped stage is reported with, per reason for skipping it.
const REPORTED_AS: Record<Skip, State[]> = {
  failure: ["failed", "aborted", "skipped"],
  unstable: ["passed", "skipped"],
  condition: ["skipped"],
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim()

const isActive = (state: State) => state === "running" || state === "paused"

const stagesOf = (data: any): any[] =>
  Array.isArray(data?.stages) ? data.stages : []

const listNames = (names: string[]): string =>
  names.length > 2
    ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`
    : names.join(" and ")

export const describeStages = (
  data: any,
  { causes = [], console: text, consoleUnread = false }: StageEvidence = {},
): { rows: Row[]; note?: string } => {
  const stages = stagesOf(data)
  const notices = readNotices(text)
  const origin = causes
    .map((cause) => cause.match(RESTARTED)?.[1])
    .filter(Boolean)
    .at(-1)
  const restart = stages.findIndex(
    (s) => s.name === origin && stateOf(s.status) !== "skipped",
  )
  const unsure = new Set<string>()

  const rows = stages.map((stage, i): Row => {
    const reported = stateOf(stage.status)
    const name = String(stage.name ?? stage.id ?? "")
    const id = stage.id === undefined ? undefined : String(stage.id)
    const row: Row = { state: reported, name: oneLine(name), id }
    const duration = Number(stage.durationMillis) || 0

    const skips = (notices.get(name) ?? []).filter((skip) =>
      REPORTED_AS[skip].includes(reported),
    )
    const twins = stages.filter(
      (s) => s.name === stage.name && stateOf(s.status) === reported,
    ).length
    // Two stages may share a name, and the console only gives names.
    if (skips.length && skips.length < twins) unsure.add(name)
    else if (skips.length) {
      if (skips[0] === "failure") return { ...row, state: "not reached" }
      const reason =
        skips[0] === "unstable" ? "build was unstable" : "condition not met"
      return { ...row, state: "skipped", reason }
    }
    if (reported === "skipped")
      return i < restart ? { ...row, reason: `restarted from ${origin}` } : row
    return { ...row, duration }
  })

  const note = consoleUnread
    ? "Could not read the console: a stage shown as failed or passed may never have run."
    : unsure.size
      ? `Several stages are named ${listNames([...unsure])} and Jenkins does not say which of them ran.`
      : undefined
  return { rows, note }
}

const isBroken = (stage: any) =>
  ["failed", "aborted"].includes(stateOf(stage.status))

// The console is worth its download only where a status may be hiding a skip.
const needsConsole = (data: any): boolean => {
  const stages = stagesOf(data)
  if (stages.filter(isBroken).length > 1) return true
  const unstable = stages.findIndex((s) => stateOf(s.status) === "unstable")
  return (
    stateOf(data?.status) === "unstable" &&
    unstable >= 0 &&
    stages.slice(unstable).some((s) => stateOf(s.status) === "passed")
  )
}

type StagesClient = Pick<
  JenkinsClient,
  "getPipelineStages" | "getBuildChanges" | "getConsoleText"
>

// Reads the stages of a build, then what it takes to describe them. A watch asks
// again every few seconds: the extra answers are kept until the stages that
// called for them change.
export const createStagesReader = (
  client: StagesClient,
  job: string,
  clean: <T>(value: T) => T,
) => {
  const evidence: StageEvidence = {}
  let consoleFor = ""

  return async (build?: string): Promise<any> => {
    const data: any = clean(await client.getPipelineStages(job, build as any))
    const number = Number(data?.id ?? build)
    if (!Number.isInteger(number) || number <= 0) return data

    const skipped = stagesOf(data).some((s) => stateOf(s.status) === "skipped")
    const readCauses = async () => {
      if (!skipped || evidence.causes) return
      const changes = await client
        .getBuildChanges(job, number)
        .catch(() => undefined)
      evidence.causes = changes && clean(changes.causes)
    }
    const readConsole = async () => {
      const wanted = needsConsole(data)
        ? `${data.status}:${stagesOf(data).filter((s) => !isActive(stateOf(s.status))).length}`
        : ""
      if (wanted === consoleFor) return
      const text = await client
        .getConsoleText(job, number)
        .catch(() => undefined)
      evidence.console = text === undefined ? undefined : clean(String(text))
      evidence.consoleUnread = text === undefined
      consoleFor = text === undefined ? "" : wanted
    }
    await Promise.all([readCauses(), readConsole()])
    return { ...data, described: describeStages(data, evidence) }
  }
}

// Neighbouring stages skipped for the same reason, as one row.
export const foldSkipped = (rows: Row[]): Row[] =>
  rows.reduce<Row[]>((folded, row) => {
    const last = folded.at(-1)
    if (
      row.state !== "skipped" ||
      last?.state !== "skipped" ||
      last.reason !== row.reason
    )
      return [...folded, row]
    const count = (last.count ?? 1) + 1
    return [
      ...folded.slice(0, -1),
      { state: "skipped", reason: row.reason, name: `${count} stages`, count },
    ]
  }, [])

const countOf = (rows: Row[]) => rows.reduce((n, r) => n + (r.count ?? 1), 0)

// Shrink the rows to at most `max` for a terminal too short for them. Passed
// stages fold into one row first, then the ones that never ran; running and
// failed stages are the last to go.
export const foldToFit = (rows: Row[], max: number): Row[] => {
  const fold = (all: Row[], state: State): Row[] => {
    const same = all.filter((r) => r.state === state)
    if (all.length <= max || same.length < 2) return all
    const count = countOf(same)
    const summary = { state, name: `${count} stages`, count }
    return all.flatMap((r) =>
      r.state !== state ? [r] : r === same[0] ? [summary] : [],
    )
  }
  const folded = (["passed", "skipped", "not reached"] as State[]).reduce(
    fold,
    rows,
  )
  if (folded.length <= max) return folded

  const urgent = ({ state }: Row) =>
    state && (isActive(state) || state === "failed") ? 0 : 1
  const byUrgency = [...folded].sort((a, b) => urgent(a) - urgent(b))
  if (max <= 1) return byUrgency.slice(0, 1)
  const kept = new Set(byUrgency.slice(0, max - 1))
  const hidden = countOf(folded.filter((r) => !kept.has(r)))
  return [
    ...folded.filter((r) => kept.has(r)),
    { name: `${hidden} more stages`, count: hidden },
  ]
}

export interface StagesOptions {
  job: string
  build?: string
  // The --server in use, so that a suggested command reaches the same Jenkins.
  server?: string
  all?: boolean
  ids?: boolean
  graph?: boolean
  watching?: boolean
}

const detailOf = (state: State, rows: Row[]): string | undefined => {
  const names = rows.filter((r) => r.state === state).map((r) => r.name)
  if (!names.length || state === "passed" || state === "skipped") return
  return `${state}${state === "running" ? "" : " at"} ${listNames(names)}`
}

const hintFor = (
  view: View,
  state: State,
  { job, build, server, watching }: StagesOptions,
): string => {
  const command = (name: string, ...rest: string[]) => [
    server && "--server",
    server,
    name,
    job,
    build,
    ...rest,
  ]
  if (state === "failed") return formatHint(view, "Why", command("why"))
  if (state === "paused") return formatHint(view, "Answer", command("open"))
  if (state === "running" && !watching)
    return formatHint(view, "Watch", command("stages", "--watch"))
  return ""
}

// The lines `jenkins stages` prints, live or not. `maxLines` folds the rows to
// fit a screen; `tick` animates what is running.
export const formatStages = (
  view: View,
  data: any,
  options: StagesOptions,
  { maxLines = Infinity, tick = undefined as number | undefined } = {},
): string[] => {
  const { all = false, ids = false, graph = false } = options
  const build = /^\d+$/.test(String(data?.id ?? ""))
    ? String(data.id)
    : options.build
  const state = stateOf(data?.status)
  const { rows, note } = data?.described ?? describeStages(data)

  const heading = formatHeading(
    view,
    {
      state,
      job: options.job,
      build,
      detail: detailOf(state, rows),
      duration:
        data?.durationMillis === undefined
          ? undefined
          : Number(data.durationMillis) || 0,
    },
    tick,
  )
  const after = [
    note && formatNote(view, note),
    hintFor(view, state, { ...options, build }),
  ].filter((line): line is string => !!line)
  const footer = after.length ? ["", ...after] : []

  if (!rows.length)
    return [
      heading,
      "",
      formatNote(view, "No stages in this build."),
      ...footer,
    ]

  const shown = !view.terminal || all || ids ? rows : foldSkipped(rows)
  const draw = (some: Row[]) =>
    formatRows(view, some, { spine: graph, ids, tick })
  const full = [heading, "", ...draw(shown), ...footer]
  if (full.length <= maxLines) return full
  // Too short a screen: the rows matter more than what follows them.
  const room = Math.max(1, maxLines - 2)
  return [heading, "", ...draw(foldToFit(shown, room))].slice(
    0,
    Math.max(1, maxLines),
  )
}
