"""Freitext maschinell übersetzen (Dreisprachigkeit der RGC, 06.12.2026).

- **Nur das lokale Modell** (``ki-modell`` im Netz ``intern``) übersetzt – Patientendaten verlassen den Server nicht.
  Wie alles bei der KI spricht das Backend nicht selbst mit dem Modell: ``anfordern`` legt einen Auftrag an, der
  KI-Dienst (``epm_ki``) übersetzt ihn im Platz des Chats (jemand wartet am Bildschirm, Vorrang auch tagsüber).
- **Auf Anforderung**: die Oberfläche fragt bei jedem angezeigten Freitext nur nach einer schon vorhandenen
  Übersetzung; neu übersetzt wird erst nach einem Klick auf „Übersetzen“.
- **Original bleibt maßgeblich**: Die Oberfläche zeigt die Übersetzung unter dem Original mit dem Hinweis
  „maschinell übersetzt“. Zahlen und Daten in der Übersetzung, die im Original nicht stehen, werden markiert.
- **Ausgangssprache** (auch Polnisch, Tschechisch, Russisch …): erkennt das Modell selbst (``erkannt``); stimmt sie
  nicht, wählt man sie von Hand (``quelle``) – das ist dann ein eigener Auftrag. Lange Texte (Scans) werden in
  Abschnitten übersetzt, der Fortschritt steht in ``schritt``.
- Gleicher Text + Ziel- und Ausgangssprache → ein Eintrag (SHA-256). Inhalte gehen nicht ins Audit-Log. Übersetzungen, die
  ``chat.aufbewahrung_tage()`` lang niemand angesehen hat, werden gelöscht.
"""
import datetime as dt
import hashlib
import logging

from django.db import transaction
from django.utils import timezone

from . import chat
from .modell import Client, ModellFehler
from .models import KiUebersetzung

log = logging.getLogger("epm.ki")
U = KiUebersetzung
SPRACHEN = {"de": "Deutsche", "en": "Englische", "lv": "Lettische"}
# Ausgangssprachen zur Auswahl (ISO 639-1 → Name, wie ihn das Modell versteht)
QUELLEN = {
    "de": "Deutsch", "en": "Englisch", "lv": "Lettisch", "lt": "Litauisch", "et": "Estnisch", "pl": "Polnisch",
    "cs": "Tschechisch", "sk": "Slowakisch", "ru": "Russisch", "uk": "Ukrainisch", "be": "Belarussisch",
    "fr": "Französisch", "it": "Italienisch", "es": "Spanisch", "pt": "Portugiesisch", "nl": "Niederländisch",
    "da": "Dänisch", "sv": "Schwedisch", "no": "Norwegisch", "fi": "Finnisch", "hu": "Ungarisch", "ro": "Rumänisch",
    "bg": "Bulgarisch", "hr": "Kroatisch", "sr": "Serbisch", "sl": "Slowenisch", "el": "Griechisch", "tr": "Türkisch",
    "ar": "Arabisch", "fa": "Persisch", "he": "Hebräisch", "zh": "Chinesisch", "ja": "Japanisch", "ko": "Koreanisch",
    "hi": "Hindi", "vi": "Vietnamesisch", "la": "Latein",
}
MAX_ZEICHEN = 200000        # ganze Dokumente (Scans) – übersetzt wird in Abschnitten
ABSCHNITT_ZEICHEN = 3000
AUTOMATISCH_BIS = 4000      # beim Anzeigen ohne Klick (Notizen, Kontakte); längere Texte nur auf Anforderung
MAX_TEXTE = 50
MAX_VERSUCHE = 3
WARTEN_HOECHSTENS = dt.timedelta(minutes=15)


def rahmen(ziel: str, quelle: str = "") -> str:
    herkunft = f"Der Text ist auf {QUELLEN[quelle]}." if quelle in QUELLEN else \
        "Der Text kann in jeder Sprache sein, auch gemischt."
    return (
        f"Du übersetzt Freitext aus der Patientenakte einer Klinik ins {SPRACHEN[ziel]}. {herkunft} "
        "Übersetze vollständig und sinngemäß in der Fachsprache von Ärzten und "
        "Pflege. Übernimm Zahlen, Einheiten, Daten, Uhrzeiten, Dosierungen, Namen von Personen, Medikamenten und "
        "Laborwerten exakt. Erfinde nichts, lass nichts weg, bewerte nichts und erkläre nichts. Behalte Zeilenumbrüche "
        "und Aufzählungen bei. Ist eine Stelle nicht sicher zu übersetzen, lass sie im Original und setze [?] dahinter. "
        f"Steht der Text schon auf {SPRACHEN[ziel].removesuffix('e')}, gib ihn unverändert zurück. Antworte nur mit "
        "der Übersetzung."
    )


