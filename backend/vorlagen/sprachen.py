"""Vorlagen in Englisch und Lettisch (Dreisprachigkeit der RGC, 06.12.2026).

Die Vorlagen sind deutsch. Ein Dokument eines Behandlungsfalls in Englisch oder Lettisch (``Behandlungsfall.sprache``)
entsteht aus derselben Vorlage: Ihre festen Texte (Überschriften, Absätze, Bezeichnungen der Felder, Spaltenköpfe …)
werden durch die gespeicherte Übersetzung ersetzt (``Vorlagentext``); die eingesetzten Daten bleiben, wie sie sind.

- **Nur die lokale KI** schlägt Übersetzungen vor (``epm_ki``, nachrangig nach allem, worauf jemand wartet). Unter
  Vorlagen › Dokumentvorlagen › „Übersetzungen“ lassen sie sich prüfen und von Hand korrigieren.
- **Rückfall Deutsch**: Fehlt eine Übersetzung (noch nicht fertig, KI aus, Platzhalter verändert), steht der deutsche
  Text – das Dokument entsteht immer. Fehlende Texte werden dabei für die KI vorgemerkt.
- **Platzhalter** (``{{Patient.Name}}``, ``{Seite}``) bleiben unverändert; eine Übersetzung, die sie verändert, gilt
  nicht.
- Zweisprachige Vorlagen (Deutsch · Lettisch, z. B. Aufklärungen 07/08 und die Zusatzbögen) bleiben im Lettischen wie
  sie sind; ins Englische wird jede Angabe nur einmal übersetzt.
- **Einstellbar** (07.12.2026): Administration › KI › Übersetzung schaltet Vorlagen ab oder grenzt die Sprachen ein
  (z. B. nur Englisch). Abgeschaltet entstehen die Dokumente deutsch; gespeicherte Übersetzungen bleiben.
- Übersetzte Dokumente tragen am Ende den Hinweis, dass die deutsche Fassung maßgeblich ist.
"""
import copy
import hashlib
import logging
import re

from django.db import transaction
from django.utils import timezone

from .models import Vorlagentext

log = logging.getLogger("epm.ki")
V = Vorlagentext
SPRACHEN = ("en", "lv")
NAME = {"en": "Englische", "lv": "Lettische"}
LAND = {"en": "im internationalen Klinikbetrieb", "lv": "in Lettland"}
PLATZHALTER = re.compile(r"\{\{[^{}]*\}\}|\{[A-Za-zÄÖÜäöüß]+\}")
LETTISCH = re.compile(r"[āēīūķļņģ]", re.IGNORECASE)
# Schlüssel der Blöcke mit festem Text (Bezeichnung nur, wenn sie als Überschrift gedruckt wird)
TEXTE = ("text", "zusatz", "linie", "links", "rechts", "untertitel", "ruecksendung")
MAX_VERSUCHE = 3
HINWEIS = {
    "en": "Translation of the German original. In case of doubt, the German version prevails.",
    "lv": "Tulkojums no vācu valodas oriģināla. Šaubu gadījumā noteicošā ir vācu valodas versija.",
}
RAHMEN = (
    "Du übersetzt feste Texte aus Formularen, Aufklärungen und Briefvorlagen einer Klinik ins {name}. Übersetze "
    "vollständig und sinngemäß, in der {land} üblichen medizinischen und rechtlichen Formularsprache. Platzhalter in "
    "doppelten geschweiften Klammern wie {{{{Patient.Name}}}} und in einfachen wie {{Seite}} bleiben genau so stehen – "
    "nicht übersetzen, nicht ändern, nicht weglassen. Übernimm Zahlen, Paragraphen, Beträge, Namen von Personen, "
    "Firmen, Krankenkassen und Behörden (z. B. ÖGK, GKV, SVS) exakt. Behalte Zeilenumbrüche, Aufzählungszeichen und "
    "Ankreuzkästchen (☐, ☒) bei. Steht eine Angabe zweisprachig da (Deutsch · Lettisch), gib sie nur einmal in der "
    "Zielsprache aus. Erfinde nichts und erkläre nichts. Antworte nur mit der Übersetzung."
)


