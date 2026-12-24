// Pure logic of the theatrical database (no I/O besides the injected `getJson`).
// Mirrors Pictorium's `resolveTheatricalPhase` (src/lib/pre-release.ts): a title
// is listed only with POSITIVE proof that it is not yet available digitally.
import { createHash } from "node:crypto"

export const SCHEMA_VERSION = 1
export const WINDOW_DAYS = 120 // "still in theaters" window after the theatrical date
export const FUTURE_DAYS = 180 // far-ahead window: TMDB /movie/upcoming stops ~3 weeks out
export const LIST_PAGES = 10 // max TMDB pages per discover query (20 titles each); an interval above this is sliced in half
export const PAST_CHUNK_DAYS = 14 // initial slice of the past window
export const FUTURE_CHUNK_DAYS = 30 // initial slice of the far-ahead window
export const MAX_LIST_CALLS_PER_REGION = 150 // hard budget; reaching it marks the region truncated
export const VERIFY_MIN_AGE_DAYS = 7 // younger than this in theaters: JustWatch is not asked, it is not streaming yet
export const SHORT_MAX_MINUTES = 40 // up to this runtime a title is a short film (Academy definition) and is not listed
export const MIN_ENTRIES = 20 // below this a run is considered broken and writes nothing
export const MAX_FAILURE_RATIO = 0.2 // detail requests allowed to fail before the run is rejected
export const MAX_REGION_DETAIL_ERROR_RATIO = 0.05 // above this a region is left out; below, published as truncated

// Same regions as Pictorium's region picker.
export const REGIONS = [
  "IT", "PL", "US", "GB", "FR", "DE", "ES", "MX", "IL", "JP", "KR", "PT",
  "BR", "IN", "CA", "AU", "CZ", "RO", "SA", "TR", "NL", "SE", "MY",
]

export const REQUEST_TTL_DAYS = 150 // a requested title is re-checked daily for this long, then dropped

const DAY_MS = 24 * 60 * 60 * 1000
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
// TMDB release types: 1 premiere, 2 limited theatrical, 3 theatrical, 4 digital, 5 physical, 6 TV.
const THEATRICAL_TYPES = new Set([2, 3])
const DIGITAL_TYPE = 4

/** Short film by TMDB runtime. TMDB uses 0 (or null) for "unknown": that is never a short. */
export const isShort = (runtime) => runtime > 0 && runtime <= SHORT_MAX_MINUTES

const day = (s) => (typeof s === "string" && DATE_RE.test(s.slice(0, 10)) ? s.slice(0, 10) : null)

function regionDates(releaseDates, region) {
  const entry = releaseDates?.results?.find((r) => r?.iso_3166_1?.toUpperCase() === region)
  return Array.isArray(entry?.release_dates) ? entry.release_dates : []
}

/** Earliest digital (type 4) date of the region, or null. Exact region match, no fallback. */
export function digitalDate(releaseDates, region) {
  const dates = regionDates(releaseDates, region)
    .filter((d) => d?.type === DIGITAL_TYPE)
    .map((d) => day(d.release_date))
    .filter(Boolean)
    .sort()
  return dates[0] ?? null
}

/** Earliest theatrical (type 2/3) date of the region, else the global `release_date`. */
export function theatricalDate(releaseDates, region, globalReleaseDate) {
  const dates = regionDates(releaseDates, region)
    .filter((d) => THEATRICAL_TYPES.has(d?.type))
    .map((d) => day(d.release_date))
    .filter(Boolean)
    .sort()
  return dates[0] ?? day(globalReleaseDate)
}

/** True when the region has at least one flatrate/rent/buy/ads/free provider. */
export function hasProviders(watchProviders, region) {
  const entry = watchProviders?.results?.[region]
  if (!entry) return false
  return ["flatrate", "rent", "buy", "ads", "free"].some((k) => Array.isArray(entry[k]) && entry[k].length > 0)
}

