# Pictorium Theatrical Database

[![Daily update](https://github.com/Eful97/pictorium-theatrical-database/actions/workflows/daily-update.yml/badge.svg)](https://github.com/Eful97/pictorium-theatrical-database/actions/workflows/daily-update.yml)
[![License: MIT + CC BY 4.0](https://img.shields.io/badge/license-MIT%20%2B%20CC%20BY%204.0-lightgrey.svg)](LICENSE)

Which movies are **in theaters or coming soon, but not available to stream or rent yet**? This list answers that for every region, and it is refreshed every day. It powers the *In theaters* and *Coming soon* badges of [Pictorium](https://github.com/Eful97/Pictorium).

## Titles mapped today

<!-- stats:start -->
### 3875 movies mapped in 23 regions
Updated 2027-01-02 10:30 UTC

| Region | In theaters | Upcoming | Saved |
| --- | ---: | ---: | ---: |
| 🇺🇸 United States | 425 | 220 | **645** |
| 🇫🇷 France | 376 | 220 | **596** |
| 🇩🇪 Germany | 294 | 213 | **507** |
| 🇧🇷 Brazil | 343 | 115 | **458** |
| 🇮🇳 India | 243 | 139 | **382** |
| 🇪🇸 Spain | 259 | 95 | **354** |
| 🇯🇵 Japan | 219 | 131 | **350** |
| 🇬🇧 United Kingdom | 246 | 91 | **337** |
| 🇮🇹 Italy | 190 | 74 | **264** |
| 🇰🇷 South Korea | 185 | 36 | **221** |
| 🇹🇷 Türkiye | 135 | 76 | **211** |
| 🇨🇿 Czechia | 142 | 64 | **206** |
| 🇲🇽 Mexico | 145 | 59 | **204** |
| 🇳🇱 Netherlands | 152 | 41 | **193** |
| 🇦🇺 Australia | 110 | 53 | **163** |
| 🇨🇦 Canada | 100 | 47 | **147** |
| 🇮🇱 Israel | 81 | 44 | **125** |
| 🇵🇱 Poland | 82 | 35 | **117** |
| 🇸🇪 Sweden | 67 | 33 | **100** |
| 🇸🇦 Saudi Arabia | 78 | 7 | **85** |
| 🇲🇾 Malaysia | 62 | 22 | **84** |
| 🇵🇹 Portugal | 56 | 21 | **77** |
| 🇷🇴 Romania | 41 | 10 | **51** |
<!-- stats:end -->

*In theaters*: already out in cinemas, not yet available digitally. *Upcoming*: not out in theaters yet, or out but with a digital release already scheduled for a future date. Data comes from TMDB, double-checked directly with JustWatch where TMDB has no availability data.

## Is a movie missing or wrong?

[Request a title](https://github.com/Eful97/pictorium-theatrical-database/issues/new?template=request-title.yml) with its TMDB id or link and the region. The next run checks the movie in that country, answers on the issue and closes it.

Already streaming but still listed? [Report it](https://github.com/Eful97/pictorium-theatrical-database/issues/new?template=wrong-status.yml).

## Use the data

```
https://raw.githubusercontent.com/Eful97/pictorium-theatrical-database/main/theatrical.json
```

```json
{ "version": 1, "generatedAt": "2026-12-15T03:24:10Z",
  "coverage": { "IT": { "complete": true, "truncated": false, "candidateCount": 431, "checkedCount": 431, "listCalls": 24, "errors": 0 } },
  "regions": { "IT": { "1084242": { "phase": "inTheaters", "theatrical": "2026-11-27", "digital": null } } } }
```

Keyed by country code, then [TMDB](https://www.themoviedb.org/) movie id. A country missing from `regions` was not covered that day.

**Reading an absent title.** Only where `coverage[region].complete` is `true` does "not listed" mean "not pre-digital there". If `complete` is `false` (`truncated: true`, with `reasons`), discovery hit a cap or budget and a title may be missing: treat it as unknown and check it live. Short films (TMDB runtime of 40 minutes or less) are left out on purpose, unless requested by issue, so for them "not listed" says nothing about digital availability; a title with no runtime on TMDB is kept. Snapshots without `coverage` (older ones) say nothing about completeness. `coverage` is optional and additive, so `version` stays `1`.

Discovery reads each region's theatrical releases in date slices (14 days for the past 120, 30 for the next 180). A slice with more than 200 titles is halved until it can be read in full; a single day above 200 titles, more than 150 list calls for a region mark it truncated. `reasons` is free diagnostic text, not an enum to parse; `errors` and `checkedCount` are informational too. A few failed title detail requests (up to 5% of a region's candidates) publish the region as `complete: false` (reason `detail-errors N`); above that the region is omitted.

A run is rejected when more than 20% of the regions fail on their list requests, or more than 20% of the title detail requests fail. Fewer failed regions are left out of the file, and consumers fall back to live detection for those.

### `manifest.json`

Written with every snapshot: file size and SHA-256 of `theatrical.json`, entry counts by region and phase, coverage, TMDB and JustWatch call counts, error and rate-limit counts, JustWatch backlog per region, how many short films were skipped (`calls.shortsSkipped`). Consumers can ignore it. A run whose total entries fall by more than 35% against the previous snapshot, or grow by more than 50% in the regions both cover, publishes nothing (override with `ALLOW_SHRINK=1`). `alerts` (a region missing two runs in a row, fewer than 22 complete regions) does not block publication but fails the workflow afterwards. The per-region diff is printed in the workflow log and summary.

JustWatch questions (default 600 new per run, cached answers are free) are shared round-robin between regions, oldest film first, so one region cannot use up the budget.

## License, sources and credit

- **Code:** [MIT](LICENSE-CODE).
- **Original compilation, schema and documentation:** [CC BY 4.0](LICENSE-DATA), within the rights held by the contributors. **You must credit this repository** and link to it:

> Data from [Pictorium Theatrical Database](https://github.com/Eful97/pictorium-theatrical-database), CC BY 4.0

  If you changed the data, say so.
- **Third-party data:** release dates, ids and availability come from TMDB and JustWatch. They are **not** covered by the CC BY license, and the license does not promise commercial use of them. Check the terms of each source (see [NOTICE](NOTICE) and [DATA_SOURCES.md](DATA_SOURCES.md)) or get permission before commercial use.

TMDB provides discover results, regional release dates and watch providers. Where TMDB has no availability data, JustWatch is queried directly through an unofficial, best-effort endpoint (not an official API; it may be blocked or change at any time, in which case the TMDB verdict stands). The final `inTheaters` / `upcoming` classification is computed by this project. This product uses the TMDB API but is not endorsed or certified by TMDB, and is not affiliated with or endorsed by JustWatch.
