import test from "node:test"
import assert from "node:assert/strict"
import { formatHeading, formatRows, type View } from "../src/view.js"

const terminal: View = { terminal: true, color: false, ascii: false, width: 80 }

test("a short build number leaves no space at the end of its row", () => {
  assert.deepEqual(
    formatRows(terminal, [
      { state: "failed", name: "main", build: "#951" },
      { state: "passed", name: "develop", build: "#88" },
    ]),
    ["  ✗ failed  main     #951", "  ✓ passed  develop  #88"],
  )
})

test("a heading short of room drops the estimate before the job's name", () => {
  assert.equal(
    formatHeading(
      { ...terminal, width: 44 },
      {
        state: "running",
        job: "acme/api-gateway/main",
        build: "952",
        duration: 161000,
        estimate: "about 38m",
      },
    ),
    "  ⠋ …/main #952 · running · 2m 41s",
  )
})
