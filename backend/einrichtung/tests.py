"""Ersteinrichtung (Plan „EPM neutral“, Stufe 2): neutral starten, Einrichtungscode, Bestandsschutz."""
import json

from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.test import TestCase

from patienten.models import Patient
from stammdaten.models import Absenderangaben, Einstellungen, Firma
from vorlagen.bloecke import STARTVORLAGEN
from vorlagen.models import Dokumentvorlage, EigenesSchreiben

from . import dienst, neutral
from .models import Installation


class NeutraleTexte(TestCase):
    def test_keine_spuren_der_stiftung(self):
        for art in Dokumentvorlage.Art.values:
            text = json.dumps(neutral.bloecke(STARTVORLAGEN[art]), ensure_ascii=False)
            self.assertIsNone(neutral.SPUREN.search(text), f"{art}: {neutral.SPUREN.search(text)}")

    def test_platzhalter_bleiben_gueltig(self):
        from vorlagen.bloecke import pruefe_bloecke

        for art in Dokumentvorlage.Art.values:
            self.assertEqual(pruefe_bloecke(art, neutral.bloecke(STARTVORLAGEN[art])), [], art)


class NeueInstallation(TestCase):
    def test_starten_macht_neutral(self):
        # schon angelegte Startvorlage mit Texten der Stiftung (z. B. durch die Musterdaten vor dem Start)
        alt = Dokumentvorlage.aktive("patientenaufnahme")
        self.assertIn("Stiftung", json.dumps(alt.bloecke, ensure_ascii=False))
        code = dienst.starten()
        inst = Installation.aktuell()
        self.assertTrue(inst.offen and inst.neutral)
        self.assertTrue(dienst.code_pruefen(code))
        self.assertFalse(dienst.code_pruefen("0000-0000-0000"))
        haupt = Firma.haupt()
        self.assertEqual((haupt.kuerzel, haupt.name, haupt.logo_mitgeliefert, haupt.funktionen, haupt.sprachen,
                          haupt.altdaten), ("praxis", "Meine Praxis", "", [], [], False))
        self.assertEqual(list(Firma.objects.filter(aktiv=True)), [haupt])
        self.assertFalse(EigenesSchreiben.objects.filter(aktiv=True, firma__isnull=False).exclude(firma=haupt).exists())
        self.assertEqual(Absenderangaben.aktuelle(haupt).name, "")
        self.assertTrue(Einstellungen.aktuell().import_ausgeblendet)
        # Startvorlagen: die schon angelegte als neue, neutrale Version; neue gleich neutral
        neu = Dokumentvorlage.aktive("patientenaufnahme")
        self.assertNotEqual(neu.pk, alt.pk)
        self.assertNotIn("Stiftung", json.dumps(neu.bloecke, ensure_ascii=False))
        self.assertNotIn("Masin", json.dumps(Dokumentvorlage.aktive("terminbestaetigung").bloecke, ensure_ascii=False))
        # Datenschutz-Vordrucke bleiben im Entwurfsmodus (nie von einem Menschen veröffentlicht)
        self.assertTrue(Dokumentvorlage.aktive("einwilligung").im_entwurfsmodus)

    def test_code_neu_und_abschliessen(self):
        erster = dienst.starten()
        zweiter = dienst.neuer_code()
        self.assertFalse(dienst.code_pruefen(erster))
        self.assertTrue(dienst.code_pruefen(zweiter))
        with self.assertRaises(ValidationError):
            dienst.abschliessen()  # Admin, Firmierung, Adresse fehlen
        for s in ("admin", "firma", "adresse"):
            dienst.schritt_erledigt(s)
        dienst.abschliessen()
        self.assertFalse(Installation.aktuell().offen)
        self.assertFalse(dienst.code_pruefen(zweiter))
        with self.assertRaises(ValidationError):
            dienst.starten()

    def test_befehl(self):
        from io import StringIO

        aus = StringIO()
        call_command("epm_einrichtung", "starten", "--adresse", "https://10.0.0.5", stdout=aus)
        self.assertIn("https://10.0.0.5/einrichtung", aus.getvalue())
        self.assertRegex(aus.getvalue(), r"\d{4}-\d{4}-\d{4}")


class Bestand(TestCase):
    """Auf einem Server mit echten Patienten (DSKM/RGC) startet der Assistent nicht und ändert nichts."""

    def test_mit_echten_patienten_abgelehnt(self):
        Patient.objects.create(nachname="Echt", vorname="Erna", geburtsdatum="1950-01-01")
        vorher = list(Firma.objects.order_by("id").values())
        with self.assertRaises(ValidationError):
            dienst.starten()
        self.assertFalse(Installation.aktuell().offen)
        self.assertEqual(list(Firma.objects.order_by("id").values()), vorher)

    def test_erzwingen_baut_firmen_nicht_um(self):
        Patient.objects.create(nachname="Echt", vorname="Erna", geburtsdatum="1950-01-01")
        vorher = list(Firma.objects.order_by("id").values())
        dienst.starten(erzwingen=True)
        inst = Installation.aktuell()
        self.assertTrue(inst.offen)
        self.assertFalse(inst.neutral)
        self.assertEqual(list(Firma.objects.order_by("id").values()), vorher)

    def test_ohne_start_nichts_offen(self):
        self.assertEqual((Installation.aktuell().offen, Installation.aktuell().neutral), (False, False))
        self.assertFalse(neutral.ist_neutral())


