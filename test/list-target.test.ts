import test from "node:test"
import assert from "node:assert/strict"

import { parseParam, resolveListTarget } from "../src/list-target.js"

// Hand-written fake client: returns canned data and records every call, so the
// tests assert what query would hit Jenkins without any network access.
const fakeClient = ({
  job,
  builds,
  tree: treeData,
}: {
  job?: any
  builds?: any[]
  tree?: any
} = {}) => {
  const calls = { getJob: [], listBuilds: [], tree: [] }
  return {
    calls,
    getJob: async (j) => {
      calls.getJob.push(j)
      return job
    },
    listBuilds: async (j, limit) => {
      calls.listBuilds.push([j, limit])
      return builds ?? []
    },
    tree: async (path, treeStr) => {
      calls.tree.push([path, treeStr])
      return treeData ?? {}
    },
  }
}

test("a multibranch/folder target lists its child jobs via a tree query", async () => {
  const client = fakeClient({
    job: { name: "frontend-app", jobs: [{ name: "PR-42" }, { name: "main" }] },
    tree: {
      _class: "org.jenkinsci.plugins.workflow.multibranch.WorkflowMultiBranchProject",
      jobs: [
        { name: "main", color: "blue", lastBuild: { number: 12, result: "SUCCESS" } },
        { name: "PR-42", color: "red", lastBuild: { number: 7, result: "FAILURE" } },
      ],
    },
  })
  const target = await resolveListTarget(client, "acme/frontend-app")
  assert.equal(target.kind, "folder")
  assert.deepEqual(
    target.children.map((c) => c.name),
    ["main", "PR-42"],
  )
  assert.deepEqual(client.calls.getJob, ["acme/frontend-app"])
  // Folder path nests in the URL; leaf children still unreachable before.
  assert.equal(client.calls.tree.length, 1)
  assert.equal(client.calls.tree[0][0], "job/acme/job/frontend-app/api/json")
  // Last-build state is in the query, so the CLI never needs one request per child.
  assert.match(client.calls.tree[0][1], /lastBuild\[number,result\]/)
  assert.deepEqual(client.calls.listBuilds, [], "folder must not fall to builds")
})

test("--limit caps the folder children in the tree query and in the result", async () => {
  const client = fakeClient({
    job: { name: "frontend-app", jobs: [{ name: "PR-42" }, { name: "main" }] },
    tree: {
      jobs: [
        { name: "main", color: "blue" },
        { name: "PR-42", color: "red" },
      ],
    },
  })
  const target = await resolveListTarget(client, "acme/frontend-app", {
    limit: 1,
  })
  assert.equal(target.kind, "folder")
  assert.equal(target.children.length, 1)
  assert.match(client.calls.tree[0][1], /\{0,1\}/)
})

test("a normal job keeps the builds behaviour", async () => {
  const builds = [
    { number: 9, result: "SUCCESS" },
    { number: 8, result: "FAILURE" },
  ]
  const client = fakeClient({
    job: { name: "app", builds: [{ number: 9 }, { number: 8 }] },
    builds,
  })
  const target = await resolveListTarget(client, "app", { limit: 2 })
  assert.equal(target.kind, "job")
  assert.equal(target.builds, builds)
  assert.deepEqual(client.calls.getJob, ["app"])
  assert.deepEqual(client.calls.listBuilds, [["app", 2]])
  assert.deepEqual(client.calls.tree, [])
})

test("a normal job without --limit keeps the default limit of 10", async () => {
  const client = fakeClient({
    job: { name: "app", builds: [{ number: 9 }] },
    builds: [{ number: 9, result: "SUCCESS" }],
  })
  const target = await resolveListTarget(client, "app")
  assert.deepEqual(client.calls.listBuilds, [["app", 10]])
  assert.equal(target.kind, "job")
})

