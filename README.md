# Pictorium Theatrical Database

[![Daily update](https://github.com/Eful97/pictorium-theatrical-database/actions/workflows/daily-update.yml/badge.svg)](https://github.com/Eful97/pictorium-theatrical-database/actions/workflows/daily-update.yml)
[![License: CC BY 4.0](https://img.shields.io/badge/license-CC%20BY%204.0-lightgrey.svg)](LICENSE)

Which movies are **in theaters or coming soon, but not available to stream or rent yet**? This list answers that for every region, and it is refreshed every day. It powers the *In theaters* and *Coming soon* badges of [Pictorium](https://github.com/Eful97/Pictorium).

## Titles mapped today

<!-- stats:start -->
### 830 movies mapped in 23 regions
Updated 2026-12-15 16:31 UTC

| Region | In theaters | Upcoming | Saved |
| --- | ---: | ---: | ---: |
| 🇫🇷 France | 76 | 53 | **129** |
| 🇹🇷 Türkiye | 91 | 12 | **103** |
| 🇯🇵 Japan | 75 | 25 | **100** |
| 🇰🇷 South Korea | 70 | 25 | **95** |
| 🇸🇦 Saudi Arabia | 90 | 4 | **94** |
| 🇮🇱 Israel | 77 | 12 | **89** |
| 🇨🇿 Czechia | 76 | 12 | **88** |
| 🇪🇸 Spain | 62 | 23 | **85** |
| 🇮🇳 India | 42 | 43 | **85** |
| 🇩🇪 Germany | 44 | 38 | **82** |
| 🇲🇾 Malaysia | 73 | 5 | **78** |
| 🇳🇱 Netherlands | 55 | 22 | **77** |
| 🇵🇱 Poland | 64 | 12 | **76** |
| 🇮🇹 Italy | 55 | 20 | **75** |
| 🇺🇸 United States | 25 | 49 | **74** |
| 🇵🇹 Portugal | 67 | 4 | **71** |
| 🇷🇴 Romania | 58 | 1 | **59** |
| 🇲🇽 Mexico | 46 | 12 | **58** |
| 🇸🇪 Sweden | 52 | 6 | **58** |
| 🇦🇺 Australia | 46 | 11 | **57** |
| 🇨🇦 Canada | 42 | 14 | **56** |
| 🇬🇧 United Kingdom | 37 | 17 | **54** |
| 🇧🇷 Brazil | 31 | 20 | **51** |
<!-- stats:end -->

*In theaters*: already out in cinemas, not yet available digitally. *Upcoming*: not released yet. Data comes from TMDB, double-checked with JustWatch where TMDB has no availability data.

## Is a movie missing or wrong?

[Request a title](https://github.com/Eful97/pictorium-theatrical-database/issues/new?template=request-title.yml) with its TMDB id or link and the region. The next run checks the movie in that country, answers on the issue and closes it.

Already streaming but still listed? [Report it](https://github.com/Eful97/pictorium-theatrical-database/issues/new?template=wrong-status.yml).

## Use the data

```
https://raw.githubusercontent.com/Eful97/pictorium-theatrical-database/main/theatrical.json
```

```json
{ "generatedAt": "2026-12-15T03:24:10Z",
  "regions": { "IT": { "1084242": { "phase": "inTheaters", "theatrical": "2026-11-27", "digital": null } } } }
```

Keyed by country code, then [TMDB](https://www.themoviedb.org/) movie id. A movie that is not listed is not pre-digital there. A country missing from `regions` was not covered that day.

## License and credit

Free to use, including commercial, under [CC BY 4.0](LICENSE). **You must credit this repository** and link to it:

> Data from [Pictorium Theatrical Database](https://github.com/Eful97/pictorium-theatrical-database), CC BY 4.0

If you changed the data, say so. This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming availability data comes from [JustWatch](https://www.justwatch.com/), through TMDB.
