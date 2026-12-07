"""Vorlagen in Englisch und Lettisch (Dreisprachigkeit der RGC, 06.12.2026): feste Texte aus den gespeicherten
Übersetzungen, Rückfall Deutsch, Platzhalter unverändert, Korrektur von Hand, KI-Dienst."""
from datetime import date
from types import SimpleNamespace

from accounts.models import Mitgliedschaft, Rolle
from epm.firma import setze_aktive_firma, zuruecksetzen
from epm.pruefhilfen import Grundlage, echte_anmeldung, mit_zweitem_faktor
from patienten.models import Patient, PatientFirma
from stammdaten.models import Firma

from . import sprachen
from .felder import Kontext
from .models import Dokumentvorlage, Vorlagentext
from .pdf import erzeuge_aus_vorlage
from .tests import kompakt, pdf_text

V = Vorlagentext
BLOECKE = [
    {"typ": "titel", "id": "t", "bezeichnung": "Titel", "text": "Einwilligung", "zusatz": "{{Patient.Name}}"},
    {"typ": "text", "id": "a", "bezeichnung": "Hinweis", "optionen": {"ueberschrift": True},
     "text": "Bitte lesen Sie {{Patient.Anrede}} dieses Blatt."},
    {"typ": "datenfelder", "id": "d", "bezeichnung": "Daten", "felder": [{"label": "Geburtsdatum", "wert": "{{Patient.Geburtsdatum}}"}]},
    {"typ": "fusszeile", "id": "f", "bezeichnung": "Fußzeile", "text": "{{Absender.Name}}", "rechts": "{Seite}/{Seiten}"},
]


def fertig(text, sprache, ergebnis):
    V.objects.update_or_create(schluessel=sprachen.schluessel(text, sprache),
                               defaults={"sprache": sprache, "text": text, "ergebnis": ergebnis, "status": "fertig"})


class Antwort(SimpleNamespace):
    pass


class FalscherClient:
    def __init__(self, text):
        self.text = text

    def chat(self, system, text, **_):
        assert "Platzhalter" in system
        return Antwort(text=self.text, dauer_s=0.1, modell="test")


class SprachenTest(Grundlage):
    def setUp(self):
        V.objects.all().delete()  # ohne die von der Datenmigration vorgemerkten Texte

    def test_feste_texte_ohne_reine_platzhalter(self):
        self.assertEqual(sprachen.texte(BLOECKE), ["Einwilligung", "Hinweis", "Bitte lesen Sie {{Patient.Anrede}} dieses Blatt.",
                                                   "Geburtsdatum"])
        self.assertFalse(sprachen.zweisprachig(BLOECKE))
        self.assertTrue(sprachen.zweisprachig([{"typ": "text", "text": "Name · Vārds"}]))

    def test_rueckfall_deutsch_und_vormerken(self):
        neu, uebersetzt, fehlend = sprachen.uebersetze_bloecke(BLOECKE, "lv")
        self.assertFalse(uebersetzt)
        self.assertEqual(fehlend, 4)
        self.assertEqual(neu[0]["text"], "Einwilligung")
        self.assertEqual(V.objects.filter(sprache="lv", status="wartet").count(), 4)
        fertig("Einwilligung", "lv", "Piekrišana")
        neu, uebersetzt, fehlend = sprachen.uebersetze_bloecke(BLOECKE, "lv")
        self.assertEqual((neu[0]["text"], uebersetzt, fehlend), ("Piekrišana", True, 3))
        self.assertEqual(BLOECKE[0]["text"], "Einwilligung")  # Vorlage selbst unverändert
        self.assertEqual(sprachen.uebersetze_bloecke(BLOECKE, "de"), (BLOECKE, False, 0))

    def test_einstellbar_nur_englisch_oder_aus(self):
        from ki.models import KiEinstellung

        fertig("Einwilligung", "lv", "Piekrišana")
        fertig("Einwilligung", "en", "Consent")
        e = KiEinstellung.laden()
        e.uebersetzung_lv = False
        e.save()
        self.assertEqual(sprachen.aktiv(), ("en",))
        self.assertEqual(sprachen.uebersetze_bloecke(BLOECKE, "lv"), (BLOECKE, False, 0))  # deutsch, nichts vorgemerkt
        self.assertFalse(V.objects.filter(sprache="lv", status="wartet").exists())
        self.assertEqual(sprachen.uebersetze_bloecke(BLOECKE, "en")[0][0]["text"], "Consent")
        V.objects.create(schluessel=sprachen.schluessel("Hinweis", "lv"), sprache="lv", text="Hinweis")
        self.assertTrue(all(v.sprache == "en" for v in iter(sprachen.holen, None)))  # lettische bleiben liegen
        e.uebersetzung_vorlagen = False
        e.save()
        self.assertEqual(sprachen.aktiv(), ())
        self.assertEqual(sprachen.uebersetze_bloecke(BLOECKE, "en"), (BLOECKE, False, 0))
        self.assertEqual(sprachen.vorbereiten(BLOECKE), 0)
        self.assertIsNone(sprachen.holen())

    def test_zweisprachige_vorlage_bleibt_im_lettischen(self):
        b = [{"typ": "text", "id": "x", "text": "Name · Vārds"}]
        self.assertEqual(sprachen.uebersetze_bloecke(b, "lv"), (b, False, 0))
        self.assertEqual(sprachen.vorbereiten(b), 1)  # nur Englisch
        self.assertFalse(V.objects.filter(sprache="lv", text="Name · Vārds").exists())

    def test_von_hand_prueft_platzhalter(self):
        t = "Bitte lesen Sie {{Patient.Anrede}} dieses Blatt."
        with self.assertRaises(ValueError):
            sprachen.von_hand(t, "en", "Please read this sheet.", self.admin)
        v = sprachen.von_hand(t, "en", "Please read this sheet, {{Patient.Anrede}}.", self.admin)
        self.assertEqual((v.status, v.von_hand), ("fertig", True))
        v = sprachen.von_hand(t, "en", "", self.admin)  # leer = wieder von der KI
        self.assertEqual((v.status, v.von_hand), ("wartet", False))

    def test_ki_dienst(self):
        sprachen.anfordern(["Bitte {{Patient.Name}} eintragen."], "en")
        v = sprachen.holen()
        self.assertEqual(v.status, "laeuft")
        sprachen.uebersetzen(v, FalscherClient("Please enter."))
        v.refresh_from_db()
        self.assertEqual(v.status, "fehler")  # Platzhalter fehlt
        sprachen.anfordern([v.text], "en", neu=True)
        v = sprachen.holen()
        sprachen.uebersetzen(v, FalscherClient("„Please enter {{Patient.Name}}.“"))
        v.refresh_from_db()
        self.assertEqual((v.status, v.ergebnis), ("fertig", "Please enter {{Patient.Name}}."))
        self.assertIsNone(sprachen.holen())