/**
 * Phase of one title in one region, or null when it must NOT be listed.
 * Same precedence as the app: providers => available; a digital date decides
 * alone (future => upcoming); otherwise the theatrical date (future => upcoming,
 * inside the window => inTheaters).
 */
export function classify({ theatrical, digital, providers, now = Date.now() }) {
  if (providers) return null
  if (digital) {
    const t = Date.parse(`${digital}T00:00:00Z`)
    return Number.isFinite(t) && t > now ? "upcoming" : null
  }
  if (!theatrical) return null
  const t = Date.parse(`${theatrical}T00:00:00Z`)
  if (!Number.isFinite(t)) return null
  if (t > now) return "upcoming"
  return now - t < WINDOW_DAYS * DAY_MS ? "inTheaters" : null
}

/**
 * TMDB movie id from a title-request issue body (form field "TMDB id or link").
 * The issue text is DATA: only the id is extracted, nothing else is used or echoed.
 * A tv/person link is not a movie: null.
 */
export function parseIssueTmdbId(body) {
  if (typeof body !== "string") return null
  const m = body.match(/###[ \t]*TMDB id or link[^\n]*\n+([\s\S]*?)(?=\n###|$)/i)
  if (!m) return null
  const text = m[1]
  const url = text.match(/themoviedb\.org\/movie\/(\d{1,9})(?!\d)/i)
  if (url) return Number(url[1])
  if (/themoviedb\.org\//i.test(text)) return null
  const n = text.match(/(?<!\d)(\d{1,9})(?!\d)/)
  return n ? Number(n[1]) : null
}

/** Region code from the form field "Region" (a dropdown such as "Italy (IT)"); null when unknown. */
export function parseIssueRegion(body, regions = REGIONS) {
  if (typeof body !== "string") return null
  const m = body.match(/###[ \t]*Region[^\n]*\n+([\s\S]*?)(?=\n###|$)/i)
  if (!m) return null
  const code = (m[1].match(/\(([A-Z]{2})\)/) ?? m[1].trim().match(/^([A-Z]{2})$/))?.[1]
  return code && regions.includes(code) ? code : null
}

/** Run `fn` over `items` with at most `limit` in flight, keeping order. */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }))
  return out
}

