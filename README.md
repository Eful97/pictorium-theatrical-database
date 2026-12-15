# Pictorium Theatrical Database

[![Daily update](https://github.com/Eful97/pictorium-theatrical-database/actions/workflows/daily-update.yml/badge.svg)](https://github.com/Eful97/pictorium-theatrical-database/actions/workflows/daily-update.yml)
[![License: CC BY 4.0](https://img.shields.io/badge/license-CC%20BY%204.0-lightgrey.svg)](LICENSE)

Which movies are **in theaters or coming soon, but not available to stream or rent yet**? This list answers that for every region, and it is refreshed every day. It powers the *In theaters* and *Coming soon* badges of [Pictorium](https://github.com/Eful97/Pictorium).

## Titles mapped today

<!-- stats:start -->
### 1850 movies mapped in 23 regions
Updated 2026-12-15 17:19 UTC

| Region | In theaters | Upcoming | Saved |
| --- | ---: | ---: | ---: |
| 🇫🇷 France | 153 | 54 | **207** |
| 🇯🇵 Japan | 171 | 26 | **197** |
| 🇰🇷 South Korea | 154 | 25 | **179** |
| 🇪🇸 Spain | 153 | 22 | **175** |
| 🇨🇿 Czechia | 162 | 12 | **174** |
| 🇮🇹 Italy | 147 | 20 | **167** |
| 🇹🇷 Türkiye | 155 | 12 | **167** |
| 🇩🇪 Germany | 113 | 39 | **152** |
| 🇮🇳 India | 98 | 44 | **142** |
| 🇨🇦 Canada | 127 | 14 | **141** |
| 🇲🇽 Mexico | 129 | 12 | **141** |
| 🇳🇱 Netherlands | 117 | 22 | **139** |
| 🇦🇺 Australia | 123 | 11 | **134** |
| 🇧🇷 Brazil | 97 | 21 | **118** |
| 🇬🇧 United Kingdom | 89 | 18 | **107** |
| 🇮🇱 Israel | 93 | 12 | **105** |
| 🇵🇱 Poland | 92 | 12 | **104** |
| 🇸🇦 Saudi Arabia | 96 | 4 | **100** |
| 🇺🇸 United States | 47 | 50 | **97** |
| 🇲🇾 Malaysia | 86 | 5 | **91** |
| 🇵🇹 Portugal | 79 | 4 | **83** |
| 🇸🇪 Sweden | 75 | 6 | **81** |
| 🇷🇴 Romania | 58 | 1 | **59** |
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
