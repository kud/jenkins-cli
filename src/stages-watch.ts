import chalk from "chalk"
import {
  createLiveFrame,
  terminalSize,
  type FrameStream,
} from "./live-frame.js"
import { formatStages, type StagesOptions } from "./stages-view.js"
import { formatNote, stateOf, viewFor } from "./view.js"

const TICK_MS = 125
const POLL_EVERY = 20 // re-fetch every 20 ticks (~2.5s); animate every tick

const MAX_FAILED_POLLS = 8 // in a row: ~20s when refused, longer on timeouts

const HIDE_CURSOR = "\x1b[?25l"
const SHOW_CURSOR = "\x1b[?25h"

const sleepFor = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

// A build is still worth watching only while it's actively running; any terminal
// state (or an empty status, meaning nothing to follow) ends the loop.
const isRunning = (data: any): boolean =>
  ["running", "paused"].includes(stateOf(data?.status))

const buildNumberOf = (data: any): string | undefined =>
  /^\d+$/.test(String(data?.id ?? "")) ? String(data.id) : undefined

// Asking again cannot help when Jenkins refuses the credentials or does not know
// the build. Anything else (no connection, timeout, 5xx, throttling) may pass.
const isFinal = (error: any): boolean => {
  const status = Number(error?.status)
  return status >= 400 && status < 500 && status !== 408 && status !== 429
}

const reasonOf = (error: any): string => {
  if (error?.status) return `HTTP ${error.status}`
  return error?.status === 0 ? "no response" : "unreadable answer"
}

interface WatchOptions extends Omit<StagesOptions, "watching"> {
  color: boolean
  out?: FrameStream
  sleep?: (ms: number) => Promise<void>
}

// Live pipeline view: repaints the rows of `jenkins stages` in place, animating a spinner on
// in-progress stages, until the build reaches a terminal state. This is the
// CLI-layer "live" mode — passive (no navigation), so it stays ANSI + stdout
// rather than mounting an interactive Ink surface.
//
// The first answer decides which build is watched: from then on that number is
// asked for, so a newer build starting meanwhile cannot take over the view.
//
// A failed poll leaves the last tree up with a note under it and is tried again;
// only several in a row end the watch.
export const watchStages = async (
  fetchStages: (build?: string) => Promise<any>,
  {
    color,
    out = process.stdout,
    sleep = sleepFor,
    ...options
  }: WatchOptions,
): Promise<any> => {
  const { build } = options
  const frame = createLiveFrame(out)
  let drawn = false

  const draw = (data: any, tick: number | undefined, failed = 0) => {
    const { columns, rows } = terminalSize(out)
    const view = viewFor({ isTTY: true, columns }, { color })
    const notice = `Jenkins isn't answering, retrying (${failed}/${MAX_FAILED_POLLS})`
    const footer = failed ? [formatNote(view, notice)] : []
    // The closing frame is never repainted, so it can show every row even where
    // the live one had to be folded.
    const maxLines = isRunning(data) ? rows - 1 - footer.length : Infinity
    const lines = formatStages(
      view,
      data,
      { ...options, watching: true },
      { maxLines, tick },
    )
    frame.draw([...lines, ...footer])
    drawn = true
  }

  const onSigint = () => {
    const note = "stopped watching, build continues"
    // \r + erase: the terminal has just echoed ^C on this row.
    if (drawn) out.write(`\r\x1b[K${color ? chalk.dim(note) : note}\n`)
    out.write(SHOW_CURSOR)
    process.exit(130)
  }
  const onSigterm = () => {
    out.write(SHOW_CURSOR)
    process.exit(143)
  }

  process.on("SIGINT", onSigint)
  process.on("SIGTERM", onSigterm)
  out.write(HIDE_CURSOR)

  try {
    let data = await fetchStages(build)
    const pinned = buildNumberOf(data) ?? build
    let polling = false
    let failed = 0
    let failure: Error | undefined

    // Runs beside the animation: the last known tree stays up, still spinning,
    // until the answer arrives.
    const poll = async () => {
      polling = true
      try {
        const answer = await fetchStages(pinned)
        // A proxy or a starting Jenkins can answer 200 with an HTML page.
        if (!answer?.status) throw new Error("not a pipeline description")
        data = answer
        failed = 0
      } catch (error) {
        failed++
        if (isFinal(error)) failure = error
        else if (failed >= MAX_FAILED_POLLS)
          failure = new Error(
            `Jenkins stopped answering: gave up after ${failed} failed attempts in a row (${reasonOf(error)}). The build may still be running.`,
          )
      } finally {
        polling = false
      }
    }

    for (let tick = 0; ;) {
      const running = isRunning(data)
      draw(data, running ? tick : undefined, failure ? 0 : failed)
      if (failure) throw failure
      if (!running) return data
      await sleep(TICK_MS)
      tick++
      if (tick % POLL_EVERY === 0 && !polling) void poll()
    }
  } finally {
    process.off("SIGINT", onSigint)
    process.off("SIGTERM", onSigterm)
    out.write(SHOW_CURSOR)
  }
}
