/* Overview: follow-ups, each teacher's workload, the termly summary and recent changes. */
(function () {
  "use strict";

  const RG = window.RG;
  const { h } = RG;

  let termName = ""; // the term chosen for the summary; blank means this one
  let changes = null; // recent changes, fetched for Admins
  let fetching = false;

  const school = (urn) => RG.byUrn.get(urn);
  const teacherOf = (urn) => RG.details(urn).teacher || "";
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  const link = (urn, select) => h("button", { type: "button", class: "link", onclick: () => select(urn) },
    school(urn) ? school(urn).name : `URN ${urn}`);

  const section = (title, cls, ...body) => h("section", { class: `block ${cls || ""}` }, h("h3", null, title), body);

  const grid = (heads, rows) => h("div", { class: "grid-scroll" }, h("table", { class: "grid" },
    h("thead", null, h("tr", null, heads.map(([label, num]) => h("th", { scope: "col", class: num ? "num" : null }, label)))),
    h("tbody", null, rows.map((cells) => h("tr", null, cells.map((c, i) => h("td", { class: heads[i][1] ? "num" : null }, c)))))));

  function followUps(select) {
    const soon = new Date();
    soon.setDate(soon.getDate() + 14);
    const list = RG.openFollowUps().filter((v) => v.followUp <= RG.isoDay(soon));
    return section("Follow-ups due in the next two weeks", "no-print",
      list.length
        ? grid([["Due"], ["School"], ["About"], ["Teacher"], [""]], list.map((v) => [
          h("span", { class: v.followUp <= RG.isoDay() ? "due-now" : null }, RG.niceDay(v.followUp)),
          link(v.urn, select),
          v.summary || v.kind,
          teacherOf(v.urn) || v.by,
          RG.can("edit") && h("button", { type: "button", class: "btn btn-small", onclick: () => RG.saveVisit(Object.assign({}, v, { done: true })) }, "Done"),
        ]))
        : h("p", { class: "muted" }, "Nothing due."));
  }

  function workload(term, show) {
    const names = [...RG.teacherNames(), ""];
    const rows = names.map((name) => {
      const schools = RG.data.schools.filter((s) => teacherOf(s.urn) === name);
      const contacts = RG.visits().filter((v) => v.date >= term.from && v.date <= term.to && schools.some((s) => s.urn === v.urn));
      return [
        name ? h("button", { type: "button", class: "link", onclick: () => show(name) }, name) : h("span", { class: "muted" }, "Not allocated"),
        schools.length,
        schools.reduce((sum, s) => sum + s.pupils, 0).toLocaleString("en-GB"),
        schools.length ? (schools.reduce((sum, s) => sum + s.miles, 0) / schools.length).toFixed(1) : "—",
        contacts.length,
        name ? schools.filter((s) => !RG.contacted(s.urn, term)).length : "—",
        schools.filter((s) => RG.needsCheck(s.urn)).length,
      ];
    });
    return section("Workload by teacher", "",
      grid([["Teacher"], ["Schools", true], ["Pupils", true], ["Avg. miles", true], ["Contacts", true], ["Not contacted", true], ["To check", true]], rows));
  }

  function summary(term, select) {
    const inTerm = RG.visits().filter((v) => v.date >= term.from && v.date <= term.to)
      .sort((a, b) => a.date.localeCompare(b.date));
    const allocated = RG.data.schools.filter((s) => teacherOf(s.urn));
    const reached = allocated.filter((s) => RG.contacted(s.urn, term));
    const missed = allocated.filter((s) => !RG.contacted(s.urn, term));
    const kinds = [...new Set(inTerm.map((v) => v.kind))].map((k) => `${inTerm.filter((v) => v.kind === k).length} × ${k.toLowerCase()}`);

    return section(`Summary: ${term.name}`, "summary",
      h("p", { class: "lead" },
        `${plural(inTerm.length, "contact")} logged`, kinds.length ? ` (${kinds.join(", ")})` : "", ". ",
        allocated.length
          ? `${reached.length} of ${plural(allocated.length, "allocated school")} reached.`
          : "No schools are allocated yet."),
      missed.length > 0 && h("div", null,
        h("h4", null, `Allocated schools with no contact (${missed.length})`),
        h("ul", { class: "columns" }, missed.map((s) => h("li", null, `${s.name}, ${teacherOf(s.urn)}`)))),
      inTerm.length > 0 && h("div", null,
        h("h4", null, "What happened"),
        grid([["Date"], ["School"], ["Type"], ["By"], ["Notes"]], inTerm.map((v) => [
          RG.niceDay(v.date), link(v.urn, select), v.kind, v.by, v.summary,
        ]))));
  }

  /* ---------- recent changes (Admin) ---------- */

  const LABELS = { teacher: "teacher", senco: "SENCo", senco_email: "email", senco_phone: "phone", notes: "notes", extra: "spreadsheet columns", role: "role", active: "can sign in", name: "name", follow_up_done: "follow-up", summary: "notes", happened_on: "date", kind: "type", follow_up_on: "follow-up date", checked_at: "checked" };

  function describe(c) {
    const data = c.after || c.before || {};
    const fields = c.action === "changed"
      ? Object.keys(LABELS).filter((k) => JSON.stringify(c.before[k]) !== JSON.stringify(c.after[k])).map((k) => LABELS[k])
      : [];
    const where = school(c.ref) ? school(c.ref).name : c.ref;
    const what = {
      school_details: `Details ${c.action}`,
      visits: `${data.kind || "Contact"} ${c.action === "added" ? "logged" : c.action}`,
      profiles: `Account ${c.action}`,
      invites: `Invite ${c.action === "removed" ? "used or cancelled" : c.action === "added" ? "created" : "renewed"}`,
    }[c.area] || c.action;
    return `${what}: ${where}${fields.length ? ` (${fields.join(", ")})` : ""}`;
  }

  const canRestore = (c) => (c.area === "school_details" && c.action === "changed") || (c.area === "visits" && c.action !== "added");

  function recent(redraw) {
    if (changes === null && !fetching) {
      fetching = true;
      RG.online.history().then((list) => { changes = list; }, (err) => { changes = []; RG.toast(err.message); })
        .then(() => { fetching = false; redraw(); });
    }
    const row = (c) => {
      let sure = false;
      return [
        new Date(c.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }),
        c.actor || "—",
        describe(c),
        canRestore(c) && h("button", {
          type: "button", class: "btn btn-small",
          onclick: (event) => {
            if (!sure) { sure = true; event.target.textContent = "Confirm"; return; }
            RG.online.restore(c.id)
              .then(() => { RG.toast("Put back."); changes = null; return RG.refresh({ force: true }); })
              .then(redraw, (err) => RG.toast(err.message));
          },
        }, "Put back"),
      ];
    };
    return section("Recent changes", "no-print",
      changes === null ? h("p", { class: "muted" }, "Loading…")
        : changes.length ? grid([["When"], ["Who"], ["What"], [""]], changes.map(row))
          : h("p", { class: "muted" }, "No changes yet."));
  }

  function render(box, { select, show, redraw }) {
    const terms = RG.recentTerms();
    const term = terms.find((t) => t.name === termName) || terms[0];
    const top = box.scrollTop;
    box.replaceChildren(
      h("header", { class: "overview-head" },
        h("h2", null, "Overview"),
        h("label", { class: "select no-print" }, h("span", null, "Term"),
          h("select", { onchange: (e) => { termName = e.target.value; redraw(); } },
            terms.map((t) => h("option", { value: t.name, selected: t.name === term.name }, t.name)))),
        h("button", { type: "button", class: "btn no-print", onclick: () => window.print() }, "Print or save as PDF")),
      followUps(select),
      summary(term, select),
      workload(term, show),
      RG.online_mode && RG.can("people") && recent(redraw));
    box.scrollTop = top;
  }

  RG.overview = { render, reload: () => { changes = null; } };
})();