const addDays = (dateStr, n) => new Date(Date.parse(`${dateStr}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
const spanDays = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS) + 1

/** Split [from, to] (inclusive dates) into consecutive chunks of at most `step` days. */
export function chunkRange(from, to, step) {
  const out = []
  for (let a = from; a <= to; a = addDays(a, step)) out.push([a, addDays(a, step - 1) < to ? addDays(a, step - 1) : to])
  return out
}

/**
 * Read every discover candidate of one region inside [from, until], slicing a date
 * interval in half whenever it holds more than `maxPages` pages (TMDB sorts by
 * popularity, so a plain page cap would silently drop the least popular titles).
 * An interval that cannot be split further, or a spent call budget, marks the
 * region truncated: it is never reported as complete.
 */
async function discoverRegion({ region, getJson, ranges, maxPages, maxCalls, upcoming }) {
  const sources = new Map() // id -> Set(source)
  const r = { region, sources, listCalls: 0, upcomingCalls: 0, failed: false, truncated: [], tmdbTotalSeen: 0 }
  const add = (json, src) => {
    for (const m of json?.results ?? []) {
      if (!Number.isInteger(m?.id)) continue
      if (!sources.has(m.id)) sources.set(m.id, new Set())
      sources.get(m.id).add(src)
    }
  }
  // `soft` = the list is redundant (/movie/upcoming): an error degrades the region to
  // truncated instead of dropping it from the file.
  const call = async (path, params, soft = false) => {
    if (r.listCalls >= maxCalls) return { budget: true }
    r.listCalls++
    if (path === "/movie/upcoming") r.upcomingCalls++
    try {
      const json = await getJson(path, params)
      // a 200 without `results` or `total_pages` must not read as an empty or single-page (and therefore complete) list
      if (!Array.isArray(json?.results) || !Number.isInteger(json.total_pages)) throw new Error(`malformed TMDB list ${path}`)
      return { json }
    } catch {
      if (soft) r.truncated.push("upcoming-error")
      else r.failed = true
      return { error: true }
    }
  }
  const readPages = async (path, base, first, limit, src, soft = false) => {
    const total = Math.min(first?.total_pages ?? 1, limit)
    for (let p = 2; p <= total; p++) {
      const res = await call(path, { ...base, page: String(p) }, soft)
      if (res.budget) { r.truncated.push("budget"); return }
      if (res.error) return
      add(res.json, src)
    }
  }
  const stack = ranges.map(([a, b, src]) => ({ a, b, src })).reverse()
  while (stack.length && !r.failed) {
    const { a, b, src } = stack.pop()
    const base = {
      region, with_release_type: "2|3", "release_date.gte": a, "release_date.lte": b,
      sort_by: "popularity.desc", include_adult: "false",
    }
    const res = await call("/discover/movie", { ...base, page: "1" })
    if (res.budget) { r.truncated.push("budget"); break }
    if (res.error) break
    add(res.json, src)
    const pages = res.json?.total_pages ?? 1
    if (pages > maxPages && spanDays(a, b) > 1) {
      const mid = addDays(a, Math.floor((spanDays(a, b) - 1) / 2))
      stack.push({ a: addDays(mid, 1), b, src }, { a, b: mid, src }) // pop() takes the earlier half first
      continue
    }
    if (pages > maxPages) r.truncated.push(`cap ${a}..${b}`)
    await readPages("/discover/movie", base, res.json, maxPages, src)
    if (r.failed) break
  }
  if (upcoming && !r.failed) {
    const base = { region }
    const res = await call("/movie/upcoming", { ...base, page: "1" }, true)
    if (res.budget) r.truncated.push("budget") // never asked: it may hold titles the discover windows do not
    if (res.json) {
      add(res.json, "upcoming")
      if ((res.json.total_pages ?? 1) > maxPages) r.truncated.push("upcoming-cap")
      await readPages("/movie/upcoming", base, res.json, maxPages, "upcoming", true)
    }
  }
  return r
}

/**
 * Build the snapshot. `getJson(path, params)` returns parsed TMDB JSON or throws.
 * Throws when the run looks broken (too many failures or too few entries), so a
 * bad run never overwrites good data. `metrics` (optional object) is filled with
 * call counts, per-region coverage and JustWatch queue figures.
 */
export async function buildSnapshot({
  getJson, regions = REGIONS, pages = LIST_PAGES, now = Date.now(), concurrency = 5,
  requested = [], onRequested = () => {}, verify = null, verifier = null, metrics = {},
  includeUpcoming = true, maxListCallsPerRegion = MAX_LIST_CALLS_PER_REGION,
}) {
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10)
  const from = iso(now - WINDOW_DAYS * DAY_MS)
  const today = iso(now)
  const tomorrow = iso(now + DAY_MS)
  const until = iso(now + FUTURE_DAYS * DAY_MS)
  // 1. candidate ids per region: released in the region's theaters inside the past
  //    window (a re-release of an old film is dropped later by its providers) or
  //    in the far-ahead window, sliced by date so no title is cut by a popularity
  //    cap; plus (while it is kept) TMDB's own upcoming list.
  const ranges = [
    ...chunkRange(from, today, PAST_CHUNK_DAYS).map(([a, b]) => [a, b, "past"]),
    ...chunkRange(tomorrow, until, FUTURE_CHUNK_DAYS).map(([a, b]) => [a, b, "future"]),
  ]
  const incomplete = new Set() // regions with any failed request: never published as "covered"
  const found = await mapLimit(regions, concurrency, (region) =>
    discoverRegion({ region, getJson, ranges, maxPages: pages, maxCalls: maxListCallsPerRegion, upcoming: includeUpcoming }))
  const candidates = new Map() // id -> Set(region)
  const sourcesOf = new Map() // `${id}:${region}` -> Set(source)
  const listCalls = found.reduce((n, r) => n + r.listCalls, 0)
  let listFailedRegions = 0
  for (const r of found) {
    if (r.failed) { listFailedRegions++; incomplete.add(r.region) }
    for (const [id, srcs] of r.sources) {
      if (!candidates.has(id)) candidates.set(id, new Set())
      candidates.get(id).add(r.region)
      sourcesOf.set(`${id}:${r.region}`, srcs)
    }
  }
  if (listFailedRegions > regions.length * MAX_FAILURE_RATIO) {
    throw new Error(`too many list failures: ${listFailedRegions}/${regions.length} regions`)
  }

  // Requested titles (issues, requests.json) are checked in the REGION they were
  // requested for, even when the lists above do not contain them. There the
  // regional theatrical date is mandatory (no fallback to the global release
  // date). Their own failures never mark a region incomplete nor count toward
  // the run-failure ratio.
  const fromListRegions = new Map([...candidates].map(([id, set]) => [id, new Set(set)]))
  const pairs = requested.filter((r) => Number.isInteger(r?.id) && regions.includes(r.region))
  const requestedIds = new Set(pairs.map((r) => r.id))
  for (const { id, region } of pairs) {
    if (!candidates.has(id)) candidates.set(id, new Set())
    candidates.get(id).add(region)
  }
  const failureStatus = new Map()

  // 2. one detail request per title (release dates + watch providers appended).
  const ids = [...candidates.keys()].sort((a, b) => a - b)
  let detailFailures = 0
  const regionErrors = new Map() // region -> failed details
  const details = await mapLimit(ids, concurrency, async (id) => {
    try {
      const d = await getJson(`/movie/${id}`, { append_to_response: "release_dates,watch/providers" })
      // without the appended blocks "no providers, no digital date" would be invented
      if (!Array.isArray(d?.release_dates?.results) || !d["watch/providers"]?.results) throw new Error(`malformed TMDB detail ${id}`)
      return d
    } catch (err) {
      failureStatus.set(id, err?.status ?? 0)
      if (!requestedIds.has(id) || fromListRegions.has(id)) {
        detailFailures++
        for (const region of fromListRegions.get(id) ?? []) { // a region that only requested it is not degraded
          regionErrors.set(region, (regionErrors.get(region) ?? 0) + 1)
        }
      }
      return null
    }
  })
  if (detailFailures > ids.length * MAX_FAILURE_RATIO) {
    throw new Error(`too many detail failures: ${detailFailures}/${ids.length}`)
  }

  // 3. classify per (title, region). A region with a failed list request, or too
  //    many failed details, is left OUT of the file: the app then falls back to the
  //    live detection for it. A few failed details only make it `complete: false`,
  //    so the app checks the absent titles live.
  for (const r of found) {
    if ((regionErrors.get(r.region) ?? 0) > r.sources.size * MAX_REGION_DETAIL_ERROR_RATIO) incomplete.add(r.region)
  }
  const out = {}
  for (const region of regions) if (!incomplete.has(region)) out[region] = {}
  let shorts = 0
  ids.forEach((id, i) => {
    const d = details[i]
    if (!d) return
    if (isShort(d.runtime) && !requestedIds.has(id)) { shorts++; return } // an explicit request wins
    for (const region of candidates.get(id)) {
      if (!out[region]) continue
      const digital = digitalDate(d.release_dates, region)
      const strict = !fromListRegions.get(id)?.has(region) // requested here only: regional date or nothing
      const theatrical = theatricalDate(d.release_dates, region, strict ? null : d.release_date)
      const providers = hasProviders(d["watch/providers"], region)
      const phase = classify({ theatrical, digital, providers, now })
      if (phase) out[region][String(id)] = { phase, theatrical, digital }
    }
  })

  // 3b. TMDB had no availability data for these (no providers, no digital date):
  //     ask JustWatch, which is better stocked. Cached answers are free and go
  //     first; the budget for new questions is then shared round-robin between
  //     regions (oldest film first inside a region, start region rotating daily),
  //     so no region is starved by the others. JW saying "available" removes the
  //     entry; anything else leaves TMDB's verdict.
  const jwv = verifier ?? (verify ? { verify } : null)
  const jwMetrics = { eligible: 0, removed: 0, backlog: {}, oldestUnverifiedDays: {} }
  if (jwv) {
    const has = jwv.has ?? (() => false)
    const exhausted = jwv.exhausted ?? (() => false)
    const titleOf = new Map(ids.map((id, i) => [id, details[i]?.title]))
    const pending = new Map() // region -> uncached items, oldest first
    const check = async (region, id) => {
      if ((await jwv.verify(id, titleOf.get(id), region)) === true) { delete out[region][String(id)]; jwMetrics.removed++ }
    }
    for (const region of Object.keys(out)) {
      const queue = []
      for (const [idStr, e] of Object.entries(out[region])) {
        const age = (now - Date.parse(`${e.theatrical}T00:00:00Z`)) / DAY_MS
        if (e.phase === "inTheaters" && Number.isFinite(age) && age >= VERIFY_MIN_AGE_DAYS) queue.push({ id: Number(idStr), age })
      }
      queue.sort((a, b) => b.age - a.age || a.id - b.id)
      jwMetrics.eligible += queue.length
      const rest = []
      for (const item of queue) {
        if (has(item.id, region)) await check(region, item.id)
        else rest.push(item)
      }
      if (rest.length) pending.set(region, rest)
    }
    const order = [...pending.keys()]
    const shift = order.length ? Math.floor(now / DAY_MS) % order.length : 0
    const rotated = order.slice(shift).concat(order.slice(0, shift))
    for (let i = 0; rotated.some((r) => pending.get(r)[i]); i++) {
      for (const region of rotated) {
        const item = pending.get(region)[i]
        if (!item) continue
        if (exhausted() || !titleOf.get(item.id)) { // no title: JW cannot be asked
          jwMetrics.backlog[region] = (jwMetrics.backlog[region] ?? 0) + 1
          jwMetrics.oldestUnverifiedDays[region] = Math.max(jwMetrics.oldestUnverifiedDays[region] ?? 0, Math.round(item.age))
        } else {
          await check(region, item.id)
        }
      }
    }
  }

  // Shadow figure for the /movie/upcoming decision: how much does it add that the
  // two discover windows do not already give? Counted after JustWatch; null when
  // the region was left out.
  const upcomingShadow = {}
  for (const r of found) {
    const only = [...r.sources].filter(([, s]) => s.size === 1 && s.has("upcoming")).map(([id]) => id)
    upcomingShadow[r.region] = {
      onlyCandidates: only.length,
      ...(only.length ? { ids: only.slice(0, 10) } : {}), // to explain them before dropping the list
      onlyEntries: out[r.region] ? only.filter((id) => out[r.region][String(id)]).length : null,
    }
  }

  for (const region of Object.keys(out)) {
    out[region] = Object.fromEntries(Object.entries(out[region]).sort(([a], [b]) => Number(a) - Number(b)))
  }

  for (const { id, region } of pairs) {
    const status = failureStatus.get(id)
    onRequested(id, region, {
      outcome: out[region]?.[String(id)] ? "listed"
        : !out[region] ? "error" // region left out of the file today
        : status === undefined ? "available" : status === 404 ? "not-found" : "error",
    })
  }

  const total = Object.values(out).reduce((n, r) => n + Object.keys(r).length, 0)
  if (total < MIN_ENTRIES) throw new Error(`too few entries: ${total} < ${MIN_ENTRIES}`)

  // Declared coverage: `complete` only when every interval/page was read, with no
  // error and no cap or budget reached. Consumers may treat an absent title as a
  // certain negative only where complete is true.
  const coverage = {}
  for (const r of found) {
    if (!out[r.region]) continue
    const discovered = [...r.sources.keys()]
    const errors = regionErrors.get(r.region) ?? 0
    const reasons = [...new Set(r.truncated)]
    if (errors) reasons.unshift(`detail-errors ${errors}`)
    const truncated = reasons.length > 0
    coverage[r.region] = {
      complete: !truncated,
      truncated,
      candidateCount: discovered.length,
      checkedCount: discovered.length - errors,
      listCalls: r.listCalls,
      errors,
      ...(truncated ? { reasons: reasons.slice(0, 10) } : {}),
    }
  }
  Object.assign(metrics, {
    shorts,
    calls: {
      tmdbList: listCalls, tmdbDetail: ids.length,
      tmdbUpcoming: found.reduce((n, r) => n + r.upcomingCalls, 0),
      tmdbDiscover: found.reduce((n, r) => n + r.listCalls - r.upcomingCalls, 0),
    },
    candidates: candidates.size,
    upcomingShadow,
    justwatch: jwMetrics,
  })

  return { version: SCHEMA_VERSION, generatedAt: new Date(now).toISOString(), coverage, regions: out }
}

const flag = (code) => String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65))
const regionName = (code) => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code
  } catch {
    return code
  }
}

/**
 * Markdown stats block for the README: one row per region with the number of
 * titles saved (listed) today, split by phase. Regions left out of the file
 * (a request failed that day) are shown as "not covered".
 */
export function statsBlock(snapshot, allRegions = REGIONS) {
  const rows = allRegions.map((code) => {
    const entries = snapshot.regions[code]
    if (!entries) return { code, covered: false, inTheaters: 0, upcoming: 0, total: 0 }
    const list = Object.values(entries)
    const inTheaters = list.filter((e) => e.phase === "inTheaters").length
    return { code, covered: true, inTheaters, upcoming: list.length - inTheaters, total: list.length }
  })
  rows.sort((a, b) => b.total - a.total || a.code.localeCompare(b.code))
  const distinct = new Set(Object.values(snapshot.regions).flatMap((r) => Object.keys(r))).size
  const covered = rows.filter((r) => r.covered).length
  return [
    "<!-- stats:start -->",
    `### ${distinct} movies mapped in ${covered} regions`,
    `Updated ${snapshot.generatedAt.slice(0, 16).replace("T", " ")} UTC`,
    "",
    "| Region | In theaters | Upcoming | Saved |",
    "| --- | ---: | ---: | ---: |",
    ...rows.map((r) =>
      r.covered
        ? `| ${flag(r.code)} ${regionName(r.code)} | ${r.inTheaters} | ${r.upcoming} | **${r.total}** |`
        : `| ${flag(r.code)} ${regionName(r.code)} | n/a | n/a | not covered today |`),
    "<!-- stats:end -->",
  ].join("\n")
}

