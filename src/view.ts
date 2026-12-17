import chalk from "chalk"
import stringWidth from "string-width"
import wrapAnsi from "wrap-ansi"
import { clipLine } from "./live-frame.js"
import { SPINNER_FRAMES } from "./spinner.js"

// How a command prints what it found, shared so that commands cannot drift apart.
//
// - At a terminal: aligned columns, a glyph and a word for every state, readable
//   durations, and the next useful command.
// - Piped or captured: the same facts in plain text. The word carries the state;
//   there is no glyph, colour or hint, and names are never shortened.
export interface View {
  terminal: boolean
  color: boolean
  ascii: boolean
  width: number
}

type Output = { isTTY?: boolean; columns?: number }

// A locale that is set and is not UTF-8 cannot draw `✓`.
const needsAscii = (env: NodeJS.ProcessEnv): boolean => {
  const locale = env.LC_ALL || env.LC_CTYPE || env.LANG
  return (
    env.JENKINS_CLI_NO_ICONS === "1" ||
    env.JENKINS_CLI_PLAIN === "1" ||
    env.TERM === "dumb" ||
    (!!locale && !/utf-?8/i.test(locale))
  )
}

// Decided on stdout alone: stderr is often still a terminal when stdout is not.
// `pretty` is the caller forcing the terminal layout, e.g. into `less -R`.
export const viewFor = (
  out: Output,
  { color = false, pretty = false } = {},
  env: NodeJS.ProcessEnv = process.env,
): View => ({
  terminal: !!out.isTTY || pretty,
  color,
  ascii: needsAscii(env),
  width: out.columns || 80,
})

export type State =
  | "passed"
  | "failed"
  | "aborted"
  | "unstable"
  | "skipped"
  | "not run"
  | "running"
  | "paused"
  | "no builds"
  | "no jobs"
  | "folder"
  | "disabled"
  | "unknown"

type Paint = (text: string) => string

// Glyphs follow @kud/ink-ui, ASCII set included, so a state looks the same in
// the explorer and here.
const STATES: Record<State, { glyph: string; ascii: string; paint: Paint }> = {
  passed: { glyph: "✓", ascii: "+", paint: chalk.green },
  failed: { glyph: "✗", ascii: "x", paint: chalk.red },
  // Someone stopped it, which is not a failure.
  aborted: { glyph: "⊘", ascii: "~", paint: chalk.gray },
  unstable: { glyph: "⚠", ascii: "!", paint: chalk.yellow },
  skipped: { glyph: "-", ascii: "-", paint: chalk.dim },
  "not run": { glyph: "-", ascii: "-", paint: chalk.dim },
  "no builds": { glyph: "-", ascii: "-", paint: chalk.dim },
  "no jobs": { glyph: "-", ascii: "-", paint: chalk.dim },
  folder: { glyph: " ", ascii: " ", paint: chalk.blue },
  disabled: { glyph: "-", ascii: "-", paint: chalk.dim },
  running: { glyph: SPINNER_FRAMES[0], ascii: "/", paint: chalk.cyan },
  paused: { glyph: "◆", ascii: "*", paint: chalk.blue },
  unknown: { glyph: "?", ascii: "?", paint: chalk.dim },
}

const JENKINS_STATES: Record<string, State> = {
  SUCCESS: "passed",
  FAILED: "failed",
  FAILURE: "failed",
  ABORTED: "aborted",
  UNSTABLE: "unstable",
  NOT_EXECUTED: "skipped",
  NOT_BUILT: "skipped",
  SKIPPED: "skipped",
  IN_PROGRESS: "running",
  RUNNING: "running",
  PAUSED: "paused",
  PAUSED_PENDING_INPUT: "paused",
}

export const stateOf = (status: unknown): State =>
  JENKINS_STATES[String(status ?? "").toUpperCase()] ?? "unknown"

const ASCII_FRAMES = ["-", "\\", "|", "/"]

// The spinner's glyph at a given tick, or the still one without a tick.
const glyphOf = (view: View, state: State, tick?: number): string => {
  const { glyph, ascii } = STATES[state]
  if (state !== "running" || tick === undefined)
    return view.ascii ? ascii : glyph
  const frames = view.ascii ? ASCII_FRAMES : SPINNER_FRAMES
  return frames[tick % frames.length]
}

const paintWith = (view: View, paint: Paint, text: string): string =>
  view.color && text ? paint(text) : text

export const dim = (view: View, text: string): string =>
  paintWith(view, chalk.dim, text)

