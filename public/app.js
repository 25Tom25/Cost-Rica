(() => {
  "use strict";

  // ---------- Constants ----------
  const PEOPLE = ["Miri", "Tom", "Janis", "Cindy"];
  const COUPLE_OF = { Miri: "L", Tom: "L", Janis: "H", Cindy: "H" };
  const COUPLE_NAME = { L: "Lillesol", H: "Heima" };
  const CATEGORIES = [
    { key: "food", label: "Food & Drinks", icon: "🍽️" },
    { key: "stay", label: "Accommodation", icon: "🏨" },
    { key: "transport", label: "Transport", icon: "🚗" },
    { key: "activities", label: "Activities", icon: "🌋" },
    { key: "shopping", label: "Groceries & Shopping", icon: "🛒" },
    { key: "other", label: "Other", icon: "📦" },
  ];
  const CAT = Object.fromEntries(CATEGORIES.map((c) => [c.key, c]));
  const CURRENCY_SYMBOL = { EUR: "€", USD: "$", CRC: "₡" };
  const DEFAULT_SETTINGS = { usd_per_eur: 1.15, crc_per_eur: 580 };
  const SYNC_INTERVAL_MS = 20000;
  const DREAM_EUR = 300; // easter egg threshold
  const EGGS = {
    dream: { src: "cat.jpg", alt: "An orange cat looking unimpressed", caption: "Remember, it's your dream!" },
    hungry: { src: "hungry.jpg", alt: "The four of us smiling on a sailing boat", caption: "Look at this hungry bunch!" },
  };
  const STALE_MS = 3 * 60 * 60 * 1000; // warn when an entry waits longer than 3 hours

  const cfg = window.APP_CONFIG;
  const API = cfg.supabaseUrl + "/rest/v1";

  // ---------- Storage helpers ----------
  const store = {
    get(key, fallback) {
      try {
        const v = localStorage.getItem("prv:" + key);
        return v == null ? fallback : JSON.parse(v);
      } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem("prv:" + key, JSON.stringify(value)); } catch {}
    },
  };

  // ---------- Trip code (from invite link) ----------
  function readTripCode() {
    const params = new URLSearchParams(location.search);
    let code = params.get("t");
    if (!code && location.hash.startsWith("#t=")) code = location.hash.slice(3);
    if (code) store.set("trip", code);
    return code || store.get("trip", null);
  }
  const tripCode = readTripCode();

  // ---------- State ----------
  let me = store.get("me", null);
  let expenses = store.get("expenses", {});      // id -> row (server view + local edits)
  let pending = store.get("pending", {});        // id -> row waiting for upload
  let pendingSince = store.get("pendingSince", {}); // id -> ISO time first queued
  let failed = store.get("failed", {});          // id -> server error (row rejected)
  let backupInfo = store.get("backupInfo", null);
  let settings = store.get("settings", DEFAULT_SETTINGS);
  let pendingSettings = store.get("pendingSettings", null);
  let lastCurrency = store.get("lastCurrency", "CRC");
  let syncState = "idle"; // idle | syncing | ok | offline | error
  let syncing = false;
  let editingId = null;

  const $ = (id) => document.getElementById(id);

  // ---------- Formatting ----------
  const fmtEUR = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" });
  function fmtMoney(amount, currency) {
    const digits = currency === "CRC" ? 0 : 2;
    const n = new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount);
    return CURRENCY_SYMBOL[currency] + n;
  }
  function fmtDay(iso) {
    const d = new Date(iso + "T12:00:00");
    const today = todayISO();
    const y = new Date(); y.setDate(y.getDate() - 1);
    if (iso === today) return "Today";
    if (iso === toISO(y)) return "Yesterday";
    return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  }
  function toISO(d) {
    const p = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }
  const todayISO = () => toISO(new Date());
  const round2 = (n) => Math.round(n * 100) / 100;

  // Accepts "12.50", "12,50", "5.000", "5,000", "1.234,56", "₡ 5 000"
  function parseAmount(raw, currency) {
    let s = String(raw || "").replace(/[^\d.,]/g, "");
    if (!s) return NaN;
    const hasDot = s.includes("."), hasComma = s.includes(",");
    if (hasDot && hasComma) {
      const dec = s.lastIndexOf(".") > s.lastIndexOf(",") ? "." : ",";
      const thou = dec === "." ? "," : ".";
      s = s.split(thou).join("").replace(dec, ".");
    } else if (hasDot || hasComma) {
      const sep = hasDot ? "." : ",";
      const parts = s.split(sep);
      const thousands = parts.length > 2 || (parts[1].length === 3 && parts[0].length >= 1) || currency === "CRC";
      s = thousands ? parts.join("") : parts[0] + "." + parts[1];
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }

  // Euro value of an expense, always at the currently set exchange rate.
  function eurOf(e) {
    return e.currency === "EUR" ? e.amount : e.amount / rateFor(e.currency);
  }

  function rateFor(currency) {
    if (currency === "EUR") return 1;
    return currency === "USD" ? Number(settings.usd_per_eur) : Number(settings.crc_per_eur);
  }

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  // ---------- API ----------
  async function api(path, opts = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(API + path, {
        ...opts,
        signal: ctrl.signal,
        headers: {
          apikey: cfg.supabaseKey,
          "x-trip-code": tripCode,
          "Content-Type": "application/json",
          ...(opts.headers || {}),
        },
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        const err = new Error("HTTP " + res.status + " " + text.slice(0, 200));
        err.status = res.status;
        throw err;
      }
      const ct = res.headers.get("content-type") || "";
      return ct.includes("json") ? res.json() : null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function sync() {
    if (syncing || !tripCode) return;
    syncing = true;
    setSync("syncing");
    try {
      // 1) push local changes one by one, so a rejected row never blocks the others
      for (const row of Object.values(pending)) {
        try {
          await api("/expenses?on_conflict=id", {
            method: "POST",
            headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
            body: JSON.stringify([row]),
          });
          // only clear if not edited again while uploading
          if (pending[row.id] && pending[row.id].updated_at === row.updated_at) {
            delete pending[row.id];
            delete pendingSince[row.id];
          }
          delete failed[row.id];
        } catch (e) {
          if (!isRejection(e)) throw e; // network trouble: stop, retry later
          failed[row.id] = e.message;   // server said no: keep it, carry on with the rest
        } finally {
          persistQueue();
        }
      }
      if (pendingSettings) {
        const ps = pendingSettings;
        try {
          await api("/settings?id=eq.1", {
            method: "PATCH",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify(ps),
          });
        } catch (e) {
          if (!isRejection(e)) throw e;
          toast("Exchange rates could not be saved on the server.");
        }
        if (pendingSettings === ps) { pendingSettings = null; store.set("pendingSettings", null); }
      }

      // 2) pull everything (small data set)
      const [rows, srows] = await Promise.all([
        api("/expenses?select=*"),
        api("/settings?select=usd_per_eur,crc_per_eur&id=eq.1"),
      ]);
      const next = {};
      for (const r of rows) next[r.id] = normalize(r);
      for (const id in pending) next[id] = pending[id];
      expenses = next;
      store.set("expenses", expenses);
      if (srows && srows[0] && !pendingSettings) {
        settings = { usd_per_eur: Number(srows[0].usd_per_eur), crc_per_eur: Number(srows[0].crc_per_eur) };
        store.set("settings", settings);
      }
      try {
        backupInfo = await api("/rpc/backup_status", { method: "POST", body: "{}" });
        store.set("backupInfo", backupInfo);
      } catch (e) { /* backup info is optional */ }
      setSync("ok");
    } catch (e) {
      console.warn("sync failed", e);
      const offline = !navigator.onLine || e.name === "AbortError" || e instanceof TypeError;
      const wasError = syncState === "error";
      setSync(offline ? "offline" : "error");
      if (!offline && !wasError) toast("Sync problem – entries are kept on this phone.");
    } finally {
      syncing = false;
      render();
    }
  }

  function normalize(r) {
    return {
      ...r,
      amount: Number(r.amount),
      rate_to_eur: Number(r.rate_to_eur),
      amount_eur: Number(r.amount_eur),
    };
  }

  function setSync(s) {
    syncState = s;
    renderBadge();
  }

  // A 4xx answer means the server rejected this row; anything else is "try again later".
  function isRejection(e) {
    return e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;
  }

  function persistQueue() {
    for (const id in failed) if (!pending[id]) delete failed[id];
    store.set("pending", pending);
    store.set("pendingSince", pendingSince);
    store.set("failed", failed);
  }

  function queue(row) {
    row.updated_at = new Date().toISOString();
    pending[row.id] = row;
    if (!pendingSince[row.id]) pendingSince[row.id] = row.updated_at;
    delete failed[row.id];
    expenses[row.id] = row;
    persistQueue();
    store.set("expenses", expenses);
    render();
    sync();
  }

  // ---------- Rendering ----------
  function show(view) {
    for (const v of ["viewNoCode", "viewWho", "viewHome", "viewForm", "viewSettings"]) $(v).hidden = v !== view;
    $("fab").hidden = view !== "viewHome";
    window.scrollTo(0, 0);
  }

  function renderBadge() {
    const b = $("syncBadge");
    const n = Object.keys(pending).length + (pendingSettings ? 1 : 0);
    const f = Object.keys(failed).length;
    b.className = "badge";
    if (f > 0) { b.textContent = "⚠ " + f + " not uploaded"; b.classList.add("pending"); }
    else if (syncState === "syncing") { b.textContent = "Syncing…"; }
    else if (n > 0) { b.textContent = "⏳ " + n + " waiting"; b.classList.add("pending"); }
    else if (syncState === "offline") { b.textContent = "Offline"; b.classList.add("offline"); }
    else if (syncState === "error") { b.textContent = "⚠ Sync error"; b.classList.add("pending"); }
    else if (syncState === "ok") { b.textContent = "✓ Synced"; b.classList.add("ok"); }
    else { b.textContent = "…"; }
  }

  function activeExpenses() {
    return Object.values(expenses).filter((e) => !e.deleted);
  }

  function coupleSpan(c) {
    const s = document.createElement("span");
    s.className = c === "L" ? "l" : "h";
    s.textContent = COUPLE_NAME[c];
    return s;
  }

  function renderHome() {
    const list = activeExpenses();
    let L = 0, H = 0;
    const byCat = {};
    for (const e of list) {
      const eur = eurOf(e);
      if (COUPLE_OF[e.paid_by] === "L") L += eur; else H += eur;
      byCat[e.category] = (byCat[e.category] || 0) + eur;
    }
    const total = L + H;
    const diff = round2((L - H) / 2);

    const main = $("balanceMain");
    main.replaceChildren();
    if (Math.abs(diff) < 0.01) {
      main.textContent = "All square ✓";
      $("balanceSub").textContent = list.length ? "Nobody owes anything right now." : "";
    } else {
      const debtor = diff > 0 ? "H" : "L";
      const creditor = diff > 0 ? "L" : "H";
      main.append(coupleSpan(debtor), " owes ", coupleSpan(creditor));
      const amt = document.createElement("div");
      amt.textContent = fmtEUR.format(Math.abs(diff));
      main.append(amt);
      $("balanceSub").textContent = "Every expense is split 50/50 between the couples.";
    }
    $("totalAll").textContent = fmtEUR.format(total);
    $("totalL").textContent = fmtEUR.format(L);
    $("totalH").textContent = fmtEUR.format(H);

    // categories
    const cat = $("catList");
    cat.replaceChildren();
    const cats = CATEGORIES.filter((c) => byCat[c.key]).sort((a, b) => byCat[b.key] - byCat[a.key]);
    if (!cats.length) {
      const p = document.createElement("div");
      p.className = "muted small";
      p.textContent = "Nothing yet.";
      cat.append(p);
    }
    for (const c of cats) {
      const row = document.createElement("div");
      row.className = "row-between";
      const l = document.createElement("span"); l.textContent = c.icon + "  " + c.label;
      const r = document.createElement("strong"); r.textContent = fmtEUR.format(byCat[c.key]);
      row.append(l, r);
      cat.append(row);
    }

    // list grouped by day
    const el = $("expenseList");
    el.replaceChildren();
    list.sort((a, b) => (b.spent_on.localeCompare(a.spent_on)) || String(b.created_at).localeCompare(String(a.created_at)));
    let lastDay = null;
    for (const e of list) {
      if (e.spent_on !== lastDay) {
        lastDay = e.spent_on;
        const h = document.createElement("div");
        h.className = "day-head";
        h.textContent = fmtDay(e.spent_on);
        el.append(h);
      }
      el.append(itemEl(e));
    }
    $("emptyHint").hidden = list.length > 0;
    $("meName").textContent = me || "";
    renderBanner();
    renderBackupInfo();
  }

  function fmtTime(iso) {
    return new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }

  function renderBanner() {
    const el = $("warnBanner");
    el.replaceChildren();
    el.className = "banner";
    const failedIds = Object.keys(failed);
    const now = Date.now();
    const staleIds = Object.keys(pending).filter((id) => pendingSince[id] && now - new Date(pendingSince[id]).getTime() > STALE_MS);
    const plural = (n) => n + (n === 1 ? " expense" : " expenses");
    const head = document.createElement("strong");
    const text = document.createElement("div");
    if (failedIds.length) {
      el.classList.add("danger");
      head.textContent = "⚠ " + plural(failedIds.length) + " could not be uploaded";
      text.textContent = "The server rejected them. They are kept on this phone and retried automatically. Please send a screenshot of this to whoever set up the app.";
      const detail = document.createElement("small");
      detail.textContent = failed[failedIds[0]];
      el.append(head, text, detail);
    } else if (staleIds.length) {
      const oldest = staleIds.map((id) => pendingSince[id]).sort()[0];
      head.textContent = "⏳ " + plural(staleIds.length) + " only saved on this phone";
      text.textContent = "Waiting since " + fmtTime(oldest) + ". Open the app with internet so they get synced – until then they would be lost if this phone is lost.";
      el.append(head, text);
    } else {
      el.hidden = true;
      return;
    }
    el.hidden = false;
  }

  function renderBackupInfo() {
    const el = $("backupInfo");
    if (backupInfo && backupInfo.taken_at) {
      el.textContent = "Last backup: " + fmtTime(backupInfo.taken_at) + " · " + backupInfo.expense_count + " expenses";
    } else {
      el.textContent = "";
    }
  }

  function itemEl(e) {
    const c = CAT[e.category] || CAT.other;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "item";
    b.addEventListener("click", () => openForm(e.id));

    const ico = document.createElement("div"); ico.className = "ico"; ico.textContent = c.icon;
    const mid = document.createElement("div"); mid.className = "mid";
    const desc = document.createElement("div"); desc.className = "desc"; desc.textContent = e.description || c.label;
    const meta = document.createElement("div"); meta.className = "meta";
    const dot = document.createElement("span"); dot.className = "dot " + (COUPLE_OF[e.paid_by] === "L" ? "l" : "h");
    meta.append(dot, "Paid by " + e.paid_by);
    if (failed[e.id]) { const p = document.createElement("span"); p.className = "failed-mark"; p.textContent = " · ⚠ not uploaded"; meta.append(p); }
    else if (pending[e.id]) { const p = document.createElement("span"); p.className = "pending-mark"; p.textContent = " · ⏳"; meta.append(p); }
    mid.append(desc, meta);

    const amt = document.createElement("div"); amt.className = "amt";
    const eur = document.createElement("div"); eur.textContent = fmtEUR.format(eurOf(e));
    amt.append(eur);
    if (e.currency !== "EUR") {
      const o = document.createElement("div"); o.className = "orig"; o.textContent = fmtMoney(e.amount, e.currency);
      amt.append(o);
    }
    b.append(ico, mid, amt);
    return b;
  }

  function render() {
    renderBadge();
    if (!$("viewHome").hidden) renderHome();
  }

  // ---------- Who am I ----------
  function renderWho() {
    const g = $("whoGrid");
    g.replaceChildren();
    for (const c of ["L", "H"]) {
      const head = document.createElement("div");
      head.className = "couple";
      head.textContent = COUPLE_NAME[c];
      g.append(head);
      for (const p of PEOPLE.filter((x) => COUPLE_OF[x] === c)) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = p;
        b.addEventListener("click", () => { me = p; store.set("me", p); goHome(); });
        g.append(b);
      }
    }
    show("viewWho");
  }

  // ---------- Form ----------
  let fCurrency = "CRC", fCategory = "food", fPaidBy = null;

  function buildChips(container, items, getSel, setSel) {
    container.replaceChildren();
    for (const it of items) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (getSel() === it.value ? " on" : "");
      b.textContent = it.label;
      b.addEventListener("click", () => {
        setSel(it.value);
        for (const x of container.children) x.classList.toggle("on", x === b);
      });
      container.append(b);
    }
  }

  function setCurrency(cur) {
    fCurrency = cur;
    for (const b of $("fCurrency").children) b.classList.toggle("on", b.dataset.v === cur);
    updateConverted();
  }

  function formRate() {
    return rateFor(fCurrency);
  }

  function updateConverted() {
    const n = parseAmount($("fAmount").value, fCurrency);
    const out = $("fConverted");
    if (!Number.isFinite(n) || n <= 0 || fCurrency === "EUR") { out.textContent = ""; return; }
    const rate = formRate();
    out.textContent = "≈ " + fmtEUR.format(n / rate) + "  (1 € = " + fmtMoney(rate, fCurrency) + ")";
  }

  function openForm(id) {
    editingId = id || null;
    const e = id ? expenses[id] : null;
    $("formTitle").textContent = e ? "Edit expense" : "New expense";
    $("formError").hidden = true;
    $("deleteExpense").hidden = !e;
    $("fAmount").value = e ? String(e.amount) : "";
    $("fDesc").value = e ? e.description : "";
    $("fDate").value = e ? e.spent_on : todayISO();
    fCategory = e ? e.category : "food";
    fPaidBy = e ? e.paid_by : me;
    buildChips($("fCategory"), CATEGORIES.map((c) => ({ value: c.key, label: c.icon + " " + c.label })), () => fCategory, (v) => (fCategory = v));
    buildChips($("fPaidBy"), PEOPLE.map((p) => ({ value: p, label: p })), () => fPaidBy, (v) => (fPaidBy = v));
    setCurrency(e ? e.currency : lastCurrency);
    history.pushState({ view: "form" }, "");
    show("viewForm");
    if (!e) setTimeout(() => $("fAmount").focus(), 50);
  }

  function formError(msg) {
    $("formError").textContent = msg;
    $("formError").hidden = false;
  }

  function saveForm(ev) {
    ev.preventDefault();
    const amount = round2(parseAmount($("fAmount").value, fCurrency));
    if (!Number.isFinite(amount) || amount <= 0) return formError("Please enter an amount.");
    const date = $("fDate").value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return formError("Please pick a date.");
    if (!fPaidBy) return formError("Who paid?");
    const rate = formRate();
    if (!(rate > 0)) return formError("Exchange rate missing – set it under 'Exchange rates'.");

    const old = editingId ? expenses[editingId] : null;
    const row = {
      id: old ? old.id : uuid(),
      spent_on: date,
      amount,
      currency: fCurrency,
      rate_to_eur: rate,
      amount_eur: round2(amount / rate),
      category: fCategory,
      description: $("fDesc").value.trim().slice(0, 120),
      paid_by: fPaidBy,
      deleted: false,
      created_by: old ? old.created_by : me,
      created_at: old ? old.created_at : new Date().toISOString(),
    };
    lastCurrency = fCurrency;
    store.set("lastCurrency", fCurrency);
    const wasBig = old && !old.deleted && eurOf(old) > DREAM_EUR;
    queue(row);
    history.back();
    if (eurOf(row) > DREAM_EUR && !wasBig) showEgg("dream");         // big spend: the cat wins
    else if (!old && row.category === "food" && store.get("hungryDay", null) !== todayISO()) {
      store.set("hungryDay", todayISO());                             // first new food expense today
      showEgg("hungry");
    }
    else toast(old ? "Updated" : "Saved " + fmtEUR.format(eurOf(row)));
  }

  // Photo easter eggs: tap or wait 4 s to close.
  let eggTimer;
  function showEgg(kind) {
    const egg = EGGS[kind];
    const el = $("photoEgg");
    $("eggImg").src = egg.src;
    $("eggImg").alt = egg.alt;
    $("eggCap").textContent = egg.caption;
    el.setAttribute("aria-label", egg.caption);
    el.dataset.kind = kind;
    el.hidden = false;
    clearTimeout(eggTimer);
    eggTimer = setTimeout(() => (el.hidden = true), 4000);
  }

  function deleteCurrent() {
    const e = editingId && expenses[editingId];
    if (!e) return;
    if (!confirm("Delete \"" + (e.description || CAT[e.category]?.label || "expense") + "\"?")) return;
    if (failed[e.id]) {
      // Rejected by the server, so this version never got there: drop it locally.
      delete pending[e.id]; delete pendingSince[e.id]; delete failed[e.id]; delete expenses[e.id];
      persistQueue();
      store.set("expenses", expenses);
      toast("Deleted");
      history.back();
      sync();
      return;
    }
    queue({ ...e, deleted: true });
    toast("Deleted");
    history.back();
  }

  // ---------- Settings ----------
  function openSettings() {
    $("sUsd").value = String(settings.usd_per_eur);
    $("sCrc").value = String(settings.crc_per_eur);
    $("settingsError").hidden = true;
    history.pushState({ view: "settings" }, "");
    show("viewSettings");
  }

  function parseRate(raw) {
    const n = Number(String(raw).trim().replace(/\s/g, "").replace(",", "."));
    return Number.isFinite(n) && n > 0 ? n : NaN;
  }

  function saveSettings(ev) {
    ev.preventDefault();
    const usd = parseRate($("sUsd").value);
    const crc = parseRate($("sCrc").value);
    if (!usd || !crc) {
      $("settingsError").textContent = "Please enter two positive numbers.";
      $("settingsError").hidden = false;
      return;
    }
    settings = { usd_per_eur: usd, crc_per_eur: crc };
    pendingSettings = { ...settings, updated_at: new Date().toISOString() };
    store.set("settings", settings);
    store.set("pendingSettings", pendingSettings);
    toast("Rates saved");
    history.back();
    sync();
  }

  // ---------- Easter egg: New Year fireworks (once per device, first open in Jan 2027) ----------
  const NY_START = new Date(2027, 0, 1);   // local phone time
  const NY_END = new Date(2027, 1, 1);
  function maybeNewYear() {
    const now = new Date();
    if (now < NY_START || now >= NY_END || !me || $("viewHome").hidden) return;
    if (store.get("ny2027", false)) return;
    store.set("ny2027", true);
    showFireworks();
  }
  (() => { // fire right at midnight if the app is open then
    const ms = NY_START - new Date();
    if (ms > 0 && ms < 24 * 3600 * 1000) setTimeout(maybeNewYear, ms + 300);
  })();

  function showFireworks() {
    const wrap = $("newYear");
    const canvas = wrap.querySelector("canvas");
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    let w, h;
    const resize = () => {
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = w * dpr; canvas.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);
    wrap.hidden = false;
    let done = false;
    const close = () => {
      if (done) return;
      done = true; wrap.hidden = true;
      window.removeEventListener("resize", resize);
      wrap.removeEventListener("click", close);
    };
    wrap.addEventListener("click", close);
    if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setTimeout(close, 5000);
      return;
    }
    const COLORS = ["#f6c453", "#ff6b6b", "#4fd1c5", "#9f7aea", "#68d391", "#f687b3", "#ffffff"];
    const parts = [];
    const burst = () => {
      const x = w * (0.15 + Math.random() * 0.7), y = h * (0.12 + Math.random() * 0.35);
      const color = COLORS[(Math.random() * COLORS.length) | 0];
      for (let i = 0; i < 70; i++) {
        const a = (Math.PI * 2 * i) / 70, s = 1.5 + Math.random() * 3.5;
        parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 1, color });
      }
    };
    const start = performance.now();
    let nextBurst = 0;
    const frame = (t) => {
      if (done) return;
      const el = t - start;
      if (el < 5500 && el >= nextBurst) { burst(); nextBurst = el + 280 + Math.random() * 300; }
      ctx.clearRect(0, 0, w, h);
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.vx *= 0.985; p.vy = p.vy * 0.985 + 0.045; p.x += p.vx; p.y += p.vy; p.life -= 0.012;
        if (p.life <= 0) { parts.splice(i, 1); continue; }
        ctx.globalAlpha = p.life; ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, 2.8, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (el > 7000 && !parts.length) return close();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // ---------- Navigation ----------
  function goHome() {
    show("viewHome");
    renderHome();
    maybeNewYear();
  }

  window.addEventListener("popstate", () => {
    if (!me) return renderWho();
    goHome();
  });

  // ---------- Toast ----------
  let toastTimer;
  function toast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 2200);
  }

  // ---------- Wire up ----------
  $("fab").addEventListener("click", () => openForm(null));
  $("expenseForm").addEventListener("submit", saveForm);
  $("cancelForm").addEventListener("click", () => history.back());
  $("deleteExpense").addEventListener("click", deleteCurrent);
  $("fAmount").addEventListener("input", updateConverted);
  for (const b of $("fCurrency").children) b.addEventListener("click", () => setCurrency(b.dataset.v));
  $("openSettings").addEventListener("click", openSettings);
  $("settingsForm").addEventListener("submit", saveSettings);
  $("cancelSettings").addEventListener("click", () => history.back());
  $("switchUser").addEventListener("click", renderWho);
  $("syncBadge").addEventListener("click", () => sync());
  $("photoEgg").addEventListener("click", () => { clearTimeout(eggTimer); $("photoEgg").hidden = true; });

  window.addEventListener("online", () => sync());
  window.addEventListener("offline", () => setSync("offline"));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") sync(); });
  setInterval(() => { if (document.visibilityState === "visible") { sync(); maybeNewYear(); } }, SYNC_INTERVAL_MS);

  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW failed", e));
  }

  // ---------- Start ----------
  if (!tripCode) {
    show("viewNoCode");
    $("syncBadge").hidden = true;
    return;
  }
  if (!me) renderWho(); else goHome();
  renderBadge();
  sync();
})();
