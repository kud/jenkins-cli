import { spawn } from "node:child_process"
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

// Runs the real CLI away from the developer's own configuration and browser.

export const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
export const cli = join(root, "bin", "jenkins-cli.ts")

export const credentials = (url: string) => [
  "--url",
  url,
  "--user",
  "u",
  "--token",
  "t",
]

// Every opener the CLI may look up is a fake one, first on PATH, or a test
// could open a real browser. `opener` is the body of the script they run.
export const sandbox = (opener = "exit 0") => {
  const dir = mkdtempSync(join(tmpdir(), "jenkins-cli-"))
  const bin = join(dir, "bin")
  mkdirSync(bin)
  for (const name of ["open", "xdg-open"]) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${opener}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  return {
    dir,
    env: {
      ...process.env,
      PATH: `${bin}${delimiter}${process.env.PATH}`,
      HOME: dir,
      XDG_CONFIG_HOME: join(dir, "config"),
      NO_COLOR: "1",
      JENKINS_URL: "",
      JENKINS_USER: "",
      JENKINS_API_TOKEN: "",
      JENKINS_INSTANCES: "",
    } as NodeJS.ProcessEnv,
  }
}

export const run = (
  args: string[],
  env: NodeJS.ProcessEnv,
  cwd = root,
): Promise<{ code: number | null; stdout: string; stderr: string }> =>
  new Promise((done) => {
    const child = spawn(process.execPath, ["--import", "tsx", cli, ...args], {
      cwd,
      env,
    })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (d) => (stdout += d))
    child.stderr.on("data", (d) => (stderr += d))
    child.on("close", (code) => done({ code, stdout, stderr }))
  })
