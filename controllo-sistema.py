# Controllo del sistema: ogni mattina verifica che la mail serale sia partita e che lo spazio nel cloud non stia finendo.
# Se qualcosa non va ti scrive una mail di allarme. Se tutto va bene non manda niente (a mano, invece, manda sempre una mail di prova).
import os, sys, json, smtplib, ssl, datetime, urllib.request, urllib.error
from zoneinfo import ZoneInfo
from email.message import EmailMessage

API_KEY = "AIzaSyCt9D9Uomu3rNhDq1qDICuWnUdZJjmLlow"
PROJECT = "gestionale-422df"
TZ = ZoneInfo("Europe/Rome")
LIMITE = 1048576          # circa 1 MB per documento in Firestore
SOGLIA_SPAZIO = 0.70      # allarme oltre il 70%
ORE_MAX_MAIL = 30         # la mail serale non deve avere più di 30 ore di ritardo
BASE = "https://firestore.googleapis.com/v1/projects/%s/databases/(default)/documents/" % PROJECT


def http(url, data=None, headers=None, ammetti_404=False):
    h = dict(headers or {})
    if os.environ.get("SITE_URL"): h["Referer"] = os.environ["SITE_URL"]
    req = urllib.request.Request(url, data=data, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        if ammetti_404 and e.code == 404: return None
        sys.exit("Errore %s da %s: %s" % (e.code, url.split("?")[0], e.read().decode()[:300]))


def decodifica(v):
    if "stringValue" in v: return v["stringValue"]
    if "integerValue" in v: return int(v["integerValue"])
    if "doubleValue" in v: return v["doubleValue"]
    if "booleanValue" in v: return v["booleanValue"]
    if "timestampValue" in v: return v["timestampValue"]
    if "arrayValue" in v: return [decodifica(x) for x in v["arrayValue"].get("values", [])]
    if "mapValue" in v: return {k: decodifica(x) for k, x in v["mapValue"].get("fields", {}).items()}
    return None


def leggi(tok, nome):
    d = http(BASE + nome, None, {"Authorization": "Bearer " + tok}, ammetti_404=True)
    return decodifica({"mapValue": {"fields": d.get("fields", {})}}) if d else None


def main():
    ora = datetime.datetime.now(TZ)
    manuale = os.environ.get("GITHUB_EVENT_NAME") != "schedule"
    print("Partenza:", os.environ.get("GITHUB_EVENT_NAME") or "manuale", "· ora italiana", ora.strftime("%d/%m/%Y %H:%M"))
    if not manuale and ora.hour != 9:
        print("Non sono le 9 italiane: niente da fare (parte due volte per l'ora legale)."); return
    tok = http("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + API_KEY,
               json.dumps({"email": os.environ["PRANZI_EMAIL"], "password": os.environ["PRANZI_PASSWORD"], "returnSecureToken": True}).encode(),
               {"Content-Type": "application/json"})["idToken"]
    problemi, info = [], []
    conti = leggi(tok, "pranzi/conti-atleti") or {}
    m = conti.get("mail") if isinstance(conti.get("mail"), dict) else {}
    try:
        t = datetime.datetime.fromisoformat(m.get("t")) if m.get("t") else None
    except ValueError:
        t = None
    if t is None:
        problemi.append("La mail serale non ha mai registrato un controllo: controlla su GitHub → Actions → «Dare Avere mail serale».")
    else:
        ore = (ora - t).total_seconds() / 3600
        if ore > ORE_MAX_MAIL:
            problemi.append("La mail serale non gira da %d ore (ultimo controllo: %s). Su GitHub apri Actions → «Dare Avere mail serale» e guarda se c'è un errore. Se il deposito è rimasto fermo più di 60 giorni, GitHub spegne le attività automatiche: in Actions c'è il pulsante per riattivarle." % (ore, t.strftime("%d/%m %H:%M")))
        else:
            info.append("Mail serale: ultimo controllo %s (%s)." % (t.strftime("%d/%m %H:%M"), m.get("esito", "")))
    for nome, etichetta in (("pranzi/stato", "Pranzi e atleti"), ("pranzi/conti-atleti", "Dare/Avere"), ("pranzi/affitto-sci", "Affitto sci")):
        d = conti if nome.endswith("conti-atleti") else leggi(tok, nome)
        kb = len(json.dumps(d or {}, ensure_ascii=False).encode("utf-8")) / 1024
        pc = kb * 1024 / LIMITE
        riga = "%s: %d KB (%d%% del limite)" % (etichetta, kb, pc * 100)
        (problemi if pc >= SOGLIA_SPAZIO else info).append(("Spazio quasi finito — " + riga + ". Fai una copia e poi una Nuova stagione, o scrivimi per alleggerire.") if pc >= SOGLIA_SPAZIO else riga)
    print("\n".join(["PROBLEMA: " + p for p in problemi] + info))
    if not problemi and not manuale:
        print("Tutto a posto: nessuna mail."); return
    m_ = EmailMessage()
    m_["Subject"] = ("⚠️ Pranzi Sci Club: qualcosa non va" if problemi else "Pranzi Sci Club: controllo di prova, tutto a posto")
    m_["From"] = os.environ["GMAIL_USER"]
    dest = [x.strip() for x in (os.environ.get("MAIL_DARE_AVERE") or os.environ["MAIL_A"]).replace(";", ",").split(",") if x.strip()]
    m_["To"] = ", ".join(dest)
    m_.set_content(("Problemi trovati:\n\n- " + "\n- ".join(problemi) + "\n\n" if problemi else "Nessun problema.\n\n") + "Altre informazioni:\n- " + "\n- ".join(info))
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, context=ssl.create_default_context()) as s:
        s.login(os.environ["GMAIL_USER"], os.environ["GMAIL_APP_PASSWORD"]); s.send_message(m_)
    print("Mail inviata a", m_["To"])


if __name__ == "__main__":
    main()
