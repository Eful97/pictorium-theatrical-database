# Data sources

Last documentation review: 2026-12-15.

## TMDB

- **URL:** https://www.themoviedb.org/ , API `https://api.themoviedb.org/3`
- **Access:** official API with the maintainer's own key (`TMDB_API_KEY`).
- **Used:** `/discover/movie` (theatrical release types 2|3 per region, past window and far-ahead window), `/movie/upcoming`, `/movie/{id}` with `release_dates` and `watch/providers`.
- **Purpose:** find candidate titles per region, regional theatrical and digital dates, regional providers.
- **Frequency:** once a day (03:23 UTC), plus on demand and on title-request issues.
- **Cache / retention:** none besides the published snapshot (`theatrical.json`) and remembered requests (`requests.json`, 150 days).
- **Attribution:** "This product uses the TMDB API but is not endorsed or certified by TMDB."
- **Limits:** rate limits (HTTP 429, honoured via `Retry-After`, concurrency capped at 5). TMDB data is third-party: the CC BY license of this repository does not cover it, and commercial downstream use needs independent verification of TMDB's terms.
- **On error:** retry on 429/5xx; a region with any failed request is left out of the snapshot (consumers fall back to live detection); a run with too many failures or too few entries publishes nothing.

## JustWatch (unofficial GraphQL endpoint)

- **URL:** https://www.justwatch.com/ , endpoint `https://apis.justwatch.com/graphql`
- **Access:** unofficial, unauthenticated, best-effort. It is not an official API, has no stability guarantee and may be blocked or change schema at any time.
- **Used:** title search per region, matched by exact TMDB id, to see whether non-cinema offers exist.
- **Purpose:** double-check titles that are in theaters for 7+ days where TMDB has no providers and no digital date.
- **Frequency:** at most `JW_BUDGET` new lookups per run (default 600, 600 ms apart).
- **Cache / retention:** `jw-cache.json`: available 120 days, not available 3 days, not found 7 days.
- **Attribution:** none required by the project; not affiliated with or endorsed by JustWatch.
- **Limits:** terms of use and rate limits are not contractually guaranteed; commercial downstream use needs independent verification.
- **On error:** never fatal. A block (403/429) or repeated errors stop further lookups for the run; the TMDB verdict stays.

## Title requests (GitHub issues)

- **Access:** GitHub API, issues labelled `title-request`. Only the numeric TMDB id and the region are extracted; issue text is never used otherwise.
- **Effect:** the requested title is checked in the requested region for 150 days.
