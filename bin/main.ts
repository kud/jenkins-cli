import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Command, Option } from "commander"
import {
  loadConfig,
  saveConfig,
  resolveConfig,
  addServer,
  useServer,
  removeServer,
  listServers,
  listInstances,
  CONFIG_FILE,
} from "@kud/jenkins"
import { JenkinsClient } from "@kud/jenkins"
import {
  formatError,
  formatLogsChunk,
  formatJobList,
  formatJobTree,
} from "../src/format.js"
import { parseParam, resolveListTarget } from "../src/list-target.js"
import { normalizeUrl, ensureScheme, parseBuildSpecifier } from "@kud/jenkins"
import { withSpinner, createSpinner } from "../src/spinner.js"
import { parseParams, triggerJob } from "../src/trigger-plan.js"
import {
  terminalCleaner,
  buildOpenUrl,
  openerCommand,
  redactConfig,
  redactRawConfig,
  checkBuildRef,
} from "../src/safety.js"
import { createStagesReader, formatStages } from "../src/stages-view.js"
import { formatHeading, viewFor } from "../src/view.js"
import { formatBuild } from "../src/build-view.js"
import { formatNoReport, formatTestReport } from "../src/test-report-view.js"
import { formatWhy } from "../src/why-view.js"
import { formatBuilds, formatItems, formatNothing } from "../src/list-view.js"
import { unreadBuilds, unreadFolders } from "../src/unread.js"
import { saveArtifacts } from "../src/save-artifacts.js"
import { createLineBuffer } from "../src/line-buffer.js"

// The reader may leave before the end (`jenkins console job | head`). Stop there,
// with the status of a program ended by SIGPIPE.
for (const stream of [process.stdout, process.stderr])
  stream.on("error", (e: NodeJS.ErrnoException) => {
    if (e.code !== "EPIPE") throw e
    process.exit(141)
  })

// Text from the Jenkins server is sanitised before it reaches a terminal; piped
// output keeps the server's bytes. See src/safety.ts.
const term = () => terminalCleaner(!!process.stdout.isTTY)

// Colour is on by default when stdout is an interactive terminal, and off when
// piped, in JSON mode, when NO_COLOR is set, or via --no-color — so scripts and
// `--json` always get clean, uncoloured output. --pretty forces it on.
const useColor = (): boolean => {
  const o = program.opts()
  if (o.json) return false
  if (o.pretty) return true
  if (o.color === false || process.env.NO_COLOR) return false
  return !!process.stdout.isTTY
}

// Which of the two outputs a command prints. --pretty asks for the terminal one,
// colour included, even through a pipe.
const currentView = () =>
  viewFor(process.stdout, {
    color: useColor(),
    pretty: !!program.opts().pretty,
  })

// Single source of truth for the version: read package.json at runtime rather
// than hardcoding a string that silently drifts on every release bump.
const resolveVersion = (): string => {
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 6; i++) {
    try {
      return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version
    } catch {
      const up = dirname(dir)
      if (up === dir) break
      dir = up
    }
  }
  return "0.0.0"
}

const program = new Command()
program
  .name("jenkins")
  .description(
    "Lightweight Jenkins CLI (status, logs, trigger, list, artifacts, open, search, multi-server)",
  )
  .version(resolveVersion())
  .option("--url <url>", "Jenkins base URL")
  .option("--user <user>", "Jenkins username")
  .option("--token <token>", "Jenkins API token")
  .option("--json", "Raw JSON output", false)
  .option("--pretty", "Force colorised output (on by default in a TTY)", false)
  .option("--no-color", "Disable coloured output")
  .option("--server <name>", "Select configured server alias")
  .option(
    "--timeout <ms>",
    "Request timeout in milliseconds",
    process.env.JENKINS_TIMEOUT || "15000",
  )
  .option(
    "--retries <n>",
    "Retry count for failed requests",
    process.env.JENKINS_RETRIES || "0",
  )
  .option(
    "--debug-config",
    "Print raw & resolved configuration for troubleshooting",
    false,
  )
  .option("-i, --interactive", "Launch interactive multi-job explorer")
  .option("--basic-colors", "Force basic (no truecolor) colors in TUIs")
  .option(
    "--no-terminfo",
    "Disable terminfo/tput features (avoids Setulc warnings)",
  )
  .option("--project <job>", "Preselect job in interactive explorer")
  .option(
    "--jobs <jobs>",
    "Filter/specify jobs (comma-separated). Single job hides Jobs panel.",
  )

