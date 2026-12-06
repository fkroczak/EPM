"""Ersteinrichtung einer neuen Installation (Plan „EPM neutral“).

    manage.py epm_einrichtung starten     neue Installation: neutral machen, Einrichtungscode ausgeben
    manage.py epm_einrichtung code        neuen Einrichtungscode ausgeben (der alte wird ungültig)
    manage.py epm_einrichtung status      Stand des Assistenten

Auf dem Server: ``sudo epm-einrichtung code`` (ruft diesen Befehl im Backend-Container auf).
"""
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError

from audit.models import SystemEreignis, protokolliere

from ... import dienst


class Command(BaseCommand):
    help = "Ersteinrichtung: starten, Einrichtungscode, Status"

    def add_arguments(self, parser):
        parser.add_argument("aktion", choices=["starten", "code", "status"])
        parser.add_argument("--erzwingen", action="store_true",
                            help="auch auf einem Server mit echten Patienten (baut die Firmen nicht um)")
        parser.add_argument("--adresse", default="https://<Server>", help="Adresse für den Hinweis")

    def handle(self, *args, **opt):
        aktion = opt["aktion"]
        if aktion == "status":
            s = dienst.status()
            self.stdout.write(f"offen: {s['offen']} · neutral: {s['neutral']} · erledigt: {', '.join(s['erledigt']) or '–'}"
                              f" · abgeschlossen: {s['abgeschlossen_am'] or '–'}")
            return
        try:
            code = dienst.starten(erzwingen=opt["erzwingen"]) if aktion == "starten" else dienst.neuer_code()
        except ValidationError as e:
            raise CommandError(" ".join(e.messages)) from e
        protokolliere(SystemEreignis.Art.SYSTEM,
                      benutzername="manage.py", objekt="Einrichtung", quelle="Kommandozeile",
                      aktion=f"einrichtung_{aktion}")
        self.stdout.write(self.style.SUCCESS("Einrichtungsassistent bereit."))
        self.stdout.write(f"Im Browser öffnen:   {opt['adresse'].rstrip('/')}/einrichtung")
        self.stdout.write(f"Einrichtungscode:    {code}   (24 Stunden gültig)")
