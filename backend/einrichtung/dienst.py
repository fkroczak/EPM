"""Ersteinrichtung: starten, Einrichtungscode, neutral machen, Schritte, abschließen (Plan „EPM neutral“, Stufe 2/3).

Ablauf einer neuen Installation:
1. ``installieren.sh`` startet EPM und ruft ``manage.py epm_einrichtung starten`` auf → ``starten()``: prüft, dass es
   keine echten Patienten gibt, macht die mitgelieferten Firmen DSKM/RGC zu **einer** neutralen Firma und gibt den
   Einrichtungscode aus (nur auf der Konsole).
2. Im Browser unter ``/einrichtung``: Code eingeben → ersten Admin anlegen → anmelden → die Schritte des Assistenten.
3. „Einrichtung abschließen“ → ``abschliessen()``; danach ist der Assistent gesperrt.
"""
import hashlib
import hmac
import secrets
from datetime import timedelta

from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from .models import Installation

CODE_GUELTIG = timedelta(hours=24)
# Schritte des Assistenten: Schlüssel → Titel (Reihenfolge = Ablauf)
SCHRITTE = {
    "admin": "Erster Admin",
    "firma": "Firmierung",
    "adresse": "Adresse und Kontakt",
    "design": "Logo und Farben",
    "vorlagen": "Dokumentvorlagen",
    "funktionen": "Funktionen",
    "regeln": "Praxisregeln",
    "server": "Server, Sicherung, Updates, KI",
    "benutzer": "Benutzer",
}
PRAXIS_KUERZEL = "praxis"


def echte_patienten() -> int:
    from patienten.models import Patient

    return Patient.objects.filter(ist_test=False).count()


def _hash(code: str) -> str:
    normal = "".join(ch for ch in code if ch.isdigit())
    return hashlib.sha256(f"epm-einrichtung:{normal}".encode()).hexdigest()


def neuer_code() -> str:
    """Neuer Einrichtungscode (12 Ziffern, 24 h gültig); gespeichert wird nur der Hash."""
    inst = Installation.aktuell()
    if not inst.offen:
        raise ValidationError("Die Einrichtung ist nicht gestartet oder schon abgeschlossen.")
    ziffern = f"{secrets.randbelow(10 ** 12):012d}"
    inst.code_hash = _hash(ziffern)
    inst.code_gueltig_bis = timezone.now() + CODE_GUELTIG
    inst.save()
    return f"{ziffern[:4]}-{ziffern[4:8]}-{ziffern[8:]}"


def code_pruefen(code: str) -> bool:
    inst = Installation.aktuell()
    if not (inst.offen and inst.code_hash and inst.code_gueltig_bis) or inst.code_gueltig_bis < timezone.now():
        return False
    return hmac.compare_digest(inst.code_hash, _hash(str(code or "")))


@transaction.atomic
def starten(erzwingen: bool = False) -> str:
    """Einrichtung einer neuen Installation beginnen; gibt den Einrichtungscode zurück. Auf einem Server mit echten
    Patienten (Bestand) nur mit ``erzwingen`` – und auch dann ohne die Firmen umzubauen."""
    inst = Installation.aktuell()
    if inst.abgeschlossen_am:
        raise ValidationError("Die Einrichtung ist bereits abgeschlossen. Änderungen gehen unter Administration.")
    bestand = echte_patienten()
    if bestand and not erzwingen:
        raise ValidationError(f"Auf diesem Server gibt es {bestand} echte Patienten – das ist keine neue Installation. "
                              "Der Einrichtungsassistent ist nur für neue Server gedacht.")
    if not inst.offen:
        inst.offen = True
        inst.gestartet_am = timezone.now()
        if not bestand:
            inst.neutral = True
        inst.save()
        if inst.neutral:
            neutral_machen()
    return neuer_code()