const printJson = (value: unknown) =>
  console.log(JSON.stringify(value, null, 2))

// What a command that changes something got back from Jenkins.
const printResult = (result: unknown) =>
  program.opts().json ? printJson(result) : console.log(term().deep(result))

const logAsJson = (job: string, build: string | undefined, text: string) => ({
  job,
  build: build && /^\d+$/.test(build) ? Number(build) : build,
  text,
})

// Enhanced guidance for missing required positional arguments (non-interactive usage)
program.showHelpAfterError()
program.configureOutput({
  writeErr: (str) => {
    if (str && str.toLowerCase().includes("missing required argument")) {
      console.error(str.trim())
      console.error(
        "\nExamples:\n  jenkins status my-job\n  jenkins logs my-job -f\n  jenkins console my-job 123\n  jenkins list my-job\n\nTip: Provide the job name (or full build URL). See `jenkins --help` for more.",
      )
    } else {
      console.error(str)
    }
  },
})

const getClient = async () => {
  const globalOpts = program.opts()
  if (globalOpts.debugConfig)
    console.error(
      "--- debug-config program.opts() ---",
      redactConfig(globalOpts),
    )
  const fileConfig = loadConfig()
  if (globalOpts.debugConfig)
    console.error("--- debug-config fileConfig ---", redactConfig(fileConfig))
  const merged = resolveConfig({
    url: globalOpts.url,
    user: globalOpts.user,
    token: globalOpts.token,
    server: globalOpts.server,
  })
  if (globalOpts.debugConfig) {
    try {
      const fs = await import("fs")
      let raw = ""
      try {
        raw = fs.readFileSync(CONFIG_FILE, "utf8")
      } catch (_) {
        raw = "(missing)"
      }
      console.error("--- debug-config raw file ---")
      console.error(raw === "(missing)" ? raw : redactRawConfig(raw))
      console.error("--- debug-config resolved ---")
      console.error(redactConfig(merged))
      console.error("----------------------------")
    } catch (e) {
      console.error("debug-config error", e.message)
    }
  }
  if (!merged.url) {
    if (globalOpts.debugConfig) {
      console.error("DEBUG merged config missing url", redactConfig(merged))
    }
    console.error(
      "Missing Jenkins URL. Configure via config set or --url (or set JENKINS_URL)",
    )
    process.exit(1)
  }
  if (!merged.user || !merged.token) {
    console.error(
      "Missing credentials. Provide --user/--token or config set (or set JENKINS_USER/JENKINS_API_TOKEN)",
    )
    process.exit(1)
  }
  const timeout = parseInt(globalOpts.timeout, 10)
  const retries = parseInt(globalOpts.retries, 10)
  return new JenkinsClient(merged.url, merged.user, merged.token, {
    timeout: isNaN(timeout) ? undefined : timeout,
    retries: isNaN(retries) ? undefined : retries,
  })
}

