// Pagina Dare / Avere con due sezioni:
//  - Generale: voci dare/avere del club (con chi, descrizione, importo)
//  - Atleti: elenco dei ragazzi e scheda conti di ciascuno (pranzi, acconto gare e Ski room in automatico + voci manuali, anche collegate tra atleti)
// Compare nella home solo se il nome scelto su questo telefono è tra gli ammessi.
// ATTENZIONE: è una protezione "di cortesia" (il nome lo scrive ciascuno sul proprio telefono), non una protezione vera.
import {initializeApp, getApps, getApp} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-app.js";
import {getFirestore, doc, onSnapshot, runTransaction} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js";

// ---- impostazioni da modificare qui ----
const AMMESSI = ["paolo", "erico", "enrico"];   // basta una parola del nome: "Paolo" o "Paolo Rossi" vanno bene
const CODICE = "";                    // facoltativo: un codice (es. "4821") chiesto una volta per telefono; vuoto = nessun codice
// ----------------------------------------

const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCt9D9Uomu3rNhDq1qDICuWnUdZJjmLlow",
  authDomain: "gestionale-422df.firebaseapp.com",
  projectId: "gestionale-422df",
  storageBucket: "gestionale-422df.firebasestorage.app",
  messagingSenderId: "821831582537",
  appId: "1:821831582537:web:51bc9804bc708c24369098"
};
window.DARE_AVERE_VER = "2027-01-02c";   // deve coincidere con la versione scritta in index.html (controllo «file di versioni diverse»)
const app = getApps().length ? getApp() : initializeApp(FIREBASE_CONFIG);
const db = getFirestore(app);
const REF = doc(db, "pranzi", "dare-avere");      // voci del club
const REF_S = doc(db, "pranzi", "affitto-sci");   // sci a noleggio e a chi sono assegnati
const REF_C = doc(db, "pranzi", "conti-atleti");  // voci manuali dei conti atleti (tutte le stagioni)
// i due documenti sono separati dai dati dell'app: non entrano nei backup né nella mail della domenica

