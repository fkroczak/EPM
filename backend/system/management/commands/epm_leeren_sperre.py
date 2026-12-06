"""Sperre für „Datenbank leeren“ (Festlegung 05.12.2026) – nur auf dem Server:

    docker compose exec backend python manage.py epm_leeren_sperre              # Stand anzeigen
    docker compose exec backend python manage.py epm_leeren_sperre --setzen
    docker compose exec backend python manage.py epm_leeren_sperre --aufheben   # z. B. auf der Test-VM
"""
from django.core.management.base import BaseCommand, CommandError

from audit.models import SystemEreignis, protokolliere
from stammdaten.models import Einstellungen


class Command(BaseCommand):
    help = "„Datenbank leeren“ sperren oder die Sperre aufheben (ohne Angabe: Stand anzeigen)."

    def add_arguments(self, parser):
        gruppe = parser.add_mutually_exclusive_group()
        gruppe.add_argument("--setzen", action="store_true")
        gruppe.add_argument("--aufheben", action="store_true")

    def handle(self, *args, **opt):
        e = Einstellungen.aktuell()
        if opt["setzen"] or opt["aufheben"]:
            neu = bool(opt["setzen"])
            if e.leeren_gesperrt != neu:
                e.leeren_gesperrt = neu
                e.save()
                protokolliere(SystemEreignis.Art.SYSTEM, benutzername="Server (manage.py)", objekt="Einstellung",
                              ereignis="einstellung",
                              was="Datenbank leeren gesperrt (auf dem Server)", wert="ja" if neu else "nein")
        self.stdout.write("Datenbank leeren: " + ("gesperrt" if e.leeren_gesperrt else "NICHT gesperrt"))
