// JustWatch availability check, used only where TMDB has no data: a title that
// TMDB would list as "not available digitally yet" is asked to JustWatch (by
// title search in the region, matched by TMDB id). Never fatal: a block, a miss
// or an error leaves the TMDB verdict untouched.

const JW_API = "https://apis.justwatch.com/graphql"
const QUERY = `query GetTitleOffers($country: Country!, $language: Language!, $filter: TitleFilter) {
  popularTitles(country: $country, filter: $filter, first: 20) {
    edges { node {
      content(country: $country, language: $language) { title externalIds { tmdbId } }
      offers(country: $country, platform: WEB) { monetizationType presentationType }
    } }
  }
}`
const DAY_MS = 24 * 60 * 60 * 1000
export const TTL_AVAILABLE_DAYS = 120 // "available" does not come back to theaters
export const TTL_NOT_AVAILABLE_DAYS = 7 // "no digital offers yet" is re-asked soon
export const TTL_UNKNOWN_DAYS = 30 // title not found among the JW results: do not ask again every run
export const TTL_LEGACY_UNKNOWN_DAYS = 7 // misses cached without `n` searched only 5 results: retry sooner
const RESULTS = 20 // keep in step with `first:` in QUERY
export const DEFAULT_BUDGET = 600
const HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/json",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Origin: "https://www.justwatch.com",
  Referer: "https://www.justwatch.com/",
  "X-Platform": "WEB",
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** True when at least one offer is digital (cinema tickets and DVD/Blu-ray discs do not count). */
export function hasDigitalOffer(offers) {
  return Array.isArray(offers) && offers.some((o) => String(o?.monetizationType ?? "").toUpperCase() !== "CINEMA"
    && !/^(DVD|BLURAY)/i.test(o?.presentationType ?? ""))
}

const ttlDays = (entry) => (entry.a === true ? TTL_AVAILABLE_DAYS : entry.a === false ? TTL_NOT_AVAILABLE_DAYS
  : entry.n === RESULTS ? TTL_UNKNOWN_DAYS : TTL_LEGACY_UNKNOWN_DAYS)

/** JW_BUDGET env value: a non-negative integer, else the default (NaN would mean "no limit"). */
export function parseBudget(value) {
  const s = String(value ?? "").trim()
  return /^\d+$/.test(s) ? Number(s) : DEFAULT_BUDGET
}

/** Drop cache entries past their TTL. */
export function pruneCache(cache, now = Date.now()) {
  const out = {}
  for (const [k, v] of Object.entries(cache ?? {})) {
    const age = now - Date.parse(v?.t)
    if (!Number.isFinite(age)) continue
    if (v.a === true && !v.d) continue // answered when discs counted as digital: ask again
    if (age < ttlDays(v) * DAY_MS) out[k] = v
  }
  return out
}

/**
 * `verify(tmdbId, title, region)` -> true (JW has digital offers), false (JW found
 * the title, no digital offers), null (unknown: not asked, not found, error, blocked).
 */
export function createJwVerifier({ cache = {}, now = Date.now(), budget = DEFAULT_BUDGET, delayMs = 600, fetchImpl = fetch } = {}) {
  const stats = { cached: 0, asked: 0, available: 0, notAvailable: 0, miss: 0, errors: 0, blocked: false }
  let consecutiveErrors = 0

  const fresh = (hit) => Boolean(hit) && now - Date.parse(hit.t) < ttlDays(hit) * DAY_MS
  const has = (tmdbId, region) => fresh(cache[`${tmdbId}:${region}`]) // answered from cache: costs no budget
  const exhausted = () => stats.blocked || stats.asked >= budget

  async function verify(tmdbId, title, region) {
    const key = `${tmdbId}:${region}`
    const hit = cache[key]
    if (fresh(hit)) {
      stats.cached++
      return hit.a === null ? null : hit.a
    }
    if (stats.blocked || stats.asked >= budget || !title) return null
    stats.asked++
    if (stats.asked > 1) await sleep(delayMs)
    try {
      const res = await fetchImpl(JW_API, {
        method: "POST",
        headers: HEADERS,
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          operationName: "GetTitleOffers",
          query: QUERY,
          variables: { country: region, language: "en", filter: { objectTypes: ["MOVIE"], searchQuery: title } },
        }),
      })
      if (res.status === 403 || res.status === 429) { stats.blocked = true; stats.errors++; return null }
      if (!res.ok) throw new Error(`JustWatch ${res.status}`)
      const json = await res.json()
      // GraphQL reports failures inside a 200: an error, never a miss to remember
      const edges = json?.data?.popularTitles?.edges
      if (json?.errors?.length || !Array.isArray(edges)) throw new Error("JustWatch GraphQL error")
      consecutiveErrors = 0
      const node = edges.map((e) => e?.node).find((n) => Number(n?.content?.externalIds?.tmdbId) === tmdbId)
      if (!node) { // a miss is not proof of anything, but it is remembered so the budget moves on
        stats.miss++
        cache[key] = { a: null, n: RESULTS, t: new Date(now).toISOString().slice(0, 10) }
        return null
      }
      const available = hasDigitalOffer(node.offers)
      cache[key] = { a: available, ...(available ? { d: 1 } : {}), t: new Date(now).toISOString().slice(0, 10) }
      available ? stats.available++ : stats.notAvailable++
      return available
    } catch {
      stats.errors++
      if (++consecutiveErrors >= 5) stats.blocked = true // stop hammering a failing service
      return null
    }
  }
  return { verify, has, exhausted, stats, cache }
}