class SprachenPdfTest(Grundlage):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.rg = Firma.objects.get(kuerzel="rg")
        Mitgliedschaft.objects.create(benutzer=cls.admin, firma=cls.rg, rolle=Rolle.ADMIN)

    def test_rgc_vorlagen_vorgemerkt(self):
        # Datenmigration 0017: die festen Texte der aktiven Vorlagen der RGC warten auf die KI
        self.assertTrue(V.objects.filter(sprache="en").exists())
        self.assertTrue(V.objects.filter(sprache="lv").exists())

    def test_pdf_in_englisch(self):
        token = setze_aktive_firma(self.rg)
        try:
            p = Patient.objects.create(nachname="Bērziņa", vorname="Ilze", geschlecht="w", nummer=4711,
                                       geburtsdatum=date(1970, 5, 3))
            PatientFirma.objects.filter(patient=p).update(firma=self.rg)
            bloecke = Dokumentvorlage.aktive("eigen-rgc-a01").bloecke
            titel = next(b["text"] for b in bloecke if b["typ"] == "titel")
            fertig(titel, "en", "Basic laboratory request")
            pdf, _ = erzeuge_aus_vorlage("eigen-rgc-a01", Kontext(patient=p), titel="Basislabor", sprache="en")
            text = kompakt(pdf_text(pdf))
            self.assertIn("Basiclaboratory", text)
            self.assertIn(kompakt("Bērziņa, Ilze"), text)  # Daten bleiben
            self.assertIn(kompakt("Retikulozyten"), text)  # noch nicht übersetzt: wie in der Vorlage
            self.assertIn(kompakt(sprachen.HINWEIS["en"]), text)
            # die Vorlage ist schon Lettisch/Deutsch: im Lettischen bleibt sie, wie sie ist (ohne Hinweis)
            pdf, _ = erzeuge_aus_vorlage("eigen-rgc-a01", Kontext(patient=p), titel="Basislabor", sprache="lv")
            text = kompakt(pdf_text(pdf))
            self.assertNotIn(kompakt("Basic laboratory request"), text)
            self.assertNotIn(kompakt(sprachen.HINWEIS["lv"]), text)
        finally:
            zuruecksetzen(token)

    def test_api(self):
        c = echte_anmeldung(self.admin, mit_zweitem_faktor(self.admin, 1)[0])
        self.assertEqual(c.post("/api/auth/firma/", {"firma": "rg"}, format="json").status_code, 200)
        r = c.get("/api/vorlagen/eigen-rgc-f07/uebersetzungen/").json()
        self.assertTrue(r["zweisprachig"])
        self.assertEqual(r["texte"][0]["lv"]["status"], "zweisprachig")
        r = c.get("/api/vorlagen/eigen-rgc-f01/uebersetzungen/").json()
        self.assertFalse(r["zweisprachig"])
        text = r["texte"][0]["text"]
        r = c.post("/api/vorlagen/eigen-rgc-f01/uebersetzungen/", {"text": text, "sprache": "en", "uebersetzung": "Lab request"},
                   format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["texte"][0]["en"], {"status": "fertig", "uebersetzung": "Lab request", "von_hand": True, "fehler": ""})
        self.assertEqual(r.json()["stand"]["en"]["fertig"], 1)
        r = c.post("/api/vorlagen/eigen-rgc-f01/uebersetzungen/", {"text": "gibt es nicht", "sprache": "en", "uebersetzung": "x"},
                   format="json")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(c.post("/api/vorlagen/eigen-rgc-f01/uebersetzungen/", {"anfordern": True}, format="json").status_code, 200)
