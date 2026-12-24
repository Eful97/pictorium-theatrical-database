import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import {
  applyStats, buildManifest, buildSnapshot, checkGuardrails, chunkRange, classify, diffSnapshots, digitalDate, formatSnapshot, runAlerts, upcomingStreak, hasProviders, parseIssueRegion, parseIssueTmdbId, theatricalDate, MIN_ENTRIES,
} from "../lib.mjs"

const NOW = Date.parse("2026-12-15T00:00:00Z")
const rd = (region, items) => ({ results: [{ iso_3166_1: region, release_dates: items }] })

test("digitalDate: earliest type 4 of the exact region, no fallback", () => {
  const r = { results: [
    { iso_3166_1: "IT", release_dates: [{ type: 4, release_date: "2026-12-30T00:00:00.000Z" }, { type: 4, release_date: "2026-12-20T00:00:00.000Z" }] },
    { iso_3166_1: "US", release_dates: [{ type: 4, release_date: "2026-01-01T00:00:00.000Z" }] },
  ] }
  assert.equal(digitalDate(r, "IT"), "2026-12-20")
  assert.equal(digitalDate(r, "FR"), null)
})

test("theatricalDate: region type 2/3, else global release_date", () => {
  const r = rd("IT", [{ type: 3, release_date: "2026-11-20T00:00:00.000Z" }, { type: 4, release_date: "2026-12-01T00:00:00.000Z" }])
  assert.equal(theatricalDate(r, "IT", "2026-11-01"), "2026-11-20")
  assert.equal(theatricalDate(r, "FR", "2026-11-01"), "2026-11-01")
  assert.equal(theatricalDate(null, "FR", null), null)
})

test("hasProviders: any monetization list counts, empty/missing does not", () => {
  assert.equal(hasProviders({ results: { IT: { flatrate: [{ provider_id: 8 }] } } }, "IT"), true)
  assert.equal(hasProviders({ results: { IT: { link: "x", flatrate: [] } } }, "IT"), false)
  assert.equal(hasProviders({ results: {} }, "IT"), false)
})

test("classify: providers veto; digital date decides; window rules", () => {
  assert.equal(classify({ theatrical: "2026-12-01", digital: null, providers: true, now: NOW }), null)
  assert.equal(classify({ theatrical: "2026-11-01", digital: "2026-12-01", providers: false, now: NOW }), null)
  assert.equal(classify({ theatrical: "2026-11-01", digital: "2027-01-10", providers: false, now: NOW }), "upcoming")
  assert.equal(classify({ theatrical: "2026-12-25", digital: null, providers: false, now: NOW }), "upcoming")
  assert.equal(classify({ theatrical: "2026-11-20", digital: null, providers: false, now: NOW }), "inTheaters")
  assert.equal(classify({ theatrical: "2026-06-01", digital: null, providers: false, now: NOW }), null)
  assert.equal(classify({ theatrical: null, digital: null, providers: false, now: NOW }), null)
})

function fakeGetJson({ failDetails = false } = {}) {
  const movies = Array.from({ length: MIN_ENTRIES + 5 }, (_, i) => 1000 + i)
  return async (path, params) => {
    if (path === "/discover/movie") return { total_pages: 1, results: params.page === "1" ? movies.map((id) => ({ id })) : [] }
    if (path === "/movie/upcoming") return { total_pages: 1, results: [] }
    if (failDetails) throw new Error("boom")
    const id = Number(path.split("/").pop())
    return {
      id,
      release_date: "2026-11-25",
      release_dates: rd("IT", [{ type: 3, release_date: "2026-11-25T00:00:00.000Z" }]),
      "watch/providers": { results: id === 1000 ? { IT: { flatrate: [{ provider_id: 8 }] } } : {} },
    }
  }
}

test("buildSnapshot: lists in-theaters titles, drops the ones with providers", async () => {
  const snap = await buildSnapshot({ getJson: fakeGetJson(), regions: ["IT"], now: NOW })
  assert.equal(snap.version, 1)
  assert.equal(snap.generatedAt, "2026-12-15T00:00:00.000Z")
  assert.equal(snap.regions.IT["1000"], undefined)
  assert.deepEqual(snap.regions.IT["1001"], { phase: "inTheaters", theatrical: "2026-11-25", digital: null })
})

