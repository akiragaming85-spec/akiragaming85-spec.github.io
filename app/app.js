// Akira Pubblica: app per gestire la coda di pubblicazione (Drive + Fogli Google dietro le quinte)
const CLIENT_ID = "122990366362-7f0bebnmgf0aeehmva4vg59rh5atugji.apps.googleusercontent.com";
const SCOPE = "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/spreadsheets";
const FOGLIO = "1Gvg-rfLRZknY9vU2dzGlLmD6-CbDsJc6RXgQQzU_UXc";
const CARTELLA = "1zely11smvO9TV6uTUidaUu2t3qrZtKbR";
const COLONNE = ["id","file_id","nome_file","piattaforma","programmato_per","titolo","testo","stato","link","errore","aggiornato","copertina","anteprima1","anteprima2","anteprima3","titolo_copertina","nota_copertina","statistiche","rifai_testo"];
const AUTO_COPERTINA = {instagram: "automatica", tiktok: "la metti tu quando pubblichi (scaricala)", threads: "non serve"};
const MANUALI = ["tiktok"];  // social che per ora pubblichi a mano: l'app ti prepara testo, video e copertina
const NOMI = {youtube:"YouTube", youtube_lungo:"YouTube lungo", instagram:"Instagram", facebook:"Facebook", threads:"Threads", tiktok:"TikTok"};
const STATI = {da_approvare:"Da approvare", in_coda:"In coda", in_pubblicazione:"In pubblicazione", pubblicato:"Pubblicato", errore:"Errore", scartato:"Scartato"};

let token = null, scadenza = 0, client = null, righe = [];
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));

function avviso(t, ms = 3000) { const a = $("#avviso"); a.textContent = t; a.hidden = false; clearTimeout(a._t); a._t = setTimeout(() => a.hidden = true, ms); }

// ---------- Accesso Google ----------
function preparaAccesso() {
  if (!window.google?.accounts?.oauth2) return setTimeout(preparaAccesso, 200);
  client = google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID, scope: SCOPE,
    callback: r => {
      if (r.error) { $("#nota-accesso").textContent = "Accesso non riuscito: " + r.error; return; }
      token = r.access_token; scadenza = Date.now() + (r.expires_in - 60) * 1000;
      localStorage.setItem("akira_accesso", "1");
      localStorage.setItem("akira_token", JSON.stringify({token, scadenza}));
      avvia();
    }
  });
}
function scaduto() {
  token = null; localStorage.removeItem("akira_token"); $("#accesso").hidden = false; $("#app").hidden = true; $("#menu").hidden = true; $("#aggiorna").hidden = true;
  $("#nota-accesso").textContent = "La sessione è scaduta (dura un'ora): premi il pulsante per rientrare.";
}
function accedi(silenzioso) { client.requestAccessToken({prompt: silenzioso ? "" : "select_account"}); }

async function api(url, opz = {}) {
  if (!token || Date.now() > scadenza) { scaduto(); throw new Error("Sessione scaduta: premi Accedi"); }
  const r = await fetch(url, {...opz, headers: {Authorization: "Bearer " + token, "Content-Type": "application/json", ...(opz.headers || {})}});
  if (!r.ok) throw new Error((await r.text()).slice(0, 300));
  return r.status === 204 ? null : r.json();
}

// ---------- Foglio ----------
async function caricaRighe() {
  const d = await api(`https://sheets.googleapis.com/v4/spreadsheets/${FOGLIO}/values/Coda!A2:S`);
  righe = (d.values || []).map((v, i) => { const o = {_riga: i + 2}; COLONNE.forEach((c, j) => o[c] = v[j] || ""); return o; }).filter(r => r.id);
  avvisoChiavi().catch(() => {});
}
async function avvisoChiavi() {  // il controllo giornaliero scrive qui se una chiave dei social non funziona
  const d = await api(`https://sheets.googleapis.com/v4/spreadsheets/${FOGLIO}/values/Token!A2:B`);
  const riga = (d.values || []).find(v => v[0] === "avviso_chiavi");
  const testo = riga && riga[1] ? riga[1] : "";
  let box = $("#avviso-chiavi");
  if (!testo) { if (box) box.remove(); return; }
  if (!box) { box = document.createElement("div"); box.id = "avviso-chiavi"; document.querySelector("header").after(box); }
  box.innerHTML = "⚠️ <b>Una chiave dei social non funziona</b>: i post su quel social non partiranno. Scrivi a Claude per sistemarla.<br><small>" + esc(testo) + "</small>";
}
async function salva(r, campi) {
  campi.aggiornato = new Date().toISOString().slice(0, 19);
  const dati = Object.entries(campi).map(([c, v]) => {
    const col = String.fromCharCode(65 + COLONNE.indexOf(c));
    return {range: `Coda!${col}${r._riga}`, values: [[v]]};
  });
  await api(`https://sheets.googleapis.com/v4/spreadsheets/${FOGLIO}/values:batchUpdate`, {method: "POST", body: JSON.stringify({valueInputOption: "RAW", data: dati})});
  Object.assign(r, campi);
}

