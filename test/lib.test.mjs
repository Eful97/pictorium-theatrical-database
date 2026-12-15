import test from "node:test"
import assert from "node:assert/strict"
import {
  applyStats, buildSnapshot, classify, digitalDate, hasProviders, theatricalDate, MIN_ENTRIES,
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

test("applyStats: replaces only the marked block", () => {
  const snap = { generatedAt: "2026-12-15T00:00:00.000Z", regions: { IT: { 1: { phase: "inTheaters" }, 2: { phase: "upcoming" } } } }
  const out = applyStats("a\n<!-- stats:start -->\nold\n<!-- stats:end -->\nb", snap)
  assert.match(out, /Distinct titles: 2/)
  assert.ok(out.startsWith("a\n") && out.endsWith("\nb"))
})

test("buildSnapshot: a region with a failed request is left out of the file (app falls back to live)", async () => {
  const base = fakeGetJson()
  const getJson = async (path, params) => {
    if (path === "/movie/upcoming" && params.region === "FR") throw new Error("boom")
    return base(path, params)
  }
  const snap = await buildSnapshot({ getJson, regions: ["IT", "FR", "DE", "ES", "PT", "PL", "GB", "US"], now: NOW })
  assert.ok(snap.regions.IT)
  assert.equal(snap.regions.FR, undefined)
})

test("buildSnapshot: discover asks for the region theatrical window", async () => {
  const seen = []
  const base = fakeGetJson()
  await buildSnapshot({ getJson: async (path, params) => { if (path === "/discover/movie") seen.push(params); return base(path, params) }, regions: ["IT"], now: NOW })
  assert.equal(seen[0].with_release_type, "2|3")
  assert.equal(seen[0]["release_date.gte"], "2026-08-17")
  assert.equal(seen[0]["release_date.lte"], "2026-12-15")
})