test("buildSnapshot: broken run throws instead of producing a snapshot", async () => {
  await assert.rejects(buildSnapshot({ getJson: fakeGetJson({ failDetails: true }), regions: ["IT"], now: NOW }), /detail failures/)
  const empty = async () => ({ total_pages: 0, results: [] })
  await assert.rejects(buildSnapshot({ getJson: empty, regions: ["IT"], now: NOW }), /too few entries/)
})

test("applyStats: per-region table, sorted by total, uncovered regions flagged", () => {
  const snap = { generatedAt: "2026-12-15T03:24:10.000Z", regions: {
    IT: { 1: { phase: "inTheaters" }, 2: { phase: "upcoming" }, 3: { phase: "inTheaters" } },
    IN: { 1: { phase: "inTheaters" } },
  } }
  const out = applyStats("a\n<!-- stats:start -->\nold\n<!-- stats:end -->\nb", snap)
  assert.ok(out.startsWith("a\n") && out.endsWith("\nb"))
  assert.match(out, /Updated 2026-12-15 03:24 UTC/)
  assert.match(out, /### 3 movies mapped in 2 regions/)
  assert.match(out, /\| \S+ Italy \| 2 \| 1 \| \*\*3\*\* \|/)
  assert.match(out, /\| \S+ India \| 1 \| 0 \| \*\*1\*\* \|/)
  assert.match(out, /Poland \| n\/a \| n\/a \| not covered today/)
  assert.ok(out.indexOf("Italy") < out.indexOf("India")) // sorted by total
})

test("parseIssueTmdbId: id or movie link from the form field, nothing else", () => {
  const form = (v) => `### TMDB id or link\n\n${v}\n\n### Other\n\n999`
  assert.equal(parseIssueTmdbId(form("603")), 603)
  assert.equal(parseIssueTmdbId(form("https://www.themoviedb.org/movie/603-the-matrix")), 603)
  assert.equal(parseIssueTmdbId(form("https://www.themoviedb.org/tv/1399")), null) // not a movie
  assert.equal(parseIssueTmdbId(form("no id here")), null)
  assert.equal(parseIssueTmdbId("### Something else\n\n603"), null)
  assert.equal(parseIssueTmdbId(undefined), null)
})

test("parseIssueRegion: region from the dropdown, only known codes", () => {
  const form = (v) => `### TMDB id or link\n\n603\n\n### Region\n\n${v}`
  assert.equal(parseIssueRegion(form("India (IN)")), "IN")
  assert.equal(parseIssueRegion(form("IT")), "IT")
  assert.equal(parseIssueRegion(form("Atlantis (XX)")), null)
  assert.equal(parseIssueRegion(form("_No response_")), null)
  assert.equal(parseIssueRegion("### TMDB id or link\n\n603"), null)
})

test("buildSnapshot: a requested title is checked only in its region, with the regional theatrical date", async () => {
  const base = fakeGetJson()
  const getJson = async (path, params) => {
    // 7777: released in theaters in IT only; global release_date is recent too
    if (path === "/movie/7777") return { id: 7777, release_date: "2026-12-01", release_dates: rd("IT", [{ type: 3, release_date: "2026-12-01T00:00:00.000Z" }]), "watch/providers": { results: {} } }
    if (path === "/movie/8888") throw Object.assign(new Error("nf"), { status: 404 })
    if (path === "/movie/9999") throw Object.assign(new Error("down"), { status: 500 })
    return base(path, params)
  }
  const seen = new Map()
  const regions = ["IT", "IN", "FR", "DE", "ES", "PT", "PL", "GB"]
  const snap = await buildSnapshot({
    getJson, regions, now: NOW,
    requested: [{ id: 7777, region: "IT" }, { id: 7777, region: "IN" }, { id: 8888, region: "IT" }, { id: 9999, region: "FR" }],
    onRequested: (id, region, o) => seen.set(`${id}:${region}`, o.outcome),
  })
  assert.equal(seen.get("7777:IT"), "listed")
  assert.equal(seen.get("7777:IN"), "available") // no IN theatrical date: not listed, and no global fallback
  assert.equal(seen.get("8888:IT"), "not-found")
  assert.equal(seen.get("9999:FR"), "error")
  assert.ok(snap.regions.IT["7777"])
  assert.equal(snap.regions.IN["7777"], undefined)
  assert.ok(snap.regions.US === undefined && snap.regions.IT && snap.regions.IN) // a failed request title never knocks a region out
})

test("buildSnapshot: discover windows cover the past 120 days and tomorrow..+180, in 14/30-day slices", async () => {
  const seen = []
  const getJson = async (path, params) => {
    if (path === "/discover/movie" && params.page === "1") seen.push([params["release_date.gte"], params["release_date.lte"]])
    return fakeGetJson()(path, params)
  }
  await buildSnapshot({ getJson, regions: ["IT"], now: NOW })
  assert.equal(seen.length, 15) // 9 past slices of 14 days + 6 future slices of 30
  assert.deepEqual(seen[0], ["2026-08-17", "2026-08-30"])
  assert.deepEqual(seen[8], ["2026-12-07", "2026-12-15"]) // past ends today
  assert.deepEqual(seen[9], ["2026-12-16", "2027-01-14"]) // future starts tomorrow
  assert.deepEqual(seen[14], ["2027-05-15", "2027-06-13"]) // ... and ends at +180 days
})

// ---- adaptive discovery, coverage ----

/** TMDB stand-in: `titlesIn(a, b)` -> ids with a release date in the interval. */
function pagedTmdb({ titlesIn, onList = () => {}, failOn = () => false }) {
  const inTheaters = (id) => ({
    id, release_date: "2026-12-01", "watch/providers": { results: {} },
    release_dates: rd("IT", [{ type: 3, release_date: "2026-12-01T00:00:00.000Z" }]),
  })
  return async (path, params) => {
    if (path === "/discover/movie") {
      onList(path, params)
      if (failOn(params)) throw Object.assign(new Error("boom"), { status: 500 })
      const all = titlesIn(params["release_date.gte"], params["release_date.lte"])
      const page = Number(params.page)
      return { total_results: all.length, total_pages: Math.ceil(all.length / 20), results: all.slice((page - 1) * 20, page * 20).map((id) => ({ id })) }
    }
    if (path === "/movie/upcoming") { onList(path, params); return { total_results: 0, total_pages: 1, results: [] } }
    return inTheaters(Number(path.split("/").pop()))
  }
}
const ids = (n, start = 1) => Array.from({ length: n }, (_, i) => start + i)

test("chunkRange: consecutive inclusive slices, last one clipped", () => {
  assert.deepEqual(chunkRange("2026-01-01", "2026-01-10", 4), [["2026-01-01", "2026-01-04"], ["2026-01-05", "2026-01-08"], ["2026-01-09", "2026-01-10"]])
})

test("buildSnapshot: an interval above the page cap is split until every title is read; region complete", async () => {
  // 150 titles on each of two days inside one 14-day slice: 300 > the 200 readable per query, so the slice is halved.
  const day = (d) => ids(150, d === "2026-12-08" ? 1 : 1000)
  const titlesIn = (a, b) => ["2026-12-08", "2026-12-09"].filter((d) => d >= a && d <= b).flatMap(day)
  const snap = await buildSnapshot({ getJson: pagedTmdb({ titlesIn }), regions: ["IT"], now: NOW, includeUpcoming: false })
  assert.equal(snap.coverage.IT.complete, true)
  assert.equal(snap.coverage.IT.truncated, false)
  assert.equal(snap.coverage.IT.candidateCount, 300)
  assert.equal(snap.coverage.IT.checkedCount, 300)
  assert.equal(Object.keys(snap.regions.IT).length, 300)
})

test("buildSnapshot: a single day above the cap marks the region truncated, never complete", async () => {
  const titlesIn = (a, b) => (a <= "2026-12-08" && "2026-12-08" <= b ? ids(500) : [])
  const snap = await buildSnapshot({ getJson: pagedTmdb({ titlesIn }), regions: ["IT"], now: NOW, includeUpcoming: false })
  assert.equal(snap.coverage.IT.complete, false)
  assert.equal(snap.coverage.IT.truncated, true)
  assert.deepEqual(snap.coverage.IT.reasons, ["cap 2026-12-08..2026-12-08"])
  assert.equal(snap.coverage.IT.candidateCount, 200) // only the 10 readable pages
})

test("buildSnapshot: call budget reached -> truncated with reason budget", async () => {
  const titlesIn = () => ids(30)
  const snap = await buildSnapshot({ getJson: pagedTmdb({ titlesIn }), regions: ["IT"], now: NOW, includeUpcoming: false, maxListCallsPerRegion: 3 })
  assert.equal(snap.coverage.IT.complete, false)
  assert.ok(snap.coverage.IT.reasons.includes("budget"))
  assert.equal(snap.coverage.IT.listCalls, 3)
})

test("buildSnapshot: a failed list request leaves the region out (no coverage entry), the others stay", async () => {
  const getJson = pagedTmdb({ titlesIn: () => ids(25), failOn: (p) => p.region === "FR" })
  const regions = ["IT", "PL", "ES", "PT", "GB", "FR"]
  const snap = await buildSnapshot({ getJson, regions, now: NOW, includeUpcoming: false })
  assert.equal(snap.regions.FR, undefined)
  assert.equal(snap.coverage.FR, undefined)
  assert.equal(snap.coverage.IT.complete, true)
  await assert.rejects(buildSnapshot({ getJson: pagedTmdb({ titlesIn: () => ids(25), failOn: () => true }), regions, now: NOW }), /list failures/)
})

test("buildSnapshot: duplicate titles across intervals and regions cost one detail request", async () => {
  let details = 0
  const base = pagedTmdb({ titlesIn: () => ids(25) })
  const getJson = (path, params) => { if (path.startsWith("/movie/") && path !== "/movie/upcoming") details++; return base(path, params) }
  const metrics = {}
  await buildSnapshot({ getJson, regions: ["IT", "FR"], now: NOW, includeUpcoming: false, metrics })
  assert.equal(details, 25)
  assert.equal(metrics.calls.tmdbDetail, 25)
})

test("buildSnapshot: shadow figure counts titles only /movie/upcoming brings", async () => {
  const base = pagedTmdb({ titlesIn: () => ids(25) })
  const getJson = async (path, params) => path === "/movie/upcoming" ? { total_pages: 1, results: [{ id: 1 }, { id: 9001 }] } : base(path, params)
  const metrics = {}
  await buildSnapshot({ getJson, regions: ["IT"], now: NOW, metrics })
  assert.deepEqual(metrics.upcomingShadow.IT, { onlyCandidates: 1, ids: [9001], onlyEntries: 1 })
})

// ---- diff, guardrails, manifest ----

const snapOf = (regions) => ({ version: 1, generatedAt: "2026-12-15T00:00:00.000Z", regions })
const entries = (n, phase = "inTheaters", start = 1) => Object.fromEntries(ids(n, start).map((i) => [String(i), { phase, theatrical: "2026-12-01", digital: null }]))

test("diffSnapshots: added, removed, phase-changed per region; regions added/removed", () => {
  const prev = snapOf({ IT: { 1: { phase: "upcoming" }, 2: { phase: "inTheaters" } }, FR: entries(1) })
  const next = snapOf({ IT: { 1: { phase: "inTheaters" }, 3: { phase: "upcoming" } }, DE: entries(1) })
  const d = diffSnapshots(prev, next)
  assert.deepEqual(d.regions.IT, { prev: 2, next: 2, added: 1, removed: 1, changed: 1 })
  assert.deepEqual(d.regionsAdded, ["DE"])
  assert.deepEqual(d.regionsRemoved, ["FR"])
  assert.equal(diffSnapshots(null, next).total.pct, null)
})

test("checkGuardrails: anomalous total drop is an error, physiological change is not, region drop only warns", () => {
  const prev = snapOf({ IT: entries(100), FR: entries(100) })
  const ok = checkGuardrails(diffSnapshots(prev, snapOf({ IT: entries(80), FR: entries(95) })))
  assert.deepEqual(ok.errors, [])
  const bad = checkGuardrails(diffSnapshots(prev, snapOf({ IT: entries(30), FR: entries(40) })))
  assert.equal(bad.errors.length, 1)
  const regionOnly = checkGuardrails(diffSnapshots(prev, snapOf({ IT: entries(35), FR: entries(100) })))
  assert.deepEqual(regionOnly.errors, [])
  assert.match(regionOnly.warnings[0], /IT fell 100 -> 35/)
  assert.deepEqual(checkGuardrails(diffSnapshots(null, prev)), { errors: [], warnings: [] }) // first run
})

test("formatSnapshot: valid JSON, one title and one coverage region per line", () => {
  const title = { phase: "upcoming", theatrical: "2027-01-16", digital: null }
  const snapshot = { version: 1, coverage: { IT: { complete: false, reasons: ["budget"] } }, regions: { IT: { 1: title, 2: title }, FR: {} } }
  const text = formatSnapshot(snapshot)
  assert.deepEqual(JSON.parse(text), snapshot)
  const lines = text.split("\n")
  assert.ok(lines.includes('"IT":{"complete":false,"reasons":["budget"]}'))
  assert.ok(lines.includes(`"1":${JSON.stringify(title)},`))
  assert.ok(lines.includes(`"2":${JSON.stringify(title)}`))
})

test("buildManifest: counts, hash and size match the published text", () => {
  const snapshot = { ...snapOf({ IT: { ...entries(2), 9: { phase: "upcoming" } } }), coverage: { IT: { complete: true } } }
  const text = formatSnapshot(snapshot)
  const m = buildManifest({
    snapshot, snapshotText: text, metrics: { calls: { tmdbList: 5, tmdbDetail: 3 }, candidates: 3, upcomingShadow: {}, justwatch: {} },
    http: { retries: 1, rateLimited: 1, errors: 0 }, jwStats: { asked: 4, cached: 4, available: 1, notAvailable: 1, miss: 1, errors: 1, blocked: false },
  })
  assert.equal(m.counts.entries, 3)
  assert.deepEqual(m.counts.byPhase, { inTheaters: 2, upcoming: 1 })
  assert.equal(m.snapshot.bytes, Buffer.byteLength(text))
  assert.equal(m.snapshot.sha256, createHash("sha256").update(text).digest("hex"))
  assert.equal(m.coverage.IT.complete, true)
  assert.deepEqual([m.calls.justWatchNew, m.calls.justWatchCacheHits, m.errors.rateLimited], [4, 4, 1])
  assert.deepEqual([m.errors.justWatch, m.justWatch.miss, m.justWatch.available, m.justWatch.notAvailable], [1, 1, 1, 1])
})

// ---- JustWatch queue: cached first, then round-robin between regions ----

test("buildSnapshot: JustWatch budget is shared round-robin between regions, backlog reported", async () => {
  const mk = (region) => async (path, params) => {
    if (path === "/discover/movie") return { total_pages: 1, results: params.region === region ? ids(25).map((id) => ({ id })) : [] }
    if (path === "/movie/upcoming") return { total_pages: 1, results: [] }
    const id = Number(path.split("/").pop())
    return { id, title: `t${id}`, release_dates: { results: ["IT", "FR"].map((r) => ({ iso_3166_1: r, release_dates: [{ type: 3, release_date: `2026-11-${String(id).padStart(2, "0")}T00:00:00.000Z` }] })) }, "watch/providers": { results: {} } }
  }
  const base = mk("IT")
  const getJson = (path, params) => path === "/discover/movie" ? { total_pages: 1, results: ids(25).map((id) => ({ id })) } : base(path, params)
  const asked = []
  let budget = 4
  const verifier = { verify: async (id, title, region) => { budget--; asked.push(region); return null }, has: () => false, exhausted: () => budget <= 0 }
  const metrics = {}
  await buildSnapshot({ getJson, regions: ["IT", "FR"], now: NOW, includeUpcoming: false, verifier, metrics })
  assert.equal(asked.length, 4)
  assert.equal(new Set(asked).size, 2) // both regions served, not four from one
  assert.equal(asked.filter((r) => r === "IT").length, 2)
  assert.equal(metrics.justwatch.eligible, 50)
  assert.equal(metrics.justwatch.backlog.IT + metrics.justwatch.backlog.FR, 46)
  assert.ok(metrics.justwatch.oldestUnverifiedDays.IT > 0)
})

test("buildSnapshot: cached JustWatch answers are applied before the budget is spent", async () => {
  const getJson = pagedTmdb({ titlesIn: () => ids(25) })
  const asked = []
  const verifier = { verify: async (id) => { asked.push(id); return id === 5 }, has: (id) => id === 5, exhausted: () => true }
  const snap = await buildSnapshot({ getJson, regions: ["IT"], now: NOW, includeUpcoming: false, verifier })
  assert.deepEqual(asked, [5]) // budget gone, but the cached verdict still removes the title
  assert.equal(snap.regions.IT["5"], undefined)
})

// ---- /movie/upcoming must never leave a region "complete" when it was not fully read ----

const upcomingMock = (upcoming) => {
  const base = pagedTmdb({ titlesIn: () => ids(25) })
  return (path, params) => path === "/movie/upcoming" ? upcoming(params) : base(path, params)
}

test("coverage: upcoming with more pages than the cap -> truncated (upcoming-cap)", async () => {
  const getJson = upcomingMock((p) => ({ total_pages: 20, results: [{ id: 5000 + Number(p.page) }] }))
  const snap = await buildSnapshot({ getJson, regions: ["IT"], now: NOW })
  assert.equal(snap.coverage.IT.complete, false)
  assert.ok(snap.coverage.IT.reasons.includes("upcoming-cap"))
})

test("coverage: budget spent before upcoming is asked -> truncated (budget)", async () => {
  // 15 discover slices use the whole budget; upcoming is never called
  const getJson = upcomingMock(() => { throw new Error("must not be called") })
  const snap = await buildSnapshot({ getJson, regions: ["IT"], now: NOW, maxListCallsPerRegion: 15 })
  assert.equal(snap.coverage.IT.complete, false)
  assert.ok(snap.coverage.IT.reasons.includes("budget"))
})

test("coverage: an upcoming error degrades the region to truncated instead of dropping it", async () => {
  const first = upcomingMock(() => { throw Object.assign(new Error("boom"), { status: 500 }) })
  const a = await buildSnapshot({ getJson: first, regions: ["IT"], now: NOW })
  assert.ok(a.regions.IT)
  assert.deepEqual([a.coverage.IT.complete, a.coverage.IT.reasons], [false, ["upcoming-error"]])
  const later = upcomingMock((p) => { if (p.page === "2") throw new Error("boom"); return { total_pages: 3, results: [] } })
  const b = await buildSnapshot({ getJson: later, regions: ["IT"], now: NOW })
  assert.ok(b.regions.IT)
  assert.equal(b.coverage.IT.complete, false)
})

test("coverage: fully read upcoming keeps the region complete", async () => {
  const snap = await buildSnapshot({ getJson: upcomingMock(() => ({ total_pages: 1, results: [{ id: 1 }] })), regions: ["IT"], now: NOW })
  assert.equal(snap.coverage.IT.complete, true)
})

// ---- failed or malformed TMDB answers ----

const failing = (bad) => {
  const base = pagedTmdb({ titlesIn: () => ids(25) })
  return (path, params) => {
    if (bad.includes(path)) throw Object.assign(new Error("nf"), { status: 404 })
    return base(path, params)
  }
}

test("buildSnapshot: a few failed details publish the region as truncated, too many leave it out", async () => {
  const seen = []
  const one = await buildSnapshot({
    getJson: failing(["/movie/3"]), regions: ["IT"], now: NOW, includeUpcoming: false,
    requested: [{ id: 3, region: "IT" }], onRequested: (id, region, o) => seen.push(o.outcome),
  })
  assert.equal(Object.keys(one.regions.IT).length, 24)
  assert.deepEqual([one.coverage.IT.complete, one.coverage.IT.errors, one.coverage.IT.checkedCount, one.coverage.IT.reasons], [false, 1, 24, ["detail-errors 1"]])
  assert.deepEqual(seen, ["not-found"])
  const many = failing(["/movie/3", "/movie/4"]) // 2/25 = 8% > 5%
  await assert.rejects(buildSnapshot({ getJson: many, regions: ["IT"], now: NOW, includeUpcoming: false }), /too few entries/)
})

test("buildSnapshot: a failed detail does not degrade a region that only requested the title", async () => {
  const base = pagedTmdb({ titlesIn: () => ids(25) })
  const getJson = (path, params) => {
    if (path === "/movie/3") throw new Error("down")
    if (path === "/discover/movie" && params.region === "FR") return { total_pages: 1, results: ids(25, 100).map((id) => ({ id })) }
    return base(path, params)
  }
  const snap = await buildSnapshot({ getJson, regions: ["IT", "FR"], now: NOW, includeUpcoming: false, requested: [{ id: 3, region: "FR" }] })
  assert.equal(snap.coverage.FR.complete, true)
  assert.equal(snap.coverage.IT.complete, false)
})

test("buildSnapshot: a 200 without the expected shape is an error, never a complete region", async () => {
  const base = pagedTmdb({ titlesIn: () => ids(25) })
  const regions = ["IT", "PL", "ES", "PT", "GB", "FR"]
  const list = (path, params) => path === "/discover/movie" && params.region === "FR" ? {} : base(path, params)
  const a = await buildSnapshot({ getJson: list, regions, now: NOW, includeUpcoming: false })
  assert.equal(a.regions.FR, undefined)
  const detail = (path, params) => path === "/movie/3" ? { id: 3 } : base(path, params)
  const b = await buildSnapshot({ getJson: detail, regions: ["IT"], now: NOW, includeUpcoming: false })
  assert.equal(b.regions.IT["3"], undefined)
  assert.equal(b.coverage.IT.complete, false)
})

test("checkGuardrails: anomalous growth is an error, a region coming back is not", () => {
  const prev = snapOf({ IT: entries(100) })
  assert.equal(checkGuardrails(diffSnapshots(prev, snapOf({ IT: entries(200) }))).errors.length, 1)
  assert.deepEqual(checkGuardrails(diffSnapshots(prev, snapOf({ IT: entries(100), US: entries(900) }))).errors, [])
})

test("runAlerts and upcomingStreak", () => {
  const regions = ["IT", "US"]
  const full = { generatedAt: "2026-12-16T03:00:00Z", regions: { IT: {}, US: {} }, coverage: { IT: { complete: true }, US: { complete: true } } }
  const noUs = { ...full, regions: { IT: {} }, coverage: { IT: { complete: true } } }
  assert.deepEqual(runAlerts(full, full, regions), [])
  assert.deepEqual(runAlerts(full, noUs, regions), ["only 1/2 regions complete"])
  assert.match(runAlerts(noUs, noUs, regions)[0], /two runs in a row: US/)
  const zero = { IT: { onlyEntries: 0 }, US: { onlyEntries: 0 } }
  assert.equal(upcomingStreak({ date: "2026-12-15", days: 3 }, full, zero, regions).days, 4)
  assert.equal(upcomingStreak({ date: "2026-12-16", days: 4 }, full, zero, regions).days, 4) // same day re-run
  assert.equal(upcomingStreak({ date: "2026-12-15", days: 3 }, noUs, zero, regions).days, 0)
})

test("buildSnapshot: a list without total_pages is malformed, never a complete single page", async () => {
  const base = pagedTmdb({ titlesIn: () => ids(25) })
  const getJson = (path, params) => path === "/discover/movie" && params.region === "FR" ? { results: [{ id: 1 }] } : base(path, params)
  const snap = await buildSnapshot({ getJson, regions: ["IT", "PL", "ES", "PT", "GB", "FR"], now: NOW, includeUpcoming: false })
  assert.equal(snap.regions.FR, undefined)
  assert.equal(snap.coverage.IT.complete, true)
})

test("buildSnapshot: short films are skipped, unless requested; an unknown runtime is kept", async () => {
  const runtimes = new Map([[1, 12], [2, 40], [3, 41], [4, 0], [5, null], [6, undefined], [7, 12]])
  const ids = [...runtimes.keys(), ...Array.from({ length: MIN_ENTRIES }, (_, i) => 100 + i)]
  const base = pagedTmdb({ titlesIn: (a, b) => (a <= "2026-12-01" && "2026-12-01" <= b ? ids : []) })
  const getJson = async (path, params) => {
    const id = Number(path.match(/^\/movie\/(\d+)$/)?.[1])
    const json = await base(path, params)
    return runtimes.has(id) ? { ...json, runtime: runtimes.get(id) } : json
  }
  const metrics = {}
  const snap = await buildSnapshot({ getJson, regions: ["IT"], now: NOW, requested: [{ id: 7, region: "IT" }], metrics })
  const listed = [1, 2, 3, 4, 5, 6, 7].filter((id) => snap.regions.IT[id])
  assert.deepEqual(listed, [3, 4, 5, 6, 7])
  assert.equal(metrics.shorts, 2)
  assert.equal(snap.coverage.IT.complete, true) // skipping shorts is a choice, not a gap
})
