import test from "node:test"
import assert from "node:assert/strict"
import { createJwVerifier, hasDigitalOffer, parseBudget, pruneCache } from "../jw.mjs"
import { buildSnapshot, MIN_ENTRIES } from "../lib.mjs"

const NOW = Date.parse("2026-12-15T00:00:00Z")
const reply = (edges, status = 200) => ({ ok: status < 400, status, json: async () => ({ data: { popularTitles: { edges } } }) })
const edge = (tmdbId, types) => ({ node: { content: { externalIds: { tmdbId: String(tmdbId) } }, offers: types.map((monetizationType) => ({ monetizationType })) } })

test("hasDigitalOffer: cinema tickets do not count", () => {
  assert.equal(hasDigitalOffer([{ monetizationType: "CINEMA" }]), false)
  assert.equal(hasDigitalOffer([{ monetizationType: "CINEMA" }, { monetizationType: "RENT" }]), true)
  assert.equal(hasDigitalOffer([]), false)
  for (const presentationType of ["DVD", "BLURAY", "BLURAY_4K"]) assert.equal(hasDigitalOffer([{ monetizationType: "BUY", presentationType }]), false)
  assert.equal(hasDigitalOffer([{ monetizationType: "BUY", presentationType: "HD" }]), true)
})

test("verify: matches by TMDB id, caches the answer, a miss is unknown", async () => {
  let calls = 0
  const fetchImpl = async () => { calls++; return reply([edge(1, ["RENT"]), edge(2, ["CINEMA"])]) }
  const v = createJwVerifier({ fetchImpl, now: NOW, delayMs: 0 })
  assert.equal(await v.verify(1, "A", "IT"), true)
  assert.equal(await v.verify(2, "B", "IT"), false)
  assert.equal(await v.verify(3, "C", "IT"), null) // not among the results
  assert.equal(await v.verify(1, "A", "IT"), true) // cached: no new call
  assert.equal(await v.verify(3, "C", "IT"), null) // the miss is remembered too: no new call
  assert.equal(calls, 3)
  assert.deepEqual(Object.keys(v.cache).sort(), ["1:IT", "2:IT", "3:IT"])
  assert.equal(v.cache["3:IT"].a, null)
})

test("verify: a 403 blocks the rest of the run, budget caps requests", async () => {
  let calls = 0
  const blocked = createJwVerifier({ fetchImpl: async () => { calls++; return reply([], 403) }, now: NOW, delayMs: 0 })
  assert.equal(await blocked.verify(1, "A", "IT"), null)
  assert.equal(await blocked.verify(2, "B", "IT"), null)
  assert.equal(calls, 1)
  assert.equal(blocked.stats.blocked, true)

  calls = 0
  const capped = createJwVerifier({ fetchImpl: async () => { calls++; return reply([edge(9, ["BUY"])]) }, now: NOW, delayMs: 0, budget: 2 })
  for (let id = 1; id <= 5; id++) await capped.verify(id, "T", "IT")
  assert.equal(calls, 2)
})

test("pruneCache: available lasts long, not-available is re-asked soon", () => {
  const cache = {
    "1:IT": { a: true, d: 1, t: "2026-10-01" }, "7:IT": { a: true, t: "2026-12-14" }, "2:IT": { a: false, t: "2026-12-07" }, "3:IT": { a: false, t: "2026-12-10" },
    "4:IT": { a: null, n: 20, t: "2026-12-01" }, "5:IT": { a: null, n: 20, t: "2026-11-10" },
    "6:IT": { a: null, t: "2026-12-12" }, "7:IT": { a: null, t: "2026-12-01" }, // legacy misses keep 7 days
  }
  assert.deepEqual(Object.keys(pruneCache(cache, NOW)).sort(), ["1:IT", "3:IT", "4:IT", "6:IT"])
})

test("parseBudget: only a non-negative integer overrides the default", () => {
  assert.deepEqual(["0", "450", undefined, "", "abc", "-1"].map(parseBudget), [0, 450, 600, 600, 600, 600])
})

test("verify: budget 0 asks nothing but still answers from the cache", async () => {
  const v = createJwVerifier({ cache: { "1:IT": { a: true, d: 1, t: "2026-12-14" } }, now: NOW, budget: 0, fetchImpl: async () => { throw new Error("must not be called") } })
  assert.equal(await v.verify(1, "A", "IT"), true)
  assert.equal(await v.verify(2, "B", "IT"), null)
  assert.equal(v.stats.asked, 0)
})

test("buildSnapshot: JustWatch 'available' removes an old in-theaters entry, a young one is not asked", async () => {
  const movies = Array.from({ length: MIN_ENTRIES + 5 }, (_, i) => 1000 + i)
  const getJson = async (path, params) => {
    if (path === "/discover/movie") return { total_pages: 1, results: params.page === "1" ? movies.map((id) => ({ id })) : [] }
    const id = Number(path.split("/").pop())
    const theatrical = id === 1001 ? "2026-12-14" : "2026-11-01" // 1001 is one day old
    return { id, title: `T${id}`, release_date: theatrical, release_dates: { results: [{ iso_3166_1: "IT", release_dates: [{ type: 3, release_date: `${theatrical}T00:00:00.000Z` }] }] }, "watch/providers": { results: {} } }
  }
  const asked = []
  const verify = async (id) => { asked.push(id); return id === 1002 }
  const snap = await buildSnapshot({ getJson, regions: ["IT"], now: NOW, verify })
  assert.equal(snap.regions.IT["1002"], undefined) // JW: available -> dropped
  assert.ok(snap.regions.IT["1003"]) // JW: not available / unknown -> TMDB verdict stays
  assert.ok(snap.regions.IT["1001"]) // young: kept without asking
  assert.ok(!asked.includes(1001))
})

test("verify: a GraphQL error inside a 200 is an error, not a cached miss", async () => {
  for (const body of [{ errors: [{ message: "boom" }] }, { errors: [{ message: "partial" }], data: { popularTitles: { edges: [] } } }, { data: null }]) {
    const v = createJwVerifier({ fetchImpl: async () => ({ ok: true, status: 200, json: async () => body }), now: NOW, delayMs: 0 })
    assert.equal(await v.verify(1, "A", "IT"), null)
    assert.deepEqual([v.stats.errors, v.stats.miss, Object.keys(v.cache)], [1, 0, []])
  }
})