// ---------- Orari ----------
const pad = n => String(n).padStart(2, "0");
function isoLocale(d) { // 2026-12-12T12:00:00+01:00
  const o = -d.getTimezoneOffset(), s = o >= 0 ? "+" : "-";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${s}${pad(Math.floor(Math.abs(o) / 60))}:${pad(Math.abs(o) % 60)}`;
}
const perInput = s => { if (!s) return ""; const d = new Date(s); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const daInput = v => isoLocale(new Date(v));

// Avvia subito la pubblicazione su GitHub (serve la chiave GitHub salvata nelle impostazioni)
async function avviaOra(comando = "pubblica") {
  const gh = localStorage.getItem("akira_github");
  if (!gh) return false;
  const r = await fetch("https://api.github.com/repos/akiragaming85-spec/pubblicazione-social/actions/workflows/pubblica.yml/dispatches", {
    method: "POST", headers: {Authorization: "Bearer " + gh, Accept: "application/vnd.github+json"},
    body: JSON.stringify({ref: "main", inputs: {comando}})});
  if (r.status !== 204) { avviso("❌ GitHub non ha avviato il lavoro (" + r.status + "): " + (await r.text()).slice(0, 120), 8000); return false; }
  return true;
}

// ---------- Visualizzazione ----------
const quando = s => { if (!s) return ""; const d = new Date(s); return d.toLocaleString("it-IT", {weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"}); };
const giorno = s => new Date(s).toLocaleDateString("it-IT", {weekday: "long", day: "numeric", month: "long"});
const pulisciNome = n => n.replace(/\.[^.]+$/, "");
const badge = p => `<span class="badge ${p}">${NOMI[p] || p}</span>`;
const statoTag = s => `<span class="stato ${s}">${STATI[s] || s}</span>`;

function perVideo(lista) {
  const g = {};
  lista.forEach(r => (g[r.file_id] ||= {nome: r.nome_file, righe: []}).righe.push(r));
  Object.values(g).forEach(v => v.righe.sort((a, b) => a.programmato_per.localeCompare(b.programmato_per)));
  return Object.entries(g);
}

function mostraApprova() {
  const lista = righe.filter(r => r.stato === "da_approvare");
  $("#n-approva").textContent = lista.length || "";
  const el = $('[data-scheda="approva"]');
  if (!lista.length) { el.innerHTML = `<div class="vuoto">🎉<br>Niente da approvare.<br>Carica un video dalla scheda <b>Carica</b>.<br><br><button class="btn" data-controlla>🔍 Ho caricato dei video: controllali subito</button></div>`; return; }
  el.innerHTML = perVideo(lista).map(([fid, v]) => `
    <div class="video" data-file="${esc(fid)}">
      <h3><span>🎬 ${esc(pulisciNome(v.nome))}</span><button class="btn verde" data-tutti="${esc(fid)}">Approva tutti</button></h3>
      ${bloccoCopertina(fid, v.righe)}
      ${v.righe.map(r => `
        <div class="post" data-id="${esc(r.id)}">
          <div class="riga">${badge(r.piattaforma)}<label class="quando">Esce il <input type="datetime-local" class="orario" value="${perInput(r.programmato_per)}"></label></div>
          ${r.piattaforma.startsWith("youtube") ? `<input type="text" class="titolo" value="${esc(r.titolo)}" placeholder="Titolo">` : ""}
          <textarea class="testo" rows="5">${esc(r.testo)}</textarea>
          ${r.rifai_testo ? `<div class="quando">✏️ L'AI sta riscrivendo il testo: pronto tra pochi minuti (premi ⟳).</div>` : `<details class="rifai"><summary>✏️ Non ti piace il testo? Fallo rifare all'AI</summary>
            <textarea class="nota-testo" rows="2" placeholder="Facoltativo. Es.: più corto, più simpatico, scrivi che è un'edizione limitata..."></textarea>
            <div class="azioni"><button class="btn grigio" data-rifaitesto>🔄 Riscrivi</button></div></details>`}
          <div class="azioni"><button class="btn grigio" data-scarta>Scarta</button>${MANUALI.includes(r.piattaforma) ? `<button class="btn grigio" data-copia="${esc(r.id)}">📋 Copia testo</button>` : `<button class="btn rosso" data-subito>⚡ Pubblica subito</button>`}<button class="btn verde" data-approva>📅 Programma</button></div>
        </div>`).join("")}
    </div>`).join("");
}

function proposte(r) {
  return ["anteprima1", "anteprima2", "anteprima3"].map(k => r[k]).filter(Boolean).map(x => { const i = x.lastIndexOf("|"); return {img: x.slice(0, i), ms: x.slice(i + 1)}; });
}
function bloccoCopertina(fid, lista) {
  const r = lista[0], p = proposte(r), scelta = r.copertina || "";
  if (r.piattaforma === "youtube_lungo") return `<div class="post copertine" data-file="${esc(fid)}"><div class="riga"><b>🖼 Miniatura</b></div>
    <div class="quando">${scelta.startsWith("file:") ? "✅ Userò la miniatura che hai caricato." : "⚠️ Nessuna miniatura: YouTube ne sceglierà una dal video."}</div>
    <div class="azioni"><button class="btn grigio" data-propria="${esc(fid)}">📷 ${scelta.startsWith("file:") ? "Cambia miniatura" : "Carica miniatura"}</button></div></div>`;
  if (scelta === "rigenera") return `<div class="post copertine" data-file="${esc(fid)}"><div class="riga"><b>Copertina</b></div>
    <div class="quando">🔄 La sto rifacendo (fotogrammi diversi, senza sottotitoli): sarà pronta tra pochi minuti (premi ⟳).</div></div>`;
  const propria = scelta.startsWith("file:");
  const dove = lista.map(x => `${NOMI[x.piattaforma]}: ${AUTO_COPERTINA[x.piattaforma] || "da cambiare a mano (scaricala)"}`).join(" · ");
  return `<div class="post copertine" data-file="${esc(fid)}">
    <div class="riga"><b>Copertina</b><span class="quando">tocca per sceglierla</span></div>
    <input type="text" class="titolo-cop" value="${esc(r.titolo_copertina)}" placeholder="Titolo sulla copertina" style="margin-bottom:8px">
    <div class="scelte">${p.map(x => `<div class="cop ${!propria && (scelta === x.ms || scelta.endsWith("|" + x.ms)) ? "scelta" : ""}" data-ms="${esc(x.ms)}"><img src="${esc(x.img)}" alt=""><span>${esc(r.titolo_copertina)}</span></div>`).join("")}
      ${propria && !scelta.includes("|") ? `<div class="propria scelta">📷<br>La tua immagine</div>` : ""}</div>
    <div class="quando" style="margin-top:6px">${esc(dove)}</div>
    <div class="azioni"><button class="btn grigio" data-scarica="${esc(fid)}">⬇️ Scarica</button><button class="btn grigio" data-propria="${esc(fid)}">📷 Usa una mia</button></div>
    <details class="rifai"><summary>Non ti piace? Fai rifare la copertina all'AI</summary>
      <textarea class="nota-cop" rows="3" placeholder="Note facoltative. Es.: momento dove tengo il robot in mano, titolo più corto... Anche vuoto va bene: propone altri fotogrammi.">${esc(r.nota_copertina)}</textarea>
      <div class="azioni"><button class="btn grigio" data-rifai="${esc(fid)}">🔄 Rifalla</button></div>
    </details>
  </div>`;
}

function mostraCoda() {
  const lista = righe.filter(r => ["in_coda", "in_pubblicazione"].includes(r.stato)).sort((a, b) => a.programmato_per.localeCompare(b.programmato_per));
  const el = $('[data-scheda="coda"]');
  if (!lista.length) { el.innerHTML = `<div class="vuoto">Nessun post in programma.</div>`; return; }
  let html = "", ultimo = "";
  const conCop = perVideo(lista.filter(r => r.stato === "in_coda" && proposte(r).length));
  if (conCop.length) html += `<div class="giorno">Copertine</div>` + conCop.map(([fid, v]) => `<div class="video"><h3><span>🎬 ${esc(pulisciNome(v.nome))}</span><button class="btn verde" data-salvacop="${esc(fid)}">Salva copertina</button></h3>${bloccoCopertina(fid, v.righe)}</div>`).join("");
  lista.forEach(r => {
    const g = giorno(r.programmato_per);
    if (g !== ultimo) { html += `<div class="giorno">${g}</div>`; ultimo = g; }
    html += `<div class="video"><div class="post"><div class="riga">${badge(r.piattaforma)}<span class="quando">${new Date(r.programmato_per).toLocaleTimeString("it-IT", {hour: "2-digit", minute: "2-digit"})}</span>${statoTag(r.stato)}</div>
      <div>${esc(pulisciNome(r.nome_file))}</div>
      ${r.stato === "in_coda" ? `<div class="riga" style="margin-top:8px"><input type="datetime-local" class="orario" value="${perInput(r.programmato_per)}"></div>
      <div class="azioni" data-id="${esc(r.id)}"><button class="btn grigio" data-indietro="${esc(r.id)}">Rimetti da approvare</button><button class="btn grigio" data-sposta="${esc(r.id)}">Salva orario</button>${MANUALI.includes(r.piattaforma) ? `</div><div class="quando" style="margin-top:6px">✋ Da pubblicare a mano: all'orario ti arriva il promemoria</div><div class="azioni"><button class="btn grigio" data-copia="${esc(r.id)}">📋 Copia testo</button><button class="btn grigio" data-video="${esc(r.id)}">⬇️ Video</button><button class="btn verde" data-amano="${esc(r.id)}">✔ Pubblicato</button>` : `<button class="btn rosso" data-ora="${esc(r.id)}">⚡ Subito</button>`}</div>` : ""}</div></div>`;
  });
  el.innerHTML = html;
}

