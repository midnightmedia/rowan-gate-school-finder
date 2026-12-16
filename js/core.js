/* Shared helpers, saved details and school lookups. */
(function () {
  "use strict";

  const data = window.SCHOOL_DATA;
  const STORE_KEY = "rg-outreach-v1";

  // Checked with a colour validator for normal vision. No set this size is safe for every
  // kind of colour blindness, so pins always carry the teacher's initials as well.
  const TEACHER_COLOURS = ["#2068c4", "#00826e", "#8f2bb0", "#c62f2f", "#8a6500"];
  const EXTRA_TEACHER_COLOUR = "#44505c";

  const FIELDS = [
    { key: "teacher", label: "Outreach teacher" },
    { key: "senco", label: "SENCo name" },
    { key: "sencoEmail", label: "SENCo email" },
    { key: "sencoPhone", label: "SENCo phone" },
    { key: "notes", label: "Notes" },
  ];

  /* ---------- saved details ---------- */

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY));
      if (saved && saved.schools) return { schools: saved.schools, colours: saved.colours || [], visits: saved.visits || [] };
    } catch (err) {
      console.warn("Saved details could not be read", err);
    }
    return { schools: {}, colours: [], visits: [] };
  }

  // With online saving switched on (js/config.js), nothing is kept in this browser.
  const online = Boolean(window.RG_CONFIG && window.RG_CONFIG.url && window.RG_CONFIG.key);
  let saved = online ? { schools: {}, colours: [], visits: [] } : load();
  const listeners = [];
  const changed = new Map(); // URN -> names of the fields edited since the last save

  // Colours belong to a teacher for good, so adding or filtering never repaints others.
  function giveColours() {
    const before = saved.colours.length;
    teacherNames().forEach((name) => {
      if (!saved.colours.includes(name)) saved.colours.push(name);
    });
    return saved.colours.length > before;
  }

  const notify = () => listeners.forEach((fn) => fn());

  function storeHere() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(saved));
      return true;
    } catch (err) {
      window.RG.toast("Couldn't save in this browser. Download Excel so nothing is lost.");
      return false;
    }
  }

  /** Save what has changed. Resolves to true once it is safely stored. */
  function persist(options = {}) {
    const newColours = giveColours();
    const changes = [...changed].map(([urn, keys]) => {
      const change = { urn };
      keys.forEach((key) => { change[key] = details(urn)[key] || (key === "extra" ? {} : ""); });
      return change;
    });
    if (!online && !options.bulk) {
      changes.filter((c) => "senco" in c || "sencoEmail" in c || "sencoPhone" in c)
        .forEach((c) => Object.assign(saved.schools[c.urn] || {}, { checkedAt: new Date().toISOString(), checkedBy: "" }));
    }
    changed.clear();
    notify();

    if (!online) return Promise.resolve(storeHere());
    return window.RG.online.save(changes, newColours ? saved.colours : null, options).then(() => true, (err) => {
      window.RG.toast(`Not saved: ${err.message}`);
      window.RG.revert(); // never show something that isn't stored
      window.RG.refresh();
      return false;
    });
  }

  /** Take over what the server holds. */
  function replace(next) {
    saved = next;
    giveColours();
    notify();
  }

  const mark = (urn, key) => (changed.get(urn) || changed.set(urn, new Set()).get(urn)).add(key);

  function details(urn) {
    return saved.schools[urn] || {};
  }

  /** Merge values for one school. Keys set to "" are removed. */
  function assign(urn, values) {
    const next = Object.assign({}, saved.schools[urn]);
    Object.entries(values).forEach(([key, value]) => {
      const merged = key === "extra" ? Object.assign({}, next.extra, value) : value;
      if (JSON.stringify(merged || "") !== JSON.stringify(next[key] || "")) mark(urn, key);
      if (key === "extra") {
        next.extra = Object.assign({}, next.extra, value);
        if (!Object.keys(next.extra).length) delete next.extra;
      } else if (value) {
        next[key] = value;
      } else {
        delete next[key];
      }
    });
    if (Object.keys(next).length) saved.schools[urn] = next;
    else delete saved.schools[urn];
  }

  const snapshot = () => JSON.stringify(saved);
  function restore(json) {
    const old = JSON.parse(json);
    new Set([...Object.keys(saved.schools), ...Object.keys(old.schools)]).forEach((urn) => {
      FIELDS.map((f) => f.key).concat("extra").forEach((key) => {
        const was = (old.schools[urn] || {})[key];
        if (JSON.stringify(was || "") !== JSON.stringify(details(urn)[key] || "")) mark(urn, key);
      });
    });
    saved = old;
    persist();
  }

  /* ---------- visits and checks ---------- */

  /** A change the server (or, without accounts, this browser) has to accept. Resolves to true if it did. */
  function commit(remote, local) {
    if (!online) {
      local();
      storeHere();
      notify();
      return Promise.resolve(true);
    }
    return remote().then(() => true, (err) => {
      window.RG.toast(`Not saved: ${err.message}`);
      return false;
    }).then((ok) => Promise.resolve(window.RG.refresh({ force: true })).then(() => ok));
  }

  const visits = () => saved.visits || [];
  const visitsFor = (urn) => visits().filter((v) => v.urn === urn)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);

  const saveVisit = (visit) => commit(
    () => (visit.id ? window.RG.online.updateVisit(visit) : window.RG.online.addVisit(visit)),
    () => {
      const list = (saved.visits = saved.visits || []);
      const at = list.findIndex((v) => v.id === visit.id);
      if (at >= 0) list[at] = visit;
      else list.push(Object.assign({ id: Date.now(), by: "", mine: true }, visit));
    });

  const removeVisit = (id) => commit(
    () => window.RG.online.removeVisit(id),
    () => { saved.visits = visits().filter((v) => v.id !== id); });

  const confirmDetails = (urn) => commit(
    () => window.RG.online.confirm(urn),
    () => Object.assign(saved.schools[urn] || {}, { checkedAt: new Date().toISOString(), checkedBy: "" }));

  /* ---------- dates, terms and what needs doing ---------- */

  const isoDay = (date = new Date()) => date.toLocaleDateString("en-CA"); // YYYY-MM-DD
  const niceDay = (value, year = false) => new Date(value.length === 10 ? `${value}T12:00:00` : value)
    .toLocaleDateString("en-GB", { day: "numeric", month: "short", year: year ? "numeric" : undefined });

  function termOf(date = new Date()) {
    const y = date.getFullYear();
    const m = date.getMonth();
    const term = (name, from, to) => ({ name: `${name} ${y}`, from: isoDay(from), to: isoDay(to) });
    if (m >= 8) return term("Autumn", new Date(y, 8, 1), new Date(y, 11, 31));
    if (m <= 2) return term("Spring", new Date(y, 0, 1), new Date(y, 2, 31));
    return term("Summer", new Date(y, 3, 1), new Date(y, 7, 31));
  }

  function recentTerms(count = 4) {
    const terms = [termOf()];
    while (terms.length < count) {
      const before = new Date(`${terms[terms.length - 1].from}T12:00:00`);
      before.setDate(before.getDate() - 1);
      terms.push(termOf(before));
    }
    return terms;
  }

  const contacted = (urn, term = termOf()) => visits().some((v) => v.urn === urn && v.date >= term.from && v.date <= term.to);

  /** Has SENCo details that nobody has confirmed since this school year began. */
  function needsCheck(urn) {
    const d = details(urn);
    if (!(d.senco || d.sencoEmail || d.sencoPhone)) return false;
    const now = new Date();
    const yearStart = new Date(now.getFullYear() - (now.getMonth() < 8 ? 1 : 0), 8, 1);
    return !d.checkedAt || new Date(d.checkedAt) < yearStart;
  }

  const openFollowUps = () => visits().filter((v) => v.followUp && !v.done)
    .sort((a, b) => a.followUp.localeCompare(b.followUp));

  /** Is this school allocated to the person signed in? */
  function isMine(urn) {
    const me = window.RG.user && window.RG.user.name;
    const teacher = details(urn).teacher;
    return Boolean(me && teacher && fold(me) === fold(teacher));
  }

  /* ---------- teachers ---------- */

  function teacherNames() {
    const names = new Set();
    data.schools.forEach((s) => {
      const t = details(s.urn).teacher;
      if (t) names.add(t);
    });
    return [...names].sort((a, b) => a.localeCompare(b));
  }

  function teacherColour(name) {
    const i = saved.colours.indexOf(name);
    return TEACHER_COLOURS[i] || EXTRA_TEACHER_COLOUR;
  }

  function initials(name) {
    const words = String(name || "").replace(/\b(mr|mrs|ms|miss|mx|dr)\b\.?/gi, "").trim().split(/\s+/).filter(Boolean);
    if (!words.length) return "";
    if (words.length === 1) return words[0].slice(0, 2);
    return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  }

  /* ---------- school facts ---------- */

  const OUTSIDE_POST_TOWNS = ["Northampton", "Peterborough", "Market Harborough"];

  // Village schools often have a post town miles away; name the village instead.
  function place(school) {
    if (!OUTSIDE_POST_TOWNS.includes(school.town)) return school.town;
    return school.name
      .replace(/\b(Church of England|C of E|CofE|CE|Endowed|Village|Primary|School|Academy)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim() || school.town;
  }

  function miles(a, b) {
    const rad = Math.PI / 180;
    const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
    return 3958.8 * 2 * Math.asin(Math.sqrt(h));
  }

  data.schools.forEach((s) => {
    s.place = place(s);
    const ranked = data.sites.map((site) => ({ site, miles: miles(site, s) })).sort((a, b) => a.miles - b.miles);
    s.nearestSite = ranked[0].site;
    s.miles = ranked[0].miles;
  });

  const byUrn = new Map(data.schools.map((s) => [s.urn, s]));

  function fold(value) {
    return String(value || "").toLowerCase().replace(/[’']/g, "").replace(/&/g, " and ").replace(/[^a-z0-9@.]+/g, " ").trim();
  }

  /* ---------- tiny DOM builder (text is never parsed as HTML) ---------- */

  function h(tag, attrs, ...children) {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([key, value]) => {
      if (value === null || value === undefined || value === false) return;
      if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (key === "style") Object.entries(value).forEach(([k, v]) => node.style.setProperty(k, v));
      else if (key === "value") node.value = value;
      else node.setAttribute(key, value === true ? "" : value);
    });
    children.flat(Infinity).forEach((child) => {
      if (child === null || child === undefined || child === false || child === "") return;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    });
    return node;
  }

  function teacherBadge(name) {
    if (!name) return h("span", { class: "badge-teacher none" }, "Not allocated");
    return h("span", { class: "badge-teacher" },
      h("span", { class: "avatar", style: { "--teacher": teacherColour(name) }, "aria-hidden": "true" }, initials(name)),
      name);
  }

  let toastTimer;
  function toast(message, action) {
    const box = document.getElementById("toast");
    box.replaceChildren(h("span", null, message));
    if (action) {
      box.append(h("button", { type: "button", onclick: () => { box.hidden = true; action.run(); } }, action.label));
    }
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.hidden = true; }, action ? 12000 : 3500);
  }

  // Make sure colours exist for anything saved before.
  giveColours();

  /** What the signed-in person may do. Without accounts, everything. The database enforces this too. */
  const PERMISSIONS = { edit: ["admin", "teacher"], allocate: ["admin"], import: ["admin"], export: ["admin", "teacher"], people: ["admin"] };
  const can = (what) => !online || PERMISSIONS[what].includes(window.RG.user && window.RG.user.role);

  window.RG = {
    data, byUrn, FIELDS, online_mode: online, can, staff: [],
    details, assign, persist, replace, snapshot, restore,
    visits, visitsFor, saveVisit, removeVisit, confirmDetails,
    isoDay, niceDay, termOf, recentTerms, contacted, needsCheck, openFollowUps, isMine,
    teacherNames, teacherColour, initials, teacherBadge,
    miles, fold, h, toast,
    onChange: (fn) => listeners.push(fn),
  };
})();
