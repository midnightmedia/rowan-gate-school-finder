/* Excel in and out. The file itself is read in the browser and never uploaded;
   the details an Admin imports are saved like any other edit. */
(function () {
  "use strict";

  const RG = window.RG;
  const { h, fold } = RG;

  // Order matters: the more specific headings claim their column first.
  const TARGETS = [
    { key: "urn", label: "URN (DfE number)", match: [/^urn$/, /unique reference/] },
    { key: "sencoEmail", label: "SENCo email", match: [/senco.*e ?mail/, /send ?co.*e ?mail/, /e ?mail.*senco/, /^e ?mail( address)?$/, /e ?mail/] },
    { key: "sencoPhone", label: "SENCo phone", match: [/senco.*(phone|tel)/, /send ?co.*(phone|tel)/] },
    { key: "senco", label: "SENCo name", match: [/^(senco|send ?co)( name)?$/, /senco(?!.*(mail|phone|tel))/, /send ?co(?!.*(mail|phone|tel))/, /inclusion (lead|manager)/] },
    { key: "teacher", label: "Outreach teacher", match: [/outreach/, /allocat/, /assigned/, /^teacher$/, /caseworker/] },
    { key: "school", label: "School name", match: [/^school( name)?$/, /^(establishment|setting)( name)?$/, /school(?!.*(phone|mail|web))/, /setting/] },
    { key: "postcode", label: "Postcode", match: [/post ?code/] },
    { key: "notes", label: "Notes", match: [/^notes?$/, /comment/] },
  ];
  // Columns our own download adds from public data: never imported back as "extra info".
  const OWN_PUBLIC = ["town", "head teacher", "school phone", "pupils"];

  // Columns that look like they are about children are never imported.
  const PUPIL_DATA = /(pupil|child|student|learner).*(name|surname|initial)|^(name of )?(pupil|child|student|learner)s?$|\bd\.?o\.?b\b|date of birth|\bupn\b|diagnos|medical|safeguard|child protection/;

  // Order shown in the import dialog.
  const DISPLAY = ["school", "urn", "postcode", "teacher", "senco", "sencoEmail", "sencoPhone", "notes"];

  const clean = (value) => String(value === null || value === undefined ? "" : value).trim();

  /* ---------- reading ---------- */

  function guessColumns(headers) {
    const taken = new Set();
    const columns = {};
    TARGETS.forEach(({ key, match }) => {
      for (const pattern of match) {
        const index = headers.findIndex((header, i) => !taken.has(i) && pattern.test(fold(header)));
        if (index >= 0) {
          columns[key] = index;
          taken.add(index);
          break;
        }
      }
    });
    return columns;
  }

  /** Spreadsheets often have a title row or two; take the row that looks most like headings. */
  function findHeader(rows) {
    let best = 0;
    let bestScore = -1;
    rows.slice(0, 15).forEach((row, i) => {
      const score = Object.keys(guessColumns(row.map(clean))).length;
      if (score > bestScore) { best = i; bestScore = score; }
    });
    return { index: best, score: bestScore };
  }

  function readSheets(workbook) {
    return workbook.SheetNames.map((name) => {
      const rows = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, raw: false, defval: "" });
      const { index, score } = findHeader(rows);
      return {
        name,
        score,
        headers: (rows[index] || []).map(clean),
        rows: rows.slice(index + 1).filter((row) => row.some((cell) => clean(cell))),
      };
    }).filter((sheet) => sheet.rows.length);
  }

  /* ---------- matching rows to schools ---------- */

  const NOISE = /\b(the|primary|school|academy|church of england|c of e|cofe|ceva|cevc|ce|va|vc|voluntary|aided|controlled|catholic|rc)\b/g;
  const core = (name) => fold(name).replace(/\./g, "").replace(NOISE, " ").replace(/\s+/g, " ").trim();

  const names = RG.data.schools.map((s) => ({ school: s, full: fold(s.name), core: core(s.name) }));
  const squash = (postcode) => clean(postcode).replace(/\s+/g, "").toUpperCase();

  function matchSchool(row, columns) {
    const get = (key) => (columns[key] === undefined ? "" : clean(row[columns[key]]));

    const byUrn = RG.byUrn.get(get("urn").replace(/\.0$/, ""));
    if (byUrn) return byUrn;

    const postcode = squash(get("postcode"));
    const atPostcode = postcode ? names.filter((n) => squash(n.school.postcode) === postcode) : [];
    const name = get("school");
    if (atPostcode.length === 1 && (!name || core(name).split(" ").some((w) => atPostcode[0].core.includes(w)))) {
      return atPostcode[0].school;
    }
    if (!name) return null;

    const pool = atPostcode.length ? atPostcode : names;
    const only = (list) => (list.length === 1 ? list[0].school : null);
    const full = fold(name);
    const short = core(name);
    return only(pool.filter((n) => n.full === full)) ||
      (short ? only(pool.filter((n) => n.core === short)) : null) ||
      (short.length > 4 ? only(pool.filter((n) => n.core.startsWith(short) || short.startsWith(n.core + " "))) : null);
  }

  /* ---------- import dialog ---------- */

  function open(file) {
    file.arrayBuffer().then((buffer) => {
      // CSV is read as text so accented names and leading zeros survive.
      const workbook = /\.csv$/i.test(file.name)
        ? XLSX.read(new TextDecoder("utf-8").decode(buffer), { type: "string", raw: true })
        : XLSX.read(buffer, { type: "array" });
      const sheets = readSheets(workbook);
      if (!sheets.length) return RG.toast("That file has no rows to import.");
      sheets.sort((a, b) => b.score - a.score);
      dialog(file.name, sheets);
    }).catch((err) => {
      console.error(err);
      RG.toast("Couldn't read that file. Try saving it as .xlsx or .csv.");
    });
  }

  function dialog(fileName, sheets) {
    const box = document.getElementById("import-dialog");
    let sheet = sheets[0];
    let columns = guessColumns(sheet.headers);
    let keepExtra = false; // nothing extra is uploaded unless asked for
    const picks = new Map(); // row number -> URN chosen by hand

    function plan() {
      const matched = [];
      const unmatched = [];
      sheet.rows.forEach((row, i) => {
        const auto = matchSchool(row, columns);
        const school = picks.has(i) ? RG.byUrn.get(picks.get(i)) : auto;
        if (school) matched.push({ row, school });
        if (!auto) unmatched.push({ row, i });
      });
      return { matched, unmatched };
    }

    /** Columns nothing else claims, split into what may be kept and what must not be. */
    function spare() {
      const used = new Set(Object.values(columns));
      const rest = sheet.headers.map((header, i) => ({ header, i }))
        .filter(({ header, i }) => header && !used.has(i) && !OWN_PUBLIC.includes(fold(header)));
      return {
        allowed: rest.filter(({ header }) => !PUPIL_DATA.test(fold(header))),
        blocked: rest.filter(({ header }) => PUPIL_DATA.test(fold(header))),
      };
    }

    function updates({ matched }) {
      const { allowed } = spare();
      return matched.map(({ row, school }) => {
        const values = {};
        RG.FIELDS.forEach(({ key }) => {
          if (columns[key] === undefined || PUPIL_DATA.test(fold(sheet.headers[columns[key]]))) return;
          const value = clean(row[columns[key]]);
          if (value) values[key] = value; // blank cells never erase what is already there
        });
        if (keepExtra) {
          const extra = {};
          allowed.forEach(({ header, i }) => {
            if (clean(row[i])) extra[header] = clean(row[i]);
          });
          if (Object.keys(extra).length) values.extra = extra;
        }
        return { urn: school.urn, values };
      }).filter((u) => Object.keys(u.values).length);
    }

    function apply() {
      const list = updates(plan());
      const before = RG.snapshot();
      list.forEach((u) => RG.assign(u.urn, u.values));
      box.close();
      RG.persist({ bulk: true });
      const count = new Set(list.map((u) => u.urn)).size;
      RG.toast(`Updated ${count} school${count === 1 ? "" : "s"} from ${fileName}.`, { label: "Undo", run: () => RG.restore(before) });
    }

    function render() {
      const current = plan();
      const ready = updates(current).length;
      const canMatch = columns.school !== undefined || columns.urn !== undefined || columns.postcode !== undefined;

      const columnSelect = ({ key, label }) => h("label", { class: "select" },
        h("span", null, label),
        h("select", {
          onchange: (event) => {
            if (event.target.value === "") delete columns[key];
            else columns[key] = Number(event.target.value);
            picks.clear();
            render();
          },
        },
          h("option", { value: "" }, "Not in my sheet"),
          sheet.headers.map((header, i) => h("option", { value: i, selected: columns[key] === i }, header || `Column ${i + 1}`))));

      const sorted = [...RG.data.schools];
      const unmatchedRow = ({ row, i }) => {
        const label = clean(row[columns.school]) || row.map(clean).filter(Boolean).slice(0, 3).join(", ");
        return h("li", null,
          h("span", null, label),
          h("select", {
            "aria-label": `School for ${label}`,
            onchange: (event) => {
              if (event.target.value) picks.set(i, event.target.value);
              else picks.delete(i);
              render();
            },
          },
            h("option", { value: "" }, "Skip this row"),
            sorted.map((s) => h("option", { value: s.urn, selected: picks.get(i) === s.urn }, `${s.name} (${s.place})`))));
      };

      box.replaceChildren(
        h("header", null,
          h("h2", { id: "import-title" }, "Import spreadsheet"),
          h("p", null, `${fileName} · ${sheet.rows.length} rows`)),
        h("div", { class: "dialog-body" },
          sheets.length > 1 && h("label", { class: "select" },
            h("span", null, "Sheet"),
            h("select", {
              onchange: (event) => {
                sheet = sheets[Number(event.target.value)];
                columns = guessColumns(sheet.headers);
                picks.clear();
                render();
              },
            }, sheets.map((s, i) => h("option", { value: i, selected: s === sheet }, s.name)))),
          h("h3", null, "Which column is which?"),
          h("div", { class: "column-grid" }, DISPLAY.map((key) => columnSelect(TARGETS.find((t) => t.key === key)))),
          h("label", { class: "check" },
            h("input", { type: "checkbox", checked: keepExtra, onchange: (e) => { keepExtra = e.target.checked; render(); } }),
            "Also save my other columns as extra info on each school"),
          keepExtra && h("p", { class: "muted small" }, spare().allowed.length
            ? `Will be uploaded: ${spare().allowed.map((c) => c.header).join(", ")}`
            : "There are no other columns to add."),
          spare().blocked.length > 0 && h("p", { class: "warn" },
            `Not imported, because they look like pupil information: ${spare().blocked.map((c) => c.header).join(", ")}`),
          !canMatch && h("p", { class: "warn" }, "Choose the column with the school name, URN or postcode so rows can be matched."),
          canMatch && current.unmatched.length > 0 && h("div", null,
            h("h3", null, `${current.unmatched.length} row${current.unmatched.length === 1 ? "" : "s"} didn't match a school`),
            h("ul", { class: "unmatched" }, current.unmatched.slice(0, 60).map(unmatchedRow)),
            current.unmatched.length > 60 && h("p", null, "Only the first 60 are shown; the rest will be skipped."))),
        h("footer", null,
          h("p", null, `${current.matched.length} rows matched. Blank cells leave existing details as they are.`),
          h("button", { type: "button", class: "btn", onclick: () => box.close() }, "Cancel"),
          h("button", { type: "button", class: "btn btn-primary", disabled: !canMatch || !ready, onclick: apply }, `Import ${ready} rows`)));
    }

    render();
    box.showModal();
  }

  /* ---------- writing ---------- */

  function download() {
    const extras = new Set();
    RG.data.schools.forEach((s) => Object.keys(RG.details(s.urn).extra || {}).forEach((k) => extras.add(k)));

    const headers = ["URN", "School name", "Town", "Postcode", "Head teacher", "School phone", "Pupils",
      ...RG.FIELDS.map((f) => f.label), ...extras];
    const rows = RG.data.schools.map((s) => {
      const d = RG.details(s.urn);
      return [Number(s.urn), s.name, s.place, s.postcode, s.head, s.phone, s.pupils,
        ...RG.FIELDS.map((f) => d[f.key] || ""),
        ...[...extras].map((k) => (d.extra || {})[k] || "")];
    });

    const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    sheet["!cols"] = headers.map((header, i) => ({ wch: [9, 52, 20, 11, 28, 15, 8, 22, 22, 32, 15, 40][i] || 22 }));
    sheet["!autofilter"] = { ref: sheet["!ref"] };
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Schools");
    // The visit log too, so a download is a full backup.
    if (RG.visits().length) {
      const log = XLSX.utils.aoa_to_sheet([["Date", "Type", "School name", "By", "Notes", "Follow up by", "Followed up"],
        ...[...RG.visits()].sort((a, b) => b.date.localeCompare(a.date)).map((v) =>
          [v.date, v.kind, (RG.byUrn.get(v.urn) || {}).name || v.urn, v.by, v.summary, v.followUp, v.done ? "Yes" : ""])]);
      log["!cols"] = [11, 10, 46, 18, 60, 13, 12].map((wch) => ({ wch }));
      XLSX.utils.book_append_sheet(book, log, "Visits");
    }
    const today = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD
    XLSX.writeFile(book, `rowan-gate-schools-${today}.xlsx`);
  }

  RG.spreadsheet = { open, download, matchSchool, guessColumns };
})();
