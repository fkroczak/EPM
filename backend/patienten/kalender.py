"""
Globaler Kalender (Menüpunkt „Kalender“, Wunsch 02.10.2026): alle Termine und Wiedervorlagen aller Patienten,
dazu berechnete Fälligkeiten – Kontakt fällig in zwei Stufen (Grenzwerte „Kontakt bald fällig“ und „Kontakt
überfällig“, S04) und Infusionsplan prüfen (Grenzwert „Infusionsplan gilt als alt nach“) – und die gesetzlichen
Feiertage.

Feiertage: bundesweit plus die des Bundeslands aus den Einstellungen (``Einstellungen.feiertage_land``, Standard
Nordrhein-Westfalen wie beim Sitz der Stiftung in Altenberge; im Einrichtungsassistenten wählbar). Feiertage, die nur
in Teilen eines Landes gelten (z. B. Mariä Himmelfahrt in Teilen Bayerns), sind nicht enthalten.
"""
from datetime import date, timedelta

from django.db.models import Max
from django.utils import timezone

from stammdaten.models import Einstellungen

FEIERTAGE_LAND = "NW"
BUNDESLAENDER = {
    "BW": "Baden-Württemberg", "BY": "Bayern", "BE": "Berlin", "BB": "Brandenburg", "HB": "Bremen", "HH": "Hamburg",
    "HE": "Hessen", "MV": "Mecklenburg-Vorpommern", "NI": "Niedersachsen", "NW": "Nordrhein-Westfalen",
    "RP": "Rheinland-Pfalz", "SL": "Saarland", "SN": "Sachsen", "ST": "Sachsen-Anhalt", "SH": "Schleswig-Holstein",
    "TH": "Thüringen",
}
MAX_TAGE = 400


def ostersonntag(jahr: int) -> date:
    """Gaußsche Osterformel (anonymer gregorianischer Algorithmus)."""
    a = jahr % 19
    b, c = divmod(jahr, 100)
    d, e = divmod(b, 4)
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    l_ = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l_) // 451
    monat, tag = divmod(h + l_ - 7 * m + 114, 31)
    return date(jahr, monat, tag + 1)


def feiertage(jahr: int, land: str | None = None) -> list[tuple[date, str]]:
    land = land or Einstellungen.aktuell().feiertage_land or FEIERTAGE_LAND
    ostern = ostersonntag(jahr)
    tage = [
        (date(jahr, 1, 1), "Neujahr"),
        (ostern - timedelta(days=2), "Karfreitag"),
        (ostern + timedelta(days=1), "Ostermontag"),
        (date(jahr, 5, 1), "Tag der Arbeit"),
        (ostern + timedelta(days=39), "Christi Himmelfahrt"),
        (ostern + timedelta(days=50), "Pfingstmontag"),
        (date(jahr, 10, 3), "Tag der Deutschen Einheit"),
        (date(jahr, 12, 25), "1. Weihnachtstag"),
        (date(jahr, 12, 26), "2. Weihnachtstag"),
    ]
    if land in ("NW", "BW", "BY", "HE", "RP", "SL"):
        tage.append((ostern + timedelta(days=60), "Fronleichnam"))
    if land in ("NW", "BW", "BY", "RP", "SL"):
        tage.append((date(jahr, 11, 1), "Allerheiligen"))
    if land in ("BW", "BY", "ST"):
        tage.append((date(jahr, 1, 6), "Heilige Drei Könige"))
    if land == "BE" or (land == "MV" and jahr >= 2023):
        tage.append((date(jahr, 3, 8), "Internationaler Frauentag"))
    if land == "SL":
        tage.append((date(jahr, 8, 15), "Mariä Himmelfahrt"))
    if land == "TH" and jahr >= 2019:
        tage.append((date(jahr, 9, 20), "Weltkindertag"))
    if land in ("BB", "MV", "SN", "ST", "TH") or (land in ("HB", "HH", "NI", "SH") and jahr >= 2018):
        tage.append((date(jahr, 10, 31), "Reformationstag"))
    if land == "SN":
        # Mittwoch vor dem 23. November
        tag = date(jahr, 11, 22)
        tage.append((tag - timedelta(days=(tag.weekday() - 2) % 7), "Buß- und Bettag"))
    return sorted(tage)