export function applyStats(readme, snapshot) {
  const block = statsBlock(snapshot)
  return readme.includes("<!-- stats:start -->")
    ? readme.replace(/<!-- stats:start -->[\s\S]*?<!-- stats:end -->/, () => block)
    : readme
}

// ---- run report: diff against the previous snapshot, guardrails, manifest ----

export const MAX_TOTAL_DROP = 0.35 // total entries falling more than this fails the run
export const MAX_REGION_DROP = 0.25 // a region losing more than this is reported (never fatal)
export const MAX_TOTAL_GROWTH = 0.5 // entries of the regions in both snapshots growing more than this fails the run
export const MIN_COMPLETE_REGIONS = 22 // fewer complete regions raises an alert
export const MIN_REGION_FOR_DROP = 30 // regions smaller than this are too noisy to judge

const entriesOf = (snap) => snap?.regions ?? {}
const countOf = (snap) => Object.values(entriesOf(snap)).reduce((n, r) => n + Object.keys(r).length, 0)

/** Per-region added / removed / phase-changed entries between two snapshots. */
export function diffSnapshots(prev, next) {
  const p = entriesOf(prev), n = entriesOf(next)
  const regions = {}
  for (const code of new Set([...Object.keys(p), ...Object.keys(n)])) {
    const a = p[code] ?? {}, b = n[code] ?? {}
    const added = Object.keys(b).filter((id) => !(id in a)).length
    const removed = Object.keys(a).filter((id) => !(id in b)).length
    const changed = Object.keys(b).filter((id) => id in a && a[id].phase !== b[id].phase).length
    regions[code] = { prev: Object.keys(a).length, next: Object.keys(b).length, added, removed, changed }
  }
  const totalPrev = countOf(prev), totalNext = countOf(next)
  return {
    total: { prev: totalPrev, next: totalNext, pct: totalPrev ? Math.round(((totalNext - totalPrev) / totalPrev) * 1000) / 10 : null },
    regionsAdded: Object.keys(n).filter((c) => !(c in p)),
    regionsRemoved: Object.keys(p).filter((c) => !(c in n)),
    regions,
  }
}

