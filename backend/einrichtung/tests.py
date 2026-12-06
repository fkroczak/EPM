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
