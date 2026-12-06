"""Bestandsschutz (Plan „EPM neutral“, 06.12.2026, Stufe 0).

Der Echtbetrieb (DSKM und Regeneration Clinic) darf sich durch den Umbau zu einer neutralen Software nicht verändern.
Dieser Test hält fest, was die API je Firma heute liefert (Profil mit Firmen und Rechten, Briefkopf, Vorlagen,
Einstellungen) und vergleicht jeden Lauf mit ``bestandsschutz.json``.

- Neue Schlüssel in einer Antwort sind erlaubt (neue Funktionen), geänderte oder fehlende Werte nicht.
- Referenz neu schreiben nur, wenn eine Änderung am Bestand **gewollt** ist:
  ``EPM_BESTANDSSCHUTZ_SCHREIBEN=1 python manage.py test epm.test_bestandsschutz``
"""
import json
import os
from pathlib import Path

from accounts.models import Mitgliedschaft, Rolle
from epm.pruefhilfen import Grundlage, benutzer, echte_anmeldung, mit_zweitem_faktor
from stammdaten.models import Firma

REFERENZ = Path(__file__).with_name("bestandsschutz.json")
# Werte, die sich je Lauf ändern (Datenbank-IDs, Zeitstempel, Token)
FLUECHTIG = {"id", "pk", "csrf", "geaendert_am", "erstellt_am", "hochgeladen_am", "aktualisiert_am", "letzte_anmeldung",
             "startseite", "gueltig_bis", "version", "patient", "benutzer_id"}


def bereinigt(wert):
    if isinstance(wert, dict):
        return {k: bereinigt(v) for k, v in sorted(wert.items()) if k not in FLUECHTIG and not k.endswith("_am")}
    if isinstance(wert, list):
        return [bereinigt(v) for v in wert]
    return wert


def enthalten(soll, ist, pfad="") -> list[str]:
    """Abweichungen: jeder Wert aus ``soll`` muss in ``ist`` gleich sein; zusätzliche Schlüssel in ``ist`` sind erlaubt."""
    if isinstance(soll, dict):
        if not isinstance(ist, dict):
            return [f"{pfad}: Objekt erwartet, {type(ist).__name__} erhalten"]
        fehler = []
        for k, v in soll.items():
            if k not in ist:
                fehler.append(f"{pfad}.{k}: fehlt")
            else:
                fehler += enthalten(v, ist[k], f"{pfad}.{k}")
        return fehler
    if isinstance(soll, list):
        if not isinstance(ist, list) or len(soll) != len(ist):
            return [f"{pfad}: Liste {soll!r} erwartet, {ist!r} erhalten"]
        return [f for i, (s, w) in enumerate(zip(soll, ist)) for f in enthalten(s, w, f"{pfad}[{i}]")]
    return [] if soll == ist else [f"{pfad}: {soll!r} erwartet, {ist!r} erhalten"]


