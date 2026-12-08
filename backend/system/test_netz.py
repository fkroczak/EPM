"""
Netzwächter der Selbstheilung (08.12.2026): öffentliche Karten immer aus, Verwaltungs-IP reparieren, Warnungen, wenn
Netplan nicht dauerhaft greift. Probelauf gegen nachgebildete Befehle „ip“ und „networkctl“ – nachgestellt ist der Fall vom
08.12.2026: Karten nach einem Neustart als ens3/ens4 statt eth0/eth1, Netplan griff nicht, ens4 bekam per DHCP .101 statt
der festen .100, die öffentliche Karte ens3 war aktiv, web startete nicht.
"""
import contextlib
import io
import json
import shutil
import tempfile
import time
from pathlib import Path

from django.test import SimpleTestCase

from audit import texte
from .test_heilung import GUT, FalscherDocker
from .test_verwaltung import agent_modul

MAC_OEFF, MAC_MGMT = "86:bd:6b:ad:06:64", "86:bd:6b:ad:06:65"
DRACUT = "/run/systemd/network/zzzz-dracut-default.network"


class FalschesNetz(FalscherDocker):
    """Zusätzlich zu Docker: ip addr/link/route und networkctl status mit Zustand je Karte."""

    def __init__(self, ordner):
        super().__init__()
        self.ordner = ordner
        self.karten = {}
        self.routen = []
        self.netzdatei = {}
        self.fehler = set()        # Befehlsanfänge, die fehlschlagen sollen

    def karte(self, name, mac, oben=True, adressen=(), physisch=True, netzdatei=None):
        self.karten[name] = {"mac": mac, "oben": oben, "adressen": [dict(a) for a in adressen]}
        if physisch:
            (self.ordner / "sys" / name / "device").mkdir(parents=True, exist_ok=True)
        if netzdatei is not None:
            pfad = self.ordner / f"{name}.network"
            pfad.write_text(netzdatei)
            self.netzdatei[name] = str(pfad)

    def __call__(self, args, **kw):
        args = list(args)
        text = " ".join(args)
        if args[0] in ("ip", "networkctl"):
            self.aufrufe.append(args)
            self.alle.append(args)
            if any(text.startswith(f) for f in self.fehler):
                return 2, "RTNETLINK answers: Operation not permitted\n"
        if args[:4] == ["ip", "-j", "addr", "show"]:
            return 0, json.dumps([{"ifname": n, "address": k["mac"], "flags": ["BROADCAST", "UP"] if k["oben"] else ["BROADCAST"],
                                   "addr_info": [{"family": "inet6" if ":" in a["ip"] else "inet", "local": a["ip"],
                                                  "prefixlen": a["praefix"], "scope": a.get("scope", "global"),
                                                  **({"dynamic": True} if a.get("dhcp") else {})} for a in k["adressen"]]}
                                  for n, k in self.karten.items()])
        if args[:5] == ["ip", "-j", "route", "show", "default"]:
            return 0, json.dumps(self.routen)
        if args[:3] == ["ip", "addr", "flush"]:
            self.karten[args[4]]["adressen"] = []
            return 0, ""
        if args[:3] == ["ip", "link", "set"]:
            self.karten[args[4]]["oben"] = args[5] == "up"
            return 0, ""
        if args[:3] == ["ip", "addr", "add"]:
            ip, praefix = args[3].split("/")
            self.karten[args[5]]["adressen"].append({"ip": ip, "praefix": int(praefix)})
            return 0, ""
        if args[:3] == ["ip", "addr", "del"]:
            ip = args[3].split("/")[0]
            self.karten[args[5]]["adressen"] = [a for a in self.karten[args[5]]["adressen"] if a["ip"] != ip]
            return 0, ""
        if args[:4] == ["ip", "route", "replace", "default"]:
            self.routen = [{"dst": "default", "gateway": args[5], "dev": args[7]}]
            return 0, ""
        if args[:2] == ["networkctl", "status"]:
            datei = self.netzdatei.get(args[2], "n/a")
            return 0, f"● 3: {args[2]}\n     Network File: {datei}\n            State: routable\n"
        return super().__call__(args, **kw)