ERKENNEN = (
    "Bestimme die Sprache des folgenden Textes aus einer Patientenakte (bei gemischtem Text: die überwiegende). "
    "Antworte nur mit dem ISO-639-1-Code."
)


def schluessel(text: str, ziel: str, quelle: str = "") -> str:
    return hashlib.sha256(f"{ziel}\n{quelle}\n{text}".encode("utf-8")).hexdigest()


def abschnitte(text: str, laenge: int = ABSCHNITT_ZEICHEN) -> list[str]:
    """An Absätzen bzw. Zeilen teilen, nie mitten im Wort (außer ein einzelnes Wort ist zu lang)."""
    teile, aktuell = [], ""
    for zeile in text.split("\n"):
        while len(zeile) > laenge:
            schnitt = zeile.rfind(" ", 0, laenge)
            schnitt = schnitt if schnitt > laenge // 2 else laenge
            if aktuell:
                teile.append(aktuell)
                aktuell = ""
            teile.append(zeile[:schnitt])
            zeile = zeile[schnitt:].lstrip()
        if aktuell and len(aktuell) + len(zeile) + 1 > laenge:
            teile.append(aktuell)
            aktuell = zeile
        else:
            aktuell = f"{aktuell}\n{zeile}" if aktuell else zeile
    if aktuell.strip():
        teile.append(aktuell)
    return [t for t in teile if t.strip()] or [text]


def _ausgabe(u: KiUebersetzung | None, text: str) -> dict:
    if u is None:
        return {"text": text, "status": "keine"}
    aus = {"text": text, "status": u.status, "quelle": u.quelle, "erkannt": u.erkannt}
    if u.status in (U.Status.WARTET, U.Status.LAEUFT) and u.schritt:
        aus["schritt"] = u.schritt
    if u.status == U.Status.FERTIG:
        aus.update(uebersetzung=u.ergebnis, pruefung=u.pruefung)
    elif u.status == U.Status.FEHLER:
        aus["fehler"] = u.fehler
    return aus


def ziele() -> set[str]:
    """Zielsprachen, in die überhaupt übersetzt wird (Einträge oder Hilfe, Administration › KI › Übersetzung)."""
    from .models import uebersetzung_ziele

    return set(uebersetzung_ziele("eintraege")) | set(uebersetzung_ziele("hilfe"))


def anfordern(texte: list[str], ziel: str, neu: bool, quelle: str = "", automatisch: bool = False,
              bereich: str = "eintraege") -> list[dict]:
    """Stand je Text; mit ``neu`` werden fehlende (und fehlgeschlagene) Übersetzungen in die Queue gelegt,
    ``automatisch`` (beim Anzeigen) legt nur fehlende an – Fehlgeschlagenes wiederholt erst ein Klick.
    ``quelle``: Ausgangssprache von Hand, leer = vom Modell erkennen lassen. ``bereich``: eintraege oder hilfe –
    ist er (oder die Zielsprache) in den Einstellungen abgeschaltet → ``PermissionError``."""
    from .models import uebersetzung_ziele

    if ziel not in SPRACHEN:
        raise ValueError("Zielsprache: de, en oder lv.")
    if ziel not in uebersetzung_ziele(bereich):
        raise PermissionError("Übersetzen ist hier ausgeschaltet (Administration › KI › Übersetzung).")
    if quelle and quelle not in QUELLEN:
        raise ValueError("Unbekannte Ausgangssprache.")
    texte = [str(t) for t in texte][:MAX_TEXTE]
    if automatisch and any(len(t) > AUTOMATISCH_BIS for t in texte):
        raise ValueError(f"Automatisch nur bis {AUTOMATISCH_BIS} Zeichen – längere Texte über „Übersetzen (KI)“.")
    for t in texte:
        if len(t) > MAX_ZEICHEN:
            raise ValueError(f"Text zu lang (höchstens {MAX_ZEICHEN} Zeichen).")
    schl = {t: schluessel(t, ziel, quelle) for t in texte if t.strip()}
    vorhanden = {u.schluessel: u for u in U.objects.filter(schluessel__in=schl.values())}
    if vorhanden:
        U.objects.filter(pk__in=[u.pk for u in vorhanden.values()]).update(genutzt_am=timezone.now())
    aus = []
    for t in texte:
        s = schl.get(t)
        u = vorhanden.get(s) if s else None
        if (neu or automatisch) and s:
            if u is None:
                u, _ = U.objects.get_or_create(schluessel=s, defaults={"ziel": ziel, "quelle": quelle, "text": t})
                vorhanden[s] = u
            elif u.status == U.Status.FEHLER and neu:
                u.status, u.fehler, u.versuche, u.erstellt_am = U.Status.WARTET, "", 0, timezone.now()
                u.save(update_fields=["status", "fehler", "versuche", "erstellt_am"])
        aus.append(_ausgabe(u, t))
    return aus