const stat = r => { try { return JSON.parse(r.statistiche || "null"); } catch { return null; } };
const n = x => x == null ? "–" : x >= 10000 ? (x / 1000).toFixed(0) + "k" : x >= 1000 ? (x / 1000).toFixed(1).replace(".", ",") + "k" : String(x);
function rigaStat(s) {
  if (!s) return "";
  return `<div class="statistiche"><span>👁 ${n(s.v)}</span><span>❤️ ${n(s.l)}</span><span>💬 ${n(s.c)}</span></div>`;
}
function riepilogoStat() {  // ultimi 7 giorni: totali per social e post migliore
  const da = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const lista = righe.filter(r => r.stato === "pubblicato" && stat(r) && r.programmato_per.slice(0, 10) >= da);
  if (!lista.length) return "";
  const per = {};
  lista.forEach(r => { const s = stat(r), p = (per[r.piattaforma] ||= {v: 0, l: 0, c: 0}); p.v += s.v || 0; p.l += s.l || 0; p.c += s.c || 0; });
  const migliore = lista.reduce((a, b) => (stat(b).v || 0) > (stat(a).v || 0) ? b : a);
  const max = Math.max(...Object.values(per).map(p => p.v), 1);
  return `<div class="video"><div class="post"><div class="riga"><b>📊 Ultimi 7 giorni</b></div>
    ${Object.entries(per).sort((a, b) => b[1].v - a[1].v).map(([p, t]) => `<div class="barra-stat">${badge(p)}<div class="barra-v"><i style="width:${Math.round(t.v / max * 100)}%"></i></div><span>👁 ${n(t.v)} · ❤️ ${n(t.l)} · 💬 ${n(t.c)}</span></div>`).join("")}
    <div class="quando" style="margin-top:6px">🏆 Il migliore: ${esc(pulisciNome(migliore.nome_file))} su ${NOMI[migliore.piattaforma] || migliore.piattaforma} (${n(stat(migliore).v)} visualizzazioni, ${quando(migliore.programmato_per)})</div></div></div>`;
}
function mostraEsito() {
  const lista = righe.filter(r => ["pubblicato", "errore"].includes(r.stato)).sort((a, b) => (b.aggiornato || "").localeCompare(a.aggiornato || ""));
  const ok = righe.filter(r => r.stato === "pubblicato").length, ko = righe.filter(r => r.stato === "errore").length;
  const prog = righe.filter(r => r.stato === "in_coda").length;
  const el = $('[data-scheda="esito"]');
  el.innerHTML = `<div class="riepilogo"><div><strong>${ok}</strong>Pubblicati</div><div><strong>${prog}</strong>In coda</div><div><strong style="color:${ko ? "#ff8a92" : "inherit"}">${ko}</strong>Errori</div></div>` + riepilogoStat() +
    (lista.length ? lista.map(r => `<div class="video"><div class="post">
      <div class="riga">${badge(r.piattaforma)}<span class="quando">${quando(r.programmato_per)}</span>${statoTag(r.stato)}</div>
      <div>${esc(pulisciNome(r.nome_file))}</div>
      ${r.stato === "pubblicato" ? (r.link.startsWith("http") ? `<a href="${esc(r.link)}" target="_blank" rel="noopener">Apri il post ↗</a>${rigaStat(stat(r))}` : `<div class="quando">${esc(r.link)}</div>`) : ""}
      ${r.stato === "errore" ? `<div class="errore-testo">${esc(r.errore)}</div><div class="azioni"><button class="btn grigio" data-amano="${esc(r.id)}">✔ L'ho pubblicato io</button><button class="btn grigio" data-riprova="${esc(r.id)}">Riprova</button></div>` : ""}
    </div></div>`).join("") : `<div class="vuoto">Ancora nessuna pubblicazione.</div>`);
}

function mostraTutto() { mostraApprova(); mostraCoda(); mostraEsito(); }

// GitHub a volte salta i giri automatici: se c'è lavoro in attesa, quando apri l'app lo faccio partire io
async function sveglia() {
  if (!localStorage.getItem("akira_github")) return;
  if (Date.now() - Number(localStorage.getItem("akira_sveglia") || 0) < 10 * 60e3) return;
  const scaduti = righe.some(r => r.stato === "in_coda" && r.programmato_per && new Date(r.programmato_per) < Date.now() - 10 * 60e3);
  let daAnalizzare = false;
  if (!scaduti) {
    const dir = await cartellaDaPubblicare();
    const q = encodeURIComponent(`'${dir}' in parents and trashed = false and mimeType contains 'video/' and createdTime < '${new Date(Date.now() - 10 * 60e3).toISOString()}'`);
    daAnalizzare = (await api(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true`)).files.length > 0;
  }
  if (!scaduti && !daAnalizzare) return;
  localStorage.setItem("akira_sveglia", String(Date.now()));
  if (await avviaOra("tutto")) avviso(daAnalizzare ? "⏩ C'era un video in attesa: lo sto analizzando, pronto tra pochi minuti" : "⏩ C'erano post in ritardo: li sto pubblicando ora", 6000);
}