/** { errors, warnings } for a diff. Errors must stop publication, warnings only get logged. */
export function checkGuardrails(diff, { maxTotalDrop = MAX_TOTAL_DROP, maxRegionDrop = MAX_REGION_DROP } = {}) {
  const errors = [], warnings = []
  const { prev, next } = diff.total
  if (prev > 0 && (prev - next) / prev > maxTotalDrop) {
    errors.push(`total entries fell ${prev} -> ${next} (more than ${Math.round(maxTotalDrop * 100)}%)`)
  }
  // only regions present in both: one coming back after an omission is not an anomaly
  const both = Object.values(diff.regions).filter((r) => r.prev && r.next)
  const was = both.reduce((n, r) => n + r.prev, 0), is = both.reduce((n, r) => n + r.next, 0)
  if (was > 0 && (is - was) / was > MAX_TOTAL_GROWTH) {
    errors.push(`entries grew ${was} -> ${is} (more than ${Math.round(MAX_TOTAL_GROWTH * 100)}%)`)
  }
  for (const [code, r] of Object.entries(diff.regions)) {
    if (r.prev >= MIN_REGION_FOR_DROP && (r.prev - r.next) / r.prev > maxRegionDrop) {
      warnings.push(`${code} fell ${r.prev} -> ${r.next}`)
    }
  }
  if (diff.regionsRemoved.length) warnings.push(`regions no longer covered: ${diff.regionsRemoved.join(", ")}`)
  return { errors, warnings }
}