def schluessel(text: str, sprache: str) -> str:
    return hashlib.sha256(f"vorlage\n{sprache}\n{text}".encode("utf-8")).hexdigest()


def uebersetzbar(text) -> bool:
    """Fester Text mit Wörtern (nicht nur Platzhalter, Zahlen, Satzzeichen)?"""
    return isinstance(text, str) and bool(re.search(r"[A-Za-zÄÖÜäöüß]{2}", PLATZHALTER.sub("", text)))


def platzhalter_gleich(original: str, uebersetzung: str) -> bool:
    return sorted(PLATZHALTER.findall(original)) == sorted(PLATZHALTER.findall(uebersetzung))


def _stellen(bloecke):
    """→ (Behälter, Schlüssel) aller festen Texte der Blöcke (E-Mail-Blöcke nicht: sie gehen nicht in die PDF)."""
    for b in bloecke or []:
        if not isinstance(b, dict) or b.get("typ") == "email":
            continue
        if (b.get("optionen") or {}).get("ueberschrift") and uebersetzbar(b.get("bezeichnung")):
            yield b, "bezeichnung"
        for k in TEXTE:
            if uebersetzbar(b.get(k)):
                yield b, k
        for f in b.get("felder") or []:
            if isinstance(f, dict):
                for k in ("label", "wert"):
                    if uebersetzbar(f.get(k)):
                        yield f, k


def texte(bloecke) -> list[str]:
    return list(dict.fromkeys(behaelter[k] for behaelter, k in _stellen(bloecke)))


def zweisprachig(bloecke) -> bool:
    """Vorlage Deutsch · Lettisch? (mindestens 30 % der Texte mit lettischen Buchstaben – einzelne lettische Namen und
    Anschriften wie „Jāņa Asara iela“ in deutschen Formularen zählen nicht)"""
    t = texte(bloecke)
    return bool(t) and sum(1 for x in t if LETTISCH.search(x)) >= 0.3 * len(t)


def nachschlagen(liste, sprache: str) -> dict[str, str]:
    schl = {schluessel(t, sprache): t for t in liste}
    return {schl[s]: e for s, e in V.objects.filter(schluessel__in=schl, status=V.Status.FERTIG)
            .values_list("schluessel", "ergebnis")}


def aktiv() -> tuple[str, ...]:
    """Sprachen, in die Vorlagen übersetzt werden (Administration › KI › Übersetzung; leer = aus)."""
    from ki.models import uebersetzung_ziele

    return uebersetzung_ziele("vorlagen")


def anfordern(liste, sprache: str, neu: bool = False) -> int:
    """Fehlende Übersetzungen für die KI vormerken (mit ``neu`` auch fehlgeschlagene noch einmal). → Anzahl neu."""
    if sprache not in aktiv():
        return 0
    schl = {schluessel(t, sprache): t for t in liste if uebersetzbar(t)}
    da = dict(V.objects.filter(schluessel__in=schl).values_list("schluessel", "status"))
    V.objects.bulk_create([V(schluessel=s, sprache=sprache, text=t) for s, t in schl.items() if s not in da],
                          ignore_conflicts=True)
    if neu:
        V.objects.filter(schluessel__in=[s for s, st in da.items() if st == V.Status.FEHLER]).update(
            status=V.Status.WARTET, fehler="", versuche=0)
    return len([s for s in schl if s not in da])


def vorbereiten(bloecke, neu: bool = False) -> int:
    """Alle festen Texte einer Vorlage in beiden Sprachen vormerken (zweisprachige DE/LV nur Englisch)."""
    t = texte(bloecke)
    return sum(anfordern(t, s, neu) for s in aktiv() if not (s == "lv" and zweisprachig(bloecke)))


def uebersetze_bloecke(bloecke, sprache: str) -> tuple[list, bool, int]:
    """→ (Blöcke mit übersetzten festen Texten, übersetzt?, Anzahl noch fehlender Texte – deutsch geblieben).
    Ist die Sprache abgeschaltet, bleibt das Dokument deutsch."""
    if sprache not in aktiv() or (sprache == "lv" and zweisprachig(bloecke)):
        return bloecke, False, 0
    neu = copy.deepcopy(bloecke)
    liste = texte(neu)
    fertig = nachschlagen(liste, sprache)
    fehlend = [t for t in liste if t not in fertig]
    if fehlend:
        anfordern(fehlend, sprache)
    for behaelter, k in list(_stellen(neu)):
        behaelter[k] = fertig.get(behaelter[k], behaelter[k])
    return neu, bool(fertig), len(fehlend)