class Assistent(TestCase):
    """API unter /api/einrichtung/ (Stufe 3): Code → erster Admin → Schritte → abschließen."""

    def setUp(self):
        from django.core.cache import cache
        from rest_framework.test import APIClient

        cache.clear()
        self.code = dienst.starten()
        self.c = APIClient()

    def admin_anlegen(self):
        self.assertEqual(self.c.post("/api/einrichtung/code/", {"code": self.code}, format="json").status_code, 200)
        return self.c.post("/api/einrichtung/admin/", {"benutzername": "chefin", "vorname": "Clara", "nachname": "Chef",
                                                       "kennwort": "Ein-langes-Passwort-für-die-Praxis-7"}, format="json")

    def angemeldet(self):
        from accounts.models import User
        from epm.pruefhilfen import client_fuer

        self.admin_anlegen()
        return client_fuer(User.objects.get(username="chefin"))

    def test_status_oeffentlich(self):
        s = self.c.get("/api/einrichtung/status/").json()
        self.assertTrue(s["offen"])
        self.assertFalse(s["code_ok"])
        self.assertEqual(s["schritte"][0]["id"], "admin")

    def test_ohne_code_kein_admin(self):
        r = self.c.post("/api/einrichtung/admin/", {"benutzername": "x", "kennwort": "y"}, format="json")
        self.assertEqual(r.status_code, 403)
        self.assertEqual(self.c.post("/api/einrichtung/code/", {"code": "1111-2222-3333"}, format="json").status_code, 403)

    def test_erster_admin_nur_einmal(self):
        from accounts.models import Rolle, User

        self.assertEqual(self.admin_anlegen().status_code, 201)
        u = User.objects.get(username="chefin")
        self.assertEqual(u.rolle, Rolle.ADMIN)
        self.assertFalse(u.muss_kennwort_aendern)
        self.assertIn("admin", Installation.aktuell().erledigt)
        # Code ist in der Sitzung verbraucht; ein zweiter Admin über den Assistenten geht nicht
        self.c.post("/api/einrichtung/code/", {"code": self.code}, format="json")
        r = self.c.post("/api/einrichtung/admin/", {"benutzername": "zweit", "vorname": "Z", "nachname": "Z",
                                                    "kennwort": "Ein-langes-Passwort-für-die-Praxis-7"}, format="json")
        self.assertEqual(r.status_code, 409)

    def test_schwaches_kennwort(self):
        self.c.post("/api/einrichtung/code/", {"code": self.code}, format="json")
        r = self.c.post("/api/einrichtung/admin/", {"benutzername": "chefin", "vorname": "C", "nachname": "C",
                                                    "kennwort": "123"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("kennwort", r.json())

    def test_schritte_und_abschluss(self):
        c = self.angemeldet()
        self.assertEqual(c.post("/api/einrichtung/abschliessen/").status_code, 400)
        r = c.post("/api/einrichtung/firma/", {"name": "Praxis Dr. Muster", "kurzname": "Praxis Muster"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(Firma.haupt().name, "Praxis Dr. Muster")
        self.assertEqual(c.post("/api/einrichtung/adresse/", {"name": "Praxis Dr. Muster"}, format="json").status_code, 400)
        r = c.post("/api/einrichtung/adresse/", {"name": "Praxis Dr. Muster", "strasse": "Hauptstr. 1", "plz": "12345",
                                                 "ort": "Musterstadt", "telefon": "0123 4567"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(Absenderangaben.aktuelle(Firma.haupt()).ort, "Musterstadt")
        self.assertEqual(c.post("/api/einrichtung/design/", {"farben": {"akzent": "rot"}}, format="json").status_code, 400)
        c.post("/api/einrichtung/design/", {"farben": {"akzent": "#336699"}}, format="json")
        self.assertEqual(Firma.haupt().darstellung["farben"], {"akzent": "#336699"})
        self.assertEqual(c.post("/api/einrichtung/funktionen/", {"an": ["gibtsnicht"]}, format="json").status_code, 400)
        c.post("/api/einrichtung/funktionen/", {"an": ["faelle"], "aus": ["infusionen", "bia"], "sprachen": ["de", "en"]},
               format="json")
        f = Firma.haupt()
        self.assertEqual((f.funktionen, f.abgeschaltet, f.sprachen), (["faelle"], ["infusionen", "bia"], ["de", "en"]))
        self.assertEqual(c.post("/api/einrichtung/regeln/", {"feiertage_land": "XX"}, format="json").status_code, 400)
        c.post("/api/einrichtung/regeln/", {"feiertage_land": "BY", "aufbewahrung_jahre": 12}, format="json")
        self.assertEqual(Einstellungen.aktuell().feiertage_land, "BY")
        d = c.get("/api/einrichtung/daten/").json()
        self.assertEqual(d["firma"]["name"], "Praxis Dr. Muster")
        self.assertEqual(d["regeln"]["aufbewahrung_jahre"], 12)
        r = c.post("/api/einrichtung/abschliessen/")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertFalse(Installation.aktuell().offen)
        self.assertEqual(c.post("/api/einrichtung/firma/", {"name": "X", "kurzname": "X"}, format="json").status_code, 403)
        self.assertEqual(self.c.get("/api/einrichtung/status/").json(), {"offen": False})

    def test_nur_admin(self):
        from accounts.models import Rolle
        from epm.pruefhilfen import benutzer, client_fuer

        c = client_fuer(benutzer("mia", Rolle.MITARBEITER))
        self.assertEqual(c.get("/api/einrichtung/daten/").status_code, 403)
