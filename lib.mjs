// Pure logic of the theatrical database (no I/O besides the injected `getJson`).
// Mirrors Pictorium's `resolveTheatricalPhase` (src/lib/pre-release.ts): a title
// is listed only with POSITIVE proof that it is not yet available digitally.

export const SCHEMA_VERSION = 1
export const WINDOW_DAYS = 120 // "still in theaters" window after the theatrical date
export const FUTURE_DAYS = 180 // far-ahead window: TMDB /movie/upcoming stops ~3 weeks out
export const LIST_PAGES = 10 // TMDB pages per region and list (20 titles each, most popular first)
export const VERIFY_MIN_AGE_DAYS = 7 // younger than this in theaters: JustWatch is not asked, it is not streaming yet
export const MIN_ENTRIES = 20 // below this a run is considered broken and writes nothing
export const MAX_FAILURE_RATIO = 0.2 // detail requests allowed to fail before the run is rejected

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

/**
 * Build the snapshot. `getJson(path, params)` returns parsed TMDB JSON or throws.
 * Throws when the run looks broken (too many failures or too few entries), so a
 * bad run never overwrites good data.
 */
export async function buildSnapshot({
  getJson, regions = REGIONS, pages = LIST_PAGES, now = Date.now(), concurrency = 5,
  requested = [], onRequested = () => {}, verify = null,
}) {
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10)
  const from = iso(now - WINDOW_DAYS * DAY_MS)
  const today = iso(now)
  const tomorrow = iso(now + DAY_MS)
  const until = iso(now + FUTURE_DAYS * DAY_MS)
  // 1. candidate ids per region: released in the region's theaters inside the
  //    window (discover: a re-release of an old film is dropped later by its
  //    providers) + TMDB's own upcoming list.
  const candidates = new Map() // id -> Set(region)
  const incomplete = new Set() // regions with any failed request: never published as "covered"
  const listJobs = regions.flatMap((region) =>
    Array.from({ length: pages }, (_, p) => ({
      region,
      path: "/discover/movie",
      params: {
        region,
        page: String(p + 1),
        with_release_type: "2|3",
        "release_date.gte": from,
        "release_date.lte": today,
        sort_by: "popularity.desc",
        include_adult: "false",
      },
    })).concat(Array.from({ length: pages }, (_, p) => ({
      region,
      path: "/movie/upcoming",
      params: { region, page: String(p + 1) },
    }))).concat(Array.from({ length: pages }, (_, p) => ({
      region,
      path: "/discover/movie",
      params: {
        region,
        page: String(p + 1),
        with_release_type: "2|3",
        "release_date.gte": tomorrow,
        "release_date.lte": until,
        sort_by: "popularity.desc",
        include_adult: "false",
      },
    }))))
  let listFailures = 0
  await mapLimit(listJobs, concurrency, async ({ region, path, params }) => {
    try {
      const json = await getJson(path, params)
      for (const m of json?.results ?? []) {
        if (!Number.isInteger(m?.id)) continue
        if (!candidates.has(m.id)) candidates.set(m.id, new Set())
        candidates.get(m.id).add(region)
      }
    } catch {
      listFailures++
      incomplete.add(region)
    }
  })
  if (listFailures > listJobs.length * MAX_FAILURE_RATIO) {
    throw new Error(`too many list failures: ${listFailures}/${listJobs.length}`)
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
  const details = await mapLimit(ids, concurrency, async (id) => {
    try {
      return await getJson(`/movie/${id}`, { append_to_response: "release_dates,watch/providers" })
    } catch (err) {
      failureStatus.set(id, err?.status ?? 0)
      if (!requestedIds.has(id) || fromListRegions.has(id)) {
        detailFailures++
        for (const region of candidates.get(id)) incomplete.add(region)
      }
      return null
    }
  })
  if (detailFailures > ids.length * MAX_FAILURE_RATIO) {
    throw new Error(`too many detail failures: ${detailFailures}/${ids.length}`)
  }

  // 3. classify per (title, region). A region with any failed request is left
  //    OUT of the file: the app then falls back to the live detection for it
  //    instead of reading a hole as "not pre-digital".
  const out = {}
  for (const region of regions) if (!incomplete.has(region)) out[region] = {}
  ids.forEach((id, i) => {
    const d = details[i]
    if (!d) return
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
  //     ask JustWatch, which is better stocked. Oldest first, since a title that
  //     has been in theaters longer is the likelier to be streaming already.
  //     JW saying "available" removes the entry; anything else leaves TMDB's verdict.
  if (verify) {
    const titleOf = new Map(ids.map((id, i) => [id, details[i]?.title]))
    const queue = []
    for (const region of Object.keys(out)) {
      for (const [idStr, e] of Object.entries(out[region])) {
        const age = (now - Date.parse(`${e.theatrical}T00:00:00Z`)) / DAY_MS
        if (e.phase === "inTheaters" && Number.isFinite(age) && age >= VERIFY_MIN_AGE_DAYS) queue.push({ region, id: Number(idStr), age })
      }
    }
    queue.sort((a, b) => b.age - a.age)
    for (const { region, id } of queue) {
      if ((await verify(id, titleOf.get(id), region)) === true) delete out[region][String(id)]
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

  return { version: SCHEMA_VERSION, generatedAt: new Date(now).toISOString(), regions: out }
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
