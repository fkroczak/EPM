"""Freitext maschinell übersetzen (Dreisprachigkeit der RGC, 06.12.2026)."""
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("ki", "0007_aufgaben_zusammenfassung_priorisierung")]

    operations = [
        migrations.CreateModel(
            name="KiUebersetzung",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("schluessel", models.CharField(max_length=64, unique=True)),
                ("ziel", models.CharField(choices=[("de", "Deutsch"), ("en", "Englisch"), ("lv", "Lettisch")],
                                          max_length=2)),
                ("quelle", models.CharField(blank=True, help_text="Ausgangssprache von Hand (ISO 639-1); leer = erkennen",
                                            max_length=5)),
                ("erkannt", models.CharField(blank=True, help_text="vom Modell erkannte Ausgangssprache", max_length=5)),
                ("text", models.TextField()),
                ("ergebnis", models.TextField(blank=True)),
                ("schritt", models.CharField(blank=True, help_text="Fortschritt bei langen Texten (Teil 2 von 5)",
                                             max_length=80)),
                ("pruefung", models.JSONField(blank=True, default=dict,
                                              help_text="Zahlen/Daten, die nicht im Original stehen")),
                ("status", models.CharField(choices=[("wartet", "wartet auf den KI-Dienst"), ("laeuft", "wird übersetzt"),
                                                     ("fertig", "fertig"), ("fehler", "Fehler")],
                                            db_index=True, default="wartet", max_length=6)),
                ("fehler", models.TextField(blank=True)),
                ("modell", models.CharField(blank=True, max_length=200)),
                ("dauer_s", models.FloatField(blank=True, null=True)),
                ("versuche", models.PositiveSmallIntegerField(default=0)),
                ("erstellt_am", models.DateTimeField(auto_now_add=True)),
                ("genutzt_am", models.DateTimeField(auto_now_add=True)),
                ("lebenszeichen", models.DateTimeField(blank=True, null=True)),
                ("fertig_am", models.DateTimeField(blank=True, null=True)),
            ],
            options={"verbose_name": "KI-Übersetzung", "verbose_name_plural": "KI-Übersetzungen", "ordering": ["id"]},
        ),
    ]
