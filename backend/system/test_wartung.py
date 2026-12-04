"""
Automatische Wartung (04.12.2026): nachts alle Ubuntu-Updates samt Docker, bei Bedarf Neustart, alte Pakete zurückspielen,
wenn EPM danach nicht läuft – Ablauf im Systemagenten gegen nachgebildete Befehle, Einstellungen, Freigeben, Übernahme
ins Audit-Log und als Hinweis an alle Benutzer.
"""
import contextlib
import io
import json
import os
import shutil
import tempfile
import time
from datetime import datetime
from pathlib import Path
from unittest import mock

from django.test import SimpleTestCase
from django.utils import timezone

from audit.models import SystemEreignis
from epm.pruefhilfen import KENNWORT, client_fuer

from . import host
from .models import Systemhinweis
from .test_heilung import GUT
from .test_verwaltung import agent_modul
from .tests import Systemverzeichnis

PLAN = ("Inst docker-ce [5:27.3.1-1~ubuntu.24.04~noble] (5:27.4.0-1~ubuntu.24.04~noble Docker CE:noble [amd64])\n"
        "Inst openssl [3.0.13-0ubuntu3.4] (3.0.13-0ubuntu3.5 Ubuntu:24.04/noble-updates, noble-security [amd64])\n"
        "Inst linux-image-6.8.0-50-generic (6.8.0-50.51 Ubuntu:24.04/noble-updates [amd64])\n")

ALT_ID, NEU_ID, REG_ALT = "sha256:" + "a" * 64, "sha256:" + "b" * 64, "sha256:" + "c" * 64


class FalscherServer:
    """apt-get, dpkg-repack, dpkg, apt-mark, systemctl, docker compose – mit Zustand der Container."""

    def __init__(self, basis):
        self.basis = basis
        self.gesund = True
        self.nach_upgrade_gesund = True      # nach full-upgrade
        self.nach_zurueck_gesund = True      # nach dpkg -i
        self.plan = PLAN
        self.repack_fehlt = []
        self.neustart_noetig = False
        self.aufrufe = []
        # Container-Images aus der Registry: None = compose config liefert nichts (ältere Tests)
        self.registry = None                 # {image: id nach docker pull}
        self.ids = {}                        # image -> aktuelle ID
        self.labels = {}                     # ID -> Label epm.basis (Stand der Registry, über den gebaut wurde)
        self.apk = {}                        # ID -> installierte Alpine-Pakete
        self.apk_registry = "busybox-1.37.0-r31\nlibssl3-3.5.9-r0\n"
        self.apk_neu = "busybox-1.37.0-r32\nlibssl3-3.5.10-r0\n"     # nach apk upgrade
        self.gebaut = 0
        self.neues_image_gesund = True       # EPM mit dem neuen Image gesund?

    def __call__(self, args, cwd=None, **kw):
        args = list(args)
        self.aufrufe.append(args)
        if args[:2] == ["docker", "compose"] and "ps" in args:
            zustand = "healthy" if self.gesund else "unhealthy"
            return 0, json.dumps([{"Service": d, "Name": f"epm-{d}-1", "State": "running", "Health": zustand,
                                   "Image": f"epm-{d}:{GUT}", "Status": "Up"} for d in ("db", "backend", "ocr", "web")])
        if args[:2] == ["docker", "compose"] and "config" in args:
            if self.registry is None:
                return 0, ""
            return 0, json.dumps({"services": {"db": {"image": "postgres:18-alpine"}, "backend": {"image": f"epm-backend:{GUT}"},
                                               "web": {"image": f"epm-web:{GUT}"}}})
        if args[:3] == ["docker", "image", "inspect"]:
            if args[-1] not in self.ids:
                return 1, "No such image"
            kennung = self.ids[args[-1]]
            return 0, (self.labels.get(kennung, "") if "epm.basis" in args[4] else kennung) + "\n"
        if args[:2] == ["docker", "pull"]:
            self.ids[args[-1]] = self.registry[args[-1]]
            self.apk.setdefault(self.registry[args[-1]], self.apk_registry)
            return 0, ""
        if args[:2] == ["docker", "run"] and "apk" in args:
            kennung = self.ids.get(args[args.index("apk") + 1], "")
            return (0, "apk-tools 2.14\n") if args[-1] == "--version" else (0, self.apk.get(kennung, ""))
        if args[:2] == ["docker", "build"]:
            self.gebaut += 1
            kennung = "sha256:" + f"{self.gebaut:064x}"
            self.labels[kennung] = args[args.index("--label") + 1].split("=", 1)[1]
            self.apk[kennung] = self.apk_neu
            self.ids[args[args.index("-t") + 1]] = kennung
            return 0, ""
        if args[:2] == ["docker", "tag"]:
            self.ids[args[3]] = self.ids.get(args[2], args[2])
            return 0, ""
        if args[:2] == ["docker", "compose"] and "up" in args and "db" in args:
            self.gesund = self.neues_image_gesund or self.ids["postgres:18-alpine"] == ALT_ID
            return 0, ""
        if args[:2] == ["apt-get", "-s"]:
            return 0, self.plan
        if args[:3] == ["apt-get", "-y", "-q"] and args[-1] == "full-upgrade":
            self.gesund = self.nach_upgrade_gesund
            if self.neustart_noetig:
                (self.basis / "reboot-required").write_text("*** System restart required ***\n")
            return 0, "Setting up openssl ...\n"
        if args[0] == "dpkg-repack":
            for name in args[1:]:
                if name not in self.repack_fehlt:
                    Path(cwd, f"{name}_alt_amd64.deb").write_bytes(b"deb")
            return (1 if self.repack_fehlt else 0), ""
        if args[:2] == ["dpkg", "-i"]:
            self.gesund = self.nach_zurueck_gesund
            return 0, ""
        return 0, ""

    def befehle(self, *teil):
        return [" ".join(a) for a in self.aufrufe if all(t in a for t in teil)]


