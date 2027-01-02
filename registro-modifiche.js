// Registro delle modifiche: chi ha cambiato pranzi, versamenti, acconto gare e Ski room, e quando.
// Si collega a index.html con una sola riga (vedi sotto) e non cambia nient'altro nell'app.
import {initializeApp, getApps, getApp} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-app.js";
import {getAuth, onAuthStateChanged} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";
import {getFirestore, doc, getDoc, runTransaction} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js";

window.REGISTRO_VER = "2027-01-02a";   // deve coincidere con la versione scritta in index.html
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCt9D9Uomu3rNhDq1qDICuWnUdZJjmLlow",
  authDomain: "gestionale-422df.firebaseapp.com",
  projectId: "gestionale-422df",
  storageBucket: "gestionale-422df.firebasestorage.app",
  messagingSenderId: "821831582537",
  appId: "1:821831582537:web:51bc9804bc708c24369098"
};
const app = getApps().length ? getApp() : initializeApp(FIREBASE_CONFIG);
const auth = getAuth(app);
const db = getFirestore(app);
const LOG = doc(db, "pranzi", "registro-modifiche");
const MAX_VOCI = 500;

// ==PURE-START==
const SKI_L = { completa:"Preparazione completa", sciolina:"Solo sciolina", spianatura:"Spianatura" };
const eur = n => (Math.round((Number(n) || 0) * 100) / 100).toString().replace(".", ",") + " €";
const dIt = d => d ? String(d).split("-").reverse().join("/") : "senza data";
const uniq = a => a.filter((x, i) => x && a.indexOf(x) === i);

function diffLista(bl, ll){
  bl = bl || []; ll = ll || [];
  return {
    add: ll.filter(x => !bl.some(y => y.id === x.id)),
    del: bl.filter(x => !ll.some(y => y.id === x.id)),
    mod: ll.map(x => ({ x, y: bl.find(z => z.id === x.id) })).filter(m => m.y && JSON.stringify(m.y) !== JSON.stringify(m.x))
  };
}
function descrSki(x){ return [SKI_L[x.t] || x.t, x.u, x.g].filter(Boolean).join(" · "); }
function vocePranzo(op, d, nn, s){
  const n = nn.length <= 3 ? nn.join(", ") : nn.slice(0, 3).join(", ") + " e altri " + (nn.length - 3);
  return { k:"pranzo", op, d, nn, n, s, x:(op === "add" ? "ha segnato il pranzo del " : "ha tolto il pranzo del ") + dIt(d) + (nn.length > 1 ? " (" + nn.length + " bambini)" : "") };
}
// aggiunge le nuove voci in cima; i pranzi dello stesso giorno segnati dalla stessa persona entro 15 minuti si uniscono in una riga
function accoda(items, voci, t, by, max){
  const lista = (items || []).slice();
  voci.forEach(v => {
    let e = { t, by, k:v.k, n:v.n, x:v.x, s:v.s || "" };
    if(v.k === "pranzo"){
      e.op = v.op; e.d = v.d; e.nn = v.nn;
      const i = lista.slice(0, 10).findIndex(it => it.k === "pranzo" && it.by === by && it.op === v.op && it.d === v.d && (it.s || "") === (v.s || "") && Array.isArray(it.nn) && (Date.parse(t) - Date.parse(it.t)) < 15 * 60 * 1000);
      if(i >= 0){
        const m = lista.splice(i, 1)[0], f = vocePranzo(v.op, v.d, uniq(m.nn.concat(v.nn)), v.s || "");
        e = { t, by, k:f.k, n:f.n, x:f.x, s:f.s, op:f.op, d:f.d, nn:f.nn };
      }
    }
    lista.unshift(e);
  });
  return lista.slice(0, max || 500);
}

