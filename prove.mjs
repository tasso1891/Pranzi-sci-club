// Prove automatiche dell'app (partono da sole su GitHub ogni volta che carichi un file; se qualcosa non torna ti arriva una mail da GitHub).
// 1) i tre file dell'app hanno la stessa versione
// 2) i calcoli dei saldi danno i numeri giusti (casi con risultato noto)
// 3) il calcolo dell'app e quello della mail serale (Python) danno lo stesso risultato
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

let errori = 0, totale = 0;
const ok = (cond, msg) => { totale++; if(!cond){ errori++; console.log("❌ " + msg); } };
const uguale = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), msg + " — atteso " + JSON.stringify(b) + ", trovato " + JSON.stringify(a));

// ---------- 1) versioni dei file ----------
const leggi = f => fs.readFileSync(f, "utf8");
const ver = (testo, re) => { const m = re.exec(testo); return m ? m[1] : null; };
const vIndex = ver(leggi("index.html"), /window\.APP_VER\s*=\s*"([^"]+)"/);
const vDare = ver(leggi("dare-avere.js"), /window\.DARE_AVERE_VER\s*=\s*"([^"]+)"/);
const vReg = ver(leggi("registro-modifiche.js"), /window\.REGISTRO_VER\s*=\s*"([^"]+)"/);
ok(vIndex && vIndex === vDare && vIndex === vReg, "Versioni dei file diverse: index.html=" + vIndex + ", dare-avere.js=" + vDare + ", registro-modifiche.js=" + vReg);

// ---------- 2) calcoli dei saldi ----------
const src = leggi("dare-avere.js");
const a = src.indexOf("// ==PURE-START=="), b = src.indexOf("// ==PURE-END==");
ok(a >= 0 && b > a, "Nel file dare-avere.js manca la parte dei calcoli (PURE-START/PURE-END)");
const L = new Function(src.slice(a, b) + "\nreturn { conto, creaVoci, aggiornaVoci, ricollegaVoci, segnaCancellata, importo, tondo, normK, iscrizioniPerAtleta };")();
const { conto, creaVoci, segnaCancellata, importo, tondo, normK, iscrizioniPerAtleta } = L;

const giorni = n => { const o = {}; for(let i = 1; i <= n; i++) o["2027-01-" + String(i).padStart(2, "0")] = 1; return o; };
const atleta = (extra) => Object.assign({ cognome: "Rossi", nome: "Mario", attendance: {}, pagato: 0, accGare: [], skiLog: [] }, extra || {});
const K = normK("Rossi Mario");

// importi scritti a mano
uguale(importo("1.250,50"), 1250.5, "importo 1.250,50");
uguale(importo("1.250"), 1250, "importo 1.250");
uguale(importo("12,5"), 12.5, "importo 12,5");
uguale(importo("13"), 13, "importo 13");
uguale(importo("abc"), 0, "importo abc");
uguale(importo("-5"), 0, "importo negativo");
uguale(tondo(0.1 + 0.2), 0.3, "arrotondamento 0,1+0,2");

// pasti e versamenti: 3 pasti × 13 = 39; versato 50 → l'atleta ha 11 € di credito (totale −11)
let c = conto(atleta({ attendance: giorni(3), pagato: 50 }), [], 13, "s1", []);
uguale([c.dare, c.avere, c.tot, c.restoPranzi], [39, 50, -11, 11], "3 pasti, 50 € versati");

// Ski room a parte: non cambia il credito dei pranzi, ma sale il dare
c = conto(atleta({ attendance: giorni(3), pagato: 50, skiLog: [{ eur: 20 }, { eur: 5 }] }), [], 13, "s1", []);
uguale([c.dare, c.avere, c.tot, c.restoPranzi], [64, 50, 14, 11], "Ski room separato dai pasti");

// pagato meno dei pasti: niente credito
c = conto(atleta({ attendance: giorni(4), pagato: 26 }), [], 13, "s1", []);
uguale([c.dare, c.avere, c.tot, c.restoPranzi], [52, 26, 26, 0], "pasti non coperti");