def neutral_machen():
    """Die mitgelieferten Firmen (DSKM als Hauptfirma, RGC) werden zu einer neutralen Firma „Meine Praxis“: ohne
    Logo, Farben, Sonderfunktionen, Sprachen und Briefkopf der Stiftung; weitere Firmen und ihre Vorlagen werden
    ausgeschaltet. Nur auf einer neuen Installation (``starten`` prüft das)."""
    from stammdaten.models import Absenderangaben, Einstellungen, Firma
    from vorlagen.models import EigenesSchreiben

    haupt = Firma.haupt()
    if haupt is None:
        haupt = Firma(hauptfirma=True, reihenfolge=1)
    if not Firma.objects.filter(kuerzel=PRAXIS_KUERZEL).exclude(pk=haupt.pk).exists():
        haupt.kuerzel = PRAXIS_KUERZEL
    haupt.name, haupt.kurzname = "Meine Praxis", "Praxis"
    haupt.absender, haupt.altdaten, haupt.aktiv = "", False, True
    haupt.funktionen, haupt.sprachen, haupt.abgeschaltet, haupt.darstellung = [], [], [], {}
    haupt.logo_mitgeliefert = ""
    haupt.save()
    weitere = Firma.objects.exclude(pk=haupt.pk)
    EigenesSchreiben.objects.filter(firma__in=weitere).update(aktiv=False)
    weitere.update(aktiv=False, hauptfirma=False)
    # Briefkopf: leer (der Assistent fragt Name und Anschrift ab); intern bleibt die Art „stiftung“ der Hauptfirma
    leer = {f: "" for f in ("name", "strasse", "plz", "ort", "telefon", "fax", "email", "internet", "fusszeile",
                            "vorstand", "bankverbindung")}
    for art in Einstellungen.Absender.values:
        Absenderangaben.objects.update_or_create(art=art, defaults=leer)
    e = Einstellungen.aktuell()
    e.import_ausgeblendet = True
    e.absender = Einstellungen.Absender.STIFTUNG
    e.save()
    startvorlagen_neutral()


def startvorlagen_neutral() -> int:
    """Schon angelegte, nie von einem Menschen veröffentlichte Startvorlagen durch neutrale Fassungen ersetzen (als
    neue Version – veröffentlichte Vorlagen sind unveränderlich). Gibt die Zahl der ersetzten Vorlagen zurück."""
    from vorlagen.models import Dokumentvorlage

    from . import neutral

    ersetzt = 0
    for v in Dokumentvorlage.objects.filter(status=Dokumentvorlage.Status.AKTIV, veroeffentlicht_von__isnull=True):
        bloecke = neutral.bloecke(v.bloecke)
        if bloecke == v.bloecke:
            continue
        entwurf = Dokumentvorlage.objects.create(art=v.art, firma=v.firma, status=Dokumentvorlage.Status.ENTWURF,
                                                 bloecke=bloecke, ausrichtung=v.ausrichtung,
                                                 notiz="Startvorlage nach Entwurf (neutral)")
        entwurf.veroeffentlichen(None)
        ersetzt += 1
    return ersetzt


def schritt_erledigt(schritt: str):
    if schritt not in SCHRITTE:
        raise ValidationError(f"Unbekannter Schritt: {schritt}.")
    inst = Installation.aktuell()
    if schritt not in inst.erledigt:
        inst.erledigt = [*inst.erledigt, schritt]
        inst.save()


def abschliessen():
    inst = Installation.aktuell()
    if not inst.offen:
        raise ValidationError("Die Einrichtung ist nicht gestartet oder schon abgeschlossen.")
    fehlend = [SCHRITTE[s] for s in ("admin", "firma", "adresse") if s not in inst.erledigt]
    if fehlend:
        raise ValidationError(f"Bitte zuerst erledigen: {', '.join(fehlend)}.")
    inst.offen = False
    inst.code_hash = ""
    inst.code_gueltig_bis = None
    inst.abgeschlossen_am = timezone.now()
    inst.save()


def status() -> dict:
    inst = Installation.aktuell()
    return {"offen": inst.offen, "neutral": inst.neutral, "erledigt": list(inst.erledigt),
            "schritte": [{"id": k, "titel": t} for k, t in SCHRITTE.items()],
            "abgeschlossen_am": inst.abgeschlossen_am}
