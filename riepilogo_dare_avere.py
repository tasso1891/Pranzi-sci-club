# Mail serale di Dare/Avere: arriva solo se nella giornata c'è stata almeno una modifica ai conti degli atleti.
# Legge il registro scritto dall'app (documento pranzi/conti-atleti, campo "log") e manda l'elenco delle modifiche di oggi,
# con un Excel che contiene i saldi aggiornati di ogni atleta (stessi calcoli della pagina Dare/Avere).
import os, sys, io, re, json, smtplib, ssl, datetime, unicodedata, urllib.request, urllib.error
from zoneinfo import ZoneInfo
from email.message import EmailMessage

API_KEY = "AIzaSyCt9D9Uomu3rNhDq1qDICuWnUdZJjmLlow"
PROJECT = "gestionale-422df"
PREZZO = 13   # euro a pasto, come nell'app
TZ = ZoneInfo("Europe/Rome")
AZIONI = {"nuova": "Aggiunta", "modifica": "Modificata", "elimina": "Cancellata", "ripristina": "Ripristinata",
          "esterno+": "Esterno aggiunto", "esterno-": "Esterno tolto",
          "sci+": "Sci aggiunti", "sci>": "Sci assegnato", "sci<": "Sci rientrato", "sci~": "Sci modificato", "sci-": "Sci eliminato", "riporto": "Riporto saldi", "backup": "Backup ripristinato"}


def http(url, data=None, headers=None, ammetti_404=False, metodo=None):
    h = dict(headers or {})
    if os.environ.get("SITE_URL"):
        h["Referer"] = os.environ["SITE_URL"]
    req = urllib.request.Request(url, data=data, headers=h, method=metodo)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        if ammetti_404 and e.code == 404:
            return None
        sys.exit("Errore %s da %s: %s" % (e.code, url.split("?")[0], e.read().decode()[:400]))


def decodifica(v):
    if "stringValue" in v: return v["stringValue"]
    if "integerValue" in v: return int(v["integerValue"])
    if "doubleValue" in v: return v["doubleValue"]
    if "booleanValue" in v: return v["booleanValue"]
    if "nullValue" in v: return None
    if "timestampValue" in v: return v["timestampValue"]
    if "arrayValue" in v: return [decodifica(x) for x in v["arrayValue"].get("values", [])]
    if "mapValue" in v: return {k: decodifica(x) for k, x in v["mapValue"].get("fields", {}).items()}
    return None


def scarica():
    body = json.dumps({"email": os.environ["PRANZI_EMAIL"], "password": os.environ["PRANZI_PASSWORD"],
                       "returnSecureToken": True}).encode()
    tok = http("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + API_KEY,
               body, {"Content-Type": "application/json"})["idToken"]
    doc = http("https://firestore.googleapis.com/v1/projects/%s/databases/(default)/documents/pranzi/conti-atleti" % PROJECT,
               None, {"Authorization": "Bearer " + tok}, ammetti_404=True)
    dati = decodifica({"mapValue": {"fields": (doc or {}).get("fields", {})}}) if doc else {}
    return tok, dati


def segna_esecuzione(tok, esito, modifiche=0, destinatari=0, backup=False, giorno=None, inviata=False):
    # scrive nel documento dei conti SOLO il campo «mail» (maschera): l'app lo mostra in «🩺 Stato». Se fallisce, la mail non ne risente.
    try:
        campi = {"t": {"stringValue": datetime.datetime.now(TZ).isoformat(timespec="seconds")}, "esito": {"stringValue": esito},
                 "modifiche": {"integerValue": str(modifiche)}, "destinatari": {"integerValue": str(destinatari)}, "backup": {"booleanValue": bool(backup)}, "inviata": {"booleanValue": bool(inviata)}, "giorno": {"stringValue": str(giorno or "")}}
        body = json.dumps({"fields": {"mail": {"mapValue": {"fields": campi}}}}).encode()
        http("https://firestore.googleapis.com/v1/projects/%s/databases/(default)/documents/pranzi/conti-atleti?updateMask.fieldPaths=mail" % PROJECT,
             body, {"Authorization": "Bearer " + tok, "Content-Type": "application/json"}, metodo="PATCH")
    except BaseException as e:
        print("Stato non registrato:", e)


