/* Emailing several SENCos, and planning a day of visits. */
(function () {
  "use strict";

  const RG = window.RG;
  const { h } = RG;
  const $ = (id) => document.getElementById(id);
  const MOST_STOPS = 9; // all a Google Maps link will carry
  const NEARBY_MILES = 3;

  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  /* ---------- email SENCos ---------- */

  function email(schools) {
    const box = $("tool-dialog");
    const withEmail = schools.filter((s) => /^[^\s@<>",;]+@[^\s@<>",;]+\.[a-z]{2,}$/i.test(RG.details(s.urn).sencoEmail || ""));
    const addresses = [...new Set(withEmail.map((s) => RG.details(s.urn).sencoEmail.toLowerCase()))];
    const without = schools.length - withEmail.length;
    const old = withEmail.filter((s) => RG.needsCheck(s.urn)).length;
    const mailto = `mailto:?bcc=${addresses.map(encodeURIComponent).join(",")}`;

    box.replaceChildren(
      h("header", null,
        h("button", { type: "button", class: "btn btn-small dialog-close", onclick: () => box.close() }, "Close"),
        h("h2", { id: "tool-title" }, "Email SENCos"),
        h("p", null, `For the ${plural(schools.length, "school")} in your list now`)),
      h("div", { class: "dialog-body" },
        h("p", { class: "dialog-lead" }, `${plural(addresses.length, "address")}.`,
          without > 0 && ` ${plural(without, "school")} ${without === 1 ? "has" : "have"} no email yet.`),
        old > 0 && h("p", { class: "warn" }, `${old} of these ${old === 1 ? "has" : "have"} not been checked this school year.`),
        addresses.length > 0 && h("textarea", { class: "addresses", readonly: true, rows: 6, "aria-label": "Email addresses", value: addresses.join("; ") }),
        addresses.length > 0 && h("p", { class: "muted small" }, "Put them in BCC, so schools don't see each other's addresses.")),
      h("footer", null,
        h("p", null, mailto.length > 1900 ? "Too many to open directly: copy them into BCC instead." : ""),
        h("button", {
          type: "button", class: "btn", disabled: !addresses.length,
          onclick: () => navigator.clipboard.writeText(addresses.join("; ")).then(
            () => RG.toast("Addresses copied."),
            () => RG.toast("Couldn't copy. Select the text and copy it instead.")),
        }, "Copy addresses"),
        addresses.length > 0 && mailto.length <= 1900 && h("a", { class: "btn btn-primary", href: mailto }, "Write email")));
    box.showModal();
  }

  /* ---------- visit day ---------- */

  let stops = []; // URNs
  let redraw = () => {};
  let suggesting = false;

  const has = (urn) => stops.includes(urn);

  function toggle(urn) {
    if (has(urn)) stops = stops.filter((s) => s !== urn);
    else if (stops.length >= MOST_STOPS) return RG.toast(`A route can take ${MOST_STOPS} schools at most.`);
    else stops = [...stops, urn];
    redraw();
  }

  /** Start from the closest Rowan Gate site, then always go to the nearest school left. */
  function route() {
    const left = stops.map((urn) => RG.byUrn.get(urn));
    const site = left.reduce((best, s) => (best && best.miles <= s.miles ? best : s), null).nearestSite;
    const ordered = [];
    let here = site;
    while (left.length) {
      left.sort((a, b) => RG.miles(here, a) - RG.miles(here, b));
      here = left.shift();
      ordered.push(here);
    }
    const place = (s) => `${s.name}, ${s.postcode}`;
    const from = `${site.lat},${site.lon}`;
    const url = "https://www.google.com/maps/dir/?api=1&travelmode=driving" +
      `&origin=${from}&destination=${from}&waypoints=${encodeURIComponent(ordered.map(place).join("|"))}`;
    return { site, ordered, url };
  }

  /** Schools close to the route that are due a follow-up or have had no contact this term. */
  function suggestions(chosen) {
    const due = new Set(RG.openFollowUps().filter((v) => v.followUp <= RG.isoDay()).map((v) => v.urn));
    return RG.data.schools
      .filter((s) => !has(s.urn) && (due.has(s.urn) || !RG.contacted(s.urn)))
      .map((s) => ({ school: s, miles: Math.min(...chosen.map((c) => RG.miles(c, s))), due: due.has(s.urn), mine: RG.isMine(s.urn) }))
      .filter((n) => n.miles <= NEARBY_MILES)
      .sort((a, b) => b.due - a.due || b.mine - a.mine || a.miles - b.miles)
      .slice(0, 3);
  }

  function tray() {
    const box = $("tray");
    box.hidden = !stops.length;
    if (!stops.length) { suggesting = false; return; }
    const plan = route();
    const nearby = suggesting ? suggestions(plan.ordered) : [];

    box.replaceChildren(
      h("div", { class: "tray-head" },
        h("strong", null, `Visit day · ${plural(stops.length, "school")}`),
        h("span", null, `from and back to ${plan.site.name}`)),
      h("ol", { class: "tray-stops" }, plan.ordered.map((s) => h("li", null,
        h("span", null, s.name),
        h("button", { type: "button", class: "copy", "aria-label": `Take ${s.name} off the route`, onclick: () => toggle(s.urn) }, "Remove")))),
      suggesting && h("div", { class: "tray-near" },
        nearby.length
          ? [h("p", null, "Close by and due:"), nearby.map((n) => h("button", { type: "button", class: "chip", onclick: () => toggle(n.school.urn) },
            `Add ${n.school.name} (${n.miles.toFixed(1)} mi${n.due ? ", follow-up due" : ""})`))]
          : h("p", null, `Nothing else due within ${NEARBY_MILES} miles.`)),
      h("div", { class: "tray-actions" },
        h("button", { type: "button", class: "btn btn-small", onclick: () => { stops = []; redraw(); } }, "Clear"),
        h("button", { type: "button", class: "btn btn-small", "aria-pressed": String(suggesting), onclick: () => { suggesting = !suggesting; tray(); } }, "Suggest nearby"),
        h("a", { class: "btn btn-small btn-primary", href: plan.url, target: "_blank", rel: "noopener noreferrer" }, "Open route")));
  }

  RG.tools = {
    email,
    visitDay: { has, toggle, draw: tray, onChange: (fn) => { redraw = fn; } },
  };
})();