test("a job with no builds yet is still a job, listed as []", async () => {
  const client = fakeClient({ job: { name: "app", builds: [] } })
  const target = await resolveListTarget(client, "app")
  assert.equal(target.kind, "job")
  assert.deepEqual(target.kind === "job" && target.builds, [])
})

test("an empty folder (jobs: []) is a folder with no children, and skips the tree query", async () => {
  const client = fakeClient({ job: { name: "folder", jobs: [] } })
  const target = await resolveListTarget(client, "folder")
  assert.equal(target.kind, "folder")
  assert.deepEqual(target.kind === "folder" && target.children, [])
  assert.deepEqual(client.calls.tree, [])
})

const deploy = (number: number, ...params: [string, any][]) => ({
  number,
  result: "SUCCESS",
  building: false,
  actions: [
    {},
    { parameters: params.map(([name, value]) => ({ name, value })) },
  ],
})

test("--param filters builds from one tree query that carries the parameters", async () => {
  const client = fakeClient({
    job: { name: "deploy-job", builds: [{ number: 3 }] },
    tree: {
      builds: [
        deploy(3, ["PR_NUMBER", "123"], ["ENV", "qa"]),
        deploy(2, ["PR_NUMBER", "99"], ["ENV", "qa"]),
        deploy(1, ["PR_NUMBER", "123"], ["ENV", "prod"]),
      ],
    },
  })
  const target = await resolveListTarget(client, "acme/deploy", {
    params: [["PR_NUMBER", "123"]],
  })
  assert.equal(target.kind, "job")
  assert.deepEqual(
    (target as any).builds.map((b: any) => b.number),
    [3, 1],
  )
  assert.equal(client.calls.tree.length, 1)
  assert.equal(client.calls.tree[0][0], "job/acme/job/deploy/api/json")
  assert.match(
    client.calls.tree[0][1],
    /^builds\[number,result,building,.*actions\[parameters\[name,value\]\]\]\{0,50\}$/,
  )
  assert.deepEqual(client.calls.listBuilds, [], "no request per build")
})

test("--param given twice needs both to match, and a number matches its text", async () => {
  const client = fakeClient({
    job: { name: "deploy-job", builds: [] },
    tree: {
      builds: [
        deploy(3, ["PR_NUMBER", 123], ["ENV", "qa"]),
        deploy(2, ["PR_NUMBER", "123"], ["ENV", "prod"]),
      ],
    },
  })
  const target = await resolveListTarget(client, "deploy-job", {
    params: [
      ["PR_NUMBER", "123"],
      ["ENV", "prod"],
    ],
  })
  assert.deepEqual(
    (target as any).builds.map((b: any) => b.number),
    [2],
  )
})

test("--param with --limit caps the matches, not the search window", async () => {
  const client = fakeClient({
    job: { name: "deploy-job", builds: [] },
    tree: {
      builds: [1, 2, 3].map((n) => deploy(n, ["PR_NUMBER", "123"])),
    },
  })
  const target = await resolveListTarget(client, "deploy-job", {
    limit: 2,
    params: [["PR_NUMBER", "123"]],
  })
  assert.deepEqual(
    (target as any).builds.map((b: any) => b.number),
    [1, 2],
  )
  assert.match(client.calls.tree[0][1], /\{0,50\}$/)
})

test("--param on a folder is refused", async () => {
  const client = fakeClient({ job: { name: "acme", jobs: [{ name: "x" }] } })
  await assert.rejects(
    resolveListTarget(client, "acme", { params: [["A", "b"]] }),
    /folder/,
  )
})

test("parseParam splits at the first =", () => {
  assert.deepEqual(parseParam("PR_NUMBER=123"), ["PR_NUMBER", "123"])
  assert.deepEqual(parseParam("URL=a=b"), ["URL", "a=b"])
  assert.deepEqual(parseParam("EMPTY="), ["EMPTY", ""])
  assert.throws(() => parseParam("nope"), /KEY=VALUE/)
  assert.throws(() => parseParam("=x"), /KEY=VALUE/)
})