def scarica_sci(tok):
    doc = http("https://firestore.googleapis.com/v1/projects/%s/databases/(default)/documents/pranzi/affitto-sci" % PROJECT,
               None, {"Authorization": "Bearer " + tok}, ammetti_404=True)
    return decodifica({"mapValue": {"fields": (doc or {}).get("fields", {})}}) if doc else {}


def backup_json(dati, sci):
    # stesso formato del pulsante «Backup» dell'app: si può rimettere con «Ripristina da backup»
    return json.dumps({"tipo": "dare-avere-backup", "v": 1, "t": datetime.datetime.now(TZ).isoformat(timespec="seconds"),
                       "conti": dict(dati, items=dati.get("items") or [], esterni=dati.get("esterni") or [], log=dati.get("log") or []), "sci": dict(sci, items=sci.get("items") or [])}, ensure_ascii=False, indent=1).encode("utf-8")


def scarica_stato(tok):
    doc = http("https://firestore.googleapis.com/v1/projects/%s/databases/(default)/documents/pranzi/stato" % PROJECT,
               None, {"Authorization": "Bearer " + tok})
    stato = decodifica({"mapValue": {"fields": doc["fields"]}})["state"]
    return json.loads(stato) if isinstance(stato, str) else stato


# ---------- conti degli atleti (stessi calcoli di dare-avere.js) ----------
def norm_k(t):
    t = unicodedata.normalize("NFD", str(t or "").upper())
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    t = re.sub(r"['\u2019`\u00b4]", "", t)
    return re.sub(r"\s+", " ", t).strip()


def tondo(n):
    return round((float(n) if n not in (None, "") else 0.0) * 100 + 1e-9) / 100


def importo(v):
    s = re.sub(r"\s", "", str(v if v is not None else "")).replace("\u20ac", "")
    if "," in s: s = s.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"\d{1,3}(\.\d{3})+", s): s = s.replace(".", "")
    try: n = float(s)
    except ValueError: return 0
    return tondo(n) if n > 0 else 0


def iscrizioni_per_atleta(gare, start):
    per, fi, fs = {}, {}, {}
    for c in start or []:
        g = next((x for x in (gare or []) if x.get("id") == c.get("garaId")), None)
        if not g: continue
        isc, ski = importo(g.get("iscrizione")), importo(g.get("skipass"))
        if not isc and not ski: continue
        esclusi = {norm_k(n) for n in (c.get("noSkipass") or [])}
        for f in c.get("files") or []:
            for a in f.get("atleti") or []:
                k = norm_k(a.get("n"))
                if not k: continue
                gi, gs = fi.setdefault(g["id"], {}), fs.setdefault(g["id"], {})
                if isc and k not in gi:
                    gi[k] = True; per.setdefault(k, []).append({"tipo": "iscrizione", "titolo": g.get("titolo"), "d": g.get("d"), "eur": isc})
                if ski and k not in gs and k not in esclusi:
                    gs[k] = True; per.setdefault(k, []).append({"tipo": "skipass", "titolo": g.get("titolo"), "d": g.get("d"), "eur": ski})
    return per


def righe_auto(p, iscr):
    r = []
    pasti = len([d for d, v in (p.get("attendance") or {}).items() if v == 1])
    pagato = tondo(p.get("pagato"))
    ski = tondo(sum(float(x.get("eur") or 0) for x in (p.get("skiLog") or [])))
    if pagato: r.append(("Versamenti pranzi", "", "avere", pagato))
    if pasti: r.append(("Pranzi mangiati (%d × %s)" % (pasti, euro(PREZZO)), "", "dare", tondo(pasti * PREZZO)))
    if ski: r.append(("Ski room", "", "dare", ski))
    for v in sorted(p.get("accGare") or [], key=lambda v: v.get("d") or ""):
        if float(v.get("eur") or 0) > 0: r.append(("Acconto gare", v.get("d") or "", "avere", tondo(v["eur"])))
    for x in sorted(iscr or [], key=lambda x: x.get("d") or ""):
        r.append((("Skipass gara: " if x["tipo"] == "skipass" else "Iscrizione gara: ") + str(x.get("titolo") or ""), x.get("d") or "", "dare", x["eur"]))
    return r


