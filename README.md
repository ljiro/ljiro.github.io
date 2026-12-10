# ljiro.github.io

Personal portfolio. A static site, no build step: open `index.html`, or deploy the repo root to GitHub Pages.

- Content lives in `assets/js/data.js`.
- Dark mode is a dev-only switch: it shows on `localhost` / `file://`, or add `?dev` to the URL (`?dev=off` to hide it again).

## Layout

```
index.html
assets/
  css/        styles.css, soilscan-demo.css
  js/         data.js (all content), main.js
    demos/    soilscan-model.js (the simulation), soilscan-demo.js (the map UI)
  img/
    brand/    favicon, hero.jpg (the portrait at the top)
    logos/    web-sized project logos (referenced from data.js)
  data/       github-activity.json (written by the GitHub Action, don't edit by hand)
  vendor/     leaflet/ (Leaflet 1.9.4, BSD-2, vendored so the page has no CDN dependency)
  source/     full-size originals, git-ignored, not published
scripts/      fetch-github-activity.mjs
.github/workflows/
```

`.gitignore` keeps every `*.md` except this README (design and résumé notes) and `assets/source/` out of the repo.

## SoilScan map demo

The SoilScan project has a "Try it on a map" tab. Press **Draw your field** in the middle of the map, drag to outline a
field, and let go: the field goes through the pipeline in six animated steps. **Clear** resets it. (Activating the button
with the keyboard or a screen reader, which can't drag, runs it on a sample field instead.)

It is a **simulation**: `soilscan-model.js` generates plausible values from the coordinates, following the real pipeline
from the SoilScan-Sentinel2-API README (10 m grid, 3×3 Sentinel-2 windows, SoilGrids priors, terrain, 57 features, four
models, per-field aggregation) and its response format. It calls no API and sends nothing anywhere. Test the model in
Node: `node -e "console.log(require('./assets/js/demos/soilscan-model.js').run([[120.596,16.462],[120.5975,16.4622],[120.5973,16.4633]]).response)"`.

The map is satellite imagery only (Esri World Imagery, no key needed; real up to zoom 18 over Benguet, scaled beyond that).
If the imagery can't load, the demo says so and still works on a blank background.
All motion is skipped for visitors who prefer reduced motion.

## "What I'm working on" stays up to date

A GitHub Action (`.github/workflows/update-github-activity.yml`) runs every 6 hours, reads public GitHub data
with `scripts/fetch-github-activity.mjs`, and commits `assets/data/github-activity.json`. The page overlays it on the
cards: "Repo updated 3 days ago", and the status pill for any card with a `pr`. If the file is missing, the cards
simply show the text from `data.js`.

- **Add or remove a card:** edit `building` in `assets/js/data.js`. The next run (it also triggers on a push that
  changes that file) picks it up.
- **Track a pull request:** add `pr: { repo: "owner/name", number: 123, label: "Working on" }` to the card.
- **Hand-written, never overwritten:** the "What I did" text, role, logo, label and order.
- **Run it now:** Actions tab, "Update GitHub activity", "Run workflow". Locally: `node scripts/fetch-github-activity.mjs`
  (anonymous GitHub calls are limited to 60/hour; the Action uses its own token, so it isn't).