async function aggiorna() {
  $("#aggiorna").disabled = true;
  try { await caricaRighe(); mostraTutto(); $("#stato-conn").textContent = "Aggiornato alle " + new Date().toLocaleTimeString("it-IT", {hour: "2-digit", minute: "2-digit"}); sveglia().catch(() => {}); }
  catch (e) { avviso("Errore: " + e.message, 6000); }
  $("#aggiorna").disabled = false;
}

function avvia() {
  $("#accesso").hidden = true; $("#nota-accesso").textContent = "";
  setTimeout(pulisci, 1500); $("#app").hidden = false; $("#menu").hidden = false; $("#aggiorna").hidden = false;
  aggiorna();
}

// ---------- Azioni ----------
const trova = id => righe.find(r => r.id === id);
document.addEventListener("click", async e => {
  const im = e.target.closest(".scelte .cop");
  if (im) {
    const fid = im.closest(".copertine").dataset.file;
    await salvaTitoloCop(fid);
    try { for (const r of righe.filter(x => x.file_id === fid)) await salva(r, {copertina: im.dataset.ms}); avviso("Copertina scelta"); mostraTutto(); }
    catch (err) { avviso("Errore: " + err.message, 6000); }
    return;
  }
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.salvacop) {
    b.disabled = true;
    try { await preparaCopertina(b.dataset.salvacop); avviso("✅ Copertina salvata: Instagram userà questa"); mostraTutto(); }
    catch (err) { b.disabled = false; avviso("Errore: " + err.message, 6000); }
    return;
  }
  if (b.dataset.rifai) {
    const nota = b.closest(".copertine").querySelector(".nota-cop").value.trim();
    b.disabled = true;
    try { for (const r of righe.filter(x => x.file_id === b.dataset.rifai)) await salva(r, {copertina: "rigenera", nota_copertina: nota}); let ok = false; try { ok = await avviaOra("copertine"); } catch {} avviso(ok ? "🔄 Copertina in rigenerazione: pronta tra circa 5 minuti" : "🔄 Copertina in rigenerazione: pronta entro un'ora", 5000); mostraTutto(); }
    catch (err) { b.disabled = false; avviso("Errore: " + err.message, 6000); }
    return;
  }
  if (b.dataset.scarica) { scaricaCopertina(b.dataset.scarica, b); return; }
  if (b.dataset.copia) {
    const r = trova(b.dataset.copia), box = b.closest(".post") && b.closest(".post").querySelector(".testo");
    const testo = box ? box.value : r.testo;
    try { await navigator.clipboard.writeText(testo); avviso("📋 Testo copiato: incollalo su TikTok"); }
    catch { prompt("Copia il testo:", testo); }
    return;
  }
  if (b.dataset.video) { scaricaVideo(trova(b.dataset.video), b); return; }
  if (b.dataset.propria) { scegliPropria(b.dataset.propria); return; }
  if (b.dataset.vai) {
    document.querySelectorAll("nav button").forEach(x => x.classList.toggle("attivo", x === b));
    document.querySelectorAll("[data-scheda]").forEach(s => s.hidden = s.dataset.scheda !== b.dataset.vai);
    scrollTo(0, 0); return;
  }
  const post = b.closest(".post");
  if (b.hasAttribute("data-rifaitesto")) {
    b.disabled = true;
    try {
      const nota = post.querySelector(".nota-testo").value.trim();
      await salva(trova(post.dataset.id), {rifai_testo: nota || "-"});
      let ok = false; try { ok = await avviaOra("testi"); } catch {}
      avviso(ok ? "✏️ Testo in riscrittura: pronto tra circa 3 minuti" : "✏️ Testo in riscrittura: pronto entro mezz'ora", 5000); mostraTutto();
    } catch (err) { b.disabled = false; avviso("Errore: " + err.message, 6000); }
    return;
  }
  try {
    if (b.hasAttribute("data-approva") || b.hasAttribute("data-scarta") || b.hasAttribute("data-subito")) {
      b.disabled = true; const r = trova(post.dataset.id);
      const subito = b.hasAttribute("data-subito");
      if (subito) { await pubblicaSubito(r, post); return; }
      if (b.hasAttribute("data-approva") && r.piattaforma === "instagram") {
        try { await preparaCopertina(r.file_id); } catch (err) { avviso("Copertina col titolo non creata, uso il fotogramma: " + err.message, 5000); }
      }
      const campi = {stato: b.hasAttribute("data-approva") ? "in_coda" : "scartato", testo: post.querySelector(".testo").value};
      const o = post.querySelector(".orario"); if (o && o.value && b.hasAttribute("data-approva")) campi.programmato_per = daInput(o.value);
      const t = post.querySelector(".titolo"); if (t) campi.titolo = t.value;
      await salva(r, campi); avviso(campi.stato === "in_coda" ? `✅ ${NOMI[r.piattaforma]} approvato` : "Post scartato"); mostraTutto();
    } else if (b.dataset.tutti) {
      b.disabled = true;
      try { await preparaCopertina(b.dataset.tutti); } catch (err) { avviso("Copertina col titolo non creata, uso il fotogramma: " + err.message, 5000); }
      for (const p of document.querySelectorAll(`.video[data-file="${CSS.escape(b.dataset.tutti)}"] .post`)) {
        const r = trova(p.dataset.id); const campi = {stato: "in_coda", testo: p.querySelector(".testo").value};
        const o = p.querySelector(".orario"); if (o && o.value) campi.programmato_per = daInput(o.value);
        const t = p.querySelector(".titolo"); if (t) campi.titolo = t.value;
        await salva(r, campi);
      }
      avviso("✅ Tutti approvati: partiranno agli orari indicati"); mostraTutto();
    } else if (b.dataset.sposta) {
      const v = b.closest(".post").querySelector(".orario").value;
      await salva(trova(b.dataset.sposta), {programmato_per: daInput(v)}); avviso("📅 Orario aggiornato"); mostraTutto();
    } else if (b.dataset.ora) {
      b.disabled = true; await pubblicaSubito(trova(b.dataset.ora), null);
    } else if (b.dataset.indietro) {
      await salva(trova(b.dataset.indietro), {stato: "da_approvare"}); avviso("Rimesso tra quelli da approvare"); mostraTutto();
    } else if (b.dataset.amano) {
      await salva(trova(b.dataset.amano), {stato: "pubblicato", link: "pubblicato a mano", errore: ""}); avviso("✔ Segnato come pubblicato"); mostraTutto(); pulisci();
    } else if (b.dataset.riprova) {
      await salva(trova(b.dataset.riprova), {stato: "in_coda", errore: ""}); avviso("Lo riprovo alla prossima ora"); mostraTutto();
    }
  } catch (err) { b.disabled = false; avviso("Errore: " + err.message, 6000); }
});

