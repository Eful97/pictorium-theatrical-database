// Daily run: TMDB discover/upcoming per region -> theatrical.json (+ README stats).
// Also answers title requests: open issues labelled `title-request` and the
// titles remembered in requests.json are checked in every region.
// Env: TMDB_API_KEY (v3 key or v4 read token), GITHUB_TOKEN + GITHUB_REPOSITORY
// (optional: read the open title-request issues). Writes nothing when the run looks broken.
import { readFileSync, writeFileSync, renameSync, appendFileSync, existsSync } from "node:fs"
import {
  REGIONS, REQUEST_TTL_DAYS, applyStats, buildManifest, buildSnapshot, checkGuardrails, diffSnapshots, formatReport,
  parseIssueRegion, parseIssueTmdbId,
} from "./lib.mjs"
import { createJwVerifier, parseBudget, pruneCache } from "./jw.mjs"

const API = "https://api.themoviedb.org/3"
const key = (process.env.TMDB_API_KEY ?? "").trim()
if (!key) {
  console.error("TMDB_API_KEY is not set")
  process.exit(1)
}
const bearer = key.length > 40 // v4 read tokens are long JWTs, v3 keys are 32 hex chars

const http = { retries: 0, rateLimited: 0, errors: 0 } // run-wide TMDB counters for manifest.json

async function getJson(path, params = {}, attempt = 0) {
  const url = new URL(API + path)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  if (!bearer) url.searchParams.set("api_key", key)
  const retry = async (seconds) => {
    http.retries++
    await new Promise((r) => setTimeout(r, seconds * 1000))
    return getJson(path, params, attempt + 1)
  }
  let res, body
  try {
    res = await fetch(url, {
      headers: { accept: "application/json", ...(bearer ? { authorization: `Bearer ${key}` } : {}) },
      signal: AbortSignal.timeout(15000),
    })
    if (res.ok) body = await res.json()
  } catch (err) { // network, timeout or unparsable body
    if (attempt < 3) return retry(2 ** attempt)
    http.errors++
    throw err
  }
  if (res.status === 429) http.rateLimited++
  if ((res.status === 429 || res.status >= 500) && attempt < 3) {
    return retry(Math.min(Number(res.headers.get("retry-after")) || 2 ** attempt, 30))
  }
  if (!res.ok) {
    http.errors++
    throw Object.assign(new Error(`TMDB ${res.status} ${path}`), { status: res.status })
  }
  return body
}

/** Write through a temporary file: a killed run never leaves a half-written file. */
const writeAtomic = (file, text) => {
  writeFileSync(`${file}.tmp`, text)
  renameSync(`${file}.tmp`, file)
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

// Remembered requests ("<tmdb id>:<region>"), minus the expired ones.
const requests = readJson("requests.json", {})
for (const [key, r] of Object.entries(requests)) {
  const [id, region] = key.split(":")
  if (!/^\d+$/.test(id) || !REGIONS.includes(region) || !(Date.now() - Date.parse(r?.addedAt) < REQUEST_TTL_DAYS * DAY_MS)) delete requests[key]
}

const results = [] // answered by post-issue-results.mjs after the data commit
const issueKeys = new Map() // "<tmdb id>:<region>" -> issue numbers
for (const issue of await loadIssues()) {
  const id = parseIssueTmdbId(issue.body)
  const region = parseIssueRegion(issue.body)
  if (!id || !region) { results.push({ number: issue.number, outcome: "invalid" }); continue }
  const key = `${id}:${region}`
  if (!issueKeys.has(key)) issueKeys.set(key, [])
  issueKeys.get(key).push(issue.number)
}

const keys = [...new Set([...Object.keys(requests), ...issueKeys.keys()])]
const requested = keys.map((k) => ({ id: Number(k.split(":")[0]), region: k.split(":")[1] }))
const outcomes = new Map()
// JustWatch is asked only where TMDB has no availability data; JW_BUDGET=0 asks
// nothing new (cached answers still apply).
const jw = createJwVerifier({ cache: pruneCache(readJson("jw-cache.json", {})), budget: parseBudget(process.env.JW_BUDGET) })
const metrics = {}
const startedAt = Date.now()
const previous = readJson("theatrical.json", null)
const snapshot = await buildSnapshot({
  getJson, requested, onRequested: (id, region, o) => outcomes.set(`${id}:${region}`, { id, region, ...o }),
  verifier: jw, metrics,
  includeUpcoming: process.env.UPCOMING !== "0", // kept until the shadow figures (manifest.upcomingShadow) justify dropping it
})
console.log(`justwatch: ${JSON.stringify(jw.stats)}`)

// Report + guardrails BEFORE anything is written: a regression stops here and the
// previous snapshot stays live. ALLOW_SHRINK=1 overrides a legitimate large change.
const snapshotText = JSON.stringify(snapshot, null, 1) + "\n"
const manifest = buildManifest({
  snapshot, snapshotText, metrics, http, jwStats: jw.stats,
  previousSnapshot: previous, previousManifest: readJson("manifest.json", null),
  runCommit: process.env.GITHUB_SHA, durationSec: Math.round((Date.now() - startedAt) / 1000),
})
const diff = diffSnapshots(previous, snapshot)
const guardrails = checkGuardrails(diff)
const report = formatReport({ diff, manifest, guardrails })
console.log(report)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n")
if (guardrails.errors.length && process.env.ALLOW_SHRINK !== "1") {
  console.error("guardrail failed, nothing written (set ALLOW_SHRINK=1 to override)")
  process.exit(1)
}

for (const [key, o] of outcomes) {
  if (o.outcome === "listed") requests[key] ??= { addedAt: today }
  else if (o.outcome === "available" || o.outcome === "not-found") delete requests[key]
  if (o.outcome !== "error") {
    for (const number of issueKeys.get(key) ?? []) results.push({ number, id: o.id, region: o.region, outcome: o.outcome })
  } // "error" = transient TMDB failure: the issue stays open and is retried next run
}

writeAtomic("theatrical.json", snapshotText)
writeAtomic("manifest.json", JSON.stringify(manifest, null, 1) + "\n")
writeAtomic("requests.json", JSON.stringify(Object.fromEntries(Object.entries(requests).sort(([a], [b]) => a.localeCompare(b))), null, 1) + "\n")
writeFileSync("issue-results.json", JSON.stringify(results))
writeAtomic("jw-cache.json", JSON.stringify(Object.fromEntries(Object.entries(pruneCache(jw.cache)).sort(([a], [b]) => a.localeCompare(b))), null, 1) + "\n")
if (existsSync("README.md")) {
  const readme = readFileSync("README.md", "utf8")
  const next = applyStats(readme, snapshot)
  if (next !== readme) writeAtomic("README.md", next)
}
const total = Object.values(snapshot.regions).reduce((n, r) => n + Object.keys(r).length, 0)
console.log(`theatrical.json written: ${total} region entries; ${requested.length} requested titles; ${results.length} issues to answer`)