class AgentNetz(SimpleTestCase):
    def setUp(self):
        self.stdout = contextlib.redirect_stdout(io.StringIO())
        self.stdout.__enter__()
        self.modul = agent_modul()
        self.ordner = Path(tempfile.mkdtemp(prefix="epm-netz-"))
        self.basis = self.ordner / "basis"
        (self.basis / "system").mkdir(parents=True)
        (self.basis / ".env").write_text(f"COMPOSE_FILE=compose.yaml\nEPM_BIND_IP=192.168.60.100\nEPM_VERSION={GUT}\n"
                                         f"EPM_VERSION_GUT={GUT}\n")
        self.konf()
        self.netz = FalschesNetz(self.ordner)
        self.t = time.mktime((2026, 12, 8, 18, 0, 0, 0, 0, -1))

    def tearDown(self):
        self.stdout.__exit__(None, None, None)
        shutil.rmtree(self.ordner, ignore_errors=True)

    def konf(self, **werte):
        standard = {"EPM_MGMT_IF": "ens4", "EPM_MGMT_IP": "192.168.60.100", "EPM_MGMT_NET": "10.10.0.0/24",
                    "EPM_MGMT_MAC": MAC_MGMT, "EPM_MGMT_PREFIX": "24", "EPM_MGMT_GW": "192.168.60.254",
                    "EPM_OEFFENTLICH_MAC": MAC_OEFF}
        standard.update(werte)
        (self.ordner / "epm.conf").write_text("".join(f'{k}="{v}"\n' for k, v in standard.items() if v is not None))

    def agent(self, trocken=False):
        a = self.modul.Agent(str(self.basis), trocken=trocken)
        a.befehl = self.netz
        a.konf_datei = str(self.ordner / "epm.conf")
        a.sys_net = str(self.ordner / "sys")
        return a

    def lauf(self, a=None, minuten=0, laufzeit=1000):
        a = a or self.agent()
        self.netz.aufrufe.clear()
        return a.heilung_pruefen(a.container(), [], a.epm_versionen(), laufzeit, jetzt=self.t + minuten * 60)

    def ip_befehle(self):
        return [b for b in self.netz.befehle() if b.startswith("ip ") and " -j " not in b]

    def vorfall(self):
        """Stand vom 08.12.2026 nach dem Neustart: Notfallkonfiguration (DHCP) auf beiden Karten."""
        (self.ordner / "dracut.network").write_text("[Match]\nKind=!*\n[Network]\nDHCP=yes\n")
        self.netz.karte("lo", "00:00:00:00:00:00", adressen=[{"ip": "127.0.0.1", "praefix": 8, "scope": "host"}], physisch=False)
        self.netz.karte("ens3", MAC_OEFF, adressen=[{"ip": "62.83.84.135", "praefix": 22, "dhcp": True}],
                        netzdatei="[Match]\nKind=!*\n[Network]\nDHCP=yes\n")
        self.netz.karte("ens4", MAC_MGMT, adressen=[{"ip": "192.168.60.101", "praefix": 24, "dhcp": True}],
                        netzdatei="[Match]\nKind=!*\n[Network]\nDHCP=yes\n")
        self.netz.karte("veth11", "72:c2:b2:03:6b:ea", adressen=[{"ip": "fe80::1", "praefix": 64, "scope": "link"}], physisch=False)
        self.netz.routen = [{"dst": "default", "gateway": "62.83.84.1", "dev": "ens3"}]
        self.netz.container["web"] = {"zustand": "created", "gesundheit": ""}

    def richtig(self):
        """So soll es sein: Netplan per MAC, ens3 dauerhaft aus, ens4 mit fester IP."""
        self.netz.karte("ens3", MAC_OEFF, oben=False, netzdatei="[Match]\nPermanentMACAddress=86:bd:6b:ad:06:64\n"
                                                                    "[Link]\nActivationPolicy=down\n")
        self.netz.karte("ens4", MAC_MGMT, adressen=[{"ip": "192.168.60.100", "praefix": 24}],
                        netzdatei="[Match]\nPermanentMACAddress=86:bd:6b:ad:06:65\n[Network]\nAddress=192.168.60.100/24\n"
                                  "Gateway=192.168.60.254\n")
        self.netz.routen = [{"dst": "default", "gateway": "192.168.60.254", "dev": "ens4"}]

    def test_vorfall_wird_repariert(self):
        self.vorfall()
        e = self.lauf()
        self.assertEqual(self.ip_befehle(), [
            "ip addr flush dev ens3", "ip link set dev ens3 down",
            "ip addr add 192.168.60.100/24 dev ens4", "ip addr del 192.168.60.101/24 dev ens4",
            "ip route replace default via 192.168.60.254 dev ens4"])
        self.assertEqual(self.netz.karten["ens3"], {"mac": MAC_OEFF, "oben": False, "adressen": []})
        self.assertEqual([a["ip"] for a in self.netz.karten["ens4"]["adressen"]], ["192.168.60.100"])
        n = e["netz"]
        self.assertFalse(n["ip_fehlt"])
        self.assertEqual(n["oeffentlich"], [{"name": "ens3", "mac": MAC_OEFF, "aus": True, "dauerhaft": False}])
        self.assertEqual((n["verwaltung"]["name"], n["verwaltung"]["da"], n["verwaltung"]["dauerhaft"]), ("ens4", True, False))
        self.assertEqual(len(n["warnungen"]), 2)
        self.assertIn("ens3 (86:bd:6b:ad:06:64) ist in Netplan nicht dauerhaft aus", n["warnungen"][0])
        self.assertIn("match: macaddress: 86:bd:6b:ad:06:65", n["warnungen"][1])
        # danach startet web, im selben Lauf
        self.assertEqual(self.netz.befehle("up"), ["docker compose up -d --no-recreate web"])
        arten = [(x["dienst"], x["art"], x["ok"]) for x in reversed(e["aktionen"])]
        self.assertEqual(arten, [("ens3", "abschalten", True), ("ens3", "abschalten", True), ("ens4", "netz", True),
                                 ("ens4", "netz", True), ("ens4", "netz", True), ("web", "start", True)])
        self.assertIn("Verwaltungs-IP 192.168.60.100 fehlte auf ens4 (dort per DHCP: 192.168.60.101) – gesetzt",
                      [x["text"] for x in e["aktionen"]])
        # zweiter Lauf: nichts mehr zu tun, die Warnungen bleiben (Netplan greift weiter nicht)
        e = self.lauf(minuten=1)
        self.assertEqual(self.ip_befehle(), [])
        self.assertEqual(len(e["netz"]["warnungen"]), 2)

    def test_alles_richtig(self):
        self.richtig()
        e = self.lauf()
        self.assertEqual(self.ip_befehle(), [])
        self.assertEqual(e["netz"]["warnungen"], [])
        self.assertEqual(e["netz"]["oeffentlich"], [{"name": "ens3", "mac": MAC_OEFF, "aus": True, "dauerhaft": True}])
        self.assertTrue(e["netz"]["verwaltung"]["dauerhaft"])
        self.assertEqual(e["aktionen"], [])

    def test_oeffentliche_karte_auch_bei_ausgeschalteter_heilung_und_nach_dem_booten(self):
        self.vorfall()
        (self.basis / "system" / "heilung-aus").write_text("")
        e = self.lauf()
        self.assertEqual(e["grund"], "ausgeschaltet (Datei system/heilung-aus)")
        # öffentliche Karte trotzdem aus, die Verwaltungs-IP bleibt bei ausgeschalteter Heilung unangetastet
        self.assertEqual(self.ip_befehle(), ["ip addr flush dev ens3", "ip link set dev ens3 down"])
        self.assertTrue(e["netz"]["ip_fehlt"])
        (self.basis / "system" / "heilung-aus").unlink()
        self.vorfall()
        e = self.lauf(laufzeit=30)
        self.assertEqual(e["grund"], "Server ist gerade gestartet")
        self.assertIn("ip addr add 192.168.60.100/24 dev ens4", self.ip_befehle())
        self.assertEqual(self.netz.befehle("up"), [])

    def test_unbekannte_karte_mit_oeffentlicher_ip_und_private_bleibt(self):
        self.richtig()
        self.netz.karte("ens5", "aa:bb:cc:dd:ee:01", adressen=[{"ip": "2a03:4000:1::5", "praefix": 64}])
        self.netz.karte("enp0s3", "aa:bb:cc:dd:ee:02", adressen=[{"ip": "10.0.2.15", "praefix": 24, "dhcp": True}])
        self.netz.karte("docker0", "06:90:a7:7a:1d:b1", adressen=[{"ip": "10.231.0.1", "praefix": 24}], physisch=False)
        self.netz.karte("ens6", "aa:bb:cc:dd:ee:03", adressen=[{"ip": "62.83.84.200", "praefix": 22}], physisch=False)
        e = self.lauf()
        self.assertEqual(self.ip_befehle(), ["ip addr flush dev ens5", "ip link set dev ens5 down"])
        self.assertEqual([k["name"] for k in e["netz"]["oeffentlich"]], ["ens3", "ens5"])

    def test_verwaltungskarte_per_mac_trotz_falschem_namen(self):
        self.vorfall()
        self.konf(EPM_MGMT_IF="eth1")
        e = self.lauf()
        self.assertIn("ip addr add 192.168.60.100/24 dev ens4", self.ip_befehle())
        self.assertTrue(any("EPM_MGMT_IF=eth1" in w and "heißt ens4" in w for w in e["netz"]["warnungen"]))

    def test_ohne_mac_ueber_den_namen_und_nie_die_verwaltungskarte_abschalten(self):
        self.richtig()
        self.netz.karten["ens4"]["adressen"].append({"ip": "62.83.84.9", "praefix": 22})   # auch öffentlich: bleibt an
        self.konf(EPM_MGMT_MAC=None, EPM_OEFFENTLICH_MAC=None)
        e = self.lauf()
        self.assertEqual(self.ip_befehle(), [])
        self.assertEqual(e["netz"]["verwaltung"]["name"], "ens4")
        self.assertEqual(e["netz"]["oeffentlich"], [])      # ens3 ohne Adresse und ohne MAC-Eintrag: nicht öffentlich

    def test_reparatur_scheitert_dann_web_nicht_starten(self):
        self.vorfall()
        self.netz.fehler.add("ip addr add")
        e = self.lauf()
        self.assertTrue(e["netz"]["ip_fehlt"])
        self.assertEqual(self.netz.befehle("up"), [])
        self.assertEqual(e["grund"], "web startet nicht, solange die Verwaltungs-IP 192.168.60.100 fehlt")
        self.assertNotIn("ip addr del 192.168.60.101/24 dev ens4", self.ip_befehle())   # fremde Adresse bleibt dann
        self.assertIn(("ens4", "netz", False), [(x["dienst"], x["art"], x["ok"]) for x in e["aktionen"]])

    def test_ohne_mgmt_ip_nur_warnung(self):
        self.vorfall()
        self.konf(EPM_MGMT_IP=None)
        e = self.lauf()
        self.assertEqual(self.ip_befehle(), [])
        self.assertEqual(e["netz"]["warnungen"], ["EPM_MGMT_IP fehlt in /etc/epm/epm.conf – der Netzwächter prüft nichts."])

    def test_probelauf_fuehrt_nichts_aus(self):
        self.vorfall()
        e = self.lauf(self.agent(trocken=True))
        self.assertEqual(self.ip_befehle(), [])
        self.assertTrue(all(x["probelauf"] for x in e["aktionen"]))
        self.assertEqual(len(self.netz.karten["ens3"]["adressen"]), 1)

    def test_fehler_im_netzwaechter_haelt_die_heilung_nicht_auf(self):
        self.netz.fehler.add("ip -j addr")
        self.netz.container["ocr"] = {"zustand": "exited", "gesundheit": ""}
        e = self.lauf()
        self.assertIn("ip addr", e["netz"]["fehler"])
        self.assertEqual(self.netz.befehle("up"), ["docker compose up -d --no-recreate ocr"])

    def test_texte_im_audit_log(self):
        class E:
            art, objekt = "system", "Selbstheilung: ens3"
            details = {"ereignis": "heilung", "dienst": "ens3", "heilung_art": "abschalten", "ok": True,
                       "text": "Öffentliche Karte ens3 abgeschaltet"}
        self.assertIn("Selbstheilung: ens3 abgeschaltet (öffentliche Karte)", texte.beschreibung(E()))
        self.assertEqual(texte.stufe(E()), "fehler")       # eine aktive öffentliche Karte immer hervorheben
        E.details = {**E.details, "dienst": "ens4", "heilung_art": "netz", "text": "Verwaltungs-IP gesetzt"}
        self.assertIn("Selbstheilung: ens4 Netzwerk repariert", texte.beschreibung(E()))
        self.assertEqual(texte.stufe(E()), "warn")
