/* Search, filters, list, table and the school panel. */
(function () {
  "use strict";

  const RG = window.RG;
  const { h, fold } = RG;
  const $ = (id) => document.getElementById(id);

  const state = {
    query: "", teacher: "", sort: "name", send: false, noSenco: false, mine: false, quiet: false, stale: false,
    selected: null, editing: false, editForm: null, view: "map",
    table: { key: "name", dir: 1 },
  };
  const NONE = "__none__";

  /* ---------- filtering ---------- */

  function haystack(s) {
    const d = RG.details(s.urn);
    return fold([s.name, s.place, s.address, s.postcode, s.postcode.replace(" ", ""), s.head, s.trust,
      d.teacher, d.senco, d.sencoEmail].join(" "));
  }

  const hasSend = (s) => Boolean(s.send.type);

  function filtered() {
    const words = fold(state.query).split(" ").filter(Boolean);
    const list = RG.data.schools.filter((s) => {
      const d = RG.details(s.urn);
      if (state.teacher === NONE && d.teacher) return false;
      if (state.teacher && state.teacher !== NONE && d.teacher !== state.teacher) return false;
      if (state.send && !hasSend(s)) return false;
      if (state.noSenco && d.sencoEmail) return false;
      if (state.mine && !RG.isMine(s.urn)) return false;
      if (state.quiet && RG.contacted(s.urn)) return false;
      if (state.stale && !RG.needsCheck(s.urn)) return false;
      if (!words.length) return true;
      const text = haystack(s);
      return words.every((w) => text.includes(w));
    });
    const sorters = {
      name: (a, b) => a.name.localeCompare(b.name),
      distance: (a, b) => a.miles - b.miles,
      pupils: (a, b) => b.pupils - a.pupils,
    };
    list.sort(sorters[state.sort]);
    // While searching by name, names that start with the words come first.
    if (words.length && state.sort === "name") {
      const starts = (s) => (fold(s.name).startsWith(words.join(" ")) ? 0 : 1);
      list.sort((a, b) => starts(a) - starts(b));
    }
    return list;
  }

  /* ---------- list ---------- */

  function renderList(list, enter) {
    $("results").classList.toggle("enter", enter);
    $("count").textContent = list.length === RG.data.schools.length
      ? `${list.length} primary schools`
      : `${list.length} of ${RG.data.schools.length} schools`;

    if (!list.length) {
      $("results").replaceChildren(h("li", { class: "empty" },
        "No schools match. ",
        h("button", { type: "button", class: "link", onclick: clearFilters }, "Clear search and filters")));
      return;
    }
    $("results").replaceChildren(...list.map((s, i) => {
      const d = RG.details(s.urn);
      const meta = state.sort === "distance" ? `${s.place} · ${s.miles.toFixed(1)} miles` : s.place;
      return h("li", { style: { "--i": Math.min(i, 14) } },
        h("button", {
          type: "button", class: "result", "data-urn": s.urn,
          "aria-current": state.selected === s.urn ? "true" : null,
          onclick: () => select(s.urn),
        },
          h("span", { class: "result-name" }, s.name),
          h("span", { class: "result-meta" }, meta),
          h("span", { class: "result-pupils" }, h("b", null, s.pupils), " pupils"),
          h("span", { class: "result-teacher" }, RG.teacherBadge(d.teacher),
            RG.needsCheck(s.urn) && h("span", { class: "flag" }, "Check details"),
            RG.openFollowUps().some((v) => v.urn === s.urn && v.followUp <= RG.isoDay()) && h("span", { class: "flag due" }, "Follow-up due"))));
    }));
  }

  /* ---------- table ---------- */

  const COLUMNS = [
    { key: "name", label: "School", value: (s) => s.name },
    { key: "place", label: "Town or village", value: (s) => s.place },
    { key: "pupils", label: "Pupils", value: (s) => s.pupils, numeric: true },
    { key: "teacher", label: "Outreach teacher", value: (s) => RG.details(s.urn).teacher || "" },
    { key: "senco", label: "SENCo", value: (s) => RG.details(s.urn).senco || "" },
    { key: "sencoEmail", label: "SENCo email", value: (s) => RG.details(s.urn).sencoEmail || "" },
    { key: "last", label: "Last contact", value: (s) => (RG.visitsFor(s.urn)[0] || {}).date || "", show: (v) => RG.niceDay(v, true), nowrap: true },
    { key: "phone", label: "School phone", value: (s) => s.phone, nowrap: true },
  ];

  function renderTable(list) {
    const { key, dir } = state.table;
    const column = COLUMNS.find((c) => c.key === key);
    const rows = [...list].sort((a, b) => {
      const x = column.value(a);
      const y = column.value(b);
      if (column.numeric) return (x - y) * dir;
      if (!x || !y) return x ? -1 : y ? 1 : 0; // blanks always last
      return x.localeCompare(y) * dir;
    });

    $("table-head").replaceChildren(...COLUMNS.map((c) => h("th", {
      scope: "col", class: c.numeric ? "num" : null,
      "aria-sort": c.key === key ? (dir > 0 ? "ascending" : "descending") : null,
    }, h("button", {
      type: "button",
      onclick: () => {
        state.table = { key: c.key, dir: c.key === key ? -dir : c.numeric ? -1 : 1 };
        renderTable(list);
      },
    }, c.label, h("span", { "aria-hidden": "true" }, c.key === key ? (dir > 0 ? " ↑" : " ↓") : "")))));

    $("table-body").replaceChildren(...rows.map((s, i) => h("tr", {
      style: { "--i": Math.min(i, 18) },
      class: state.selected === s.urn ? "selected" : null,
      onclick: () => select(s.urn),
    }, COLUMNS.map((c) => {
      const value = c.value(s);
      if (c.key === "name") return h("th", { scope: "row" }, h("button", { type: "button", class: "link" }, value));
      if (c.key === "teacher") return h("td", null, RG.teacherBadge(value));
      return h("td", { class: c.numeric ? "num" : c.nowrap ? "nowrap" : null }, value ? (c.show ? c.show(value) : value) : h("span", { class: "muted" }, "—"));
    }))));
  }

  /* ---------- school panel ---------- */

  const isEmail = (value) => /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(value);

  function copyButton(value, what) {
    return h("button", {
      type: "button", class: "copy", "aria-label": `Copy ${what}`,
      onclick: () => navigator.clipboard.writeText(value).then(
        () => RG.toast(`Copied ${what}.`),
        () => RG.toast("Couldn't copy. Select the text and copy it instead.")),
    }, "Copy");
  }

  const missing = () => h("span", { class: "muted" }, "Not added yet");

  function row(label, ...value) {
    return h("div", { class: "row" }, h("dt", null, label), h("dd", null, value));
  }

  const external = (href, label) => h("a", { href, target: "_blank", rel: "noopener noreferrer" }, label);

  function outreachCard(s) {
    const d = RG.details(s.urn);
    return h("section", { class: "card card-outreach" },
      h("div", { class: "card-head" },
        h("h3", null, "Outreach"),
        RG.can("edit") && h("button", { type: "button", class: "btn btn-small", onclick: () => { state.editing = true; renderPanel(); } },
          Object.keys(d).length ? "Edit" : "Add details")),
      h("dl", null,
        row("Outreach teacher", RG.teacherBadge(d.teacher)),
        row("SENCo", d.senco || missing()),
        row("Email", d.sencoEmail
          ? [isEmail(d.sencoEmail) ? h("a", { href: `mailto:${d.sencoEmail}` }, d.sencoEmail) : d.sencoEmail, copyButton(d.sencoEmail, "email")]
          : missing()),
        d.sencoPhone && row("Phone", h("a", { href: `tel:${d.sencoPhone.replace(/[^\d+]/g, "")}` }, d.sencoPhone)),
        d.notes && row("Notes", h("span", { class: "notes" }, d.notes))),
      (d.senco || d.sencoEmail || d.sencoPhone) && h("p", { class: RG.needsCheck(s.urn) ? "checked stale" : "checked" },
        h("span", null, RG.needsCheck(s.urn)
          ? "SENCo details not checked this school year"
          : `SENCo details checked ${RG.niceDay(d.checkedAt, true)}${d.checkedBy ? ` by ${d.checkedBy}` : ""}`),
        RG.can("edit") && h("button", {
          type: "button", class: "btn btn-small",
          onclick: () => RG.confirmDetails(s.urn).then((ok) => { if (ok) RG.toast("Marked as still correct."); }),
        }, "Still correct")),
      d.updatedBy && h("p", { class: "updated" },
        `Last updated by ${d.updatedBy}, ${new Date(d.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`));
  }

  function editCard(s) {
    const d = RG.details(s.urn);
    const field = (f) => {
      const id = `edit-${f.key}`;
      const locked = f.key === "teacher" && !RG.can("allocate"); // left out of what gets saved
      const control = f.key === "notes"
        ? h("textarea", { id, name: f.key, rows: 4, value: d[f.key] || "", placeholder: "No pupil names or pupil information" })
        : h("input", {
          id, name: f.key, value: d[f.key] || "", autocomplete: "off", disabled: locked,
          title: locked ? "Only an Admin can change who is allocated" : null,
          type: f.key === "sencoEmail" ? "email" : f.key === "sencoPhone" ? "tel" : "text",
          list: f.key === "teacher" ? "teacher-names" : null,
        });
      return h("div", { class: "field" }, h("label", { for: id }, f.label), control);
    };
    return h("form", {
      class: "card card-outreach",
      onsubmit: (event) => {
        event.preventDefault();
        const values = {};
        new FormData(event.target).forEach((value, key) => { values[key] = value.trim(); });
        RG.assign(s.urn, values);
        state.editing = false;
        RG.persist().then((ok) => { if (ok) RG.toast("Saved."); });
      },
    },
      h("div", { class: "card-head" }, h("h3", null, "Edit outreach details")),
      RG.FIELDS.map(field),
      h("div", { class: "form-actions" },
        h("button", { type: "button", class: "btn", onclick: () => { state.editing = false; renderPanel(); } }, "Cancel"),
        h("button", { type: "submit", class: "btn btn-primary" }, "Save")));
  }

  /** Keep one edit form through redraws, so nothing typed is lost. */
  function heldEditCard(s) {
    if (!state.editForm || state.editForm.urn !== s.urn) state.editForm = { urn: s.urn, node: editCard(s) };
    return state.editForm.node;
  }

  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

  /** Run the headline figures up to their value when a school is first opened. */
  function countUp(nodes) {
    if (calm.matches) return;
    nodes.forEach((node) => {
      const final = node.textContent;
      const match = /^([\d.]+)(%?)$/.exec(final);
      if (!match) return;
      const places = (match[1].split(".")[1] || "").length;
      const start = performance.now();
      const step = (now) => {
        const t = Math.max(0, Math.min(1, (now - start) / 550));
        node.textContent = t < 1 ? (Number(match[1]) * (1 - (1 - t) ** 3)).toFixed(places) + match[2] : final;
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  function renderPanel() {
    if (!state.editing) state.editForm = null;
    const panel = $("panel");
    const s = RG.byUrn.get(state.selected);
    if (!s) { panel.hidden = true; delete panel.dataset.urn; return; }
    const fresh = panel.dataset.urn !== s.urn; // only animate when a different school opens

    const d = RG.details(s.urn);
    const scroll = fresh ? 0 : panel.scrollTop;
    const origin = `${s.nearestSite.lat},${s.nearestSite.lon}`;
    // Google Maps directions: from wherever you are, or from the nearest Rowan Gate site.
    const toSchool = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${s.name}, ${s.postcode}`)}`;
    const fromSite = `${toSchool}&origin=${origin}`;
    const tags = [s.academy ? "Academy" : "Council maintained", s.religion, s.nursery && "Nursery class", s.send.type].filter(Boolean);
    const extra = Object.entries(d.extra || {});

    const sections = [
      h("header", null,
        h("button", { type: "button", class: "close", "aria-label": "Close school details", onclick: () => select(null) }, "×"),
        h("h2", { tabindex: "-1" }, s.name),
        h("p", null, `${s.place} · Ages ${s.ages}`),
        h("ul", { class: "tags" }, tags.map((t) => h("li", { class: t === s.send.type ? "tag-send" : null }, t))),
        h("button", {
          type: "button", class: "btn btn-small visit-day", "aria-pressed": String(RG.tools.visitDay.has(s.urn)),
          onclick: () => RG.tools.visitDay.toggle(s.urn),
        }, RG.tools.visitDay.has(s.urn) ? "On the visit day ✓" : "Add to visit day")),
      h("div", { class: "stats" },
        h("div", null, h("span", null, "Pupils"), h("strong", null, s.pupils), h("small", null, s.capacity ? `of ${s.capacity} places` : "")),
        h("div", null, h("span", null, "Free meals"), h("strong", null, s.fsm === null ? "—" : `${Math.round(s.fsm)}%`), h("small", null, "eligible")),
        h("div", null, h("span", null, "Distance"), h("strong", null, s.miles.toFixed(1)), h("small", null, `miles direct from ${s.nearestSite.name}`))),
      state.editing ? heldEditCard(s) : outreachCard(s),
      RG.visitsUI.card(s, renderPanel),
      extra.length > 0 && h("section", { class: "card" },
        h("div", { class: "card-head" }, h("h3", null, "From your spreadsheet")),
        h("dl", null, extra.map(([k, v]) => row(k, v)))),
      h("section", { class: "card" },
        h("div", { class: "card-head" }, h("h3", null, "School")),
        h("dl", null,
          row("Head teacher", s.head || "—"),
          row("Phone", s.phone ? h("a", { href: `tel:${s.phone.replace(/\s/g, "")}` }, s.phone) : "—"),
          s.website && row("Website", external(s.website, s.website.replace(/^https?:\/\/(www\.)?/i, ""))),
          row("Address", h("span", null, s.address), copyButton(s.address, "address"),
            h("span", { class: "directions" },
              h("a", { class: "btn btn-small", href: toSchool, target: "_blank", rel: "noopener noreferrer" }, "Get directions"),
              external(fromSite, `or from ${s.nearestSite.name}`))))),
      (s.send.type || s.send.needs.length > 0) && h("section", { class: "card" },
        h("div", { class: "card-head" }, h("h3", null, "SEND provision")),
        h("dl", null,
          s.send.type && row("Type", s.send.type),
          s.send.unitOnRoll && row("In SEN unit", `${s.send.unitOnRoll} pupils`),
          s.send.resourcedOnRoll && row("In resource base", `${s.send.resourcedOnRoll} pupils`),
          s.send.needs.length > 0 && row("Needs supported", s.send.needs.join(", ")))),
      h("section", { class: "card" },
        h("div", { class: "card-head" }, h("h3", null, "More")),
        h("dl", null,
          row("Type", s.type),
          s.trust && row("Trust", s.trust),
          row("Ward", s.ward),
          row("URN", s.urn),
          row("Records",
            external(`https://get-information-schools.service.gov.uk/Establishments/Establishment/Details/${s.urn}`, "DfE record"),
            " · ",
            external(`https://reports.ofsted.gov.uk/search?q=${s.urn}`, "Ofsted")))),
    ];
    const content = sections.filter(Boolean);
    content.forEach((node, i) => node.style.setProperty("--i", i));
    panel.classList.toggle("fresh", fresh);
    panel.replaceChildren(...content);

    panel.dataset.urn = s.urn;
    panel.hidden = false;
    panel.scrollTop = scroll;
    if (fresh) countUp(panel.querySelectorAll(".stats strong"));
  }

  /* ---------- wiring ---------- */

  function renderTeacherControls() {
    const names = RG.teacherNames();
    if (state.teacher && state.teacher !== NONE && !names.includes(state.teacher)) state.teacher = "";
    const count = (name) => RG.data.schools.filter((s) => (RG.details(s.urn).teacher || "") === name).length;

    $("teacher-filter").replaceChildren(
      h("option", { value: "" }, "Everyone"),
      h("option", { value: NONE }, `Not allocated (${count("")})`),
      ...names.map((n) => h("option", { value: n }, `${n} (${count(n)})`)));
    $("teacher-filter").value = state.teacher;
    $("teacher-names").replaceChildren(...[...new Set([...names, ...RG.staff])].map((n) => h("option", { value: n })));

    const entry = (value, label, swatch, total) => h("button", {
      type: "button", "aria-pressed": String(state.teacher === value),
      onclick: () => { state.teacher = state.teacher === value ? "" : value; render({ enter: true }); },
    }, swatch, h("span", null, label), h("b", null, total));

    $("legend").replaceChildren(
      ...names.map((n) => entry(n, n, h("i", { class: "swatch", style: { "--teacher": RG.teacherColour(n) } }, RG.initials(n)), count(n))),
      entry(NONE, "Not allocated", h("i", { class: "swatch none" }), count("")),
      h("p", null, h("img", { src: "brand/app-site.svg", alt: "" }), "Rowan Gate sites"));
  }

  /** enter: animate the list in, for filter and view changes (not for every keystroke). */
  function render({ enter = false } = {}) {
    const list = filtered();
    renderTeacherControls();
    renderList(list, enter);
    if (state.view === "table") {
      $("table-view").classList.toggle("enter", enter);
      renderTable(list);
    }
    if (state.view === "overview") {
      RG.overview.render($("overview-view"), {
        select,
        show: (teacher) => { state.teacher = teacher; setView("table"); },
        redraw: () => render(),
      });
    }
    RG.map.update(new Set(list.map((s) => s.urn)), state.selected);
    renderPanel();
    renderShortcuts(list);
  }

  /** The due-follow-ups button, the quick filters that depend on who you are, and the visit day. */
  function renderShortcuts(list) {
    const due = RG.openFollowUps().filter((v) => v.followUp <= RG.isoDay() && (!RG.data.schools.some((s) => RG.isMine(s.urn)) || RG.isMine(v.urn)));
    $("due").hidden = !due.length;
    $("due").textContent = `${due.length} follow-up${due.length === 1 ? "" : "s"} due`;
    $("chip-mine").hidden = !state.mine && !RG.data.schools.some((s) => RG.isMine(s.urn));
    const toCheck = RG.data.schools.filter((s) => RG.needsCheck(s.urn)).length;
    $("chip-stale").hidden = !state.stale && !toCheck;
    $("chip-stale").textContent = `Details to check (${toCheck})`;
    $("email-btn").hidden = !list.length || !RG.can("export");
    $("email-btn").onclick = () => RG.tools.email(list);
    RG.tools.visitDay.draw();
  }

  function select(urn) {
    if (urn !== state.selected) RG.visitsUI.close();
    state.selected = urn;
    state.editing = false;
    render();
    if (urn) {
      if (state.view === "map") RG.map.focus(urn);
      $("panel").querySelector("h2").focus({ preventScroll: true });
      const item = document.querySelector(`.result[data-urn="${urn}"]`);
      if (item) item.scrollIntoView({ block: "nearest" });
      history.replaceState(null, "", `#school-${urn}`);
    } else {
      history.replaceState(null, "", location.pathname + location.search);
    }
  }

  const CHIPS = [["chip-mine", "mine"], ["chip-quiet", "quiet"], ["chip-stale", "stale"], ["chip-send", "send"], ["chip-nosenco", "noSenco"]];
  const drawChips = () => CHIPS.forEach(([id, key]) => $(id).setAttribute("aria-pressed", String(state[key])));

  function clearFilters() {
    Object.assign(state, { query: "", teacher: "", send: false, noSenco: false, mine: false, quiet: false, stale: false });
    $("search").value = "";
    drawChips();
    render({ enter: true });
  }

  function setView(view) {
    state.view = view;
    document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === view)));
    $("map-view").hidden = view !== "map";
    $("table-view").hidden = view !== "table";
    $("overview-view").hidden = view !== "overview";
    if (view === "overview") RG.overview.reload();
    render({ enter: true });
    if (view === "map") {
      RG.map.resize();
      if (state.selected) RG.map.focus(state.selected);
    }
  }

  $("search").addEventListener("input", (e) => { state.query = e.target.value; render(); });
  $("search").addEventListener("keydown", (e) => {
    const first = document.querySelector(".result");
    if (e.key === "Enter" && first) select(first.dataset.urn);
    if (e.key === "ArrowDown" && first) { e.preventDefault(); first.focus(); }
  });
  $("results").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...document.querySelectorAll(".result")];
    const next = items.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : -1);
    if (next < 0) $("search").focus();
    else if (items[next]) items[next].focus();
  });
  $("teacher-filter").addEventListener("change", (e) => { state.teacher = e.target.value; render({ enter: true }); });
  $("sort").addEventListener("change", (e) => { state.sort = e.target.value; render({ enter: true }); });
  CHIPS.forEach(([id, key]) => {
    $(id).addEventListener("click", () => {
      state[key] = !state[key];
      drawChips();
      render({ enter: true });
    });
  });
  $("due").addEventListener("click", () => { select(null); setView("overview"); });
  RG.tools.visitDay.onChange(() => render());
  document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
  $("reset-view").addEventListener("click", () => RG.map.reset());

  /** Spreadsheet import is for Admins. */
  const importFile = (file) => (RG.can("import") ? RG.spreadsheet.open(file) : RG.toast("Only an Admin can import spreadsheets."));

  $("export-btn").addEventListener("click", () => RG.spreadsheet.download());
  $("import-btn").addEventListener("click", () => $("file-input").click());
  $("file-input").addEventListener("change", (e) => {
    if (e.target.files[0]) importFile(e.target.files[0]);
    e.target.value = "";
  });

  const carriesFile = (e) => [...e.dataTransfer.types].includes("Files");
  const canDrop = (e) => carriesFile(e) && RG.can("import");
  window.addEventListener("dragover", (e) => { if (carriesFile(e)) { e.preventDefault(); $("dropzone").hidden = !canDrop(e); } });
  window.addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("dropzone").hidden = true; });
  window.addEventListener("drop", (e) => {
    if (!carriesFile(e)) return;
    e.preventDefault();
    $("dropzone").hidden = true;
    if (e.dataTransfer.files[0]) importFile(e.dataTransfer.files[0]);
  });

  document.addEventListener("keydown", (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (e.key === "/" && !typing) { e.preventDefault(); $("search").focus(); }
    if (e.key === "Escape" && !$("import-dialog").open) {
      if (document.querySelector("dialog[open]")) return;
      if (RG.visitsUI.isOpen()) { RG.visitsUI.close(); renderPanel(); }
      else if (state.editing) { state.editing = false; renderPanel(); }
      else if (state.selected) select(null);
    }
  });

  const [day, month, year] = RG.data.census.split("-").map(Number);
  const census = new Date(year, month - 1, day).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  $("provenance").textContent = `School facts: DfE Get Information About Schools. Pupil numbers from the ${census} census.`;

  RG.app = {
    isEditing: () => state.editing || RG.visitsUI.isOpen(),
    /** Outreach teachers start on their own schools; then play the opening animations. */
    signedIn() {
      state.mine = RG.user.role === "teacher" && RG.data.schools.some((s) => RG.isMine(s.urn));
      drawChips();
      render({ enter: true });
      RG.map.sweep();
    },
  };
  RG.onChange(() => render());
  RG.map.init(select).then(() => {
    // only the pins: redrawing the list here would cut its entrance short
    RG.map.update(new Set(filtered().map((s) => s.urn)), state.selected);
    const linked = /^#school-(\d+)$/.exec(location.hash);
    if (linked && RG.byUrn.has(linked[1])) select(linked[1]);
  });
  render({ enter: true });
})();
