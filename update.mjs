// Daily run: TMDB discover/upcoming per region -> theatrical.json (+ README stats).
// Also answers title requests: open issues labelled `title-request` and the
// titles remembered in requests.json are checked in every region.
// Env: TMDB_API_KEY (v3 key or v4 read token), GITHUB_TOKEN + GITHUB_REPOSITORY
// (optional: read the open title-request issues). Writes nothing when the run looks broken.
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { REQUEST_TTL_DAYS, applyStats, buildSnapshot, parseIssueTmdbId } from "./lib.mjs"
import { createJwVerifier, pruneCache } from "./jw.mjs"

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
  if (!res.ok) throw Object.assign(new Error(`TMDB ${res.status} ${path}`), { status: res.status })
  return res.json()
}

const readJson = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"))
  } catch {
    return fallback
  }
}

/** Open title-request issues. Only the numeric TMDB id is ever taken from the text. */
async function loadIssues() {
  const token = process.env.GITHUB_TOKEN
  const repo = process.env.GITHUB_REPOSITORY
  if (!token || !repo) return []
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/issues?state=open&labels=title-request&sort=created&direction=asc&per_page=50`,
      { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "Pictorium-theatrical-database/1.0" }, signal: AbortSignal.timeout(15000) },
    )
    if (!res.ok) return []
    const list = await res.json()
    return Array.isArray(list) ? list.filter((i) => !i.pull_request) : []
  } catch {
    return []
  }
}

const DAY_MS = 24 * 60 * 60 * 1000
const today = new Date().toISOString().slice(0, 10)

// Remembered requests, minus the expired ones.
const requests = readJson("requests.json", {})
for (const [id, r] of Object.entries(requests)) {
  if (!/^\d+$/.test(id) || !(Date.now() - Date.parse(r?.addedAt) < REQUEST_TTL_DAYS * DAY_MS)) delete requests[id]
}

const results = [] // answered by post-issue-results.mjs after the data commit
const issueIds = new Map() // tmdb id -> issue numbers
for (const issue of await loadIssues()) {
  const id = parseIssueTmdbId(issue.body)
  if (!id) { results.push({ number: issue.number, outcome: "invalid" }); continue }
  if (!issueIds.has(id)) issueIds.set(id, [])
  issueIds.get(id).push(issue.number)
}

const requestedIds = [...new Set([...Object.keys(requests).map(Number), ...issueIds.keys()])]
const outcomes = new Map()
// JustWatch is asked only where TMDB has no availability data; JW_BUDGET=0 turns it off.
const jwBudget = Number(process.env.JW_BUDGET ?? "300")
const jw = createJwVerifier({ cache: pruneCache(readJson("jw-cache.json", {})), budget: jwBudget })
const snapshot = await buildSnapshot({
  getJson, requestedIds, onRequested: (id, o) => outcomes.set(id, o),
  verify: jwBudget > 0 ? jw.verify : null,
})
console.log(`justwatch: ${JSON.stringify(jw.stats)}`)

for (const [id, o] of outcomes) {
  if (o.outcome === "listed") requests[id] ??= { addedAt: today }
  else if (o.outcome === "available" || o.outcome === "not-found") delete requests[id]
  if (o.outcome !== "error") {
    for (const number of issueIds.get(id) ?? []) results.push({ number, id, outcome: o.outcome, regions: o.regions })
  } // "error" = transient TMDB failure: the issue stays open and is retried next run
}

writeFileSync("theatrical.json", JSON.stringify(snapshot, null, 1) + "\n")
writeFileSync("requests.json", JSON.stringify(Object.fromEntries(Object.entries(requests).sort(([a], [b]) => Number(a) - Number(b))), null, 1) + "\n")
writeFileSync("issue-results.json", JSON.stringify(results))
writeFileSync("jw-cache.json", JSON.stringify(Object.fromEntries(Object.entries(pruneCache(jw.cache)).sort(([a], [b]) => a.localeCompare(b))), null, 1) + "\n")
if (existsSync("README.md")) {
  const readme = readFileSync("README.md", "utf8")
  const next = applyStats(readme, snapshot)
  if (next !== readme) writeFileSync("README.md", next)
}
const total = Object.values(snapshot.regions).reduce((n, r) => n + Object.keys(r).length, 0)
console.log(`theatrical.json written: ${total} region entries; ${requestedIds.length} requested titles; ${results.length} issues to answer`)
