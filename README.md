# Pictorium Theatrical Database

[![Daily update](https://github.com/Eful97/pictorium-theatrical-database/actions/workflows/daily-update.yml/badge.svg)](https://github.com/Eful97/pictorium-theatrical-database/actions/workflows/daily-update.yml)
[![CI](https://github.com/Eful97/pictorium-theatrical-database/actions/workflows/ci.yml/badge.svg)](https://github.com/Eful97/pictorium-theatrical-database/actions/workflows/ci.yml)
[![License: CC BY 4.0](https://img.shields.io/badge/license-CC%20BY%204.0-lightgrey.svg)](LICENSE)

A free, open, **daily-updated list of movies that are in theaters or about to be, but not available digitally yet**, region by region. It feeds the *In theaters* and *Coming soon* badges and the *hide unreleased movies* catalog filter of [Pictorium](https://github.com/Eful97/Pictorium), and anyone can use it.

One small JSON file, keyed by region and TMDB movie id. No API key, no rate limits, no scraping on your side.

## Titles now

Titles saved (mapped) in the last run, per region. The README is refreshed on every run.

<!-- stats:start -->
**Updated 2026-12-15 16:16 UTC** · 832 distinct titles · 23/23 regions covered

| Region | In theaters | Upcoming | Saved |
| --- | ---: | ---: | ---: |
| 🇫🇷 France | 83 | 53 | **136** |
| 🇹🇷 Türkiye | 91 | 12 | **103** |
| 🇯🇵 Japan | 75 | 25 | **100** |
| 🇰🇷 South Korea | 70 | 25 | **95** |
| 🇸🇦 Saudi Arabia | 90 | 4 | **94** |
| 🇮🇱 Israel | 78 | 12 | **90** |
| 🇨🇿 Czechia | 76 | 12 | **88** |
| 🇩🇪 Germany | 49 | 38 | **87** |
| 🇪🇸 Spain | 62 | 23 | **85** |
| 🇮🇳 India | 42 | 43 | **85** |
| 🇲🇾 Malaysia | 74 | 5 | **79** |
| 🇳🇱 Netherlands | 55 | 22 | **77** |
| 🇮🇹 Italy | 56 | 20 | **76** |
| 🇵🇱 Poland | 64 | 12 | **76** |
| 🇺🇸 United States | 25 | 49 | **74** |
| 🇵🇹 Portugal | 67 | 4 | **71** |
| 🇷🇴 Romania | 58 | 1 | **59** |
| 🇦🇺 Australia | 47 | 11 | **58** |
| 🇲🇽 Mexico | 46 | 12 | **58** |
| 🇸🇪 Sweden | 52 | 6 | **58** |
| 🇨🇦 Canada | 42 | 14 | **56** |
| 🇬🇧 United Kingdom | 37 | 17 | **54** |
| 🇧🇷 Brazil | 31 | 20 | **51** |
<!-- stats:end -->

## Use it

```
https://raw.githubusercontent.com/Eful97/pictorium-theatrical-database/main/theatrical.json
```

```json
{
  "version": 1,
  "generatedAt": "2026-12-15T03:24:10.000Z",
  "regions": {
    "IT": {
      "1084242": { "phase": "inTheaters", "theatrical": "2026-11-27", "digital": null },
      "1241982": { "phase": "upcoming", "theatrical": "2026-12-24", "digital": null }
    },
    "US": {}
  }
}
```

| Field | Meaning |
| --- | --- |
| `version` | Schema version, currently `1`. |
| `generatedAt` | When the file was generated (ISO 8601, UTC). |
| `regions` | Keyed by ISO 3166-1 country code, then by [TMDB](https://www.themoviedb.org/) movie id. |
| `phase` | `inTheaters`: released in theaters in that region, still inside the 120-day window, no digital date. `upcoming`: not released yet, or its digital release is still in the future. |
| `theatrical` | Theatrical release date in that region (`YYYY-MM-DD`), or `null`. |
| `digital` | Digital release date in that region (`YYYY-MM-DD`), or `null`. |

### Reading it correctly

- **Listed** means there is positive proof the movie is not available digitally in that region yet.
- **Not listed** in a region that is present in the file means no such proof: treat the movie as available (or simply not in theaters).
- **A region missing from `regions`** is *not covered* that day, because one of its requests failed. Do not read its absence as "nothing in theaters"; fall back to your own detection.
- **Check `generatedAt`.** If it is older than about three days the daily run has stopped, and the data should not be trusted.
- It answers "is this movie still pre-digital in this region?", nothing more. It is not a showtimes or box-office database.

### Regions

IT, PL, US, GB, FR, DE, ES, MX, IL, JP, KR, PT, BR, IN, CA, AU, CZ, RO, SA, TR, NL, SE, MY. The list follows the regions offered by Pictorium.

## License and attribution

Free to use for any purpose, including commercial, under [CC BY 4.0](LICENSE). **You must credit the source** and link to this repository:

> Data from [Pictorium Theatrical Database](https://github.com/Eful97/pictorium-theatrical-database), CC BY 4.0

If you changed the data, say so.

This product uses the TMDB API but is not endorsed or certified by TMDB.

## Spotted a wrong status?

[Report it](https://github.com/Eful97/pictorium-theatrical-database/issues/new?template=wrong-status.yml) with the TMDB id and the region. A movie that is already streaming but still listed is usually missing provider data on TMDB for that region.

## How it stays up to date

<details>
<summary>Details</summary>

A GitHub Action runs every day at 03:23 UTC (and on demand) using only the TMDB API:

1. **Candidates.** For each region it reads TMDB `discover` (theatrical releases of the last 120 days in that region, most popular first, up to 100 titles) and `upcoming`.
2. **Details.** One request per distinct movie, with release dates and watch providers appended.
3. **Classification, per region.**
   - Any watch provider in the region (subscription, rent, buy, ads or free) means it is available: not listed.
   - A digital release date already passed means it is available: not listed.
   - A future digital date means `upcoming`.
   - With no digital date, a future theatrical date means `upcoming`, and a theatrical date within the last 120 days means `inTheaters`.
4. **Safety.** If more than 20% of the requests fail, or fewer than 20 entries come out, the run fails and commits nothing, so the previous good file stays live. A region with any failed request is left out of the file instead of being published with holes.

Setup if you run your own copy: add the repository secret `TMDB_API_KEY` (a v3 key or a v4 read token), then run the workflow once by hand (Actions, Daily update, Run workflow). Locally:

```
TMDB_API_KEY=... node update.mjs
npm test
```

</details>

## Used by

[Pictorium](https://github.com/Eful97/Pictorium) downloads this file in the background (`PICTORIUM_THEATRICAL_URL`, refresh every 6 hours), ignores it when it is older than three days, and falls back to live TMDB and JustWatch detection when a region is not covered.
