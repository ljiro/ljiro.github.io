#!/usr/bin/env node
/*
 * Reads live GitHub data for every card in `building` (assets/js/data.js) and writes
 * assets/data/github-activity.json, which the page merges into the cards.
 *
 *   - data.js stays the single source of truth for WHICH repos appear (and for the
 *     hand-written text: "What I did", role, logo, order).
 *   - This script only supplies facts GitHub knows: last push, and pull request state.
 *
 * Needs Node 18+ (built-in fetch). No dependencies. Uses GITHUB_TOKEN when present
 * (the Action provides one) for a higher rate limit; works without it too.
 *
 * Run locally:  node scripts/fetch-github-activity.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outFile = process.env.ACTIVITY_OUT || path.join(root, "assets", "data", "github-activity.json"); // ACTIVITY_OUT is only for tests

// data.js is a plain browser script that sets window.SITE, so give it a window to set it on.
globalThis.window = {};
createRequire(import.meta.url)(path.join(root, "assets", "js", "data.js"));
const SITE = globalThis.window.SITE;
const items = SITE.building || [];

const headers = {
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "portfolio-activity-sync",
};
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

async function gh(endpoint) {
  const res = await fetch(`https://api.github.com${endpoint}`, { headers });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${endpoint}`);
  return res.json();
}

const warn = (msg) => console.log(process.env.GITHUB_ACTIONS ? `::warning::${msg}` : `warning: ${msg}`);

// Previous run, so one failed lookup keeps its last known value instead of vanishing.
let previous = { repos: {}, prs: {} };
try { previous = JSON.parse(fs.readFileSync(outFile, "utf8")); } catch { /* first run */ }

const repos = {};
const prs = {};
let attempted = 0, failed = 0;

for (const repo of [...new Set(items.map((i) => i.repo))]) {
  attempted++;
  try {
    const r = await gh(`/repos/${repo}`);
    repos[repo] = {
      pushedAt: r.pushed_at,
      description: r.description || "",
      language: r.language || "",
      stars: r.stargazers_count,
      archived: r.archived,
      fork: r.fork,
      url: r.html_url,
    };
  } catch (e) {
    failed++;
    warn(`repo ${repo}: ${e.message}`);
    if (previous.repos?.[repo]) repos[repo] = previous.repos[repo];
  }
}

for (const it of items.filter((i) => i.pr)) {
  const key = `${it.pr.repo}#${it.pr.number}`;
  attempted++;
  try {
    const p = await gh(`/repos/${it.pr.repo}/pulls/${it.pr.number}`);
    prs[key] = {
      state: p.merged_at ? "merged" : p.state, // "open" | "closed" | "merged"
      title: p.title,
      url: p.html_url,
      updatedAt: p.updated_at,
    };
  } catch (e) {
    failed++;
    warn(`pull request ${key}: ${e.message}`);
    if (previous.prs?.[key]) prs[key] = previous.prs[key];
  }
}

if (attempted > 0 && failed === attempted) {
  console.error("Every GitHub lookup failed; leaving the existing file untouched.");
  process.exit(1);
}

// Only rewrite the file when the data actually changed, so the Action doesn't make a
// commit on every run just to bump a timestamp.
const data = { repos, prs };
const same = JSON.stringify({ repos: previous.repos, prs: previous.prs }) === JSON.stringify(data);
if (same && fs.existsSync(outFile)) {
  console.log("No changes in GitHub activity.");
} else {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify({ generatedAt: new Date().toISOString(), ...data }, null, 2) + "\n");
  console.log(`Wrote ${path.relative(root, outFile)} (${Object.keys(repos).length} repos, ${Object.keys(prs).length} pull requests).`);
}
