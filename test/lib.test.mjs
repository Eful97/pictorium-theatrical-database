import test from "node:test"
import assert from "node:assert/strict"
import {
  applyStats, buildSnapshot, classify, digitalDate, hasProviders, parseIssueRegion, parseIssueTmdbId, theatricalDate, MIN_ENTRIES,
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
    if (path === "/discover/movie") return { results: params.page === "1" ? movies.map((id) => ({ id })) : [] }
    if (path === "/movie/upcoming") return { results: [] }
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
  const empty = async () => ({ results: [] })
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

test("buildSnapshot: far-ahead discover list covers tomorrow..+180 days, past one ends today", async () => {
  const seen = []
  const getJson = async (path, params) => {
    if (path === "/discover/movie" && params.page === "1") seen.push([params["release_date.gte"], params["release_date.lte"]])
    return fakeGetJson()(path, params)
  }
  await buildSnapshot({ getJson, regions: ["IT"], now: NOW })
  assert.deepEqual(seen, [["2026-08-17", "2026-12-15"], ["2026-12-16", "2027-06-13"]])
})
