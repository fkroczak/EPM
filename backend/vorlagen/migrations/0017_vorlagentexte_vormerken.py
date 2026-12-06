"""Feste Texte der aktiven Vorlagen der Regeneration Clinic für die Übersetzung durch die lokale KI vormerken
(Dreisprachigkeit der RGC, 06.12.2026). Ohne KI-Modell bleiben sie vorgemerkt; die Dokumente sind bis dahin deutsch."""
import re

from django.db import migrations

SPRACHFASSUNG = re.compile(r"-(de|en|lv)$")


def vormerken(apps, schema_editor):
    from vorlagen import sprachen

    Dokumentvorlage = apps.get_model("vorlagen", "Dokumentvorlage")
    Vorlagentext = apps.get_model("vorlagen", "Vorlagentext")
    neu = {}
    for v in Dokumentvorlage.objects.filter(status="aktiv"):
        rgc = v.art.startswith("eigen-rgc-") or (v.firma_id and v.firma.kuerzel == "rg")
        if not rgc or SPRACHFASSUNG.search(v.art):
            continue
        texte = sprachen.texte(v.bloecke)
        for s in sprachen.SPRACHEN:
            if s == "lv" and sprachen.zweisprachig(v.bloecke):
                continue
            for t in texte:
                neu.setdefault(sprachen.schluessel(t, s), (s, t))
    Vorlagentext.objects.bulk_create([Vorlagentext(schluessel=k, sprache=s, text=t) for k, (s, t) in neu.items()],
                                     ignore_conflicts=True, batch_size=500)


class Migration(migrations.Migration):
    dependencies = [("vorlagen", "0016_vorlagentexte"), ("stammdaten", "0032_auswahlwerte_dreisprachig")]

    operations = [migrations.RunPython(vormerken, migrations.RunPython.noop)]