// 0s, <1s, 12s, 2m 2s, 1h 5m
export const formatDuration = (ms: number): string => {
  if (ms > 0 && ms < 1000) return "<1s"
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

// today 14:02, yesterday 17:40, 14 Dec 09:12, 14 Dec 2025 09:12 at a terminal,
// in local time; a pipe gets the same instant in UTC.
export const formatWhen = (view: View, ms: number, now: number): string => {
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return ""
  if (!view.terminal) return date.toISOString().replace(/\.\d+Z$/, "Z")
  const today = new Date(now)
  const yesterday = new Date(now)
  yesterday.setDate(today.getDate() - 1)
  const time = [date.getHours(), date.getMinutes()]
    .map((n) => String(n).padStart(2, "0"))
    .join(":")
  if (date.toDateString() === today.toDateString()) return `today ${time}`
  if (date.toDateString() === yesterday.toDateString())
    return `yesterday ${time}`
  const month = date.toLocaleString("en-GB", { month: "short" })
  const year =
    date.getFullYear() === today.getFullYear() ? "" : ` ${date.getFullYear()}`
  return `${date.getDate()} ${month}${year} ${time}`
}

const ellipsisOf = (view: View) => (view.ascii ? "..." : "…")

const shorten = (view: View, text: string, width: number): string => {
  if (stringWidth(text) <= width) return text
  const mark = ellipsisOf(view)
  const room = width - mark.length
  return room > 0 ? clipLine(text, room).trimEnd() + mark : ""
}

export const pad = (text: string, width: number): string =>
  text + " ".repeat(Math.max(0, width - stringWidth(text)))

const padLeft = (text: string, width: number): string =>
  " ".repeat(Math.max(0, width - stringWidth(text))) + text

export const widest = (cells: string[]): number =>
  Math.max(0, ...cells.map((cell) => stringWidth(cell)))

const INDENT = "  "
export const indentOf = (view: View) => (view.terminal ? INDENT : "")

// A heading for something that has no state of its own, such as a folder.
export const formatTitle = (view: View, name: string, said: string): string =>
  `${indentOf(view)}${paintWith(view, chalk.bold, name)}${view.ascii ? " - " : " · "}${dim(view, said)}`

interface Heading {
  state: State
  job: string
  build?: string
  // Said instead of the state's word, and kept like it: "2 of 412 tests failed".
  said?: string
  // What happened, when it says more than the state: "failed at Deploy".
  detail?: string
  // Follows what is said, when there is room: "3 skipped".
  aside?: string
  duration?: number
  // How long a running build is likely to take: "about 38m".
  estimate?: string
}

// `✗ acme/api-gateway/main #951 · failed at Deploy · 40m 22s`, on one row of a
// terminal. Short of room the job's leading folders go first, then the detail,
// the estimate and the time; the build number and the state always stay.
export const formatHeading = (
  view: View,
  { state, job, build, said: word = state, detail, aside, duration, estimate }: Heading,
  tick?: number,
): string => {
  const separator = view.ascii ? " - " : " · "
  const number = build ? `#${build}` : ""
  const spent = duration === undefined ? "" : formatDuration(duration)
  const time = spent && estimate ? `${spent} of ${estimate}` : spent
  const folders = job.split("/")
  const jobs = [
    job,
    ...folders
      .slice(1)
      .map((_, i) => `${ellipsisOf(view)}/${folders.slice(i + 1).join("/")}`),
  ]
  const what = [detail ?? word, aside].filter(Boolean).join(separator)
  const candidates = [
    ...jobs.map((name) => [name, what, time]),
    ...jobs.map((name) => [name, word, time]),
    ...jobs.map((name) => [name, word, spent]),
    ["", word, time],
    ["", word, ""],
  ].map(([name, said, took]) => ({
    title: [name, number].filter(Boolean).join(" "),
    said,
    took,
  }))
  const textOf = ({ title, said, took }) =>
    [title, said, took].filter(Boolean).join(separator)

  const room = view.width - INDENT.length - 2
  const chosen = view.terminal
    ? (candidates.find((c) => stringWidth(textOf(c)) <= room) ??
      candidates.at(-1))
    : candidates[0]

  const { paint } = STATES[state]
  const text = [
    paintWith(view, chalk.bold, chosen.title),
    paintWith(view, paint, chosen.said),
    dim(view, chosen.took),
  ]
    .filter(Boolean)
    .join(separator)
  if (!view.terminal) return text
  return `${INDENT}${paintWith(view, paint, glyphOf(view, state, tick))} ${text}`
}

export interface Row {
  // A row without a state only counts what could not be shown.
  state?: State
  name: string
  duration?: number
  // A build number, shown where a row without one has its duration.
  build?: string
  reason?: string
  id?: string
  // How many stages the row stands for.
  count?: number
}

const paintsOf = (state?: State): { word: Paint; glyph: Paint; name: Paint } => {
  const paint = state ? STATES[state].paint : chalk.dim
  if (state === "failed")
    return { word: chalk.red.bold, glyph: chalk.red.bold, name: chalk.red.bold }
  return {
    word: state === "passed" ? chalk.dim : paint,
    glyph: paint,
    name: paint === chalk.dim ? chalk.dim : (text) => text,
  }
}

// What every row starts with: the glyph, at a terminal, and the word.
const leadOf = (
  view: View,
  state: State | undefined,
  width: number,
  tick?: number,
): string => {
  const { word, glyph } = paintsOf(state)
  const sign = state ? glyphOf(view, state, tick) : " "
  return [
    indentOf(view),
    view.terminal ? `${paintWith(view, glyph, sign)} ` : "",
    paintWith(view, word, pad(state ?? "", width)),
    "  ",
  ].join("")
}

// State, name, duration and reason, in columns. At a terminal a name gives way
// to the width; the state, the duration and the build number never do.
export const formatRows = (
  view: View,
  rows: Row[],
  { ids = false, tick = undefined as number | undefined } = {},
): string[] => {
  const words = rows.map((r) => r.state ?? "")
  const times = rows.map(
    (r) =>
      r.build ?? (r.duration === undefined ? "" : formatDuration(r.duration)),
  )
  const idCells = ids ? rows.map((r) => r.id ?? "") : []
  const wordWidth = widest(words)
  const timeWidth = widest(times)
  const idWidth = widest(idCells)

  const start =
    indentOf(view).length +
    (view.terminal ? 2 : 0) +
    wordWidth +
    2 +
    (ids ? idWidth + 2 : 0)
  const end = timeWidth ? timeWidth + 2 : 0
  const longest = widest(rows.map((r) => r.name))
  const nameWidth = view.terminal
    ? Math.min(longest, Math.max(10, view.width - start - end))
    : longest

  // The reason sits in its own column when there is room, else right after the
  // name, which a row with a reason and no duration leaves free.
  const reasonCell = (row: Row, name: string, time: string): string => {
    if (!row.reason) return ""
    const aligned = start + nameWidth + end + 2
    const aside = start + stringWidth(name) + 2
    const size = stringWidth(row.reason)
    if (!view.terminal || aligned + size <= view.width)
      return `${pad(name, nameWidth)}${timeWidth ? `  ${padLeft(time, timeWidth)}` : ""}  ${dim(view, row.reason)}`
    if (time) return ""
    const said = shorten(view, row.reason, view.width - aside)
    return said ? `${name}  ${dim(view, said)}` : ""
  }

  return rows.map((row, i) => {
    const name = view.terminal ? shorten(view, row.name, nameWidth) : row.name
    const paintName = paintsOf(row.state).name
    const lead =
      leadOf(view, row.state, wordWidth, tick) +
      (ids ? `${dim(view, pad(idCells[i], idWidth))}  ` : "")

    const withReason = reasonCell(
      row,
      paintWith(view, paintName, name),
      times[i],
    )
    if (withReason) return (lead + withReason).trimEnd()
    const time =
      times[i] && dim(view, row.build ?? padLeft(times[i], timeWidth))
    return `${lead}${paintWith(view, paintName, time ? pad(name, nameWidth) : name)}${time ? `  ${time}` : ""}`.trimEnd()
  })
}

export interface Detail {
  text: string
  quiet?: boolean
  // A link follows the text when it fits, else it gets a line to itself. It is
  // never wrapped, which would break it.
  link?: string
  separator?: string
}

// Something that went wrong, and the lines that explain it.
export interface Finding {
  state: State
  name: string
  details?: Detail[]
}

export const findingWidth = (findings: Finding[]): number =>
  widest(findings.map((f) => f.state))

// Like formatRows, for text that has to be read whole: it wraps under itself.
export const formatFindings = (
  view: View,
  findings: Finding[],
  width = findingWidth(findings),
): string[] => {
  const start = indentOf(view).length + (view.terminal ? 2 : 0) + width + 2
  const room = Math.max(20, view.width - start)
  const under = " ".repeat(start)
  const wrap = (text: string): string[] =>
    view.terminal
      ? wrapAnsi(text, room, { hard: true, trim: false }).split("\n")
      : [text]

  const detailLines = ({ text, quiet, link, separator = " " }: Detail) => {
    const joined = [text, link].filter(Boolean).join(separator)
    const lines =
      link && view.terminal && stringWidth(joined) > room
        ? [...(text ? wrap(text) : []), link]
        : link
          ? [joined]
          : wrap(text)
    return lines.map((line) =>
      (under + (quiet ? dim(view, line) : line)).trimEnd(),
    )
  }
  return findings.flatMap(({ state, name, details = [] }) => [
    ...wrap(name).map(
      (line, i) =>
        (i ? under : leadOf(view, state, width)) +
        paintWith(view, paintsOf(state).name, line.trim()),
    ),
    ...details.flatMap(detailLines),
  ])
}

const SHELL_SAFE = /^[\w./:@%+=,-]+$/
const shellQuote = (word: string): string =>
  SHELL_SAFE.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`

// The next useful command, ready to copy. Only a terminal gets one.
export const formatHint = (
  view: View,
  label: string,
  args: (string | undefined)[],
): string =>
  view.terminal
    ? `${INDENT}${dim(view, `${label}:`)} jenkins ${args
        .filter((a): a is string => !!a)
        .map(shellQuote)
        .join(" ")}`
    : ""

// A remark under the rows. It is a fact, so a pipe gets it too.
export const formatNote = (view: View, text: string): string =>
  `${indentOf(view)}${dim(view, text)}`
