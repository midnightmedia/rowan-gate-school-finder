/* Sign-in screen, roles, the account menu and the Admin's People screen. */
(function () {
  "use strict";

  const RG = window.RG;
  if (!RG.online_mode) return;

  const { h } = RG;
  const api = RG.online;
  const $ = (id) => document.getElementById(id);
  const ROLES = { admin: "Admin", teacher: "Outreach teacher", viewer: "Viewer" };
  const MIN_PASSWORD = 12;
  const IDLE_LIMIT = 30 * 60 * 1000; // signed out after half an hour unused
  const ACTIVE = "rg-last-active";

  /* ---------- the sign-in screen ---------- */

  const gateBody = h("div", { class: "gate-body" });
  const gate = h("div", { class: "gate" },
    h("main", { class: "gate-card" },
      h("img", { class: "gate-logo", src: "brand/app-gate.svg", alt: "Rowan Gate Outreach Service" }),
      gateBody));

  const behind = () => document.querySelectorAll(".topbar, .layout");

  function showGate(...content) {
    if (!gate.isConnected) {
      gate.classList.remove("leaving");
      document.body.append(gate);
    }
    behind().forEach((el) => { el.inert = true; });
    gateBody.replaceChildren(...content);
    const first = gateBody.querySelector("input:not([value])") || gateBody.querySelector("input, button");
    if (first) first.focus();
  }

  function hideGate() {
    document.body.classList.add("signed-in");
    behind().forEach((el) => { el.inert = false; });
    gate.classList.add("leaving");
    setTimeout(() => gate.remove(), 320);
  }

  const field = (label, attrs) => h("label", { class: "gate-field" }, h("span", null, label), h("input", Object.assign({ required: true }, attrs)));

  /** A form that shows its own errors and can't be sent twice. */
  function gateForm(fields, submitLabel, action, ...after) {
    const message = h("p", { class: "gate-message", role: "alert" });
    const button = h("button", { type: "submit", class: "gate-button" }, submitLabel);
    const box = h("div", { class: "gate-fields" }, fields, button);
    const form = h("form", {
      onsubmit: async (event) => {
        event.preventDefault();
        button.disabled = true;
        message.textContent = "";
        box.classList.remove("shake");
        try {
          await action(Object.fromEntries(new FormData(form)));
        } catch (err) {
          message.textContent = err.message;
          box.classList.add("shake");
          button.disabled = false;
        }
      },
    }, box, message, after);
    return form;
  }

  const swap = (label, view) => h("button", { type: "button", class: "gate-link", onclick: view }, label);

  function signInView(note) {
    const form = gateForm(
      [field("Email", { name: "email", type: "email", autocomplete: "username" }),
        field("Password", { name: "password", type: "password", autocomplete: "current-password" })],
      "Sign in",
      async ({ email, password }) => {
        try {
          await api.signIn(email.trim(), password);
        } catch (err) {
          if (err.status === 400) throw new Error("That email and password don't match.");
          throw err;
        }
        await afterPassword();
      },
      swap("I have an invite code", () => joinView()),
      h("p", { class: "gate-hint" }, "Forgotten your password? Ask an Admin to reset it."));
    showGate(form);
    if (note) form.querySelector(".gate-message").textContent = note;
  }

  function joinView(email = "") {
    showGate(gateForm(
      [field("Email", { name: "email", type: "email", autocomplete: "username", value: email || null }),
        field("Invite code", { name: "code", autocomplete: "off", spellcheck: "false", placeholder: "XXXX-XXXX-XXXX" }),
        field(`Choose a password (${MIN_PASSWORD} characters or more)`, { name: "password", type: "password", autocomplete: "new-password", minlength: MIN_PASSWORD })],
      "Create my account",
      async (values) => {
        try {
          await api.join(values.email.trim(), values.password, values.code.trim());
        } catch (err) {
          if (/already registered/i.test(err.message)) throw new Error("You already have an account. Sign in instead.");
          if (err.status >= 500 || /database error|do not match/i.test(err.message)) {
            throw new Error("That email and invite code don't match, or the invite has run out.");
          }
          throw err;
        }
        history.replaceState(null, "", location.pathname);
        await afterPassword();
      },
      swap("Back to sign in", () => signInView())));
  }

  /* ---------- the authenticator step ---------- */

  const codeField = () => field("6-digit code", {
    name: "code", inputmode: "numeric", autocomplete: "one-time-code", pattern: "[0-9 ]{6,7}", maxlength: 7, spellcheck: "false",
  });

  async function checkCode(factorId, code) {
    try {
      await api.verify(factorId, code.replace(/\s/g, ""));
    } catch (err) {
      if (err.signedOut || !err.status || err.status >= 500) throw err;
      if (err.status === 429) throw new Error("Too many tries. Wait a minute, then try again.");
      throw new Error("That code didn't work. Codes change every 30 seconds.");
    }
    await start();
  }

  function codeView(factorId) {
    showGate(gateForm(
      [h("p", { class: "gate-lead" }, "Open your authenticator app and enter the code for Rowan Gate."), codeField()],
      "Sign in",
      ({ code }) => checkCode(factorId, code),
      swap("Cancel", signOut),
      h("p", { class: "gate-hint" }, "Lost your phone? Ask an Admin to remove you and invite you again.")));
  }

  async function enrolView() {
    const factor = await api.enrol();
    const qr = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(factor.totp.qr_code)}`;
    showGate(gateForm(
      [h("p", { class: "gate-lead" }, "One more step. Scan this with an authenticator app on your phone (Microsoft or Google Authenticator), then enter the code it shows."),
        h("img", { class: "gate-qr", src: qr, alt: "QR code for your authenticator app" }),
        h("p", { class: "gate-hint" }, "Can't scan it? Type this key into the app: ",
          h("span", { class: "gate-secret" }, factor.totp.secret.replace(/(.{4})/g, "$1 ").trim())),
        codeField()],
      "Turn on two-step sign-in",
      ({ code }) => checkCode(factor.id, code),
      swap("Cancel", signOut)));
  }

  /** Password accepted: ask for the code, or set the app up the first time. */
  async function afterPassword() {
    if (api.twoStepDone()) return start();
    const me = await api.me();
    if (!me || !me.active) return switchedOff();
    const factors = await api.factors();
    const ready = factors.find((f) => f.status === "verified");
    if (ready) return codeView(ready.id);
    // A half-finished set-up from before would block a new one.
    await Promise.all(factors.map((f) => api.removeFactor(f.id)));
    return enrolView();
  }

  function switchedOff() {
    showGate(h("p", { class: "gate-message" }, "Your account is switched off or has been removed. Ask an Admin."),
      h("button", { type: "button", class: "gate-button", onclick: signOut }, "Sign out"));
  }

  /* ---------- starting a session ---------- */

  async function signOut() {
    await api.signOut();
    location.reload(); // clears everything held in the page
  }

  let lastLoad = "";

  /** Put back what the server last sent, after a save fails (works offline too). */
  RG.revert = () => { if (lastLoad) RG.replace(JSON.parse(lastLoad)); };

  /** Fetch what's saved now. Skipped while someone is typing into a form. */
  RG.refresh = async function refresh({ force = false } = {}) {
    if (!RG.user) return;
    try {
      const [next, me, role] = await Promise.all([api.load(), api.me(), api.myRole()]);
      if (!me || !me.active) return location.reload();
      // No role means the sign-in has run out: the database would show nothing.
      if (!role) return signOut();
      if (me.role !== RG.user.role) return location.reload();
      const text = JSON.stringify(next);
      if (text === lastLoad || (!force && RG.app && RG.app.isEditing())) return;
      lastLoad = text;
      RG.replace(next);
    } catch (err) {
      if (err.signedOut) signInView(err.message);
      else console.warn(err);
    }
  };

  async function start() {
    const [me, role] = await Promise.all([api.me(), api.myRole()]);
    if (!me || !me.active) return switchedOff();
    if (!role) {
      await api.signOut();
      return signInView("Please sign in again.");
    }
    RG.user = me;
    sessionStorage.setItem(ACTIVE, Date.now());
    document.body.dataset.role = me.role;
    const name = me.name || me.email;
    const first = name.split(" ")[0];
    $("account-btn").replaceChildren(
      h("span", { class: "account-dot", "aria-hidden": "true" }, RG.initials(name)),
      // First name, unless all we have is an initial.
      h("span", { class: "account-name" }, first.replace(".", "").length > 1 ? first : name));
    $("account-btn").setAttribute("aria-label", `Your account: ${name}, ${ROLES[me.role]}`);
    $("save-note").textContent = {
      viewer: "You can view everything. Ask an Admin if you need to make changes.",
      teacher: "Changes are saved online and shared with everyone who signs in.",
      admin: "Changes are saved online. Download Excel now and then: it is your backup.",
    }[me.role];

    const next = await api.load();
    lastLoad = JSON.stringify(next);
    if (RG.can("people")) await loadStaff();
    RG.replace(next);
    hideGate();
    if (RG.app) RG.app.signedIn();
  }

  async function loadStaff() {
    const people = await api.people();
    RG.staff = people.filter((p) => p.active && p.role === "teacher" && p.name).map((p) => p.name);
    return people;
  }

  /* ---------- account menu ---------- */

  const box = $("account-dialog");
  const closeButton = (dialog) => h("button", { type: "button", class: "btn btn-small dialog-close", onclick: () => dialog.close() }, "Close");

  function openAccount() {
    const message = h("p", { class: "form-message", role: "status" });
    const password = h("input", { type: "password", name: "password", autocomplete: "new-password", minlength: MIN_PASSWORD, required: true });
    // On a phone the top bar has no room for these, so they live here.
    const shortcut = (cls, label, run) => h("button", { type: "button", class: `btn ${cls}`, onclick: () => { box.close(); run(); } }, label);

    box.replaceChildren(
      h("header", null, closeButton(box),
        h("h2", { id: "account-title" }, RG.user.name || RG.user.email),
        h("p", null, `${RG.user.email} · ${ROLES[RG.user.role]}`)),
      h("div", { class: "dialog-body" },
        h("div", { class: "narrow-only shortcuts" },
          shortcut("admin-only", "People", openPeople),
          shortcut("admin-only", "Import spreadsheet", () => $("file-input").click()),
          shortcut("export-only", "Download Excel", () => RG.spreadsheet.download())),
        h("form", {
          onsubmit: async (event) => {
            event.preventDefault();
            try {
              await api.changePassword(password.value);
              password.value = "";
              message.textContent = "Password changed. Anywhere else you were signed in has been signed out.";
            } catch (err) {
              message.textContent = err.message;
            }
          },
        },
          h("h3", null, "Change password"),
          h("div", { class: "inline-form" }, h("label", { class: "field" }, h("span", null, `New password (${MIN_PASSWORD} or more)`), password),
            h("button", { type: "submit", class: "btn" }, "Change")),
          message)),
      h("footer", null, h("p", null, "You are signed out after 30 minutes unused, and when you close the tab."),
        h("button", { type: "button", class: "btn btn-primary", onclick: signOut }, "Sign out")));
    box.showModal();
  }

  /* ---------- people (Admin) ---------- */

  const peopleBox = $("people-dialog");
  const roleSelect = (value, attrs) => h("select", attrs,
    Object.entries(ROLES).map(([key, label]) => h("option", { value: key, selected: key === value }, label)));

  async function openPeople() {
    peopleBox.replaceChildren(h("header", null, closeButton(peopleBox), h("h2", { id: "people-title" }, "People")),
      h("div", { class: "dialog-body" }, h("p", { class: "muted" }, "Loading…")));
    if (!peopleBox.open) peopleBox.showModal();
    await renderPeople();
  }

  async function renderPeople(invited) {
    let people;
    let invites;
    try {
      [people, invites] = await Promise.all([loadStaff(), api.invites()]);
    } catch (err) {
      peopleBox.querySelector(".dialog-body").replaceChildren(h("p", { class: "warn" }, err.message));
      return;
    }
    const message = h("p", { class: "form-message", role: "alert" });
    const run = async (action) => {
      try {
        await action();
        await renderPeople();
        RG.refresh();
      } catch (err) {
        await renderPeople();
        RG.toast(err.message);
        peopleBox.querySelector(".form-message").textContent = err.message;
      }
    };

    const person = (p) => {
      const mine = p.id === api.myId();
      let sure = false;
      return h("li", { class: p.active ? null : "off" },
        h("div", { class: "who" }, h("strong", null, p.name || p.email), h("span", null, mine ? `${p.email} · you` : p.email)),
        roleSelect(p.role, { "aria-label": `Role for ${p.name || p.email}`, disabled: mine, onchange: (e) => run(() => api.updatePerson(p.id, { role: e.target.value })) }),
        h("label", { class: "switch" },
          h("input", { type: "checkbox", checked: p.active, disabled: mine, onchange: (e) => run(() => api.updatePerson(p.id, { active: e.target.checked })) }),
          "Can sign in"),
        h("button", {
          type: "button", class: "btn btn-small", disabled: mine,
          onclick: (e) => {
            if (sure) return run(() => api.removePerson(p.id));
            sure = true;
            e.target.textContent = "Confirm remove";
            e.target.classList.add("btn-primary");
          },
        }, "Remove"));
    };

    const email = h("input", { type: "email", name: "email", required: true, autocomplete: "off" });
    const name = h("input", { name: "name", required: true, autocomplete: "off" });
    const role = roleSelect("teacher", { name: "role" });

    const site = location.protocol === "file:" ? "the school finder" : location.origin + location.pathname;
    const invitation = invited && `You've been added to the Rowan Gate school finder.\nGo to ${site}, choose "I have an invite code", and enter:\nEmail: ${invited.email}\nCode: ${invited.code}\nThen pick your own password (${MIN_PASSWORD} characters or more). You'll also need an authenticator app on your phone.\nThe code works once and lasts 48 hours.`;

    peopleBox.replaceChildren(
      h("header", null, closeButton(peopleBox), h("h2", { id: "people-title" }, "People"),
        h("p", null, "Admins can do everything. Outreach teachers can edit SENCo details and notes and log visits. Viewers can only look. For a lost phone or password, remove the person and invite them again.")),
      h("div", { class: "dialog-body" },
        invited && h("section", { class: "invite-result" },
          h("h3", null, `Invite ready for ${invited.email}`),
          h("p", { class: "invite-code" }, invited.code),
          h("p", null, "This code is shown once and lasts 48 hours. Send it to them yourself, by email or Teams."),
          h("button", {
            type: "button", class: "btn btn-primary",
            onclick: () => navigator.clipboard.writeText(invitation).then(
              () => RG.toast("Invitation copied."),
              () => RG.toast("Couldn't copy. Select the code and copy it instead.")),
          }, "Copy invitation")),
        h("form", {
          class: "add-person",
          onsubmit: async (event) => {
            event.preventDefault();
            try {
              const code = await api.invite(email.value.trim(), name.value.trim(), role.value);
              await renderPeople({ email: email.value.trim().toLowerCase(), code });
              peopleBox.querySelector(".dialog-body").scrollTop = 0;
            } catch (err) {
              message.textContent = err.message;
            }
          },
        },
          h("h3", null, "Add someone"),
          h("div", { class: "column-grid" },
            h("label", { class: "field" }, h("span", null, "Name"), name),
            h("label", { class: "field" }, h("span", null, "Email"), email),
            h("label", { class: "select" }, h("span", null, "Role"), role),
            h("button", { type: "submit", class: "btn btn-primary add-button" }, "Create invite")),
          message),
        h("h3", null, "With accounts"),
        h("ul", { class: "people" }, people.map(person)),
        invites.length > 0 && h("h3", null, "Invited, not joined yet"),
        invites.length > 0 && h("ul", { class: "people" }, invites.map((i) => h("li", null,
          h("div", { class: "who" }, h("strong", null, i.name || i.email), h("span", null, `${i.email} · ${ROLES[i.role]}`)),
          h("span", { class: "muted" }, new Date(i.expires_at) < new Date() ? "Run out" : `Until ${new Date(i.expires_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`),
          h("button", { type: "button", class: "btn btn-small", onclick: () => run(() => api.cancelInvite(i.email)) }, "Cancel invite"))))));
  }

  /* ---------- wiring ---------- */

  $("account-btn").addEventListener("click", openAccount);
  $("people-btn").addEventListener("click", openPeople);

  let touched = 0;
  const active = () => {
    if (RG.user && Date.now() - touched > 60000) {
      touched = Date.now();
      sessionStorage.setItem(ACTIVE, touched);
    }
  };
  ["pointerdown", "keydown"].forEach((type) => document.addEventListener(type, active, { passive: true }));

  const idle = () => Date.now() - Number(sessionStorage.getItem(ACTIVE) || 0) > IDLE_LIMIT;

  function check() {
    if (!RG.user) return;
    if (idle()) signOut();
    else if (!document.hidden && !$("import-dialog").open) RG.refresh();
  }
  setInterval(check, 60000);
  window.addEventListener("focus", check);

  (async () => {
    const invite = /^#join(?:=(.*))?$/.exec(location.hash);
    if (invite) return joinView(decodeURIComponent(invite[1] || ""));
    if (api.signedIn() && !idle()) {
      showGate(h("p", { class: "gate-hint" }, "Signing you in…"));
      try { await afterPassword(); return; } catch (err) { if (!err.signedOut) return signInView(err.message); }
    }
    if (api.signedIn()) await api.signOut();
    signInView();
  })();
})();