def euro(x):
    return ("%.2f" % x).replace(".", ",") + " €" if x % 1 else "%d €" % x


def conti(stato, dati):
    """Per ogni atleta (stagione corrente) e per gli esterni: righe e totali."""
    if not stato.get("seasons"): return []
    st = stato["seasons"][-1]["id"]
    persone = [q for q in (stato.get("data") or {}).get(st, []) if q.get("gruppo") != "allenatori"]   # gli allenatori mangiano gratis
    chiavi = {norm_k("%s %s" % (p.get("cognome", ""), p.get("nome", ""))) for p in persone}
    for e in dati.get("esterni") or []:
        if e and e.get("nome") and norm_k(e["nome"]) not in chiavi:
            persone.append({"cognome": e["nome"], "nome": "", "attendance": {}, "pagato": 0, "accGare": [], "skiLog": []})
    iscr = iscrizioni_per_atleta(stato.get("gare") or [], stato.get("gareStart") or [])
    voci = dati.get("items") or []
    nome_di = {norm_k("%s %s" % (p.get("cognome", ""), p.get("nome", ""))): ("%s %s" % (p.get("cognome", ""), p.get("nome", ""))).strip().title() for p in persone}
    out = []
    for p in sorted(persone, key=lambda p: (str(p.get("cognome", "")).lower(), str(p.get("nome", "")).lower())):
        k = norm_k("%s %s" % (p.get("cognome", ""), p.get("nome", "")))
        righe = [(d, dt, l, e, "automatica") for d, dt, l, e in righe_auto(p, iscr.get(k))]
        man = [x for x in voci if x.get("st") == st and x.get("a") == k and not x.get("del")]
        for x in sorted(man, key=lambda x: x.get("d") or ""):
            d = x.get("desc") or ""
            if x.get("altro"): d += " (%s)" % nome_di.get(x["altro"], "altro atleta")
            righe.append((d, x.get("d") or "", x.get("lato"), tondo(x.get("eur")), "manuale"))
        dare = tondo(sum(r[3] for r in righe if r[2] == "dare")); avere = tondo(sum(r[3] for r in righe if r[2] != "dare"))
        out.append({"nome": nome_di[k], "righe": righe, "dare": dare, "avere": avere, "tot": tondo(dare - avere)})
    return out