/**
 * Problems that do not stop publication (partial data beats stale data) but must
 * be noticed: the workflow fails after publishing when this is not empty.
 */
export function runAlerts(previous, snapshot, regions = REGIONS) {
  const alerts = []
  const twice = previous ? regions.filter((c) => !previous.regions?.[c] && !snapshot.regions[c]) : []
  if (twice.length) alerts.push(`regions missing two runs in a row: ${twice.join(", ")}`)
  const complete = Object.values(snapshot.coverage ?? {}).filter((c) => c.complete).length
  const wanted = Math.min(MIN_COMPLETE_REGIONS, regions.length)
  if (complete < wanted) alerts.push(`only ${complete}/${regions.length} regions complete`)
  return alerts
}

/**
 * Days in a row meeting the criterion to retire /movie/upcoming: every region
 * complete and the list alone adding no entry. Re-runs of a day count once.
 */
export function upcomingStreak(previous, snapshot, shadow, regions = REGIONS) {
  const date = snapshot.generatedAt.slice(0, 10)
  const ok = regions.every((c) => snapshot.coverage?.[c]?.complete && shadow?.[c]?.onlyEntries === 0)
  const before = previous?.date === date ? previous.days - 1 : previous?.days ?? 0
  return { date, days: ok ? Math.max(before, 0) + 1 : 0 }
}