program
  .command("config")
  .description("Manage stored configuration & servers")
  .argument(
    "[action]",
    "set | show | add-server | use | remove-server | list-servers",
  )
  .argument("[name]", "Server alias (for server operations)")
  .option("--url <url>")
  .option("--user <user>")
  .option("--token <token>")
  .option("--show", "Show current config")
  .action((action, name, options) => {
    try {
      const opts = options // Commander v14 passes options object directly
      if (opts.show || action === "show") {
        console.log(redactConfig(loadConfig()))
        return
      }
      if (action === "set") {
        // Commander may place duplicated options at root or subcommand; support both.
        const root = program.opts()
        let url = opts.url || root.url
        let user = opts.user || root.user
        let token = opts.token || root.token
        if (!url && !user && !token) {
          console.error(
            "config set requires at least one of --url --user --token",
          )
          process.exit(1)
        }
        const ensureSchemeLocal = (u) => ensureScheme(u)
        const update: { url?: string; user?: string; token?: string } = {}
        if (url) update.url = ensureSchemeLocal(normalizeUrl(url))
        if (user) update.user = user
        if (token) update.token = token
        saveConfig(update)
        console.log(`Config updated: ${Object.keys(update).join(", ")}`)
        return
      }
      if (action === "add-server") {
        // The root command takes these options first, as in `config set`.
        const { url, user, token } = { ...program.opts(), ...opts }
        if (!name || !url || !user || !token) {
          console.error("config add-server <name> --url --user --token")
          process.exit(1)
        }
        addServer(name, { url: ensureScheme(normalizeUrl(url)), user, token })
        console.log(`Server '${name}' added.`)
        return
      }
      if (action === "use") {
        if (!name) {
          console.error("config use <name>")
          process.exit(1)
        }
        useServer(name)
        console.log(`Current server set to '${name}'.`)
        return
      }
      if (action === "remove-server") {
        if (!name) {
          console.error("config remove-server <name>")
          process.exit(1)
        }
        removeServer(name)
        console.log(`Server '${name}' removed.`)
        return
      }
      if (action === "list-servers") {
        console.log(
          listServers().map(({ token, ...rest }) => ({
            ...rest,
            token: token ? "(set)" : "(unset)",
          })),
        )
        return
      }
      // Distinct from list-servers: that reports what is stored on disk, this
      // reports everything selectable by --server, including instances declared
      // only in JENKINS_INSTANCES — which is where a multi-instance setup lives.
      //
      // Tokens are masked, never printed. listInstances() resolves credentials
      // because callers need them to build a client; a listing command is read
      // aloud, pasted into issues and captured in terminal scrollback, so the
      // one thing it must never do is echo the secret it just resolved.
      if (action === "instances") {
        console.log(
          listInstances().map(({ token, ...rest }) => ({
            ...rest,
            token: token ? "(set)" : "(unset)",
          })),
        )
        return
      }
      console.log(
        "Usage: config set | show | add-server | use | remove-server | list-servers | instances",
      )
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

program
  .command("console <jobOrUrl> [buildNumber]")
  .description("Show plain console output (alias of logs)")
  .action(async (jobOrUrl, buildNumber) => {
    try {
      const spec = parseBuildSpecifier(jobOrUrl)
      const job = spec.job
      const num = buildNumber || spec.buildNumber
      const client = await getClient()
      const text = await withSpinner("Fetching console…", () =>
        client.getConsoleText(job, num),
      )
      if (program.opts().json) printJson(logAsJson(job, num, text))
      else process.stdout.write(term().text(text))
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

program
  .command("status <jobOrUrl> [buildNumber]")
  .description(
    "Show a build's result, duration, cause and parameters, by job or full build URL",
  )
  .action(async (jobOrUrl, buildNumber) => {
    const spec = parseBuildSpecifier(jobOrUrl)
    const job = spec.job
    try {
      const num = buildNumber || spec.buildNumber
      const client = await getClient()
      // If full build URL provided with different base, warn (not auto-switching server yet)
      if (
        (spec.type === "build-url" || spec.type === "job-url") &&
        spec.baseUrl &&
        client.baseUrl.replace(/\/$/, "") !== spec.baseUrl
      ) {
        console.error(
          "Warning: build URL base differs from configured Jenkins URL; using configured URL for API calls.",
        )
      }
      const jsonFlag = program.opts().json
      const build = await withSpinner("Fetching status…", () =>
        client.getBuild(job, num),
      )
      if (jsonFlag) {
        console.log(JSON.stringify(build, null, 2))
      } else {
        // Cleaned even for a pipe: these lines are ours, not the server's bytes.
        const lines = formatBuild(
          currentView(),
          terminalCleaner(true).deep(build),
          { job, server: program.opts().server },
        )
        console.log(lines.join("\n"))
      }
    } catch (e) {
      // A job that has never run is an answer, though not the one asked for.
      if (!program.opts().json && /^No lastBuild/.test((e as Error)?.message))
        console.error(formatHeading(currentView(), { state: "no builds", job }))
      else formatError(e)
      process.exit(1)
    }
  })

program
  .command("logs <jobOrUrl> [buildNumber]")
  .description("Fetch console logs (optionally follow) or via build URL")
  .option("-f, --follow", "Stream logs until completion")
  .option("--json", "Output JSON object { text } (disabled with --follow)")
  .action(async (jobOrUrl, buildNumber, cmd) => {
    const follow = cmd.follow
    // The root command has a --json too, and takes it first.
    const json = cmd.json || program.opts().json
    try {
      const spec = parseBuildSpecifier(jobOrUrl)
      let job = spec.job
      let num = buildNumber || spec.buildNumber
      const client = await getClient()
      if (
        (spec.type === "build-url" || spec.type === "job-url") &&
        spec.baseUrl &&
        client.baseUrl.replace(/\/$/, "") !== spec.baseUrl
      ) {
        console.error(
          "Warning: build URL base differs from configured Jenkins URL; using configured URL.",
        )
      }
      if (follow && json) {
        console.error("--json not supported with --follow")
        process.exit(1)
      }
      if (!follow) {
        const text = await withSpinner("Fetching logs…", () =>
          client.getConsoleText(job, num),
        )
        if (json) printJson(logAsJson(job, num, text))
        else process.stdout.write(term().text(text))
      } else {
        // A file or a pipe gets the log as Jenkins wrote it, like `logs` does.
        const decorate = process.stdout.isTTY || program.opts().pretty
        const spinner = createSpinner("Waiting for logs…")
        const lines = createLineBuffer((text) => {
          spinner.stop()
          process.stdout.write(decorate ? formatLogsChunk(text) : text)
        })
        try {
          await client.streamConsole(job, num, lines.push)
        } finally {
          spinner.stop()
          lines.flush()
        }
      }
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

// No default on the option, so help does not print "(default: [])"; the first
// --param therefore arrives with no previous array.
const parseParamArg = (v: string, p: string[] = []) => [...p, v]

const withParamOptions = (cmd: Command) =>
  cmd
    .option(
      "--param <k=v>",
      "Parameter as KEY=VALUE (repeatable)",
      parseParamArg,
    )
    .option(
      "--defaults",
      "Let Jenkins fill parameters not passed here from its own defaults",
    )

const triggerCommand = program
  .command("trigger <jobOrUrl>")
  .description(
    "Trigger a new build by job or job URL (parameterised jobs: pass every --param KEY=VALUE, or use --defaults)",
  )

const buildCommand = program
  .command("build <job>")
  .description(
    "Trigger a build (parameterised jobs: pass every --param KEY=VALUE, or use --defaults)",
  )

withParamOptions(triggerCommand).action(async (jobOrUrl, cmd) => {
  try {
    const spec = parseBuildSpecifier(jobOrUrl)
    if (spec.type === "build-url") {
      console.error(
        "Cannot trigger using a specific build URL; supply job or job URL.",
      )
      process.exit(1)
    }
    const client = await getClient()
    const params = parseParams(cmd.param ?? [])
    const res = await withSpinner("Triggering…", () =>
      triggerJob(client, spec.job, params, { defaults: cmd.defaults }),
    )
    printResult(res)
  } catch (e) {
    formatError(e)
    process.exit(1)
  }
})

withParamOptions(buildCommand).action(async (job, cmd) => {
  try {
    const client = await getClient()
    const params = parseParams(cmd.param ?? [])
    const res = await withSpinner("Triggering…", () =>
      triggerJob(client, job, params, { defaults: cmd.defaults }),
    )
    printResult(res)
  } catch (e) {
    formatError(e)
    process.exit(1)
  }
})

program
  .command("stop <job> <buildNumber>")
  .description("Stop/abort a running build")
  .action(async (job, buildNumber) => {
    try {
      const client = await getClient()
      const res = await withSpinner("Stopping…", () =>
        client.stopBuild(job, buildNumber),
      )
      printResult(res)
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

program
  .command("queue")
  .description("List queue items")
  .action(async () => {
    try {
      const client = await getClient()
      const q = await withSpinner("Fetching queue…", () => client.getQueue())
      const jsonFlag = program.opts().json
      if (jsonFlag) console.log(JSON.stringify(q, null, 2))
      else
        console.log(
          (term().deep(q).items || [])
            .map(
              (i) =>
                `${i.id}\t${i.task?.name || ""}\tblocked=${i.blocked} buildable=${i.buildable}`,
            )
            .join("\n"),
        )
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

program
  .command("queue-cancel <id>")
  .description("Cancel a queue item by id")
  .action(async (id) => {
    try {
      const client = await getClient()
      const res = await withSpinner("Cancelling…", () =>
        client.cancelQueueItem(id),
      )
      printResult(res)
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

program
  .command("test-report <job> <buildNumber>")
  .description("Name every failed test of a build, with its error")
  .action(async (job, buildNumber) => {
    const jsonFlag = program.opts().json
    try {
      const client = await getClient()
      const rep = await withSpinner("Fetching test report…", () =>
        client.getTestReport(job, buildNumber).catch(async (e) => {
          if (jsonFlag || e?.status !== 404) throw e
          // The same 404 stands for a wrong job or build: only a build that is
          // there can have no report.
          await client.getBuild(job, buildNumber).catch(() => {
            throw e
          })
        }),
      )
      if (jsonFlag) {
        console.log(JSON.stringify(rep, null, 2))
        return
      }
      if (!rep) {
        console.error(formatNoReport(currentView(), job, buildNumber))
        process.exit(1)
      }
      // Cleaned even for a pipe: these lines are ours, not the server's bytes.
      const lines = formatTestReport(
        currentView(),
        terminalCleaner(true).deep(rep),
        { job, build: buildNumber, server: program.opts().server },
      )
      console.log(lines.join("\n"))
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

program
  .command("why <job> [build]")
  .description(
    "Why a build failed: failing stages with their step's log tail, plus failed tests; omit build (or pass 'latest') for the most recent",
  )
  .option("-n, --lines <n>", "Log lines to keep per failing step", "80")
  .option("-t, --tail", "Show the log tail even when error lines were found")
  .action(async (job, build, cmd) => {
    try {
      const client = await getClient()
      const ref =
        !build || build === "latest"
          ? undefined
          : /^\d+$/.test(build)
            ? Number(build)
            : build
      const lines = Number.parseInt(cmd.lines, 10)
      const jsonFlag = program.opts().json
      const { d, info, running } = await withSpinner(
        "Diagnosing build…",
        async () => {
          const d = await client.diagnoseBuild(job, ref, {
            lines: Number.isFinite(lines) && lines > 0 ? lines : 80,
          })
          if (jsonFlag) return { d }
          // Only for the heading: the diagnosis stands without them.
          const [info, stages] = await Promise.all([
            client.getBuild(job, d.build).catch(() => undefined),
            d.result
              ? undefined
              : client.getPipelineStages(job, d.build).catch(() => undefined),
          ])
          const running: string[] = ((stages as any)?.stages ?? [])
            .filter((s: any) => s.status === "IN_PROGRESS")
            .map((s: any) => String(s.name))
          return { d, info, running }
        },
      )
      if (jsonFlag) {
        console.log(JSON.stringify(d, null, 2))
        return
      }
      // Cleaned even for a pipe: these lines are ours, not the server's bytes.
      const clean = terminalCleaner(true).deep
      const out = formatWhy(currentView(), clean(d), {
        build: info,
        running: clean(running),
        tail: !!cmd.tail,
        server: program.opts().server,
      })
      console.log(out.join("\n"))
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

program
  .command("stages <job> [buildNumber]")
  .description(
    "Fetch pipeline stages (workflow-api plugin required); omit buildNumber (or pass 'latest') for the most recent build",
  )
  .option("-a, --all", "List every skipped stage instead of counting them")
  .option("--ids", "Show the id of each stage (implies --all)")
  // It drew the stages along a line. Still accepted, so that scripts keep working.
  .addOption(new Option("-g, --graph").hideHelp())
  .option("-w, --watch", "Live-refresh the stages until the build finishes")
  .action(async (job, buildNumber, cmd) => {
    try {
      const client = await getClient()
      // Omitted or the literal "latest" => let the client resolve lastBuild.
      const ref =
        !buildNumber || buildNumber === "latest" ? undefined : buildNumber
      const jsonFlag = program.opts().json

      if (jsonFlag) {
        printJson(
          await withSpinner("Fetching stages…", () =>
            client.getPipelineStages(job, ref),
          ),
        )
        return
      }

      // Cleaned even for a pipe: these lines are ours, not the server's bytes.
      const read = createStagesReader(client, job, terminalCleaner(true).deep)
      const options = {
        job,
        build: ref,
        server: program.opts().server,
        all: cmd.all,
        ids: cmd.ids,
      }

      // Live watch: passive auto-refreshing view. Needs a TTY to redraw in
      // place; when piped it falls through to a single render.
      if (cmd.watch && process.stdout.isTTY) {
        const { watchStages } = await import("../src/stages-watch.js")
        await watchStages(read, { ...options, color: useColor() })
        return
      }

      const data = await withSpinner("Fetching stages…", () => read(ref))
      console.log(formatStages(currentView(), data, options).join("\n"))
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

program
  .command("params <job>")
  .description(
    "List a job's build parameter definitions (name, type, default, choices)",
  )
  .action(async (job) => {
    try {
      const client = await getClient()
      const rawDefs = await withSpinner("Fetching parameters…", () =>
        client.getJobParameters(job),
      )
      const defs = program.opts().json ? rawDefs : term().deep(rawDefs)
      if (program.opts().json) {
        console.log(JSON.stringify(defs, null, 2))
      } else if (!defs.length) {
        console.log("No parameters (this job takes no build parameters).")
      } else {
        defs.forEach((d) => {
          const choices = d.choices?.length ? ` [${d.choices.join("|")}]` : ""
          const def =
            d.defaultValue !== undefined && d.defaultValue !== null
              ? ` (default: ${d.defaultValue})`
              : ""
          const desc = d.description ? `  - ${d.description}` : ""
          console.log(`${d.name}\t${d.type || "?"}${choices}${def}${desc}`)
        })
      }
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

program
  .command("changes <job> [buildNumber]")
  .description("Show what triggered a build and which commits it contains")
  .action(async (job, buildNumber) => {
    try {
      const build = buildNumber === "latest" ? undefined : buildNumber
      if (build) checkBuildRef(build)
      const client = await getClient()
      const rawInfo = await withSpinner("Fetching changes…", () =>
        client.getBuildChanges(job, build),
      )
      if (program.opts().json) {
        console.log(JSON.stringify(rawInfo, null, 2))
        return
      }
      const info = term().deep(rawInfo)
      console.log(`# Build #${info.number}`)
      if (info.causes.length) console.log(`Cause: ${info.causes.join("; ")}`)
      if (info.culprits.length)
        console.log(`Culprits: ${info.culprits.join(", ")}`)
      if (!info.commits.length) {
        console.log("No SCM changes recorded for this build.")
      } else {
        console.log(`Changes (${info.commits.length}):`)
        info.commits.forEach((c) =>
          console.log(
            `  ${(c.id || "").slice(0, 9).padEnd(9)}  ${c.author || "?"}  ${(c.msg || "").split("\n")[0]}`,
          ),
        )
      }
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

program
  .command("list [jobOrUrl]")
  .description(
    "List top-level jobs (no argument; --all to recurse into folders), recent builds for a job, or the child jobs of a folder or multibranch job (by name or URL)",
  )
  .option("-l, --limit <n>", "Limit results")
  .option(
    "-a, --all",
    "Recurse into folders and list every job (concurrent crawl)",
  )
  .option("--flat", "With --all, force a flat list instead of a tree")
  .option(
    "--param <KEY=VALUE>",
    "Only builds started with this parameter; repeatable, all must match (looks back 50 builds)",
    (value: string, all: string[] = []) => [...all, value],
  )
  .action(async (jobOrUrl, cmd) => {
    try {
      const client = await getClient()
      const jsonFlag = program.opts().json
      // No target => list jobs. Default is top-level only (one request); --all
      // walks the whole tree. With a target => child jobs for a folder or
      // builds for a leaf job, decided in resolveListTarget.
      if (!jobOrUrl) {
        const limit = cmd.limit ? parseInt(cmd.limit, 10) : 0
        let jobs
        if (cmd.all) {
          const unread = unreadFolders()
          const spinner = createSpinner("Crawling jobs…")
          try {
            jobs = await client.searchJobsIncremental("", {
              limit,
              onFailure: unread.onFailure,
              onBatch: (_j, s) =>
                spinner.setText(
                  `Crawling jobs… ${s.total} found (${s.queued} folders queued)`,
                ),
            })
          } finally {
            spinner.stop()
          }
          unread.report()
        } else {
          jobs = await withSpinner("Fetching jobs…", () => client.listJobs())
        }
        const capped = limit ? jobs.slice(0, limit) : jobs
        if (jsonFlag) {
          console.log(JSON.stringify(capped, null, 2))
          return
        }
        if (!cmd.all && currentView().terminal && capped.length) {
          const items = terminalCleaner(true).deep(capped)
          console.log(
            formatItems(currentView(), undefined, items, {
              server: program.opts().server,
            }).join("\n"),
          )
          return
        }
        const color = useColor()
        // Tree only for the recursive view in a real terminal; a pipe or --flat
        // gets full-path lines so `list --all | grep mobile` still matches.
        const asTree = cmd.all && !cmd.flat && !!process.stdout.isTTY
        console.log(
          asTree
            ? formatJobTree(term().deep(capped), { color })
            : formatJobList(term().deep(capped), { color }),
        )
        return
      }
      const spec = parseBuildSpecifier(jobOrUrl)
      const limit = cmd.limit ? parseInt(cmd.limit, 10) : undefined
      const params = (cmd.param ?? []).map(parseParam)
      const unread = unreadBuilds()
      const target = await withSpinner("Fetching…", () =>
        resolveListTarget(client, spec.job, {
          limit,
          onFailure: unread.onFailure,
          params,
        }),
      )
      unread.report()
      const found = target.kind === "folder" ? target.children : target.builds
      if (jsonFlag) {
        console.log(JSON.stringify(found, null, 2))
        return
      }
      const view = currentView()
      if (!found.length) {
        const said = formatNothing(
          view,
          spec.job,
          target.kind === "folder" ? "no jobs" : "no builds",
        )
        // A remark, not a row: a script reading the rows must find none.
        if (view.terminal) console.log(said)
        else console.error(said)
        return
      }
      const format = target.kind === "folder" ? formatItems : formatBuilds
      const clean = terminalCleaner(true).deep(found)
      console.log(
        format(view, spec.job, clean, { server: program.opts().server }).join(
          "\n",
        ),
      )
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

program
  .command("artifacts <jobOrUrl> [buildNumber]")
  .description("List or download artifacts for a build (job name or build URL)")
  .option("-o, --output <dir>", "Download all artifacts to directory")
  .option(
    "-p, --pattern <glob>",
    "Filter artifacts by substring (simple match)",
  )
  .action(async (jobOrUrl, buildNumber, cmd) => {
    try {
      const spec = parseBuildSpecifier(jobOrUrl)
      const job = spec.job
      const num = buildNumber || spec.buildNumber
      const client = await getClient()
      const json = program.opts().json
      const { artifacts, build } = await withSpinner("Fetching artifacts…", () =>
        client.getArtifacts(job, num),
      )
      let list = artifacts
      if (cmd.pattern) {
        const pat = cmd.pattern.toLowerCase()
        list = list.filter(
          (a) =>
            a.fileName.toLowerCase().includes(pat) ||
            a.relativePath.toLowerCase().includes(pat),
        )
      }
      if (!cmd.output) {
        if (json) return printJson(list)
        console.log(
          term()
            .deep(list)
            .map((a) => `${a.fileName}\t${a.relativePath}\t${a.size || ""}`)
            .join("\n"),
        )
        return
      }
      const saved = await saveArtifacts(
        cmd.output,
        list,
        (a) =>
          withSpinner(`Downloading ${term().text(a.fileName)}…`, () =>
            client.downloadArtifact(job, build.number, a.relativePath),
          ),
        ({ relativePath, savedTo, replaced, error }) => {
          const say = (line: string) => console.error(term().text(line))
          if (error) say(`Could not save ${relativePath}: ${error}`)
          if (replaced) say(`Replaced the existing ${savedTo}`)
          if (savedTo && !json) console.log(term().text(`Saved ${savedTo}`))
        },
      )
      if (json) printJson(saved)
      if (saved.some((a) => a.error)) process.exitCode = 1
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

program
  .command("open <jobOrUrl> [buildNumber]")
  .description("Open job or build in default browser (name or URL)")
  .action(async (jobOrUrl, buildNumber) => {
    try {
      const spec = parseBuildSpecifier(jobOrUrl)
      const client = await getClient()
      const num = buildNumber || spec.buildNumber
      const url = buildOpenUrl(client.baseUrl, spec.job, num)
      // execFile, not exec: the URL is one argv entry and no shell parses it.
      const { execFile } = await import("child_process")
      const [opener, args] = openerCommand(process.platform, url)
      execFile(opener, args, (err) => {
        if (!err) return
        console.error(`Could not launch ${opener}: ${err.message}`)
        process.exitCode = 1
      })
      console.log(url)
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

// The explorer is closed but its requests may not be: an open one keeps Node
// alive until it answers or times out, which reads as `q` having frozen.
const leaveExplorer = (): never => process.exit()

program
  .command("interactive [job]")
  .description(
    "Interactive explorer (jobs, builds, logs). Pass a job for a single-job view.",
  )
  .option(
    "-j, --jobs-limit <n>",
    "Set manual job cap (default unlimited; 0 = unlimited)",
    "0",
  )
  .option("-b, --builds-limit <n>", "Max builds per job", "15")
  .action(async (job, cmd) => {
    try {
      const client = await getClient()
      const { runInteractive } = await import("../src/ui/interactive.js")
      const root = program.opts()
      const jobsLimitVal = parseInt(cmd.jobsLimit, 10)
      const jobSearchLimit = isNaN(jobsLimitVal) ? 0 : jobsLimitVal // 0 => unlimited default
      // A positional job gives the collapsed single-job view (what `ui` did);
      // otherwise fall back to the root --jobs filter.
      const rootJobs = root.jobs
        ? root.jobs
            .split(",")
            .map((j) => j.trim())
            .filter(Boolean)
        : null
      const jobsFilter = job ? [job] : rootJobs
      await runInteractive(client, {
        jobSearchLimit,
        buildsLimit: parseInt(cmd.buildsLimit, 10) || 15,
        forceBasicColor: !!root.basicColors,
        preselectJob: job || root.project || null,
        noTerminfo: !!root.noTerminfo,
        jobsFilter,
      })
      leaveExplorer()
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

program
  .command("search <text>")
  .description("Search jobs by substring")
  .option("-l, --limit <n>", "Limit results", "50")
  .action(async (text, cmd) => {
    try {
      const client = await getClient()
      const limit = parseInt(cmd.limit, 10) || 50
      const unread = unreadFolders()
      const jobs = await withSpinner(`Searching for "${text}"…`, () =>
        client.searchJobs(text, limit, { onFailure: unread.onFailure }),
      )
      unread.report()
      if (program.opts().json) {
        console.log(JSON.stringify(jobs, null, 2))
      } else {
        console.log(formatJobList(term().deep(jobs), { color: useColor() }))
      }
    } catch (e) {
      formatError(e)
      process.exit(1)
    }
  })

// Root action (fires only when no subcommand matched). Launch the interactive
// explorer when asked explicitly (-i), or as the default for a bare `jenkins`
// when stdout is a TTY and a server is fully configured. Otherwise fall back to
// help — this keeps pipes, CI, and first-run (unconfigured) users on the safe,
// side-effect-free path.
program.action(async () => {
  const opts = program.opts()
  const resolved = resolveConfig({
    url: opts.url,
    user: opts.user,
    token: opts.token,
    server: opts.server,
  })
  const configured = !!(resolved.url && resolved.user && resolved.token)
  const wantInteractive =
    opts.interactive || (!!process.stdout.isTTY && configured)
  if (!wantInteractive) {
    program.outputHelp()
    return
  }
  try {
    const client = await getClient()
    const { runInteractive } = await import("../src/ui/interactive.js")
    const pre = opts.project || null
    const jobsFilter = opts.jobs
      ? opts.jobs
          .split(",")
          .map((j) => j.trim())
          .filter(Boolean)
      : null
    await runInteractive(client, {
      forceBasicColor: !!opts.basicColors,
      preselectJob: pre,
      noTerminfo: !!opts.noTerminfo,
      jobsFilter,
    })
    leaveExplorer()
  } catch (e) {
    formatError(e)
    process.exit(1)
  }
})

program.parseAsync(process.argv)
