import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { safeArtifactPath } from "./safety.js"

export interface Artifact {
  fileName: string
  relativePath: string
}

export type SavedArtifact<T> = T & {
  savedTo?: string
  replaced?: boolean
  error?: string
}

// Names that differ only by case are one file on macOS and Windows.
const key = (path: string) => path.normalize("NFC").toLowerCase()

// Saves artifacts under `dir`, by name. Those that share a name keep their path
// in the build instead, so none replaces another. One that cannot be saved is
// reported in its result and does not stop the rest.
export const saveArtifacts = async <T extends Artifact>(
  dir: string,
  artifacts: T[],
  download: (artifact: T) => Promise<Buffer>,
  onResult: (result: SavedArtifact<T>) => void = () => {},
): Promise<SavedArtifact<T>[]> => {
  const names = artifacts.map((a) => key(String(a.fileName)))
  const shared = new Set(names.filter((n, i) => names.indexOf(n) !== i))
  const used = new Set<string>()
  const results: SavedArtifact<T>[] = []

  const save = async (a: T, name: string): Promise<SavedArtifact<T>> => {
    // The name comes from the server: keep the file inside `dir`.
    const savedTo = safeArtifactPath(dir, shared.has(name) ? a.relativePath : a.fileName)
    if (used.has(key(savedTo)))
      throw new Error(`${savedTo} is already used by another artifact`)
    const content = await download(a)
    mkdirSync(dirname(savedTo), { recursive: true })
    const replaced = existsSync(savedTo)
    writeFileSync(savedTo, content)
    used.add(key(savedTo))
    return { ...a, savedTo, ...(replaced && { replaced }) }
  }

  mkdirSync(dir, { recursive: true })
  for (const [i, a] of artifacts.entries()) {
    const result = await save(a, names[i]).catch((e: Error) => ({
      ...a,
      // An error page is not worth printing.
      error: e.message.split("<")[0].trim() || "unknown error",
    }))
    results.push(result)
    onResult(result)
  }
  return results
}