document.addEventListener("input", e => {
  if (e.target.classList.contains("titolo-cop")) e.target.closest(".copertine").querySelectorAll(".cop span").forEach(s => s.textContent = e.target.value);
});
async function salvaTitoloCop(fid) {
  const inp = document.querySelector(`.copertine[data-file="${CSS.escape(fid)}"] .titolo-cop`);
  if (!inp) return;
  for (const r of righe.filter(x => x.file_id === fid)) if (r.titolo_copertina !== inp.value) await salva(r, {titolo_copertina: inp.value});
}

// Disegna la copertina finale (fotogramma in piena risoluzione + titolo) e restituisce un'immagine JPEG
async function disegnaCopertina(fid) {
  const r = righe.find(x => x.file_id === fid);
  const ms = parseInt((r.copertina || "").split("|").pop()) || parseInt(proposte(r)[0]?.ms || "0");
  if (!token || Date.now() > scadenza) { scaduto(); throw new Error("Sessione scaduta"); }
  let sorgente;
  try {
    const v = document.createElement("video");
    v.crossOrigin = "anonymous"; v.muted = true; v.preload = "auto"; v.playsInline = true;
    v.src = `https://www.googleapis.com/drive/v3/files/${fid}?alt=media&access_token=${encodeURIComponent(token)}`;
    await new Promise((ok, ko) => { v.onloadedmetadata = ok; v.onerror = () => ko(new Error("video non leggibile")); setTimeout(() => ko(new Error("tempo scaduto")), 30000); });
    v.currentTime = ms / 1000;
    await new Promise(ok => v.onseeked = ok);
    sorgente = {el: v, w: v.videoWidth, h: v.videoHeight};
  } catch {
    const p = proposte(r).find(x => x.ms == ms) || proposte(r)[0];
    if (!p) throw new Error("nessun fotogramma disponibile");
    const img = new Image(); img.src = p.img; await img.decode();
    sorgente = {el: img, w: img.naturalWidth, h: img.naturalHeight};
  }
  const W = 1080, H = 1920, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const x = cv.getContext("2d");
  const sc = Math.max(W / sorgente.w, H / sorgente.h);
  x.drawImage(sorgente.el, (W - sorgente.w * sc) / 2, (H - sorgente.h * sc) / 2, sorgente.w * sc, sorgente.h * sc);
  const titolo = (r.titolo_copertina || "").toUpperCase().trim();
  if (titolo) {
    try { await document.fonts.load('100px "Anton"'); } catch {}
    const FONT = '"Anton", Impact, "Arial Black", sans-serif';
    let size = 150; x.textAlign = "center"; x.textBaseline = "top"; x.lineJoin = "round";
    let righeT;
    do {
      x.font = `${size}px ${FONT}`;
      righeT = []; let riga = "";
      for (const p of titolo.split(/\s+/)) { const prova = riga ? riga + " " + p : p; if (x.measureText(prova).width > W * 0.86 && riga) { righeT.push(riga); riga = p; } else riga = prova; }
      righeT.push(riga); size -= 8;
    } while ((righeT.length > 3 || righeT.some(t => x.measureText(t).width > W * 0.92)) && size > 70);
    size += 8; x.font = `${size}px ${FONT}`;
    let y = H * 0.1;
    for (const t of righeT) {
      // contorno nero spesso + ombra, testo bianco: leggibile su qualsiasi sfondo
      x.shadowColor = "rgba(0,0,0,.8)"; x.shadowBlur = 24; x.shadowOffsetY = 8;
      x.lineWidth = size * 0.22; x.strokeStyle = "#000"; x.strokeText(t, W / 2, y);
      x.shadowColor = "transparent"; x.fillStyle = "#fff"; x.fillText(t, W / 2, y);
      y += size * 1.12;
    }
  }
  return {blob: await new Promise(ok => cv.toBlob(ok, "image/jpeg", 0.9)), ms};
}

