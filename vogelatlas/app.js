/* Vogelatlas Costa Rica – App-Logik (kein Build-Schritt, keine Abhängigkeit außer Leaflet) */
(() => {
  "use strict";
  const { habitats, sites, birds } = window.VA;
  const HAB = Object.fromEntries(habitats.map((h) => [h.id, h]));
  const SITE = Object.fromEntries(sites.map((s) => [s.id, s]));
  const BIRD = Object.fromEntries(birds.map((b) => [b.id, b]));
  const MON = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
  const MON_LONG = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ───────── Speicher ─────────
  const store = {
    get(k, d) { try { const v = localStorage.getItem("va_" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("va_" + k, JSON.stringify(v)); } catch { /* voll/privat */ } },
  };
  let seen = store.get("seen", {});          // id -> { date, site, note, t }
  let imgCache = store.get("imgs", {});      // sci -> { u, t }
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

  const state = {
    month: store.get("month", new Date().getMonth() + 1), // 0 = ganzjährig
    q: "", hab: new Set(), site: "", status: "all", sort: "chance", onlySeason: false, onlyEndemic: false,
    focus: null,          // Vogel-ID, der auf der Karte hervorgehoben wird
    view: "viewBirds",
  };

  // ───────── Wahrscheinlichkeit ─────────
  const lik = (b, m) => (m ? +b.months[m - 1] : Math.max(...[...b.months].map(Number)));
  const siteF = (b, site) => (site ? b.sites[site] || 0 : Math.max(...Object.values(b.sites)));
  const score = (b, site, m) => siteF(b, site) * lik(b, m);
  function chance(sc, l) {
    if (sc >= 6) return { c: 3, t: "sehr gut" };
    if (sc >= 4) return { c: 2, t: "gut" };
    if (sc >= 2) return { c: 1, t: "möglich" };
    if (sc >= 1) return { c: 1, t: "selten" };
    return { c: 0, t: l === 0 ? "außerhalb der Saison" : "kaum" };
  }
  const monthName = () => (state.month ? MON_LONG[state.month - 1] : "Ganzjahr");
  const title = (b) => b.de || b.en;
  const sub = (b) => (b.de ? `${b.en} · ` : "") + b.sci;
  const isSeen = (id) => !!seen[id];

  // ───────── Fotos (Wikipedia) ─────────
  const WP = "https://en.wikipedia.org/w/api.php";
  const CM = "https://commons.wikimedia.org/w/api.php";
  const thumb = (b) => (imgCache[b.sci] && imgCache[b.sci].u) || "";
  let thumbJob = null;

  async function wpThumbs(titles) {
    const out = {};
    for (let i = 0; i < titles.length; i += 40) {
      const chunk = titles.slice(i, i + 40);
      const url = `${WP}?action=query&format=json&origin=*&redirects=1&prop=pageimages&piprop=thumbnail&pithumbsize=640&titles=${encodeURIComponent(chunk.map((c) => c.t).join("|"))}`;
      const j = await (await fetch(url)).json();
      const q = j.query || {};
      const norm = {}, redir = {};
      (q.normalized || []).forEach((n) => (norm[n.from] = n.to));
      (q.redirects || []).forEach((r) => (redir[r.from] = r.to));
      const byTitle = {};
      Object.values(q.pages || {}).forEach((p) => { byTitle[p.title] = p; });
      chunk.forEach((c) => {
        let t = c.t; if (norm[t]) t = norm[t]; if (redir[t]) t = redir[t];
        const p = byTitle[t];
        out[c.key] = p && p.thumbnail ? p.thumbnail.source : "";
      });
    }
    return out;
  }

  function ensureThumbs() {
    if (thumbJob) return thumbJob;
    const WEEK = 7 * 864e5, now = Date.now();
    const need = birds.filter((b) => { const c = imgCache[b.sci]; return !c || (!c.u && now - c.t > WEEK); });
    if (!need.length || !navigator.onLine) return Promise.resolve();
    thumbJob = (async () => {
      try {
        const r1 = await wpThumbs(need.map((b) => ({ key: b.sci, t: b.sci })));
        const miss = need.filter((b) => !r1[b.sci]);
        let r2 = {};
        if (miss.length) r2 = await wpThumbs(miss.map((b) => ({ key: b.sci, t: b.en.replace(/\s*\(.*\)/, "") })));
        need.forEach((b) => { imgCache[b.sci] = { u: r1[b.sci] || r2[b.sci] || "", t: now }; });
        store.set("imgs", imgCache);
        paintImages();
      } catch { /* offline oder gesperrt: Platzhalter bleiben */ }
      finally { thumbJob = null; }
    })();
    return thumbJob;
  }

  function paintImages(root = document) {
    root.querySelectorAll("img[data-sci]").forEach((img) => {
      const b = birds.find((x) => x.sci === img.dataset.sci);
      const u = b && thumb(b);
      if (u && img.getAttribute("src") !== u) img.src = u;
    });
  }
  // Bilder blenden erst ein, wenn sie geladen sind; Fehler lassen den Platzhalter stehen.
  document.addEventListener("load", (e) => { if (e.target.tagName === "IMG" && e.target.dataset.sci) e.target.classList.add("ok"); }, true);
  document.addEventListener("error", (e) => { if (e.target.tagName === "IMG" && e.target.dataset.sci) e.target.classList.remove("ok"); }, true);

  const imgTag = (b, cls = "") => {
    const u = thumb(b);
    return `<img data-sci="${esc(b.sci)}" ${u ? `src="${esc(u)}"` : ""} alt="${esc(title(b))}" loading="lazy" crossorigin="anonymous" class="${cls}">`;
  };
  const noImg = (b) => `<div class="noimg">🐦<small>${esc(b.fam)}</small></div>`;

  async function commonsGallery(b) {
    const base = `${CM}?action=query&format=json&origin=*&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=420&iiextmetadatafilter=Artist|LicenseShortName`;
    const pick = (j) => Object.values((j.query && j.query.pages) || {})
      .filter((p) => p.imageinfo && /^image\/(jpeg|png)$/.test(p.imageinfo[0].mime))
      .sort((a, c) => (a.index || 0) - (c.index || 0));
    let pages = [];
    try {
      const cat = await (await fetch(`${base}&generator=categorymembers&gcmtitle=${encodeURIComponent("Category:" + b.sci)}&gcmtype=file&gcmlimit=12`)).json();
      pages = pick(cat);
    } catch { /* ignorieren */ }
    if (pages.length < 4) {
      try {
        const s = await (await fetch(`${base}&generator=search&gsrnamespace=6&gsrlimit=12&gsrsearch=${encodeURIComponent('"' + b.sci + '" filetype:bitmap')}`)).json();
        const seenT = new Set(pages.map((p) => p.title));
        pages = pages.concat(pick(s).filter((p) => !seenT.has(p.title)));
      } catch { /* ignorieren */ }
    }
    return pages.slice(0, 6).map((p) => {
      const ii = p.imageinfo[0], m = ii.extmetadata || {};
      const strip = (h) => { const d = document.createElement("div"); d.innerHTML = h || ""; return d.textContent.trim(); };
      return { src: ii.thumburl, page: ii.descriptionurl, who: strip(m.Artist && m.Artist.value).slice(0, 60), lic: strip(m.LicenseShortName && m.LicenseShortName.value) };
    });
  }

  // ───────── Filter ─────────
  function filtered(opts = {}) {
    const q = state.q.trim().toLowerCase();
    return birds.filter((b) => {
      if (q && !(`${b.de} ${b.en} ${b.sci} ${b.fam}`.toLowerCase().includes(q))) return false;
      if (state.hab.size && !b.hab.some((h) => state.hab.has(h))) return false;
      if (!opts.ignoreSite && state.site && !b.sites[state.site]) return false;
      if (state.status === "seen" && !isSeen(b.id)) return false;
      if (state.status === "open" && isSeen(b.id)) return false;
      if (state.onlySeason && state.month && lik(b, state.month) === 0) return false;
      if (state.onlyEndemic && !b.flags.includes("e")) return false;
      return true;
    });
  }

  // ───────── Liste ─────────
  function monthBar(b) {
    return `<div class="mbar" aria-hidden="true">${[...b.months].map((l, i) => `<i data-l="${l}" class="${i + 1 === state.month ? "cur" : ""}" title="${MON_LONG[i]}"></i>`).join("")}</div>`;
  }
  function flagBadges(b) {
    const o = [];
    if (b.flags.includes("e")) o.push("⭐ Endemit");
    if (b.flags.includes("z")) o.push("✈ Zugvogel");
    if (b.flags.includes("n")) o.push("🌙 nachts");
    if (b.flags.includes("s")) o.push("selten");
    return o;
  }
  function renderGrid() {
    let list = filtered();
    const m = state.month, site = state.site;
    const key = (b) => score(b, site, m);
    if (state.sort === "name") list.sort((a, b) => title(a).localeCompare(title(b), "de"));
    else if (state.sort === "fam") list.sort((a, b) => a.fam.localeCompare(b.fam, "de") || title(a).localeCompare(title(b), "de"));
    else list.sort((a, b) => key(b) - key(a) || title(a).localeCompare(title(b), "de"));

    const seenN = birds.filter((b) => isSeen(b.id)).length;
    $("count").textContent = `${list.length} von ${birds.length} Arten · ${monthName()}${site ? " · " + SITE[site].name : ""}`;
    $("topStats").textContent = `${seenN} von ${birds.length} gesehen`;

    let html = "", lastFam = "";
    for (const b of list) {
      if (state.sort === "fam" && b.fam !== lastFam) { html += `<h3 class="famhead">${esc(b.fam)}</h3>`; lastFam = b.fam; }
      const sc = key(b), ch = chance(sc, lik(b, m));
      const bd = flagBadges(b).slice(0, 2).map((t) => `<span class="badge">${t}</span>`).join("");
      html += `<article class="bcard ${isSeen(b.id) ? "seen" : ""}" data-id="${b.id}" tabindex="0">
        <div class="ph">${noImg(b)}${imgTag(b)}<div class="badges">${bd}</div>
          <button class="tick ${isSeen(b.id) ? "on" : ""}" data-tick="${b.id}" aria-label="${esc(title(b))} gesehen" aria-pressed="${isSeen(b.id)}">${isSeen(b.id) ? "✓" : ""}</button></div>
        <div class="bmeta"><h3>${esc(title(b))}</h3><div class="sci">${esc(sub(b))}</div>
          <div class="chance c${ch.c}">${m ? MON[m - 1] + ": " : ""}${ch.t}</div>${monthBar(b)}</div>
      </article>`;
    }
    $("birdGrid").innerHTML = html || `<p class="muted">Keine Art passt zu diesen Filtern.</p>`;
    paintImages($("birdGrid"));
  }

  // ───────── Gesehen ─────────
  function setSeen(id, on, extra) {
    if (on) seen[id] = { date: today(), site: state.site || "", note: "", t: Date.now(), ...(seen[id] || {}), ...(extra || {}) };
    else delete seen[id];
    store.set("seen", seen);
    refreshAll();
  }
  function toggleSeen(id) {
    const on = !isSeen(id);
    setSeen(id, on);
    toast(on ? `✓ ${title(BIRD[id])} auf deiner Liste` : `${title(BIRD[id])} von der Liste entfernt`);
  }

  // ───────── Detailblatt ─────────
  let sheetOpenId = null;
  function openSheet(id, push = true) {
    const b = BIRD[id]; if (!b) return;
    sheetOpenId = id;
    const m = state.month;
    const hs = b.hab.map((h) => `<span class="fact">${HAB[h].emoji} ${esc(HAB[h].name)}</span>`).join("");
    const fl = flagBadges(b).map((t) => `<span class="fact">${t}</span>`).join("");
    const sitesSorted = Object.entries(b.sites).sort((a, c) => c[1] * lik(b, m) - a[1] * lik(b, m) || c[1] - a[1]);
    const siteRows = sitesSorted.map(([sid, f]) => {
      const ch = chance(f * lik(b, m), lik(b, m));
      return `<div class="siteli" data-focus-site="${sid}"><span class="dot" style="background:${["#d7ddd9", "#cfe6b6", "#7cc17a", "#1f8a4c"][ch.c]}"></span>
        <div class="t"><b>${esc(SITE[sid].name)}</b><span>${["", "mit Glück", "gute Chance", "Standardort"][f]} · ${m ? MON[m - 1] + ": " : ""}${ch.t}</span></div><span>›</span></div>`;
    }).join("");
    const s = seen[id];
    const siteOpts = `<option value="">– Ort wählen –</option>` + sites.map((x) => `<option value="${x.id}" ${s && s.site === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("") + `<option value="_other" ${s && s.site === "_other" ? "selected" : ""}>Anderer Ort</option>`;
    const sci = b.sci.replace(/ /g, "_");
    const u = thumb(b);
    $("sheetContent").innerHTML = `
      <div class="hero">${noImg(b)}${u ? `<img data-sci="${esc(b.sci)}" src="${esc(u)}" alt="${esc(title(b))}" crossorigin="anonymous" class="ok">` : ""}</div>
      <div class="dbody">
        <div><h2 id="sheetTitle">${esc(title(b))}</h2><div class="sci">${esc(sub(b))}</div>
          <p class="credit">Foto: Wikipedia/Wikimedia Commons – Urheber & Lizenz auf der Quellseite</p></div>
        <div class="facts"><span class="fact">Familie: ${esc(b.fam)}</span>${hs}${fl}<span class="fact">🕒 ${esc(b.time)}</span></div>
        <p>${esc(b.tip)}</p>
        <div class="seenbox ${s ? "on" : ""}" id="seenbox">
          <label class="bigcheck"><input type="checkbox" id="seenChk" ${s ? "checked" : ""}> Gesehen / gehört</label>
          ${s ? `<label>Datum<input type="date" id="seenDate" value="${esc(s.date || today())}"></label>
          <label>Ort<select id="seenSite">${siteOpts}</select></label>
          <label>Notiz<textarea id="seenNote" rows="2" placeholder="z. B. Lodge, Guide, Verhalten …">${esc(s.note || "")}</textarea></label>` : ""}
        </div>
        <div><h3>Wann? <span class="muted">(Dunkel = beste Zeit)</span></h3>
          <div class="mchart">${[...b.months].map((l, i) => `<div class="${i + 1 === m ? "cur" : ""}"><i data-l="${l}"></i>${MON[i][0]}</div>`).join("")}</div>
          <p class="muted" style="margin-top:4px">${m ? `Im ${MON_LONG[m - 1]}: <b>${chance(siteF(b) * lik(b, m), lik(b, m)).t}</b> (besten Ort vorausgesetzt).` : ""} Tageszeit: ${esc(b.time)}.</p></div>
        <div><h3>Wo?</h3>${siteRows}
          <div class="row" style="margin-top:8px"><button class="btn" id="btnShowMap">🗺️ Auf der Karte zeigen</button></div></div>
        <div><h3>Weitere Fotos</h3><div id="gallery" class="muted">lädt …</div></div>
        <div class="links">
          <a href="https://en.wikipedia.org/wiki/${encodeURIComponent(sci)}" target="_blank" rel="noopener">Wikipedia</a>
          <a href="https://commons.wikimedia.org/wiki/Category:${encodeURIComponent(sci)}" target="_blank" rel="noopener">Alle Fotos (Commons)</a>
          <a href="https://xeno-canto.org/explore?query=${encodeURIComponent(b.sci + ' cnt:"costa rica"')}" target="_blank" rel="noopener">🔊 Stimme (xeno-canto)</a>
          <a href="https://www.inaturalist.org/search?q=${encodeURIComponent(b.sci)}" target="_blank" rel="noopener">iNaturalist</a>
        </div>
      </div>`;
    $("sheet").hidden = false;
    document.body.style.overflow = "hidden";
    if (push) history.pushState({ sheet: id }, "");

    $("seenChk").onchange = (e) => { setSeen(id, e.target.checked); openSheet(id, false); };
    if (s) {
      $("seenDate").onchange = (e) => setSeen(id, true, { date: e.target.value });
      $("seenSite").onchange = (e) => setSeen(id, true, { site: e.target.value });
      $("seenNote").onchange = (e) => setSeen(id, true, { note: e.target.value });
    }
    $("btnShowMap").onclick = () => { closeSheet(); focusBird(id); };
    $("sheetContent").querySelectorAll("[data-focus-site]").forEach((el) => el.onclick = () => { closeSheet(); focusBird(id, el.dataset.focusSite); });
    if (!u) ensureThumbs().then(() => { if (sheetOpenId === id && thumb(b)) openSheetHero(b); });

    commonsGallery(b).then((g) => {
      if (sheetOpenId !== id) return;
      const box = $("gallery"); if (!box) return;
      if (!g.length) { box.innerHTML = `<span class="muted">Keine weiteren Fotos gefunden (offline?). Über „Alle Fotos (Commons)“ unten findest du mehr.</span>`; return; }
      box.className = "";
      box.innerHTML = `<div class="gal">${g.map((x) => `<a href="${esc(x.page)}" target="_blank" rel="noopener"><img src="${esc(x.src)}" alt="${esc(title(b))}" loading="lazy" crossorigin="anonymous"></a>`).join("")}</div>
        <p class="credit" style="margin-top:6px">Quelle: Wikimedia Commons. ${g.map((x, i) => `${i + 1}: ${esc(x.who || "unbekannt")} (${esc(x.lic || "Lizenz siehe Seite")})`).join(" · ")}</p>`;
    }).catch(() => { const box = $("gallery"); if (box) box.textContent = "Fotos gerade nicht erreichbar."; });
  }
  function openSheetHero(b) {
    const h = $("sheetContent").querySelector(".hero"); if (!h || h.querySelector("img")) return;
    h.insertAdjacentHTML("beforeend", `<img data-sci="${esc(b.sci)}" src="${esc(thumb(b))}" alt="${esc(title(b))}" crossorigin="anonymous" class="ok">`);
  }
  function closeSheet(fromPop) {
    if (!$("sheet").hidden) {
      $("sheet").hidden = true; document.body.style.overflow = ""; sheetOpenId = null;
      if (!fromPop && history.state && history.state.sheet) history.back();
    }
  }
  window.addEventListener("popstate", () => closeSheet(true));
  $("sheet").addEventListener("click", (e) => { if (e.target.closest("[data-close]")) closeSheet(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeSheet(); closeSitePanel(); } });

  // ───────── Karte ─────────
  let map = null, layer = null, outlineShown = false;
  const OUTLINE = [[11.07, -85.71], [11.21, -85.62], [11.12, -85.5], [11.0, -85.05], [11.03, -84.7], [10.95, -84.35], [10.78, -83.9], [10.77, -83.58], [10.2, -83.3], [10.0, -83.03], [9.65, -82.76], [9.57, -82.56], [9.5, -82.9], [9.2, -82.85], [9.05, -82.78], [8.7, -82.88], [8.4, -83.0], [8.12, -82.97], [8.04, -82.87], [8.38, -83.14], [8.64, -83.17], [8.4, -83.3], [8.45, -83.7], [8.7, -83.67], [9.15, -83.72], [9.43, -84.16], [9.62, -84.63], [9.98, -84.83], [10.15, -85.15], [10.0, -85.3], [9.83, -84.94], [9.57, -85.1], [9.88, -85.53], [10.3, -85.84], [10.65, -85.8], [10.95, -85.88]];
  const COL = ["#9aa5a0", "#a8d68a", "#4fae5e", "#13703c"];

  function initMap() {
    if (map) return;
    map = L.map("map", { minZoom: 6, maxZoom: 15, zoomSnap: 0.25, zoomControl: true, attributionControl: true });
    map.fitBounds([[8.0, -86.0], [11.25, -82.55]]);
    const osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, crossOrigin: true, attribution: "© OpenStreetMap-Mitwirkende" });
    const topo = L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", { maxZoom: 17, subdomains: "abc", attribution: "© OpenStreetMap, SRTM | Darstellung © OpenTopoMap (CC-BY-SA)" });
    osm.addTo(map);
    L.control.layers({ "Straßenkarte": osm, "Topografisch (Höhen)": topo }, null, { position: "topright" }).addTo(map);
    let errs = 0;
    osm.on("tileerror", () => {
      if (++errs === 3 && !outlineShown) {
        outlineShown = true;
        L.polygon(OUTLINE, { color: "#5b8a6d", weight: 2, fillColor: "#e3eedd", fillOpacity: 1, interactive: false }).addTo(map).bringToBack();
        toast("Kein Internet: schematische Umrisskarte");
      }
    });
    layer = L.layerGroup().addTo(map);
    map.on("click", closeSitePanel);
  }

  function siteMarkers() {
    layer.clearLayers();
    const m = state.month, focus = state.focus && BIRD[state.focus];
    const pool = filtered({ ignoreSite: true });
    const rows = sites.map((s) => {
      if (focus) {
        const f = focus.sites[s.id] || 0, sc = f * lik(focus, m), ch = chance(sc, lik(focus, m));
        return { s, n: f ? ["", "1", "2", "3"][f] : "", col: f ? COL[ch.c] : "#c9d1cd", size: f ? 22 + f * 8 : 14, tip: `${s.name}<br>${f ? ["", "mit Glück", "gute Chance", "Standardort"][f] + " · " + ch.t : "kommt hier kaum vor"}`, dim: !f };
      }
      const n = pool.filter((b) => score(b, s.id, m) >= 4).length;
      const col = n >= 20 ? COL[3] : n >= 8 ? COL[2] : n >= 1 ? COL[1] : COL[0];
      return { s, n, col, size: 26 + Math.min(n, 40) * 0.55, tip: `${s.name}<br>${n} Arten mit guter Chance${state.month ? " im " + MON_LONG[state.month - 1] : ""}` };
    });
    rows.forEach((r) => {
      const icon = L.divIcon({ className: "", iconSize: [r.size, r.size], html: `<div class="mk" style="width:${r.size}px;height:${r.size}px;background:${r.col};${r.dim ? "opacity:.65" : ""}">${r.dim ? "" : r.n}</div>` });
      const mk = L.marker([r.s.lat, r.s.lon], { icon, riseOnHover: true, keyboard: true, title: r.s.name }).addTo(layer);
      mk.bindTooltip(r.tip, { direction: "top", className: "vtip", offset: [0, -r.size / 2] });
      mk.on("click", (e) => { L.DomEvent.stopPropagation(e); openSitePanel(r.s.id); });
    });
    // Legende & Banner
    if (focus) {
      $("legend").innerHTML = `<div><b>Chance für ${esc(title(focus))}${m ? " im " + MON_LONG[m - 1] : ""}</b></div>` +
        [["sehr gut", 3], ["gut", 2], ["möglich/selten", 1], ["Saison unpassend", 0]].map(([t, c]) => `<div><i style="background:${COL[c]}"></i>${t}</div>`).join("") + `<div><i style="background:#c9d1cd"></i>kommt hier nicht vor</div><div class="muted">Zahl: 3 Standardort · 2 gute Chance · 1 mit Glück</div>`;
      $("mapBanner").hidden = false;
      $("mapBanner").innerHTML = `<b>🐦 ${esc(title(focus))}</b><button id="bannerInfo">Details</button><button id="bannerClear">✕</button>`;
      $("bannerInfo").onclick = () => openSheet(focus.id);
      $("bannerClear").onclick = () => { state.focus = null; refreshMap(); };
    } else {
      $("legend").innerHTML = `<div><b>Zahl = Arten mit guter Chance${m ? " im " + MON_LONG[m - 1] : ""}</b></div><div><i style="background:${COL[3]}"></i>sehr viele (20+)</div><div><i style="background:${COL[2]}"></i>viele (8+)</div><div><i style="background:${COL[1]}"></i>einige</div>`;
      $("mapBanner").hidden = true;
    }
  }
  function refreshMap() { if (map) { siteMarkers(); if (!$("sitePanel").hidden) openSitePanel(sitePanelId, true); } }

  let sitePanelId = null;
  function openSitePanel(id, keep) {
    const s = SITE[id]; sitePanelId = id;
    const m = state.month;
    const list = filtered({ ignoreSite: true }).filter((b) => b.sites[id]).map((b) => ({ b, sc: score(b, id, m) })).filter((x) => x.sc >= 1).sort((a, c) => c.sc - a.sc || title(a.b).localeCompare(title(c.b), "de"));
    const good = list.filter((x) => x.sc >= 4).length;
    $("sitePanel").innerHTML = `<button class="x" aria-label="Schließen" id="spX">✕</button>
      <h2>${esc(s.name)}</h2>
      <p class="muted">${esc(s.region)} · ${esc(s.elev)}</p>
      <div class="facts" style="margin:6px 0">${s.hab.split(" ").map((h) => `<span class="fact">${HAB[h].emoji} ${esc(HAB[h].name)}</span>`).join("")}</div>
      <p><b>Beste Zeit:</b> ${esc(s.best)}</p><p class="muted">${esc(s.note)}</p>
      <h3 style="margin:10px 0 2px">${good} Arten mit guter Chance${m ? " im " + MON_LONG[m - 1] : ""} <span class="muted">(${list.length} insgesamt)</span></h3>
      ${list.map(({ b, sc }) => { const ch = chance(sc, lik(b, m)); const u = thumb(b); return `<div class="sitebird" data-id="${b.id}">
        ${u ? `<img class="mini" data-sci="${esc(b.sci)}" src="${esc(u)}" alt="" crossorigin="anonymous">` : `<span class="mini"></span>`}
        <div class="t"><b>${esc(title(b))}</b><span class="chance c${ch.c}">${ch.t}</span></div>
        <input type="checkbox" data-seen="${b.id}" ${isSeen(b.id) ? "checked" : ""} aria-label="gesehen"></div>`; }).join("") || `<p class="muted">Keine Arten für diese Filter.</p>`}`;
    $("sitePanel").hidden = false;
    if (!keep) { $("sitePanel").scrollTop = 0; map.panTo([s.lat, s.lon], { animate: true }); }
    $("spX").onclick = closeSitePanel;
    $("sitePanel").querySelectorAll(".sitebird .t, .sitebird .mini").forEach((el) => el.onclick = () => openSheet(el.closest(".sitebird").dataset.id));
    $("sitePanel").querySelectorAll("[data-seen]").forEach((el) => el.onchange = () => { setSeen(el.dataset.seen, el.checked); toast(el.checked ? "✓ gesehen" : "entfernt"); });
  }
  function closeSitePanel() { $("sitePanel").hidden = true; sitePanelId = null; }

  function focusBird(id, siteId) {
    state.focus = id;
    showView("viewMap");
    refreshMap();
    const b = BIRD[id];
    if (siteId) { openSitePanel(siteId); return; }
    const pts = Object.keys(b.sites).map((k) => [SITE[k].lat, SITE[k].lon]);
    if (pts.length) map.fitBounds(pts, { padding: [60, 60], maxZoom: 9 });
  }

  // ───────── Meine Liste ─────────
  function renderSeen() {
    const ids = Object.keys(seen).filter((id) => BIRD[id]);
    const n = ids.length, tot = birds.length;
    const sub = (f) => { const a = birds.filter(f); return [a.filter((b) => isSeen(b.id)).length, a.length]; };
    const [en, et] = sub((b) => b.flags.includes("e")), [zn, zt] = sub((b) => b.flags.includes("z"));
    $("seenSummary").innerHTML = `<div class="big">${n} <span class="muted" style="font-size:16px;font-weight:400">von ${tot} Arten</span></div>
      <div class="bar"><b style="width:${(100 * n / tot).toFixed(1)}%"></b></div>
      <p class="muted" style="margin-top:6px">⭐ Endemiten ${en}/${et} · ✈ Zugvögel ${zn}/${zt}</p>`;
    const hrows = habitats.map((h) => { const [a, t] = sub((b) => b.hab.includes(h.id)); return `<div class="famrow"><span>${h.emoji} ${esc(h.name)}</span><span>${a}/${t}</span><div class="bar"><b style="width:${t ? (100 * a / t).toFixed(0) : 0}%"></b></div></div>`; }).join("");
    const fams = [...new Set(birds.map((b) => b.fam))].sort((a, c) => a.localeCompare(c, "de"));
    const frows = fams.map((f) => { const [a, t] = sub((b) => b.fam === f); return `<div class="famrow"><span>${esc(f)}</span><span>${a}/${t}</span><div class="bar"><b style="width:${(100 * a / t).toFixed(0)}%"></b></div></div>`; }).join("");
    $("seenFamilies").innerHTML = `<h2>Fortschritt nach Lebensraum</h2>${hrows}<details style="margin-top:8px"><summary>Nach Familie</summary>${frows}</details>`;
    ids.sort((a, c) => (seen[c].date || "").localeCompare(seen[a].date || "") || (seen[c].t || 0) - (seen[a].t || 0));
    $("seenList").innerHTML = `<h2>Meine Beobachtungen</h2>` + (ids.length ? ids.map((id) => {
      const b = BIRD[id], s = seen[id], u = thumb(b);
      const place = s.site === "_other" ? "anderer Ort" : s.site && SITE[s.site] ? SITE[s.site].name : "";
      return `<div class="seenrow" data-id="${id}">${u ? `<img data-sci="${esc(b.sci)}" src="${esc(u)}" alt="" crossorigin="anonymous">` : `<span class="mini"></span>`}
        <div class="t"><b>${esc(title(b))}</b><span>${esc([s.date, place].filter(Boolean).join(" · "))}${s.note ? " – " + esc(s.note) : ""}</span></div></div>`;
    }).join("") : `<p class="muted">Noch nichts angekreuzt. Tippe in der Vogelliste auf den Kreis oben rechts im Foto oder öffne eine Art und setze den Haken „Gesehen“.</p>`);
  }

  function exportJSON() {
    const blob = new Blob([JSON.stringify({ app: "vogelatlas", version: 1, exported: new Date().toISOString(), seen }, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `vogelatlas-${today()}.json`; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function importJSON(file) {
    try {
      const j = JSON.parse(await file.text());
      const inc = j.seen || {};
      let added = 0;
      for (const [id, v] of Object.entries(inc)) {
        if (!BIRD[id] || typeof v !== "object") continue;
        if (!seen[id]) added++;
        if (!seen[id] || (v.t || 0) > (seen[id].t || 0)) seen[id] = { date: String(v.date || ""), site: String(v.site || ""), note: String(v.note || ""), t: +v.t || Date.now() };
      }
      store.set("seen", seen); refreshAll(); toast(`Import: ${added} neue Arten`);
    } catch { toast("Datei konnte nicht gelesen werden"); }
  }
  async function copyText() {
    const ids = Object.keys(seen).filter((id) => BIRD[id]).sort((a, c) => title(BIRD[a]).localeCompare(title(BIRD[c]), "de"));
    const txt = `Meine Vögel in Costa Rica (${ids.length}/${birds.length})\n` + ids.map((id) => `✓ ${title(BIRD[id])} (${BIRD[id].sci})${seen[id].date ? " – " + seen[id].date : ""}`).join("\n");
    try { await navigator.clipboard.writeText(txt); toast("Liste kopiert"); } catch { prompt("Liste kopieren:", txt); }
  }
  async function preload() {
    const msg = $("preloadMsg");
    if (!navigator.onLine) { msg.textContent = "Du bist offline."; return; }
    msg.textContent = "Suche Fotos …";
    await ensureThumbs();
    const urls = birds.map(thumb).filter(Boolean);
    let done = 0;
    const work = async () => { while (urls.length) { const u = urls.pop(); try { await fetch(u, { mode: "cors" }); } catch { /* weiter */ } msg.textContent = `Fotos gespeichert: ${++done}`; } };
    await Promise.all([work(), work(), work(), work()]);
    msg.textContent = `Fertig: ${done} Fotos stehen jetzt auch offline zur Verfügung (sofern der Browser sie behält).`;
  }

  // ───────── Navigation & UI ─────────
  function showView(id) {
    state.view = id;
    document.querySelectorAll(".view").forEach((v) => (v.hidden = v.id !== id));
    document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.view === id));
    if (id === "viewMap") { initMap(); siteMarkers(); setTimeout(() => map.invalidateSize(), 50); }
    if (id === "viewSeen") renderSeen();
    window.scrollTo(0, 0);
  }
  function refreshAll() {
    renderGrid();
    if (state.view === "viewSeen") renderSeen();
    if (map) refreshMap();
    if (sheetOpenId && !$("sheet").hidden) { /* Detail bleibt wie es ist */ }
  }
  let toastT;
  function toast(t) { const el = $("toast"); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (el.hidden = true), 2200); }

  function init() {
    // Monat
    $("monthSel").innerHTML = `<option value="0">Ganzjahr</option>` + MON_LONG.map((n, i) => `<option value="${i + 1}">${n}</option>`).join("");
    $("monthSel").value = state.month;
    $("monthSel").onchange = (e) => { state.month = +e.target.value; store.set("month", state.month); refreshAll(); };
    // Orte
    $("siteSel").innerHTML = `<option value="">Alle Orte</option>` + sites.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
    $("siteSel").onchange = (e) => { state.site = e.target.value; renderGrid(); };
    $("statusSel").onchange = (e) => { state.status = e.target.value; refreshAll(); };
    $("sortSel").onchange = (e) => { state.sort = e.target.value; renderGrid(); };
    let qt; $("q").oninput = (e) => { clearTimeout(qt); qt = setTimeout(() => { state.q = e.target.value; renderGrid(); }, 120); };
    $("onlySeason").onchange = (e) => { state.onlySeason = e.target.checked; renderGrid(); };
    $("onlyEndemic").onchange = (e) => { state.onlyEndemic = e.target.checked; renderGrid(); };
    // Habitate
    $("habChips").innerHTML = habitats.map((h) => `<button class="chip" data-hab="${h.id}" title="${esc(h.info)}">${h.emoji} ${esc(h.name)}</button>`).join("");
    $("habChips").onclick = (e) => {
      const c = e.target.closest("[data-hab]"); if (!c) return;
      const id = c.dataset.hab; state.hab.has(id) ? state.hab.delete(id) : state.hab.add(id);
      c.classList.toggle("on", state.hab.has(id)); refreshAll();
    };
    // Raster
    $("birdGrid").onclick = (e) => {
      const t = e.target.closest("[data-tick]");
      if (t) { e.stopPropagation(); toggleSeen(t.dataset.tick); return; }
      const c = e.target.closest(".bcard"); if (c) openSheet(c.dataset.id);
    };
    $("birdGrid").onkeydown = (e) => { if (e.key === "Enter" && e.target.classList.contains("bcard")) openSheet(e.target.dataset.id); };
    $("seenList").onclick = (e) => { const r = e.target.closest(".seenrow"); if (r) openSheet(r.dataset.id); };
    document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => showView(b.dataset.view)));
    $("btnExport").onclick = exportJSON;
    $("btnShare").onclick = copyText;
    $("fileImport").onchange = (e) => { if (e.target.files[0]) importJSON(e.target.files[0]); e.target.value = ""; };
    $("btnPreload").onclick = preload;
    $("btnReset").onclick = () => { if (confirm("Wirklich alle Häkchen löschen? Das lässt sich nicht rückgängig machen (vorher exportieren!).")) { seen = {}; store.set("seen", seen); refreshAll(); } };

    renderGrid();
    ensureThumbs();
    window.addEventListener("online", ensureThumbs);
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {});
    window.VA_APP = { state, showView, focusBird, openSheet }; // fürs Debugging
  }
  init();
})();
