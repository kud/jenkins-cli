import { sanitizeForTerminal } from "@kud/jenkins"

const SHOWN = 10

const oneLine = (text: string): string =>
  sanitizeForTerminal(text).replace(/\s+/g, " ").trim()

// Collects what a listing had to leave out, so the command can name it on
// stderr: a short list must not pass for a complete one.
export const createUnread = (
  heading: (count: number) => string,
  write: (line: string) => void = (line) => console.error(line),
) => {
  const missed: [name: string, reason: string][] = []
  return {
    onFailure: (name: string | number, error: Error) => {
      missed.push([oneLine(String(name)), oneLine(error.message).replace(/:$/, "")])
    },
    report: () => {
      if (!missed.length) return
      write(`Warning: ${heading(missed.length)}`)
      for (const [name, reason] of missed.slice(0, SHOWN))
        write(`  ${name}: ${reason}`)
      if (missed.length > SHOWN) write(`  and ${missed.length - SHOWN} more`)
    },
  }
}

// The crawl looks inside every entry, so one that fails may be a plain job.
export const unreadFolders = () =>
  createUnread((count) =>
    count === 1
      ? "a folder or job could not be read, so any jobs inside it are missing:"
      : `${count} folders or jobs could not be read, so any jobs inside them are missing:`,
  )

export const unreadBuilds = () =>
  createUnread((count) =>
    count === 1
      ? "a build could not be read and is missing:"
      : `${count} builds could not be read and are missing:`,
  )
