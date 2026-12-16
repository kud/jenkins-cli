import { constants } from "node:os"
import { clipLine, type FrameStream } from "./live-frame.js"

// A tiny stderr spinner for one-shot commands. Deliberately not Ink: this is
// fire-and-forget feedback that must NOT touch stdout (so `jenkins list | grep`
// stays clean) and must vanish when output isn't an interactive terminal
// (pipes, CI, dumb terminals). Ink is reserved for the persistent explorer.

export const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]
const FRAMES = SPINNER_FRAMES

type SpinnerStream = FrameStream & { isTTY?: boolean }

const spinnerEnabled = (out: SpinnerStream): boolean =>
  !!out.isTTY &&
  !process.env.CI &&
  process.env.TERM !== "dumb" &&
  process.env.JENKINS_CLI_PLAIN !== "1"

export interface Spinner {
  setText(text: string): void
  stop(): void
}

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const

export const createSpinner = (
  text: string,
  out: SpinnerStream = process.stderr,
): Spinner => {
  const enabled = spinnerEnabled(out)
  let current = text
  let frame = 0
  let timer: ReturnType<typeof setInterval> | undefined

  // Ending on a signal skips every `finally`, and would keep the cursor hidden.
  const onSignal = (signal: NodeJS.Signals) => {
    stop()
    process.exit(128 + constants.signals[signal])
  }

  if (enabled) {
    for (const signal of SIGNALS) process.on(signal, onSignal)
    out.write("\x1b[?25l") // hide cursor
    timer = setInterval(() => {
      frame = (frame + 1) % FRAMES.length
      // One row only: \r cannot go back to the start of a wrapped line. The last
      // column stays free, as some terminals wrap as soon as it is filled.
      const width = Math.max(1, (out.columns || 80) - 1)
      out.write(`\r\x1b[K${clipLine(`${FRAMES[frame]} ${current}`, width)}`)
    }, 80)
  }

  const stop = () => {
    if (!timer) return
    clearInterval(timer)
    timer = undefined
    for (const signal of SIGNALS) process.off(signal, onSignal)
    out.write("\r\x1b[K\x1b[?25h") // clear line, show cursor
  }

  return {
    setText: (t: string) => {
      current = t
    },
    stop,
  }
}

// Run an async task under a spinner, always clearing it afterwards — even on
// throw, so a failure never leaves a frozen spinner or a hidden cursor behind.
export const withSpinner = async <T>(
  text: string,
  fn: (spinner: Spinner) => Promise<T>,
): Promise<T> => {
  const spinner = createSpinner(text)
  try {
    return await fn(spinner)
  } finally {
    spinner.stop()
  }
}
