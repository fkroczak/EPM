"""Ersteinrichtung einer neuen Installation (Plan „EPM neutral“, 06.12.2026, Stufe 2/3).

Genau ein Datensatz (pk=1). Auf bestehenden Servern (DSKM/RGC) gibt es ihn nicht bzw. er bleibt ``offen=False`` – der
Assistent erscheint dort nie. Eine neue Installation startet ihn ausdrücklich auf dem Server
(``manage.py epm_einrichtung starten``, ruft ``installieren.sh`` auf); das geht nur ohne echte Patientendaten.
"""
from django.db import models
from simple_history.models import HistoricalRecords


class Installation(models.Model):
    # Assistent läuft: bis „Einrichtung abschließen“ führt die Oberfläche dorthin
    offen = models.BooleanField(default=False)
    # neu und neutral eingerichtet (nicht der Bestand DSKM/RGC): Startvorlagen ohne Texte der Stiftung usw.
    neutral = models.BooleanField(default=False)
    # Einrichtungscode (nur als Hash): schützt den Assistenten, solange es noch keinen Admin gibt
    code_hash = models.CharField(max_length=200, blank=True)
    code_gueltig_bis = models.DateTimeField(null=True, blank=True)
    gestartet_am = models.DateTimeField(null=True, blank=True)
    abgeschlossen_am = models.DateTimeField(null=True, blank=True)
    # erledigte Schritte des Assistenten (Schlüssel aus ``dienst.SCHRITTE``)
    erledigt = models.JSONField(default=list, blank=True)

    history = HistoricalRecords()

    class Meta:
        verbose_name = "Installation"
        verbose_name_plural = "Installation"

    def save(self, *args, **kwargs):
        self.pk = 1
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise PermissionError("Die Installation wird nicht gelöscht.")

    @classmethod
    def aktuell(cls) -> "Installation":
        obj = cls.objects.filter(pk=1).first()
        return obj if obj is not None else cls(pk=1)

    def __str__(self):
        return "Installation"