async function caricaSuDrive(fid, blob, estensione) {
  const dir = await cartella("Copertine");
  const meta = {name: pulisciNome(righe.find(x => x.file_id === fid).nome_file) + " - copertina." + estensione, parents: [dir]};
  const fd = new FormData();
  fd.append("metadata", new Blob([JSON.stringify(meta)], {type: "application/json"}));
  fd.append("file", blob);
  const x = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true", {method: "POST", headers: {Authorization: "Bearer " + token}, body: fd});
  if (!x.ok) throw new Error(await x.text());
  return (await x.json()).id;
}

// Prima dell'approvazione: crea la copertina col titolo e la salva in Drive (Instagram la usa; TikTok usa il fotogramma)
async function preparaCopertina(fid) {
  const r = righe.find(x => x.file_id === fid);
  if (!r || !proposte(r).length || r.copertina === "rigenera") return;
  await salvaTitoloCop(fid);
  if ((r.copertina || "").startsWith("file:") && !r.copertina.includes("|")) return; // immagine caricata da te
  avviso("Preparo la copertina...", 20000);
  const {blob, ms} = await disegnaCopertina(fid);
  const id = await caricaSuDrive(fid, blob, "jpg");
  for (const x of righe.filter(y => y.file_id === fid)) await salva(x, {copertina: `file:${id}|${ms}`});
}

async function pubblicaSubito(r, post) {
  const campi = {stato: "in_coda", programmato_per: isoLocale(new Date(Date.now() - 60000))};
  if (post) {
    campi.testo = post.querySelector(".testo").value;
    const t = post.querySelector(".titolo"); if (t) campi.titolo = t.value;
    if (r.piattaforma === "instagram") { try { await preparaCopertina(r.file_id); } catch {} }
  }
  await salva(r, campi);
  let partito = false; try { partito = await avviaOra(); } catch {}
  avviso(partito ? `⚡ ${NOMI[r.piattaforma]}: pubblicazione avviata, arriva tra 2-5 minuti` : `⚡ ${NOMI[r.piattaforma]}: uscirà al prossimo giro (entro un'ora). Per farlo partire subito aggiungi la chiave GitHub in ⚙️`, 6000);
  mostraTutto();
}

// ---------- Copertine: scarica in alta qualità / carica la tua ----------
async function scaricaVideo(r, b) {
  const testo = b.textContent; b.disabled = true; b.textContent = "⏳ Scarico...";
  try {
    const x = await fetch(`https://www.googleapis.com/drive/v3/files/${r.file_id}?alt=media&supportsAllDrives=true`, {headers: {Authorization: "Bearer " + token}});
    if (!x.ok) throw new Error(x.status === 404 ? "il video non è più su Drive" : await x.text());
    const url = URL.createObjectURL(await x.blob());
    const a = document.createElement("a"); a.href = url; a.download = r.nome_file || "video.mp4"; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    avviso("⬇️ Video scaricato nella galleria/download");
  } catch (err) { avviso("Errore: " + err.message, 6000); }
  b.disabled = false; b.textContent = testo;
}