function diffModifiche(bTxt, lTxt){
  let b, l;
  try{ b = JSON.parse(bTxt); l = JSON.parse(lTxt); }catch(e){ return []; }
  if(!b || !l || !b.data || !l.data) return [];
  const out = [];
  const label = {}; (l.seasons || []).forEach(s => { label[s.id] = s.label; });
  const labelB = {}; (b.seasons || []).forEach(s => { labelB[s.id] = s.label; });
  Object.keys(b.data).forEach(sid => { if(!l.data[sid]) out.push({ k:"stagione", n:"", x:"ha eliminato la stagione " + (labelB[sid] || sid), s:"" }); });
  Object.keys(l.data).forEach(sid => {
    if(!b.data[sid]) return;                       // stagione nuova: non registro tutti gli atleti copiati
    const sl = label[sid] || sid, B = b.data[sid] || [], L = l.data[sid] || [];
    const nm = p => ((p.cognome || "") + " " + (p.nome || "")).trim();
    const ski = [], pr = {};
    L.forEach(lp => {
      const bp = B.find(p => p.id === lp.id);
      if(!bp || nm(bp) !== nm(lp)) return;
      const nome = nm(lp), push = (k, x) => out.push({ k, n:nome, x, s:sl });
      [["versamenti", "versamento", "un versamento"], ["accGare", "acconto", "un acconto gare"]].forEach(([campo, k, tipo]) => {
        const d = diffLista(bp[campo], lp[campo]);
        d.add.forEach(x => push(k, "ha aggiunto " + tipo + " di " + eur(x.eur) + " (del " + dIt(x.d) + ")"));
        d.del.forEach(x => push(k, "ha eliminato " + tipo + " di " + eur(x.eur) + " (del " + dIt(x.d) + ")"));
        d.mod.forEach(m => push(k, "ha modificato " + tipo + ": da " + eur(m.y.eur) + " (" + dIt(m.y.d) + ") a " + eur(m.x.eur) + " (" + dIt(m.x.d) + ")"));
      });
      const leg = p => Math.max(0, (p.pagato || 0) - (p.versamenti || []).reduce((t, v) => t + (Number(v.eur) || 0), 0));
      if(Math.abs(leg(lp) - leg(bp)) > 0.001) push("versamento", "ha cambiato i versamenti precedenti (senza data): da " + eur(leg(bp)) + " a " + eur(leg(lp)));
      const ds = diffLista(bp.skiLog, lp.skiLog);
      ds.add.forEach(x => ski.push({ seg:"add", a:x.a || x.id, nome, x }));
      ds.del.forEach(x => ski.push({ seg:"del", a:x.a || x.id, nome, x }));
      const pa = p => Object.keys(p.attendance || {}).filter(d => p.attendance[d] === 1);
      const ba = pa(bp), la = pa(lp);
      la.filter(d => ba.indexOf(d) < 0).forEach(d => { (pr["add|" + d] = pr["add|" + d] || []).push(nome); });
      ba.filter(d => la.indexOf(d) < 0).forEach(d => { (pr["del|" + d] = pr["del|" + d] || []).push(nome); });
      ds.mod.forEach(m => push("ski", "ha modificato un trattamento Ski room: da " + descrSki(m.y) + " · " + eur(m.y.eur) + " (" + dIt(m.y.d) + ") a " + descrSki(m.x) + " · " + eur(m.x.eur) + " (" + dIt(m.x.d) + ")"));
    });
    // più bambini trattati insieme (stesso blocco) = una sola riga
    const gruppi = {};
    ski.forEach(e => { const k = e.seg + "|" + e.a; (gruppi[k] = gruppi[k] || []).push(e); });
    Object.keys(gruppi).forEach(k => {
      const G = gruppi[k], xs = G.map(e => e.x), nomi = uniq(G.map(e => e.nome));
      const tipi = uniq(xs.map(x => SKI_L[x.t] || x.t)), us = uniq(xs.map(x => x.u)), gs = uniq(xs.map(x => x.g));
      const descr = tipi.join(" + ") + (us.length ? " · " + us.join("+") : "") + (gs.length ? " · " + gs.join("+") : "");
      const tot = xs.reduce((t, x) => t + (Number(x.eur) || 0), 0);
      const n = nomi.length <= 3 ? nomi.join(", ") : nomi.slice(0, 3).join(", ") + " e altri " + (nomi.length - 3);
      out.push({ k:"ski", n, s:sl, x:(G[0].seg === "add" ? "ha registrato" : "ha eliminato") + " Ski room: " + descr + " del " + dIt(xs[0].d) + " · " + eur(tot) + (xs.length > 1 ? " in totale" : "") });
    });
    Object.keys(pr).sort().forEach(k => { const q = k.split("|"); out.push(vocePranzo(q[0], q[1], pr[k], sl)); });
    B.forEach(bp => {
      if(L.some(p => p.id === bp.id)) return;
      if((bp.pagato || 0) > 0 || (bp.accGare || []).length || (bp.skiLog || []).length)
        out.push({ k:"atleta", n:nm(bp), s:sl, x:"ha eliminato l'atleta" + ((bp.pagato || 0) > 0 ? " (aveva versato " + eur(bp.pagato) + ")" : "") });
    });
  });
  return out;
}
// ==PURE-END==

