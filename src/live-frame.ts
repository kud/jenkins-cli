import wrapAnsi from "wrap-ansi"

export interface FrameStream {
  write(chunk: string): unknown
  columns?: number
  rows?: number
}

// DEC mode 2026: the terminal holds painting until the whole update has arrived.
// Terminals without it ignore the sequence.
const SYNC_START = "\x1b[?2026h"
const SYNC_END = "\x1b[?2026l"

const WRAP = { hard: true, trim: false, wordWrap: false }
const rowsOf = (line: string, columns: number): string[] =>
  wrapAnsi(line, columns, WRAP).split("\n")

// The part of a line that fits on one row.
export const clipLine = (line: string, columns: number): string =>
  rowsOf(line.replace(/\t/g, " "), columns)[0]

const up = (n: number) => (n > 0 ? `\x1b[${n}A` : "")
const down = (n: number) => (n > 0 ? `\x1b[${n}B` : "")

export const terminalSize = (out: FrameStream) => ({
  columns: out.columns || 80,
  rows: out.rows || 24,
})

// An inline block of lines, repainted in place in the normal scrollback. Only
// the lines that differ from the previous frame are rewritten, each one written
// over the old text rather than erased first, so the block never goes blank.
//
// The cursor always rests on the empty row under the block. A frame that will
// be repainted must therefore be at most `rows - 1` lines: anything higher has
// scrolled out of reach. A last frame may be taller, its extra lines just scroll.
export const createLiveFrame = (out: FrameStream) => {
  let previous: string[] = []
  let size = terminalSize(out)

  const paint = (line: string): string => {
    // Erasing to the end of the row after a line that fills it would eat its
    // last character: the cursor is still parked on it.
    const fillsRow = rowsOf(line + " ", size.columns).length > 1
    return fillsRow ? line : `${line}\x1b[K`
  }

  // A resize reflows the old lines, so their positions no longer hold. Go back
  // to where the block now starts and repaint it whole, once.
  const restart = (): string => {
    const height = previous.reduce(
      (n, line) => n + rowsOf(line, size.columns).length,
      0,
    )
    previous = []
    return `\r${up(Math.min(height, size.rows - 1))}\x1b[J`
  }

  const draw = (lines: string[]): void => {
    const next = terminalSize(out)
    const resized = next.columns !== size.columns || next.rows !== size.rows
    size = next

    let update = resized && previous.length ? restart() : ""
    const clipped = lines.map((line) => clipLine(line, size.columns))

    let row = previous.length
    const moveTo = (target: number) => {
      update += target < row ? up(row - target) : down(target - row)
      row = target
    }
    clipped.forEach((line, i) => {
      if (i >= previous.length) {
        moveTo(i)
        update += `${paint(line)}\r\n`
        row = i + 1
      } else if (line !== previous[i]) {
        moveTo(i)
        update += `${paint(line)}\r`
      }
    })
    moveTo(clipped.length)
    if (clipped.length < previous.length) update += "\x1b[J"

    previous = clipped
    if (update) out.write(`${SYNC_START}${update}${SYNC_END}`)
  }

  return { draw }
}