async function scaricaCopertina(fid, b) {
  const r = righe.find(x => x.file_id === fid), c = r.copertina || "";
  const nome = pulisciNome(r.nome_file) + " - copertina.jpg";
  b.disabled = true; const testo = b.textContent; b.textContent = "Preparo...";
  try {
    if (!token || Date.now() > scadenza) { scaduto(); return; }
    let blob;
    if (c.startsWith("file:")) {
      const x = await fetch(`https://www.googleapis.com/drive/v3/files/${c.slice(5)}?alt=media`, {headers: {Authorization: "Bearer " + token}});
      blob = await x.blob();
    } else {
      await salvaTitoloCop(fid);
      blob = (await disegnaCopertina(fid)).blob;
    }
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = nome; a.click();
    avviso("Copertina scaricata");
  } catch (err) { avviso("Errore: " + err.message, 6000); }
  b.disabled = false; b.textContent = testo;
}

async function cartella(nome) {
  const q = encodeURIComponent(`'${CARTELLA}' in parents and name = '${nome}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
  const d = await api(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true`);
  if (d.files.length) return d.files[0].id;
  const n = await api("https://www.googleapis.com/drive/v3/files?supportsAllDrives=true", {method: "POST", body: JSON.stringify({name: nome, mimeType: "application/vnd.google-apps.folder", parents: [CARTELLA]})});
  return n.id;
}

function scegliPropria(fid) {
  const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/jpeg,image/png";
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try {
      avviso("Carico la tua copertina...", 10000);
      const r0 = righe.find(y => y.file_id === fid);
      const id = r0 && r0.piattaforma === "youtube_lungo" ? await caricaMiniatura(f, pulisciNome(r0.nome_file))
        : await caricaSuDrive(fid, f, f.type === "image/png" ? "png" : "jpg");
      for (const r of righe.filter(y => y.file_id === fid)) await salva(r, {copertina: "file:" + id});
      avviso("✅ Userò la tua copertina"); mostraTutto();
    } catch (err) { avviso("Errore: " + err.message, 6000); }
  };
  inp.click();
}

