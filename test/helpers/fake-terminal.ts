// Just enough of a terminal to check what the live view leaves on screen: it
// understands the sequences the view uses and throws on any other, so a new one
// cannot slip in unnoticed.
export class FakeTerminal {
  writes: string[] = []
  scrollback: string[] = []
  screen: string[][] = [[]]
  row = 0
  column = 0
  cursorVisible = true

  constructor(
    public columns: number,
    public rows: number,
  ) {}

  write(chunk: string) {
    this.writes.push(chunk)
    for (const [token] of chunk.matchAll(/\x1b\[[0-9;?]*[A-Za-z]|[\s\S]/gu))
      this.apply(token)
    return true
  }

  text(): string[] {
    const lines = [...this.scrollback, ...this.screen.map((r) => r.join(""))]
    while (lines.length && !lines.at(-1)?.trim()) lines.pop()
    return lines.map((l) => l.trimEnd())
  }

  private apply(token: string) {
    const csi = /^\x1b\[([0-9;?]*)([A-Za-z])$/.exec(token)
    if (!csi) return this.print(token)
    const [, args, command] = csi
    const n = Number(args) || 1
    if (command === "m") return
    if (command === "A") this.row = Math.max(0, this.row - n)
    else if (command === "B") {
      this.row = Math.min(this.rows - 1, this.row + n)
      while (this.screen.length <= this.row) this.screen.push([])
    } else if (command === "K" && !args) this.eraseRight()
    else if (command === "J" && !args) {
      this.eraseRight()
      this.screen.length = this.row + 1
    } else if (args === "?25" && "hl".includes(command))
      this.cursorVisible = command === "h"
    else if (args !== "?2026" || !"hl".includes(command))
      throw new Error(`unexpected sequence ${JSON.stringify(token)}`)
  }

  private eraseRight() {
    // A cursor parked after the last column still sits on the last character.
    this.screen[this.row].length = Math.min(
      this.screen[this.row].length,
      Math.min(this.column, this.columns - 1),
    )
  }

  private print(char: string) {
    if (char === "\r") this.column = 0
    else if (char === "\n") this.lineFeed()
    else {
      if (this.column === this.columns) {
        this.column = 0
        this.lineFeed()
      }
      const line = this.screen[this.row]
      while (line.length < this.column) line.push(" ")
      line[this.column++] = char
    }
  }

  private lineFeed() {
    if (this.row === this.rows - 1)
      this.scrollback.push((this.screen.shift() ?? []).join(""))
    else this.row++
    while (this.screen.length <= this.row) this.screen.push([])
  }
}