const nomeOp = () => { try{ return localStorage.getItem("pranzi_operatore") || ""; }catch(e){ return ""; } };
const esc = t => String(t == null ? "" : t).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const $ = id => document.getElementById(id);

async function registra(prev, val, forzato){
  const voci = forzato ? [{ k:"sistema", n:"", s:"", x:"ha ripristinato un backup (i dati sono stati sostituiti)" }] : diffModifiche(prev, val);
  if(!voci.length) return;
  const t = new Date().toISOString(), by = nomeOp() || "(nome non indicato)";
  await runTransaction(db, async tx => {
    const s = await tx.get(LOG);
    const items = s.exists() ? (s.data().items || []) : [];
    tx.set(LOG, { items: accoda(items, voci, t, by, MAX_VOCI) });
  });
}

// si aggancia al salvataggio dell'app: dopo ogni salvataggio riuscito confronta prima e dopo
function aggancia(){
  if(typeof window.cloudSave !== "function") return false;
  if(window.cloudSave.__log) return true;
  const orig = window.cloudSave;
  const nuova = async function(val){
    const prev = window.cloud && window.cloud.base, forzato = !!(window.cloud && window.cloud.force);
    await orig(val);
    registra(prev, val, forzato).catch(e => console.error("registro modifiche:", e));
  };
  nuova.__log = true;
  window.cloudSave = nuova;
  return true;
}
if(!aggancia()){ const t = setInterval(() => { if(aggancia()) clearInterval(t); }, 200); }

// ---------- interfaccia ----------
let voci = [];
function disegna(){
  const q = ($("modCerca").value || "").trim().toLowerCase();
  const l = voci.filter(v => !q || ((v.n || "") + " " + (v.nn || []).join(" ") + " " + v.x + " " + v.by + " " + (v.s || "")).toLowerCase().includes(q)).slice(0, 200);
  $("modLista").innerHTML = l.length ? l.map(v => {
    const d = new Date(v.t);
    const quando = d.toLocaleDateString("it-IT", { day:"numeric", month:"short" }) + " · " + d.toLocaleTimeString("it-IT", { hour:"2-digit", minute:"2-digit" });
    return '<div style="background:#fff; border:1px solid var(--border); border-radius:12px; padding:10px 12px; margin:6px 0;">'
      + '<div style="font-size:12px; color:var(--ink-soft); font-weight:700;">' + esc(quando) + ' · ' + esc(v.by) + '</div>'
      + '<div style="font-size:14px; margin-top:3px;">' + (v.n ? '<b>' + esc(v.n) + '</b> — ' : '') + esc(v.x) + '</div>'
      + (v.s ? '<div style="font-size:11.5px; color:var(--ink-soft); margin-top:2px;">Stagione ' + esc(v.s) + '</div>' : '') + '</div>';
  }).join("") : '<div style="font-size:13px; color:var(--ink-soft); padding:8px 0;">' + (voci.length ? "Nessun risultato." : "Nessuna modifica registrata ancora: si riempie da qui in avanti.") + '</div>';
}
function aggiornaNome(){ $("modNome").textContent = nomeOp() || "non indicato"; }
async function apriModifiche(){
  aggiornaNome();
  $("modOverlay").style.display = "flex";
  $("modLista").textContent = "Carico…";
  try{
    const s = await getDoc(LOG);
    voci = s.exists() ? (s.data().items || []) : [];
    disegna();
  }catch(e){
    $("modLista").textContent = "Non riesco a leggere il registro: controlla la connessione. Se il problema resta, le regole di Firebase potrebbero non permettere questo documento.";
  }
}
function apriNome(){ $("nomeIn").value = nomeOp(); $("nomeOverlay").style.display = "flex"; setTimeout(() => $("nomeIn").focus(), 50); }
function salvaNome(){
  const n = $("nomeIn").value.trim().slice(0, 30);
  if(!n) return;
  try{ localStorage.setItem("pranzi_operatore", n); }catch(e){}
  $("nomeOverlay").style.display = "none";
  aggiornaNome();
}

