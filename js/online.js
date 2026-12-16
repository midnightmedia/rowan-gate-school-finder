/* Talking to Supabase: sign-in, two-step codes, saved details, visits and people. Plain fetch, no library. */
(function () {
  "use strict";

  const RG = window.RG;
  if (!RG.online_mode) return;

  const base = window.RG_CONFIG.url.replace(/\/+$/, "");
  const apikey = window.RG_CONFIG.key;
  const SESSION = "rg-session";
  const COLUMNS = { teacher: "teacher", senco: "senco", sencoEmail: "senco_email", sencoPhone: "senco_phone", notes: "notes", extra: "extra" };

  // The sign-in lives only in this tab and goes when it is closed.
  // (Earlier versions kept it in localStorage; clear that away.)
  localStorage.removeItem(SESSION);
  localStorage.removeItem("rg-last-active");

  let session = null;
  try { session = JSON.parse(sessionStorage.getItem(SESSION)); } catch (err) { /* signed out */ }

  function keep(next) {
    session = next;
    if (next) sessionStorage.setItem(SESSION, JSON.stringify(next));
    else sessionStorage.removeItem(SESSION);
  }

  const fromAuth = (body) => ({
    access: body.access_token,
    refresh: body.refresh_token,
    expires: Date.now() + (body.expires_in || 3600) * 1000,
    id: body.user.id,
  });

  async function send(path, { method = "GET", body, token, headers } = {}) {
    let response;
    try {
      response = await fetch(base + path, {
        method,
        cache: "no-store",
        referrerPolicy: "no-referrer",
        headers: Object.assign({ apikey },
          token && { Authorization: `Bearer ${token}` },
          body && { "Content-Type": "application/json" },
          headers),
        body: body && JSON.stringify(body),
      });
    } catch (err) {
      // A sleeping database answers with an error page the browser won't hand to us, so it lands here too.
      throw new Error("Can't reach the database. It may be waking up: try again in a few minutes, or check your internet connection.");
    }
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (err) { /* not JSON */ }
    if (!response.ok) {
      const error = new Error((data && (data.error_description || data.msg || data.message)) || `Server error ${response.status}`);
      error.status = response.status;
      error.code = data && (data.error_code || data.code);
      throw error;
    }
    return data;
  }

  function signedOutError() {
    const error = new Error("Please sign in again.");
    error.signedOut = true;
    return error;
  }

  let refreshing = null;
  async function token() {
    if (!session) throw signedOutError();
    if (Date.now() < session.expires - 60000) return session.access;
    refreshing = refreshing || send("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: session.refresh } })
      .then((body) => keep(fromAuth(body)))
      .catch((err) => {
        if (err.status && err.status < 500) { keep(null); throw signedOutError(); }
        throw err;
      })
      .finally(() => { refreshing = null; });
    await refreshing;
    return session.access;
  }

  const call = async (path, options = {}) => send(path, Object.assign({}, options, { token: await token() }));
  const rpc = (name, body = {}) => call(`/rest/v1/rpc/${name}`, { method: "POST", body });
  const minimal = { Prefer: "return=minimal" };
  const upsert = (table, conflict, body) => call(`/rest/v1/${table}?on_conflict=${conflict}`, {
    method: "POST", body, headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
  });
  const byId = (table, id) => `/rest/v1/${table}?id=eq.${encodeURIComponent(id)}`;

  /** What the sign-in token says about itself (the database checks it properly). */
  function claims() {
    try {
      const part = session.access.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      return JSON.parse(atob(part));
    } catch (err) {
      return {};
    }
  }

  const visitRow = (v) => ({
    urn: v.urn, happened_on: v.date, kind: v.kind, summary: v.summary,
    follow_up_on: v.followUp || null, follow_up_done: Boolean(v.done),
  });

  RG.online = {
    signedIn: () => Boolean(session),
    myId: () => session && session.id,
    /** True once the authenticator code has been accepted. */
    twoStepDone: () => claims().aal === "aal2",

    async signIn(email, password) {
      keep(fromAuth(await send("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } })));
    },

    /** Join with an invite code. The database refuses anyone without a matching one. */
    async join(email, password, code) {
      const body = await send("/auth/v1/signup", { method: "POST", body: { email, password, data: { invite_code: code } } });
      if (!body.access_token) throw new Error('Your account was made, but sign-in is waiting for email confirmation. Ask the Admin to switch "Confirm email" off.');
      keep(fromAuth(body));
    },

    async signOut() {
      try { await call("/auth/v1/logout?scope=local", { method: "POST" }); } catch (err) { /* sign out here regardless */ }
      keep(null);
    },

    async changePassword(password) {
      await call("/auth/v1/user", { method: "PUT", body: { password } });
      try { await call("/auth/v1/logout?scope=others", { method: "POST" }); } catch (err) { /* the password did change */ }
    },

    /* two-step sign-in (authenticator app) */

    async factors() {
      const user = await call("/auth/v1/user");
      return (user.factors || []).filter((f) => f.factor_type === "totp");
    },
    removeFactor: (id) => call(`/auth/v1/factors/${encodeURIComponent(id)}`, { method: "DELETE" }),
    enrol: () => call("/auth/v1/factors", { method: "POST", body: { factor_type: "totp", friendly_name: "Rowan Gate", issuer: "Rowan Gate" } }),
    async verify(factorId, code) {
      const path = `/auth/v1/factors/${encodeURIComponent(factorId)}`;
      const challenge = await call(`${path}/challenge`, { method: "POST", body: {} });
      keep(fromAuth(await call(`${path}/verify`, { method: "POST", body: { challenge_id: challenge.id, code } })));
    },

    myRole: () => rpc("my_role"),

    async me() {
      const rows = await call(`/rest/v1/profiles?select=*&id=eq.${encodeURIComponent(session.id)}`);
      return rows[0] || null;
    },

    /** Everything saved, in the shape the rest of the app uses. */
    async load() {
      const [rows, visits, settings] = await Promise.all([
        call("/rest/v1/school_details?select=*&order=urn"),
        call("/rest/v1/visits?select=*&order=happened_on.desc,id.desc"),
        call("/rest/v1/settings?select=value&key=eq.teacher_colours"),
      ]);
      const schools = {};
      rows.forEach((row) => {
        const details = {};
        Object.entries(COLUMNS).forEach(([key, column]) => {
          const value = row[column];
          if (key === "extra" ? value && Object.keys(value).length : value) details[key] = value;
        });
        if (!Object.keys(details).length) return;
        details.updatedBy = row.updated_by;
        details.updatedAt = row.updated_at;
        details.checkedBy = row.checked_by;
        details.checkedAt = row.checked_at;
        schools[row.urn] = details;
      });
      return {
        schools,
        colours: (settings[0] && settings[0].value) || [],
        visits: visits.map((v) => ({
          id: v.id, urn: v.urn, date: v.happened_on, kind: v.kind, summary: v.summary,
          followUp: v.follow_up_on || "", done: v.follow_up_done, by: v.by_name, mine: v.created_by === session.id,
        })),
      };
    },

    /** changes: [{ urn, field: value, ... }] holding only the fields that were edited. */
    async save(changes, colours, { bulk = false } = {}) {
      const rows = changes.map(({ urn, ...fields }) => {
        const row = { urn };
        Object.entries(fields).forEach(([key, value]) => { row[COLUMNS[key]] = value; });
        return row;
      });
      if (rows.length === 1 && !bulk) await upsert("school_details", "urn", rows[0]);
      else if (rows.length) await rpc("import_details", { rows });
      if (colours && RG.can("allocate")) await upsert("settings", "key", { key: "teacher_colours", value: colours });
      await RG.refresh();
    },

    addVisit: (visit) => call("/rest/v1/visits", { method: "POST", body: visitRow(visit), headers: minimal }),
    updateVisit: (visit) => call(byId("visits", visit.id), { method: "PATCH", body: visitRow(visit), headers: minimal }),
    removeVisit: (id) => call(byId("visits", id), { method: "DELETE" }),
    confirm: (urn) => rpc("confirm_details", { p_urn: urn }),

    history: () => call("/rest/v1/history?select=*&order=id.desc&limit=100"),
    restore: (id) => rpc("restore_change", { p_id: id }),

    people: () => call("/rest/v1/profiles?select=*&order=name"),
    invites: () => call("/rest/v1/invites?select=email,name,role,expires_at&order=email"),
    invite: (email, name, role) => rpc("create_invite", { p_email: email, p_name: name, p_role: role }),
    cancelInvite: (email) => call(`/rest/v1/invites?email=eq.${encodeURIComponent(email)}`, { method: "DELETE" }),
    updatePerson: (id, patch) => call(byId("profiles", id), { method: "PATCH", body: patch }),
    removePerson: (id) => rpc("remove_person", { p_id: id }),
  };
})();