def feiertage_zwischen(von: date, bis: date):
    ergebnis = []
    land = Einstellungen.aktuell().feiertage_land or FEIERTAGE_LAND
    for jahr in range(von.year, bis.year + 1):
        ergebnis += [{"datum": d, "name": n} for d, n in feiertage(jahr, land) if von <= d <= bis]
    return ergebnis


def faelligkeiten(patienten, bis: date):
    """Berechnete Fälligkeiten bis ``bis`` (auch schon überfällige), je offener Akte höchstens eine je Art."""
    from infusionen.models import Infusionsplan

    from .models import Kontakt, ruhende_hinweise

    e = Einstellungen.aktuell()
    heute = timezone.localdate()
    offen = list(patienten.filter(abgeschlossen_am__isnull=True)
                 .only("id", "nachname", "vorname", "nummer", "ist_test", "angelegt_am"))
    ids = [p.id for p in offen]
    letzte = dict(Kontakt.objects.filter(patient_id__in=ids, storniert_am__isnull=True)
                  .values("patient_id").annotate(z=Max("zeitpunkt")).values_list("patient_id", "z"))
    # „Kein Infusionsplan nötig“ bestätigt: keine Erinnerung „Infusionsplan prüfen“
    plaene = dict(Infusionsplan.objects.filter(patient_id__in=ids, status=Infusionsplan.Status.AKTUELL,
                                               patient__kein_plan=False)
                  .values_list("patient_id", "gueltig_ab"))
    # Kontakt fällig in zwei Stufen (S04): je Akte ein Eintrag am Tag „bald fällig“ und einer am Tag „überfällig“
    stufen = (("bald", 30 * e.kontakt_bald_monate, "bald fällig"),
              ("ueberfaellig", 30 * e.kontakt_ueberfaellig_monate, "überfällig"))
    plan_tage = 30 * e.plan_alter_warnung_monate
    # weggeklickte Hinweise (F119/F142): „Kontakt fällig“ bzw. „Infusionsplan älter als …“ stummgeschaltet → keine Fälligkeit
    stumm = ruhende_hinweise(ids)
    ergebnis = []
    for p in offen:
        ruhig = stumm.get(p.id, set())
        basis = {"patient": p.id, "name": f"{p.nachname}, {p.vorname}", "nummer": p.nummer, "ist_test": p.ist_test}
        letzter = letzte.get(p.id)
        seit = timezone.localdate(letzter) if letzter else timezone.localdate(p.angelegt_am)
        for stufe, tage, wort in stufen:
            faellig = seit + timedelta(days=tage)
            if faellig <= bis and "kontakt" not in ruhig:
                ergebnis.append({**basis, "art": "kontakt", "stufe": stufe, "faellig_am": faellig, "seit": seit,
                                 "ueberfaellig": faellig < heute,
                                 "text": f"Kontakt {wort} – letzter Kontakt {seit:%d.%m.%Y}" if letzter
                                 else f"Kontakt {wort} – noch kein Kontakt erfasst"})
        gueltig_ab = plaene.get(p.id)
        if gueltig_ab and "plan" not in ruhig:
            faellig = gueltig_ab + timedelta(days=plan_tage)
            if faellig <= bis:
                ergebnis.append({**basis, "art": "plan", "faellig_am": faellig, "seit": gueltig_ab,
                                 "ueberfaellig": faellig < heute,
                                 "text": f"Infusionsplan prüfen – gültig seit {gueltig_ab:%d.%m.%Y}"})
    ergebnis.sort(key=lambda x: (x["faellig_am"], x["name"]))
    return ergebnis, {"kontakt_monate": e.kontakt_ueberfaellig_monate, "kontakt_bald_monate": e.kontakt_bald_monate,
                      "plan_monate": e.plan_alter_warnung_monate}