// acconto gare automatico
c = conto(atleta({ accGare: [{ d: "2027-01-05", eur: 30 }, { d: "2027-01-06", eur: 0 }] }), [], 13, "s1", []);
uguale([c.dare, c.avere, c.tot], [0, 30, -30], "acconto gare");

// voci manuali: solo stagione e atleta giusti, non cancellate
const voce = (id, lato, eur, extra) => Object.assign({ id, st: "s1", a: K, d: "2027-01-10", desc: "x", eur, lato, del: false }, extra || {});
const voci = [voce("1", "dare", 100), voce("2", "avere", 40, { desc: "Acconto" }), voce("3", "dare", 999, { del: true }), voce("4", "dare", 999, { st: "s0" }), voce("5", "dare", 999, { a: "ALTRO ATLETA" })];
c = conto(atleta(), voci, 13, "s1", []);
uguale([c.dare, c.avere, c.tot], [100, 40, 60], "voci manuali (cancellate e di altre stagioni ignorate)");

// «Segna saldato»: una voce Avere pari al totale porta il conto a zero
const saldato = creaVoci({ st: "s1", a: K, altro: "", d: "2027-01-11", desc: "Saldato", eur: c.tot, lato: "avere", by: "t", t: "x", id: "s", id2: "s2" });
uguale(conto(atleta(), voci.concat(saldato), 13, "s1", []).tot, 0, "dopo «Saldato» il totale è zero");

// voci collegate tra due atleti
const coll = creaVoci({ st: "s1", a: K, altro: "BIANCHI LUCA", d: "2027-01-12", desc: "Vendita sci", eur: 80, lato: "avere", by: "t", t: "x", id: "v1", id2: "v2" });
uguale([coll.length, coll[0].lato, coll[1].lato, coll[1].a, coll[1].desc], [2, "avere", "dare", "BIANCHI LUCA", "Acquisto sci"], "voce collegata: lato opposto e Vendita→Acquisto");
const canc = segnaCancellata(coll, "v1", true, "t", "x");
ok(canc.every(x => x.del === true), "cancellare una voce collegata cancella anche l'altra");

// iscrizione e skipass gara: una sola volta a testa, skipass escluso se deselezionato
const gare = [{ id: "g1", titolo: "Gara A", d: "2027-02-01", iscrizione: "10", skipass: "15" }];
const start = [{ garaId: "g1", noSkipass: ["Bianchi Luca"], files: [{ atleti: [{ n: "Rossi Mario" }, { n: "Bianchi Luca" }] }, { atleti: [{ n: "Rossi Mario" }] }] }];
const isc = iscrizioniPerAtleta(gare, start);
uguale((isc[K] || []).map(x => x.tipo + x.eur), ["iscrizione10", "skipass15"], "Rossi: iscrizione + skipass una volta sola");
uguale((isc[normK("Bianchi Luca")] || []).map(x => x.tipo + x.eur), ["iscrizione10"], "Bianchi: solo iscrizione (skipass escluso)");