def costruisci_excel(elenco, mod, log):
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment
    from openpyxl.utils import get_column_letter
    from openpyxl.worksheet.hyperlink import Hyperlink
    wb = Workbook(); wb.remove(wb.active)
    testa = PatternFill("solid", fgColor="14306B")

    def foglio(nome, intestazioni, righe):
        ws = wb.create_sheet(nome[:31]); ws.append(intestazioni)
        for c in ws[1]:
            c.font = Font(bold=True, color="FFFFFF"); c.fill = testa; c.alignment = Alignment(wrap_text=True, vertical="center")
        for r in righe: ws.append(r)
        for i, h in enumerate(intestazioni, 1):
            w = max([len(str(h))] + [len(str(r[i - 1])) for r in righe if i - 1 < len(r)])
            ws.column_dimensions[get_column_letter(i)].width = min(max(10, w + 2), 50)
        ws.freeze_panes = "A2"
        return ws

    ws = foglio("Saldi atleti", ["Atleta", "Dare €", "Avere €", "Totale €", "Situazione"],
                [[c["nome"], c["dare"], c["avere"], c["tot"], "Da pagare" if c["tot"] > 0 else "Da restituire" if c["tot"] < 0 else "In pari"] for c in elenco]
                + [["TOTALE", sum(c["dare"] for c in elenco), sum(c["avere"] for c in elenco), sum(c["tot"] for c in elenco), ""]])
    for c in ws[ws.max_row]: c.font = Font(bold=True)
    foglio("Modifiche di oggi", ["Ora", "Chi", "Azione", "Atleta", "Voce", "Prima"],
           [[o.strftime("%H:%M"), e.get("by") or "?", AZIONI.get(e.get("az"), e.get("az") or ""), e.get("chi") or "", e.get("txt") or "", e.get("prima") or ""] for o, e in mod])
    tutte = []
    for e in sorted(log, key=lambda e: str(e.get("t"))):
        o = ora_it(e.get("t"))
        if o: tutte.append([o.strftime("%d/%m/%Y"), o.strftime("%H:%M"), e.get("by") or "?", AZIONI.get(e.get("az"), e.get("az") or ""), e.get("chi") or "", e.get("txt") or "", e.get("prima") or ""])
    foglio("Registro completo", ["Data", "Ora", "Chi", "Azione", "Atleta", "Voce", "Prima"], tutte)
    # un foglio per ogni atleta con voci: estratto conto con totali (valori già calcolati, leggibili anche in anteprima sul telefono)
    usati = {s.title.lower() for s in wb.worksheets}
    for c in elenco:
        if not c["righe"]: continue
        base = "".join(ch for ch in c["nome"] if ch not in '[]:*?/\\')[:28].strip() or "Atleta"
        nome, n = base, 2
        while nome.lower() in usati:
            nome = "%s %d" % (base[:27], n); n += 1
        usati.add(nome.lower())
        righe = [[it(dt) if dt else "", d, origine, eur if lato == "dare" else "", eur if lato != "dare" else ""] for d, dt, lato, eur, origine in c["righe"]]
        sh = foglio(nome, ["Data", "Voce", "Origine", "Dare €", "Avere €"], righe)
        sh.append([]); sh.append(["", "Somme", "", c["dare"], c["avere"]])
        sh.append(["", "Saldo: " + ("DA PAGARE" if c["tot"] > 0 else "DA RESTITUIRE" if c["tot"] < 0 else "IN PARI"), "", abs(c["tot"]), ""])
        for riga in sh.iter_rows(min_row=sh.max_row - 1, max_row=sh.max_row):
            for cella in riga: cella.font = Font(bold=True)
        sh.column_dimensions["B"].width = 50
        c["_foglio"] = nome
    for riga in ws.iter_rows(min_row=2, max_row=ws.max_row - 1, max_col=1):
        cella = riga[0]; el = next((c for c in elenco if c["nome"] == cella.value), None)
        if el and el.get("_foglio"):
            cella.hyperlink = Hyperlink(ref=cella.coordinate, location="'%s'!A1" % el["_foglio"]); cella.font = Font(color="0563C1", underline="single")
    buf = io.BytesIO(); wb.save(buf)
    return buf.getvalue()


def it(d):
    try: return datetime.date.fromisoformat(d).strftime("%d/%m/%Y")
    except Exception: return d or ""


def ora_it(t):
    try:
        return datetime.datetime.fromisoformat(str(t).replace("Z", "+00:00")).astimezone(TZ)
    except Exception:
        return None


def modifiche_del_giorno(log, giorno):
    r = []
    for e in log:
        o = ora_it(e.get("t"))
        if o and o.date() == giorno:
            r.append((o, e))
    r.sort(key=lambda x: x[0])
    return r


def corpo(mod, giorno):
    righe = ["Modifiche a Dare/Avere del %s: %d" % (giorno.strftime("%d/%m/%Y"), len(mod)), ""]
    for o, e in mod:
        az = AZIONI.get(e.get("az"), str(e.get("az") or ""))
        chi = e.get("chi") or ""
        righe.append("%s  %s – %s%s" % (o.strftime("%H:%M"), e.get("by") or "?", az, (" · " + chi) if chi else ""))
        if e.get("txt"):
            righe.append("      " + str(e["txt"]))
        if e.get("prima"):
            righe.append("      prima: " + str(e["prima"]))
    righe += ["", "Il dettaglio completo è nell'app: Dare/Avere → 📜 Modifiche."]
    return "\n".join(righe)


