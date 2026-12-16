/* The log of visits, calls and follow-ups on each school. */
(function () {
  "use strict";

  const RG = window.RG;
  const { h } = RG;
  const KINDS = ["Visit", "Call", "Email", "Meeting", "Training"];

  let open = null; // { urn, visit, node }: the one form being filled in

  function form(urn, visit, done) {
    const date = h("input", { type: "date", name: "date", required: true, max: RG.isoDay(), value: visit ? visit.date : RG.isoDay() });
    const kind = h("select", { name: "kind" }, KINDS.map((k) => h("option", { value: k, selected: visit && visit.kind === k }, k)));
    const summary = h("textarea", { name: "summary", rows: 3, maxlength: 2000, value: (visit && visit.summary) || "", placeholder: "What was discussed. No pupil names or pupil information" });
    const followUp = h("input", { type: "date", name: "followUp", value: (visit && visit.followUp) || "" });
    const submit = h("button", { type: "submit", class: "btn btn-small btn-primary" }, "Save");
    const field = (label, control) => h("label", { class: "field" }, h("span", null, label), control);

    return h("form", {
      class: "visit-form",
      onsubmit: async (event) => {
        event.preventDefault();
        submit.disabled = true;
        const entry = Object.assign({}, visit, {
          urn, date: date.value, kind: kind.value, summary: summary.value.trim(), followUp: followUp.value,
          done: visit ? visit.done && visit.followUp === followUp.value : false,
        });
        if (!entry.id && RG.user) Object.assign(entry, { by: RG.user.name, mine: true });
        // Closed first so the fresh list from the server is allowed to draw.
        const held = open;
        open = null;
        if (await RG.saveVisit(entry)) RG.toast("Logged.");
        else open = held;
        done();
      },
    },
      h("div", { class: "pair" }, field("Date", date), field("Type", kind)),
      field("Notes", summary),
      field("Follow up by (optional)", followUp),
      h("div", { class: "form-actions" },
        h("button", { type: "button", class: "btn btn-small", onclick: () => { open = null; done(); } }, "Cancel"),
        submit));
  }

  function followUpLine(v) {
    if (!v.followUp) return null;
    if (v.done) return h("p", { class: "follow done" }, `Followed up (was due ${RG.niceDay(v.followUp)})`);
    const late = v.followUp <= RG.isoDay();
    return h("p", { class: late ? "follow due-now" : "follow" },
      `Follow up by ${RG.niceDay(v.followUp)}`,
      RG.can("edit") && h("button", { type: "button", class: "btn btn-small", onclick: () => RG.saveVisit(Object.assign({}, v, { done: true })) }, "Done"));
  }

  function entry(v, redraw) {
    const canChange = RG.can("allocate") || (RG.can("edit") && v.mine);
    let sure = false;
    return h("li", null,
      h("p", { class: "visit-head" }, h("strong", null, `${v.kind} · ${RG.niceDay(v.date, true)}`), v.by && h("span", null, v.by)),
      v.summary && h("p", { class: "notes" }, v.summary),
      followUpLine(v),
      canChange && h("p", { class: "visit-tools" },
        h("button", { type: "button", class: "link", onclick: () => { open = { urn: v.urn, visit: v }; redraw(); } }, "Edit"),
        h("button", {
          type: "button", class: "link",
          onclick: (event) => {
            if (sure) return RG.removeVisit(v.id);
            sure = true;
            event.target.textContent = "Confirm delete";
          },
        }, "Delete")));
  }

  function card(school, redraw) {
    const list = RG.visitsFor(school.urn);
    const mine = open && open.urn === school.urn ? open : null;
    // Keep the same form on screen through redraws, so nothing typed is lost.
    if (mine && !mine.node) mine.node = form(school.urn, mine.visit, redraw);
    return h("section", { class: "card" },
      h("div", { class: "card-head" },
        h("h3", null, "Visits and contact"),
        RG.can("edit") && !mine && h("button", { type: "button", class: "btn btn-small", onclick: () => { open = { urn: school.urn }; redraw(); } }, "Log contact")),
      mine && mine.node,
      list.length
        ? h("ul", { class: "visits" }, list.map((v) => entry(v, redraw)))
        : !mine && h("p", { class: "muted small" }, "Nothing logged yet."));
  }

  RG.visitsUI = {
    card,
    isOpen: () => Boolean(open),
    close: () => { open = null; },
  };
})();