def holen() -> KiUebersetzung | None:
    with transaction.atomic():
        u = U.objects.select_for_update(skip_locked=True).filter(status=U.Status.WARTET, ziel__in=ziele()) \
            .order_by("id").first()
        if u is None:
            return None
        u.status, u.lebenszeichen = U.Status.LAEUFT, timezone.now()
        u.save(update_fields=["status", "lebenszeichen"])
        return u


def wartet() -> bool:
    return U.objects.filter(status=U.Status.WARTET, ziel__in=ziele()).exists()


def uebersetzen(u: KiUebersetzung, client: Client | None) -> KiUebersetzung:
    if client is None:
        u.status, u.fehler, u.fertig_am = U.Status.FEHLER, "Kein KI-Modell eingerichtet.", timezone.now()
        u.save(update_fields=["status", "fehler", "fertig_am"])
        return u
    u.versuche += 1
    u.save(update_fields=["versuche"])
    try:
        quelle = u.quelle
        if not quelle:
            schema = {"type": "object", "properties": {"sprache": {"type": "string", "enum": list(QUELLEN)}},
                      "required": ["sprache"]}
            antwort = client.chat(ERKENNEN, u.text[:1500], schema=schema, max_tokens=20)
            try:
                code = str(antwort.json().get("sprache", ""))
            except ModellFehler:  # keine brauchbare Antwort: ohne Vorgabe übersetzen, das Modell erkennt selbst
                code = ""
            u.erkannt = code if code in QUELLEN else ""
            u.save(update_fields=["erkannt"])
            quelle = u.erkannt
        teile = abschnitte(u.text)
        ergebnisse, dauer, modell = [], 0.0, ""
        for i, teil in enumerate(teile, 1):
            if len(teile) > 1:
                U.objects.filter(pk=u.pk).update(schritt=f"Teil {i} von {len(teile)}")
            a = client.chat(rahmen(u.ziel, quelle), teil, max_tokens=max(256, len(teil)), temperatur=0.0)
            ergebnisse.append(a.text)
            dauer, modell = dauer + a.dauer_s, a.modell
    except ModellFehler as e:
        # Modell gerade weg: zurück in die Queue, nach MAX_VERSUCHE aufgeben
        u.status = U.Status.WARTET if u.versuche < MAX_VERSUCHE else U.Status.FEHLER
        u.fehler = str(e)[:2000]
        u.save(update_fields=["status", "fehler"])
        raise
    u.ergebnis = "\n".join(ergebnisse)
    u.pruefung = chat.gegenpruefen(u.ergebnis, [u.text])
    u.status, u.fehler, u.modell, u.dauer_s, u.fertig_am = U.Status.FERTIG, "", modell, round(dauer, 2), timezone.now()
    u.schritt = ""
    u.save(update_fields=["ergebnis", "pruefung", "status", "fehler", "modell", "dauer_s", "fertig_am", "schritt"])
    return u


def zu_lange_wartend() -> int:
    return U.objects.filter(status=U.Status.WARTET, erstellt_am__lt=timezone.now() - WARTEN_HOECHSTENS).update(
        status=U.Status.FEHLER, fertig_am=timezone.now(),
        fehler=f"Das KI-Modell war {int(WARTEN_HOECHSTENS.total_seconds() // 60)} Minuten lang nicht bereit. "
               "Bitte später erneut übersetzen.")


def aufraeumen(haengt_nach: dt.timedelta) -> int:
    U.objects.filter(status=U.Status.LAEUFT, lebenszeichen__lt=timezone.now() - haengt_nach).update(
        status=U.Status.WARTET)
    alt = timezone.now() - dt.timedelta(days=chat.aufbewahrung_tage())
    anzahl, _ = U.objects.filter(genutzt_am__lt=alt).exclude(status__in=[U.Status.WARTET, U.Status.LAEUFT]).delete()
    return anzahl
