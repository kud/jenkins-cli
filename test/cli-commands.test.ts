import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { credentials, run, sandbox } from "./helpers/run-cli.js"

// Real CLI runs against a stand-in for Jenkins. Routes are tried in order on
// "METHOD path"; a number is a bare status, an object JSON, a string text.
type Answer = number | string | object

const withCli = async (
  routes: [RegExp, Answer][],
  check: (
    jenkins: (...args: string[]) => ReturnType<typeof run>,
    context: { dir: string; url: string; requests: string[] },
  ) => Promise<void>,
  opener?: string,
) => {
  const { dir, env } = sandbox(opener)
  const requests: string[] = []
  const server = createServer((req, res) => {
    const request = `${req.method} ${req.url}`
    requests.push(request)
    const answer = routes.find(([route]) => route.test(request))?.[1] ?? 404
    if (typeof answer === "number")
      return res.writeHead(answer, { location: "/queue/item/9/" }).end()
    const json = typeof answer === "object"
    res.writeHead(200, {
      "content-type": json ? "application/json" : "text/plain",
    })
    res.end(json ? JSON.stringify(answer) : answer)
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    await check((...args) => run([...credentials(url), ...args], env), {
      dir,
      url,
      requests,
    })
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

const artifact = (relativePath: string) => ({
  fileName: relativePath.split("/").at(-1),
  relativePath,
})

const withArtifacts = (...paths: string[]): [RegExp, Answer] => [
  /^GET \/job\/api-gateway\/7\/api/,
  { number: 7, result: "SUCCESS", artifacts: paths.map(artifact) },
]

test("artifacts sharing a name are all saved, each under its own path", () =>
  withCli(
    [
      [/artifact\/linux\/app\.zip/, "linux"],
      [/artifact\/mac\/App\.zip/, "mac"],
      [/artifact\/docs\/notes\.txt/, "notes"],
      withArtifacts("linux/app.zip", "mac/App.zip", "docs/notes.txt"),
    ],
    async (jenkins, { dir }) => {
      const out = join(dir, "out")
      const res = await jenkins("artifacts", "api-gateway", "7", "-o", out)
      assert.equal(res.code, 0, res.stderr)
      assert.equal(readFileSync(join(out, "linux", "app.zip"), "utf8"), "linux")
      assert.equal(readFileSync(join(out, "mac", "App.zip"), "utf8"), "mac")
      assert.equal(readFileSync(join(out, "notes.txt"), "utf8"), "notes")
    },
  ))

test("two artifacts never land on the same file", () =>
  withCli(
    [
      [/artifact\/a\/x\.txt/, "first"],
      [/artifact\/A\/x\.txt/, "second"],
      withArtifacts("a/x.txt", "A/x.txt"),
    ],
    async (jenkins, { dir }) => {
      const out = join(dir, "out")
      const res = await jenkins("artifacts", "api-gateway", "7", "-o", out)
      assert.equal(res.code, 1)
      assert.match(res.stderr, /A\/x\.txt.*already used/)
      assert.equal(readFileSync(join(out, "a", "x.txt"), "utf8"), "first")
    },
  ))

test("replacing a file that was already there is said out loud", () =>
  withCli(
    [[/artifact\/app\.zip/, "new"], withArtifacts("app.zip")],
    async (jenkins, { dir }) => {
      const out = join(dir, "out")
      mkdirSync(out)
      writeFileSync(join(out, "app.zip"), "old")
      const res = await jenkins("artifacts", "api-gateway", "7", "-o", out)
      assert.equal(res.code, 0)
      assert.match(res.stderr, /Replaced the existing .*app\.zip/)
      assert.equal(readFileSync(join(out, "app.zip"), "utf8"), "new")
    },
  ))

test("a failed download does not stop the others, and fails the run", () =>
  withCli(
    [
      [/artifact\/b\.txt/, "b"],
      [/artifact\/a\.txt/, 500],
      withArtifacts("a.txt", "b.txt"),
    ],
    async (jenkins, { dir }) => {
      const out = join(dir, "out")
      const res = await jenkins(
        "--json",
        "artifacts",
        "api-gateway",
        "7",
        "-o",
        out,
      )
      assert.equal(res.code, 1)
      assert.deepEqual(readdirSync(out), ["b.txt"])
      const [a, b] = JSON.parse(res.stdout)
      assert.match(a.error, /500/)
      assert.equal(b.savedTo, join(out, "b.txt"))
    },
  ))

test("changes refuses a build it does not understand", () =>
  withCli(
    [
      [/\/lastFailedBuild\/api/, { number: 41, actions: [] }],
      [/\/api\/json/, { number: 42, lastBuild: { number: 42 } }],
    ],
    async (jenkins, { requests }) => {
      const bad = await jenkins("changes", "api-gateway", "abc")
      assert.equal(bad.code, 1)
      assert.match(bad.stderr, /Invalid build number 'abc'/)
      assert.deepEqual(requests, [])
      const failed = await jenkins("changes", "api-gateway", "lastFailedBuild")
      assert.match(failed.stdout, /Build #41/)
      const latest = await jenkins("changes", "api-gateway", "latest")
      assert.match(latest.stdout, /Build #42/)
    },
  ))

test("--json is honoured by every command that prints a result", () =>
  withCli(
    [
      [/consoleText/, "hello\n"],
      [/^POST .*\/build$/, 201],
      [/^POST .*\/stop$/, 200],
      [/^POST .*cancelItem/, 200],
      withArtifacts("app.zip"),
      [/^GET \/job\/api-gateway\/api/, { name: "api-gateway", property: [] }],
    ],
    async (jenkins) => {
      const json = async (...args: string[]) => {
        const res = await jenkins("--json", ...args)
        assert.equal(res.code, 0, `${args[0]}: ${res.stderr}`)
        return JSON.parse(res.stdout)
      }
      const log = { job: "api-gateway", build: 7, text: "hello\n" }
      assert.deepEqual(await json("logs", "api-gateway", "7"), log)
      assert.deepEqual(await json("console", "api-gateway", "7"), log)
      assert.deepEqual(await json("artifacts", "api-gateway", "7"), [
        artifact("app.zip"),
      ])
      assert.deepEqual(await json("stop", "api-gateway", "7"), {
        stopped: true,
      })
      for (const command of ["trigger", "build"])
        assert.ok("location" in (await json(command, "api-gateway")))
      assert.ok(await json("queue-cancel", "9"))
      // After the command name too, where most people type it.
      const after = await jenkins("logs", "api-gateway", "7", "--json")
      assert.deepEqual(JSON.parse(after.stdout), log)
    },
  ))

test("logs refuses --json with --follow", () =>
  withCli([], async (jenkins, { requests }) => {
    const res = await jenkins("logs", "api-gateway", "7", "-f", "--json")
    assert.equal(res.code, 1)
    assert.match(res.stderr, /--json not supported with --follow/)
    assert.deepEqual(requests, [])
  }))

test("config add-server stores the server it is given", async () => {
  const { dir, env } = sandbox()
  const res = await run(
    ["config", "add-server", "staging", ...credentials("ci.example.com")],
    env,
  )
  assert.equal(res.code, 0, res.stderr)
  const stored = JSON.parse(
    readFileSync(join(dir, "config", "jenkins-cli", "config.json"), "utf8"),
  )
  assert.deepEqual(stored.servers.staging, {
    url: "https://ci.example.com",
    user: "u",
    token: "t",
  })
})

test("config show masks every token", async () => {
  const { env } = sandbox()
  await run(
    ["config", "set", "--url", "ci.example.com", "--token", "main-1234"],
    env,
  )
  await run(
    [
      "config",
      "add-server",
      "staging",
      "--url",
      "ci.example.com",
      "--user",
      "u",
      "--token",
      "other-5678",
    ],
    env,
  )
  for (const args of [
    ["config", "show"],
    ["config", "--show"],
  ]) {
    const { stdout } = await run(args, env)
    assert.doesNotMatch(stdout, /main-|other-/)
    assert.match(stdout, /\*{4}1234/)
    assert.match(stdout, /\*{4}5678/)
  }
})

test("open goes to the nested job, and fails when nothing opened", () =>
  withCli(
    [],
    async (jenkins, { url }) => {
      const res = await jenkins("open", "acme/team/api-gateway", "7")
      assert.equal(
        res.stdout.trim(),
        `${url}/job/acme/job/team/job/api-gateway/7/`,
      )
      assert.match(res.stderr, /Could not launch/)
      assert.equal(res.code, 1)
    },
    "exit 3",
  ))

const partlyReadable: [RegExp, Answer][] = [
  [/^GET \/job\/legacy\//, 403],
  [/^GET \/job\/acme\/job\/api-gateway\//, {}],
  [/^GET \/job\/acme\//, { jobs: [{ name: "api-gateway", color: "blue" }] }],
  [/^GET \/api\/json/, { jobs: [{ name: "acme" }, { name: "legacy" }] }],
]

for (const args of [
  ["search", "gateway"],
  ["list", "--all"],
]) {
  test(`${args.join(" ")} names a folder it could not read`, () =>
    withCli(partlyReadable, async (jenkins) => {
      const res = await jenkins(...args)
      assert.equal(res.code, 0, res.stderr)
      assert.match(res.stdout, /acme\/api-gateway/)
      assert.doesNotMatch(res.stdout, /Warning/)
      assert.match(res.stderr, /a folder or job could not be read/)
      assert.match(res.stderr, /^ {2}legacy: .*403 Forbidden$/m)

      const json = await jenkins("--json", ...args)
      assert.ok(Array.isArray(JSON.parse(json.stdout)))
      assert.match(json.stderr, /legacy/)
    }))
}

test("list of a job names the builds it could not read", () =>
  withCli(
    [
      [/^GET \/job\/api-gateway\/8\//, 500],
      [/^GET \/job\/api-gateway\/7\//, { number: 7, result: "SUCCESS" }],
      [/^GET \/job\/api-gateway\//, { builds: [{ number: 8 }, { number: 7 }] }],
    ],
    async (jenkins) => {
      const res = await jenkins("list", "api-gateway")
      assert.equal(res.code, 0, res.stderr)
      assert.match(res.stdout, /7/)
      assert.match(res.stderr, /a build could not be read/)
      assert.match(res.stderr, /^ {2}8: .*500/m)
    },
  ))

// Other programs read these fields: renaming, moving or shortening one breaks
// them, even when the plain text looks right.
test("status --json gives every build parameter as Jenkins sent it", () => {
  const parameters = [
    { _class: "hudson.model.StringParameterValue", name: "BRANCH", value: "main" },
    { _class: "hudson.model.BooleanParameterValue", name: "CACHE", value: false },
    { _class: "hudson.model.StringParameterValue", name: "NOTE", value: "" },
    {
      _class: "hudson.model.TextParameterValue",
      name: "TARGETS",
      value: `one\ntwo\n${"x".repeat(500)}`,
    },
    // Jenkins keeps the value of a password to itself.
    { _class: "hudson.model.PasswordParameterValue", name: "DEPLOY_TOKEN" },
  ]
  const build = {
    number: 7,
    result: "FAILURE",
    actions: [{}, { _class: "hudson.model.ParametersAction", parameters }],
  }
  return withCli(
    [[/^GET \/job\/api-gateway\/7\/api\/json/, build]],
    async (jenkins) => {
      const res = await jenkins("status", "api-gateway", "7", "--json")
      assert.equal(res.code, 0, res.stderr)
      assert.deepEqual(JSON.parse(res.stdout), build)
    },
  )
})

test("test-report --json gives every failing test under its full name", () => {
  const cases = Array.from({ length: 60 }, (_, i) => ({
    className: `checkout.payment.${"Nested".repeat(40)}Test${i}`,
    name: `pays with a saved card, ${"and again ".repeat(40)}${i}`,
    status: i % 2 ? "REGRESSION" : "FAILED",
    errorDetails: "expected 200, got 502",
  }))
  const report = {
    totalCount: 60,
    failCount: 60,
    skipCount: 0,
    // More suites than the plain text lists.
    suites: Array.from({ length: 12 }, (_, i) => ({
      name: `suite ${i}`,
      cases: cases.slice(i * 5, i * 5 + 5),
    })),
  }
  return withCli(
    [[/^GET \/job\/api-gateway\/7\/testReport\/api\/json/, report]],
    async (jenkins) => {
      const res = await jenkins("test-report", "api-gateway", "7", "--json")
      assert.equal(res.code, 0, res.stderr)
      assert.deepEqual(JSON.parse(res.stdout), report)
    },
  )
})

for (const command of ["trigger", "build"])
  test(`${command} without every parameter exits 1 and starts nothing`, () => {
    const definition = (name: string, value?: string) => ({
      name,
      type: "StringParameterDefinition",
      ...(value === undefined ? {} : { defaultParameterValue: { value } }),
    })
    const parameterDefinitions = [
      definition("BRANCH", "main"),
      definition("VERSION"),
    ]
    return withCli(
      [
        [/^POST .*\/buildWithParameters$/, 201],
        [/^GET \/job\/api-gateway\/api/, { property: [{ parameterDefinitions }] }],
      ],
      async (jenkins, { requests }) => {
        const posts = () => requests.filter((r) => r.startsWith("POST"))
        // VERSION has no default, and BRANCH has one: both have to be given.
        for (const [given, missing] of [
          ["BRANCH=main", "VERSION"],
          ["VERSION=1.2.0", "BRANCH"],
        ]) {
          const res = await jenkins(command, "api-gateway", "--param", given)
          assert.equal(res.code, 1)
          assert.equal(res.stdout, "")
          assert.match(res.stderr, new RegExp(`--param ${missing}=VALUE`))
        }
        assert.deepEqual(posts(), [])

        const all = ["--param", "BRANCH=main", "--param", "VERSION=1.2.0"]
        const res = await jenkins(command, "api-gateway", ...all)
        assert.equal(res.code, 0, res.stderr)
        assert.deepEqual(posts(), ["POST /job/api-gateway/buildWithParameters"])
      },
    )
  })

test("list --param keeps the builds whose parameters match, in one request", () =>
  withCli(
    [
      [/^GET \/job\/acme\/job\/deploy\/api\/json\?depth=1/, { name: "deploy", builds: [{ number: 2 }] }],
      [
        /^GET \/job\/acme\/job\/deploy\/api\/json\?tree=/,
        {
          builds: [
            { number: 3, result: "FAILURE", building: false, duration: 5000, actions: [{ parameters: [{ name: "PR_NUMBER", value: "99" }] }] },
            { number: 2, result: "SUCCESS", building: false, duration: 5000, actions: [{}, { parameters: [{ name: "PR_NUMBER", value: "123" }, { name: "ENV", value: "qa" }] }] },
          ],
        },
      ],
    ],
    async (jenkins, { requests }) => {
      const res = await jenkins("list", "acme/deploy", "--param", "PR_NUMBER=123", "--param", "ENV=qa")
      assert.equal(res.code, 0, res.stderr)
      assert.match(res.stdout, /#2/)
      assert.doesNotMatch(res.stdout, /#3/)
      assert.equal(requests.filter((r) => /tree=/.test(r)).length, 1)
      assert.equal(requests.some((r) => /\/job\/acme\/job\/deploy\/\d+\//.test(r)), false)

      const json = await jenkins("--json", "list", "acme/deploy", "--param", "PR_NUMBER=123")
      assert.equal(json.code, 0, json.stderr)
      assert.deepEqual(JSON.parse(json.stdout).map((b: any) => b.number), [2])

      const bad = await jenkins("list", "acme/deploy", "--param", "oops")
      assert.equal(bad.code, 1)
      assert.match(bad.stderr, /KEY=VALUE/)
    },
  ))
