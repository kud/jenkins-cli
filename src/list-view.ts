import { buildState, buildTime } from "./build-view.js"
import {
  formatHeading,
  formatHint,
  formatRows,
  formatTitle,
  formatWhen,
  stateOf,
  type Row,
  type State,
  type View,
} from "./view.js"

interface ListOptions {
  // The --server in use, so that a suggested command reaches the same Jenkins.
  server?: string
  now?: number
}

const command = (server: string | undefined, ...args: string[]) => [
  server && "--server",
  server,
  ...args,
]

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

const underHeading = (heading: string, rows: string[], hint = "") => [
  heading,
  "",
  ...rows,
  ...(hint ? ["", hint] : []),
]

// The last builds of a job, newest first.
export const formatBuilds = (
  view: View,
  job: string,
  builds: any[],
  { server, now = Date.now() }: ListOptions = {},
): string[] => {
  const rows = formatRows(
    view,
    builds.map((build) => ({
      state: buildState(build),
      name: `#${build.number}`,
      duration: buildTime(build, now),
      reason: build.timestamp ? formatWhen(view, build.timestamp, now) : "",
    })),
  )
  if (!view.terminal) return rows
  // Only the latest result is news: an old failure has been built over.
  const latest = builds.find((build) => !build.building)
  const broken = ["failed", "unstable"].includes(buildState(latest))
  return underHeading(
    formatTitle(
      view,
      job,
      builds.length === 1 ? "last build" : `last ${builds.length} builds`,
    ),
    rows,
    broken
      ? formatHint(
          view,
          "Why",
          command(server, "why", job, String(latest.number)),
        )
      : "",
  )
}

// Jenkins' colour ball, for a job whose last build was not given.
const COLOURS: Record<string, State> = {
  blue: "passed",
  red: "failed",
  yellow: "unstable",
  aborted: "aborted",
  disabled: "disabled",
  notbuilt: "no builds",
  grey: "no builds",
}

// A folder is the one thing Jenkins gives no colour.
const isFolder = (item: any): boolean =>
  item.color === undefined || item.color === null

const pathOf = (item: any): string => item.fullName || item.name || ""

const itemState = (item: any): State => {
  if (isFolder(item)) return "folder"
  const { lastBuild, color } = item
  if (/anime/.test(color) || (lastBuild && !lastBuild.result)) return "running"
  if (lastBuild) return stateOf(lastBuild.result)
  return COLOURS[String(color).split(/[_ ]/)[0]] ?? "unknown"
}

// The jobs and folders directly inside `folder`, or at the top level without one.
export const formatItems = (
  view: View,
  folder: string | undefined,
  items: any[],
  { server }: ListOptions = {},
): string[] => {
  // The path comes first, then tabs: scripts cut the first column.
  if (!view.terminal)
    return items.map((item) =>
      [
        `${pathOf(item)}${isFolder(item) ? "/" : ""}`,
        itemState(item),
        item.lastBuild?.number ? `#${item.lastBuild.number}` : "",
      ]
        .filter(Boolean)
        .join("\t"),
    )

  const jobs = items.filter((item) => !isFolder(item))
  const folders = items.filter(isFolder)
  const within = folder ? `${folder}/` : ""
  const rows = [...jobs, ...folders].map((item): Row => {
    const path = pathOf(item)
    const name = path.startsWith(within) ? path.slice(within.length) : path
    return {
      state: itemState(item),
      name: isFolder(item) ? `${name}/` : name,
      build: item.lastBuild?.number ? `#${item.lastBuild.number}` : undefined,
    }
  })
  const count = [
    jobs.length || !folders.length ? plural(jobs.length, "job") : "",
    folders.length ? plural(folders.length, "folder") : "",
  ]
    .filter(Boolean)
    .join(", ")
  const first = jobs[0] ?? folders[0]
  const path = pathOf(first)
  const target = within && !path.startsWith(within) ? within + path : path
  return underHeading(
    formatTitle(view, folder ?? "Top level", count),
    formatRows(view, rows),
    formatHint(
      view,
      jobs.length ? "Builds" : "Open",
      command(server, "list", target),
    ),
  )
}

export const formatNothing = (
  view: View,
  job: string,
  state: "no builds" | "no jobs",
): string => formatHeading(view, { state, job })
