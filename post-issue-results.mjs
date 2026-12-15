#!/usr/bin/env node
// Answers and closes the title-request issues processed by update.mjs.
// Runs AFTER the data commit is pushed, so a comment never claims a change
// that did not land. Comments come from fixed templates; only the validated
// numeric TMDB id and known region codes are interpolated: issue text is never echoed.
import fs from "node:fs"
import { REGIONS } from "./lib.mjs"

const MESSAGES = {
  listed: (id, regions) => `TMDB \`${id}\` is listed as in theaters or upcoming in: ${regions.join(", ")}. It is checked again on every daily run and removed once it is available digitally. Pictorium picks it up within a few hours.`,
  available: (id) => `TMDB \`${id}\` is not listed: in none of the covered regions is it in theaters or upcoming without a digital release (it is already available digitally, or it is not in theaters). Nothing to add.`,
  "not-found": (id) => `TMDB has no movie with id \`${id}\`.`,
  invalid: () => "No valid TMDB movie id or link (like `603` or `https://www.themoviedb.org/movie/603`) was found in the form. Please open a new request.",
}
const NOT_PLANNED = new Set(["not-found", "invalid"])

async function api(token, repo, method, route, body) {
  const res = await fetch(`https://api.github.com/repos/${repo}${route}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "Pictorium-theatrical-database/1.0" },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`${method} ${route}: ${res.status}`)
}

const token = process.env.GITHUB_TOKEN
const repo = process.env.GITHUB_REPOSITORY
if (!token || !repo) {
  console.log("no GITHUB_TOKEN/GITHUB_REPOSITORY: skipped")
  process.exit(0)
}
let results = []
try {
  results = JSON.parse(fs.readFileSync("issue-results.json", "utf8"))
} catch { /* nothing processed */ }

for (const r of Array.isArray(results) ? results : []) {
  const make = MESSAGES[r?.outcome]
  if (!make || !Number.isInteger(r.number)) continue
  const id = Number.isInteger(r.id) && r.id > 0 ? r.id : 0
  const regions = (Array.isArray(r.regions) ? r.regions : []).filter((c) => REGIONS.includes(c))
  try {
    await api(token, repo, "POST", `/issues/${r.number}/comments`, { body: make(id, regions) })
    await api(token, repo, "PATCH", `/issues/${r.number}`, { state: "closed", state_reason: NOT_PLANNED.has(r.outcome) ? "not_planned" : "completed" })
  } catch (err) {
    console.error(err instanceof Error ? err.message : err) // keep going: other issues still get answered
  }
}