class AgentWartung(SimpleTestCase):
    def setUp(self):
        self.stdout = contextlib.redirect_stdout(io.StringIO())
        self.stdout.__enter__()
        self.modul = agent_modul()
        self.basis = Path(tempfile.mkdtemp(prefix="epm-wartung-"))
        (self.basis / "system").mkdir()
        (self.basis / ".env").write_text(f"COMPOSE_FILE=compose.yaml\nEPM_VERSION={GUT}\n")
        self.server = FalscherServer(self.basis)
        self.a = self.agent()
        self.which = mock.patch.object(self.modul.shutil, "which", return_value="/usr/bin/dpkg-repack")
        self.which.start()

    def tearDown(self):
        self.which.stop()
        self.stdout.__exit__(None, None, None)
        shutil.rmtree(self.basis, ignore_errors=True)

    def agent(self, trocken=False):
        a = self.modul.Agent(str(self.basis), trocken=trocken)
        a.befehl = self.server
        a.etc = str(self.basis / "etc")
        a.systemd = str(self.basis / "systemd")
        a.wartung_ordner = str(self.basis / "wartung")
        a.neustart_datei = str(self.basis / "reboot-required")
        a.wartung_gesund_s, a.wartung_takt = 0, 0
        a.sichern = lambda zeile, **kw: 0
        a.sicherungen = lambda: [{"stempel": "2026-12-04_0330"}]
        return a

    def neustart_vor(self, sekunden=600):
        """Der Neustart der Wartung wurde vor ``sekunden`` angestoßen (in Wirklichkeit vergeht bis zum Booten Zeit)."""
        stand = self.a.wartung_stand()
        stand["laeufe"][0]["neustart_am"] = datetime.fromtimestamp(time.time() - sekunden).astimezone().isoformat()
        self.a.wartung_speichern(stand)

    def lauf(self, **kw):
        ausgabe = []
        rc, text = self.a.wartung(ausgabe.append, **kw)
        return rc, text, self.a.wartung_stand(), "".join(ausgabe)

    def test_erfolgreich_ohne_neustart(self):
        rc, text, stand, aus = self.lauf()
        self.assertEqual((rc, text), (0, "3 Pakete aktualisiert, EPM läuft."))
        l = stand["laeufe"][0]
        self.assertEqual((l["ergebnis"], l["neustart"], l["sicherung"], stand["phase"]), ("ok", False, "2026-12-04_0330", None))
        self.assertEqual([p["name"] for p in l["pakete"]], ["docker-ce", "openssl", "linux-image-6.8.0-50-generic"])
        # nur installierte Pakete werden gesichert (der neue Kernel hat keinen alten Stand)
        self.assertEqual(self.server.befehle("dpkg-repack"), ["dpkg-repack docker-ce openssl"])
        self.assertEqual(len(self.server.befehle("full-upgrade", "-y")), 1)
        self.assertEqual(self.server.befehle("systemctl", "epm.service"), ["systemctl start epm.service"])
        self.assertEqual(len(self.server.befehle("autoremove")), 1)
        self.assertEqual(self.server.befehle("dpkg", "-i"), [])
        self.assertIn("docker-ce 5:27.3.1-1~ubuntu.24.04~noble → 5:27.4.0-1~ubuntu.24.04~noble", l["auszug"])

    def test_nichts_zu_tun(self):
        self.server.plan = "0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\n"
        rc, text, stand, _ = self.lauf()
        self.assertEqual((rc, stand["laeufe"][0]["ergebnis"]), (0, "nichts"))
        self.assertEqual(self.server.befehle("full-upgrade", "-y") + self.server.befehle("dpkg-repack"), [])

    def test_epm_laeuft_nicht_alte_pakete_zurueck(self):
        self.server.nach_upgrade_gesund = False
        rc, text, stand, aus = self.lauf()
        l = stand["laeufe"][0]
        self.assertEqual((rc, l["ergebnis"], l["zurueckgespielt"]), (1, "zurueckgesetzt", True))
        self.assertIn("EPM läuft nach den Updates nicht", text)
        debs = self.server.befehle("dpkg", "-i")[0]
        self.assertIn("docker-ce_alt_amd64.deb", debs)
        self.assertIn("openssl_alt_amd64.deb", debs)
        self.assertEqual(self.server.befehle("apt-mark"), ["apt-mark hold docker-ce openssl"])
        self.assertEqual([(g["name"], g["version"]) for g in stand["gesperrt"]],
                         [("docker-ce", "5:27.3.1-1~ubuntu.24.04~noble"), ("openssl", "3.0.13-0ubuntu3.4")])
        self.assertEqual(self.server.befehle("autoremove"), [])
        # Freigeben
        z = []
        self.assertEqual(self.a.wartung_freigeben(z.append, simuliert=True)[0], 0)
        self.assertEqual(self.server.befehle("unhold"), [])
        self.assertEqual(self.a.wartung_freigeben(z.append), (0, "2 Pakete freigegeben – die nächste Wartung versucht sie erneut."))
        self.assertEqual(self.server.befehle("unhold"), ["apt-mark unhold docker-ce openssl"])
        self.assertEqual(self.a.wartung_stand()["gesperrt"], [])

    def test_zurueckspielen_hilft_nicht_dann_neustart_und_ende(self):
        self.server.nach_upgrade_gesund = self.server.nach_zurueck_gesund = False
        rc, text, stand, _ = self.lauf()
        self.assertEqual((stand["phase"], stand["laeufe"][0]["zurueck_neustart"]), ("neustart", True))
        self.assertEqual(self.server.befehle("reboot"), ["systemctl reboot"])
        # nach dem Neustart läuft EPM immer noch nicht: Ende mit Fehler, kein weiterer Neustart
        self.server.aufrufe.clear()
        self.neustart_vor()
        self.a.laufzeit_s = lambda: 60.0
        rc, text, stand, _ = self.lauf()
        self.assertEqual((rc, stand["phase"], stand["laeufe"][0]["ergebnis"]), (1, None, "fehler"))
        self.assertEqual(self.server.befehle("reboot"), [])

    def test_vorher_schon_kaputt_kein_zurueckspielen(self):
        self.server.gesund = self.server.nach_upgrade_gesund = False
        rc, text, stand, aus = self.lauf()
        self.assertEqual((rc, stand["laeufe"][0]["ergebnis"]), (0, "ok"))
        self.assertEqual(self.server.befehle("dpkg", "-i"), [])
        self.assertIn("EPM lief schon vor der Wartung nicht", aus)

    def test_ohne_rueckweg_nichts_installieren(self):
        self.server.repack_fehlt = ["openssl"]
        rc, text, stand, _ = self.lauf()
        self.assertEqual((rc, stand["laeufe"][0]["ergebnis"]), (1, "fehler"))
        self.assertIn("Alte Stände nicht gesichert: openssl", text)
        self.assertEqual(self.server.befehle("full-upgrade", "-y"), [])

    def test_sicherung_fehlgeschlagen_nichts_veraendert(self):
        self.a.sichern = lambda zeile, **kw: 1
        rc, text, stand, _ = self.lauf()
        self.assertEqual((rc, stand["laeufe"][0]["ergebnis"]), (1, "fehler"))
        self.assertEqual(self.server.befehle("full-upgrade", "-y") + self.server.befehle("dpkg-repack"), [])

    def test_neustart_und_pruefung_danach(self):
        self.server.neustart_noetig = True
        rc, text, stand, _ = self.lauf()
        self.assertEqual((stand["phase"], stand["laeufe"][0]["neustart"]), ("neustart", True))
        self.assertEqual(self.server.befehle("reboot"), ["systemctl reboot"])
        self.assertEqual(self.server.befehle("autoremove"), [])
        self.neustart_vor()
        # Status-Lauf: vor dem Booten nichts; nach dem Booten (und 2 Minuten Laufzeit) die Prüfung anstoßen
        self.server.aufrufe.clear()
        self.a.wartung_waechter(laufzeit=10 ** 6)
        self.assertEqual(self.server.befehle("epm-wartung.service"), [])
        self.a.wartung_waechter(laufzeit=150)
        self.assertEqual(self.server.befehle("epm-wartung.service"), ["systemctl start --no-block epm-wartung.service"])
        # noch nicht neu gestartet: warten
        self.a.laufzeit_s = lambda: 10.0 ** 6
        self.assertEqual(self.lauf()[1], "Neustart der Wartung steht noch aus.")
        # gebootet, EPM läuft
        self.a.laufzeit_s = lambda: 150.0
        rc, text, stand, _ = self.lauf()
        self.assertEqual((rc, text, stand["phase"]), (0, "3 Pakete aktualisiert, neu gestartet – EPM läuft.", None))
        self.assertEqual(len(self.server.befehle("autoremove")), 1)

    def test_nach_neustart_kaputt_zurueckspielen(self):
        self.server.neustart_noetig = True
        self.lauf()
        self.neustart_vor()
        self.server.gesund = False
        self.a.laufzeit_s = lambda: 150.0
        rc, text, stand, _ = self.lauf()
        self.assertEqual((rc, stand["laeufe"][0]["ergebnis"]), (1, "zurueckgesetzt"))
        self.assertEqual(len(self.server.befehle("dpkg", "-i")), 1)
        self.assertEqual(len(stand["gesperrt"]), 2)

    def test_neustart_aus(self):
        self.server.neustart_noetig = True
        z = []
        self.a.wartung_einstellen({"an": True, "uhrzeit": "04:15", "tage": "werktags", "neustart": False}, z.append)
        rc, text, stand, _ = self.lauf()
        self.assertEqual((stand["phase"], stand["laeufe"][0]["ergebnis"]), (None, "ok"))
        self.assertIn("automatischer Neustart ist aus", text)
        self.assertEqual(self.server.befehle("reboot"), [])

    def test_ausgeschaltet_und_epm_update(self):
        z = []
        self.a.wartung_einstellen({"an": False, "uhrzeit": "03:30", "tage": "taeglich", "neustart": True}, z.append)
        self.assertEqual(self.lauf()[1], "Automatische Wartung ist ausgeschaltet.")
        self.assertEqual(self.lauf(manuell=True)[2]["laeufe"][0]["art"], "von_hand")   # von Hand trotzdem
        (self.basis / "system" / "update-laeuft").write_text("")
        self.assertEqual(self.lauf(manuell=True)[1], "epm-update läuft – Wartung ausgelassen.")

    def test_probelauf(self):
        a = self.agent(trocken=True)
        self.server.neustart_noetig = True
        (self.basis / "reboot-required").write_text("")
        rc, text = a.wartung(lambda t: None, manuell=True)
        self.assertEqual(rc, 0)
        self.assertIn("Probelauf: kein Neustart", text)
        self.assertEqual(self.server.befehle("full-upgrade", "-y") + self.server.befehle("reboot")
                         + self.server.befehle("dpkg-repack"), [])

    def test_einstellen(self):
        z = []
        for p in ({"an": "ja", "uhrzeit": "03:30", "tage": "taeglich", "neustart": True},
                  {"an": True, "uhrzeit": "3:30", "tage": "taeglich", "neustart": True},
                  {"an": True, "uhrzeit": "03:30; reboot", "tage": "taeglich", "neustart": True},
                  {"an": True, "uhrzeit": "03:30", "tage": "Sat", "neustart": True},
                  {"an": True, "uhrzeit": "03:30", "tage": "taeglich", "neustart": None}):
            self.assertEqual(self.a.wartung_einstellen(p, z.append)[0], 2, p)
        self.assertEqual(self.a.wartung_einstellungen(), self.modul.WARTUNG_STANDARD)
        rc, text = self.a.wartung_einstellen({"an": True, "uhrzeit": "04:15", "tage": "werktags", "neustart": False}, z.append)
        self.assertEqual((rc, text), (0, "Automatische Wartung: werktags (Mo–Fr) um 04:15 Uhr, ohne automatischen Neustart."))
        dropin = (self.basis / "systemd" / "epm-wartung.timer.d" / "zeitplan.conf").read_text()
        self.assertIn("OnCalendar=Mon..Fri *-*-* 04:15:00\n", dropin)
        self.assertEqual(self.a.wartung_einstellungen(), {"an": True, "uhrzeit": "04:15", "tage": "werktags", "neustart": False})
        self.assertEqual(self.server.befehle("restart", "epm-wartung.timer"), ["systemctl restart epm-wartung.timer"])

    def test_naechster_lauf(self):
        from datetime import datetime, timezone as tz
        e = {"an": True, "uhrzeit": "03:30", "tage": "werktags", "neustart": True}
        freitag = datetime(2026, 12, 4, 12, 0, tzinfo=tz.utc)
        self.assertTrue(self.modul.Agent.wartung_naechster(e, freitag).startswith("2026-12-07T03:30"))
        self.assertTrue(self.modul.Agent.wartung_naechster({**e, "tage": "taeglich"}, freitag).startswith("2026-12-05T03:30"))
        self.assertIsNone(self.modul.Agent.wartung_naechster({**e, "an": False}, freitag))

    def test_haengender_lauf(self):
        stand = {"phase": "laeuft", "laeufe": [{"id": "a" * 16, "beginn": "2026-12-01T03:30:00+01:00", "ergebnis": "laeuft"}]}
        self.a.wartung_speichern(stand)
        self.a.wartung_waechter(laufzeit=10 ** 6)
        s = self.a.wartung_stand()
        self.assertEqual((s["phase"], s["laeufe"][0]["ergebnis"]), (None, "fehler"))

    def test_status_und_jetzt(self):
        w = self.a.wartung_status_sicher(1000)
        self.assertEqual((w["an"], w["uhrzeit"], w["phase"], w["laeufe"], w["gesperrt"]), (True, "03:30", None, [], []))
        z = []
        self.assertEqual(self.a.wartung_jetzt("admin", z.append)[0], 0)
        self.assertEqual(self.server.befehle("start", "epm-wartung.service"), ["systemctl start --no-block epm-wartung.service"])

    # ---------------------------------------------------------------- Container-Images (PostgreSQL)
    def registry(self, neu=NEU_ID):
        """Läuft: ALT_ID = Registry-Stand REG_ALT mit den Alpine-Updates von gestern. Registry liefert ``neu``."""
        self.server.plan = ""
        self.server.registry = {"postgres:18-alpine": neu}
        self.server.ids = {"postgres:18-alpine": ALT_ID}
        self.server.labels = {ALT_ID: REG_ALT}
        self.server.apk = {ALT_ID: self.server.apk_registry, REG_ALT: self.server.apk_registry}

    def test_neues_postgres_image(self):
        self.registry()
        rc, text, stand, aus = self.lauf()
        self.assertEqual((rc, text), (0, "PostgreSQL-Image erneuert, EPM läuft."))
        l = stand["laeufe"][0]
        self.assertEqual((l["ergebnis"], l["images"][0]["image"], l["sicherung"]), ("ok", "postgres:18-alpine", "2026-12-04_0330"))
        self.assertEqual(self.server.befehle("pull"), ["docker pull -q postgres:18-alpine"])
        # Alpine-Sicherheitsupdates über das Image der Registry, der Stand der Registry bleibt unter eigenem Namen
        self.assertEqual(self.server.befehle("build"), [f"docker build -q --no-cache --label epm.basis={NEU_ID} -t postgres:18-alpine -"])
        self.assertEqual(self.server.ids["postgres:18-alpine-registry"], NEU_ID)
        self.assertEqual(self.server.befehle("compose", "up", "-d", "db"), ["docker compose up -d db"])
        self.assertNotIn(self.server.ids["postgres:18-alpine"], (ALT_ID, NEU_ID))

    def test_nur_alpine_sicherheitsupdates(self):
        """Das offizielle Image ist unverändert, Alpine hat aber Korrekturen – auch dann wird erneuert."""
        self.registry(neu=REG_ALT)
        self.server.apk_neu = "busybox-1.37.0-r33\nlibssl3-3.5.11-r0\n"
        rc, text, stand, _ = self.lauf()
        self.assertEqual((rc, stand["laeufe"][0]["ergebnis"]), (0, "ok"))
        self.assertEqual(self.server.befehle("compose", "up", "-d", "db"), ["docker compose up -d db"])

    def test_image_unveraendert_nichts_zu_tun(self):
        self.registry(neu=REG_ALT)
        self.server.apk_neu = self.server.apk_registry
        rc, text, stand, _ = self.lauf()
        self.assertEqual((rc, stand["laeufe"][0]["ergebnis"]), (0, "nichts"))
        self.assertEqual(self.server.befehle("compose", "up", "db"), [])
        self.assertEqual(self.server.ids["postgres:18-alpine"], ALT_ID)       # verworfener Bau, das laufende bleibt
        self.assertEqual(self.server.befehle("image", "prune"), ["docker image prune -f --filter label=epm.basis"])

    def test_neues_image_laeuft_nicht_zurueck_und_ueberspringen(self):
        self.registry()
        self.server.neues_image_gesund = False
        rc, text, stand, aus = self.lauf()
        self.assertEqual((rc, stand["laeufe"][0]["ergebnis"]), (1, "zurueckgesetzt"))
        self.assertIn("Neues Image postgres:18-alpine lief nicht – zurück auf das bisherige; EPM läuft wieder", text)
        self.assertEqual(self.server.ids["postgres:18-alpine"], ALT_ID)
        self.assertTrue(self.server.gesund)
        self.assertEqual([g["name"] for g in stand["gesperrt"]], ["image:postgres:18-alpine"])
        # nächste Nacht: derselbe Stand wird nicht noch einmal versucht
        self.server.aufrufe = []
        rc, text, stand, aus = self.lauf()
        self.assertEqual((rc, stand["laeufe"][0]["ergebnis"]), (0, "nichts"))
        self.assertIn("übersprungen, bis ein neuerer erscheint", aus)
        self.assertEqual(self.server.ids["postgres:18-alpine"], ALT_ID)
        self.assertEqual(self.server.befehle("compose", "up", "db"), [])
        # ein neuerer Stand (neue Alpine-Korrekturen) wird wieder versucht
        self.server.apk_neu = "busybox-1.37.0-r40\n"
        self.server.neues_image_gesund = True
        rc, text, stand, aus = self.lauf()
        self.assertEqual((rc, stand["laeufe"][0]["ergebnis"], stand["gesperrt"]), (0, "ok", []))
        # Freigeben räumt auch Image-Sperren
        stand["gesperrt"] = [{"name": "image:postgres:18-alpine", "neu": "x"}]
        self.a.wartung_speichern(stand)
        self.assertEqual(self.a.wartung_freigeben(lambda t: None), (0, "1 Pakete freigegeben – die nächste Wartung versucht sie erneut."))
        self.assertEqual(self.server.befehle("unhold"), [])

    def test_image_probelauf(self):
        self.registry()
        a = self.agent(trocken=True)
        rc, text = a.wartung(lambda t: None, manuell=True)
        self.assertEqual(self.server.befehle("pull") + self.server.befehle("build") + self.server.befehle("compose", "up", "db"), [])

    def test_aktionen_im_backend_und_im_agenten(self):
        for code in ("wartung_einstellen", "wartung_jetzt", "wartung_freigeben"):
            self.assertIn(code, self.modul.AKTIONEN)
            self.assertIn(code, host.AKTIONEN)
        self.assertEqual(self.modul.PROTOKOLLE.keys(), host.PROTOKOLLE.keys())


