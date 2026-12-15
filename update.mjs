// Daily run: TMDB discover/upcoming per region -> theatrical.json (+ README stats).
// Env: TMDB_API_KEY (v3 key or v4 read token). Writes nothing when the run looks broken.
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { applyStats, buildSnapshot } from "./lib.mjs"

const API = "https://api.themoviedb.org/3"
const key = (process.env.TMDB_API_KEY ?? "").trim()
if (!key) {
  console.error("TMDB_API_KEY is not set")
  process.exit(1)
}
const bearer = key.length > 40 // v4 read tokens are long JWTs, v3 keys are 32 hex chars

async function getJson(path, params = {}, attempt = 0) {
  const url = new URL(API + path)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  if (!bearer) url.searchParams.set("api_key", key)
  const res = await fetch(url, {
    headers: { accept: "application/json", ...(bearer ? { authorization: `Bearer ${key}` } : {}) },
    signal: AbortSignal.timeout(15000),
  })
  if ((res.status === 429 || res.status >= 500) && attempt < 3) {
    const wait = Math.min(Number(res.headers.get("retry-after")) || 2 ** attempt, 30)
    await new Promise((r) => setTimeout(r, wait * 1000))
    return getJson(path, params, attempt + 1)
  }
  if (!res.ok) throw new Error(`TMDB ${res.status} ${path}`)
  return res.json()
}

const snapshot = await buildSnapshot({ getJson })
writeFileSync("theatrical.json", JSON.stringify(snapshot, null, 1) + "\n")
if (existsSync("README.md")) {
  const readme = readFileSync("README.md", "utf8")
  const next = applyStats(readme, snapshot)
  if (next !== readme) writeFileSync("README.md", next)
}
const total = Object.values(snapshot.regions).reduce((n, r) => n + Object.keys(r).length, 0)
console.log(`theatrical.json written: ${total} region entries`)
