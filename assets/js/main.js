(() => {
  "use strict";

  const S = window.SITE;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  /** Tiny element helper: el("div", {class: "x"}, child, "text") */
  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  /* ---------- Site-wide values ---------- */
  function applySiteValues() {
    document.querySelectorAll('[data-site="name"]').forEach((n) => (n.textContent = S.name));
    document.querySelectorAll('[data-site="role"]').forEach((n) => (n.textContent = S.role));
    document.querySelectorAll('[data-site="github"]').forEach((n) => (n.href = S.github));
    document.querySelectorAll('[data-site="linkedin"]').forEach((n) => (n.href = S.linkedin));
    document.querySelectorAll('[data-site="email-link"]').forEach((n) => {
      n.href = `mailto:${S.email}`;
      if (n.classList.contains("email-link")) n.textContent = S.email;
    });
    const year = document.getElementById("year");
    if (year) year.textContent = new Date().getFullYear();
  }

  /* ---------- Mobile navigation ---------- */
  function initNav() {
    const toggle = document.querySelector(".menu-toggle");
    const nav = document.getElementById("site-nav");
    const setOpen = (open) => {
      toggle.setAttribute("aria-expanded", String(open));
      nav.classList.toggle("is-open", open);
    };
    toggle.addEventListener("click", () => setOpen(toggle.getAttribute("aria-expanded") !== "true"));
    nav.addEventListener("click", (e) => { if (e.target.closest("a")) setOpen(false); });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && nav.classList.contains("is-open")) { setOpen(false); toggle.focus(); }
    });
  }

  /* ---------- Proof points ---------- */
  function renderProofPoints() {
    const list = document.getElementById("proof-points");
    S.proofPoints.forEach((p) =>
      list.append(el("li", {}, el("span", { class: "proof-value" }, p.value), el("span", { class: "proof-label" }, p.label)))
    );
  }

  /* ---------- Projects ---------- */
  function renderProjects() {
    const wrap = document.getElementById("projects");
    S.projects.forEach((p, i) => {
      const compact = p.demo && p.demo.type === "repo";
      const titleId = `project-${p.id}-title`;
      const wide = p.demo && p.demo.type === "soilmap";
      const article = el("article", { class: `project${compact ? " project-compact" : ""}${wide ? " project-wide" : ""}`, "aria-labelledby": titleId },
        el("div", { class: "project-copy" },
          el("p", { class: "project-meta" },
            el("span", { class: "project-num" }, String(i + 1).padStart(2, "0")),
            el("span", {}, p.category),
            p.status && el("span", { class: "status-pill" }, p.status)
          ),
          el("h3", { id: titleId }, p.title),
          el("p", { class: "project-summary" }, p.summary),
          p.details && p.details.length ? el("ul", { class: "project-details" }, p.details.map((d) => el("li", {}, d))) : null
        ),
        el("div", { class: "project-panel" }, renderDemo(p))
      );
      wrap.append(article);
    });
  }

  function renderDemo(p) {
    const d = p.demo;
    if (!d) return null;
    switch (d.type) {
      case "workflow": return workflowDemo(p);
      case "chat": return chatDemo(p);
      case "beforeafter": return beforeAfterDemo(p);
      case "soilmap": return soilTabsDemo(p);
      case "repo": return repoCard(p);
      default: return null;
    }
  }

  function demoShell(title, body, note, headExtra) {
    return el("div", { class: "demo" },
      el("div", { class: "demo-head" }, el("span", { class: "demo-title" }, title), headExtra || null),
      body,
      note ? el("p", { class: "demo-note" }, note) : null
    );
  }

  /* Workflow / order-processing style demo */
  function workflowDemo(p) {
    const d = p.demo;
    let selected = 0;
    let timers = [];

    const sampleBtns = d.samples.map((s, i) =>
      el("button", { class: "chip-btn", type: "button", "aria-pressed": "false", onclick: () => { selected = i; run(); } }, s.label)
    );
    const steps = d.stages.map((name, i) =>
      el("li", { class: "step", "data-state": "idle" },
        el("span", { class: "step-dot", "aria-hidden": "true" }, String(i + 1)),
        el("span", { class: "step-label" }, name),
        el("span", { class: "visually-hidden step-sr" }, "")
      )
    );
    const badge = el("span", { class: "result-badge" }, "READY");
    const message = el("span", {}, "Choose an example to run it through the pipeline.");
    const result = el("div", { class: "workflow-result", role: "status", "aria-live": "polite", "data-outcome": "running" }, badge, message);
    const replay = el("button", { class: "btn btn-secondary btn-sm", type: "button", onclick: () => run() }, "Replay");

    const srState = { done: "completed", active: "in progress", review: "needs human review", ignored: "filtered out", skipped: "not reached", idle: "" };
    const glyph = { done: "✓", review: "!", ignored: "–" };
    function setStep(i, state) {
      steps[i].dataset.state = state;
      steps[i].querySelector(".step-dot").textContent = glyph[state] || String(i + 1);
      steps[i].querySelector(".step-sr").textContent = srState[state] ? `, ${srState[state]}` : "";
    }

    function run() {
      timers.forEach(clearTimeout); timers = [];
      const s = d.samples[selected];
      sampleBtns.forEach((b, i) => b.setAttribute("aria-pressed", String(i === selected)));
      steps.forEach((_, i) => setStep(i, "idle"));
      result.dataset.outcome = "running";
      badge.textContent = "RUNNING";
      message.textContent = `Processing “${s.label}”…`;

      const last = s.failAt == null ? d.stages.length - 1 : s.failAt;
      const delay = reduceMotion.matches ? 0 : 550;
      const frames = [];
      for (let i = 0; i <= last; i++) {
        frames.push(() => setStep(i, "active"));
        frames.push(() => {
          if (i < last || s.outcome === "auto") setStep(i, "done");
          else setStep(i, s.outcome === "review" ? "review" : "ignored");
        });
      }
      frames.push(() => {
        for (let j = last + 1; j < d.stages.length; j++) setStep(j, "skipped");
        result.dataset.outcome = s.outcome;
        badge.textContent = { auto: "AUTOMATED", review: "HUMAN REVIEW", ignored: "FILTERED" }[s.outcome];
        message.textContent = s.message;
      });

      if (!delay) { frames.forEach((f) => f()); return; }
      frames.forEach((f, k) => timers.push(setTimeout(f, k * (delay / 2))));
    }

    const body = el("div", {},
      el("div", { class: "chip-row", role: "group", "aria-label": "Example inputs" }, sampleBtns),
      el("ol", { class: "stepper", "aria-label": "Processing stages" }, steps),
      result
    );
    return demoShell("Pipeline demo", body, d.note, replay);
  }

  /* Chat walkthrough demo */
  function chatDemo(p) {
    const d = p.demo;
    let timers = [];
    const log = el("div", { class: "chat-log", "aria-live": "polite" },
      el("p", { class: "chat-empty" }, "Pick a question to see how a request is handled.")
    );
    const btns = d.prompts.map((pr, i) =>
      el("button", { class: "chip-btn", type: "button", "aria-pressed": "false", onclick: () => ask(i) }, pr.q)
    );

    function ask(i) {
      timers.forEach(clearTimeout); timers = [];
      const pr = d.prompts[i];
      btns.forEach((b, j) => b.setAttribute("aria-pressed", String(j === i)));
      log.replaceChildren(el("div", { class: "bubble bubble-user" }, pr.q));
      const trace = el("ol", { class: "trace", "aria-label": "Processing steps" });
      log.append(trace);
      const delay = reduceMotion.matches ? 0 : 420;
      const frames = pr.steps.map((s) => () => trace.append(el("li", {}, s)));
      frames.push(() => log.append(el("div", { class: "bubble bubble-bot" }, pr.a)));
      if (!delay) frames.forEach((f) => f());
      else frames.forEach((f, k) => timers.push(setTimeout(f, (k + 1) * delay)));
    }

    const body = el("div", {},
      el("div", { class: "chip-row", role: "group", "aria-label": "Suggested questions" }, btns),
      log
    );
    return demoShell("Assistant demo", body, d.note);
  }

  /* Before / after comparison */
  function beforeAfterParts(d) {
    const list = el("ol", { class: "ba-list", "aria-live": "polite" });
    const mk = (label, key) => el("button", { type: "button", "aria-pressed": "false", onclick: () => show(key) }, label);
    const bBefore = mk("Before", "before");
    const bAfter = mk("After", "after");

    function show(key) {
      bBefore.setAttribute("aria-pressed", String(key === "before"));
      bAfter.setAttribute("aria-pressed", String(key === "after"));
      list.replaceChildren(...d[key].map((t) => el("li", {}, t)));
    }
    show("before");

    const toggle = el("div", { class: "segmented", role: "group", "aria-label": "Compare workflow" }, bBefore, bAfter);
    return { list, toggle };
  }
  function beforeAfterDemo(p) {
    const d = p.demo, parts = beforeAfterParts(d);
    return demoShell("Workflow", parts.list, d.note, parts.toggle);
  }

  /* SoilScan: an interactive map demo, with the before/after comparison on a second tab */
  function soilTabsDemo(p) {
    const d = p.demo;
    if (!window.SoilDemo) return beforeAfterDemo({ ...p, demo: { ...d, type: "beforeafter" } }); // demo scripts missing: keep the simple demo
    const sd = window.SoilDemo.mount();
    const ba = beforeAfterParts(d);
    const defs = [
      ["map", "Try it on a map", el("div", { class: "demo-tabpanel", id: "soil-panel-map", role: "tabpanel", "aria-labelledby": "soil-tab-map" }, sd.el)],
      ["compare", "Before / after", el("div", { class: "demo-tabpanel", id: "soil-panel-compare", role: "tabpanel", "aria-labelledby": "soil-tab-compare", hidden: true },
        ba.toggle, ba.list, el("p", { class: "demo-note" }, d.note))],
    ];
    const tabs = defs.map(([key, label]) => el("button", {
      type: "button", role: "tab", id: "soil-tab-" + key, "aria-controls": "soil-panel-" + key,
      "aria-selected": String(key === "map"), tabindex: key === "map" ? "0" : "-1", onclick: () => select(key),
    }, label));
    function select(key, focus) {
      defs.forEach(([k, , panel], i) => {
        const on = k === key;
        tabs[i].setAttribute("aria-selected", String(on));
        tabs[i].tabIndex = on ? 0 : -1;
        panel.hidden = !on;
        if (on && focus) tabs[i].focus();
      });
      if (key === "map") sd.show(); // the map must re-measure itself after being hidden
    }
    const tablist = el("div", {
      class: "segmented", role: "tablist", "aria-label": "SoilScan demo views",
      onkeydown: (e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        const i = tabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
        select(defs[(i + (e.key === "ArrowRight" ? 1 : defs.length - 1)) % defs.length][0], true);
      },
    }, tabs);
    return el("div", { class: "demo demo-soil" }, el("div", { class: "demo-head" }, tablist), defs.map((x) => x[2]));
  }

  /* Compact open-source card */
  function repoCard(p) {
    const d = p.demo;
    const body = el("div", {},
      el("div", { class: "code-window" },
        el("div", { class: "code-window-head" }, "Terminal"),
        el("code", { class: "repo-install" }, d.install)
      ),
      el("div", { class: "repo-actions" },
        el("a", { class: "btn btn-dark btn-sm", href: d.url, target: "_blank", rel: "noopener" },
          "View repository", el("span", { class: "visually-hidden" }, " (opens in new tab)"), el("span", { class: "px-arrow px-arrow-ext", "aria-hidden": "true" }))
      )
    );
    return demoShell("Install", body);
  }

  /* ---------- Experience ---------- */
  function renderExperience() {
    const ol = document.getElementById("timeline");
    S.experience.forEach((x) =>
      ol.append(el("li", { class: "timeline-item" },
        el("p", { class: "timeline-dates" }, x.dates),
        el("div", {},
          el("h3", {}, x.role),
          el("p", { class: "timeline-org" }, x.org),
          el("p", { class: "timeline-desc" }, x.description),
          x.tags && x.tags.length ? el("ul", { class: "tags", "aria-label": "Skills" }, x.tags.map((t) => el("li", { class: "tag tag-sm" }, t))) : null
        )
      ))
    );
  }

  /* ---------- Right now: open source + projects ---------- */
  /* ---------- Live GitHub activity (written by the scheduled GitHub Action) ---------- */
  function timeAgo(iso) {
    const secs = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
    const steps = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
    const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
    for (const [unit, size] of steps) if (Math.abs(secs) >= size) return rtf.format(Math.round(secs / size), unit);
    return "just now";
  }

  /** Resolves with the activity JSON, or null if it is missing, offline, or slow (the page then uses data.js alone). */
  async function loadActivity() {
    if (location.protocol === "file:") return null; // browsers block fetch() on local files; data.js alone is used
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 2500);
    try {
      const res = await fetch("assets/data/github-activity.json", { signal: ctl.signal, cache: "no-cache" });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Overlay live facts onto the hand-written cards. Hand-written text is never replaced. */
  function withActivity(items, activity) {
    if (!activity) return items;
    return items.map((it) => {
      const out = { ...it };
      const repo = activity.repos && activity.repos[it.repo];
      if (repo && repo.pushedAt) out.pushedAt = repo.pushedAt;
      const pr = it.pr && activity.prs && activity.prs[`${it.pr.repo}#${it.pr.number}`];
      if (pr) out.status = pr.state === "merged" ? "PR merged" : `${it.pr.label || "Working on"} · PR ${pr.state}`;
      return out;
    });
  }

  function nowCard(it) {
    const initials = it.title.split(/[^A-Za-z0-9]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
    const logo = it.logo
      ? el("img", { class: "now-logo", src: it.logo, alt: `${it.title} logo`, width: 56, height: 56 })
      : el("div", { class: "now-logo now-logo-placeholder", role: "img", "aria-label": `Logo placeholder for ${it.title}` }, initials);
    const isOss = it.kind === "Open source";
    return el("article", { class: "now-card" },
      el("div", { class: "now-top" },
        logo,
        el("div", { class: "now-id" },
          el("p", { class: `now-label ${isOss ? "is-oss" : "is-project"}` }, it.kind),
          el("p", { class: "now-repo" }, it.repo)
        ),
        el("span", { class: "tag tag-sm" }, it.tag)
      ),
      el("h4", {}, it.title),
      el("p", { class: "now-summary" }, it.summary),
      el("div", { class: "now-did" },
        el("p", { class: "now-did-label" }, "What I did"),
        el("p", {}, it.did)
      ),
      el("div", { class: "now-foot" },
        el("div", { class: "now-foot-left" },
          el("span", { class: "status-pill" }, it.status),
          it.pushedAt ? el("time", { class: "now-updated", datetime: it.pushedAt, title: new Date(it.pushedAt).toLocaleString() }, `Repo updated ${timeAgo(it.pushedAt)}`) : null
        ),
        el("a", { href: it.url, target: "_blank", rel: "noopener" },
          it.cta, el("span", { class: "visually-hidden" }, " (opens in new tab)"), el("span", { class: "px-arrow px-arrow-ext", "aria-hidden": "true" }))
      )
    );
  }

  /**
   * Swipeable card stack. It is linear: swiping the top card away reveals the next one,
   * and it stops at the last card (a swipe there springs back). Go back with the
   * Previous button or the left arrow key. Swiping is optional: buttons and keys do the same.
   */
  function makeDeck(host, items, label) {
    if (!host || !items.length) return;
    const n = items.length;
    const cards = items.map(nowCard);
    let index = 0; // the card on top

    host.classList.add("deck");
    host.setAttribute("role", "group");
    host.setAttribute("aria-roledescription", "card stack");
    host.setAttribute("aria-label", label);

    const stage = el("div", { class: "deck-stage" }, cards);
    const counter = el("span", { class: "deck-count", "aria-live": "polite" });
    const prev = el("button", { class: "icon-btn", type: "button", "aria-label": `Previous card in ${label}`, onclick: () => go(-1) }, el("span", { class: "px-arrow px-arrow-left", "aria-hidden": "true" }));
    const next = el("button", { class: "icon-btn", type: "button", "aria-label": `Next card in ${label}`, onclick: () => go(1) }, el("span", { class: "px-arrow", "aria-hidden": "true" }));
    const hint = el("p", { class: "deck-hint" });
    host.append(stage, n > 1 ? el("div", { class: "deck-controls" }, prev, counter, next) : null, n > 1 ? hint : null);

    function apply() {
      cards.forEach((c, i) => {
        const rel = i - index; // <0 already swiped away, 0 on top, >0 waiting behind
        c.style.zIndex = String(n - rel);
        if (rel < 0) {
          c.style.transform = `translateX(${(Number(c.dataset.exit) || -1) * 120}%) rotate(${(Number(c.dataset.exit) || -1) * 8}deg)`;
          c.style.opacity = "0";
        } else {
          c.style.transform = rel === 0 ? "none" : `translateY(${rel * 14}px) scale(${1 - rel * 0.045})`;
          c.style.opacity = rel > 2 ? "0" : "1";
        }
        c.inert = rel !== 0; // only the top card can be focused or read as active
        c.setAttribute("aria-hidden", String(rel !== 0));
      });
      counter.textContent = `${index + 1} of ${n}`;
      prev.disabled = index === 0;
      next.disabled = index === n - 1;
      hint.textContent = index === n - 1 ? "That’s the last card. Go back with the left arrow." : "Swipe or drag the top card, or use the arrows.";
      // a button that just became disabled would drop keyboard focus, so hand it to the other one
      const a = document.activeElement;
      if (a && a.disabled && host.contains(a)) (a === next ? prev : next).focus();
    }

    function go(dir, exitDir) {
      const target = index + dir;
      if (target < 0 || target > n - 1) return false;
      if (dir > 0) cards[index].dataset.exit = String(exitDir || -1);
      index = target;
      apply();
      return true;
    }

    // Drag / swipe the top card (vertical scrolling still works: touch-action: pan-y).
    let startX = null, dx = 0, moved = false, suppressClick = false, active = null;
    stage.addEventListener("pointerdown", (e) => {
      if (n < 2 || e.button) return;
      const top = cards[index];
      if (!top.contains(e.target)) return;
      active = top; startX = e.clientX; dx = 0; moved = false;
    });
    stage.addEventListener("pointermove", (e) => {
      if (startX === null) return;
      dx = e.clientX - startX;
      if (!moved && Math.abs(dx) > 6) {
        moved = true;
        active.style.transition = "none";
        active.setPointerCapture(e.pointerId); // only capture once it's a real drag, so taps on links still work
        active.classList.add("is-dragging");
      }
      if (moved) {
        // at the last card there is nothing to reveal, so the drag resists
        const resist = index === n - 1 ? 0.25 : 1;
        active.style.transform = `translateX(${dx * resist}px) rotate(${(dx * resist) / 25}deg)`;
      }
    });
    const release = () => {
      if (startX === null) return;
      const card = active;
      startX = null; active = null;
      suppressClick = moved;
      if (!moved) return;
      card.classList.remove("is-dragging");
      card.style.transition = "";
      if (Math.abs(dx) > 90 && go(1, dx > 0 ? 1 : -1)) return;
      card.style.transform = "none"; // short drag, or already on the last card: spring back
    };
    stage.addEventListener("pointerup", release);
    stage.addEventListener("pointercancel", release);
    stage.addEventListener("click", (e) => {
      if (suppressClick) { e.preventDefault(); e.stopPropagation(); suppressClick = false; }
    }, true);

    host.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
    });

    apply();
  }

  async function renderBuilding() {
    const activity = await loadActivity();
    makeDeck(document.getElementById("now-deck"), withActivity(S.building, activity), "Projects and open source");
  }

  /* ---------- Copy email ---------- */
  function initCopy() {
    const btn = document.getElementById("copy-email");
    const status = document.getElementById("copy-status");
    let t;
    btn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(S.email);
        status.textContent = "Copied!";
      } catch {
        status.textContent = "Couldn't copy — select the address above.";
      }
      clearTimeout(t);
      t = setTimeout(() => (status.textContent = ""), 2500);
    });
  }

  /* ---------- Dev-only dark mode switch ---------- */
  function initDevThemeSwitch() {
    if (!window.__DEV__) return; // never rendered for visitors
    const root = document.documentElement;
    const meta = document.querySelector('meta[name="theme-color"]');
    const isDark = () => root.getAttribute("data-theme") === "dark";
    const btn = el("button", { class: "dev-switch", type: "button", role: "switch", "aria-label": "Dark mode (dev only)", "aria-checked": String(isDark()) },
      el("span", {}, "Dark"), el("span", { class: "dev-switch-track", "aria-hidden": "true" }));
    const sync = () => {
      btn.setAttribute("aria-checked", String(isDark()));
      if (meta) meta.content = isDark() ? "#151524" : "#fbfbf8";
    };
    btn.addEventListener("click", () => {
      if (isDark()) { root.removeAttribute("data-theme"); localStorage.setItem("theme", "light"); }
      else { root.setAttribute("data-theme", "dark"); localStorage.setItem("theme", "dark"); }
      sync();
    });
    document.body.append(btn);
    sync();
  }

  applySiteValues();
  initNav();
  renderProofPoints();
  renderBuilding();
  renderProjects();
  renderExperience();
  initCopy();
  initDevThemeSwitch();
})();