function creaUI(){
  const footer = document.querySelector(".footer");
  if(footer && !$("modBtn")){
    const b = document.createElement("button");
    b.className = "reset-btn"; b.id = "modBtn"; b.style.marginRight = "8px"; b.textContent = "📜 Modifiche";
    footer.insertBefore(b, $("logoutBtn"));
    b.addEventListener("click", apriModifiche);
  }
  const ov = document.createElement("div");
  ov.id = "modOverlay";
  ov.style.cssText = "display:none; position:fixed; inset:0; z-index:2000; background:rgba(10,25,60,.55); align-items:flex-end;";
  ov.innerHTML = '<div style="background:var(--bg); width:100%; max-height:88vh; overflow-y:auto; border-radius:18px 18px 0 0; padding:16px 18px calc(24px + env(safe-area-inset-bottom));">'
    + '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;"><div style="font-size:19px; font-weight:800; color:var(--blue-dark);">Registro delle modifiche</div>'
    + '<button id="modClose" style="background:var(--border); border:none; border-radius:999px; width:32px; height:32px; font-size:16px;">✕</button></div>'
    + '<div style="font-size:13px; color:var(--ink-soft); line-height:1.5;">Chi ha cambiato pranzi, versamenti, acconto gare e Ski room, e quando. Il tuo nome su questo telefono: <b id="modNome"></b> · <a href="#" id="modCambia" style="color:var(--blue);">cambia</a></div>'
    + '<input id="modCerca" placeholder="Cerca un nome, una persona…" style="width:100%; padding:11px 12px; border-radius:12px; border:1px solid var(--border); font-size:14px; background:#fff; margin:12px 0 4px;">'
    + '<div id="modLista"></div></div>';
  document.body.appendChild(ov);
  const nv = document.createElement("div");
  nv.id = "nomeOverlay";
  nv.style.cssText = "display:none; position:fixed; inset:0; z-index:2500; background:rgba(15,27,61,.6); align-items:center; justify-content:center; padding:18px;";
  nv.innerHTML = '<div style="background:#fff; border-radius:18px; padding:20px; width:100%; max-width:340px;">'
    + '<h2 style="margin:0 0 8px; color:var(--blue-dark); font-size:20px;">Come ti chiami?</h2>'
    + '<div style="font-size:13px; line-height:1.5; color:var(--ink-soft); margin-bottom:10px;">Il tuo nome comparirà nel registro delle modifiche accanto a quello che cambi (pranzi, versamenti, acconto gare, Ski room). Lo salvo solo su questo telefono.</div>'
    + '<input id="nomeIn" placeholder="Es. Marco" maxlength="30" style="width:100%; padding:11px 12px; border-radius:10px; border:1px solid var(--border); font-size:16px;">'
    + '<div style="display:flex; gap:8px; margin-top:12px;"><button id="nomeDopo" style="flex:1; padding:12px 0; border-radius:10px; border:1px solid var(--border); background:#fff; color:var(--ink-soft); font-weight:800;">Dopo</button>'
    + '<button id="nomeSalva" style="flex:1; padding:12px 0; border-radius:10px; border:none; background:var(--blue); color:#fff; font-weight:800;">Salva</button></div></div>';
  document.body.appendChild(nv);
  $("modClose").addEventListener("click", () => { $("modOverlay").style.display = "none"; });
  ov.addEventListener("click", e => { if(e.target === ov) ov.style.display = "none"; });
  $("modCerca").addEventListener("input", disegna);
  $("modCambia").addEventListener("click", e => { e.preventDefault(); apriNome(); });
  $("nomeSalva").addEventListener("click", salvaNome);
  $("nomeDopo").addEventListener("click", () => { $("nomeOverlay").style.display = "none"; });
  $("nomeIn").addEventListener("keydown", e => { if(e.key === "Enter") salvaNome(); });
}
if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", creaUI); else creaUI();

// al primo accesso su un telefono chiede il nome (una volta sola)
onAuthStateChanged(auth, u => { if(u && !nomeOp()) setTimeout(apriNome, 1500); });