// ---------- 2b) comandi a voce ----------
{
  const idx = leggi("index.html"), a2 = idx.indexOf("// ==VOCE-START=="), b2 = idx.indexOf("// ==VOCE-END==");
  ok(a2 >= 0 && b2 > a2, "In index.html manca la parte dei comandi a voce (VOCE-START/VOCE-END)");
  const V = new Function(idx.slice(a2, b2) + "\nreturn { vcInterpreta };")();
  const PP = [{ id: 1, cognome: "Rossi", nome: "Mario" }, { id: 2, cognome: "Rossi", nome: "Anna" }, { id: 3, cognome: "Bianchi", nome: "Luca" }, { id: 4, cognome: "De Luca", nome: "Sara" }];
  const oggiF = n => "D" + n, c = t => V.vcInterpreta(t, PP, oggiF);
  uguale([c("pranzo a Rossi Mario").tipo, c("pranzo a Rossi Mario").trovati], ["pranzo", [1]], "voce: pranzo a Rossi Mario");
  uguale([c("Bianchi Luca ha mangiato ieri").trovati, c("Bianchi Luca ha mangiato ieri").d], [[3], "D-1"], "voce: ieri");
  uguale([c("Rossi Mario ha versato 50 euro").tipo, c("Rossi Mario ha versato 50 euro").eur], ["versamento", 50], "voce: versamento 50");
  uguale(c("Bianchi ha pagato venti euro").eur, 20, "voce: venti euro");
  uguale(c("Sara De Luca ha versato centoventi euro").eur, 120, "voce: centoventi");
  uguale(c("Bianchi ha versato 13,50 euro").eur, 13.5, "voce: 13,50");
  uguale([c("acconto gare 30 euro a Bianchi").tipo, c("acconto gare 30 euro a Bianchi").eur], ["acconto", 30], "voce: acconto gare");
  uguale([c("sciolina a Bianchi").ski, c("riparazioni varie a Bianchi").ski, c("spianatura Bianchi").ski, c("ski room completa Bianchi").ski], ["sciolina", "riparazioni", "spianatura", "completa"], "voce: tipi Ski room");
  uguale(c("pranzo a Rossi").ambigui, [1, 2], "voce: due Rossi = chiede quale");
  ok(!!c("Rossi Mario ha versato").errore, "voce: versamento senza cifra deve dare errore");
  ok(!!c("ciao").errore && !!c("pranzo a Neri Gino").errore, "voce: frasi non capite devono dare errore");
}

// ---------- 3) confronto con la mail serale (Python) ----------
function trova(nome, dir = ".", prof = 0){
  if(prof > 3) return null;
  for(const e of fs.readdirSync(dir, { withFileTypes: true })){
    if(e.name.startsWith(".") || e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if(e.isFile() && e.name === nome) return p;
    if(e.isDirectory()){ const r = trova(nome, p, prof + 1); if(r) return r; }
  }
  return null;
}
const py = trova("riepilogo_dare_avere.py");
if(!py){ console.log("ℹ️ riepilogo_dare_avere.py non trovato: confronto con la mail serale saltato."); }
else {
  const persone = [
    atleta({ attendance: giorni(3), pagato: 50 }),
    atleta({ cognome: "Bianchi", nome: "Luca", attendance: giorni(5), pagato: 30, skiLog: [{ eur: 10 }, { eur: 5 }], accGare: [{ d: "2027-01-05", eur: 40 }] }),
    atleta({ cognome: "Verdi", nome: "Anna", attendance: giorni(2) }),
    atleta({ cognome: "Neri", nome: "Sara", pagato: 100 })
  ];
  const vv = [voce("1", "dare", 100), voce("2", "avere", 40, { desc: "Acconto" }), voce("3", "dare", 999, { del: true }), voce("7", "avere", 12.5, { a: normK("Bianchi Luca"), desc: "Saldato" })].concat(coll);
  const stato = { seasons: [{ id: "s1" }], data: { s1: persone }, gare, gareStart: start };
  const dati = { items: vv, esterni: [] };
  const iscrAll = iscrizioniPerAtleta(gare, start);
  const js = {};
  persone.forEach(p => { const k = normK(p.cognome + " " + p.nome); const r = conto(p, vv, 13, "s1", iscrAll[k] || []); js[k] = [r.dare, r.avere, r.tot]; });
  const code = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("rda", sys.argv[1]); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
d = json.load(sys.stdin)
out = {}
for x in m.conti(d["stato"], d["dati"]): out[m.norm_k(x["nome"])] = [x["dare"], x["avere"], x["tot"]]
print(json.dumps(out))`;
  const r = spawnSync("python3", ["-c", code, py], { input: JSON.stringify({ stato, dati }), encoding: "utf8" });
  if(r.status !== 0){ ok(false, "La parte Python (mail serale) è andata in errore: " + (r.stderr || "").slice(-300)); }
  else {
    const pyRes = JSON.parse(r.stdout);
    Object.keys(js).forEach(k => uguale(pyRes[k], js[k], "App e mail serale danno numeri diversi per " + k));
  }
}

console.log(errori ? "\n" + errori + " controlli FALLITI su " + totale : "✅ Tutti i " + totale + " controlli sono passati");
process.exit(errori ? 1 : 0);