def wort(text: str, sprache: str) -> str:
    """Fester Text aus dem Programm (Spaltenkopf, „keine Einträge“) – wie ein Vorlagentext, sonst deutsch."""
    if sprache not in aktiv() or not uebersetzbar(text):
        return text
    fertig = nachschlagen([text], sprache)
    if text not in fertig:
        anfordern([text], sprache)
    return fertig.get(text, text)


def von_hand(text: str, sprache: str, uebersetzung: str, benutzer) -> Vorlagentext:
    """Übersetzung von Hand setzen (leer = wieder von der KI vorschlagen lassen)."""
    if sprache not in SPRACHEN:
        raise ValueError("Sprache: en oder lv.")
    uebersetzung = (uebersetzung or "").strip()
    if uebersetzung and not platzhalter_gleich(text, uebersetzung):
        raise ValueError("Die Platzhalter in {{…}} müssen genau wie im deutschen Text stehen.")
    v, _ = V.objects.get_or_create(schluessel=schluessel(text, sprache), defaults={"sprache": sprache, "text": text})
    if uebersetzung:
        v.ergebnis, v.status, v.von_hand, v.fehler = uebersetzung, V.Status.FERTIG, True, ""
    else:
        v.ergebnis, v.status, v.von_hand, v.fehler, v.versuche = "", V.Status.WARTET, False, "", 0
    v.geaendert_von = benutzer
    v.save()
    return v


# ---------------------------------------------------------------- KI-Dienst (epm_ki)
def holen() -> Vorlagentext | None:
    sprachen = aktiv()  # abgeschaltete Sprachen bleiben vorgemerkt
    if not sprachen:
        return None
    with transaction.atomic():
        v = V.objects.select_for_update(skip_locked=True).filter(status=V.Status.WARTET, sprache__in=sprachen) \
            .order_by("id").first()
        if v is None:
            return None
        v.status, v.lebenszeichen = V.Status.LAEUFT, timezone.now()
        v.save(update_fields=["status", "lebenszeichen"])
        return v


def wartet() -> bool:
    return V.objects.filter(status=V.Status.WARTET).exists()


def uebersetzen(v: Vorlagentext, client) -> Vorlagentext:
    from ki.modell import ModellFehler

    if client is None:  # ohne Modell bleibt der Text vorgemerkt
        V.objects.filter(pk=v.pk).update(status=V.Status.WARTET)
        return v
    v.versuche += 1
    v.save(update_fields=["versuche"])
    try:
        a = client.chat(RAHMEN.format(name=NAME[v.sprache], land=LAND[v.sprache]), v.text,
                        max_tokens=max(256, 2 * len(v.text)), temperatur=0.0)
    except ModellFehler as e:
        v.status = V.Status.WARTET if v.versuche < MAX_VERSUCHE else V.Status.FEHLER
        v.fehler = str(e)[:2000]
        v.save(update_fields=["status", "fehler"])
        raise
    ergebnis = a.text.strip().strip("\"„“”")
    v.refresh_from_db(fields=["von_hand"])
    if v.von_hand:  # inzwischen von Hand übersetzt – die gilt
        return v
    if not ergebnis or not platzhalter_gleich(v.text, ergebnis):
        v.status, v.fehler = V.Status.FEHLER, "Die KI hat Platzhalter verändert – bitte von Hand übersetzen."
        v.save(update_fields=["status", "fehler"])
        return v
    v.ergebnis, v.status, v.fehler = ergebnis, V.Status.FERTIG, ""
    v.save(update_fields=["ergebnis", "status", "fehler", "geaendert_am"])
    return v


def aufraeumen(haengt_nach) -> int:
    return V.objects.filter(status=V.Status.LAEUFT, lebenszeichen__lt=timezone.now() - haengt_nach).update(
        status=V.Status.WARTET)