/** Markdown report for the workflow log / step summary. */
export function formatReport({ diff, manifest, guardrails }) {
  const lines = [
    "## Run report",
    `Entries: ${diff.total.prev} -> ${diff.total.next}${diff.total.pct === null ? "" : ` (${diff.total.pct > 0 ? "+" : ""}${diff.total.pct}%)`}. Regions covered: ${manifest.counts.regions}.`,
    `TMDB calls: ${manifest.calls.tmdbList} list, ${manifest.calls.tmdbDetail} detail (${manifest.calls.tmdbRetries} retries, ${manifest.errors.rateLimited} rate-limited). JustWatch: ${manifest.calls.justWatchNew} new, ${manifest.calls.justWatchCacheHits} cached.`,
    "",
    "| Region | Before | After | Added | Removed | Phase changed | Coverage |",
    "| --- | ---: | ---: | ---: | ---: | ---: | --- |",
    ...Object.entries(diff.regions).sort(([a], [b]) => a.localeCompare(b)).map(([c, r]) => {
      const cov = manifest.coverage[c]
      return `| ${c} | ${r.prev} | ${r.next} | ${r.added} | ${r.removed} | ${r.changed} | ${cov ? (cov.complete ? "complete" : `truncated (${cov.reasons?.join("; ") ?? ""})`) : "not covered"} |`
    }),
  ]
  for (const w of guardrails.warnings) lines.push("", `warning: ${w}`)
  for (const a of manifest.alerts ?? []) lines.push("", `ALERT: ${a}`)
  for (const e of guardrails.errors) lines.push("", `ERROR: ${e}`)
  return lines.join("\n")
}