class WartungApi(Systemverzeichnis):
    def status(self, **wartung):
        daten = {"zeit": timezone.now().isoformat(), "rechner": "epm", "trocken": False,
                 "wartung": {"an": True, "uhrzeit": "03:30", "tage": "taeglich", "neustart": True, "phase": None,
                             "laeufe": [], "gesperrt": [], **wartung}}
        (self.ordner / "status" / "system.json").write_text(json.dumps(daten))

    def auftragsdatei(self):
        dateien = list((self.ordner / "auftraege").glob("*.json"))
        self.assertEqual(len(dateien), 1, dateien)
        return json.loads(dateien[0].read_text())

    def texte(self):
        return [x["beschreibung"] for x in self.a.get("/api/protokoll/?gruppe=system").json()["results"]]

    def test_rechte(self):
        c = client_fuer(self.mitarbeiter)
        for url in ("/api/system/wartung/", "/api/system/wartung/jetzt/", "/api/system/wartung/freigeben/"):
            self.assertEqual(c.post(url, {}, format="json").status_code, 403, url)

    def test_einstellen(self):
        self.status()
        url = "/api/system/wartung/"
        gut = {"an": True, "uhrzeit": "04:15", "tage": "werktags", "neustart": False}
        for daten, feld in (({**gut, "an": "ja"}, "an"), ({**gut, "neustart": 1}, "neustart"), ({**gut, "uhrzeit": "4:15"}, "uhrzeit"),
                            ({**gut, "tage": "*-*-*"}, "tage")):
            r = self.a.post(url, {**daten, "kennwort": KENNWORT, "code": self.admin_codes[0]}, format="json")
            self.assertEqual(r.status_code, 400)
            self.assertIn(feld, r.json())
        self.assertEqual(list(self.a.post(url, gut, format="json").json()), ["kennwort"])
        r = self.a.post(url, {**gut, "kennwort": KENNWORT, "code": self.admin_codes[0]}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(self.auftragsdatei()["parameter"], gut)
        self.assertTrue(any(t.startswith("Automatische Wartung einstellen angefordert: werktags um 04:15 Uhr, ohne automatischen Neustart")
                            for t in self.texte()), self.texte())
        u = self.a.get("/api/system/uebersicht/").json()
        self.assertEqual(u["verwaltung"]["wartung_einstellen"]["bestaetigung"], "2fa")
        self.assertEqual(u["host"]["wartung"]["uhrzeit"], "03:30")

    def test_jetzt_und_freigeben(self):
        self.status(phase="laeuft")
        with mock.patch.object(host, "agent_erreichbar", return_value=True):
            r = self.a.post("/api/system/wartung/jetzt/", {"minuten": 0, "kennwort": KENNWORT, "code": self.admin_codes[0]}, format="json")
            self.assertEqual(r.status_code, 409)
            self.status()
            r = self.a.post("/api/system/wartung/jetzt/", {"minuten": 0, "kennwort": KENNWORT, "code": self.admin_codes[1]}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(self.auftragsdatei()["aktion"], "wartung_jetzt")
        self.assertIsNotNone(Systemhinweis.aktiv())
        (self.ordner / "auftraege").joinpath(next(p.name for p in (self.ordner / "auftraege").glob("*.json"))).unlink()
        self.assertEqual(self.a.post("/api/system/wartung/freigeben/", {}, format="json").status_code, 409)
        self.status(gesperrt=[{"name": "docker-ce", "version": "1", "neu": "2", "zeit": "", "lauf": "a" * 16}])
        r = self.a.post("/api/system/wartung/freigeben/", {}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertIn("Zurückgehaltene Pakete freigeben angefordert: docker-ce", self.texte())

    def test_laeufe_ins_audit_log_und_hinweis(self):
        jetzt = timezone.now().isoformat()
        laeufe = [{"id": "b" * 16, "beginn": jetzt, "ende": jetzt, "art": "nachts", "ergebnis": "zurueckgesetzt",
                   "text": "EPM läuft nach den Updates nicht (backend unhealthy). Alte Pakete zurückgespielt und festgehalten – EPM läuft wieder.",
                   "pakete": [{"name": "docker-ce", "von": "1", "nach": "2"}], "neustart": False, "probelauf": False},
                  {"id": "a" * 16, "beginn": jetzt, "ende": jetzt, "art": "nachts", "ergebnis": "ok", "text": "3 Pakete aktualisiert, EPM läuft.",
                   "pakete": [], "neustart": True, "probelauf": False},
                  {"id": "c" * 16, "beginn": jetzt, "ende": None, "art": "nachts", "ergebnis": "laeuft", "text": "", "pakete": []}]
        self.status(laeufe=laeufe)
        self.a.get("/api/system/uebersicht/")
        self.a.get("/api/system/uebersicht/")          # jeder Lauf nur einmal
        e = SystemEreignis.objects.filter(details__ereignis="wartung").order_by("id")
        self.assertEqual([x.details["ergebnis"] for x in e], ["ok", "zurueckgesetzt"])
        self.assertEqual(e[1].details["pakete"], ["docker-ce 1 → 2"])
        texte = self.texte()
        self.assertIn("Automatische Wartung erfolgreich mit Neustart: 3 Pakete aktualisiert, EPM läuft.", texte)
        self.assertTrue(any(t.startswith("Automatische Wartung fehlgeschlagen, alte Pakete zurückgespielt:") for t in texte))
        h = client_fuer(self.mitarbeiter).get("/api/system/hinweis/").json()["hinweis"]
        self.assertIn("Automatische Wartung des Servers fehlgeschlagen, zurückgespielt", h["text"])

    def test_administration_zuletzt_mit_stufe(self):
        """Startseite „Administration · zuletzt“: Ergebnisse statt Anforderungen, Fehler und Eingriffe hervorgehoben."""
        from audit.models import protokolliere

        jetzt = timezone.now().isoformat()
        lauf = {"beginn": jetzt, "ende": jetzt, "art": "nachts", "text": "…", "pakete": [], "neustart": False, "probelauf": False}
        self.status(laeufe=[{**lauf, "id": "a" * 16, "ergebnis": "fehler"}, {**lauf, "id": "b" * 16, "ergebnis": "zurueckgesetzt"},
                            {**lauf, "id": "c" * 16, "ergebnis": "ok"}])
        self.a.get("/api/system/uebersicht/")
        protokolliere(SystemEreignis.Art.SYSTEM, objekt="Wartung jetzt", ereignis="angefordert", aktion="wartung_jetzt")
        protokolliere(SystemEreignis.Art.SYSTEM, objekt="Selbstheilung: backend", ereignis="heilung", kennung="h1",
                      dienst="backend", heilung_art="neustart", ok=True)
        url = "/api/protokoll/?gruppe=system,backup,benutzer,vorlage,datenschutz&seitengroesse=15"
        alle = self.a.get(url).json()["results"]
        self.assertTrue(any(x["details"].get("ereignis") == "angefordert" for x in alle))
        zuletzt = self.a.get(url + "&ohne_anforderungen=true").json()["results"]
        self.assertFalse(any(x["details"].get("ereignis") == "angefordert" for x in zuletzt))
        stufen = {x["details"].get("ergebnis") or x["details"]["ereignis"]: x["stufe"] for x in zuletzt}
        self.assertEqual(stufen, {"fehler": "fehler", "zurueckgesetzt": "warn", "ok": "", "heilung": "warn"})