// ---------- Pulizia: i video pubblicati ovunque vanno nel cestino di Drive ----------
async function pulisci() {
  try {
    const q1 = encodeURIComponent(`'${CARTELLA}' in parents and name = '3 - Pubblicati' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
    const c = await api(`https://www.googleapis.com/drive/v3/files?q=${q1}&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true`);
    if (!c.files.length) return;
    const q2 = encodeURIComponent(`'${c.files[0].id}' in parents and trashed = false`);
    const v = await api(`https://www.googleapis.com/drive/v3/files?q=${q2}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`);
    for (const f of v.files) await api(`https://www.googleapis.com/drive/v3/files/${f.id}?supportsAllDrives=true`, {method: "PATCH", body: JSON.stringify({trashed: true})});
    // video ancora in "2 - In coda" ma ormai fatti ovunque (es. pubblicati a mano)
    const fatti = {};
    righe.forEach(r => { (fatti[r.file_id] ??= true); if (!["pubblicato", "scartato"].includes(r.stato)) fatti[r.file_id] = false; });
    let altri = 0;
    for (const [fid, ok] of Object.entries(fatti)) {
      if (!ok || v.files.some(f => f.id === fid)) continue;
      try { const m = await api(`https://www.googleapis.com/drive/v3/files/${fid}?fields=trashed&supportsAllDrives=true`);
        if (!m.trashed) { await api(`https://www.googleapis.com/drive/v3/files/${fid}?supportsAllDrives=true`, {method: "PATCH", body: JSON.stringify({trashed: true})}); altri++; } } catch {}
    }
    if (v.files.length + altri) avviso(`🧹 ${v.files.length + altri} video già pubblicati spostati nel cestino di Drive`, 5000);
    // copertine create più di 14 giorni fa
    const q3 = encodeURIComponent(`'${CARTELLA}' in parents and name = 'Copertine' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
    const cc = await api(`https://www.googleapis.com/drive/v3/files?q=${q3}&fields=files(id)`);
    if (cc.files.length) {
      const limite = new Date(Date.now() - 14 * 864e5).toISOString();
      const q4 = encodeURIComponent(`'${cc.files[0].id}' in parents and trashed = false and createdTime < '${limite}'`);
      const vecchie = await api(`https://www.googleapis.com/drive/v3/files?q=${q4}&fields=files(id)`);
      for (const f of vecchie.files) await api(`https://www.googleapis.com/drive/v3/files/${f.id}`, {method: "PATCH", body: JSON.stringify({trashed: true})});
    }
  } catch (e) { console.log("Pulizia non riuscita", e); }
}

// ---------- Caricamento video su Drive ----------
async function cartellaDaPubblicare() {
  const q = encodeURIComponent(`'${CARTELLA}' in parents and name = '1 - Da pubblicare' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
  const d = await api(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true`);
  if (!d.files.length) throw new Error("Cartella '1 - Da pubblicare' non trovata");
  return d.files[0].id;
}

$("#lungo").addEventListener("change", e => { $("#campo-miniatura").hidden = !e.target.checked; });

async function caricaMiniatura(f, nome) {  // nella cartella "Miniature" (non viene pulita dopo 14 giorni)
  const dir = await cartella("Miniature");
  const fd = new FormData();
  fd.append("metadata", new Blob([JSON.stringify({name: nome + " - miniatura" + (f.type === "image/png" ? ".png" : ".jpg"), parents: [dir]})], {type: "application/json"}));
  fd.append("file", f);
  const x = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true", {method: "POST", headers: {Authorization: "Bearer " + token}, body: fd});
  if (!x.ok) throw new Error(await x.text());
  return (await x.json()).id;
}

$("#invia").addEventListener("click", async () => {
  const f = $("#file").files[0]; if (!f) return avviso("Scegli prima un video");
  const nome = $("#nome").value.trim();
  const ext = (f.name.match(/\.[^.]+$/) || [".mp4"])[0];
  const av = $("#avanzamento"), barra = av.querySelector(".barra div"), txt = av.querySelector("p");
  $("#invia").disabled = true; av.hidden = false; barra.style.width = "0"; txt.textContent = "Preparo il caricamento...";
  try {
    const lungo = $("#lungo").checked, min = $("#miniatura").files[0];
    if (min && min.size > 2 * 1024 * 1024) throw new Error("La miniatura supera 2 MB: YouTube non la accetta");
    const appProperties = {};
    if (lungo) {
      appProperties.tipo = "lungo";
      if (min) { txt.textContent = "Carico la miniatura..."; appProperties.miniatura = await caricaMiniatura(min, nome || pulisciNome(f.name)); }
    }
    const cartella = await cartellaDaPubblicare();
    const inizio = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true", {
      method: "POST",
      headers: {Authorization: "Bearer " + token, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": f.type || "video/mp4", "X-Upload-Content-Length": f.size},
      body: JSON.stringify({name: (nome || pulisciNome(f.name)) + ext, parents: [cartella], description: $("#dettagli").value.trim(), appProperties})
    });
    if (!inizio.ok) throw new Error(await inizio.text());
    const url = inizio.headers.get("Location");
    const PEZZO = 8 * 1024 * 1024;
    for (let da = 0; da < f.size; da += PEZZO) {
      const a = Math.min(da + PEZZO, f.size);
      await new Promise((ok, ko) => {
        const x = new XMLHttpRequest(); x.open("PUT", url);
        x.setRequestHeader("Content-Range", `bytes ${da}-${a - 1}/${f.size}`);
        x.upload.onprogress = ev => { const p = (da + ev.loaded) / f.size * 100; barra.style.width = p + "%"; txt.textContent = `Caricamento ${p.toFixed(0)}%`; };
        x.onload = () => (x.status === 308 || x.status < 300) ? ok() : ko(new Error("Caricamento interrotto (" + x.status + ")"));
        x.onerror = () => ko(new Error("Connessione persa durante il caricamento"));
        x.send(f.slice(da, a));
      });
    }
    barra.style.width = "100%"; let ok = false; try { ok = await avviaOra("analizza"); } catch {} txt.textContent = ok ? "✅ Video caricato! Tra circa 5 minuti trovi testi e copertine nella scheda Approva." : "✅ Video caricato! Entro un'ora trovi i testi nella scheda Approva.";
    $("#file").value = ""; $("#nome").value = ""; $("#dettagli").value = ""; $("#miniatura").value = ""; $("#lungo").checked = false; $("#campo-miniatura").hidden = true;
  } catch (e) { txt.textContent = "Errore: " + e.message; }
  $("#invia").disabled = false;
});

$("#accedi").addEventListener("click", () => accedi(!!localStorage.getItem("akira_accesso")));
$("#aggiorna").addEventListener("click", aggiorna);
// Tasto "Controlla subito": avvia l'analisi dei video in "1 - Da pubblicare" senza aspettare il giro automatico
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-controlla]"); if (!b) return;
  if (!localStorage.getItem("akira_github")) return avviso("Prima salva la chiave GitHub con il pulsante ⚙️ in alto", 7000);
  b.disabled = true; let ok = false; try { ok = await avviaOra("analizza"); } catch {}
  if (ok) { localStorage.setItem("akira_sveglia", Date.now()); avviso("🔍 Controllo partito! Tra circa 5 minuti trovi testi e copertine nella scheda Approva.", 7000); }
  setTimeout(() => { b.disabled = false; }, 60000);
});
async function provaChiave() {  // controlla che la chiave GitHub salvata possa avviare le pubblicazioni
  const gh = localStorage.getItem("akira_github");
  if (!gh) return avviso("Nessuna chiave GitHub salvata: le pubblicazioni partono solo al giro automatico", 6000);
  try {
    const r = await fetch("https://api.github.com/repos/akiragaming85-spec/pubblicazione-social/actions/workflows", {headers: {Authorization: "Bearer " + gh, Accept: "application/vnd.github+json"}});
    avviso(r.ok ? "✅ Chiave GitHub funzionante: Pubblica subito e Rifai partono all'istante" : "❌ Chiave GitHub non valida (" + r.status + "): creane una nuova e rimettila dal ⚙️", 7000);
  } catch (e) { avviso("Non riesco a controllare la chiave: " + e.message, 6000); }
}
$("#impostazioni").addEventListener("click", () => {
  const attuale = localStorage.getItem("akira_github") ? "(già salvata: lascia vuoto per tenerla)" : "";
  const v = prompt("[app v22] Chiave GitHub per la pubblicazione immediata " + attuale);
  if (v === null) return;
  if (v.trim()) localStorage.setItem("akira_github", v.trim());
  provaChiave();
});
document.addEventListener("visibilitychange", () => { if (!document.hidden && token) aggiorna(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
preparaAccesso();
try { const t = JSON.parse(localStorage.getItem("akira_token") || "null"); if (t && Date.now() < t.scadenza) { token = t.token; scadenza = t.scadenza; avvia(); } } catch {}