/** theatrical.json text: one title (or one region's coverage) per line, so a daily diff shows one line per changed title. */
export function formatSnapshot(snapshot) {
  const lines = (obj, depth) => depth === 0 ? JSON.stringify(obj) : "{\n" + Object.entries(obj)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${JSON.stringify(k)}:${v && typeof v === "object" ? lines(v, k === "coverage" ? 1 : depth - 1) : JSON.stringify(v)}`)
    .join(",\n") + "\n}"
  return lines(snapshot, 3) + "\n"
}

/** manifest.json: integrity and metrics of one run, published next to the snapshot. */
export function buildManifest({ snapshot, snapshotText, metrics, http, jwStats, previousSnapshot = null, previousManifest = null, regions = REGIONS, runCommit = null, durationSec = null }) {
  const byPhase = { inTheaters: 0, upcoming: 0 }
  const byRegion = {}
  for (const [code, entries] of Object.entries(snapshot.regions)) {
    byRegion[code] = Object.keys(entries).length
    for (const e of Object.values(entries)) byPhase[e.phase]++
  }
  return {
    schemaVersion: 1,
    generatedAt: snapshot.generatedAt,
    ...(runCommit ? { basedOnCommit: runCommit } : {}),
    snapshot: { file: "theatrical.json", bytes: Buffer.byteLength(snapshotText), sha256: createHash("sha256").update(snapshotText).digest("hex") },
    regions: { expected: regions.length, missing: regions.filter((c) => !snapshot.regions[c]) },
    alerts: runAlerts(previousSnapshot, snapshot, regions),
    upcomingStreak: upcomingStreak(previousManifest?.upcomingStreak, snapshot, metrics.upcomingShadow, regions),
    counts: { regions: Object.keys(snapshot.regions).length, entries: Object.values(byRegion).reduce((a, b) => a + b, 0), byPhase, byRegion },
    coverage: snapshot.coverage ?? {},
    calls: {
      ...metrics.calls, tmdbRetries: http.retries, candidates: metrics.candidates, shortsSkipped: metrics.shorts,
      justWatchNew: jwStats.asked, justWatchCacheHits: jwStats.cached,
    },
    errors: { tmdb: http.errors, justWatch: jwStats.errors, rateLimited: http.rateLimited },
    justWatch: {
      ...metrics.justwatch,
      available: jwStats.available, notAvailable: jwStats.notAvailable, miss: jwStats.miss, // new questions only
      blocked: jwStats.blocked,
    },
    upcomingShadow: metrics.upcomingShadow,
    ...(durationSec === null ? {} : { durationSec }),
    sources: ["TMDB", "JustWatch"],
  }
}
