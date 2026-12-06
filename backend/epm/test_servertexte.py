"""Jeder Text, den das Backend in die Oberfläche schickt, hat im Wörterbuch Englisch und Lettisch (06.12.2026)."""
from unittest import SkipTest, TestCase

from . import servertexte


class ServertexteTest(TestCase):
    def test_alle_im_woerterbuch(self):
        if not servertexte.WOERTERBUCH.exists():
            raise SkipTest("Wörterbuch der Oberfläche nicht im Checkout")
        self.assertGreater(len(servertexte.sammeln()), 300)
        fehlend = servertexte.fehlend()
        self.assertEqual(fehlend, [], f"{len(fehlend)} Texte des Backends ohne Englisch/Lettisch in "
                                      "frontend/src/lib/uebersetzungen.ts (epm/servertexte.py)")

    def test_muster_aus_f_strings(self):
        import ast

        self.assertEqual(servertexte._text(ast.parse('f"Bitte {a} bis {b} eingeben."').body[0].value),
                         "Bitte {0} bis {1} eingeben.")
        self.assertFalse(servertexte.ist_text("akten_bearbeiten"))
        self.assertFalse(servertexte.ist_text("{{Patient.Name}}"))
        self.assertTrue(servertexte.ist_text("Patient nicht gefunden."))