// ==PURE-START==
const norm = t => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
const normK = t => String(t || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’`´]/g, "").replace(/\s+/g, " ").trim();
const tondo = n => Math.round((Number(n) || 0) * 100) / 100;
const fmt = n => tondo(n).toLocaleString("it-IT", { minimumFractionDigits:0, maximumFractionDigits:2 });
const eur = n => new Intl.NumberFormat("it-IT", { style:"currency", currency:"EUR" }).format(Number(n) || 0);
const dIt = d => d ? String(d).split("-").reverse().join("/") : "";
const cap = s => String(s || "").toLowerCase().replace(/(^|[\s'-])(\S)/g, (m, a, b) => a + b.toUpperCase());
const chiave = p => normK((p.cognome || "") + " " + (p.nome || ""));
const opposto = l => l === "dare" ? "avere" : "dare";
function nomeAmmesso(nome, ammessi){ return norm(nome).split(" ").some(p => ammessi.indexOf(p) >= 0); }
function importo(v){
  let s = String(v).trim().replace(/\s/g, "").replace(/€/g, "");
  if(s.indexOf(",") >= 0) s = s.replace(/\./g, "").replace(",", ".");          // 1.250,50
  else if(/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");            // 1.250 = milleduecentocinquanta
  const n = Number(s);
  return isFinite(n) && n > 0 ? tondo(n) : 0;
}

// ----- Generale: voci del club -----
// somma di dare e avere; il saldo è avere - dare (positivo = ci devono dei soldi)
function totali(lista){
  const r = { dare:0, avere:0 };
  lista.forEach(x => { if(x.tipo === "dare") r.dare += Number(x.eur) || 0; else r.avere += Number(x.eur) || 0; });
  r.dare = tondo(r.dare); r.avere = tondo(r.avere); r.saldo = tondo(r.avere - r.dare);
  return r;
}
function perPersona(lista){
  const g = {};
  lista.forEach(x => { const k = norm(x.chi) || "(senza nome)"; (g[k] = g[k] || { nome: x.chi || "(senza nome)", righe: [] }).righe.push(x); });
  return Object.keys(g).map(k => ({ k, nome:g[k].nome, righe:g[k].righe.sort((a, b) => a.d < b.d ? 1 : a.d > b.d ? -1 : 0), t:totali(g[k].righe) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "it", { sensitivity:"base" }));
}
function csv(lista){
  const q = s => '"' + String(s == null ? "" : s).replace(/"/g, '""') + '"';
  return ["Data;Con chi;Descrizione;Tipo;Importo"].concat(lista.slice().sort((a, b) => a.d < b.d ? -1 : 1).map(x =>
    [dIt(x.d), q(x.chi), q(x.desc), x.tipo === "dare" ? "Dare" : "Avere", String(x.eur).replace(".", ",")].join(";"))).join("\n");
}

// ----- Atleti: conti per atleta -----
// iscrizioni: chi compare nell'ordine di partenza di una cartella collegata a una gara è iscritto; la tariffa iscrizione della gara è a suo carico (una sola volta per gara)
// l'iscrizione vale per tutti quelli nell'ordine di partenza; lo skipass per gli stessi tranne chi è stato deselezionato nella cartella (noSkipass)
function iscrizioniPerAtleta(gare, start){
  const per = {}, fatteI = {}, fatteS = {};
  (start || []).forEach(c => {
    const g = (gare || []).find(x => x.id === c.garaId); if(!g) return;
    const isc = importo(g.iscrizione), ski = importo(g.skipass); if(!isc && !ski) return;
    const esclusi = new Set((c.noSkipass || []).map(normK));
    (c.files || []).forEach(f => (f.atleti || []).forEach(a => {
      const k = normK(a.n); if(!k) return;
      const gi = (fatteI[g.id] = fatteI[g.id] || {}), gs = (fatteS[g.id] = fatteS[g.id] || {});
      if(isc && !gi[k]){ gi[k] = true; (per[k] = per[k] || []).push({ tipo:"iscrizione", garaId:g.id, titolo:g.titolo, d:g.d, eur:isc }); }
      if(ski && !gs[k] && !esclusi.has(k)){ gs[k] = true; (per[k] = per[k] || []).push({ tipo:"skipass", garaId:g.id, titolo:g.titolo, d:g.d, eur:ski }); }
    }));
  });
  return per;
}
// righe automatiche dalla parte pranzi/ski room/acconto gare dell'app (non si modificano qui)
function righeAuto(p, prezzo, iscr){
  const r = [];
  const pasti = Object.keys(p.attendance || {}).filter(d => p.attendance[d] === 1).length;
  const pagato = tondo(p.pagato), ski = tondo((p.skiLog || []).reduce((t, x) => t + (Number(x.eur) || 0), 0));
  if(pagato) r.push({ desc:"Versamenti pranzi", lato:"avere", eur:pagato, tag:"dai pranzi" });
  if(pasti) r.push({ desc:"Pranzi mangiati (" + pasti + " × " + fmt(prezzo) + ")", lato:"dare", eur:tondo(pasti * prezzo), tag:"dai pranzi" });
  if(ski) r.push({ desc:"Ski room (" + (p.skiLog || []).length + (((p.skiLog || []).length === 1) ? " trattamento" : " trattamenti") + ")", lato:"dare", eur:ski, tag:"ski room" });
  (p.accGare || []).slice().sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0).forEach(v => {
    if(Number(v.eur) > 0) r.push({ desc:"Acconto gare", d:v.d, lato:"avere", eur:tondo(v.eur), tag:"acconto gare" });
  });
  (iscr || []).slice().sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0).forEach(x => r.push(x.tipo === "skipass"
    ? { desc:"Skipass gara: " + x.titolo, d:x.d, lato:"dare", eur:x.eur, tag:"skipass gara" }
    : { desc:"Iscrizione gara: " + x.titolo, d:x.d, lato:"dare", eur:x.eur, tag:"iscrizione gara" }));
  return r;
}
// conto di un atleta: righe automatiche + voci manuali (non cancellate) della stagione
function conto(p, voci, prezzo, st, iscr){
  const k = chiave(p);
  const auto = righeAuto(p, prezzo, iscr);
  const man = voci.filter(x => x.st === st && x.a === k && !x.del).sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
  let dare = 0, avere = 0;
  auto.concat(man).forEach(x => { if(x.lato === "dare") dare += Number(x.eur) || 0; else avere += Number(x.eur) || 0; });
  dare = tondo(dare); avere = tondo(avere);
  // lo Ski room è a parte: non si scala dai pranzi
  const resto = tondo((Number(p.pagato) || 0) - ((Object.keys(p.attendance || {}).filter(d => p.attendance[d] === 1).length) * prezzo));
  return { auto, man, dare, avere, tot: tondo(dare - avere), restoPranzi: resto > 0 ? resto : 0 };
}
// «Vendita …» su un atleta è «Acquisto …» sull'altro (e viceversa); le altre descrizioni restano uguali
function descSpeculare(desc){
  const m = /^(\s*)(vendita|acquisto)\b/i.exec(String(desc || "")); if(!m) return desc;
  const nuovo = m[2].toLowerCase() === "vendita" ? "acquisto" : "vendita";
  return m[1] + (m[2][0] === m[2][0].toUpperCase() ? nuovo[0].toUpperCase() + nuovo.slice(1) : nuovo) + String(desc).slice(m[0].length);
}
// nuova voce (ed eventuale voce speculare sull'altro atleta, stessa "lid")
function creaVoci(o){
  const base = { st:o.st, d:o.d, desc:o.desc, eur:o.eur, by:o.by, t:o.t, del:false };
  const v = [Object.assign({ id:o.id, a:o.a, lato:o.lato, altro:o.altro || "", lid:o.altro ? o.id : "" }, base)];
  if(o.altro) v.push(Object.assign({ id:o.id2, a:o.altro, lato:opposto(o.lato), altro:o.a, lid:o.id }, base, { desc:descSpeculare(o.desc) }));
  return v;
}
// modifica: la voce collegata dell'altro atleta segue (importo, data, descrizione) con il lato opposto
function aggiornaVoci(items, id, mod, by, t){
  const x = items.find(y => y.id === id); if(!x) return items;
  return items.map(y => {
    if(y.id === id) return Object.assign({}, y, { desc:mod.desc, eur:mod.eur, d:mod.d, lato:mod.lato, mod:{ by, t } });
    if(x.lid && y.lid === x.lid) return Object.assign({}, y, { desc:descSpeculare(mod.desc), eur:mod.eur, d:mod.d, lato:opposto(mod.lato), mod:{ by, t } });
    return y;
  });
}
// modifica con possibilità di aggiungere, cambiare o togliere il collegamento a un altro atleta.
// La voce che si sta modificando resta dov'è; la voce speculare si crea, si sposta sul nuovo atleta o si toglie.
function ricollegaVoci(items, id, mod, altro, by, t, id2){
  const x = items.find(y => y.id === id); if(!x) return items;
  altro = altro || "";
  if((x.altro || "") === altro) return aggiornaVoci(items, id, mod, by, t);
  const campi = { desc:mod.desc, eur:mod.eur, d:mod.d, mod:{ by, t } };
  if(x.lid){
    if(!altro) return items.filter(y => !(y.lid === x.lid && y.id !== id)).map(y => y.id === id ? Object.assign({}, y, campi, { lato:mod.lato, altro:"", lid:"" }) : y);
    return items.map(y => {
      if(y.id === id) return Object.assign({}, y, campi, { lato:mod.lato, altro });
      if(y.lid === x.lid) return Object.assign({}, y, campi, { desc:descSpeculare(mod.desc), lato:opposto(mod.lato), a:altro });
      return y;
    });
  }
  if(!altro) return aggiornaVoci(items, id, mod, by, t);
  const specchio = { id:id2, st:x.st, a:altro, lato:opposto(mod.lato), altro:x.a, lid:id, d:mod.d, desc:descSpeculare(mod.desc), eur:mod.eur, by, t, del:false };
  return items.map(y => y.id === id ? Object.assign({}, y, campi, { lato:mod.lato, altro, lid:id }) : y).concat([specchio]);
}
function segnaCancellata(items, id, flag, by, t){
  const x = items.find(y => y.id === id); if(!x) return items;
  return items.map(y => (y.id === id || (x.lid && y.lid === x.lid)) ? Object.assign({}, y, { del:flag, delBy:by, delT:t }) : y);
}
function csvSaldi(righe){
  return ["Atleta;Dare;Avere;Totale"].concat(righe.map(r => [r.nome, String(r.dare).replace(".", ","), String(r.avere).replace(".", ","), String(r.tot).replace(".", ",")].join(";"))).join("\n");
}
// controllo iscrizioni: per ogni cartella dell'ordine di partenza dice se l'iscrizione viene addebitata e, se no, perché
function diagnosiIscrizioni(gare, start, chiaviAtleti){
  const noti = new Set(chiaviAtleti || []);
  return (start || []).map(c => {
    const g = (gare || []).find(x => x.id === c.garaId);
    const nomi = [...new Set((c.files || []).flatMap(f => (f.atleti || []).map(a => normK(a.n))).filter(Boolean))];
    const fuori = nomi.filter(n => !noti.has(n));
    const r = { cartella:c.nome || "(senza nome)", gara:g ? g.titolo : "", atleti:nomi.length, fuori:fuori.length, ok:false, msg:"" };
    if(!c.garaId) r.msg = "nessuna gara collegata: scegli la gara nella cartella";
    else if(!g) r.msg = "la gara collegata non è nel calendario di questa stagione";
    else if(!importo(g.iscrizione) && !importo(g.skipass)) r.msg = "la gara «" + g.titolo + "» non ha né tariffa iscrizione né skipass (scrivili nel Calendario)";
    else if(!nomi.length) r.msg = "nei PDF di questa cartella non risulta nessun atleta";
    else {
      r.ok = true;
      const esclusi = new Set((c.noSkipass || []).map(normK)), conSki = nomi.filter(n => !esclusi.has(n)).length, parti = [];
      if(importo(g.iscrizione)) parti.push("iscrizione " + eur(importo(g.iscrizione)) + " × " + nomi.length);
      if(importo(g.skipass)) parti.push("skipass " + eur(importo(g.skipass)) + " × " + conSki + (conSki < nomi.length ? " (" + (nomi.length - conSki) + " deselezionati)" : ""));
      r.msg = nomi.length + (nomi.length === 1 ? " atleta" : " atleti") + " · " + parti.join(" · ") + " · gara «" + g.titolo + "»";
    }
    if(r.ok && fuori.length) r.msg += " · ⚠️ " + fuori.length + (fuori.length === 1 ? " nome non corrisponde" : " nomi non corrispondono") + " a un atleta dell'elenco";
    return r;
  });
}
// esterni (es. "Mercatino esterni"): contropartite che non sono atleti, esistono solo qui; se un atleta ha lo stesso nome vale l'atleta
function esterniComePersone(esterni, atl){
  const chiavi = new Set((atl || []).map(chiave));
  return (esterni || []).filter(e => e && e.nome && !chiavi.has(normK(e.nome)))
    .map(e => ({ cognome:e.nome, nome:"", esterno:true, attendance:{}, pagato:0, accGare:[], skiLog:[] }));
}
// ----- registro delle modifiche (conti atleti) -----
const MAX_LOG = 500;
const testoVoce = x => (x.lato === "dare" ? "Dare " : "Avere ") + fmt(x.eur) + " € · " + (x.desc || "");
function aggiungiLog(log, nuovi){ return (log || []).concat(nuovi || []).slice(-MAX_LOG); }
// le voci create prima che esistesse il registro: ricava chi/quando da quello che hanno già salvato
function eventiStorici(voci, primoT){
  const r = [], lim = primoT || "9999";
  (voci || []).forEach(x => {
    if(x.lid && x.lid !== x.id) return;                     // la voce speculare non si conta due volte
    if(x.t && x.t < lim) r.push({ t:x.t, by:x.by, az:"nuova", a:x.a, a2:x.altro, txt:testoVoce(x), storico:true });
    if(x.mod && x.mod.t && x.mod.t < lim) r.push({ t:x.mod.t, by:x.mod.by, az:"modifica", a:x.a, a2:x.altro, txt:testoVoce(x), storico:true });
    if(x.del && x.delT && x.delT < lim) r.push({ t:x.delT, by:x.delBy, az:"elimina", a:x.a, a2:x.altro, txt:testoVoce(x), storico:true });
  });
  return r;
}
function logCompleto(log, voci, chiaveAtleta){
  const l = log || [], primo = l.length ? l.reduce((m, e) => e.t < m ? e.t : m, l[0].t) : "";
  return l.concat(eventiStorici(voci, primo)).filter(e => !chiaveAtleta || e.a === chiaveAtleta || e.a2 === chiaveAtleta).sort((a, b) => a.t < b.t ? 1 : a.t > b.t ? -1 : 0);
}
// ----- importazione delle schede da un file di testo (Atleta;Descrizione;Lato;Importo;Collega) -----
function leggiCsvSchede(testo){
  const righe = String(testo || "").replace(/^\uFEFF/, "").split(/\r?\n/).map(r => r.trim()).filter(Boolean);
  if(!righe.length) return [];
  const sep = righe[0].indexOf(";") >= 0 ? ";" : "\t";
  return righe.map(r => r.split(sep).map(c => c.trim())).filter(c => norm(c[0]) !== "atleta" && c.length >= 4);
}
function pianoImport(righe, persone, esterni, esistenti, st, opz){
  const chiavi = persone.map(chiave), est = (esterni || []).map(e => normK(e.nome));
  const noti = chiavi.concat(est), extra = {};   // extra: atleti del file che non ci sono nell'app, creati come esterni
  const parole = t => normK(t).split(" "), ord = t => parole(t).sort().join(" ");
  const trovaNoto = nome => {
    const k = normK(nome); if(noti.indexOf(k) >= 0 || extra[k]) return k;
    let i = noti.findIndex(c => ord(c) === ord(nome)); if(i >= 0) return noti[i];
    // nome scritto in modo più corto o più lungo (es. «Tiri Maria» e «Tiri Maria Elena»): vale solo se c'è un unico candidato
    const w = parole(nome), c = noti.filter(x => { const y = parole(x); return y[0] === w[0] && (w.every(p => y.indexOf(p) >= 0) || y.every(p => w.indexOf(p) >= 0)); });
    return c.length === 1 ? c[0] : "";
  };
  const trova = nome => {
    let k = trovaNoto(nome); if(k) return k;
    if(opz && opz.creaEsterni){ k = normK(nome); extra[k] = cap(nome); return k; }
    return "";
  };
  const r = { voci:[], nonTrovati:[], saltate:0, doppie:0, senzaLink:[], nuoviEsterni:[], totali:{} };
  const visti = (esistenti || []).filter(x => x.st === st && !x.del).slice();
  (righe || []).forEach(c => {
    const nome = c[0], desc = c[1], lato = norm(c[2]) === "avere" ? "avere" : "dare", eur = importo(c[3]), collega = c[4] || "";
    const a = trova(nome);
    if(!a){ if(r.nonTrovati.indexOf(nome) < 0) r.nonTrovati.push(nome); return; }
    if(!eur || !desc) return;
    if(opz && opz.saltaAcconto && norm(desc) === "acconto gare"){ r.saltate++; return; }
    let altro = "";
    if(collega){
      const merc = norm(collega).indexOf("mercatino") >= 0;
      if(merc && !(opz && opz.mercatino)) altro = "";
      else if(merc){ altro = trovaNoto(collega); if(!altro){ altro = "MERCATINO ESTERNI"; extra[altro] = "Mercatino Esterni"; } }
      else { altro = trova(collega); if(!altro && r.senzaLink.indexOf(collega) < 0) r.senzaLink.push(collega); }
    }
    if(visti.some(x => x.a === a && x.desc === desc && tondo(x.eur) === eur && x.lato === lato && (x.altro || "") === altro)){ r.doppie++; return; }
    visti.push({ a, desc, eur, lato, altro });
    r.voci.push({ a, altro, lato, desc, eur });
    const t = r.totali[a] = r.totali[a] || { dare:0, avere:0 };
    t[lato] = tondo(t[lato] + eur);
    if(altro && altro !== "MERCATINO ESTERNI"){ const t2 = r.totali[altro] = r.totali[altro] || { dare:0, avere:0 }; const l2 = opposto(lato); t2[l2] = tondo(t2[l2] + eur); }
  });
  r.nuoviEsterni = Object.keys(extra).map(k => ({ k, nome:extra[k] }));
  return r;
}
// una volta sola: nelle coppie già salvate con la stessa descrizione su entrambi i lati, la voce speculare diventa Acquisto/Vendita
function correggiSpeculari(items){
  const per = {}; items.forEach(x => { if(x.lid) (per[x.lid] = per[x.lid] || []).push(x); });
  let n = 0;
  const out = items.map(x => {
    if(!x.lid || x.id === x.lid) return x;
    const orig = (per[x.lid] || []).find(y => y.id === x.lid);
    if(orig && orig.desc === x.desc && descSpeculare(x.desc) !== x.desc){ n++; return Object.assign({}, x, { desc:descSpeculare(x.desc) }); }
    return x;
  });
  return { items:out, n };
}
// ----- affitto sci: elenco degli sci da noleggiare, assegnati o liberi -----
const confrontaNomi = (a, b) => String(a).localeCompare(String(b), "it", { numeric:true, sensitivity:"base" });
const dataBreve = d => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || "")); return m ? m[3] + "/" + m[2] : ""; };
function nomiSciDaTesto(testo){ return String(testo || "").split(/\r?\n|;/).map(r => r.replace(/\s+/g, " ").trim()).filter(Boolean); }
function righeSci(items, filtro, cerca, nomeDi){
  const q = normK(cerca || "");
  return (items || []).filter(x => (filtro === "liberi" ? !x.a : filtro === "noleggiati" ? !!x.a : true)
    && (!q || normK(x.nome + " " + (x.note || "") + " " + (x.a && nomeDi ? nomeDi(x.a) : "")).indexOf(q) >= 0))
    .slice().sort((p, r) => confrontaNomi(p.nome, r.nome));
}
function contaSci(items){ const tot = (items || []).length, n = (items || []).filter(x => x.a).length; return { tot, noleggiati:n, liberi:tot - n }; }
function assegnaSci(items, id, a, dal, by, t){
  return (items || []).map(x => {
    if(x.id !== id) return x;
    const storia = (x.storia || []).concat(x.a ? [{ a:x.a, dal:x.dal || "", al:String(t).slice(0, 10) }] : []).slice(-30);
    return Object.assign({}, x, { a, dal:dal || String(t).slice(0, 10), storia, mod:{ by, t } });
  });
}
function restituisciSci(items, id, by, t){
  return (items || []).map(x => x.id !== id ? x : Object.assign({}, x, { a:"", dal:"", storia:(x.storia || []).concat(x.a ? [{ a:x.a, dal:x.dal || "", al:String(t).slice(0, 10) }] : []).slice(-30), mod:{ by, t } }));
}
function modificaSci(items, id, nome, note, by, t, prezzo){ return (items || []).map(x => x.id !== id ? x : Object.assign({}, x, { nome, note, prezzo:prezzo || 0, mod:{ by, t } })); }
// una riga per sci; il prezzo si scrive dopo un «=» (es. «Volkl 136 = 80»), oppure vale quello comune
function sciDaTesto(testo, comune){
  return String(testo || "").split(/\r?\n/).map(r => r.trim()).filter(Boolean).map(r => {
    const i = r.lastIndexOf("="), nome = (i >= 0 ? r.slice(0, i) : r).replace(/\s+/g, " ").trim();
    return { nome, prezzo:i >= 0 ? importo(r.slice(i + 1)) : (comune || 0) };
  }).filter(x => x.nome);
}
// addebito automatico del noleggio sul conto dell'atleta (una voce «Dare» legata allo sci)
function addebitaSci(voci, ski, st, by, t, id){
  const aperta = (voci || []).find(v => v.sci === ski.id && !v.del), prezzo = Number(ski.prezzo) || 0, vuole = !!ski.a && prezzo > 0;
  if(!vuole && !aperta) return voci || [];
  const desc = "Noleggio sci " + ski.nome;
  if(aperta && vuole && aperta.a === ski.a) return voci.map(v => v === aperta ? Object.assign({}, v, { eur:prezzo, desc, mod:{ by, t } }) : v);
  let r = voci || [];
  if(aperta) r = r.map(v => v === aperta ? Object.assign({}, v, { del:true, delBy:by, delT:t }) : v);   // sci passato a un altro: l'addebito si sposta
  if(vuole) r = r.concat([{ id, st, a:ski.a, lato:"dare", altro:"", lid:"", d:ski.dal || String(t).slice(0, 10), desc, eur:prezzo, by, t, del:false, sci:ski.id }]);
  return r;
}
// sci rientrato o tolto dall'elenco: l'addebito del noleggio sul conto dell'atleta viene eliminato (resta nel registro modifiche)
function eliminaAddebitoSci(voci, id, by, t){ return (voci || []).map(v => v.sci === id && !v.del ? Object.assign({}, v, { del:true, delBy:by, delT:t, sci:"", sciDa:id }) : v); }
// voce di noleggio eliminata dal conto: stacca il legame con lo sci (la voce resta nel cestino, senza più collegamento)
function scollegaVoceSci(voci, idVoce){ return (voci || []).map(v => v.id === idVoce ? Object.assign({}, v, { sci:"", sciDa:v.sci || v.sciDa || "" }) : v); }
// ...e lo sci torna libero, ma solo se è ancora assegnato a quell'atleta
function liberaSciDaVoce(skis, skiId, atleta, by, t){
  return (skis || []).map(x => x.id !== skiId || x.a !== atleta ? x : Object.assign({}, x, { a:"", dal:"", storia:(x.storia || []).concat([{ a:x.a, dal:x.dal || "", al:String(t).slice(0, 10) }]).slice(-30), mod:{ by, t } }));
}
function eliminaSci(items, id){ return (items || []).filter(x => x.id !== id); }
// ----- riporto dei saldi dalla stagione precedente: per ogni conto una voce «Riporto stagione …» nella stagione nuova -----
function pianoRiporto(prec, voci, prezzo, nuovi, esterni, stPrec, stNuova, opz, idGen, oggiStr, by, t){
  const o = opz || {}, iscr = iscrizioniPerAtleta(prec.gare, prec.start);
  const persone = (prec.people || []).concat(esterniComePersone(esterni, prec.people || []));
  const presenti = new Set((nuovi || []).map(chiave).concat((esterni || []).map(e => normK(e.nome))));
  const r = { voci:[], esterniNuovi:[], righe:[], usciti:[], saltati:0, totDare:0, totAvere:0 };
  persone.forEach(p => {
    const k = chiave(p), tot = conto(p, voci, prezzo, stPrec, iscr[k] || []).tot;
    if(Math.abs(tot) < 0.005) return;
    const nome = ((p.cognome || "") + " " + (p.nome || "")).trim();
    if((voci || []).some(v => v.st === stNuova && v.a === k && v.riporto === stPrec && !v.del)){ r.saltati++; return; }
    const dentro = presenti.has(k);
    if(!dentro){ r.usciti.push({ nome, tot }); if(!o.usciti) return; r.esterniNuovi.push({ k, nome:nome }); }
    r.voci.push({ id:idGen(), st:stNuova, a:k, lato:tot > 0 ? "dare" : "avere", altro:"", lid:"", d:oggiStr, desc:"Riporto stagione " + (prec.label || ""), eur:tondo(Math.abs(tot)), by, t, del:false, riporto:stPrec });
    r.righe.push({ nome, tot, uscito:!dentro });
    if(tot > 0) r.totDare = tondo(r.totDare + tot); else r.totAvere = tondo(r.totAvere - tot);
  });
  r.righe.sort((a, b) => a.nome.localeCompare(b.nome, "it", { sensitivity:"base" }));
  return r;
}
// ----- estratto conto in PDF: generatore minimale (Helvetica, testo e linee), senza librerie -----
const PDF_HW = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
function pdfLarg(t, size, bold){
  let w = 0;
  String(t).split("").forEach(ch => {
    let c = ch.charCodeAt(0);
    if(c > 126 || c < 32){ const b = ch.normalize("NFD").charCodeAt(0); c = (b >= 32 && b <= 126) ? b : 63; if(ch === "€") c = 48; }
    w += PDF_HW[c - 32];
  });
  return w * size / 1000 * (bold ? 1.07 : 1);
}
function pdfStr(t){
  const mappa = { "€":128, "’":39, "‘":39, "“":34, "”":34, "–":45, "—":45, "•":42, "…":46, "−":45, "×":215 };
  let o = "";
  String(t).split("").forEach(ch => {
    let c = mappa[ch] !== undefined ? mappa[ch] : ch.charCodeAt(0);
    if(c > 255) c = 63;
    if(c === 40 || c === 41 || c === 92) o += "\\" + String.fromCharCode(c);
    else if(c < 32) o += " ";
    else o += String.fromCharCode(c);
  });
  return "(" + o + ")";
}
function pdfAvvolgi(testo, maxW, size, bold){
  const righe = []; let cur = "";
  String(testo).split(/\s+/).filter(Boolean).forEach(par => {
    while(pdfLarg(par, size, bold) > maxW){                 // parola più lunga della riga: la spezzo
      let n = par.length; while(n > 1 && pdfLarg(par.slice(0, n), size, bold) > maxW) n--;
      if(cur){ righe.push(cur); cur = ""; }
      righe.push(par.slice(0, n)); par = par.slice(n);
    }
    const prova = cur ? cur + " " + par : par;
    if(cur && pdfLarg(prova, size, bold) > maxW){ righe.push(cur); cur = par; } else cur = prova;
  });
  if(cur) righe.push(cur);
  return righe.length ? righe : [""];
}
function pdfEuro(n){ return (Math.round((Number(n) || 0) * 100) / 100).toLocaleString("it-IT", { minimumFractionDigits:2, maximumFractionDigits:2 }); }
// lista: [{ nome, stagione, agg, righe:[{d, desc, dare, avere}], dare, avere, tot, note:[testo] }]  ->  Uint8Array del PDF
function pdfEstratti(lista, titoloSocieta){
  const W = 595.28, H = 841.89, M = 40, pagine = [];
  const NUM = x => (Math.round(x * 100) / 100).toString();
  let ops = null, y = 0, corr = null;
  const nuova = () => { ops = []; pagine.push(ops); y = H - M; };
  const col = (r, g, b) => NUM(r) + " " + NUM(g) + " " + NUM(b);
  const testo = (t, x, yy, size, bold, c) => ops.push("BT " + col.apply(null, c || [0.1, 0.1, 0.1]) + " rg /" + (bold ? "F2" : "F1") + " " + size + " Tf " + NUM(x) + " " + NUM(yy) + " Td " + pdfStr(t) + " Tj ET");
  const testoDx = (t, xdx, yy, size, bold, c) => testo(t, xdx - pdfLarg(t, size, bold), yy, size, bold, c);
  const rett = (x, yy, w, h, c) => ops.push(col.apply(null, c) + " rg " + NUM(x) + " " + NUM(yy) + " " + NUM(w) + " " + NUM(h) + " re f");
  const linea = (x1, y1, x2, y2, c, sp) => ops.push(col.apply(null, c) + " RG " + (sp || 0.5) + " w " + NUM(x1) + " " + NUM(y1) + " m " + NUM(x2) + " " + NUM(y2) + " l S");
  const CD = W - M - 70, CA = W - M, XD = M + 62, XV = M + 62, LV = CD - 70 - 8 - XV;   // colonne: data | voce | dare | avere
  const testata = () => {
    rett(M, y - 18, W - 2 * M, 18, [0.12, 0.23, 0.43]);
    testo("Data", M + 6, y - 12.5, 9, true, [1, 1, 1]); testo("Voce", XV, y - 12.5, 9, true, [1, 1, 1]);
    testoDx("Dare €", CD, y - 12.5, 9, true, [1, 1, 1]); testoDx("Avere €", CA - 4, y - 12.5, 9, true, [1, 1, 1]);
    y -= 18;
  };
  lista.forEach(a => {
    nuova();
    testo((titoloSocieta || "Sci Club").toUpperCase(), M, y - 10, 10, true, [0.12, 0.23, 0.43]);
    testoDx("Estratto conto", W - M, y - 10, 10, false, [0.4, 0.4, 0.4]);
    linea(M, y - 16, W - M, y - 16, [0.12, 0.23, 0.43], 1.2); y -= 40;
    testo(a.nome, M, y, 19, true, [0.1, 0.1, 0.1]); y -= 17;
    testo("Stagione " + a.stagione + " · aggiornato al " + a.agg, M, y, 10, false, [0.4, 0.4, 0.4]); y -= 24;
    testata();
    if(!a.righe.length){ testo("Nessuna voce registrata.", M + 6, y - 16, 10, false, [0.4, 0.4, 0.4]); y -= 26; }
    a.righe.forEach((r, i) => {
      const rr = pdfAvvolgi(r.desc || "", LV, 9.5, false), h = Math.max(1, rr.length) * 12 + 8;
      if(y - h < M + 40){ nuova(); testata(); }
      if(i % 2 === 1) rett(M, y - h, W - 2 * M, h, [0.955, 0.965, 0.985]);
      testo(r.d || "", M + 6, y - 14, 9, false, [0.35, 0.35, 0.35]);
      rr.forEach((riga, k) => testo(riga, XV, y - 14 - k * 12, 9.5, false));
      if(r.dare) testoDx(pdfEuro(r.dare), CD, y - 14, 9.5, false);
      if(r.avere) testoDx(pdfEuro(r.avere), CA - 4, y - 14, 9.5, false, [0.12, 0.5, 0.3]);
      linea(M, y - h, W - M, y - h, [0.85, 0.87, 0.9], 0.4);
      y -= h;
    });
    const blocco = 120 + (a.note || []).length * 26;
    if(y - blocco < M + 30) nuova();
    y -= 4; linea(M, y, W - M, y, [0.1, 0.1, 0.1], 1);
    testo("Somme", XV, y - 15, 10, true); testoDx(pdfEuro(a.dare), CD, y - 15, 10, true); testoDx(pdfEuro(a.avere), CA - 4, y - 15, 10, true, [0.12, 0.5, 0.3]); y -= 30;
    const rosso = a.tot > 0, verde = a.tot < 0, c = rosso ? [0.75, 0.22, 0.17] : verde ? [0.12, 0.56, 0.3] : [0.3, 0.3, 0.3];
    rett(M, y - 40, W - 2 * M, 40, rosso ? [0.99, 0.93, 0.92] : verde ? [0.9, 0.97, 0.93] : [0.94, 0.94, 0.94]);
    testo(rosso ? "DA PAGARE" : verde ? "A CREDITO (da restituire)" : "SALDO", M + 12, y - 25, 11, true, c);
    testoDx(a.tot === 0 ? "In pari" : "€ " + pdfEuro(Math.abs(a.tot)), W - M - 12, y - 26, 17, true, c);
    y -= 56;
    (a.note || []).forEach(n => pdfAvvolgi(n, W - 2 * M, 8.5, false).forEach(riga => { testo(riga, M, y, 8.5, false, [0.4, 0.4, 0.4]); y -= 11; }));
  });
  pagine.forEach((p, i) => { ops = p; testoDx("Pagina " + (i + 1) + " di " + pagine.length, W - M, 22, 8, false, [0.5, 0.5, 0.5]); });
  // ---- struttura del file ----
  const og = [];                                            // oggetti, indice+1 = numero
  og.push("<< /Type /Catalog /Pages 2 0 R >>");
  og.push("<< /Type /Pages /Kids [" + pagine.map((p, i) => (5 + i * 2) + " 0 R").join(" ") + "] /Count " + pagine.length + " >>");
  og.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  og.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  pagine.forEach((p, i) => {
    const cont = p.join("\n");
    og.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + W + " " + H + "] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents " + (6 + i * 2) + " 0 R >>");
    og.push("<< /Length " + cont.length + " >>\nstream\n" + cont + "\nendstream");
  });
  let out = "%PDF-1.4\n"; const off = [];
  og.forEach((o, i) => { off.push(out.length); out += (i + 1) + " 0 obj\n" + o + "\nendobj\n"; });
  const xref = out.length;
  out += "xref\n0 " + (og.length + 1) + "\n0000000000 65535 f \n" + off.map(x => String(x).padStart(10, "0") + " 00000 n \n").join("") + "trailer\n<< /Size " + (og.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF";
  const b = new Uint8Array(out.length); for(let i = 0; i < out.length; i++) b[i] = out.charCodeAt(i) & 255;
  return b;
}
// ----- cerca nei conti degli atleti le voci di noleggio sci non ancora collegate a uno sci dell'elenco -----
function nomeSciDaVoce(desc, eur){
  let t = String(desc || "");
  t = t.replace(/€\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s*€|\beuro\b/gi, " ");
  t = t.replace(/\b(affitto|affitti|affittati|noleggio|noleggi|noleggiati|noleggiato|affittato|sci|di|degli|dello|della|per|in|da|stagione|stagionale|x)\b/gi, " ");
  return t.replace(/[-–—:·,;()]/g, " ").replace(/\s+/g, " ").trim();
}
function sciDaVoci(voci, st, nomeDi){
  return (voci || []).filter(v => !v.del && !v.sci && v.lato === "dare" && (!st || v.st === st) && /(affitt|noleggi)/i.test(v.desc || "") && !/(scarpon|casco|bastonc|paraschin)/i.test(v.desc || ""))
    .map(v => {
      const nome = nomeSciDaVoce(v.desc, v.eur);
      return { voce:v.id, a:v.a, atleta:nomeDi(v.a), d:v.d || "", prezzo:Number(v.eur) || 0, desc:v.desc || "", nome:nome || "Sci di " + String(nomeDi(v.a)).split(" ")[0] };
    }).sort((x, y) => String(x.atleta).localeCompare(String(y.atleta), "it"));
}
// testo del sollecito WhatsApp: nome dell'atleta, voci (come in datiEstratto) e saldo da versare
function testoSollecito(nome, righe, tot){
  const e = n => String(tondo(n)).replace(".", ",");
  const L = (righe || []).filter(r => (Number(r.dare) || 0) > 0 || (Number(r.avere) || 0) > 0).slice(-12).map(r => "• " + (r.desc || "Voce") + ": " + ((Number(r.dare) || 0) > 0 ? "€ " + e(r.dare) : "già versati € " + e(r.avere)));
  return "Ciao! Sono dello Sci Club Limone. Il conto di " + cap(nome) + " è di € " + e(tot) + " da versare:\n" + L.join("\n") + "\nPuoi darmeli quando ci vediamo. Grazie mille!";
}
// ==PURE-END==

const esc = t => String(t == null ? "" : t).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const $ = id => document.getElementById(id);
const nomeOp = () => { try{ return localStorage.getItem("pranzi_operatore") || ""; }catch(e){ return ""; } };
const oggi = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const nuovoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const ponte = () => window.pranziApp || null;

// stato Generale
let items = [], unsub = null, tipoForm = "dare", editId = null, vista = "persone", filtro = "tutti", cerca = "", cestino = false, aperti = new Set(), delPending = null, delTimer = null;
// stato Atleti
let sItems = [], sFiltro = "tutti", sCerca = "", sAssegnaId = null, sScelta = "", sData = "", sEditId = null, sDelId = null, sDelTimer = null, unsubS = null;
let impPiano = null, cLog = [], cVista = "lista", cLogFiltro = "", cLogDa = "lista", cVoci = [], cEsterni = [], unsubC = null, cSel = null, cCerca = "", cCestino = false, cEditId = null, cLato = "dare", cDelPending = null, cDelTimer = null;
// pagina
let aperta = false, sezione = "atleti";

// ==CODA-START==
// ----- senza connessione: le modifiche restano sul telefono e partono da sole quando torna la rete (anche se chiudi l'app) -----
// Ogni modifica fatta offline viene salvata come «differenza» (voci aggiunte / cambiate / tolte, per id): così si può rimettere sopra
// i dati aggiornati dagli altri telefoni senza cancellare il lavoro di nessuno, e rimandarla due volte non la duplica.
const CODA_KEY = "da_coda_v1", CODA_KO = "da_coda_ko_v1";
const KEY_EL = { items: x => x && x.id, esterni: x => x && (x.id || x.nome), log: x => JSON.stringify(x) };
const CAMPI_DOC = { C: ["items", "esterni", "log"], S: ["items"] };
let CODA = [], CODA_FALLITE = [], codaTimer = null, codaInCorso = false, codaFlash = "", codaPronta = false, rawC, rawS;
const clonaDoc = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x));
const msgErr = e => String((e && ((e.code || "") + " " + (e.message || ""))) || e);
const eClientOffline = e => !navigator.onLine || /client is offline|offline/i.test(msgErr(e));
const eRete = e => !navigator.onLine || /unavailable|offline|network|deadline/i.test(msgErr(e));
function codaCarica(){ try{ CODA = JSON.parse(localStorage.getItem(CODA_KEY) || "[]") || []; CODA_FALLITE = JSON.parse(localStorage.getItem(CODA_KO) || "[]") || []; }catch(e){ CODA = []; CODA_FALLITE = []; } }
function codaSalva(){ try{ localStorage.setItem(CODA_KEY, JSON.stringify(CODA)); localStorage.setItem(CODA_KO, JSON.stringify(CODA_FALLITE)); }catch(e){} }
codaCarica();
function diffArr(vecchio, nuovo, kf, soloAggiunte){
  const mv = new Map(), mn = new Map(); (vecchio || []).forEach(x => mv.set(kf(x), x)); (nuovo || []).forEach(x => mn.set(kf(x), x));
  const add = [], upd = [], del = [];
  mn.forEach((x, k) => { if(k === undefined) return; if(!mv.has(k)) add.push(x); else if(JSON.stringify(mv.get(k)) !== JSON.stringify(x)) upd.push(x); });
  if(!soloAggiunte) mv.forEach((x, k) => { if(k !== undefined && !mn.has(k)) del.push(k); });
  return { add, upd, del };
}
function applicaArr(cur, d, kf, max){
  const upd = new Map((d.upd || []).map(x => [kf(x), x])), del = new Set(d.del || []), vis = new Set();
  const out = (cur || []).filter(x => !del.has(kf(x))).map(x => upd.has(kf(x)) ? upd.get(kf(x)) : x);
  out.forEach(x => vis.add(kf(x)));
  (d.add || []).forEach(x => { if(!vis.has(kf(x))){ out.push(x); vis.add(kf(x)); } });
  return max ? out.slice(-max) : out;
}
function applicaGruppo(dati, g, nomeDoc){
  const r = Object.assign({}, dati || {});
  CAMPI_DOC[nomeDoc].forEach(c => { if(g[c]) r[c] = applicaArr(r[c], g[c], KEY_EL[c], c === "log" ? MAX_LOG : 0); });
  return r;
}
function statoVirtuale(){        // dati del cloud + modifiche ancora in coda
  let c = clonaDoc(rawC), s = clonaDoc(rawS);
  CODA.forEach(g => { if(g.C) c = applicaGruppo(c, g.C, "C"); if(g.S) s = applicaGruppo(s, g.S, "S"); });
  return { c, s };
}
async function trans(fn){
  if(CODA.length || !navigator.onLine){ await accoda(fn); return; }
  try{ await runTransaction(db, fn); }
  catch(e){ if(eClientOffline(e)){ await accoda(fn); return; } throw e; }
}
async function accoda(fn){
  const base = statoVirtuale(), loc = new Map([[REF_C, clonaDoc(base.c)], [REF_S, clonaDoc(base.s)]]), prima = new Map([[REF_C, clonaDoc(base.c)], [REF_S, clonaDoc(base.s)]]);
  const tx = {
    get: async r => { if(!loc.has(r)) throw new Error("Questa modifica richiede la connessione."); const d = loc.get(r); return { exists: () => d !== undefined, data: () => d }; },
    set: (r, o) => { if(!loc.has(r)) throw new Error("Questa modifica richiede la connessione."); loc.set(r, clonaDoc(o)); }
  };
  await fn(tx);                                                                                  // se serve la rete davvero, qui lancia l'errore al chiamante
  const g = {}; let vuoto = true;
  [["C", REF_C], ["S", REF_S]].forEach(([n, ref]) => {
    const nuovo = loc.get(ref), vecchio = prima.get(ref); if(JSON.stringify(nuovo) === JSON.stringify(vecchio)) return;
    g[n] = {}; CAMPI_DOC[n].forEach(c => { const d = diffArr((vecchio || {})[c], (nuovo || {})[c], KEY_EL[c], c === "log"); if(d.add.length || d.upd.length || d.del.length){ g[n][c] = d; vuoto = false; } });
  });
  if(vuoto) return;
  CODA.push(g); codaSalva(); codaFlash = ""; barraCoda(); vistaConCoda(); if(codaPronta) programmaCoda(3000);
}
function programmaCoda(ms){ clearTimeout(codaTimer); codaTimer = setTimeout(svuotaCoda, ms); }
async function svuotaCoda(){
  if(codaInCorso || !CODA.length || !codaPronta) return;
  codaInCorso = true;
  try{
    while(CODA.length){
      if(!navigator.onLine) break;
      const g = CODA[0];
      try{
        await runTransaction(db, async tx => {
          const c = g.C ? await tx.get(REF_C) : null, s = g.S ? await tx.get(REF_S) : null;
          if(c) tx.set(REF_C, applicaGruppo(c.exists() ? c.data() : {}, g.C, "C"));
          if(s) tx.set(REF_S, applicaGruppo(s.exists() ? s.data() : {}, g.S, "S"));
        });
        CODA.shift(); codaSalva();
      } catch(e){
        if(eRete(e)) break;
        CODA_FALLITE.push({ g, errore: msgErr(e).slice(0, 120), t: new Date().toISOString() }); CODA.shift(); codaSalva();   // non si butta: resta salvata, avviso in rosso
      }
    }
  } finally { codaInCorso = false; }
  if(!CODA.length && !CODA_FALLITE.length){ codaFlash = "✓ Modifiche sincronizzate"; setTimeout(() => { if(!CODA.length){ codaFlash = ""; barraCoda(); } }, 4000); }
  barraCoda(); vistaConCoda();
  if(CODA.length) programmaCoda(8000);
}
function barraCoda(){
  let b = document.getElementById("daCodaBar");
  if(!b){ b = document.createElement("div"); b.id = "daCodaBar"; b.style.cssText = "position:fixed; left:12px; right:12px; bottom:16px; z-index:3000; border-radius:14px; padding:11px 14px; font:700 13.5px system-ui; line-height:1.4; box-shadow:0 6px 20px rgba(0,0,0,.25); display:none;"; document.body.appendChild(b); }
  if(CODA_FALLITE.length){ b.style.display = ""; b.style.background = "#FDE4E1"; b.style.color = "#8A1C14"; b.textContent = "⚠️ " + CODA_FALLITE.length + " modifica/e non sincronizzata/e (" + CODA_FALLITE[0].errore + "). Tocca qui per scartarle dopo aver controllato."; b.onclick = () => { if(confirm("Scarto le modifiche non sincronizzate?")){ CODA_FALLITE = []; codaSalva(); barraCoda(); } }; }
  else if(CODA.length){ b.onclick = null; b.style.display = ""; b.style.background = "#FFF3C4"; b.style.color = "#3b2a00"; b.textContent = "⏳ " + CODA.length + (CODA.length === 1 ? " modifica" : " modifiche") + " in attesa di connessione, salvate sul telefono. Le vedi già qui e partono da sole: non reinserirle."; }
  else if(codaFlash){ b.onclick = null; b.style.display = ""; b.style.background = "#DFF5E6"; b.style.color = "#0B5D2A"; b.textContent = codaFlash; }
  else b.style.display = "none";
}
function vistaConCoda(){
  const v = statoVirtuale(), c = v.c, s = v.s;
  cVoci = c ? (c.items || []) : []; cEsterni = c ? (c.esterni || []) : []; cLog = c ? (c.log || []) : []; sItems = s ? (s.items || []) : [];
  cRidisegna(); if(aperta && sezione === "sci") sDisegna();
}
function codaAvvia(){ codaPronta = true; barraCoda(); if(CODA.length) programmaCoda(1500); }   // chiamata quando la pagina Dare/Avere è aperta (utente già collegato)
window.addEventListener("online", () => { if(CODA.length) programmaCoda(500); });
window.addEventListener("beforeunload", e => { if(CODA.length){ e.preventDefault(); e.returnValue = ""; } });
// ==CODA-END==


async function scrivi(fn){
  await trans(async tx => {
    const s = await tx.get(REF), cur = s.exists() ? (s.data().items || []) : [];
    tx.set(REF, { items: fn(cur) });
  });
}
async function cScrivi(fn, ev){
  await trans(async tx => {
    const s = await tx.get(REF_C), dati = s.exists() ? s.data() : {};
    tx.set(REF_C, Object.assign({}, dati, { items: fn(dati.items || []), log: aggiungiLog(dati.log, ev) }));
  });
}
async function cScriviConSci(fnVoci, fnSci, ev){
  await trans(async tx => {
    const c = await tx.get(REF_C), s = await tx.get(REF_S), dc = c.exists() ? c.data() : {}, ds = s.exists() ? s.data() : {};
    tx.set(REF_C, Object.assign({}, dc, { items: fnVoci(dc.items || []), log: aggiungiLog(dc.log, ev) }));
    tx.set(REF_S, Object.assign({}, ds, { items: fnSci(ds.items || []) }));
  });
}
async function sScrivi(fn, ev, fnVoci){
  await trans(async tx => {
    const s = await tx.get(REF_S), dati = s.exists() ? s.data() : {};
    const c = (ev && ev.length) || fnVoci ? await tx.get(REF_C) : null;
    const nuovi = fn(dati.items || []);
    tx.set(REF_S, Object.assign({}, dati, { items: nuovi }));
    if(c){ const d = c.exists() ? c.data() : {};   // registro e addebiti sul conto dell'atleta, nella stessa operazione
      tx.set(REF_C, Object.assign({}, d, { items: fnVoci ? fnVoci(d.items || [], nuovi) : (d.items || []), log: aggiungiLog(d.log, ev) })); }
  });
}
async function cScriviTutto(fnItems, fnEsterni, ev){
  await trans(async tx => {
    const s = await tx.get(REF_C), dati = s.exists() ? s.data() : {};
    tx.set(REF_C, Object.assign({}, dati, { items: fnItems(dati.items || []), esterni: fnEsterni(dati.esterni || []), log: aggiungiLog(dati.log, ev) }));
  });
}
async function cScriviEsterni(fn, ev){
  await trans(async tx => {
    const s = await tx.get(REF_C), dati = s.exists() ? s.data() : {};
    tx.set(REF_C, Object.assign({}, dati, { items: dati.items || [], esterni: fn(dati.esterni || []), log: aggiungiLog(dati.log, ev) }));
  });
}

// =============== GENERALE ===============
function disegnaRiepilogo(){
  const att = items.filter(x => !x.del), t = totali(att);
  const col = t.saldo > 0 ? "#1E8E4E" : t.saldo < 0 ? "#C0392B" : "var(--ink)";
  const box = (titolo, val, colore) => '<div style="flex:1; background:#fff; border:1px solid var(--border); border-radius:14px; padding:10px 8px; text-align:center;"><div style="font-size:11px; font-weight:800; color:var(--ink-soft); text-transform:uppercase; letter-spacing:.04em;">' + titolo + '</div><div style="font-size:17px; font-weight:800; margin-top:3px; color:' + colore + ';">' + esc(val) + '</div></div>';
  $("daSum").innerHTML = '<div style="display:flex; gap:8px;">' + box("Da dare", eur(t.dare), "#C0392B") + box("Da avere", eur(t.avere), "#1E8E4E") + box("Saldo", (t.saldo > 0 ? "+" : "") + eur(t.saldo), col) + '</div>'
    + '<div style="font-size:12px; color:var(--ink-soft); margin-top:6px;">Dare = soldi che dobbiamo dare noi · Avere = soldi che dobbiamo ricevere · Saldo = avere − dare</div>';
  const nomi = [...new Set(att.map(x => x.chi).filter(Boolean))].sort((a, b) => a.localeCompare(b, "it", { sensitivity:"base" }));
  $("daChiList").innerHTML = nomi.map(n => '<option value="' + esc(n) + '">').join("");
}
function rigaHtml(x){
  const segno = x.tipo === "dare" ? "−" : "+", colore = x.tipo === "dare" ? "#C0392B" : "#1E8E4E";
  const azioni = x.del
    ? '<button class="bk-mini" data-da-ripr="' + x.id + '">Ripristina</button>'
    : '<button class="rg-btn" data-da-mod="' + x.id + '" title="Modifica">✎</button><button class="rg-btn" data-da-del="' + x.id + '" title="Elimina">' + (delPending === x.id ? "⚠️" : "🗑") + '</button>';
  const ult = x.mod ? " · modificato da " + esc(x.mod.by) + " il " + esc(dIt(String(x.mod.t).slice(0, 10))) : "";
  return '<div style="display:flex; justify-content:space-between; gap:8px; align-items:flex-start; padding:9px 0; border-top:1px solid var(--border);">'
    + '<div style="min-width:0;"><div style="font-size:14.5px; font-weight:600;">' + esc(x.desc || "(senza descrizione)") + '</div>'
    + '<div style="font-size:12px; color:var(--ink-soft);">' + esc(dIt(x.d)) + (x.chi ? " · " + esc(x.chi) : "") + " · " + esc(x.by || "") + ult + '</div>'
    + (delPending === x.id ? '<div style="font-size:12px; color:#B42318; font-weight:700;">Tocca di nuovo il cestino per eliminare</div>' : '') + '</div>'
    + '<div style="display:flex; align-items:center; flex-shrink:0; gap:2px;"><b style="color:' + colore + '; white-space:nowrap;">' + segno + " " + esc(eur(x.eur)) + '</b>' + azioni + '</div></div>';
}
function disegnaLista(){
  disegnaRiepilogo();
  const q = norm(cerca);
  let lista = items.filter(x => !!x.del === cestino).filter(x => filtro === "tutti" || x.tipo === filtro)
    .filter(x => !q || norm((x.chi || "") + " " + (x.desc || "")).includes(q));
  const el = $("daList");
  if(!lista.length){ el.innerHTML = '<div style="font-size:13px; color:var(--ink-soft); padding:14px 0;">' + (cestino ? "Il cestino è vuoto." : (items.some(x => !x.del) ? "Nessun risultato." : "Ancora nessuna voce: aggiungila qui sopra.")) + '</div>'; return; }
  if(vista === "cronologia" || cestino){
    el.innerHTML = '<div style="background:#fff; border:1px solid var(--border); border-radius:14px; padding:2px 12px;">' + lista.slice().sort((a, b) => a.d < b.d ? 1 : a.d > b.d ? -1 : 0).map(rigaHtml).join("") + '</div>';
    return;
  }
  el.innerHTML = perPersona(lista).map(p => {
    const open = aperti.has(p.k) || !!q, s = p.t.saldo, col = s > 0 ? "#1E8E4E" : s < 0 ? "#C0392B" : "var(--ink-soft)";
    return '<div style="background:#fff; border:1px solid var(--border); border-radius:14px; margin-bottom:8px; overflow:hidden;">'
      + '<button data-da-grp="' + esc(p.k) + '" style="width:100%; display:flex; justify-content:space-between; align-items:center; gap:8px; padding:12px; background:none; border:none; text-align:left; font:inherit; color:inherit; cursor:pointer;">'
      + '<div><div style="font-weight:800; font-size:15px;">' + esc(p.nome) + '</div><div style="font-size:12px; color:var(--ink-soft);">' + p.righe.length + (p.righe.length === 1 ? " voce" : " voci") + ' · dare ' + esc(eur(p.t.dare)) + ' · avere ' + esc(eur(p.t.avere)) + '</div></div>'
      + '<div style="display:flex; align-items:center; gap:6px;"><b style="color:' + col + ';">' + (s > 0 ? "+" : "") + esc(eur(s)) + '</b><span>' + (open ? "⌃" : "⌄") + '</span></div></button>'
      + (open ? '<div style="padding:0 12px 4px;">' + p.righe.map(rigaHtml).join("") + '</div>' : '') + '</div>';
  }).join("");
}
function chip(on){ return "sr-chip" + (on ? " on" : ""); }
function disegnaControlli(){
  $("daTipoDare").className = chip(tipoForm === "dare"); $("daTipoAvere").className = chip(tipoForm === "avere");
  $("daVP").className = chip(vista === "persone"); $("daVC").className = chip(vista === "cronologia");
  $("daFT").className = chip(filtro === "tutti"); $("daFD").className = chip(filtro === "dare"); $("daFA").className = chip(filtro === "avere");
  $("daCest").textContent = cestino ? "← Torna all'elenco" : "🗑 Cancellate";
  $("daSalva").textContent = editId ? "Salva modifica" : "Aggiungi";
  $("daAnnulla").style.display = editId ? "" : "none";
}
function svuotaForm(){
  editId = null; tipoForm = "dare";
  $("daChi").value = ""; $("daDesc").value = ""; $("daImp").value = ""; $("daData").value = oggi(); $("daErr").textContent = "";
  disegnaControlli();
}
async function salva(){
  const chi = $("daChi").value.trim(), desc = $("daDesc").value.trim(), imp = importo($("daImp").value), d = $("daData").value || oggi();
  if(!imp){ $("daErr").textContent = "Scrivi un importo valido."; return; }
  if(!chi && !desc){ $("daErr").textContent = "Scrivi almeno con chi o una descrizione."; return; }
  $("daErr").textContent = "";
  const by = nomeOp() || "?", t = new Date().toISOString(), id = editId;
  try{
    if(id) await scrivi(c => c.map(x => x.id === id ? Object.assign({}, x, { chi, desc, eur:imp, tipo:tipoForm, d, mod:{ by, t } }) : x));
    else await scrivi(c => c.concat([{ id:nuovoId(), d, chi, desc, eur:imp, tipo:tipoForm, by, t, del:false }]));
    svuotaForm();
  }catch(e){ $("daErr").textContent = "Non salvato: controlla la connessione e riprova."; }
}
function modifica(id){
  const x = items.find(y => y.id === id); if(!x) return;
  editId = id; tipoForm = x.tipo;
  $("daChi").value = x.chi || ""; $("daDesc").value = x.desc || ""; $("daImp").value = String(x.eur).replace(".", ","); $("daData").value = x.d || oggi();
  disegnaControlli(); $("daOverlay").scrollTop = 0;
}
async function elimina(id){
  const by = nomeOp() || "?", t = new Date().toISOString();
  try{ await scrivi(c => c.map(x => x.id === id ? Object.assign({}, x, { del:true, delBy:by, delT:t }) : x)); }catch(e){ $("daErr").textContent = "Non eliminato: controlla la connessione."; }
}
async function ripristina(id){
  try{ await scrivi(c => c.map(x => x.id === id ? Object.assign({}, x, { del:false }) : x)); }catch(e){ $("daErr").textContent = "Non ripristinato: controlla la connessione."; }
}
async function copiaTesto(txt){
  let ok = false;
  try{ await navigator.clipboard.writeText(txt); ok = true; }catch(e){}
  if(!ok){ try{ const ta = document.createElement("textarea"); ta.value = txt; ta.style.cssText = "position:fixed; opacity:0;"; document.body.appendChild(ta); ta.select(); ok = document.execCommand("copy"); ta.remove(); }catch(e){} }
  return ok;
}
// ----- backup e ripristino di conti atleti + sci a noleggio (stesso formato del file allegato alla mail della domenica) -----
function bkTesto(){
  return JSON.stringify({ tipo:"dare-avere-backup", v:1, t:new Date().toISOString(), conti:{ items:cVoci, esterni:cEsterni, log:cLog }, sci:{ items:sItems } }, null, 1);
}
function bkMsg(t){ $("cvBkMsg").textContent = t; }
async function bkCopia(){ const ok = await copiaTesto(bkTesto()); bkMsg(ok ? "Backup copiato: incollalo in una nota o in un messaggio a te stesso." : "Copia non riuscita: usa «Scarica file»."); }
function bkFile(){
  try{
    const a = document.createElement("a"), g = new Date().toISOString().slice(0, 10);
    a.href = URL.createObjectURL(new Blob([bkTesto()], { type:"application/json" })); a.download = "backup-dare-avere-" + g + ".json";
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    bkMsg("File scaricato.");
  }catch(e){ bkMsg("Download non riuscito: usa «Copia backup»."); }
}
async function bkRipristina(){
  let b; try{ b = JSON.parse($("cvBkTxt").value.trim()); }catch(e){ bkMsg("Testo non valido: incolla tutto il backup, dall'inizio alla fine."); return; }
  if(!b || b.tipo !== "dare-avere-backup" || !b.conti || !Array.isArray(b.conti.items) || !b.sci || !Array.isArray(b.sci.items)){ bkMsg("Questo non sembra un backup di Dare/Avere."); return; }
  const nEst = Array.isArray(b.conti.esterni) ? b.conti.esterni.length : 0, quando = b.t ? new Date(b.t).toLocaleString("it-IT") : "data sconosciuta";
  if(!confirm("Ripristino il backup del " + quando + ": " + b.conti.items.length + " voci, " + nEst + " esterni, " + b.sci.items.length + " sci.\n\nI dati attuali di Dare/Avere e degli sci vengono SOSTITUITI. Prima ti copio un backup di quelli di adesso. Continuo?")) return;
  try{ await copiaTesto(bkTesto()); }catch(e){}
  const by = nomeOp() || "?", t = new Date().toISOString();
  try{
    await runTransaction(db, async tx => {
      const s = await tx.get(REF_C), dati = s.exists() ? s.data() : {};
      const log = aggiungiLog(Array.isArray(b.conti.log) ? b.conti.log : [], [{ t, by, az:"backup", a:"", chi:"Tutti gli atleti", txt:"Ripristinato il backup del " + quando }]);
      tx.set(REF_C, Object.assign({}, dati, b.conti, { items:b.conti.items, esterni:Array.isArray(b.conti.esterni) ? b.conti.esterni : [], log }));
      tx.set(REF_S, Object.assign({}, b.sci, { items:b.sci.items }));
    });
    $("cvBkTxt").value = "";
    bkMsg("Backup ripristinato. (Il testo dei dati di prima è nella clipboard, se serve tornare indietro.)");
  }catch(e){ bkMsg("Ripristino non riuscito: controlla la connessione. Nulla è stato cambiato."); }
}
// ----- estratti conto in PDF -----
function datiEstratto(p){
  aggiornaIscrizioni();
  const c = contoDi(p), b = ponte(), st = (b.stagioni ? b.stagioni() : []).find(x => x.id === b.stagione()), oggi = new Date();
  const righe = c.auto.concat(c.man).map(r => {
    const altro = r.altro ? atletaDa(r.altro) : null;
    return { d:r.d ? dIt(r.d) : "", desc:(r.desc || "") + (altro ? " (" + cap(altro.cognome) + ")" : ""), dare:r.lato === "dare" ? r.eur : 0, avere:r.lato === "avere" ? r.eur : 0 };
  });
  const note = [];
  if(c.restoPranzi) note.push("Dai pranzi restano " + eur(c.restoPranzi) + " non usati: sono già conteggiati e si scalano da quello che deve.");
  note.push("Dare = a carico dell'atleta · Avere = a suo favore. Saldo = Dare meno Avere.");
  return { nome:nomeCompleto(p), stagione:(st && st.label) || "", agg:oggi.toLocaleDateString("it-IT"), righe, dare:c.dare, avere:c.avere, tot:c.tot, note };
}
async function consegnaPdf(bytes, nome){
  const file = new File([bytes], nome, { type:"application/pdf" });
  try{
    if(navigator.canShare && navigator.canShare({ files:[file] })){ await navigator.share({ files:[file], title:nome }); return "PDF pronto: scegli dove inviarlo o salvarlo."; }
  }catch(e){ if(e && e.name === "AbortError") return "Annullato."; }
  const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = nome;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  return "PDF scaricato.";
}
const nomeFile = t => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
async function pdfScheda(){
  const p = atletaDa(cSel); if(!p) return;
  const d = datiEstratto(p);
  try{ $("cvPdfMsg").textContent = await consegnaPdf(pdfEstratti([d], "Sci Club Limone"), "Estratto-conto-" + nomeFile(d.nome) + "-" + nomeFile(d.stagione) + ".pdf"); }
  catch(e){ $("cvPdfMsg").textContent = "PDF non riuscito."; }
}
async function pdfTutti(){
  const lista = tuttiConti().map(datiEstratto).filter(d => d.righe.length).sort((a, b) => a.nome.localeCompare(b.nome, "it"));
  if(!lista.length){ $("cvMsg").textContent = "Nessun conto con voci da stampare."; return; }
  try{ $("cvMsg").textContent = (await consegnaPdf(pdfEstratti(lista, "Sci Club Limone"), "Estratti-conto-" + nomeFile(lista[0].stagione) + ".pdf")) + " (" + lista.length + " atleti, uno per pagina)"; }
  catch(e){ $("cvMsg").textContent = "PDF non riuscito."; }
}
// =============== SOLLECITI WHATSAPP ===============
function sollNumero(t){ const n = String(t || "").replace(/[^\d+]/g, ""); return n.startsWith("+") ? n.slice(1) : n.startsWith("00") ? n.slice(2) : "39" + n; }
function sollDebitori(solo){
  aggiornaIscrizioni();
  return tuttiConti().filter(p => !solo || chiave(p) === solo).map(p => ({ p, d:datiEstratto(p) })).filter(x => x.d.tot > 0).sort((a, c) => c.d.tot - a.d.tot);
}
function sollRender(solo){
  const box = $("sollLista"); if(!box) return;
  const L = sollDebitori(solo), b = ponte(), inv = (b.sollecitati && b.sollecitati()) || {};
  if(!L.length){ box.innerHTML = '<div style="padding:14px; color:var(--ink-soft);">Nessuno deve versare niente ✅</div>'; return; }
  box.innerHTML = L.map((x, i) => {
    const gen = (b.genitori && !x.p.esterno) ? (b.genitori(x.p) || []) : [], k = chiave(x.p), gia = inv[k];
    const btns = gen.map((g, j) => '<button data-sw="' + i + '|' + j + '" class="bk-btn sec" style="width:auto; padding:8px 12px; margin:6px 6px 0 0; color:#128C7E;">💬 ' + esc(String(g.nome || "Genitore").split(" ")[0]) + '</button>').join("")
      + '<button data-sc="' + i + '" class="bk-btn sec" style="width:auto; padding:8px 12px; margin:6px 6px 0 0;">📋 Copia</button>';
    return '<div style="padding:12px; border-top:1px solid var(--border);"><div style="display:flex; justify-content:space-between; gap:8px; font-weight:800;"><span>' + esc(nomeCompleto(x.p)) + '</span><span style="color:#B42318;">' + eur(x.d.tot) + '</span></div>'
      + '<div style="font-size:12.5px; color:var(--ink-soft); margin-top:2px;">' + (gen.length ? "" : "nessun genitore con numero in Rubrica") + (gia ? (gen.length ? "" : " · ") + "ultimo sollecito " + new Date(gia).getDate() + "/" + (new Date(gia).getMonth() + 1) : "") + '</div>' + btns + '</div>';
  }).join("");
}
function sollApri(solo){
  let ov = $("sollOverlay");
  if(ov) ov.remove();
  ov = document.createElement("div"); ov.id = "sollOverlay";
  ov.style.cssText = "position:fixed; inset:0; z-index:9000; background:rgba(15,23,42,.55); display:flex; align-items:flex-end; justify-content:center;";
  ov.innerHTML = '<div style="background:#fff; width:100%; max-width:560px; max-height:88vh; overflow:auto; border-radius:18px 18px 0 0;"><div style="display:flex; justify-content:space-between; align-items:center; padding:14px 14px 8px; position:sticky; top:0; background:#fff;"><b style="font-size:16px;">📨 Solleciti Dare/Avere</b><button id="sollChiudi" class="bk-btn sec" style="width:auto; padding:6px 12px; margin:0;">Chiudi</button></div><div style="padding:0 14px 6px; font-size:12.5px; color:var(--ink-soft);">Chi ha un saldo da versare. Tocca il nome del genitore: si apre WhatsApp con il messaggio già scritto, tu premi solo Invia.</div><div id="sollLista"></div><div style="height:18px;"></div></div>';
  document.body.appendChild(ov);
  ov.addEventListener("click", async e => {
    if(e.target === ov || e.target.id === "sollChiudi"){ ov.remove(); return; }
    const w = e.target.closest("[data-sw]"), c = e.target.closest("[data-sc]");
    const L = sollDebitori(solo), b = ponte();
    if(w){
      const [i, j] = w.dataset.sw.split("|").map(Number), x = L[i]; if(!x) return;
      const g = (b.genitori(x.p) || [])[j]; if(!g) return;
      window.open("https://wa.me/" + sollNumero(g.tel) + "?text=" + encodeURIComponent(testoSollecito(x.p.nome, x.d.righe, x.d.tot)), "_blank");
      if(b.segnaSollecitato) b.segnaSollecitato(chiave(x.p));
      sollRender(solo);
    } else if(c){
      const x = L[Number(c.dataset.sc)]; if(!x) return;
      const ok = await copiaTesto(testoSollecito(x.p.nome, x.d.righe, x.d.tot));
      c.textContent = ok ? "✅ Copiato" : "Copia non riuscita";
    }
  });
  sollRender(solo);
}
async function copiaElenco(){
  const ok = await copiaTesto(csv(items.filter(x => !x.del)));
  $("daErr").textContent = ok ? "Elenco copiato: incollalo in Excel o in una nota (colonne separate da ;)." : "Copia non riuscita.";
}

// =============== ATLETI ===============
function atleti(){
  const b = ponte(); if(!b) return [];
  return b.people().slice().sort((a, c) => (a.cognome || "").localeCompare(c.cognome || "", "it", { sensitivity:"base" }) || (a.nome || "").localeCompare(c.nome || "", "it", { sensitivity:"base" }));
}
const nomeCompleto = p => cap((p.cognome || "") + " " + (p.nome || "")).trim();
function esterniLista(){ return esterniComePersone(cEsterni, atleti()); }
function tuttiConti(){ return atleti().concat(esterniLista()); }
function atletaDa(k){ return tuttiConti().find(p => chiave(p) === k); }
let cIscr = {}, cPonteVecchio = false, cDiagAperta = false;
function aggiornaIscrizioni(){
  const b = ponte();
  cPonteVecchio = !!b && typeof b.gareDati !== "function";
  try{ const g = (b && typeof b.gareDati === "function") ? b.gareDati() : null; cIscr = g ? iscrizioniPerAtleta(g.gare, g.start) : {}; }catch(e){ cIscr = {}; }
}
function contoDi(p){ const b = ponte(); return conto(p, cVoci, b.prezzo(), b.stagione(), cIscr[chiave(p)] || []); }
function badge(tot){
  if(tot > 0) return '<span style="font-weight:800; color:#C0392B;">Da pagare ' + esc(eur(tot)) + '</span>';
  if(tot < 0) return '<span style="font-weight:800; color:#1E8E4E;">Da restituire ' + esc(eur(-tot)) + '</span>';
  return '<span style="font-weight:700; color:var(--ink-soft);">In pari</span>';
}
function rigaElenco(x){
  return '<button data-cv-apri="' + esc(chiave(x.p)) + '" style="width:100%; display:flex; justify-content:space-between; align-items:center; gap:8px; background:#fff; border:1px solid var(--border); border-radius:14px; padding:12px 14px; margin-bottom:8px; text-align:left; font:inherit; color:inherit; cursor:pointer;">'
    + '<div style="font-weight:700; font-size:15px;">' + esc(nomeCompleto(x.p)) + '</div><div style="font-size:13.5px; text-align:right;">' + badge(x.c.tot) + '</div></button>';
}
function disegnaDiagnosi(){
  const b = ponte(), box = $("cvDiag"); if(!box) return;
  let righe = [], errore = "";
  if(b && typeof b.gareDati === "function"){
    try{ const g = b.gareDati(); righe = diagnosiIscrizioni(g.gare, g.start, atleti().map(chiave)); }catch(e){ errore = "Errore nel leggere le gare: " + (e && e.message || e); }
  } else errore = "L'app non passa i dati delle gare: aggiorna index.html su GitHub e riapri l'app.";
  const addebitate = Object.keys(cIscr).reduce((t, k) => t + cIscr[k].length, 0);
  let corpo;
  if(errore) corpo = '<div style="font-size:13px; color:#B42318; font-weight:700; line-height:1.45;">' + esc(errore) + '</div>';
  else if(!righe.length) corpo = '<div style="font-size:13px; line-height:1.45;">Nessuna cartella in <b>Gare → Ordine di partenza</b> per questa stagione. Crea una cartella e carica il PDF.</div>';
  else corpo = '<div style="font-size:13px; margin-bottom:6px;">Iscrizioni addebitate in tutto: <b>' + addebitate + '</b></div>' + righe.map(r =>
    '<div style="padding:8px 0; border-top:1px solid var(--border); font-size:13px; line-height:1.45;"><b>📁 ' + esc(r.cartella) + '</b><br><span style="color:' + (r.ok ? "#1E8E4E" : "#B42318") + ';">' + (r.ok ? "✓ " : "✗ ") + esc(r.msg) + '</span></div>').join("");
  box.innerHTML = '<div style="background:#fff; border:1px solid var(--border); border-radius:14px; padding:12px; margin:0 0 12px;">'
    + '<button data-cv-diag="1" style="width:100%; display:flex; justify-content:space-between; align-items:center; background:none; border:none; font:inherit; font-weight:800; color:inherit; padding:0; cursor:pointer;"><span>🔍 Controllo iscrizioni gare</span><span>' + (cDiagAperta ? "⌃" : "⌄") + '</span></button>'
    + (cDiagAperta ? '<div style="margin-top:8px;">' + corpo + '</div>' : '') + '</div>';
}
function cDisegnaElenco(){
  aggiornaIscrizioni();
  disegnaDiagnosi();
  if(!ponte()){ $("cvRighe").innerHTML = '<div style="font-size:13px; color:var(--ink-soft); padding:14px 0;">Dati dell\'app non disponibili: ricarica la pagina.</div>'; return; }
  const q = normK(cCerca), atl = atleti().map(p => ({ p, c:contoDi(p) })), est = esterniLista().map(p => ({ p, c:contoDi(p) })), tutti = atl.concat(est);
  const daPagare = tondo(tutti.reduce((t, x) => t + (x.c.tot > 0 ? x.c.tot : 0), 0)), daRest = tondo(tutti.reduce((t, x) => t + (x.c.tot < 0 ? -x.c.tot : 0), 0));
  const box = (tit, val, col) => '<div style="flex:1; background:#fff; border:1px solid var(--border); border-radius:14px; padding:10px 8px; text-align:center;"><div style="font-size:11px; font-weight:800; color:var(--ink-soft); text-transform:uppercase;">' + tit + '</div><div style="font-size:18px; font-weight:800; margin-top:3px; color:' + col + ';">' + esc(val) + '</div></div>';
  $("cvSum").innerHTML = '<div style="display:flex; gap:8px;">' + box("Da incassare", eur(daPagare), "#C0392B") + box("Da restituire", eur(daRest), "#1E8E4E") + '</div>'
    + (cPonteVecchio ? '<div style="margin-top:8px; padding:10px 12px; border-radius:12px; background:#FFF6D6; border:1px solid #F2B705; font-size:13px; line-height:1.45;">⚠️ Le iscrizioni alle gare non arrivano: manca l\'aggiornamento di <b>index.html</b> su GitHub (o l\'app tiene in memoria la versione vecchia: chiudila e riaprila).</div>' : '');
  const filtra = L => L.filter(x => !q || normK(nomeCompleto(x.p)).includes(q));
  const la = filtra(atl), le = filtra(est);
  $("cvRighe").innerHTML = la.length ? la.map(rigaElenco).join("") : '<div style="font-size:13px; color:var(--ink-soft); padding:14px 0;">Nessun atleta trovato.</div>';
  $("cvEstRighe").innerHTML = le.length ? le.map(rigaElenco).join("") : '<div style="font-size:13px; color:var(--ink-soft); padding:4px 0 8px;">' + (est.length ? "Nessun risultato." : "Nessun esterno: aggiungine uno qui sotto (es. Mercatino esterni).") + '</div>';
}
function cella(v){ return '<div style="text-align:right; font-variant-numeric:tabular-nums;">' + (v === "" ? "" : esc(v)) + '</div>'; }
function cRigaTabella(r, tipo){
  const bg = tipo === "auto" ? "background:#F4F7FD;" : tipo === "del" ? "background:#FBEAEA; opacity:.85;" : "";
  const altro = r.altro ? atletaDa(r.altro) : null;
  const desc = (r.desc || "") + (r.altro ? " (" + (altro ? cap(altro.cognome) : cap(r.altro)) + ")" : "");
  const meta = [r.d ? dIt(r.d) : "", r.tag || "", tipo === "man" || tipo === "del" ? (r.by && r.by !== "?" ? r.by : "") : "", r.mod ? "modificata da " + r.mod.by : ""].filter(Boolean).join(" · ");
  let az = "";
  if(tipo === "man") az = '<button class="rg-btn" data-cv-mod="' + r.id + '" title="Modifica">✎</button><button class="rg-btn" data-cv-del="' + r.id + '" title="Elimina">' + (cDelPending === r.id ? "⚠️" : "🗑") + '</button>';
  if(tipo === "del") az = '<button class="bk-mini" data-cv-ripr="' + r.id + '">Ripristina</button>';
  return '<div style="display:grid; grid-template-columns:1fr 70px 70px; gap:6px; align-items:start; padding:9px 10px; border-top:1px solid var(--border); ' + bg + '">'
    + '<div style="min-width:0;"><div style="font-size:14px; font-weight:600; word-break:break-word;">' + esc(desc) + '</div>'
    + (meta ? '<div style="font-size:11.5px; color:var(--ink-soft);">' + esc(meta) + '</div>' : '')
    + (cDelPending === r.id ? '<div style="font-size:12px; color:#B42318; font-weight:700;">Tocca di nuovo il cestino per eliminare</div>' : '')
    + (az ? '<div style="margin-top:2px;">' + az + '</div>' : '') + '</div>'
    + cella(r.lato === "dare" ? fmt(r.eur) : "") + cella(r.lato === "avere" ? "-" + fmt(r.eur) : "") + '</div>';
}
function cDisegnaScheda(){
  aggiornaIscrizioni();
  const p = atletaDa(cSel);
  $("cvEstDel").style.display = p && p.esterno ? "" : "none";
  $("cvPagBox").style.display = cCestino || !p ? "none" : "flex";
  if(!p){ $("cvTab").innerHTML = '<div style="padding:14px;">Atleta non trovato in questa stagione.</div>'; $("cvTot").innerHTML = ""; return; }
  const c = contoDi(p);
  $("cvNome").textContent = (p.cognome || "") + " " + (p.nome || "");
  const intest = '<div style="display:grid; grid-template-columns:1fr 70px 70px; gap:6px; padding:8px 10px; background:var(--blue-dark); color:#fff; font-size:12px; font-weight:800; border-radius:12px 12px 0 0;"><div>Voce</div><div style="text-align:right;">Dare</div><div style="text-align:right;">Avere</div></div>';
  if(cCestino){
    const del = cVoci.filter(x => x.st === ponte().stagione() && x.a === cSel && x.del);
    const corpoD = del.length ? del.map(r => cRigaTabella(r, "del")).join("") : '<div style="padding:14px; font-size:13px; color:var(--ink-soft);">Nessuna voce cancellata.</div>';
    $("cvTab").innerHTML = '<div style="background:#fff; border:1px solid var(--border); border-radius:12px; overflow:hidden;">' + intest + corpoD + '</div>';
    $("cvTot").innerHTML = "";
    return;
  }
  let corpo = c.auto.map(r => cRigaTabella(r, "auto")).join("") + c.man.map(r => cRigaTabella(r, "man")).join("");
  if(!c.auto.length && !c.man.length) corpo = '<div style="padding:14px; font-size:13px; color:var(--ink-soft);">Ancora nessuna voce.</div>';
  const sub = '<div style="display:grid; grid-template-columns:1fr 70px 70px; gap:6px; padding:9px 10px; border-top:2px solid var(--ink); font-weight:800;"><div>Somme</div>' + cella(fmt(c.dare)) + cella(c.avere ? "-" + fmt(c.avere) : "0") + '</div>';
  $("cvTab").innerHTML = '<div style="background:#fff; border:1px solid var(--border); border-radius:12px; overflow:hidden;">' + intest + corpo + sub + '</div>';
  const col = c.tot > 0 ? "#C0392B" : c.tot < 0 ? "#1E8E4E" : "var(--ink)";
  const testo = c.tot > 0 ? "Da pagare " + eur(c.tot) : c.tot < 0 ? "A credito dell'atleta: da restituire " + eur(-c.tot) : "In pari";
  $("cvTot").innerHTML = '<div style="background:#fff; border:1px solid var(--border); border-radius:12px; padding:12px; margin-top:10px; display:flex; justify-content:space-between; align-items:center;"><b style="letter-spacing:.03em;">TOTALE</b><b style="font-size:20px; color:' + col + ';">' + (c.tot > 0 ? "+" : "") + esc(fmt(c.tot)) + '</b></div>'
    + '<div style="font-size:13px; font-weight:700; color:' + col + '; margin-top:6px;">' + esc(testo) + '</div>'
    + (accontiVersati(c) ? '<div style="font-size:12.5px; color:var(--ink-soft); margin-top:4px;">Acconti già versati: ' + esc(eur(accontiVersati(c))) + '</div>' : '')
    + (c.restoPranzi ? '<div style="font-size:12.5px; color:var(--ink-soft); margin-top:4px; line-height:1.45;">Dai pranzi restano ' + esc(eur(c.restoPranzi)) + ' non usati: sono già conteggiati e si scalano da quello che deve.</div>' : '')
    + '<div style="font-size:12px; color:var(--ink-soft); margin-top:6px; line-height:1.45;">Dare = a carico dell\'atleta · Avere = a suo favore (con il segno −). Totale negativo = ha soldi da avere.</div>';
}
// acconti versati dall'atleta: voci manuali a «avere» che iniziano con «Acconto» (l'«Acconto gare» automatico è a parte)
function accontiVersati(c){ return tondo(c.man.filter(x => x.lato === "avere" && norm(x.desc).indexOf("acconto") === 0).reduce((t, x) => t + (Number(x.eur) || 0), 0)); }
function cPagMsg(t){ const e = $("cvPagMsg"); if(e) e.textContent = t || ""; }
// acconto: precompila il modulo (Avere, «Acconto») e porta il cursore sull'importo
function cAccontoForm(){
  if(!cSel || cCestino) return;
  cSvuotaForm(); cLato = "avere"; $("cvDesc").value = "Acconto"; cDisegnaControlli(); cPagMsg("");
  $("cvForm").scrollIntoView({ behavior:"smooth", block:"center" });
  setTimeout(() => { try{ $("cvImp").focus(); }catch(e){} }, 350);
}
// saldato: registra in un colpo solo il pagamento di tutto quello che resta da pagare
async function cSaldato(){
  const p = atletaDa(cSel); if(!p || cCestino) return;
  const c = contoDi(p);
  if(!(c.tot > 0)){ cPagMsg(c.tot < 0 ? "Non c'è niente da saldare: è lui ad avere " + eur(-c.tot) + "." : "È già in pari: niente da saldare."); return; }
  if(!confirm("Segno come saldato " + eur(c.tot) + " di " + nomeCompleto(p) + "?\n\nViene aggiunta una voce «Saldato» a Avere di " + eur(c.tot) + ", e il totale va a zero.")) return;
  const by = nomeOp() || "?", t = new Date().toISOString(), st = ponte().stagione(), chi = nomeCompleto(p);
  try{
    const nuove = creaVoci({ st, a:cSel, altro:"", d:oggi(), desc:"Saldato", eur:c.tot, lato:"avere", by, t, id:nuovoId(), id2:nuovoId() });
    await cScrivi(cv => cv.concat(nuove), [{ t, by, az:"nuova", a:cSel, a2:"", chi, txt:testoVoce({ lato:"avere", eur:c.tot, desc:"Saldato" }) }]);
    cPagMsg("✅ Saldato: " + eur(c.tot) + " registrati.");
  }catch(e){ cPagMsg("Non salvato: controlla la connessione e riprova."); }
}
function cRiempiCollega(){
  const s = $("cvLink"), cur = s.value;
  s.innerHTML = '<option value="">Nessun collegamento</option>' + tuttiConti().filter(p => chiave(p) !== cSel).map(p => '<option value="' + esc(chiave(p)) + '">' + esc(nomeCompleto(p)) + '</option>').join("");
  s.value = cur;
}
function cDisegnaControlli(){
  $("cvLatoD").className = chip(cLato === "dare"); $("cvLatoA").className = chip(cLato === "avere");
  $("cvSalva").textContent = cEditId ? "Salva modifica" : "Aggiungi";
  $("cvFormTit").textContent = cEditId ? "Modifica voce" : "Nuova voce";
  $("cvLink").disabled = false;
  $("cvAnnulla").style.display = cEditId ? "" : "none";
  $("cvCest").textContent = cCestino ? "← Torna alla scheda" : "🗑 Voci cancellate";
}
function cSvuotaForm(){
  cEditId = null; cLato = "dare";
  $("cvDesc").value = ""; $("cvImp").value = ""; $("cvData").value = oggi(); $("cvLink").value = ""; $("cvErr").textContent = "";
  cDisegnaControlli();
}
const AZ_LOG = { nuova:["➕", "Aggiunta"], modifica:["✏️", "Modificata"], elimina:["🗑", "Cancellata"], ripristina:["♻️", "Ripristinata"], "esterno+":["👤", "Esterno aggiunto"], "esterno-":["👤", "Esterno tolto"], "sci+":["⛷", "Sci aggiunti"], "sci>":["🔴", "Sci assegnato"], "sci<":["⚪", "Sci rientrato"], "sci~":["⛷", "Sci modificato"], "sci-":["⛷", "Sci eliminato"], riporto:["↪️", "Riporto saldi"], backup:["♻️", "Backup ripristinato"] };
function cDisegnaLog(){
  const lista = logCompleto(cLog, cVoci, cLogFiltro);
  const quando = t => { const d = new Date(t); return isNaN(d) ? "" : d.toLocaleString("it-IT", { day:"2-digit", month:"2-digit", year:"2-digit", hour:"2-digit", minute:"2-digit" }); };
  const p = cLogFiltro ? atletaDa(cLogFiltro) : null;
  $("cvLogTit").textContent = cLogFiltro ? "Modifiche di " + (p ? nomeCompleto(p) : "questo atleta") : "Tutte le modifiche";
  $("cvLogList").innerHTML = lista.length ? lista.slice(0, 300).map(e => {
    const a = AZ_LOG[e.az] || ["•", e.az], pa = e.a ? atletaDa(e.a) : null, chi = e.chi || (pa ? nomeCompleto(pa) : "");
    return '<div style="padding:10px 12px; border-top:1px solid var(--border);">'
      + '<div style="display:flex; justify-content:space-between; gap:8px; font-size:12px; color:var(--ink-soft);"><span>' + esc(quando(e.t)) + '</span><b>' + esc(e.by && e.by !== "?" ? e.by : "—") + '</b></div>'
      + '<div style="font-size:14px; font-weight:700; margin-top:2px;">' + a[0] + " " + esc(a[1]) + (chi && !cLogFiltro ? " · " + esc(chi) : "") + '</div>'
      + '<div style="font-size:13px; word-break:break-word;">' + esc(e.txt || "") + '</div>'
      + (e.prima ? '<div style="font-size:12px; color:var(--ink-soft); word-break:break-word;">prima: ' + esc(e.prima) + '</div>' : '')
      + (e.storico ? '<div style="font-size:11.5px; color:var(--ink-soft);">(voce precedente al registro: dettagli parziali)</div>' : '') + '</div>';
  }).join("") : '<div style="padding:14px; font-size:13px; color:var(--ink-soft);">Ancora nessuna modifica.</div>';
}
function cApriLog(da, filtro){ cLogDa = da; cLogFiltro = filtro || ""; cVai("log"); }
function cVai(v){
  cVista = v;
  $("cvLista").style.display = v === "lista" ? "" : "none";
  $("cvScheda").style.display = v === "scheda" ? "" : "none";
  $("cvLogView").style.display = v === "log" ? "" : "none";
  if(v === "lista"){ cSel = null; cDisegnaElenco(); }
  else if(v === "log"){ cDisegnaLog(); }
  else { cCestino = false; cDelPending = null; cRiempiCollega(); cSvuotaForm(); cDisegnaScheda(); }
  $("daOverlay").scrollTop = 0;
}
function cRidisegna(){ if(!aperta || sezione !== "atleti") return; if(cVista === "log") cDisegnaLog(); else if(cSel) cDisegnaScheda(); else cDisegnaElenco(); }
async function cSalva(){
  const desc = $("cvDesc").value.trim(), imp = importo($("cvImp").value), d = $("cvData").value || oggi(), altro = $("cvLink").value;
  if(!imp){ $("cvErr").textContent = "Scrivi un importo valido."; return; }
  if(!desc){ $("cvErr").textContent = "Scrivi una descrizione (es. Acquisto attacchi)."; return; }
  $("cvErr").textContent = "";
  const by = nomeOp() || "?", t = new Date().toISOString(), id = cEditId, st = ponte().stagione();
  try{
    const chi = nomeCompleto(atletaDa(cSel) || {});
    if(id){
      const vecchia = cVoci.find(y => y.id === id) || {};
      const nomeLink = k => { if(!k) return "nessuno"; const q = atletaDa(k); return q ? nomeCompleto(q) : k; };
      const cambiaLink = (vecchia.altro || "") !== altro;
      await cScrivi(c => ricollegaVoci(c, id, { desc, eur:imp, d, lato:cLato }, altro, by, t, nuovoId()),
        [{ t, by, az:"modifica", a:vecchia.a || cSel, a2:altro || vecchia.altro || "", chi,
           txt:testoVoce({ lato:cLato, eur:imp, desc }) + (cambiaLink ? " · collegata a " + nomeLink(altro) : ""),
           prima:vecchia.desc != null ? testoVoce(vecchia) + (cambiaLink ? " · collegata a " + nomeLink(vecchia.altro) : "") : "" }]);
    } else {
      const nuove = creaVoci({ st, a:cSel, altro, d, desc, eur:imp, lato:cLato, by, t, id:nuovoId(), id2:nuovoId() });
      const altroP = altro ? atletaDa(altro) : null;
      await cScrivi(c => c.concat(nuove), [{ t, by, az:"nuova", a:cSel, a2:altro, chi, txt:testoVoce({ lato:cLato, eur:imp, desc }) + (altro ? " · collegata a " + (altroP ? nomeCompleto(altroP) : "un altro atleta") : "") }]);
    }
    cSvuotaForm();
  }catch(e){ $("cvErr").textContent = "Non salvato: controlla la connessione e riprova."; }
}
function nomeLinkSafe(k){ const q = atletaDa(k); return q ? nomeCompleto(q) : k + " (non più in elenco)"; }
function cModifica(id){
  const x = cVoci.find(y => y.id === id); if(!x) return;
  cEditId = id; cLato = x.lato;
  $("cvDesc").value = x.desc || ""; $("cvImp").value = String(x.eur).replace(".", ","); $("cvData").value = x.d || oggi(); $("cvLink").value = x.altro || "";
  if(($("cvLink").value || "") !== (x.altro || "")){ const o = document.createElement("option"); o.value = x.altro; o.textContent = nomeLinkSafe(x.altro); $("cvLink").appendChild(o); $("cvLink").value = x.altro; }
  cDisegnaControlli();
  $("cvForm").scrollIntoView({ behavior:"smooth", block:"center" });
}
async function cCancella(id, flag){
  const by = nomeOp() || "?", t = new Date().toISOString();
  const x = cVoci.find(y => y.id === id) || {};
  if(flag && x.sci){   // addebito di un noleggio sci: eliminarlo libera anche lo sci
    const sk = sItems.find(y => y.id === x.sci), nomeSk = sk ? sk.nome : "Sci";
    try{ await cScriviConSci(c => scollegaVoceSci(segnaCancellata(c, id, true, by, t), id), s => liberaSciDaVoce(s, x.sci, x.a, by, t),
      [{ t, by, az:"elimina", a:x.a || cSel, a2:"", chi:nomeCompleto(atletaDa(x.a || cSel) || {}), txt:testoVoce(x) },
       { t, by, az:"sci<", a:x.a || "", chi:nomeSci(x.a), txt:nomeSk + " liberato (addebito eliminato dal conto)" }]); }
    catch(e){ $("cvErr").textContent = "Operazione non riuscita: controlla la connessione."; }
    return;
  }
  try{ await cScrivi(c => segnaCancellata(c, id, flag, by, t), [{ t, by, az:flag ? "elimina" : "ripristina", a:x.a || cSel, a2:x.altro || "", chi:nomeCompleto(atletaDa(x.a || cSel) || {}), txt:testoVoce(x) }]); }catch(e){ $("cvErr").textContent = "Operazione non riuscita: controlla la connessione."; }
}
async function cAggiungiEsterno(){
  const nome = $("cvEstNome").value.trim().replace(/\s+/g, " "), err = $("cvEstErr");
  if(!nome){ err.textContent = "Scrivi il nome."; return; }
  const k = normK(nome);
  if(cEsterni.some(e => normK(e.nome) === k)){ err.textContent = "C'è già un esterno con questo nome."; return; }
  err.textContent = "";
  try{
    await cScriviEsterni(c => c.concat([{ nome:cap(nome) }]), [{ t:new Date().toISOString(), by:nomeOp() || "?", az:"esterno+", a:k, chi:cap(nome), txt:"Aggiunto all'elenco degli esterni" }]);
    $("cvEstNome").value = "";
    if(atleti().some(p => chiave(p) === k)) err.textContent = "Salvato. Esiste anche un atleta con questo nome: qui comparirà solo dopo averlo cancellato dalla pagina Atleti dell'app.";
  }catch(e){ err.textContent = "Non salvato: controlla la connessione."; }
}
async function cRimuoviEsterno(){
  const p = atletaDa(cSel); if(!p || !p.esterno) return;
  const k = cSel;
  if(cVoci.some(x => !x.del && (x.a === k || x.altro === k))){ $("cvErr").textContent = "Ha ancora delle voci: cancellale prima, poi potrai rimuoverlo."; return; }
  if(!confirm("Rimuovere «" + nomeCompleto(p) + "» dall'elenco degli esterni?")) return;
  try{ await cScriviEsterni(c => c.filter(e => normK(e.nome) !== k), [{ t:new Date().toISOString(), by:nomeOp() || "?", az:"esterno-", a:k, chi:nomeCompleto(p), txt:"Tolto dall'elenco degli esterni" }]); cVai("lista"); }
  catch(e){ $("cvErr").textContent = "Non rimosso: controlla la connessione."; }
}
function impLeggi(){
  const righe = leggiCsvSchede($("cvImpTxt").value);
  return { righe, piano: pianoImport(righe, atleti(), cEsterni, cVoci, ponte().stagione(), { mercatino:$("cvImpMerc").checked, saltaAcconto:$("cvImpAcc").checked, creaEsterni:$("cvImpEst").checked }) };
}
function impControlla(){
  const out = $("cvImpOut"), go = $("cvImpGo");
  go.style.display = "none"; impPiano = null;
  if(!$("cvImpTxt").value.trim()){ out.innerHTML = '<div style="color:#B42318; font-weight:700; font-size:13px;">Scegli il file o incolla il testo.</div>'; return; }
  const { righe, piano } = impLeggi();
  if(!righe.length){ out.innerHTML = '<div style="color:#B42318; font-weight:700; font-size:13px;">Non trovo righe valide: il file deve avere le colonne Atleta;Descrizione;Lato;Importo;Collega.</div>'; return; }
  impPiano = piano;
  const nomi = k => { const p = atletaDa(k); return p ? nomeCompleto(p) : k; };
  const tot = Object.keys(piano.totali).sort((a, b) => nomi(a).localeCompare(nomi(b), "it")).map(k => { const t = piano.totali[k]; return '<div style="display:flex; justify-content:space-between; gap:8px; font-size:13px;"><span>' + esc(nomi(k)) + '</span><b>' + esc(fmt(tondo(t.dare - t.avere))) + '</b></div>'; }).join("");
  out.innerHTML = '<div style="font-size:13.5px; font-weight:700; margin:8px 0 4px;">' + piano.voci.length + ' voci da inserire</div>'
    + (tot ? '<div style="font-size:12px; color:var(--ink-soft); margin-bottom:4px;">Totale delle voci importate per atleta (dare − avere), senza pranzi e gare automatici:</div>' + tot : '')
    + (piano.saltate ? '<div style="font-size:12.5px; margin-top:6px;">Saltate ' + piano.saltate + ' righe «Acconto gare».</div>' : '')
    + (piano.doppie ? '<div style="font-size:12.5px; margin-top:6px;">' + piano.doppie + ' righe sono già presenti e non si ripetono.</div>' : '')
    + (piano.nuoviEsterni.length ? '<div style="font-size:12.5px; margin-top:6px;">Verranno creati come conti separati (non atleti dell\'app): ' + esc(piano.nuoviEsterni.map(e => e.nome).join(", ")) + '.</div>' : '')
    + (piano.senzaLink.length ? '<div style="font-size:12.5px; margin-top:6px; color:#B42318;">Collegamento non trovato (le voci restano senza collegamento): ' + esc(piano.senzaLink.join(", ")) + '</div>' : '')
    + (piano.nonTrovati.length ? '<div style="font-size:12.5px; margin-top:6px; color:#B42318; font-weight:700;">Atleti non trovati nell\'app, non importati: ' + esc(piano.nonTrovati.join(", ")) + '. Se sono atleti di questa stagione controlla come sono scritti nella rubrica; altrimenti spunta «crealo come conto separato».</div>' : '');
  go.style.display = piano.voci.length ? "" : "none";
}
async function impEsegui(){
  const out = $("cvImpOut"), { piano } = impLeggi();
  if(!piano.voci.length){ return; }
  const by = nomeOp() || "?", t = new Date().toISOString(), st = ponte().stagione(), d = oggi();
  $("cvImpGo").disabled = true;
  try{
    if(piano.nuoviEsterni.length) await cScriviEsterni(c => c.concat(piano.nuoviEsterni.filter(n => !c.some(e => normK(e.nome) === n.k)).map(n => ({ nome:n.nome }))), []);
    const nuove = [];
    piano.voci.forEach(v => creaVoci({ st, a:v.a, altro:v.altro, d, desc:v.desc, eur:v.eur, lato:v.lato, by, t, id:nuovoId(), id2:nuovoId() }).forEach(x => nuove.push(x)));
    await cScrivi(c => c.concat(nuove), [{ t, by, az:"nuova", a:"", chi:"Importazione", txt:"Importate " + piano.voci.length + " voci da file" }]);
    out.innerHTML = '<div style="color:#1E8E4E; font-weight:800; font-size:14px; margin-top:8px;">Fatto: ' + piano.voci.length + ' voci importate. Apri gli atleti per controllarle.</div>';
    $("cvImpTxt").value = ""; $("cvImpGo").style.display = "none"; impPiano = null;
  }catch(e){ out.innerHTML = '<div style="color:#B42318; font-weight:700; font-size:13px;">Non importato: controlla la connessione e riprova.</div>'; }
  $("cvImpGo").disabled = false;
}
let ripPiano = null;
function ripDati(){
  const b = ponte();
  if(!b || typeof b.stagioni !== "function" || typeof b.datiStagione !== "function") return { err:"Per questa funzione carica anche il nuovo index.html su GitHub, poi riapri l'app." };
  const lista = b.stagioni(), i = lista.findIndex(x => x.id === b.stagione());
  if(i < 0 || i !== lista.length - 1) return { err:"Apri la stagione attuale (l'ultima) e riprova: il riporto si fa sulla stagione nuova." };
  if(i === 0) return { err:"C'è una sola stagione: non c'è niente da riportare." };
  const prec = lista[i - 1], d = b.datiStagione(prec.id);
  return { prec:Object.assign({ label:prec.label }, d), stPrec:prec.id, stNuova:b.stagione(), label:prec.label };
}
function ripCalcola(){
  const out = $("cvRipOut"), go = $("cvRipGo"), dati = ripDati();
  ripPiano = null; go.style.display = "none";
  if(dati.err){ out.innerHTML = '<div style="color:#B42318; font-weight:700; font-size:13px;">' + esc(dati.err) + '</div>'; return; }
  const b = ponte(), by = nomeOp() || "?", t = new Date().toISOString();
  const p = pianoRiporto(dati.prec, cVoci, b.prezzo(), atleti(), cEsterni, dati.stPrec, dati.stNuova, { usciti:$("cvRipEst").checked }, nuovoId, oggi(), by, t);
  p.label = dati.label; ripPiano = p;
  let h = '<div style="font-size:13.5px; line-height:1.5; margin:8px 0;">Dalla stagione <b>' + esc(dati.label) + '</b>: <b>' + p.voci.length + '</b> conti da riportare · da incassare (Dare) <b>' + esc(eur(p.totDare)) + '</b> · da restituire (Avere) <b>' + esc(eur(p.totAvere)) + '</b>.'
    + (p.saltati ? '<br>' + p.saltati + ' già riportati prima: li salto.' : '') + '</div>';
  if(p.righe.length) h += '<div style="max-height:220px; overflow:auto; border:1px solid var(--border); border-radius:10px; background:#fff;">' + p.righe.map(x =>
    '<div style="display:flex; justify-content:space-between; gap:8px; padding:7px 10px; border-top:1px solid var(--border); font-size:13px;"><span>' + esc(x.nome) + (x.uscito ? ' <i style="color:var(--ink-soft);">(non più in elenco)</i>' : '') + '</span><b style="color:' + (x.tot > 0 ? '#B42318' : '#1E8E4E') + ';">' + (x.tot > 0 ? 'Dare ' : 'Avere ') + esc(eur(Math.abs(x.tot))) + '</b></div>').join("") + '</div>';
  if(p.usciti.length && !$("cvRipEst").checked) h += '<div style="font-size:12.5px; color:#B7791F; margin-top:8px; line-height:1.45;"><b>Non riportati</b> (non sono nella stagione nuova): ' + p.usciti.map(x => esc(x.nome) + " " + esc(eur(x.tot))).join(", ") + '. Spunta la casella sopra per riportarli come conti separati.</div>';
  out.innerHTML = h;
  if(p.voci.length) go.style.display = "";
  else if(!p.saltati) out.innerHTML += '<div style="font-size:13px; margin-top:6px;">Nessun saldo da riportare.</div>';
}
async function ripEsegui(){
  const out = $("cvRipOut"), p = ripPiano; if(!p || !p.voci.length) return;
  const by = nomeOp() || "?", t = new Date().toISOString();
  $("cvRipGo").disabled = true;
  try{
    const nuoveV = p.voci;
    await cScriviTutto(c => c.concat(nuoveV.filter(v => !c.some(x => x.st === v.st && x.a === v.a && x.riporto === v.riporto && !x.del))),
      e => e.concat(p.esterniNuovi.filter(n => !e.some(x => normK(x.nome) === n.k)).map(n => ({ nome:n.nome }))),
      [{ t, by, az:"riporto", a:"", chi:"Tutti gli atleti", txt:"Riporto saldi da " + p.label + ": " + p.voci.length + " conti · Dare " + eur(p.totDare) + " · Avere " + eur(p.totAvere) }]);
    out.innerHTML = '<div style="color:#1E8E4E; font-weight:800; font-size:14px; margin-top:8px;">Fatto: riportati ' + p.voci.length + ' conti. Li trovi nella scheda di ogni atleta come «Riporto stagione ' + esc(p.label) + '».</div>';
    $("cvRipGo").style.display = "none"; ripPiano = null;
  }catch(e){ out.innerHTML = '<div style="color:#B42318; font-weight:700; font-size:13px;">Non riportato: controlla la connessione e riprova.</div>'; }
  $("cvRipGo").disabled = false;
}
const SCI_ROSSO = "#D92D20";
function nomeSci(k){ if(!k) return ""; const p = atletaDa(k); return p ? nomeCompleto(p) : k; }
function sDisegna(){
  if(!$("sLista")) return;
  const n = contaSci(sItems), nomeDi = k => { const p = atletaDa(k); return p ? nomeCompleto(p) : k; };
  $("sRiepilogo").innerHTML = '<span style="color:' + SCI_ROSSO + ';">●</span> <b>' + n.noleggiati + '</b> noleggiati · <b>' + n.liberi + '</b> ancora liberi · ' + n.tot + ' in tutto';
  $("sFTutti").className = chip(sFiltro === "tutti"); $("sFLiberi").className = chip(sFiltro === "liberi"); $("sFNol").className = chip(sFiltro === "noleggiati");
  const righe = righeSci(sItems, sFiltro, sCerca, nomeDi);
  const opz = '<option value="">Scegli l\'atleta…</option>' + tuttiConti().map(p => '<option value="' + esc(chiave(p)) + '"' + (chiave(p) === sScelta ? " selected" : "") + '>' + esc(nomeCompleto(p)) + '</option>').join("");
  const btn = (att, id, testo, extra) => '<button data-' + att + '="' + esc(id) + '" style="border:1px solid var(--border); background:#fff; border-radius:999px; padding:6px 11px; font-size:12.5px; font-weight:700; color:var(--blue-dark);' + (extra || "") + '">' + testo + '</button>';
  $("sLista").innerHTML = righe.length ? righe.map(x => {
    const nol = !!x.a;
    let h = '<div style="padding:10px 12px; border-top:1px solid var(--border);">'
      + '<div style="display:flex; align-items:center; gap:10px;">'
      + '<span style="flex:none; width:14px; height:14px; border-radius:50%; ' + (nol ? 'background:' + SCI_ROSSO + ';' : 'border:2px solid #CBD5E1;') + '"></span>'
      + '<div style="flex:1; min-width:0;"><div style="font-weight:800; font-size:15px; word-break:break-word;">' + esc(x.nome) + '</div>'
      + '<div style="font-size:12.5px; color:' + (nol ? SCI_ROSSO : 'var(--ink-soft)') + '; word-break:break-word;">' + (nol ? 'Noleggiato a ' + esc(nomeDi(x.a)) + (x.dal ? ' · dal ' + esc(dataBreve(x.dal)) : '') : 'Libero') + (x.prezzo ? ' · ' + esc(fmt(x.prezzo)) + ' €' : '') + (x.note ? ' · ' + esc(x.note) : '') + '</div></div></div>'
      + '<div style="display:flex; flex-wrap:wrap; gap:6px; margin:8px 0 0 24px;">'
      + btn("s-ass", x.id, nol ? "Cambia atleta" : "Assegna")
      + (nol ? btn("s-rit", x.id, "↩ Rientrato") : "")
      + btn("s-mod", x.id, "✏️")
      + btn("s-del", x.id, sDelId === x.id ? "Sicuro? Tocca ancora" : "🗑", sDelId === x.id ? " color:#B42318; border-color:#B42318;" : "")
      + '</div>';
    if(sAssegnaId === x.id) h += '<div style="margin:10px 0 2px 24px; background:#F8FAFF; border:1px solid var(--border); border-radius:12px; padding:10px;">'
      + '<select id="sSelAtl" style="width:100%; padding:10px; border-radius:10px; border:1px solid var(--border); font-size:15px; background:#fff; margin-bottom:8px;">' + opz + '</select>'
      + '<input id="sSelData" type="date" value="' + esc(sData || oggi()) + '" style="width:100%; padding:10px; border-radius:10px; border:1px solid var(--border); font-size:15px; background:#fff; margin-bottom:8px;">'
      + '<div style="display:flex; gap:8px;"><button data-s-ok="' + esc(x.id) + '" class="bk-btn" style="margin:0; flex:1;">Conferma</button><button data-s-no="1" class="bk-btn sec" style="margin:0; flex:1;">Annulla</button></div></div>';
    if(sEditId === x.id) h += '<div style="margin:10px 0 2px 24px; background:#F8FAFF; border:1px solid var(--border); border-radius:12px; padding:10px;">'
      + '<input id="sEdNome" value="' + esc(x.nome) + '" placeholder="Sci (es. Volkl 136)" style="width:100%; padding:10px; border-radius:10px; border:1px solid var(--border); font-size:15px; background:#fff; margin-bottom:8px;">'
      + '<input id="sEdPrezzo" inputmode="decimal" value="' + esc(x.prezzo ? String(x.prezzo).replace(".", ",") : "") + '" placeholder="Prezzo noleggio in € (facoltativo)" style="width:100%; padding:10px; border-radius:10px; border:1px solid var(--border); font-size:15px; background:#fff; margin-bottom:8px;">'
      + '<input id="sEdNote" value="' + esc(x.note || "") + '" placeholder="Note (facoltativo)" style="width:100%; padding:10px; border-radius:10px; border:1px solid var(--border); font-size:15px; background:#fff; margin-bottom:8px;">'
      + '<div style="display:flex; gap:8px;"><button data-s-save="' + esc(x.id) + '" class="bk-btn" style="margin:0; flex:1;">Salva</button><button data-s-no="1" class="bk-btn sec" style="margin:0; flex:1;">Annulla</button></div></div>';
    return h + '</div>';
  }).join("") : '<div style="padding:14px; font-size:13px; color:var(--ink-soft);">' + (sItems.length ? "Nessuno sci corrisponde." : "Ancora nessuno sci: aggiungili qui sopra.") + '</div>';
}
let sScanLista = [];
function sScanDisegna(){
  const box = $("sScanBox"); box.style.display = "";
  if(!sScanLista.length){ box.innerHTML = '<div style="font-size:13.5px; line-height:1.5;">Non trovo voci di noleggio da collegare: nei conti di questa stagione non ci sono addebiti con «affitto» o «noleggio» nella descrizione che non siano già legati a uno sci.</div>'; return; }
  box.innerHTML = '<div style="font-weight:800; margin-bottom:6px;">Ho trovato ' + sScanLista.length + ' noleggi nei conti</div>'
    + '<div style="font-size:12.5px; color:var(--ink-soft); line-height:1.45; margin-bottom:8px;">Correggi il nome dello sci (modello e misura) se serve, togli la spunta a quelli che non vuoi. Il prezzo è quello già addebitato, e la voce nel conto resta com\'è: viene solo collegata allo sci, senza addebitare di nuovo.</div>'
    + sScanLista.map((x, i) => '<div style="border-top:1px solid var(--border); padding:8px 0;"><label style="display:flex; gap:8px; align-items:flex-start;"><input type="checkbox" data-sscan-on="' + i + '" ' + (x.on ? "checked" : "") + ' style="margin-top:4px;"><span style="flex:1; font-size:13.5px;"><b>' + esc(x.atleta) + '</b> · ' + fmt(x.prezzo) + ' €' + (x.d ? ' · ' + esc(dataBreve(x.d)) : '') + '<br><span style="color:var(--ink-soft); font-size:12px;">voce: ' + esc(x.desc) + '</span></span></label>'
      + '<input data-sscan-nome="' + i + '" value="' + esc(x.nome) + '" placeholder="Modello e misura (es. Volkl 136)" style="width:100%; box-sizing:border-box; padding:9px; border-radius:10px; border:1px solid var(--border); font-size:14.5px; margin-top:5px;"></div>').join("")
    + '<button id="sScanOk" class="bk-btn" style="margin-top:10px;">Aggiungi all\'elenco e collega</button><button id="sScanNo" class="bk-btn sec" style="margin-top:6px;">Annulla</button>';
}
function sScanApri(){
  const st = ponte().stagione(), nomeDi = k => { const p = atletaDa(k); return p ? nomeCompleto(p) : k; };
  sScanLista = sciDaVoci(cVoci, st, nomeDi).map(x => Object.assign({ on:true }, x)); sScanDisegna();
}
async function sScanConferma(){
  const scelti = sScanLista.filter(x => x.on && String(x.nome).trim()); if(!scelti.length){ $("sErr").textContent = "Nessun noleggio selezionato."; return; }
  const by = nomeOp() || "?", t = new Date().toISOString(), mappa = new Map(), nuovi = scelti.map(x => { const id = nuovoId(); mappa.set(x.voce, id); return { id, nome:String(x.nome).replace(/\s+/g, " ").trim(), prezzo:x.prezzo, note:"", a:x.a, dal:x.d || t.slice(0, 10), by, t, storia:[] }; });
  const ev = [{ t, by, az:"sci+", chi:"Affitto sci", txt:nuovi.length + " sci dai conti degli atleti: " + nuovi.map(x => x.nome).join(", ") }];
  try{
    await sScrivi(c => c.concat(nuovi.filter(n => !c.some(y => y.a === n.a && y.nome === n.nome && y.dal === n.dal))), ev, (v) => (v || []).map(x => mappa.has(x.id) ? Object.assign({}, x, { sci:mappa.get(x.id) }) : x));
    $("sScanBox").style.display = "none"; $("sErr").textContent = ""; sScanLista = [];
  }catch(e){ $("sErr").textContent = "Non salvato: controlla la connessione."; }
}
async function sAggiungi(){
  const nomi = sciDaTesto($("sNuovi").value, importo($("sPrezzoComune").value)), err = $("sErr");
  if(!nomi.length){ err.textContent = "Scrivi almeno uno sci."; return; }
  err.textContent = "";
  const by = nomeOp() || "?", t = new Date().toISOString();
  const nuovi = nomi.map(x => ({ id:nuovoId(), nome:x.nome, prezzo:x.prezzo, note:"", a:"", dal:"", by, t }));
  try{ await sScrivi(c => c.concat(nuovi), [{ t, by, az:"sci+", chi:"Affitto sci", txt:nuovi.length + " sci: " + nomi.map(x => x.nome + (x.prezzo ? " (" + fmt(x.prezzo) + " €)" : "")).join(", ") }]); $("sNuovi").value = ""; $("sPrezzoComune").value = ""; err.textContent = nuovi.length === 1 ? "Aggiunto 1 sci." : "Aggiunti " + nuovi.length + " sci."; }
  catch(e){ err.textContent = "Non salvato: controlla la connessione. Se resta, le regole di Firebase potrebbero non permettere questo documento."; }
}
async function sAzione(fn, ev, fnVoci){
  try{ await sScrivi(fn, ev, fnVoci); }catch(e){ $("sErr").textContent = "Non riuscito: controlla la connessione."; }
}
function sClick(e){
  const g = a => e.target.closest("[data-" + a + "]"), by = nomeOp() || "?", t = new Date().toISOString();
  let b;
  if((b = g("s-ass"))){ sEditId = null; sAssegnaId = sAssegnaId === b.dataset.sAss ? null : b.dataset.sAss; const x = sItems.find(y => y.id === sAssegnaId); sScelta = x ? x.a || "" : ""; sData = oggi(); sDisegna(); return; }
  if((b = g("s-no"))){ sAssegnaId = null; sEditId = null; sDisegna(); return; }
  if((b = g("s-ok"))){
    if(!sScelta){ $("sErr").textContent = "Scegli a chi assegnare lo sci."; return; }
    $("sErr").textContent = ""; const id = b.dataset.sOk, a = sScelta, d = sData || oggi(); sAssegnaId = null;
    const x = sItems.find(y => y.id === id) || {};
    const st = ponte().stagione(), add = x.prezzo ? " · addebitati " + fmt(x.prezzo) + " €" : "";
    sAzione(c => assegnaSci(c, id, a, d, by, t), [{ t, by, az:"sci>", a, chi:nomeSci(a), txt:(x.nome || "Sci") + " · dal " + dataBreve(d) + add, prima:x.a ? "era di " + nomeSci(x.a) : "" }],
      (v, sn) => addebitaSci(v, sn.find(y => y.id === id), st, by, t, nuovoId())); return;
  }
  if((b = g("s-rit"))){ const id = b.dataset.sRit, x = sItems.find(y => y.id === id) || {};
    sAzione(c => restituisciSci(c, id, by, t), [{ t, by, az:"sci<", a:x.a || "", chi:nomeSci(x.a), txt:(x.nome || "Sci") + " rientrato" + (x.prezzo ? " · addebito eliminato dal conto" : "") }], v => eliminaAddebitoSci(v, id, by, t)); return; }
  if((b = g("s-mod"))){ sAssegnaId = null; sEditId = sEditId === b.dataset.sMod ? null : b.dataset.sMod; sDisegna(); return; }
  if((b = g("s-save"))){
    const nome = $("sEdNome").value.replace(/\s+/g, " ").trim(), note = $("sEdNote").value.trim(), prezzo = importo($("sEdPrezzo").value), id = b.dataset.sSave;
    if(!nome){ $("sErr").textContent = "Il nome dello sci non può essere vuoto."; return; }
    $("sErr").textContent = ""; sEditId = null; const x = sItems.find(y => y.id === id) || {};
    const st = ponte().stagione(), pz = p => p ? " · " + fmt(p) + " €" : "";
    sAzione(c => modificaSci(c, id, nome, note, by, t, prezzo), [{ t, by, az:"sci~", a:x.a || "", chi:x.a ? nomeSci(x.a) : "Affitto sci", txt:nome + pz(prezzo) + (note ? " · " + note : "") + (x.a && prezzo !== (x.prezzo || 0) ? " · addebito aggiornato" : ""), prima:(x.nome || "") + pz(x.prezzo) + (x.note ? " · " + x.note : "") }],
      (v, sn) => { const k = sn.find(y => y.id === id); return k && k.a ? addebitaSci(v, k, st, by, t, nuovoId()) : v; }); return;
  }
  if((b = g("s-del"))){
    const id = b.dataset.sDel;
    if(sDelId === id){ clearTimeout(sDelTimer); sDelId = null; const x = sItems.find(y => y.id === id) || {};
      sAzione(c => eliminaSci(c, id), [{ t, by, az:"sci-", a:x.a || "", chi:"Affitto sci", txt:(x.nome || "Sci") + (x.a ? " (era noleggiato a " + nomeSci(x.a) + ")" : "") + (x.a && x.prezzo ? " · addebito eliminato dal conto" : "") }], v => eliminaAddebitoSci(v, id, by, t)); }
    else { sDelId = id; sDisegna(); clearTimeout(sDelTimer); sDelTimer = setTimeout(() => { sDelId = null; sDisegna(); }, 3500); }
  }
}
async function cCorreggiSpeculari(){
  const out = $("cvFixOut"), r = correggiSpeculari(cVoci);
  if(!r.n){ out.textContent = "Niente da correggere."; return; }
  out.textContent = "Correggo…";
  try{
    await cScrivi(c => correggiSpeculari(c).items, [{ t:new Date().toISOString(), by:nomeOp() || "?", az:"modifica", a:"", chi:"Correzione", txt:"Corrette " + r.n + " descrizioni Acquisto/Vendita nelle voci collegate" }]);
    out.textContent = "Fatto: " + r.n + " voci corrette.";
  }catch(e){ out.textContent = "Non riuscito: controlla la connessione e riprova."; }
}
async function cCopiaSaldi(){
  aggiornaIscrizioni();
  const righe = tuttiConti().map(p => { const c = contoDi(p); return { nome:nomeCompleto(p), dare:c.dare, avere:c.avere, tot:c.tot }; });
  const ok = await copiaTesto(csvSaldi(righe));
  $("cvMsg").textContent = ok ? "Saldi copiati: incollali in Excel o in una nota (colonne separate da ;)." : "Copia non riuscita.";
}

// =============== APERTURA / CHIUSURA ===============
function puoVedere(){ return nomeAmmesso(nomeOp(), AMMESSI); }
function codiceOk(){ if(!CODICE) return true; try{ return localStorage.getItem("dare_ok") === CODICE; }catch(e){ return false; } }
function mostraSezione(sez){
  sezione = sez || "atleti";
  $("daAtleti").style.display = sezione === "atleti" ? "" : "none";
  $("daSci").style.display = sezione === "sci" ? "" : "none";
  $("daTabAt").className = chip(sezione === "atleti"); $("daTabSci").className = chip(sezione === "sci");
  if(sezione === "atleti") cVai(cSel ? "scheda" : "lista"); else sDisegna();
  $("daOverlay").scrollTop = 0;
}
function avvia(){
  $("daGate").style.display = "none"; $("daBody").style.display = "";
  if(unsubC) unsubC();
  unsubC = onSnapshot(REF_C, s => { rawC = s.exists() ? s.data() : undefined; vistaConCoda(); },
    () => { $("cvMsg").textContent = "Non riesco a leggere le voci manuali degli atleti: controlla la connessione. Se resta, le regole di Firebase potrebbero non permettere questo documento."; });
  if(unsubS) unsubS();
  unsubS = onSnapshot(REF_S, s => { rawS = s.exists() ? s.data() : undefined; vistaConCoda(); },
    () => { if($("sErr")) $("sErr").textContent = "Non riesco a leggere gli sci: controlla la connessione. Se resta, le regole di Firebase potrebbero non permettere il documento pranzi/affitto-sci."; });
  mostraSezione("atleti");
  codaAvvia();
}
// comando a voce: aggiunge una voce Dare/Avere (o «Saldato») a un atleta senza aprire la pagina.
// Calcola il saldato sui dati appena letti dal cloud, dentro la stessa scrittura.
window.dareAvereVoce = async function(o){
  if(!puoVedere()) return { ok:false, msg:"Dare/Avere è riservato: non hai il permesso." };
  const b = ponte(); if(!b) return { ok:false, msg:"L'app non è pronta: riprova tra un attimo." };
  const p = (b.people() || []).find(x => x.id === o.id); if(!p) return { ok:false, msg:"Atleta non trovato." };
  const k = chiave(p), st = b.stagione(), by = nomeOp() || "?", t = new Date().toISOString(), chi = nomeCompleto(p), d = /^\d{4}-\d{2}-\d{2}$/.test(o.d || "") ? o.d : oggi();
  const ev = []; let fatto = null;
  try{
    await cScrivi(cv => {
      ev.length = 0; fatto = null;
      let eurv = o.eur, desc = o.desc, lato = o.lato;
      if(o.saldato){
        let iscr = [];
        try{ const g = typeof b.gareDati === "function" ? b.gareDati() : null; iscr = g ? (iscrizioniPerAtleta(g.gare, g.start)[k] || []) : []; }catch(e){}
        const c = conto(p, cv, b.prezzo(), st, iscr);
        if(!(c.tot > 0)){ fatto = { nulla:true, tot:c.tot }; return cv; }
        eurv = c.tot; desc = "Saldato"; lato = "avere";
      }
      const nuove = creaVoci({ st, a:k, altro:"", d, desc, eur:eurv, lato, by, t, id:nuovoId(), id2:nuovoId() });
      ev.push({ t, by, az:"nuova", a:k, a2:"", chi, txt:testoVoce({ lato, eur:eurv, desc }) });
      fatto = { eur:eurv, lato, desc };
      return cv.concat(nuove);
    }, ev);
  }catch(e){ return { ok:false, msg:"Non salvato: controlla la connessione e riprova." }; }
  if(fatto && fatto.nulla) return { ok:true, nulla:true, msg:fatto.tot < 0 ? "niente da saldare: è lui ad avere " + eur(-fatto.tot) : "già in pari, niente da saldare" };
  return { ok:true, eur:fatto.eur, lato:fatto.lato, desc:fatto.desc };
};
window.dareAvereOk = () => puoVedere();
window.dareAvereApri = (sez, q) => {
  if(!puoVedere()) return false;
  apri();
  if(codiceOk() && sez === "sci"){ sCerca = q || ""; mostraSezione("sci"); const i = $("sCerca"); if(i) i.value = sCerca; }
  return true;
};
function apri(){
  if(!puoVedere()) return;
  aperta = true; $("daOverlay").style.display = "block";
  if(codiceOk()) avvia();
  else { $("daBody").style.display = "none"; $("daGate").style.display = ""; $("daCodice").value = ""; $("daGateErr").textContent = ""; }
}
function chiudi(){
  aperta = false; $("daOverlay").style.display = "none";
  if(unsubC){ unsubC(); unsubC = null; }
  if(unsubS){ unsubS(); unsubS = null; }
  sItems = []; sAssegnaId = null; sEditId = null;
  items = []; cVoci = []; cEsterni = []; cLog = []; cSel = null; sezione = "atleti";
}

function creaUI(){
  if($("daOverlay")) return;
  const campo = "width:100%; padding:10px 12px; border-radius:10px; border:1px solid var(--border); font-size:15px; background:#fff;";
  const ov = document.createElement("div");
  ov.id = "daOverlay";
  ov.style.cssText = "display:none; position:fixed; inset:0; z-index:2200; background:var(--bg); overflow-y:auto; padding-bottom:calc(30px + env(safe-area-inset-bottom));";
  ov.innerHTML = '<div style="display:flex; align-items:center; gap:12px; padding:calc(14px + env(safe-area-inset-top)) 16px 10px; background:var(--blue-dark); color:#fff;">'
    + '<button id="daBack" style="background:rgba(255,255,255,.15); border:none; color:#fff; border-radius:10px; padding:9px 14px; font-size:14px; font-weight:800;">← Home</button>'
    + '<div style="font-size:19px; font-weight:800;">Dare / Avere</div></div>'
    + '<div id="daGate" style="display:none; margin:24px 16px; background:#fff; border:1px solid var(--border); border-radius:14px; padding:16px;">'
    + '<div style="font-weight:800; margin-bottom:8px;">Inserisci il codice</div>'
    + '<input id="daCodice" type="password" inputmode="numeric" autocomplete="off" style="width:100%; padding:11px 12px; border-radius:10px; border:1px solid var(--border); font-size:16px;">'
    + '<div id="daGateErr" style="color:#B42318; font-size:13px; min-height:16px; margin-top:6px;"></div>'
    + '<button id="daGateOk" class="bk-btn">Entra</button></div>'
    + '<div id="daBody" style="margin:14px 16px 0;">'

    + '<div style="display:flex; gap:8px; margin-bottom:12px;"><button id="daTabAt" class="sr-chip on">👥 Atleti</button><button id="daTabSci" class="sr-chip">⛷ Affitto sci</button></div>'
    // ---- sezione Affitto sci ----
    + '<div id="daSci" style="display:none;">'
    + '<div id="sRiepilogo" style="font-size:14px; margin-bottom:10px;"></div>'
    + '<div style="background:#fff; border:1px solid var(--border); border-radius:14px; padding:12px; margin-bottom:12px;">'
    + '<div style="font-weight:800; margin-bottom:6px;">Aggiungi sci</div>'
    + '<textarea id="sNuovi" rows="3" placeholder="Uno per riga. Il prezzo si scrive dopo =, per esempio:\nVolkl 136 = 80\nVolkl 142 = 90\nDynastar 150" style="' + campo + '"></textarea>'
    + '<input id="sPrezzoComune" inputmode="decimal" placeholder="Prezzo in € uguale per tutti (facoltativo)" style="' + campo + ' margin-top:8px;">'
    + '<button id="sAggiungi" class="bk-btn" style="margin-top:8px;">Aggiungi all\'elenco</button>'
    + '<div id="sErr" style="font-size:13px; color:#B42318; min-height:16px; margin-top:6px; line-height:1.4;"></div></div>'
    + '<button id="sScan" class="bk-btn sec" style="margin:0 0 12px;">🔎 Trova gli sci già noleggiati nei conti degli atleti</button>'
    + '<div id="sScanBox" style="display:none; background:#fff; border:1px solid var(--border); border-radius:14px; padding:12px; margin-bottom:12px;"></div>'
    + '<div class="sr-chips" style="margin-bottom:8px;"><button id="sFTutti" class="sr-chip on">Tutti</button><button id="sFLiberi" class="sr-chip">Liberi</button><button id="sFNol" class="sr-chip">🔴 Noleggiati</button></div>'
    + '<input id="sCerca" placeholder="Cerca uno sci o un atleta…" style="' + campo + ' margin-bottom:10px;">'
    + '<div id="sLista" style="background:#fff; border:1px solid var(--border); border-radius:12px; overflow:hidden;"></div>'
    + '<div style="font-size:12px; color:var(--ink-soft); line-height:1.5; margin-top:10px;">Il pallino rosso indica lo sci già noleggiato; senza pallino è libero. «Assegna» lo collega a un atleta, «Rientrato» lo rende di nuovo libero.</div>'
    + '</div>'
    // ---- sezione Atleti ----
    + '<div id="daAtleti">'
    + '<div id="cvLista"><div id="cvSum"></div>'
    + '<input id="cvCerca" placeholder="Cerca un atleta…" style="' + campo + ' margin:12px 0;">'
    + '<div id="cvRighe"></div>'
    + '<div style="background:#fff; border:1px solid var(--border); border-radius:14px; padding:12px; margin:6px 0 12px;">'
    + '<div style="font-weight:800;">Esterni (non atleti)</div>'
    + '<div style="font-size:12px; color:var(--ink-soft); line-height:1.45; margin:2px 0 8px;">Per chi non è un atleta, come il mercatino: compaiono solo qui e nei collegamenti dei conti, non nelle altre pagine dell\'app.</div>'
    + '<div id="cvEstRighe"></div>'
    + '<div style="display:flex; gap:8px; margin-top:4px;"><input id="cvEstNome" placeholder="Nome (es. Mercatino esterni)" style="' + campo + ' flex:1; min-width:0;"><button id="cvEstAdd" class="bk-mini">＋ Aggiungi</button></div>'
    + '<div id="cvEstErr" style="font-size:12.5px; font-weight:700; color:var(--blue-dark); min-height:16px; margin-top:6px; line-height:1.4;"></div></div>'
    + '<div style="font-size:11px; color:var(--ink-soft); text-align:center; margin:2px 0 10px;">Dare/Avere · versione 26 dic (sci dai conti, senza ?)</div>'
    + '<button id="cvFixBtn" class="bk-btn sec">🔁 Correggi «Acquisto/Vendita» nelle voci collegate</button>'
    + '<div id="cvFixOut" style="font-size:12.5px; margin:-4px 0 10px; line-height:1.4;"></div>'
    + '<button id="cvImpBtn" class="bk-btn sec">📥 Importa schede da file</button>'
    + '<div id="cvImpBox" style="display:none; background:#fff; border:1px solid var(--border); border-radius:14px; padding:12px; margin:0 0 12px;">'
    + '<div style="font-size:12.5px; color:var(--ink-soft); line-height:1.45; margin-bottom:8px;">Scegli il file delle schede (colonne Atleta;Descrizione;Lato;Importo;Collega) oppure incolla il testo qui sotto. Prima di scrivere ti mostro un riepilogo.</div>'
    + '<input id="cvImpFile" type="file" accept=".csv,.txt,text/csv,text/plain" style="margin-bottom:8px; max-width:100%;">'
    + '<textarea id="cvImpTxt" rows="4" placeholder="…oppure incolla qui" style="' + campo + ' margin-bottom:8px;"></textarea>'
    + '<label style="display:flex; gap:8px; align-items:flex-start; font-size:13px; margin-bottom:6px;"><input id="cvImpMerc" type="checkbox" checked> <span>Collega le voci «Mercatino» al conto Mercatino Esterni</span></label>'
    + '<label style="display:flex; gap:8px; align-items:flex-start; font-size:13px; margin-bottom:6px;"><input id="cvImpEst" type="checkbox"> <span>Se un atleta del file non c\'è nell\'app, crealo come conto separato (visibile solo qui)</span></label>'
    + '<label style="display:flex; gap:8px; align-items:flex-start; font-size:13px; margin-bottom:8px;"><input id="cvImpAcc" type="checkbox" checked> <span>Salta le righe «Acconto gare» (sono già nell\'app)</span></label>'
    + '<button id="cvImpCheck" class="bk-btn sec" style="margin:0 0 6px;">Controlla</button>'
    + '<div id="cvImpOut"></div>'
    + '<button id="cvImpGo" class="bk-btn" style="display:none; margin-top:8px;">Importa ora</button></div>'
    + '<button id="cvBkBtn" class="bk-btn sec">💾 Backup e ripristino</button>'
    + '<div id="cvBkBox" style="display:none; background:#fff; border:1px solid var(--border); border-radius:14px; padding:12px; margin:0 0 12px;">'
    + '<div style="font-size:13px; line-height:1.5; color:var(--ink-soft);">Copia di sicurezza di tutti i conti (voci, esterni, registro modifiche) e degli sci a noleggio. Ogni domenica arriva anche per mail, come file allegato. Incolla qui sotto il testo di un backup per rimettere i dati com\'erano.</div>'
    + '<button id="cvBkCopia" class="bk-btn" style="margin-top:8px;">📋 Copia backup</button>'
    + '<button id="cvBkFile" class="bk-btn sec" style="margin-top:6px;">⬇️ Scarica file</button>'
    + '<textarea id="cvBkTxt" placeholder="Per ripristinare: incolla qui il testo del backup" style="width:100%; min-height:90px; margin-top:8px; padding:10px; border-radius:12px; border:1px solid var(--border); font-size:12px; box-sizing:border-box;"></textarea>'
    + '<button id="cvBkRip" class="bk-btn sec" style="margin-top:6px;">♻️ Ripristina da questo testo</button>'
    + '<div id="cvBkMsg" style="font-size:13px; font-weight:700; color:var(--blue-dark); margin-top:6px; line-height:1.4;"></div></div>'
    + '<button id="cvRipBtn" class="bk-btn sec">↪️ Riporta i saldi dalla stagione precedente</button>'
    + '<div id="cvRipBox" style="display:none; background:#fff; border:1px solid var(--border); border-radius:14px; padding:12px; margin:0 0 12px;">'
    + '<div style="font-size:13px; line-height:1.5; color:var(--ink-soft);">Per ogni atleta crea nella stagione nuova una voce «Riporto stagione …» con il saldo finale della stagione scorsa (Dare se ci deve dei soldi, Avere se ha un credito). Non cambia niente nella stagione vecchia.</div>'
    + '<label style="display:flex; gap:8px; align-items:center; margin:10px 0; font-size:13.5px;"><input type="checkbox" id="cvRipEst" checked style="width:20px; height:20px;"> Riporta anche chi non è più nell\'elenco (come conto separato)</label>'
    + '<button id="cvRipCheck" class="bk-btn sec" style="margin:0 0 6px;">Controlla</button>'
    + '<div id="cvRipOut"></div>'
    + '<button id="cvRipGo" class="bk-btn" style="display:none; margin-top:8px;">Riporta ora</button></div>'
    + '<div id="cvDiag"></div>'
    + '<div style="display:flex; gap:8px;"><button id="cvLogBtn" class="bk-btn sec" style="flex:1;">📜 Modifiche</button><button id="cvCopia" class="bk-btn sec" style="flex:1;">📋 Copia i saldi</button></div>'
    + '<button id="cvPdfTutti" class="bk-btn sec" style="margin-top:8px;">📄 Estratti conto PDF di tutti</button>'
    + '<button id="cvSolleciti" class="bk-btn" style="margin-top:8px;">📨 Solleciti su WhatsApp</button>'
    + '<div id="cvMsg" style="font-size:13px; font-weight:700; color:var(--blue-dark); min-height:18px; margin-top:6px; line-height:1.4;"></div></div>'
    + '<div id="cvScheda" style="display:none;">'
    + '<button id="cvIndietro" class="bk-btn sec" style="margin:0 0 10px;">← Elenco atleti</button>'
    + '<div id="cvNome" style="text-align:center; font-size:18px; font-weight:800; color:#B42318; letter-spacing:.03em; background:#fff; border:1px solid var(--border); border-radius:12px; padding:10px; margin-bottom:10px;"></div>'
    + '<div id="cvTab"></div><div id="cvTot"></div>'
    + '<div id="cvPagBox" style="display:flex; gap:8px; margin-top:10px;"><button id="cvAcconto" class="bk-btn sec" style="margin:0; flex:1;">💶 Ha dato un acconto</button><button id="cvSaldato" class="bk-btn" style="margin:0; flex:1; background:#1E8E4E;">✅ Segna saldato</button></div>'
    + '<div id="cvPagMsg" style="font-size:13px; font-weight:700; color:var(--blue-dark); min-height:16px; margin-top:6px; line-height:1.4;"></div>'
    + '<button id="cvPdf" class="bk-btn" style="margin-top:10px;">📄 Estratto conto in PDF</button><div id="cvPdfMsg" style="font-size:13px; font-weight:700; color:var(--blue-dark); margin-top:6px;"></div>'
    + '<button id="cvSollScheda" class="bk-btn sec" style="margin-top:8px;">📨 Sollecita su WhatsApp</button>'
    + '<div id="cvForm" style="background:#fff; border:1px solid var(--border); border-radius:14px; padding:12px; margin-top:14px;">'
    + '<div id="cvFormTit" style="font-weight:800; margin-bottom:8px;">Nuova voce</div>'
    + '<input id="cvDesc" placeholder="Descrizione (es. Acquisto attacco Marker)" style="' + campo + ' margin-bottom:8px;">'
    + '<div style="display:flex; gap:8px; margin-bottom:8px;"><input id="cvImp" inputmode="decimal" placeholder="Importo €" style="' + campo + ' flex:1; min-width:0;"><input id="cvData" type="date" style="' + campo + ' flex:1; min-width:0;"></div>'
    + '<div class="sr-chips" style="margin-bottom:8px;"><button id="cvLatoD" class="sr-chip">Dare (deve pagare)</button><button id="cvLatoA" class="sr-chip">Avere (ha a credito)</button></div>'
    + '<label style="display:block; font-size:12px; font-weight:700; color:var(--ink-soft); margin:2px 0 4px;">Collega a un altro atleta (facoltativo)</label>'
    + '<select id="cvLink" style="' + campo + ' margin-bottom:6px;"></select>'
    + '<div style="font-size:12px; color:var(--ink-soft); line-height:1.45; margin-bottom:8px;">Esempio: Iezzi vende gli sci a Franzosi. Su Iezzi scrivi «Vendita Nordica 157», 200 €, <b>Avere</b>, collega Franzosi: su Franzosi compare da solo la stessa voce a <b>Dare</b>. Modificarla o cancellarla cambia anche l\'altra.</div>'
    + '<div id="cvErr" style="font-size:13px; font-weight:700; color:#B42318; min-height:16px; margin-bottom:6px;"></div>'
    + '<div style="display:flex; gap:8px;"><button id="cvSalva" class="bk-btn" style="margin:0; flex:1;">Aggiungi</button><button id="cvAnnulla" class="bk-btn sec" style="margin:0; flex:1; display:none;">Annulla</button></div></div>'
    + '<div style="display:flex; gap:8px; margin-top:14px;"><button id="cvLogSch" class="bk-btn sec" style="margin:0; flex:1;">📜 Modifiche</button><button id="cvCest" class="bk-btn sec" style="margin:0; flex:1;">🗑 Voci cancellate</button></div>'
    + '<button id="cvEstDel" class="bk-btn sec" style="margin-top:8px; display:none;">Rimuovi questo esterno</button></div></div>'
    + '<div id="cvLogView" style="display:none;">'
    + '<button id="cvLogIndietro" class="bk-btn sec" style="margin:0 0 10px;">← Indietro</button>'
    + '<div id="cvLogTit" style="font-weight:800; font-size:16px; margin-bottom:8px;"></div>'
    + '<div id="cvLogList" style="background:#fff; border:1px solid var(--border); border-radius:12px; overflow:hidden;"></div>'
    + '<div style="font-size:12px; color:var(--ink-soft); line-height:1.5; margin-top:10px;">Qui compaiono le modifiche ai conti degli atleti: voci aggiunte, cambiate, cancellate e ripristinate. Si conservano le ultime 500. Pranzi, acconti e Ski room si vedono nel registro «📜 Modifiche» dell\'app.</div></div>'
    + '</div>';
  document.body.appendChild(ov);

  const home = document.querySelector(".home-grid");
  if(home && !$("homeDareAvere")){
    const b = document.createElement("button");
    b.className = "home-btn"; b.id = "homeDareAvere"; b.style.display = "none";
    b.innerHTML = '<span class="ico">💰</span><b>Dare/Avere</b><small>conti degli atleti</small>';
    const nuova = $("homeNuovaStag");
    if(nuova) home.insertBefore(b, nuova); else home.appendChild(b);
    b.addEventListener("click", apri);
    controllaNome();
  }
  $("daBack").addEventListener("click", chiudi);
  $("daGateOk").addEventListener("click", () => {
    if($("daCodice").value.trim() === CODICE){ try{ localStorage.setItem("dare_ok", CODICE); }catch(e){} avvia(); }
    else $("daGateErr").textContent = "Codice sbagliato.";
  });


  // Atleti
  $("cvCerca").addEventListener("input", e => { cCerca = e.target.value; cDisegnaElenco(); });
  $("cvCopia").addEventListener("click", cCopiaSaldi);
  $("cvPdf").addEventListener("click", pdfScheda); $("cvPdfTutti").addEventListener("click", pdfTutti);
  $("cvSolleciti").addEventListener("click", () => sollApri(""));
  $("cvSollScheda").addEventListener("click", () => { if(cSel) sollApri(cSel); });
  $("cvFixBtn").addEventListener("click", cCorreggiSpeculari);
  $("cvImpBtn").addEventListener("click", () => { const b = $("cvImpBox"); b.style.display = b.style.display === "none" ? "" : "none"; });
  $("cvImpFile").addEventListener("change", e => { const f = e.target.files && e.target.files[0]; if(!f) return; const r = new FileReader(); r.onload = () => { $("cvImpTxt").value = String(r.result || ""); impControlla(); }; r.readAsText(f, "utf-8"); });
  $("cvImpCheck").addEventListener("click", impControlla);
  $("cvImpMerc").addEventListener("change", () => { if($("cvImpTxt").value.trim()) impControlla(); });
  $("cvImpAcc").addEventListener("change", () => { if($("cvImpTxt").value.trim()) impControlla(); });
  $("cvImpEst").addEventListener("change", () => { if($("cvImpTxt").value.trim()) impControlla(); });
  $("cvImpGo").addEventListener("click", impEsegui);
  $("cvBkBtn").addEventListener("click", () => { const b = $("cvBkBox"); b.style.display = b.style.display === "none" ? "" : "none"; });
  $("cvBkCopia").addEventListener("click", bkCopia); $("cvBkFile").addEventListener("click", bkFile); $("cvBkRip").addEventListener("click", bkRipristina);
  $("cvRipBtn").addEventListener("click", () => { const b = $("cvRipBox"); b.style.display = b.style.display === "none" ? "" : "none"; });
  $("cvRipCheck").addEventListener("click", ripCalcola);
  $("cvRipEst").addEventListener("change", () => { if(ripPiano) ripCalcola(); });
  $("cvRipGo").addEventListener("click", ripEsegui);
  $("cvLogBtn").addEventListener("click", () => cApriLog("lista", ""));
  $("cvLogSch").addEventListener("click", () => cApriLog("scheda", cSel));
  $("cvLogIndietro").addEventListener("click", () => cVai(cLogDa === "scheda" && cSel ? "scheda" : "lista"));
  const apriDaElenco = e => { const b = e.target.closest("[data-cv-apri]"); if(b){ cSel = b.dataset.cvApri; cPagMsg(""); cVai("scheda"); } };
  $("cvRighe").addEventListener("click", apriDaElenco);
  $("cvEstRighe").addEventListener("click", apriDaElenco);
  $("cvDiag").addEventListener("click", e => { if(e.target.closest("[data-cv-diag]")){ cDiagAperta = !cDiagAperta; disegnaDiagnosi(); } });
  $("cvEstAdd").addEventListener("click", cAggiungiEsterno);
  $("cvEstDel").addEventListener("click", cRimuoviEsterno);
  $("cvIndietro").addEventListener("click", () => cVai("lista"));
  $("cvLatoD").addEventListener("click", () => { cLato = "dare"; cDisegnaControlli(); });
  $("cvLatoA").addEventListener("click", () => { cLato = "avere"; cDisegnaControlli(); });
  $("daTabAt").addEventListener("click", () => mostraSezione("atleti"));
  $("daTabSci").addEventListener("click", () => mostraSezione("sci"));
  $("sAggiungi").addEventListener("click", sAggiungi);
  $("sFTutti").addEventListener("click", () => { sFiltro = "tutti"; sDisegna(); });
  $("sFLiberi").addEventListener("click", () => { sFiltro = "liberi"; sDisegna(); });
  $("sFNol").addEventListener("click", () => { sFiltro = "noleggiati"; sDisegna(); });
  $("sCerca").addEventListener("input", e => { sCerca = e.target.value; sDisegna(); });
  $("sLista").addEventListener("click", sClick);
  $("sScan").addEventListener("click", sScanApri);
  $("sScanBox").addEventListener("click", e => { if(e.target.id === "sScanOk") sScanConferma(); if(e.target.id === "sScanNo"){ $("sScanBox").style.display = "none"; sScanLista = []; } });
  $("sScanBox").addEventListener("change", e => { const i = e.target.dataset.sscanOn; if(i !== undefined) sScanLista[Number(i)].on = e.target.checked; });
  $("sScanBox").addEventListener("input", e => { const i = e.target.dataset.sscanNome; if(i !== undefined) sScanLista[Number(i)].nome = e.target.value; });
  $("sLista").addEventListener("change", e => { if(e.target.id === "sSelAtl") sScelta = e.target.value; if(e.target.id === "sSelData") sData = e.target.value; });
  $("cvSalva").addEventListener("click", cSalva);
  $("cvAcconto").addEventListener("click", cAccontoForm);
  $("cvSaldato").addEventListener("click", cSaldato);
  $("cvAnnulla").addEventListener("click", cSvuotaForm);
  $("cvCest").addEventListener("click", () => { cCestino = !cCestino; cDisegnaControlli(); cDisegnaScheda(); });
  $("cvTab").addEventListener("click", e => {
    const m = e.target.closest("[data-cv-mod]"), d = e.target.closest("[data-cv-del]"), r = e.target.closest("[data-cv-ripr]");
    if(m){ cModifica(m.dataset.cvMod); return; }
    if(r){ cCancella(r.dataset.cvRipr, false); return; }
    if(d){
      const id = d.dataset.cvDel;
      if(cDelPending === id){ clearTimeout(cDelTimer); cDelPending = null; cCancella(id, true); }
      else { cDelPending = id; cDisegnaScheda(); clearTimeout(cDelTimer); cDelTimer = setTimeout(() => { cDelPending = null; cDisegnaScheda(); }, 3500); }
    }
  });
}

// il pulsante nella home compare (o sparisce) in base al nome scelto su questo telefono
function controllaNome(){
  const b = $("homeDareAvere"); if(!b) return;
  const ok = puoVedere();
  b.style.display = ok ? "" : "none";
  if(!ok && aperta) chiudi();
}
if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", creaUI); else creaUI();
// pranzi, versamenti e acconti si cambiano in altre pagine dell'app: la sezione Atleti si aggiorna da sola
setInterval(controllaNome, 600);
setInterval(cRidisegna, 2500);
document.addEventListener("visibilitychange", controllaNome);
window.addEventListener("pageshow", controllaNome);
window.addEventListener("focus", controllaNome);
