// Passes on whole lines only. A chunk of log can end anywhere, and half a line or
// half an escape sequence cannot be cleaned or highlighted. `flush` hands over a
// last line that never got its line break.
export const createLineBuffer = (emit: (text: string) => void) => {
  let rest = ""
  return {
    push: (chunk: string): void => {
      const text = rest + chunk
      const end = text.lastIndexOf("\n") + 1
      rest = text.slice(end)
      if (end) emit(text.slice(0, end))
    },
    flush: (): void => {
      if (rest) emit(rest)
      rest = ""
    },
  }
}
