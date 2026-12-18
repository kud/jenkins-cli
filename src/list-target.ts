import { jobPath } from "@kud/jenkins"
import type { JenkinsBuild, JenkinsJob } from "@kud/jenkins"

// What `list <target>` can find: a folder or multibranch container holds child
// jobs, a leaf job holds builds. Either can be empty, which is an answer, not
// an error: a fresh job has no builds yet, a new folder no jobs.
export type ListTargetResult =
  | { kind: "job"; job: string; builds: JenkinsBuild[] }
  | { kind: "folder"; job: string; children: JenkinsJob[] }

// A build parameter filter: every pair must match.
export type ParamFilter = [name: string, value: string][]

// Without --limit, a filtered search looks this far back.
export const PARAM_WINDOW = 50

// "KEY=VALUE" split at the first "=", so a value may hold one.
export const parseParam = (raw: string): [string, string] => {
  const at = raw.indexOf("=")
  if (at < 1) throw new Error(`--param expects KEY=VALUE, got "${raw}"`)
  return [raw.slice(0, at), raw.slice(at + 1)]
}

export const matchesParams = (build: any, params: ParamFilter): boolean => {
  const given: any[] = (build?.actions ?? []).flatMap(
    (action: any) => action?.parameters ?? [],
  )
  return params.every(([name, value]) =>
    given.some((p) => p?.name === name && String(p.value) === value),
  )
}

type OnBuildFailure = (buildNumber: number, error: Error) => void

// Structural so tests can pass a hand-written fake instead of a JenkinsClient.
export interface ListTargetClient {
  getJob(job: string): Promise<JenkinsJob>
  listBuilds(
    job: string,
    limit?: number,
    opts?: { onFailure?: OnBuildFailure },
  ): Promise<JenkinsBuild[]>
  tree<T = any>(path: string, tree?: string): Promise<T>
}

// Detect with one getJob: only a container carries a `jobs` array, so its
// presence (even empty) is what tells the two apart. Children at depth=1 lack
// lastBuild details, so a non-empty container takes one more request, a tree
// query scoped to the job's own path.
export const resolveListTarget = async (
  client: ListTargetClient,
  job: string,
  {
    limit,
    onFailure,
    params = [],
  }: {
    limit?: number
    onFailure?: OnBuildFailure
    params?: ParamFilter
  } = {},
): Promise<ListTargetResult> => {
  const capped = limit !== undefined && Number.isFinite(limit)
  const info = await client.getJob(job)
  if (Array.isArray(info.jobs)) {
    if (params.length)
      throw new Error("--param filters builds, and this is a folder, not a job")
    if (!info.jobs.length) return { kind: "folder", job, children: [] }
    const range = capped ? `{0,${limit}}` : ""
    const fetched = await client.tree<any>(
      `${jobPath(job)}/api/json`,
      `_class,jobs[name,fullName,url,color,lastBuild[number,result]]${range}`,
    )
    const children = (Array.isArray(fetched?.jobs) ? fetched.jobs : []).slice(
      0,
      capped ? limit : undefined,
    )
    return { kind: "folder", job, children }
  }
  if (params.length) {
    // One request carries every build's parameters, instead of one per build.
    const window = `{0,${PARAM_WINDOW}}`
    const fetched = await client.tree<any>(
      `${jobPath(job)}/api/json`,
      `builds[number,result,building,timestamp,duration,estimatedDuration,actions[parameters[name,value]]]${window}`,
    )
    const matched = (Array.isArray(fetched?.builds) ? fetched.builds : []).filter(
      (build: any) => matchesParams(build, params),
    )
    return { kind: "job", job, builds: capped ? matched.slice(0, limit) : matched }
  }
  const builds = await client.listBuilds(job, capped ? limit : 10, {
    onFailure,
  })
  return { kind: "job", job, builds }
}