def giorno_da_coprire():
    # Quale giornata riassumere? Lo script parte più volte (ora legale/solare) e GitHub a volte ritarda:
    # vale la finestra 23:00-06:00 italiane (dopo mezzanotte si riassume «ieri»; GitHub può ritardare anche di ore); a mano vale sempre oggi.
    ora = datetime.datetime.now(TZ)
    if os.environ.get("GITHUB_EVENT_NAME") != "schedule":
        return ora.date()
    if ora.hour == 23:
        return ora.date()
    if ora.hour < 6:
        return ora.date() - datetime.timedelta(days=1)
    return None


def main():
    ora = datetime.datetime.now(TZ)
    print("Partenza:", os.environ.get("GITHUB_EVENT_NAME") or "manuale", "· ora italiana", ora.strftime("%d/%m/%Y %H:%M"))
    giorno = giorno_da_coprire()
    if giorno is None:
        print("Fuori dalla finestra 23:00-06:00 italiane: niente da fare."); return
    manuale = os.environ.get("GITHUB_EVENT_NAME") != "schedule"
    tok, dati = scarica()
    prec = dati.get("mail") if isinstance(dati.get("mail"), dict) else {}
    if not manuale and prec.get("inviata") and prec.get("giorno") == str(giorno):
        print("Mail del %s già inviata: niente da fare." % giorno); return
    log = [x for x in (dati.get("log") or []) if isinstance(x, dict)]
    mod = modifiche_del_giorno(log, giorno)
    if not mod and manuale and log:
        # prova a mano: se oggi non c'è nulla, uso l'ultimo giorno che ha modifiche, così la mail di prova parte comunque
        ultimo = max((o.date() for o in (ora_it(e.get("t")) for e in log) if o), default=None)
        if ultimo:
            giorno = ultimo; mod = modifiche_del_giorno(log, giorno); print("Prova a mano: nessuna modifica oggi, uso il giorno", giorno)
    domenica = giorno.weekday() == 6
    print("Giornata:", giorno, "· modifiche trovate:", len(mod), "· voci nel registro:", len(log))
    if not mod and not domenica:
        segna_esecuzione(tok, "controllo fatto: nessuna modifica oggi, nessuna mail", giorno=giorno); print("Nessuna modifica oggi: nessuna mail."); return
    testo = (corpo(mod, giorno) if mod else "Nessuna modifica oggi: ti mando comunque la copia di sicurezza settimanale.") + "\n\nIn allegato l'Excel con i saldi aggiornati di tutti gli atleti e il file di backup (.json): conservalo, serve per «Ripristina da backup» nell'app."
    xlsx = costruisci_excel(conti(scarica_stato(tok), dati), mod, log)
    if os.environ.get("SOLO_FILE"):
        open("dare-avere-%s.xlsx" % giorno, "wb").write(xlsx); print(testo); return
    m = EmailMessage()
    m["Subject"] = ("Dare/Avere – %d modifiche del %s" % (len(mod), giorno.strftime("%d/%m/%Y"))) if mod else "Dare/Avere – backup settimanale del %s" % giorno.strftime("%d/%m/%Y")
    # destinatari: se c'è il segreto MAIL_DARE_AVERE (più indirizzi separati da virgola) usa quello, altrimenti MAIL_A
    dest = [x.strip() for x in (os.environ.get("MAIL_DARE_AVERE") or os.environ["MAIL_A"]).replace(";", ",").split(",") if x.strip()]
    m["From"] = os.environ["GMAIL_USER"]; m["To"] = ", ".join(dest)
    m.set_content(testo)
    m.add_attachment(xlsx, maintype="application", subtype="vnd.openxmlformats-officedocument.spreadsheetml.sheet", filename="dare-avere-%s.xlsx" % giorno)
    m.add_attachment(backup_json(dati, scarica_sci(tok)), maintype="application", subtype="json", filename="backup-dare-avere-%s.json" % giorno)
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, context=ssl.create_default_context()) as s:
        s.login(os.environ["GMAIL_USER"], os.environ["GMAIL_APP_PASSWORD"]); s.send_message(m)
    segna_esecuzione(tok, ("mail inviata: %d modifiche" % len(mod)) if mod else "mail inviata: backup settimanale", len(mod), len(dest), True, giorno=giorno, inviata=True)
    print("Mail inviata a", m["To"])


if __name__ == "__main__":
    main()