class Bestandsschutz(Grundlage):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.chef = benutzer("bestand.admin", Rolle.ADMIN)
        for firma in Firma.objects.exclude(kuerzel="dskm"):
            Mitgliedschaft.objects.create(benutzer=cls.chef, firma=firma, rolle=Rolle.ADMIN)

    def stand(self) -> dict:
        c = echte_anmeldung(self.chef, mit_zweitem_faktor(self.chef, 1)[0])
        ergebnis = {
            "firmen": list(Firma.objects.order_by("reihenfolge", "id").values(
                "kuerzel", "name", "kurzname", "absender", "altdaten", "reihenfolge", "aktiv")),
            "je_firma": {},
        }
        for kuerzel in [f["kuerzel"] for f in ergebnis["firmen"]]:
            r = c.post("/api/auth/firma/", {"firma": kuerzel}, format="json")
            self.assertEqual(r.status_code, 200, r.content)
            ich = r.json()["benutzer"]
            antworten = {"ich": ich}
            for name, url in (("briefkopf", "/api/briefkopf/"), ("vorlagen", "/api/vorlagen/"),
                              ("einstellungen", "/api/einstellungen/")):
                r = c.get(url)
                self.assertEqual(r.status_code, 200, f"{url}: {r.content[:300]}")
                antworten[name] = r.json()
            ergebnis["je_firma"][kuerzel] = bereinigt(antworten)
        return ergebnis

    def test_bestand_unveraendert(self):
        ist = json.loads(json.dumps(self.stand(), default=str))
        if os.environ.get("EPM_BESTANDSSCHUTZ_SCHREIBEN") == "1":
            REFERENZ.write_text(json.dumps(ist, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")
            self.skipTest(f"Referenz geschrieben: {REFERENZ}")
        soll = json.loads(REFERENZ.read_text(encoding="utf-8"))
        fehler = enthalten(soll, ist)
        if fehler:
            self.fail(f"Bestand verändert ({len(fehler)} Abweichungen):\n" + "\n".join(fehler[:40]))


class FirmenEigenschaften(Bestandsschutz):
    """Stufe 1: Die Oberfläche richtet sich nach Eigenschaften der Firma statt nach dem Kürzel. Für den Bestand müssen
    sie genau das bisherige Verhalten ergeben (vorher fest im Code: ``ich.firma === "rg"`` usw.)."""

    def test_bestand_eigenschaften(self):
        c = echte_anmeldung(self.chef, mit_zweitem_faktor(self.chef, 1)[0])
        erwartet = {
            "dskm": {"funktionen": [], "sprachen": ["de"], "thema": None, "logo": "stiftung", "hauptfirma": True},
            "rg": {"funktionen": ["faelle", "eingriffe", "dokumentreiter", "labor_aus_vorlagen"],
                   "sprachen": ["de", "en", "lv"], "thema": "salbei", "logo": "rgc", "hauptfirma": False},
        }
        for kuerzel, soll in erwartet.items():
            ich = c.post("/api/auth/firma/", {"firma": kuerzel}, format="json").json()["benutzer"]
            eintrag = next(f for f in ich["firmen"] if f["kuerzel"] == kuerzel)
            self.assertEqual({"funktionen": ich["funktionen"], "sprachen": ich["sprachen"],
                              "thema": ich["firma_darstellung"].get("thema"), "logo": eintrag["logo"],
                              "hauptfirma": eintrag["hauptfirma"]}, soll, kuerzel)
        self.assertEqual(list(Firma.objects.filter(hauptfirma=True).values_list("kuerzel", flat=True)), ["dskm"])

    def test_bestand_unveraendert(self):
        pass  # läuft in der Oberklasse


class BereicheAbschalten(Bestandsschutz):
    """Stufe 2: abgeschaltete Bereiche einer Firma – ihre Rechte entfallen (Menü und API zu), die anderen Firmen
    bleiben unberührt."""

    def test_bestand_unveraendert(self):
        pass  # läuft in der Oberklasse

    def test_abgeschaltet_nimmt_rechte(self):
        rg = Firma.objects.get(kuerzel="rg")
        rg.abgeschaltet = ["scans", "ki", "infusionen"]
        rg.save()
        c = echte_anmeldung(self.chef, mit_zweitem_faktor(self.chef, 1)[0])
        ich = c.post("/api/auth/firma/", {"firma": "rg"}, format="json").json()["benutzer"]
        self.assertEqual(ich["abgeschaltet"], ["scans", "ki", "infusionen"])
        for recht in ("scans_bearbeiten", "ki_ansehen", "plaene_freigeben"):
            self.assertNotIn(recht, ich["rechte"])
        self.assertEqual(c.get("/api/scans/").status_code, 403)
        ich = c.post("/api/auth/firma/", {"firma": "dskm"}, format="json").json()["benutzer"]
        self.assertEqual(ich["abgeschaltet"], [])
        self.assertIn("scans_bearbeiten", ich["rechte"])
