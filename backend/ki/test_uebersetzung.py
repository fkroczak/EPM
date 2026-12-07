"""Freitext maschinell übersetzen (06.12.2026): nur RGC, nur lokales Modell, Zwischenspeicher, kein Inhalt im Audit."""
from pathlib import Path

from django.test import override_settings

from accounts.models import Mitgliedschaft, Rolle
from audit.models import SystemEreignis
from epm.pruefhilfen import Grundlage, benutzer, client_fuer, echte_anmeldung, mit_zweitem_faktor
from ki import uebersetzung
from ki.modell import Client
from ki.models import KiUebersetzung
from ki.testhilfen import KI_TMP, ModellServer
from stammdaten.models import Firma

TEXT = "Pacientam 3 dienas drudzis 38,5 °C, katetra vieta apsārtusi."


@override_settings(EPM_KI=Path(KI_TMP))
class UebersetzungTest(Grundlage):
    def rg_client(self):
        u = benutzer("lettin", Rolle.KEINE)
        Mitgliedschaft.objects.create(benutzer=u, firma=Firma.objects.get(kuerzel="rg"), rolle=Rolle.MITARBEITER)
        return echte_anmeldung(u, mit_zweitem_faktor(u, 1)[0])

    def test_nur_in_der_rgc(self):
        r = client_fuer(self.mitarbeiter).post("/api/ki/uebersetzungen/", {"ziel": "de", "texte": [TEXT]},
                                               format="json")
        self.assertEqual(r.status_code, 403, r.content)

    def test_nachschauen_anfordern_uebersetzen(self):
        c = self.rg_client()
        r = c.post("/api/ki/uebersetzungen/", {"ziel": "de", "texte": [TEXT]}, format="json")
        self.assertEqual(r.json()["ergebnisse"], [{"text": TEXT, "status": "keine"}])
        self.assertFalse(KiUebersetzung.objects.exists())  # nur nachschauen legt nichts an
        r = c.post("/api/ki/uebersetzungen/", {"ziel": "de", "texte": [TEXT, TEXT], "neu": True}, format="json")
        self.assertEqual([e["status"] for e in r.json()["ergebnisse"]], ["wartet", "wartet"])
        self.assertEqual(KiUebersetzung.objects.count(), 1)  # gleicher Text nur einmal
        e = SystemEreignis.objects.filter(details__aktion="uebersetzung_angefordert").last()
        self.assertNotIn("drudzis", str(e.details))
        antwort = "Patient seit 3 Tagen Fieber 38,5 °C, Kathetereintrittsstelle gerötet. Kontrolle am 12.12."
        with ModellServer(antwort) as s:
            u = uebersetzung.holen()
            uebersetzung.uebersetzen(u, Client(s.url))
        r = c.post("/api/ki/uebersetzungen/", {"ziel": "de", "texte": [TEXT]}, format="json")
        erg = r.json()["ergebnisse"][0]
        self.assertEqual(erg["status"], "fertig")
        self.assertIn("Fieber", erg["uebersetzung"])
        self.assertTrue(any("12" in w for w in erg["pruefung"]["neue_werte"]))  # Datum nicht im Original → markiert

    def test_einstellbar_je_bereich_und_sprache(self):
        from ki.models import KiEinstellung

        c = self.rg_client()
        e = KiEinstellung.laden()
        e.uebersetzung_lv = False
        e.uebersetzung_hilfe = False
        e.save()
        self.assertEqual(c.get("/api/auth/ich/").json()["uebersetzung"],
                         {"vorlagen": ["en"], "eintraege": ["de", "en"], "hilfe": []})
        r = c.post("/api/ki/uebersetzungen/", {"ziel": "lv", "texte": ["Fieber"], "neu": True}, format="json")
        self.assertEqual(r.status_code, 403, r.content)
        r = c.post("/api/ki/uebersetzungen/", {"ziel": "de", "texte": [TEXT], "neu": True, "bereich": "hilfe"},
                   format="json")
        self.assertEqual(r.status_code, 403, r.content)
        r = c.post("/api/ki/uebersetzungen/", {"ziel": "de", "texte": [TEXT], "neu": True}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        KiUebersetzung.objects.create(schluessel="x", ziel="lv", text="Fieber")
        self.assertEqual(uebersetzung.holen().ziel, "de")
        self.assertIsNone(uebersetzung.holen())  # der lettische Auftrag bleibt liegen
        e.uebersetzung_eintraege = False
        e.save()
        self.assertFalse(uebersetzung.wartet())

    def test_ohne_modell_fehler_und_neu_anfordern(self):
        c = self.rg_client()
        c.post("/api/ki/uebersetzungen/", {"ziel": "en", "texte": [TEXT], "neu": True}, format="json")
        uebersetzung.uebersetzen(uebersetzung.holen(), None)
        r = c.post("/api/ki/uebersetzungen/", {"ziel": "en", "texte": [TEXT]}, format="json")
        self.assertEqual(r.json()["ergebnisse"][0]["status"], "fehler")
        r = c.post("/api/ki/uebersetzungen/", {"ziel": "en", "texte": [TEXT], "neu": True}, format="json")
        self.assertEqual(r.json()["ergebnisse"][0]["status"], "wartet")

    def test_ungueltig(self):
        c = self.rg_client()
        url = "/api/ki/uebersetzungen/"
        self.assertEqual(c.post(url, {"ziel": "fr", "texte": ["x"]}, format="json").status_code, 400)
        self.assertEqual(c.post("/api/ki/uebersetzungen/", {"ziel": "de", "texte": "x"}, format="json").status_code, 400)
        lang = "a" * (uebersetzung.MAX_ZEICHEN + 1)
        self.assertEqual(c.post("/api/ki/uebersetzungen/", {"ziel": "de", "texte": [lang]}, format="json").status_code,
                         400)

    def test_ausgangssprache_von_hand_eigener_auftrag(self):
        c = self.rg_client()
        url = "/api/ki/uebersetzungen/"
        c.post(url, {"ziel": "de", "texte": [TEXT], "neu": True}, format="json")
        r = c.post(url, {"ziel": "de", "texte": [TEXT], "neu": True, "quelle": "cs"}, format="json")
        self.assertEqual(r.json()["ergebnisse"][0]["quelle"], "cs")
        self.assertEqual(r.json()["sprachen"]["pl"], "Polnisch")
        self.assertEqual(KiUebersetzung.objects.count(), 2)
        self.assertEqual(c.post(url, {"ziel": "de", "texte": [TEXT], "quelle": "xx"}, format="json").status_code, 400)

    def test_langer_text_in_abschnitten(self):
        text = "\n".join(f"Zeile {i} " + "vārds " * 60 for i in range(40))
        teile = uebersetzung.abschnitte(text)
        self.assertGreater(len(teile), 3)
        self.assertTrue(all(len(t) <= uebersetzung.ABSCHNITT_ZEICHEN for t in teile))
        self.assertEqual("\n".join(teile), text)
        self.assertEqual(uebersetzung.abschnitte("x" * 7000), ["x" * 3000, "x" * 3000, "x" * 1000])

    def test_automatisch_beim_anzeigen(self):
        c = self.rg_client()
        url = "/api/ki/uebersetzungen/"
        r = c.post(url, {"ziel": "de", "texte": [TEXT], "automatisch": True}, format="json")
        self.assertEqual(r.json()["ergebnisse"][0]["status"], "wartet")
        uebersetzung.uebersetzen(uebersetzung.holen(), None)  # ohne Modell: Fehler
        r = c.post(url, {"ziel": "de", "texte": [TEXT], "automatisch": True}, format="json")
        self.assertEqual(r.json()["ergebnisse"][0]["status"], "fehler")  # nicht bei jedem Anzeigen neu versuchen
        self.assertFalse(SystemEreignis.objects.filter(details__aktion="uebersetzung_angefordert").exists())
        lang = "a " * uebersetzung.AUTOMATISCH_BIS
        self.assertEqual(c.post(url, {"ziel": "de", "texte": [lang], "automatisch": True}, format="json").status_code,
                         400)
