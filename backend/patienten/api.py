"""API der Patientenakte."""
import hashlib
import mimetypes
import os
import tempfile
from datetime import timedelta

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Count, F, Max, Q
from django.http import FileResponse, HttpResponse
from django.utils import timezone
from django_filters import rest_framework as filters
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response

from accounts.models import Rolle
from accounts.permissions import (AbschlussRecht, AktenRecht, EintragRecht, LoeschenRecht, UmhaengenRecht,
                                  WiederOeffnenRecht, recht)
from audit.models import SystemEreignis, protokolliere
from epm.api_basis import (ModelClean, RichText, benutzername, legt_testpatienten_an, patienten_fuer,
                            patienten_mit_eingeschraenkten, pruefe_schreibbereich, wahr, FirmaFeld)
from stammdaten.models import Auswahlwert

from audit.bereinigung import akte_text
from stammdaten.models import Arzt

from .datenschutz import DatenschutzAktionen
from .kennzahlen import (KENNZAHLEN_FELDER, abschluss_pruefen, befund_filter, kennzahlen, kontakt_filter,
                         ohne_pflicht_erklaerungen, ohne_plan, pruefliste,
                         schnellfilter, zaehler)
from .loeschung import PLATZHALTER, schwaerze_dokument, trage_ein
from .models import (Bezugsperson, Datenschutzanfrage, Diagnose, Dokument, DokumentVorgang, Eingriff, Erklaerung, Therapieschritt,
                     Gewichtsmessung, Hinweisruhe, Katheter, KatheterKomplikation, Kontakt, Medikament, Patient,
                     PatientArzt, Termin, dokument_pfad,
                     plus_monate, sichtbare_termine)


# ================================================================= Patient
class HinweisruheSerializer(serializers.ModelSerializer):
    """Ein weggeklickter Hinweis (F119)."""

    art_name = serializers.CharField(source="get_art_display", read_only=True)
    laeuft = serializers.BooleanField(read_only=True)
    gesetzt_von_name = serializers.SerializerMethodField()
    aufgehoben_von_name = serializers.SerializerMethodField()

    class Meta:
        model = Hinweisruhe
        fields = ["id", "art", "art_name", "bis", "grund", "laeuft", "gesetzt_am", "gesetzt_von_name",
                  "aufgehoben_am", "aufgehoben_von_name"]

    def get_gesetzt_von_name(self, obj):
        return benutzername(obj.gesetzt_von)

    def get_aufgehoben_von_name(self, obj):
        return benutzername(obj.aufgehoben_von)


class PatientListSerializer(serializers.ModelSerializer):
    versorger_name = serializers.CharField(source="versorger.name", read_only=True, default=None)
    ansprechpartner_name = serializers.CharField(source="ansprechpartner.name", read_only=True, default=None)
    katheter_name = serializers.CharField(source="katheter.wert", read_only=True, default=None)
    ist_abgeschlossen = serializers.BooleanField(read_only=True)
    ist_eingeschraenkt = serializers.BooleanField(read_only=True)
    alter = serializers.SerializerMethodField()
    kennzahlen = serializers.SerializerMethodField()
    firmen = serializers.SerializerMethodField()

    class Meta:
        model = Patient
        fields = [
            "id", "nummer", "nachname", "vorname", "geburtsdatum", "alter", "ort", "katheter", "katheter_name", "firmen",
            "versorger", "versorger_name", "ansprechpartner", "ansprechpartner_name", "nickelallergie",
            "kein_katheter", "kein_versorger",
            "ist_abgeschlossen", "abgeschlossen_am", "abschluss_anlass", "ist_test", "ist_eingeschraenkt",
            "kennzahlen",
        ]

    def get_firmen(self, obj):
        """Kürzel der Firmen, denen die Akte gehört (11.10.2026)."""
        return [z.firma.kuerzel for z in obj.firmenzuordnung.all()]

    def get_alter(self, obj):
        heute = timezone.localdate()
        g = obj.geburtsdatum
        return heute.year - g.year - ((heute.month, heute.day) < (g.month, g.day))

    def get_kennzahlen(self, obj):
        """Gewicht + Trend, letzter Kontakt, Hinweise (nur wenn die Ansicht sie berechnet hat)."""
        return self.context.get("kennzahlen", {}).get(obj.id)


def _hinweise_kopf(patient) -> dict:
    k = kennzahlen([patient]).get(patient.id) or {}
    return {"hinweise": k.get("hinweise", []), "hinweise_stumm": k.get("hinweise_stumm", [])}


class PatientSerializer(ModelClean, serializers.ModelSerializer):
    diagnose = RichText()
    therapie = RichText()
    empfehlung = RichText()
    befunde = RichText()
    bemerkung = RichText()
    ist_abgeschlossen = serializers.BooleanField(read_only=True)
    ist_eingeschraenkt = serializers.BooleanField(read_only=True)
    aufbewahrung = serializers.SerializerMethodField()
    kopf = serializers.SerializerMethodField()
    angelegt_von_name = serializers.SerializerMethodField()
    # Nur beim Anlegen: „Gewicht bei Aufnahme“ (Entwurf 12) wird als erste Messung gespeichert
    aufnahme_gewicht_kg = serializers.DecimalField(max_digits=5, decimal_places=1, required=False,
                                                   allow_null=True, write_only=True)
    aufnahme_gemessen_am = serializers.DateField(required=False, write_only=True)
    aufnahme_quelle = serializers.ChoiceField(Gewichtsmessung.Quelle.choices, required=False, write_only=True)
    # Firmen der Akte (11.10.2026): geändert wird über POST /api/patienten/{id}/firmen/ bzw. beim Anlegen ``firmen``
    firmen = serializers.SerializerMethodField()
    firmen_einwilligung = serializers.SerializerMethodField()

    def get_firmen(self, obj):
        return [z.firma.kuerzel for z in obj.firmenzuordnung.select_related("firma").order_by("firma__reihenfolge")]

    def get_firmen_einwilligung(self, obj):
        from .firmen import einwilligung_liegt_vor

        return einwilligung_liegt_vor(obj) if obj.pk else False

    # Nur beim Anlegen: Hausarzt aus der Ärzteliste (wird als Zuordnung „Hausarzt“ gespeichert)
    aufnahme_hausarzt = serializers.PrimaryKeyRelatedField(queryset=Arzt.objects.all(), required=False,
                                                           allow_null=True, write_only=True)
    # Nur beim Anlegen (Wunsch 27.10.2026): Bezugspersonen gleich mit erfassen statt als „Telefon 2“
    aufnahme_bezugspersonen = serializers.ListField(child=serializers.DictField(), required=False, write_only=True,
                                                    max_length=5)

    class Meta:
        model = Patient
        fields = [
            "id", "nummer", "nachname", "vorname", "geburtsdatum", "geschlecht",
            "strasse", "plz", "ort", "telefon", "telefon2", "email",
            "versicherungsart", "beihilfe", "zusatz_stationaer", "krankenkasse", "versichertennummer", "hausarzt",
            "ueberweisung_durch", "groesse_cm", "katheter", "versorger", "ansprechpartner", "nickelallergie",
            "kein_katheter", "kein_versorger",
            "diagnose", "therapie", "empfehlung", "befunde", "bemerkung",
            "abgeschlossen_am", "abschluss_anlass", "abschluss_notiz", "ist_abgeschlossen", "ist_test",
            "ist_eingeschraenkt", "eingeschraenkt_am", "aufbewahrung",
            "angelegt_am", "angelegt_von_name", "geaendert_am", "kopf", "firmen", "firmen_einwilligung",
            "aufnahme_gewicht_kg", "aufnahme_gemessen_am", "aufnahme_quelle", "aufnahme_hausarzt",
            "aufnahme_bezugspersonen",
        ]
        read_only_fields = ["abgeschlossen_am", "abschluss_anlass", "abschluss_notiz", "angelegt_am", "geaendert_am",
                            "eingeschraenkt_am"]

    def get_angelegt_von_name(self, obj):
        return benutzername(obj.angelegt_von)

    def get_aufbewahrung(self, obj):
        """Aufbewahrungsfrist (nur bei abgeschlossenen Akten): bis wann, verlängert, abgelaufen."""
        if not obj.pk or not obj.ist_abgeschlossen or (self.context.get("view") and self.context["view"].action == "list"):
            return None
        return obj.aufbewahrung()

    def get_kopf(self, obj):
        """Kerndaten für den Patientenkopf (nur in der Einzelansicht)."""
        if self.context.get("view") and self.context["view"].action == "list":
            return None
        from infusionen.models import Infusionsplan

        letzte = obj.letzte_messung()
        plan = obj.infusionsplaene.filter(status=Infusionsplan.Status.AKTUELL).first()
        entwurf = obj.infusionsplaene.filter(status=Infusionsplan.Status.ENTWURF).order_by("-erstellt_am").first()
        termin = sichtbare_termine(obj.termine.filter(erledigt_am__isnull=True, faellig_am__gte=timezone.localdate())).first()
        historie = _historie(obj)  # Verlauf der Akte einmal laden statt je Textfeld (Versionsangaben)
        return {
            "gewicht": {"kg": letzte.gewicht_kg, "am": letzte.gemessen_am} if letzte else None,
            "gewichtstrend": obj.gewichtstrend(),
            "bmi": obj.bmi,
            "katheter": obj.katheter.wert if obj.katheter_id else ("kein" if obj.kein_katheter else None),
            "versorger": obj.versorger.name if obj.versorger_id else ("kein" if obj.kein_versorger else None),
            "kein_katheter": obj.kein_katheter,
            "kein_versorger": obj.kein_versorger,
            # Wem darf Auskunft gegeben werden (Schweigepflichtentbindung), für Telefonate sofort sichtbar
            "auskunft": [
                {"id": b.id, "name": b.name, "beziehung": b.beziehung.wert if b.beziehung_id else None,
                 "telefon": b.telefon or b.mobil}
                for b in obj.bezugspersonen.filter(aktiv=True, auskunft_erlaubt=True).select_related("beziehung")
            ],
            "hausarzt": next((
                {"id": z.arzt_id, "name": z.arzt.name, "praxis": z.arzt.praxis, "telefon": z.arzt.telefon}
                for z in obj.aerzte.filter(aktiv=True, rolle=PatientArzt.Rolle.HAUSARZT).select_related("arzt")
            ), None),
            "ansprechpartner": obj.ansprechpartner.name if obj.ansprechpartner_id else None,
            "ansprechpartner_telefon": (obj.ansprechpartner.telefon or obj.ansprechpartner.mobil)
            if obj.ansprechpartner_id else None,
            "nickelallergie": obj.nickelallergie,
            # Erklärungen zum Datenschutz, nachgehalten wie die Nickelallergie (nicht erfasst / liegt vor / widerrufen)
            "erklaerungen": _erklaerungen_kopf(obj),
            "datenschutz_anfragen": obj.datenschutzanfragen.filter(erledigt_am__isnull=True).count(),
            "aktueller_plan": {"id": plan.id, "gueltig_ab": plan.gueltig_ab, "kcal": plan.kcal,
                               "laufzeit_h": plan.laufzeit_h} if plan else None,
            # Offener Entwurf: Aktenkopf zeigt „Entwurf fortsetzen“ statt „Neuer Plan“ (Vorschlag „Erfassen“, 08.10.2026)
            "plan_entwurf": {"id": entwurf.id, "erstellt_am": entwurf.erstellt_am} if entwurf else None,
            # „Kein Infusionsplan nötig“ bestätigt (Ergänzung zur Fehlerliste 02.10.2026)
            "kein_plan": {"grund": obj.kein_plan_grund, "am": obj.kein_plan_am,
                          "von": benutzername(obj.kein_plan_von)} if obj.kein_plan else None,
            "naechster_termin": (
                {"id": termin.id, "art": termin.art, "titel": termin.titel, "faellig_am": termin.faellig_am,
                 "uhrzeit": termin.uhrzeit, "ort": termin.ort.wert if termin.ort_id else None,
                 "bei": termin.bei} if termin else None
            ),
            "versionen": {feld: _versionskopf(obj, feld, historie) for feld in TEXTFELDER},
            # Hinweise wie in der Patientenliste (F119), dazu die fehlenden Angaben (F186) – zum Anzeigen mit
            # HinweisChips im Aktenkopf; ausgeblendete stehen unter ``hinweise_stumm``
            **_hinweise_kopf(obj),
            # Schnellerfassung (S02): letzter Kontakt im Kontextkasten; Merkliste (S05): Stern im Aktenkopf
            "letzter_kontakt": obj.kontakte.filter(storniert_am__isnull=True).aggregate(z=Max("zeitpunkt"))["z"],
            "gemerkt": _gemerkt(self.context.get("request"), obj),
            "zaehler": {
                "kontakte": obj.kontakte.count(),
                "gewichte": obj.gewichte.count(),
                "dokumente": obj.dokumente.filter(ausgeblendet=False).count(),
                "termine_offen": obj.termine.filter(erledigt_am__isnull=True).count(),
                "infusionsplaene": obj.infusionsplaene.count(),
                "bezugspersonen": obj.bezugspersonen.filter(aktiv=True).count(),
                "aerzte": obj.aerzte.filter(aktiv=True).count(),
                "erklaerungen": obj.erklaerungen.count(),
                # eigene Reiter seit 07.10.2026 (F121): Zähler für Diagnosen, Labor, BIA und Berichte
                "diagnosen": obj.diagnosen.filter(aktiv=True).count(),
                # Medikamentenplan (Wunsch 11.10.2026): Zähler der aktuell eingenommenen Medikamente
                "medikamente": obj.medikamente.filter(aktiv=True).count(),
                "laborbefunde": obj.laborbefunde.count(),
                "bia_messungen": obj.bia_messungen.count(),
                "berichte": obj.berichte.count(),
                # Korrespondenz (14.10.2026): alle Schreiben der Akte
                "korrespondenz": obj.korrespondenz.count(),
                # Behandlungsfälle der RGC (26.10.2026): offene Fälle
                "faelle": obj.faelle.filter(status="offen").count(),
                # eigene Reiter der RGC (21.11.2026): Eingriffe und Dokumente je Dokumenttyp mit Kennung
                "eingriffe": obj.eingriffe.filter(aktiv=True).count(),
                "dokumentarten": dict(obj.dokumente.filter(ausgeblendet=False).exclude(typ__kennung="")
                                      .exclude(typ__isnull=True).values("typ__kennung")
                                      .annotate(n=Count("id")).values_list("typ__kennung", "n")),
                # Katheter-Historie (F196): erfasste Katheter (ohne zurückgenommene)
                "katheter": obj.katheter_eintraege.filter(aktiv=True).count(),
            },
        }

    def validate(self, attrs):
        aufnahme = {k: attrs.pop(k) for k in ("aufnahme_gewicht_kg", "aufnahme_gemessen_am", "aufnahme_quelle")
                    if k in attrs}
        if aufnahme and self.instance is not None:
            raise serializers.ValidationError({"aufnahme_gewicht_kg": "Nur beim Anlegen möglich."})
        hausarzt = attrs.pop("aufnahme_hausarzt", None)
        if hausarzt is not None:
            if self.instance is not None:
                raise serializers.ValidationError({"aufnahme_hausarzt": "Nur beim Anlegen möglich; danach unter „Ärzte“."})
            if not hausarzt.aktiv:
                raise serializers.ValidationError({"aufnahme_hausarzt": "Dieser Arzt ist deaktiviert."})
            self.aufnahme_hausarzt = hausarzt
        personen = attrs.pop("aufnahme_bezugspersonen", None) or []
        if personen and self.instance is not None:
            raise serializers.ValidationError({"aufnahme_bezugspersonen": "Nur beim Anlegen möglich; danach unter „Kontaktpersonen“."})
        self.aufnahme_bezugspersonen = []
        fehler = {}
        for i, daten in enumerate(personen):
            s = BezugspersonSerializer(data={k: v for k, v in daten.items() if k != "patient"}, context=self.context)
            s.fields["patient"].required = False
            if s.is_valid():
                self.aufnahme_bezugspersonen.append(s.validated_data)
            else:
                fehler.update({f"aufnahme_bezugspersonen.{i}.{k}": v for k, v in s.errors.items()})
        if fehler:
            raise serializers.ValidationError(fehler)
        # Wer einen Katheter bzw. Versorger wählt, hebt „kein“ auf (und umgekehrt leert „kein“ die Auswahl nicht stillschweigend)
        if attrs.get("katheter") is not None and "kein_katheter" not in attrs:
            attrs["kein_katheter"] = False
        if attrs.get("versorger") is not None and "kein_versorger" not in attrs:
            attrs["kein_versorger"] = False
        if aufnahme.get("aufnahme_gewicht_kg") is not None:
            messung = Gewichtsmessung(
                gewicht_kg=aufnahme["aufnahme_gewicht_kg"],
                gemessen_am=aufnahme.get("aufnahme_gemessen_am") or timezone.localdate(),
                quelle=aufnahme.get("aufnahme_quelle") or Gewichtsmessung.Quelle.TELEFONISCH,
            )
            try:
                messung.clean()
            except DjangoValidationError as fehler:
                raise serializers.ValidationError({"aufnahme_gewicht_kg": fehler.messages})
            self.aufnahme_messung = messung
        attrs = super().validate(attrs)
        for feld, liste in (("katheter", Auswahlwert.Liste.KATHETER),):
            wert = attrs.get(feld)
            if wert is not None and wert.liste != liste:
                raise serializers.ValidationError({feld: "Ungültiger Wert für diese Liste."})
        return attrs


def _gemerkt(request, patient) -> bool:
    from .models import Merkeintrag

    user = getattr(request, "user", None)
    if user is None or not user.is_authenticated:
        return False
    return Merkeintrag.objects.filter(benutzer=user, patient=patient, art=Merkeintrag.Art.MERKLISTE).exists()


def _erklaerungen_kopf(patient) -> dict:
    """{"stand": {art: {status, am, id}}, "pflicht": [...], "fehlt": [...]} für den Patientenkopf."""
    from stammdaten.models import Einstellungen

    from .datenschutz import stand_daten

    stand = stand_daten(patient)
    pflicht = Einstellungen.aktuell().pflicht_erklaerungen
    return {"stand": stand, "pflicht": pflicht,
            "fehlt": [art for art in pflicht if stand[art]["status"] != "liegt_vor"]}


def _datum(text: str):
    """„14.03.1968“ oder „1968-03-14“ als Datum, sonst None."""
    from datetime import datetime

    for muster in ("%d.%m.%Y", "%Y-%m-%d", "%d.%m.%y"):
        try:
            return datetime.strptime(text, muster).date()
        except ValueError:
            continue
    return None


# Bemerkung seit 03.10.2026 sichtbar (Klärung U5) – mit Versionen wie Diagnose, Therapie und Empfehlung
TEXTFELDER = ("diagnose", "therapie", "empfehlung", "befunde", "bemerkung")


class TextKonflikt(serializers.ValidationError):
    status_code = status.HTTP_409_CONFLICT

    def __init__(self, text):
        super().__init__({"fehler": text})


def _historie(patient) -> list:
    return list(patient.history.order_by("history_date", "history_id").select_related("history_user"))


def feldversionen(patient, feld: str, historie: list | None = None) -> list:
    """Fassungen eines Textfelds (neueste zuerst): Version, Zeitpunkt, Person, Text. ``historie``: schon geladener
    Verlauf der Akte (``_historie``), wenn mehrere Felder ausgewertet werden."""
    fassungen = []
    vorher = None
    for h in (historie if historie is not None else _historie(patient)):
        text = getattr(h, feld)
        if text != vorher and (text or vorher is not None):
            fassungen.append({"version": len(fassungen) + 1, "zeitpunkt": h.history_date,
                              "person": benutzername(h.history_user), "text": text})
        vorher = text
    return list(reversed(fassungen))


def _versionskopf(patient, feld, historie: list | None = None):
    """„Version 12 · geändert 12.08.2026, 15:12 von Dr. M. Berger“"""
    fassungen = feldversionen(patient, feld, historie)
    if not fassungen:
        return None
    return {"version": fassungen[0]["version"], "zeitpunkt": fassungen[0]["zeitpunkt"], "person": fassungen[0]["person"]}


class PatientFilter(filters.FilterSet):
    status = filters.ChoiceFilter(
        choices=[("in_betreuung", "In Betreuung"), ("abgeschlossen", "Abgeschlossen")], method="filter_status"
    )
    test = filters.ChoiceFilter(choices=[("nur", "nur Testpatienten"), ("ohne", "ohne Testpatienten")],
                                method="filter_test")
    suche = filters.CharFilter(method="filter_suche", label="Name, Vorname, Ort, Patientennummer oder Geburtsdatum")
    pruefen = filters.ChoiceFilter(
        choices=[("altdokumente", "Altdokumente prüfen"), ("nickelallergie", "Nickelallergie nicht erfasst"),
                 ("kein_versorger", "Versorger nicht erfasst"),
                 ("ohne_plan", "Kein Infusionsplan (und nicht als „kein Plan nötig“ bestätigt)"),
                 ("kein_kontakt", "Kontakt fällig (bald fällig und überfällig)"),
                 ("kontakt_bald", "Kontakt bald fällig"), ("kontakt_ueberfaellig", "Kontakt überfällig"),
                 ("wiedereinbestellung", "Wiedereinbestellung fällig (Kontakt fällig, kein Termin geplant)"),
                 ("erklaerungen", "Erklärungen zum Datenschutz fehlen"),
                 ("abschluss_pruefen", "Abschluss prüfen (lange kein Kontakt)"),
                 # fehlende Angaben (F186)
                 ("ohne_telefon", "Keine Telefonnummer"), ("ohne_hausarzt", "Kein Hausarzt erfasst"),
                 ("ohne_diagnose", "Keine Diagnose"), ("ohne_gewicht", "Kein aktuelles Gewicht"),
                 ("termin_ohne_ort", "Praxistermin ohne Ort"),
                 ("labor_faellig", "Laborbefund fehlt oder ist zu alt"),
                 ("bia_faellig", "BIA-Messung fehlt oder ist zu alt")],
        method="filter_pruefen",
    )

    class Meta:
        model = Patient
        fields = ["versorger", "ansprechpartner", "katheter", "nickelallergie"]

    def filter_pruefen(self, qs, name, wert):
        from .models import Dokument

        if wert == "altdokumente":
            return qs.filter(id__in=Dokument.objects.filter(typ_geprueft=False, ausgeblendet=False).values("patient_id"))
        if wert == "nickelallergie":
            from .kennzahlen import nickel_offen

            return nickel_offen(qs)
        if wert == "kein_versorger":
            # „kein Versorger“ (bewusst keiner) ist kein offener Punkt
            return qs.filter(versorger__isnull=True, kein_versorger=False)
        if wert == "ohne_plan":
            return ohne_plan(qs)
        if wert in ("kein_kontakt", "kontakt_bald", "kontakt_ueberfaellig", "wiedereinbestellung"):
            return kontakt_filter(qs, wert)  # S04: zwei Stufen „bald fällig“ und „überfällig“
        if wert == "erklaerungen":
            return qs.filter(id__in=ohne_pflicht_erklaerungen(qs.order_by()))
        if wert == "abschluss_pruefen":
            return qs.filter(id__in=abschluss_pruefen(Patient.objects.all()).values("id"))
        if wert in ("labor_faellig", "bia_faellig"):
            return befund_filter(qs, wert)  # F120: Befund fehlt oder ist älter als die eingestellte Grenze
        from .luecken import FILTER, filter_ids

        if wert in FILTER.values():
            return qs.filter(id__in=filter_ids(qs.order_by(), wert))  # F186: fehlende Angaben
        return qs

    def filter_status(self, qs, name, wert):
        return qs.filter(abgeschlossen_am__isnull=(wert == "in_betreuung"))

    def filter_suche(self, qs, name, wert):
        for wort in wert.split():
            datum = _datum(wort)
            if datum:
                qs = qs.filter(geburtsdatum=datum)
            elif wort.isdigit():
                qs = qs.filter(nummer=int(wort))
            else:
                qs = qs.filter(Q(nachname__icontains=wort) | Q(vorname__icontains=wort) | Q(ort__icontains=wort))
        return qs

    def filter_test(self, qs, name, wert):
        return qs.filter(ist_test=(wert == "nur"))


class PatientViewSet(DatenschutzAktionen, mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
                     mixins.UpdateModelMixin, viewsets.GenericViewSet):
    """
    Liste: ``?status=in_betreuung|abgeschlossen``, ``schnellfilter=hinweise|gewichtsverlust|termin_woche``,
    ``suche``, ``versorger``, ``ansprechpartner``, ``katheter``, ``nickelallergie``, ``pruefen``,
    ``ordering=letzter_kontakt|-letzter_kontakt|nachname|nummer|geburtsdatum`` (Standard: letzter Kontakt, neueste zuerst).
    """

    permission_classes = [AktenRecht]
    filterset_class = PatientFilter
    ordering_fields = ["nachname", "nummer", "geburtsdatum", "geaendert_am", "letzter_kontakt", "abgeschlossen_am"]

    def get_queryset(self):
        qs = patienten_fuer(self.request.user).select_related("versorger", "ansprechpartner", "katheter",
                                                              "angelegt_von").prefetch_related("firmenzuordnung__firma")
        if self.action == "list":
            qs = qs.annotate(letzter_kontakt=Max("kontakte__zeitpunkt",
                                                 filter=Q(kontakte__storniert_am__isnull=True)))
            if not self.request.query_params.get("ordering"):
                qs = qs.order_by(F("letzter_kontakt").desc(nulls_last=True), "nachname", "vorname")
        return qs

    def get_serializer_class(self):
        return PatientListSerializer if self.action == "list" else PatientSerializer

    def list(self, request, *args, **kwargs):
        qs = self.filter_queryset(self.get_queryset())
        ordnung = request.query_params.get("ordering", "")
        if ordnung.lstrip("-") in ("letzter_kontakt", "abgeschlossen_am"):
            # Akten ohne Kontakt bzw. Abschluss stehen immer am Ende, bei gleichem Wert nach Name
            feld = F(ordnung.lstrip("-"))
            qs = qs.order_by(feld.desc(nulls_last=True) if ordnung.startswith("-") else feld.asc(nulls_last=True),
                             "nachname", "vorname")
        art = request.query_params.get("schnellfilter")
        if art in ("hinweise", "gewichtsverlust", "termin_woche"):
            qs = qs.filter(id__in=schnellfilter(qs, art))
        seite = self.paginate_queryset(qs)
        eintraege = seite if seite is not None else list(qs)
        context = self.get_serializer_context()
        context["kennzahlen"] = kennzahlen(eintraege, liste=True)
        daten = PatientListSerializer(eintraege, many=True, context=context).data
        return self.get_paginated_response(daten) if seite is not None else Response(daten)

    @action(detail=False, methods=["get"])
    def zaehler(self, request):
        """Zahlen für „In Betreuung“, „Abgeschlossen“ und die Schnellfilter (Testpatienten zählen nicht)."""
        qs = patienten_fuer(request.user)
        if request.user.ist_test:
            return Response(zaehler(qs))
        daten = zaehler(qs.filter(ist_test=False))
        # Testpatienten zählen nicht mit, stehen aber in der Liste. Die Administration sieht ihre Anzahl
        # getrennt daneben (Festlegung 01.10.2026: nur für den Admin), alle anderen nur die echten Zahlen.
        if getattr(request.user, "rolle", None) == Rolle.ADMIN:
            test = qs.filter(ist_test=True)
            daten["testpatienten"] = {
                "in_betreuung": test.filter(abgeschlossen_am__isnull=True).count(),
                "abgeschlossen": test.filter(abgeschlossen_am__isnull=False).count(),
            }
        return Response(daten)

    @action(detail=False, methods=["get"], url_path="naechste-nummer")
    def naechste_nummer(self, request):
        """„Nr. 0300 wird automatisch vergeben“ (Entwurf 12). ``?testpatient=1``: Nummer für einen Testpatienten.
        ``testpatient_fest``: Diese Person legt immer Testpatienten an (Testbenutzer, Admin)."""
        test = legt_testpatienten_an(request.user, wahr(request.query_params.get("testpatient")))
        return Response({"nummer": Patient.naechste_nummer(test), "testpatient": test,
                         "testpatient_fest": legt_testpatienten_an(request.user)})

    @transaction.atomic
    def perform_create(self, serializer):
        # Testbenutzer und Admins legen nur Testpatienten an; alle anderen können es wählen ({"testpatient": true})
        test = legt_testpatienten_an(self.request.user, wahr(self.request.data.get("testpatient")))
        patient = serializer.save(angelegt_von=self.request.user, ist_test=test)
        messung = getattr(serializer, "aufnahme_messung", None)
        if messung is not None:
            messung.patient = patient
            messung.erfasst_von = self.request.user
            messung.save()
        hausarzt = getattr(serializer, "aufnahme_hausarzt", None)
        if hausarzt is not None:
            PatientArzt.objects.create(patient=patient, arzt=hausarzt, rolle=PatientArzt.Rolle.HAUSARZT,
                                       angelegt_von=self.request.user)
        for daten in getattr(serializer, "aufnahme_bezugspersonen", []):
            Bezugsperson.objects.create(**{**daten, "patient": patient, "angelegt_von": self.request.user})
        # Firmen (11.10.2026): ohne Angabe die aktive; mehrere nur mit Einwilligung (Datum der Unterschrift)
        firmen = self.request.data.get("firmen")
        if isinstance(firmen, list) and firmen:
            self._firmen_setzen(patient, firmen, self.request.data.get("einwilligung_am"))

    def _firmen_setzen(self, patient, firmen, einwilligung):
        from datetime import date

        from .firmen import FirmenFehler, firmen_setzen

        try:
            am = date.fromisoformat(str(einwilligung)) if einwilligung else None
        except ValueError:
            raise serializers.ValidationError({"einwilligung_am": "Bitte ein gültiges Datum angeben."})
        if am is not None and am > timezone.localdate():
            raise serializers.ValidationError({"einwilligung_am": "Das Datum liegt in der Zukunft."})
        try:
            neu, weg = firmen_setzen(patient, [str(k) for k in firmen], self.request.user, am)
        except FirmenFehler as f:
            raise serializers.ValidationError({f.feld: f.text})
        if neu or weg:
            protokolliere(SystemEreignis.Art.AKTE_FIRMEN, self.request, objekt=akte_text(patient),
                          hinzu=neu, entfernt=weg, patient_id=patient.id)
        return neu, weg

    @action(detail=True, methods=["post"])
    def firmen(self, request, pk=None):
        """Firmen der Akte setzen (Anforderung 11.10.2026): ``{"firmen": ["dskm", "rg"], "einwilligung_am"?: "JJJJ-MM-TT"}``.
        Mehrere Firmen nur mit erfasster Einwilligung zum Austausch; Recht „Akten bearbeiten“."""
        patient = self.get_object()
        if not request.user.hat_recht("akten_bearbeiten"):
            return Response({"fehler": "Dafür fehlt das Recht „Akten bearbeiten“."}, status=status.HTTP_403_FORBIDDEN)
        pruefe_schreibbereich(request.user, patient)
        firmen = request.data.get("firmen") if isinstance(request.data, dict) else None
        if not isinstance(firmen, list):
            return Response({"firmen": "Bitte die Firmen als Liste angeben."}, status=status.HTTP_400_BAD_REQUEST)
        with transaction.atomic():
            self._firmen_setzen(patient, firmen, request.data.get("einwilligung_am"))
        return Response(PatientSerializer(patient, context=self.get_serializer_context()).data)

    @action(detail=True, methods=["get"])
    def versionen(self, request, pk=None):
        """Fassungen von Diagnose, Therapie oder Empfehlung (Entwurf 5 · „Versionen“)."""
        feld = request.query_params.get("feld")
        if feld not in TEXTFELDER:
            return Response({"feld": f"Erlaubt: {', '.join(TEXTFELDER)}."}, status=status.HTTP_400_BAD_REQUEST)
        fassungen = feldversionen(self.get_object(), feld)
        return Response({"feld": feld, "version": fassungen[0]["version"] if fassungen else 0, "fassungen": fassungen})

    def perform_update(self, serializer):
        pruefe_schreibbereich(self.request.user, serializer.instance)
        serializer.instance.pruefe_bearbeitbar()
        self._pruefe_textversion(serializer.instance)
        serializer.save()

    def _pruefe_textversion(self, patient):
        """Gleichzeitig bearbeitete Texte (Therapie, Empfehlung, …): ``basis_version`` = Fassung, auf der die Änderung
        aufbaut. Hat inzwischen jemand anderes gespeichert, wird nichts überschrieben (409)."""
        basis = self.request.data.get("basis_version") if isinstance(self.request.data, dict) else None
        felder = [f for f in TEXTFELDER if f in self.request.data] if basis is not None else []
        if not felder:
            return
        # Sperre bis zum Ende der Anfrage: zwei gleichzeitige Speicherungen prüfen nacheinander
        list(Patient.objects.select_for_update().filter(pk=patient.pk).values_list("pk"))
        for feld in felder:
            kopf = _versionskopf(patient, feld)
            if str(kopf["version"] if kopf else 0) != str(basis):
                wer = f" von {kopf['person']}" if kopf and kopf["person"] else ""
                raise TextKonflikt(f"Der Text wurde inzwischen{wer} geändert (Fassung {kopf['version'] if kopf else 0}). "
                                   "Bitte neu laden und die Änderung erneut eintragen – sonst ginge die andere Fassung "
                                   "verloren.")

    @action(detail=False, methods=["get"])
    def doppelte(self, request):
        """Mögliche Doppelungen vor dem Anlegen: gleiches Geburtsdatum und ähnlicher Name.

        Erweitert 16.10.2026 (``patienten/dubletten.py``): Schreibweisen vergleichbar (Umlaute/ß, Akzente, Groß/Klein,
        Bindestrich/Leerzeichen, Namenszusätze), Vor-/Nachname vertauscht, kleine Tippfehler, gleicher Name mit
        vertauschtem Tag/Monat. Abgeschlossene Akten zählen mit. Jeder Treffer hat ``grund`` und ``rang`` (exakte zuerst).
        Vorfilter per Geburtsdatum in der Datenbank, Feinvergleich in Python.

        ``?hinweise=1`` liefert statt der Liste ``{"treffer": [...], "eingeschraenkt": Text|null}``: Gibt es eine
        passende Akte, deren Verarbeitung eingeschränkt ist (Art. 18 DSGVO) und die diese Person nicht sehen darf,
        steht dort nur ein Hinweis ohne Namen, Nummer oder sonstige Angaben."""
        from .dubletten import EINGESCHRAENKT_HINWEIS, GRUND, bewerte, tag_monat_getauscht

        mit_hinweisen = wahr(request.query_params.get("hinweise"))
        leer = {"treffer": [], "eingeschraenkt": None} if mit_hinweisen else []
        nach = (request.query_params.get("nachname") or "").strip()
        vor = (request.query_params.get("vorname") or "").strip()
        try:
            geb = serializers.DateField().to_internal_value(request.query_params.get("geburtsdatum") or "")
        except serializers.ValidationError:
            return Response(leer)
        daten = [geb]
        getauscht = tag_monat_getauscht(geb)
        if getauscht is not None:
            daten.append(getauscht)

        def kandidaten(qs):
            """(Rang, Patient) aller passenden Akten, jede nur einmal (Firmen-Verknüpfung kann Zeilen doppeln)."""
            gesehen, treffer = set(), []
            for p in qs.filter(geburtsdatum__in=daten).order_by("nachname", "vorname", "id"):
                if p.id in gesehen:
                    continue
                gesehen.add(p.id)
                rang = bewerte(nach, vor, geb, p.nachname, p.vorname, p.geburtsdatum)
                if rang is not None:
                    treffer.append((rang, p))
            return treffer

        # Bereich wie überall (Testpatienten, Firma, eingeschränkte nur mit laufender Einsicht); abgeschlossene Akten
        # sind darin enthalten – nur die Patientenliste filtert nach Status
        treffer = sorted(kandidaten(self.get_queryset()), key=lambda t: (t[0], t[1].nachname, t[1].vorname, t[1].id))[:10]
        zeilen = PatientListSerializer([p for _, p in treffer], many=True).data
        for zeile, (rang, _) in zip(zeilen, treffer):
            zeile["grund"] = GRUND[rang]
            zeile["rang"] = rang
        if not mit_hinweisen:
            return Response(zeilen)
        # eingeschränkte Akten (Art. 18), die diese Person nicht sieht: nur ein Hinweis, keine Angaben zur Akte.
        # Bereich wie sonst auch (Testpatienten, Firma); gemeldet nur bei gleichem Geburtsdatum und passendem Namen,
        # der Text nennt aber nur das Geburtsdatum (unklar, ob mehr gesagt werden darf → docs/BACKEND-FUNKTIONEN.md F15)
        verborgen = patienten_fuer(request.user, eingeschraenkte=True).filter(
            eingeschraenkt_am__isnull=False, geburtsdatum=geb).exclude(id__in=patienten_fuer(request.user).values("id"))
        hinweis = EINGESCHRAENKT_HINWEIS if kandidaten(verborgen) else None
        return Response({"treffer": zeilen, "eingeschraenkt": hinweis})

    @action(detail=True, methods=["post"], permission_classes=[AbschlussRecht])
    def abschliessen(self, request, pk=None):
        patient = self.get_object()
        # Akten abschließen dürfen Admins auch bei echten Akten (Festlegung 02.10.2026)
        pruefe_schreibbereich(request.user, patient, recht="akten_abschliessen")
        patient.pruefe_bearbeitbar()
        anlass = request.data.get("anlass")
        if anlass not in Patient.Abschlussanlass.values:
            return Response({"anlass": "Bitte Anlass wählen."}, status=status.HTTP_400_BAD_REQUEST)
        datum = timezone.localdate()
        if request.data.get("datum"):
            try:
                datum = serializers.DateField().to_internal_value(request.data["datum"])
            except serializers.ValidationError as fehler_datum:
                return Response({"datum": fehler_datum.detail}, status=status.HTTP_400_BAD_REQUEST)
            if datum > timezone.localdate():
                return Response({"datum": ["Das Datum liegt in der Zukunft."]}, status=status.HTTP_400_BAD_REQUEST)
            # sonst beginnt die Aufbewahrung zu früh und die Akte wird vorzeitig löschbar
            angelegt = timezone.localtime(patient.angelegt_am).date()
            if datum < angelegt:
                return Response({"datum": [f"Das Datum liegt vor dem Anlegen der Akte ({angelegt:%d.%m.%Y})."]},
                                status=status.HTTP_400_BAD_REQUEST)
        patient.abgeschlossen_am = datum
        patient.abschluss_anlass = anlass
        patient.abschluss_notiz = str(request.data.get("notiz", ""))[:2000]
        patient.save()
        protokolliere(SystemEreignis.Art.AKTE_ABGESCHLOSSEN, request, objekt=patient.nummer, anlass=anlass,
                      name=f"{patient.nachname}, {patient.vorname}", patient_id=patient.id)
        patient.refresh_from_db()
        return Response(PatientSerializer(patient, context=self.get_serializer_context()).data)

    @action(detail=True, methods=["post"], url_path="kein-plan")
    def kein_plan(self, request, pk=None):
        """„Kein Infusionsplan nötig“ bestätigen oder aufheben (Ergänzung zur Fehlerliste 02.10.2026):
        ``{"kein_plan": true, "grund": "…"}`` unterdrückt den Hinweis „Kein Infusionsplan“ und die Warnung „Plan älter
        als …“ (Patientenliste, Startseite, Kalender, Übersicht der Pläne); ``{"kein_plan": false}`` hebt es auf.
        Recht „Akten bearbeiten“; Admins nur bei Testpatienten. Steht im Verlauf der Akte."""
        patient = self.get_object()
        pruefe_schreibbereich(request.user, patient)
        patient.pruefe_bearbeitbar()
        wert = request.data.get("kein_plan")
        if not isinstance(wert, bool):
            return Response({"kein_plan": "Bitte true oder false."}, status=status.HTTP_400_BAD_REQUEST)
        grund = str(request.data.get("grund") or "").strip()
        if len(grund) > 300:
            return Response({"grund": "Höchstens 300 Zeichen."}, status=status.HTTP_400_BAD_REQUEST)
        patient.kein_plan = wert
        patient.kein_plan_grund = grund if wert else ""
        patient.kein_plan_am = timezone.now() if wert else None
        patient.kein_plan_von = request.user if wert else None
        patient._history_user = request.user
        patient.save(update_fields=["kein_plan", "kein_plan_grund", "kein_plan_am", "kein_plan_von", "geaendert_am"])
        patient.refresh_from_db()
        return Response(PatientSerializer(patient, context=self.get_serializer_context()).data)

    @action(detail=True, methods=["get", "post"], url_path="hinweis-ruhe")
    def hinweis_ruhe(self, request, pk=None):
        """Einen Hinweis der Akte wegklicken oder wieder einschalten (Wunsch 07.10.2026, F119).

        ``GET`` liefert die laufenden und die früheren Stummschaltungen.
        ``POST {"art": "labor", "monate": 3, "grund": "…"}`` schaltet den Hinweis für 3 Monate stumm;
        ``{"art": "labor", "dauerhaft": true, "grund": "…"}`` heißt „nicht mehr nötig“ – der Hinweis bleibt weg,
        bis jemand ihn zurückholt. ``{"art": "labor", "aufheben": true}`` holt ihn zurück.

        Recht „Akten bearbeiten“; Admins nur bei Testpatienten. Steht im Verlauf der Akte."""
        patient = self.get_object()
        if request.method == "GET":
            return Response(HinweisruheSerializer(
                patient.hinweisruhe.select_related("gesetzt_von", "aufgehoben_von"), many=True).data)
        pruefe_schreibbereich(request.user, patient)
        patient.pruefe_bearbeitbar()
        art = str(request.data.get("art") or "")
        if art not in Hinweisruhe.Art.values:
            return Response({"art": "Unbekannter Hinweis."}, status=status.HTTP_400_BAD_REQUEST)
        laufend = patient.hinweisruhe.filter(art=art, aufgehoben_am__isnull=True).first()
        if wahr(request.data.get("aufheben")):
            if laufend is None:
                return Response({"fehler": "Dieser Hinweis ist nicht stummgeschaltet."},
                                status=status.HTTP_400_BAD_REQUEST)
            laufend._history_user = request.user
            laufend.aufheben(request.user)
            return Response(HinweisruheSerializer(laufend).data)
        grund = str(request.data.get("grund") or "").strip()
        if len(grund) > 300:
            return Response({"grund": "Höchstens 300 Zeichen."}, status=status.HTTP_400_BAD_REQUEST)
        dauerhaft = wahr(request.data.get("dauerhaft"))
        bis = None
        if not dauerhaft:
            try:
                monate = int(request.data.get("monate"))
            except (TypeError, ValueError):
                monate = 0
            if monate not in Hinweisruhe.FRISTEN:
                return Response({"monate": f"Bitte eine Frist wählen: "
                                           f"{', '.join(str(m) for m in Hinweisruhe.FRISTEN)} Monate – "
                                           f"oder „nicht mehr nötig“."}, status=status.HTTP_400_BAD_REQUEST)
            bis = plus_monate(timezone.localdate(), monate)
        if laufend is not None:
            # schon stumm: die bisherige Stummschaltung endet, die neue tritt an ihre Stelle (beides im Verlauf)
            laufend._history_user = request.user
            laufend.aufheben(request.user)
        ruhe = Hinweisruhe(patient=patient, art=art, bis=bis, grund=grund, gesetzt_von=request.user)
        ruhe.full_clean(exclude=["gesetzt_von"])
        ruhe._history_user = request.user
        ruhe.save()
        return Response(HinweisruheSerializer(ruhe).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="wieder-oeffnen", permission_classes=[WiederOeffnenRecht])
    def wieder_oeffnen(self, request, pk=None):
        patient = self.get_object()
        if not patient.ist_abgeschlossen:
            return Response({"fehler": "Akte ist nicht abgeschlossen."}, status=status.HTTP_400_BAD_REQUEST)
        if patient.ist_eingeschraenkt:
            return Response({"fehler": "Die Verarbeitung dieser Akte ist eingeschränkt. Bitte zuerst die Einschränkung "
                                       "aufheben (Reiter „Datenschutz“)."}, status=status.HTTP_409_CONFLICT)
        grund = str(request.data.get("grund", "")).strip()
        if not grund:
            return Response({"grund": "Bitte einen Grund angeben."}, status=status.HTTP_400_BAD_REQUEST)
        vorher = patient.abschluss_anlass
        patient.abgeschlossen_am = None
        patient.abschluss_anlass = ""
        patient.abschluss_notiz = ""
        patient._change_reason = f"Wieder geöffnet: {grund}"[:100]  # Feld der Historie fasst 100 Zeichen
        patient.save()
        protokolliere(SystemEreignis.Art.AKTE_GEOEFFNET, request, objekt=patient.nummer, grund=grund,
                      vorheriger_anlass=vorher, name=f"{patient.nachname}, {patient.vorname}", patient_id=patient.id)
        return Response(PatientSerializer(patient, context=self.get_serializer_context()).data)

    @action(detail=True, methods=["get"])
    def pdf(self, request, pk=None):
        """Akte als PDF (F23): Patientendatenblatt mit der aktiven Vorlage, auch für abgeschlossene Akten."""
        from vorlagen.api import pdf_antwort
        from vorlagen.listen import akte_pdf

        patient = self.get_object()
        pdf = akte_pdf(patient)
        protokolliere(SystemEreignis.Art.EXPORT, request, objekt=akte_text(patient), was="Akte", patient_id=patient.id)
        return pdf_antwort(pdf, f"Patientendatenblatt-{patient.nummer}-{timezone.localdate():%Y-%m-%d}.pdf")

    @action(detail=True, methods=["get"])
    def sprechstunde(self, request, pk=None):
        """Unterlagen für die Sprechstunde als PDF (F116): Diagnosen, aktueller Infusionsplan, letzte
        BIA-Messung, letzter Laborbefund, letzte Empfehlung und der Gewichtsstand auf einem Blatt.

        ``?ablegen=1`` legt das Blatt zusätzlich als Dokument in der Akte ab (nur bei offenen Akten und mit
        dem Recht, Einträge zu erfassen)."""
        from vorlagen.api import pdf_antwort
        from vorlagen.listen import sprechstunde_pdf
        from vorlagen.pdf import als_dokument

        patient = self.get_object()
        pdf = sprechstunde_pdf(patient)
        heute = timezone.localdate()
        dateiname = f"Sprechstunde-{patient.nummer}-{heute:%Y-%m-%d}.pdf"
        abgelegt = None
        if wahr(request.query_params.get("ablegen")):
            if not request.user.hat_recht("eintraege_erfassen"):
                raise PermissionDenied("Dafür fehlt das Recht „Kontakte, Gewichte, Termine, Dokumente erfassen“.")
            pruefe_schreibbereich(request.user, patient)
            patient.pruefe_bearbeitbar()
            abgelegt = als_dokument(patient, pdf, f"Unterlagen für die Sprechstunde vom {heute:%d.%m.%Y}",
                                    "Sprechstunde", heute, request.user, dateiname)
        protokolliere(SystemEreignis.Art.SPRECHSTUNDE_ERZEUGT, request, objekt=akte_text(patient),
                      patient_id=patient.id, abgelegt=bool(abgelegt))
        antwort = pdf_antwort(pdf, dateiname)
        if abgelegt is not None:
            antwort["X-EPM-Dokument"] = str(abgelegt.pk)
        return antwort

    @action(detail=True, methods=["get"], url_path="medikationsplan-pdf")
    def medikationsplan_pdf(self, request, pk=None):
        """Medikationsplan als PDF (Wunsch 11.10.2026): Dauer- und Bedarfsmedikation der Akte mit der aktiven
        Vorlage „Medikationsplan“, auch für abgeschlossene Akten."""
        from vorlagen.api import pdf_antwort
        from vorlagen.listen import medikationsplan_pdf

        patient = self.get_object()
        pdf = medikationsplan_pdf(patient)
        protokolliere(SystemEreignis.Art.EXPORT, request, objekt=akte_text(patient), was="Medikationsplan",
                      patient_id=patient.id)
        return pdf_antwort(pdf, f"Medikationsplan-{patient.nummer}-{timezone.localdate():%Y-%m-%d}.pdf")

    @action(detail=True, methods=["post"], permission_classes=[EintragRecht])
    def schreiben(self, request, pk=None):
        """Schreiben an den Patienten aus einer Dokumentvorlage (F172): Patientenaufnahme, Terminbestätigung,
        Reisebescheinigung.

        ``{"art", "ausgabe": "pdf"|"email"|"eml", "termin"?, "tage"?, "attest"?, "ablegen"?, "anlagen"?,
        "betreff"?, "text"?, "an"?}`` – ``pdf`` liefert die PDF, ``email`` Empfänger, Betreff und Text aus der
        Vorlage (zum Anpassen im Dialog), ``eml`` eine fertige E-Mail mit der PDF und den gewählten Anlagen im
        Anhang. ``ablegen`` legt die PDF zusätzlich als Dokument der Akte ab (nur offene Akten)."""
        from vorlagen.felder import Kontext
        from vorlagen.pdf import als_dokument, wasserzeichen_fuer
        from vorlagen.models import Dokumentvorlage, art_name
        from vorlagen.schreiben import ausgeben, dateiname_sicher, schreiben_aus_akte

        patient = self.get_object()
        d = request.data
        art = d.get("art")
        angaben = schreiben_aus_akte(art)
        if angaben is None:
            return Response({"art": "Bitte ein Schreiben wählen."}, status=status.HTTP_400_BAD_REQUEST)
        termin = None
        if angaben["termin"]:
            termin = Termin.objects.filter(patient=patient, pk=d.get("termin") if isinstance(d.get("termin"), int)
                                           else None).select_related("ort").first()
            if termin is None:
                return Response({"termin": "Bitte einen Termin wählen."}, status=status.HTTP_400_BAD_REQUEST)
        tage = d.get("tage")
        if tage not in (None, "") and (not isinstance(tage, int) or isinstance(tage, bool) or not 1 <= tage <= 999):
            return Response({"tage": "Reisedauer in Tagen (1 bis 999)."}, status=status.HTTP_400_BAD_REQUEST)
        ablegen = d.get("ablegen") is True and d.get("ausgabe", "pdf") != "email"
        if ablegen:
            pruefe_schreibbereich(request.user, patient)
            patient.pruefe_bearbeitbar()
        name = art_name(art)
        kontext = Kontext(patient=patient, termin=termin, benutzer=request.user)
        heute = timezone.localdate()
        dateiname = dateiname_sicher(f"{name.split(' (')[0]}-{patient.nachname}-{heute:%Y-%m-%d}")
        optionen = {"attest": d.get("attest") is not False, "tage": tage or None} \
            if art == Dokumentvorlage.Art.REISEBESCHEINIGUNG else {}
        antwort, pdf = ausgeben(request, art, kontext, dateiname, f"{name} – {patient.nachname}, {patient.vorname}",
                                wasserzeichen=wasserzeichen_fuer(patient), an=patient.email or "", pdf_optionen=optionen)
        if pdf is None:
            return antwort
        abgelegt = None
        if ablegen:
            titel = name.split(" (")[0] + (f" für den {termin.faellig_am:%d.%m.%Y}" if termin else f" vom {heute:%d.%m.%Y}")
            abgelegt = als_dokument(patient, pdf, titel, "Schreiben", heute, request.user, f"{dateiname}.pdf")
            antwort["X-EPM-Dokument"] = str(abgelegt.pk)
        if art == Dokumentvorlage.Art.TERMINBESTAETIGUNG and d.get("vorschau") is not True:
            _bestaetigung_vermerken(request.user, termin)
        protokolliere(SystemEreignis.Art.EXPORT, request, objekt=akte_text(patient), was=name,
                      ausgabe=d.get("ausgabe", "pdf"), abgelegt=bool(abgelegt), patient_id=patient.id)
        return antwort

    @action(detail=True, methods=["get"], url_path="verlauf/pdf")
    def verlauf_pdf(self, request, pk=None):
        """Verlauf als PDF (F24), mit denselben Filtern wie die Ansicht."""
        from vorlagen.api import pdf_antwort
        from vorlagen.listen import BEREICHE, verlauf_pdf

        patient = self.get_object()
        bereich = request.query_params.get("bereich") or None
        person = request.query_params.get("person") or None
        eintraege = verlauf_eintraege(patient, bereich, person)
        filter_text = " · ".join(t for t in (
            f"Bereich {BEREICHE.get(bereich, bereich)}" if bereich else "",
            f"Person {eintraege[0]['person']}" if person and eintraege else "") if t)
        pdf = verlauf_pdf(patient, eintraege, filter_text)
        protokolliere(SystemEreignis.Art.EXPORT, request, objekt=akte_text(patient), was="Verlauf",
                      bereich=bereich or "", person=person or "", patient_id=patient.id)
        return pdf_antwort(pdf, f"Verlauf-{patient.nummer}-{timezone.localdate():%Y-%m-%d}.pdf")

    @action(detail=True, methods=["get"])
    def verlauf(self, request, pk=None):
        """Alle Fassungen aller Einträge dieser Akte, neueste zuerst (Entwurf 10).

        Filter ``bereich``: stammdaten, diagnose, therapie, empfehlung, befunde, bemerkung, gewichte, kontakte, termine,
        dokumente, infusionsplaene, bezugspersonen, aerzte, erklaerungen, datenschutz, diagnosen, laborbefunde,
        bia_messungen, berichte, korrespondenz, faelle, falldokumente, hinweisruhe, therapieschritte, medikamente, eingriffe,
        katheter, katheter_komplikationen; ``person``: Benutzer-ID. Änderungen an der Akte werden nach Feld auf
        die Bereiche Stammdaten, Diagnose, Therapie, Empfehlung, Befunde und Bemerkung verteilt.
        """
        patient = self.get_object()
        bereich = request.query_params.get("bereich") or None
        person = request.query_params.get("person") or None
        return Response(verlauf_eintraege(patient, bereich, person))


def _bestaetigung_vermerken(user, termin):
    """Terminbestätigung als PDF oder E-Mail erstellt (F185): am Termin vermerken, damit Termin und Tagesliste
    „Bestätigung erstellt am …“ zeigen statt „Bestätigung fehlt“. „PDF ansehen“ (``vorschau``) zählt nicht. Ohne
    Schreibrecht an der Akte (Admin bei echten Akten) oder bei erledigten Terminen bleibt es beim Schreiben."""
    if termin is None or termin.erledigt_am is not None or termin.patient.abgeschlossen_am is not None:
        return
    try:
        pruefe_schreibbereich(user, termin.patient)
    except PermissionError:
        return
    termin.bestaetigung_am = timezone.now()
    termin.bestaetigung_von = user
    termin.bestaetigung_weg = ""
    termin._history_user = user
    termin.save(update_fields=["bestaetigung_am", "bestaetigung_von", "bestaetigung_weg"])


def _aktion(name, h, aenderungen):
    """Fachliche Bezeichnung der Aktion („storniert“, „freigegeben“ …)."""
    felder = {a["feld"] for a in aenderungen}
    if h.history_type == "+":
        return {"dokumente": "hochgeladen"}.get(name, "angelegt")
    if h.history_type == "-":
        return "gelöscht"
    if name == "kontakte" and "storniert_am" in felder:
        return "storniert"
    if name == "termine" and "erledigt_am" in felder:
        return "erledigt"
    if name == "termine" and "bestaetigung_am" in felder \
            and felder <= {"bestaetigung_am", "bestaetigung_von", "bestaetigung_weg"} and h.bestaetigung_am:
        # F185; ohne PDF/E-Mail auf anderem Weg bestätigt (Wunsch 11.10.2026)
        return f"Terminbestätigung {h.get_bestaetigung_weg_display()}" if h.bestaetigung_weg else "Terminbestätigung erstellt"
    if name == "infusionsplaene" and "status" in felder:
        if h.status == "aktuell" and h.abgeschlossen_von_id:
            # der Mediziner hat außerhalb von EPM freigegeben; die eintragende Person hat nur abgeschlossen
            return "nach Freigabe abgeschlossen"
        return {"aktuell": "freigegeben", "abgeloest": "abgelöst"}.get(h.status, "geändert")
    if name == "bezugspersonen" and "aktiv" in felder:
        return "wieder aktuell" if h.aktiv else "nicht mehr aktuell"
    if name == "aerzte" and "aktiv" in felder:
        return "wieder zuständig" if h.aktiv else "nicht mehr zuständig"
    if name == "hinweisruhe" and "aufgehoben_am" in felder:
        return "wieder eingeschaltet"
    if name == "diagnosen" and "aktiv" in felder:
        return "wieder zutreffend" if h.aktiv else "nicht mehr zutreffend"
    if name == "therapieschritte" and "aktiv" in felder:
        return "wieder aufgenommen" if h.aktiv else "entfernt"
    if name == "medikamente" and "aktiv" in felder:
        return "wieder angesetzt" if h.aktiv else "abgesetzt"
    if name == "eingriffe" and "aktiv" in felder:
        return "wieder aufgenommen" if h.aktiv else "entfernt"
    if name == "eingriffe" and "status" in felder:
        return h.get_status_display()
    if name == "eingriffe" and not felder and h.diagnose_id:
        # die Verknüpfung (nicht editierbar) zeigt der Vergleich der Fassungen nicht an
        return "Diagnose übernommen"
    # Katheter-Historie (F196)
    if name in ("katheter", "katheter_komplikationen") and "aktiv" in felder:
        return "wieder aufgenommen" if h.aktiv else "als falsch erfasst zurückgenommen"
    if name == "katheter" and "entfernt_am" in felder:
        return "als entfernt eingetragen" if h.entfernt_am else "wieder als liegend eingetragen"
    if name == "berichte" and "status" in felder:
        return "freigegeben" if h.status == "freigegeben" else "geändert"
    if name == "korrespondenz" and "status" in felder:
        return {"freigegeben": "freigegeben", "versendet": "als versendet vermerkt"}.get(h.status, "geändert")
    if name == "stammdaten" and "abgeschlossen_am" in felder:
        return "abgeschlossen" if h.abgeschlossen_am else "wieder geöffnet"
    if name == "stammdaten" and "eingeschraenkt_am" in felder:
        return "Verarbeitung eingeschränkt" if h.eingeschraenkt_am else "Einschränkung aufgehoben"
    if name == "stammdaten" and "aufbewahrung_bis" in felder:
        return "Aufbewahrung verlängert" if h.aufbewahrung_bis else "Verlängerung zurückgenommen"
    if name == "erklaerungen" and "widerrufen_am" in felder:
        return "widerrufen"
    if name == "datenschutz" and "erledigt_am" in felder:
        return "erledigt"
    if name == "datenschutz" and "frist_verlaengert" in felder:
        return "Frist verlängert"
    return "geändert"


def _deutsch(wert, stellen=None) -> str:
    """1480 → „1.480“, Decimal("54.6") → „54,6“ (deutsche Schreibweise)."""
    from decimal import Decimal

    if wert is None:
        return "—"
    if stellen is not None:
        text = f"{wert:,.{stellen}f}"
    elif isinstance(wert, Decimal):
        text = f"{wert.normalize():,f}"
    else:
        text = f"{wert:,}"
    return text.replace(",", "§").replace(".", ",").replace("§", ".")


def _klartext(html: str, laenge=200) -> str:
    import html as html_mod
    import re

    text = html_mod.unescape(re.sub(r"<[^>]+>", " ", html or ""))
    return _kurz(" ".join(text.split()), laenge)


def _beschreibung(name, h, aktion) -> str:
    """Kurzbeschreibung des Eintrags für die Spalte „Details“ (Entwurf 10)."""
    try:
        if name == "gewichte":
            return f"{_deutsch(h.gewicht_kg, 1)} kg, gemessen am {h.gemessen_am:%d.%m.%Y}"
        if name == "kontakte":
            if aktion == "storniert":
                return f"Kontakt vom {timezone.localtime(h.zeitpunkt):%d.%m.%Y, %H:%M} · Grund: {h.storno_grund}"
            return _klartext(h.text)
        if name == "termine":
            zeit = f" {h.uhrzeit:%H:%M}" if h.uhrzeit else ""
            return f"{dict(Termin.Art.choices).get(h.art, h.art)} · {h.faellig_am:%d.%m.%Y}{zeit} · {h.titel}"
        if name == "dokumente":
            groesse = f"{_deutsch(h.groesse / 1024 / 1024, 1)} MB" if h.groesse >= 1024 * 1024 else f"{max(1, round(h.groesse / 1024))} KB"
            titel = "Titel entfernt (DSGVO)" if h.titel == PLATZHALTER else h.titel
            return f"{titel} · {groesse} · SHA-256 {h.sha256[:4]}…{h.sha256[-4:]}"
        if name == "infusionsplaene":
            plan = h.instance
            teile = [f"{_deutsch(plan.kcal)} kcal"]
            if h.laufzeit_h is not None:
                teile.append(f"{_deutsch(h.laufzeit_h)} h")
            teile.append(f"gültig ab {h.gueltig_ab:%d.%m.%Y}")
            if h.abgeschlossen_von_id and h.freigegeben_von_id and h.freigabe_datum:
                from accounts.models import User

                weg = dict(type(plan).Freigabeweg.choices).get(h.freigabe_weg, "")
                teile.append(f"freigegeben von {benutzername(User.objects.filter(pk=h.freigegeben_von_id).first())} "
                             f"am {h.freigabe_datum:%d.%m.%Y}{f' ({weg})' if weg else ''}")
            return " · ".join(teile)
        if name == "bezugspersonen":
            beziehung = Auswahlwert.objects.filter(pk=h.beziehung_id).values_list("wert", flat=True).first()
            teile = [t for t in (beziehung, h.name, h.telefon or h.mobil) if t]
            if h.auskunft_erlaubt:
                teile.append("Auskunft erlaubt")
            return " · ".join(teile)
        if name == "aerzte":
            arzt = Arzt.objects.filter(pk=h.arzt_id).first()
            return " · ".join(t for t in (dict(PatientArzt.Rolle.choices).get(h.rolle, h.rolle), str(arzt or ""), h.notiz) if t)
        if name == "erklaerungen":
            teile = [dict(Erklaerung.Art.choices).get(h.art, h.art), f"vom {h.erteilt_am:%d.%m.%Y}"]
            if h.widerrufen_am:
                teile.append(f"widerrufen am {h.widerrufen_am:%d.%m.%Y}")
            return " · ".join(teile)
        if name == "therapieschritte":
            return f"{h.datum:%d.%m.%Y}: {h.text}"
        if name == "diagnosen":
            teile = [f"{h.bezeichnung} [{h.icd_code}{h.kennzeichen}]"]
            if h.seit:
                teile.append(f"seit {h.seit:%d.%m.%Y}")
            if h.notiz:
                teile.append(h.notiz)
            return " · ".join(teile)
        if name == "eingriffe":
            teile = [f"{dict(Eingriff.Art.choices).get(h.art, h.art)}: {h.bezeichnung}"]
            if h.ops_codes:
                teile.append(f"OPS {h.ops_codes}")
            teile.append(f"{h.diagnose_bezeichnung} [{h.icd_code}{h.kennzeichen}]")
            teile.append(dict(Eingriff.Status.choices).get(h.status, h.status)
                         + (f" am {h.datum:%d.%m.%Y}" if h.datum else ""))
            if h.genehmigung:
                teile.append(f"Genehmigung: {h.genehmigung}")
            if h.notiz:
                teile.append(h.notiz)
            return " · ".join(teile)
        if name == "medikamente":
            teile = [" ".join(t for t in (h.wirkstoff, h.staerke, f"({h.handelsname})" if h.handelsname else "") if t)]
            schema = " – ".join((w.strip() or "0") for w in (h.morgens, h.mittags, h.abends, h.nachts)) \
                if any(w.strip() for w in (h.morgens, h.mittags, h.abends, h.nachts)) else ""
            teile += [t for t in (schema, h.dosierung_frei, "bei Bedarf" if h.bedarf else "", h.grund) if t]
            if not h.aktiv and h.abgesetzt_am:
                teile.append(f"abgesetzt am {h.abgesetzt_am:%d.%m.%Y}" + (f": {h.absetzgrund}" if h.absetzgrund else ""))
            return " · ".join(teile)
        if name == "katheter":
            typ = Auswahlwert.objects.filter(pk=h.typ_id).values_list("wert", flat=True).first()
            teile = [t for t in (typ, h.lage) if t]
            teile.append(f"angelegt am {h.anlage_am:%d.%m.%Y}")
            if h.entfernt_am:
                grund = Auswahlwert.objects.filter(pk=h.entfernungsgrund_id).values_list("wert", flat=True).first()
                teile.append(f"entfernt am {h.entfernt_am:%d.%m.%Y}" + (f" ({grund})" if grund else ""))
            if h.notiz:
                teile.append(h.notiz)
            return " · ".join(teile)
        if name == "katheter_komplikationen":
            art = Auswahlwert.objects.filter(pk=h.art_id).values_list("wert", flat=True).first()
            k = Katheter.history.filter(id=h.katheter_id).order_by("-history_date").first()
            typ = Auswahlwert.objects.filter(pk=k.typ_id).values_list("wert", flat=True).first() if k else None
            teile = [f"{art or 'Komplikation'} am {h.datum:%d.%m.%Y}"]
            if typ and k:
                teile.append(f"Katheter {typ} vom {k.anlage_am:%d.%m.%Y}")
            if h.notiz:
                teile.append(h.notiz)
            return " · ".join(teile)
        if name == "hinweisruhe":
            wann = f"bis {h.bis:%d.%m.%Y}" if h.bis else "bis auf Weiteres (nicht mehr nötig)"
            return " · ".join(filter(None, [dict(Hinweisruhe.Art.choices).get(h.art, h.art), wann, h.grund]))
        if name == "laborbefunde":
            teile = [f"Abnahme {h.abgenommen_am:%d.%m.%Y}"]
            if h.labor:
                teile.append(h.labor)
            from befunde.models import Laborwert

            anzahl = Laborwert.objects.filter(befund_id=h.id).count()
            teile.append(f"{anzahl} Werte" if anzahl != 1 else "1 Wert")
            return " · ".join(teile)
        if name == "bia_messungen":
            werte = [(f"{_deutsch(h.gewicht_kg, 1)} kg" if h.gewicht_kg is not None else None),
                     (f"BCM {_deutsch(h.bcm_kg, 1)} kg" if h.bcm_kg is not None else None),
                     (f"Fett {_deutsch(h.fettmasse_kg, 1)} kg" if h.fettmasse_kg is not None else None),
                     (f"ECW {_deutsch(h.ecw_prozent, 1)} %" if h.ecw_prozent is not None else None),
                     (f"Phasenwinkel {_deutsch(h.phasenwinkel_grad, 1)}°" if h.phasenwinkel_grad is not None
                      else None)]
            return " · ".join([f"gemessen am {h.gemessen_am:%d.%m.%Y}", *[w for w in werte if w]])
        if name == "berichte":
            teile = [h.titel, f"vom {h.datum:%d.%m.%Y}"]
            if h.empfaenger:
                teile.append(f"an {h.empfaenger}")
            return " · ".join(teile)
        if name == "korrespondenz":
            from korrespondenz.models import verlauf_beschreibung

            return verlauf_beschreibung(h)
        if name == "faelle":
            return " · ".join(t for t in (f"Fall {h.nummer}", h.titel, h.eingriff) if t)
        if name == "falldokumente":
            from faelle.models import FallDokument

            teile = [h.titel, dict(FallDokument.Status.choices).get(h.status, h.status)]
            if h.rechnungsnummer:
                teile.append(h.rechnungsnummer)
            if h.storniert_am:
                teile.append(f"storniert: {h.storno_grund}")
            return " · ".join(t for t in teile if t)
        if name == "datenschutz":
            teile = [f"Anfrage: {dict(Datenschutzanfrage.Art.choices).get(h.art, h.art)}",
                     f"eingegangen am {h.eingegangen_am:%d.%m.%Y}"]
            if h.ergebnis:
                teile.append(f"Ergebnis: {dict(Datenschutzanfrage.Ergebnis.choices).get(h.ergebnis, h.ergebnis)}")
            return " · ".join(teile)
        if name == "akte":
            if aktion == "Verarbeitung eingeschränkt":
                return f"Grund: {h.einschraenkung_grund}"
            if aktion == "Aufbewahrung verlängert":
                return f"bis {h.aufbewahrung_bis:%d.%m.%Y} · Grund: {h.aufbewahrung_grund}"
            if aktion == "abgeschlossen":
                return f"Anlass: {dict(Patient.Abschlussanlass.choices).get(h.abschluss_anlass, h.abschluss_anlass)}"
            if h.history_type == "+":
                return "Akte angelegt"
    except Exception:  # noqa: BLE001 – Beschreibung ist nur Anzeige
        return ""
    return ""


def verlauf_eintraege(patient, bereich=None, person=None, grenze=500):
    from befunde.models import BiaMessung, Laborbefund
    from berichte.models import Bericht
    from infusionen.models import Infusionsplan
    from korrespondenz.models import Schreiben

    from faelle.models import Behandlungsfall, FallDokument

    quellen = {
        "akte": Patient.history.filter(id=patient.id),
        "gewichte": Gewichtsmessung.history.filter(patient_id=patient.id),
        "kontakte": Kontakt.history.filter(patient_id=patient.id),
        "termine": Termin.history.filter(patient_id=patient.id),
        "dokumente": Dokument.history.filter(patient_id=patient.id),
        "infusionsplaene": Infusionsplan.history.filter(patient_id=patient.id),
        "bezugspersonen": Bezugsperson.history.filter(patient_id=patient.id),
        "aerzte": PatientArzt.history.filter(patient_id=patient.id),
        "erklaerungen": Erklaerung.history.filter(patient_id=patient.id),
        "datenschutz": Datenschutzanfrage.history.filter(patient_id=patient.id),
        # Wünsche aus der Praxis vom 06.10.2026 (F112–F117)
        "diagnosen": Diagnose.history.filter(patient_id=patient.id),
        "therapieschritte": Therapieschritt.history.filter(patient_id=patient.id),
        # Medikamentenplan (Wunsch 11.10.2026)
        "medikamente": Medikament.history.filter(patient_id=patient.id),
        # Eingriffe der RGC (21.11.2026)
        "eingriffe": Eingriff.history.filter(patient_id=patient.id),
        # Katheter-Historie (F196, 15.10.2026)
        "katheter": Katheter.history.filter(patient_id=patient.id),
        "katheter_komplikationen": KatheterKomplikation.history.filter(patient_id=patient.id),
        "hinweisruhe": Hinweisruhe.history.filter(patient_id=patient.id),
        "laborbefunde": Laborbefund.history.filter(patient_id=patient.id),
        "bia_messungen": BiaMessung.history.filter(patient_id=patient.id),
        "berichte": Bericht.history.filter(patient_id=patient.id),
        # Korrespondenz (14.10.2026)
        "korrespondenz": Schreiben.history.filter(patient_id=patient.id),
        # Behandlungsfälle und ihre Dokumente (26.10.2026)
        "faelle": Behandlungsfall.history.filter(patient_id=patient.id),
        "falldokumente": FallDokument.history.filter(patient_id=patient.id),
    }
    if bereich and bereich not in ("stammdaten", *TEXTFELDER):
        quellen = {k: v for k, v in quellen.items() if k == bereich}
    elif bereich:
        quellen = {"akte": quellen["akte"]}
    eintraege = []
    for name, qs in quellen.items():
        qs = qs.select_related("history_user")
        if person:
            qs = qs.filter(history_user_id=person)
        for h in qs.order_by("-history_date")[:grenze]:
            eintraege.append((name, h))
    eintraege.sort(key=lambda e: e[1].history_date, reverse=True)
    # Dokumente, die diese Akte verlassen haben (einem anderen Patienten zugeordnet oder endgültig gelöscht), bzw. von
    # einer anderen Akte übernommen wurden (Festlegung 02.10.2026)
    vorgaenge = list(DokumentVorgang.objects.filter(Q(von_patient=patient) | Q(nach_patient=patient)).select_related("person"))
    weg = {v.dokument_id: v for v in vorgaenge if v.von_patient_id == patient.id}
    her = {v.dokument_id: v for v in vorgaenge if v.nach_patient_id == patient.id}
    ergebnis = []
    for name, h in eintraege[:grenze]:
        aenderungen = []
        vorher = h.prev_record if h.history_type == "~" else None
        if vorher is not None:
            diff = h.diff_against(vorher)
            aenderungen = [{"feld": c.field, "alt": _kurz(c.old), "neu": _kurz(c.new)} for c in diff.changes]
        if name == "dokumente":
            # gleiche Nummer UND gleiche Prüfsumme (nach einer Wiederherstellung kann eine Nummer neu vergeben sein)
            w, n = (v if v is not None and (not v.sha256 or v.sha256 == h.sha256) else None
                    for v in (weg.get(h.id), her.get(h.id)))
            if w is not None or n is not None:
                ergebnis.append(_dokument_vorgang_eintrag(h, w, n, vorher, aenderungen))
                continue
        basis = {
            "objekt_id": h.id,
            "art": {"+": "angelegt", "~": "geändert", "-": "gelöscht"}[h.history_type],
            "zeitpunkt": h.history_date,
            "person": benutzername(h.history_user),
            "person_id": h.history_user_id,
            "grund": h.history_change_reason,
        }
        if name != "akte":
            aktion = _aktion(name, h, aenderungen)
            ergebnis.append({**basis, "bereich": name, "aktion": aktion, "aenderungen": aenderungen,
                             "beschreibung": _beschreibung(name, h, aktion)})
            continue
        # Akte: je Bereich ein Eintrag (Stammdaten / Diagnose / Therapie / Empfehlung)
        gruppen = {}
        for a in aenderungen:
            gruppen.setdefault(a["feld"] if a["feld"] in TEXTFELDER else "stammdaten", []).append(a)
        if h.history_type != "~":
            gruppen = {"stammdaten": []}
        for gruppe, liste in gruppen.items():
            if bereich and bereich != gruppe:
                continue
            aktion = _aktion("stammdaten", h, liste)
            ergebnis.append({**basis, "bereich": gruppe, "aktion": aktion, "aenderungen": liste,
                             "beschreibung": _beschreibung("akte", h, aktion)})
    # die Zuordnung zu einer anderen Akte steht hier neutral, ohne den anderen Patienten und ohne Titel
    for v in weg.values():
        if v.art != DokumentVorgang.Art.UMGEHAENGT or (bereich and bereich != "dokumente") or (person and str(v.person_id) != str(person)):
            continue
        ergebnis.append({"objekt_id": v.dokument_id, "art": "geändert", "zeitpunkt": v.zeitpunkt,
                         "person": benutzername(v.person), "person_id": v.person_id, "grund": None, "bereich": "dokumente",
                         "aktion": "einer anderen Akte zugeordnet", "aenderungen": [],
                         "beschreibung": "Dokument wurde einer anderen Akte zugeordnet."})
    ergebnis.sort(key=lambda e: e["zeitpunkt"], reverse=True)
    return ergebnis


def _dokument_vorgang_eintrag(h, weg, her, vorher, aenderungen) -> dict:
    """Verlaufseintrag eines Dokuments, das umgehängt oder gelöscht wurde: in der bisherigen Akte neutral
    (kein Titel, keine Werte), in der neuen Akte „von einer anderen Akte übernommen“ mit Grund."""
    basis = {"objekt_id": h.id, "art": {"+": "angelegt", "~": "geändert", "-": "gelöscht"}[h.history_type],
             "zeitpunkt": h.history_date, "person": benutzername(h.history_user), "person_id": h.history_user_id,
             "bereich": "dokumente"}
    if her is not None and h.patient_id == her.nach_patient_id and vorher is not None and vorher.patient_id != h.patient_id:
        return {**basis, "aktion": "von einer anderen Akte übernommen", "grund": her.grund, "aenderungen": [],
                "beschreibung": _beschreibung("dokumente", h, "übernommen")}
    if weg is not None and h.patient_id == weg.von_patient_id:
        if weg.art == DokumentVorgang.Art.GELOESCHT and h.history_type == "-":
            return {**basis, "aktion": "endgültig gelöscht", "grund": weg.grund, "aenderungen": [],
                    "beschreibung": "Dokument endgültig gelöscht (Datei und Inhalt entfernt)."}
        spaeter = "später endgültig gelöscht" if weg.art == DokumentVorgang.Art.GELOESCHT else "später einer anderen Akte zugeordnet"
        return {**basis, "aktion": _aktion("dokumente", h, aenderungen), "grund": None, "aenderungen": [],
                "beschreibung": f"Dokument ({spaeter})"}
    return {**basis, "aktion": _aktion("dokumente", h, aenderungen), "grund": h.history_change_reason,
            "aenderungen": aenderungen, "beschreibung": _beschreibung("dokumente", h, _aktion("dokumente", h, aenderungen))}


def _kurz(wert, laenge=300):
    text = "" if wert is None else str(wert)
    return text if len(text) <= laenge else text[:laenge] + " …"


# ================================================================= Einträge der Akte
class AktenEintragViewSet(viewsets.GenericViewSet):
    """Gemeinsame Regeln: nur Patienten im eigenen Bereich, Filter ?patient=ID."""

    permission_classes = [EintragRecht]
    filterset_fields = ["patient"]

    def get_queryset(self):
        return self.model.objects.filter(patient__in=patienten_fuer(self.request.user)).select_related("patient")

    def pruefe_patient(self, patient, loeschen: bool = False, recht: str | None = None):
        if not patienten_fuer(self.request.user).filter(pk=patient.pk).exists():
            raise serializers.ValidationError({"patient": "Patient nicht gefunden."})
        pruefe_schreibbereich(self.request.user, patient, loeschen=loeschen, recht=recht)
        patient.pruefe_bearbeitbar()


class GewichtSerializer(FirmaFeld, ModelClean, serializers.ModelSerializer):
    erfasst_von_name = serializers.SerializerMethodField()

    class Meta:
        model = Gewichtsmessung
        fields = ["id", "patient", "gewicht_kg", "gemessen_am", "datum_ungenau", "quelle", "notiz",
                  "erfasst_am", "erfasst_von_name"]
        read_only_fields = ["erfasst_am"]

    def get_erfasst_von_name(self, obj):
        return benutzername(obj.erfasst_von)

    def validate_patient(self, patient):
        if self.instance and patient != self.instance.patient:
            raise serializers.ValidationError("Der Patient kann nicht geändert werden.")
        return patient


class GewichtViewSet(AktenEintragViewSet, mixins.ListModelMixin, mixins.RetrieveModelMixin,
                     mixins.CreateModelMixin, mixins.UpdateModelMixin):
    model = Gewichtsmessung
    serializer_class = GewichtSerializer
    ordering_fields = ["gemessen_am"]

    def get_queryset(self):
        return super().get_queryset().select_related("erfasst_von")

    def perform_create(self, serializer):
        self.pruefe_patient(serializer.validated_data["patient"])
        serializer.save(erfasst_von=self.request.user)

    def perform_update(self, serializer):
        self.pruefe_patient(serializer.instance.patient)
        serializer.save()


def _pruefe_terminort(ort):
    if ort is not None and ort.liste != Auswahlwert.Liste.TERMINORT:
        raise serializers.ValidationError("Ungültiger Terminort.")
    return ort


class WiedervorlageSerializer(serializers.Serializer):
    """Termin, der zusammen mit einem Kontakt angelegt wird (Entwurf 6 · „Wiedervorlage“)."""

    art = serializers.ChoiceField(Termin.Art.choices, default=Termin.Art.WIEDERVORLAGE)
    ort = serializers.PrimaryKeyRelatedField(queryset=Auswahlwert.objects.filter(aktiv=True), required=False,
                                             allow_null=True)
    faellig_am = serializers.DateField()
    uhrzeit = serializers.TimeField(required=False, allow_null=True)
    titel = serializers.CharField(max_length=200, required=False, allow_blank=True)
    notiz = serializers.CharField(required=False, allow_blank=True)

    def validate_ort(self, ort):
        return _pruefe_terminort(ort)

    def validate_faellig_am(self, datum):
        if datum < timezone.localdate():
            raise serializers.ValidationError("Das Datum liegt in der Vergangenheit.")
        return datum


class KontaktSerializer(FirmaFeld, serializers.ModelSerializer):
    text = RichText(required=True, allow_blank=False)
    erfasst_von_name = serializers.SerializerMethodField()
    storniert_von_name = serializers.SerializerMethodField()
    art_name = serializers.CharField(source="art.wert", read_only=True, default=None)
    wiedervorlage = WiedervorlageSerializer(write_only=True, required=False, allow_null=True)
    termine = serializers.SerializerMethodField()

    class Meta:
        model = Kontakt
        fields = ["id", "patient", "zeitpunkt", "art", "art_name", "text", "erfasst_am", "erfasst_von_name",
                  "storniert_am", "storniert_von_name", "storno_grund", "wiedervorlage", "termine"]
        read_only_fields = ["erfasst_am", "storniert_am", "storno_grund"]

    def get_termine(self, obj):
        return [{"id": t.id, "art": t.art, "faellig_am": t.faellig_am, "uhrzeit": t.uhrzeit,
                 "ort": t.ort.wert if t.ort_id else None, "erledigt": t.erledigt_am is not None}
                for t in obj.termine.all()]

    def validate_text(self, text):
        if not text.strip():
            raise serializers.ValidationError("Bitte einen Text eingeben.")
        return text

    @transaction.atomic
    def create(self, validated_data):
        wv = validated_data.pop("wiedervorlage", None)
        kontakt = super().create(validated_data)
        if wv:
            titel = wv.get("titel") or dict(Termin.Art.choices)[wv["art"]]
            Termin.objects.create(
                patient=kontakt.patient, kontakt=kontakt, art=wv["art"], ort=wv.get("ort"),
                faellig_am=wv["faellig_am"], uhrzeit=wv.get("uhrzeit"), titel=titel[:200],
                notiz=wv.get("notiz", ""), angelegt_von=kontakt.erfasst_von,
            )
        return kontakt

    def get_erfasst_von_name(self, obj):
        return benutzername(obj.erfasst_von)

    def get_storniert_von_name(self, obj):
        return benutzername(obj.storniert_von)

    def validate_art(self, art):
        if art is not None and art.liste != Auswahlwert.Liste.KONTAKTART:
            raise serializers.ValidationError("Ungültige Kontaktart.")
        return art

    def validate_zeitpunkt(self, wert):
        if wert > timezone.now() + timedelta(minutes=5):
            raise serializers.ValidationError("Zeitpunkt liegt in der Zukunft.")
        return wert


class KontaktViewSet(AktenEintragViewSet, mixins.ListModelMixin, mixins.RetrieveModelMixin,
                     mixins.CreateModelMixin):
    """Kontakte: anlegen und lesen. Ändern/Löschen gibt es nicht, nur Storno."""

    model = Kontakt
    serializer_class = KontaktSerializer
    search_fields = ["text"]

    def get_queryset(self):
        return (super().get_queryset().select_related("erfasst_von", "storniert_von", "art")
                .prefetch_related("termine__ort"))

    def perform_create(self, serializer):
        self.pruefe_patient(serializer.validated_data["patient"])
        serializer.save(erfasst_von=self.request.user)

    @action(detail=True, methods=["post"])
    def storno(self, request, pk=None):
        kontakt = self.get_object()
        self.pruefe_patient(kontakt.patient)
        kontakt.stornieren(request.user, str(request.data.get("grund", "")))
        return Response(self.get_serializer(kontakt).data)


def bestaetigung_angaben(termin, einstellung_an: bool) -> dict:
    p = termin.patient
    email = bool(p.email.strip())
    anschrift = bool(p.strasse.strip() and p.plz.strip() and p.ort.strip())
    anrede = {"w": "Frau", "m": "Herrn"}.get(p.geschlecht)
    return {
        "angebot": bool(einstellung_an and (email or anschrift) and termin.erledigt_am is None
                        and termin.faellig_am >= timezone.localdate() and p.abgeschlossen_am is None),
        "email": email,
        "anrede": f"{anrede} {p.nachname}" if anrede else f"{p.vorname} {p.nachname}",
    }


class TerminSerializer(FirmaFeld, serializers.ModelSerializer):
    ort_name = serializers.CharField(source="ort.wert", read_only=True, default=None)
    erledigt_von_name = serializers.SerializerMethodField()
    angelegt_von_name = serializers.SerializerMethodField()
    patient_name = serializers.SerializerMethodField()
    patient_ist_test = serializers.BooleanField(source="patient.ist_test", read_only=True)

    class Meta:
        model = Termin
        fields = ["id", "patient", "patient_name", "patient_ist_test", "art", "ort", "ort_name", "faellig_am", "uhrzeit", "bei", "titel",
                  "notiz", "kontakt", "erledigt_am", "erledigt_von_name", "angelegt_am", "angelegt_von_name",
                  "ausgeblendet", "ausgeblendet_bis", "ausgeblendet_dauerhaft", "ausblende_grund", "ausgeblendet_am",
                  "ausgeblendet_von_name", "bestaetigung_am", "bestaetigung_von_name", "bestaetigung_weg", "bestaetigung"]
        read_only_fields = ["erledigt_am", "angelegt_am", "ausgeblendet_bis", "ausgeblendet_dauerhaft", "ausblende_grund",
                            "ausgeblendet_am", "bestaetigung_am", "bestaetigung_weg"]

    ausgeblendet = serializers.BooleanField(source="ist_ausgeblendet", read_only=True)
    ausgeblendet_von_name = serializers.SerializerMethodField()
    bestaetigung_von_name = serializers.SerializerMethodField()
    bestaetigung = serializers.SerializerMethodField()

    def get_bestaetigung_von_name(self, obj):
        return benutzername(obj.bestaetigung_von) if obj.bestaetigung_von_id else None

    def get_bestaetigung(self, obj):
        """Terminbestätigung (F185), nur bei Praxisterminen: ``angebot`` – nach dem Speichern „Terminbestätigung
        schicken?“ anbieten bzw. „Bestätigung fehlt“ zeigen (Einstellung an, Anschrift oder E-Mail vorhanden, Termin
        offen und nicht vorbei, Akte in Betreuung); ``anrede`` für die Frage („Frau Muster“)."""
        if obj.art != Termin.Art.PRAXISTERMIN:
            return None
        if "_bestaetigung_an" not in self.context:
            from stammdaten.models import Einstellungen

            self.context["_bestaetigung_an"] = Einstellungen.aktuell().terminbestaetigung_anbieten
        return bestaetigung_angaben(obj, self.context["_bestaetigung_an"])

    def update(self, instance, validated_data):
        # verschoben (Datum, Uhrzeit, Ort): die bisherige Terminbestätigung stimmt nicht mehr (F185)
        if instance.bestaetigung_am and any(
                f in validated_data and validated_data[f] != getattr(instance, f) for f in ("faellig_am", "uhrzeit", "ort")):
            validated_data["bestaetigung_am"] = None
            validated_data["bestaetigung_von"] = None
            validated_data["bestaetigung_weg"] = ""
        return super().update(instance, validated_data)

    def get_ausgeblendet_von_name(self, obj):
        return benutzername(obj.ausgeblendet_von) if obj.ausgeblendet_von_id else None

    def get_erledigt_von_name(self, obj):
        return benutzername(obj.erledigt_von)

    def get_angelegt_von_name(self, obj):
        return benutzername(obj.angelegt_von)

    def get_patient_name(self, obj):
        return f"{obj.patient.nachname}, {obj.patient.vorname}"

    def validate_ort(self, ort):
        return _pruefe_terminort(ort)

    def validate(self, attrs):
        attrs = super().validate(attrs)
        patient = attrs.get("patient") or (self.instance and self.instance.patient)
        kontakt = attrs.get("kontakt")
        if kontakt and kontakt.patient_id != patient.id:
            raise serializers.ValidationError({"kontakt": "Kontakt gehört zu einem anderen Patienten."})
        if self.instance and "patient" in attrs and attrs["patient"] != self.instance.patient:
            raise serializers.ValidationError({"patient": "Der Patient kann nicht geändert werden."})
        return attrs


class TerminFilter(filters.FilterSet):
    von = filters.DateFilter(field_name="faellig_am", lookup_expr="gte")
    bis = filters.DateFilter(field_name="faellig_am", lookup_expr="lte")
    offen = filters.BooleanFilter(field_name="erledigt_am", lookup_expr="isnull")
    # F142: ``ausgeblendet=false`` nur sichtbare, ``ausgeblendet=true`` nur heute ausgeblendete Termine
    ausgeblendet = filters.BooleanFilter(method="filter_ausgeblendet")

    def filter_ausgeblendet(self, qs, name, wert):
        if wert is None:
            return qs
        sichtbar = sichtbare_termine(qs)
        return sichtbar if not wert else qs.exclude(id__in=sichtbar.values("id"))

    class Meta:
        model = Termin
        fields = ["patient", "art"]


class TerminViewSet(AktenEintragViewSet, mixins.ListModelMixin, mixins.RetrieveModelMixin,
                    mixins.CreateModelMixin, mixins.UpdateModelMixin):
    model = Termin
    serializer_class = TerminSerializer
    filterset_class = TerminFilter
    filterset_fields = None
    ordering_fields = ["faellig_am"]

    def get_queryset(self):
        return super().get_queryset().select_related("ort", "angelegt_von", "erledigt_von")

    def perform_create(self, serializer):
        self.pruefe_patient(serializer.validated_data["patient"])
        serializer.save(angelegt_von=self.request.user)

    def perform_update(self, serializer):
        self.pruefe_patient(serializer.instance.patient)
        if serializer.instance.erledigt_am:
            raise serializers.ValidationError({"fehler": "Erledigte Termine können nicht geändert werden."})
        serializer.save()

    @action(detail=True, methods=["post"])
    def erledigt(self, request, pk=None):
        termin = self.get_object()
        self.pruefe_patient(termin.patient)
        if termin.erledigt_am:
            return Response({"fehler": "Termin ist bereits erledigt."}, status=status.HTTP_400_BAD_REQUEST)
        termin.erledigen(request.user)
        return Response(self.get_serializer(termin).data)

    @action(detail=True, methods=["post"])
    def bestaetigt(self, request, pk=None):
        """Terminbestätigung schon erledigt (Wunsch 11.10.2026): ``{"weg": "telefonisch"|"persoenlich"|"anderweitig"}``
        vermerkt die Bestätigung ohne PDF oder E-Mail – „Bestätigung fehlt“ verschwindet. Recht wie beim Abhaken; nur
        offene Termine; steht im Verlauf der Akte. Verschiebt man den Termin, fehlt die Bestätigung wieder."""
        termin = self.get_object()
        self.pruefe_patient(termin.patient)
        weg = str((request.data if isinstance(request.data, dict) else {}).get("weg") or "")
        if weg not in {"telefonisch", "persoenlich", "anderweitig"}:
            return Response({"weg": "Bitte telefonisch, persönlich oder anderweitig wählen."}, status=status.HTTP_400_BAD_REQUEST)
        if termin.erledigt_am:
            return Response({"fehler": "Termin ist bereits erledigt."}, status=status.HTTP_400_BAD_REQUEST)
        termin.bestaetigung_am = timezone.now()
        termin.bestaetigung_von = request.user
        termin.bestaetigung_weg = weg
        termin._history_user = request.user
        termin.save(update_fields=["bestaetigung_am", "bestaetigung_von", "bestaetigung_weg"])
        return Response(self.get_serializer(termin).data)

    @action(detail=True, methods=["post"])
    def ausblenden(self, request, pk=None):
        """F142 (Wunsch 08.10.2026): ``{"monate": 3|6|12, "grund"}`` blendet den Termin für die Frist aus,
        ``{"dauerhaft": true, "grund"}`` heißt „nicht mehr nötig“, ``{"aufheben": true}`` holt ihn zurück. Recht wie beim
        Abhaken („Einträge erfassen“), nur bei offenen Akten; jede Fassung steht im Verlauf der Akte."""
        termin = self.get_object()
        self.pruefe_patient(termin.patient)
        d = request.data if isinstance(request.data, dict) else {}
        grund = str(d.get("grund") or "").strip()
        if len(grund) > 300:
            return Response({"grund": "Höchstens 300 Zeichen."}, status=status.HTTP_400_BAD_REQUEST)
        if wahr(d.get("aufheben")):
            if not (termin.ausgeblendet_dauerhaft or termin.ausgeblendet_bis):
                return Response({"fehler": "Der Termin ist nicht ausgeblendet."}, status=status.HTTP_400_BAD_REQUEST)
            termin.ausgeblendet_bis, termin.ausgeblendet_dauerhaft = None, False
            termin.ausblende_grund, termin.ausgeblendet_am, termin.ausgeblendet_von = "", None, None
        elif wahr(d.get("dauerhaft")):
            termin.ausgeblendet_bis, termin.ausgeblendet_dauerhaft = None, True
            termin.ausblende_grund, termin.ausgeblendet_am, termin.ausgeblendet_von = grund, timezone.now(), request.user
        else:
            try:
                monate = int(d.get("monate"))
            except (TypeError, ValueError):
                monate = None
            if monate not in Hinweisruhe.FRISTEN:
                return Response({"monate": f"Bitte {', '.join(str(m) for m in Hinweisruhe.FRISTEN)} Monate – "
                                           "oder „nicht mehr nötig“."}, status=status.HTTP_400_BAD_REQUEST)
            termin.ausgeblendet_bis = plus_monate(timezone.localdate(), monate)
            termin.ausgeblendet_dauerhaft = False
            termin.ausblende_grund, termin.ausgeblendet_am, termin.ausgeblendet_von = grund, timezone.now(), request.user
        termin._history_user = request.user
        termin.save()
        return Response(self.get_serializer(termin).data)


class DokumentSerializer(FirmaFeld, serializers.ModelSerializer):
    hochgeladen_von_name = serializers.SerializerMethodField()
    # Scans (F163): erkannter Text vorhanden – lesen über /api/dokumente/{id}/text/
    hat_text = serializers.SerializerMethodField()
    # „Text erkennen“ (F170): letzter Auftrag und ob es für dieses Dokument geht
    erkennung = serializers.SerializerMethodField()
    text_erkennbar = serializers.SerializerMethodField()
    typ_name = serializers.CharField(source="typ.wert", read_only=True, default=None)
    datei = serializers.FileField(write_only=True, required=False)

    class Meta:
        model = Dokument
        fields = ["id", "patient", "typ", "typ_name", "titel", "datum", "datum_quelle", "typ_geprueft", "notiz",
                  "ausgeblendet", "datei", "originalname", "mime", "groesse", "sha256", "herkunft", "hochgeladen_am",
                  "hochgeladen_von_name", "hat_text", "erkennung", "text_erkennbar"]
        read_only_fields = ["originalname", "mime", "groesse", "sha256", "herkunft", "hochgeladen_am",
                            "datum_quelle", "typ_geprueft"]

    def get_hochgeladen_von_name(self, obj):
        return benutzername(obj.hochgeladen_von)

    def get_hat_text(self, obj):
        return hasattr(obj, "erkannter_text")

    def _vorab(self, obj):
        """(Stand der Erkennung, ist Freigabenachweis) – in Listen einmal für alle Zeilen abgefragt, nicht je Zeile."""
        from scans.dokumente import nachweise, staende

        vorab = self.context.setdefault("_dokumente_vorab", {}) if isinstance(self.context, dict) else {}
        if obj.pk not in vorab:
            liste = self.parent.instance if isinstance(self.parent, serializers.ListSerializer) else None
            doks = [obj, *(liste or [])]
            st, nw = staende(doks), nachweise(doks)
            vorab.update({d.pk: (st[d.pk], d.pk in nw) for d in doks})
        return vorab[obj.pk]

    def get_erkennung(self, obj):
        return self._vorab(obj)[0]

    def get_text_erkennbar(self, obj):
        from scans.dokumente import erkennbar

        grund = erkennbar(obj, self._vorab(obj)[1])
        return {"moeglich": grund is None, "grund": grund or ""}

    def validate_typ(self, typ):
        if typ is not None and typ.liste != Auswahlwert.Liste.DOKUMENTTYP:
            raise serializers.ValidationError("Ungültiger Dokumenttyp.")
        return typ

    def validate(self, attrs):
        attrs = super().validate(attrs)
        if self.instance is None and not attrs.get("datei"):
            raise serializers.ValidationError({"datei": "Bitte eine Datei auswählen."})
        if self.instance is not None and ("datei" in attrs or "patient" in attrs and attrs["patient"] != self.instance.patient):
            raise serializers.ValidationError({"fehler": "Datei und Patient können nicht geändert werden."})
        datei = attrs.get("datei")
        if datei and datei.size > settings.EPM_UPLOAD_MAX_MB * 1024 * 1024:
            raise serializers.ValidationError({"datei": f"Datei größer als {settings.EPM_UPLOAD_MAX_MB} MB."})
        if datei:
            mime = erkenne_dateityp(datei)
            if mime is None:
                raise serializers.ValidationError({"datei": "Erlaubt sind PDF, JPG, PNG und TXT."})
            self.erkannter_typ = mime
        return attrs


def erkenne_dateityp(upload):
    """Dateityp am Inhalt erkennen (nicht an der Endung): PDF, JPEG, PNG oder Text. Sonst None."""
    upload.seek(0)
    kopf = upload.read(2048)
    upload.seek(0)
    if kopf.startswith(b"%PDF-"):
        return "application/pdf"
    if kopf.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if kopf.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if b"\x00" in kopf:
        return None
    for kodierung in ("utf-8", "cp1252"):
        try:
            kopf.decode(kodierung)
            return f"text/plain; charset={'utf-8' if kodierung == 'utf-8' else 'windows-1252'}"
        except UnicodeDecodeError:
            continue
    return None


def speichere_datei(patient, upload, mime: str | None = None) -> dict:
    """Schreibt die Datei atomar ins Dokumentenverzeichnis und berechnet SHA-256."""
    relativ = dokument_pfad(patient, upload.name)
    ziel = settings.EPM_DOKUMENTE / relativ
    ziel.parent.mkdir(mode=0o750, parents=True, exist_ok=True)
    h = hashlib.sha256()
    groesse = 0
    fd, tmp = tempfile.mkstemp(dir=ziel.parent, prefix=".upload-")
    try:
        with os.fdopen(fd, "wb") as f:
            for teil in upload.chunks():
                h.update(teil)
                groesse += len(teil)
                f.write(teil)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp, 0o640)
        os.replace(tmp, ziel)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise
    mime = mime or upload.content_type or mimetypes.guess_type(upload.name)[0] or "application/octet-stream"
    return {"datei": relativ, "originalname": upload.name[:255], "mime": mime[:100], "groesse": groesse,
            "sha256": h.hexdigest()}


class DokumentViewSet(AktenEintragViewSet, mixins.ListModelMixin, mixins.RetrieveModelMixin,
                      mixins.CreateModelMixin, mixins.UpdateModelMixin):
    model = Dokument
    serializer_class = DokumentSerializer
    parser_classes = [JSONParser, MultiPartParser, FormParser]
    filterset_fields = ["patient", "typ", "ausgeblendet"]
    # Scans (F163): auch im erkannten Text suchen
    search_fields = ["titel", "originalname", "notiz", "erkannter_text__text"]

    def get_queryset(self):
        # erkannter Text nur für „hat_text“, ohne den Text selbst zu laden
        return (super().get_queryset().select_related("typ", "hochgeladen_von", "erkannter_text")
                .defer("erkannter_text__text"))

    def perform_create(self, serializer):
        patient = serializer.validated_data["patient"]
        self.pruefe_patient(patient)
        upload = serializer.validated_data.pop("datei")
        meta = speichere_datei(patient, upload, getattr(serializer, "erkannter_typ", None))
        titel = serializer.validated_data.get("titel") or upload.name
        try:
            serializer.save(hochgeladen_von=self.request.user, titel=titel[:200], **meta)
        except BaseException:
            (settings.EPM_DOKUMENTE / meta["datei"]).unlink(missing_ok=True)  # keine verwaiste Datei
            raise

    def perform_update(self, serializer):
        self.pruefe_patient(serializer.instance.patient)
        serializer.save()

    @action(detail=True, methods=["post"])
    def geprueft(self, request, pk=None):
        """Altdokument bestätigen: Typ und Datum stimmen (optional mit Korrektur)."""
        dok = self.get_object()
        self.pruefe_patient(dok.patient)
        s = DokumentSerializer(dok, data={k: v for k, v in request.data.items() if k in ("typ", "datum", "titel")},
                               partial=True, context=self.get_serializer_context())
        s.is_valid(raise_exception=True)
        if "datum" in s.validated_data and s.validated_data["datum"] != dok.datum:
            dok.datum_quelle = Dokument.DatumQuelle.EINGABE
        for feld, wert in s.validated_data.items():
            setattr(dok, feld, wert)
        dok.typ_geprueft = True
        dok._history_user = request.user
        dok.save()
        return Response(DokumentSerializer(dok, context=self.get_serializer_context()).data)

    # ------------------------------------------------ Texterkennung (F170, F171)
    @action(detail=True, methods=["post"], url_path="text-erkennen")
    def text_erkennen(self, request, pk=None):
        """„Text erkennen“: Auftrag an den OCR-Dienst (OCRmyPDF). Ersetzt die Datei durch dieselbe PDF mit Textebene."""
        from scans.dokumente import ErkennungFehler, anfordern

        dok = self.get_object()
        self.pruefe_patient(dok.patient)
        try:
            anfordern(dok, request.user)
        except ErkennungFehler as fehler:
            return Response({"fehler": str(fehler)}, status=status.HTTP_400_BAD_REQUEST)
        dok.refresh_from_db()
        return Response(DokumentSerializer(dok, context=self.get_serializer_context()).data,
                        status=status.HTTP_202_ACCEPTED)

    @action(detail=True, methods=["post"], url_path="werte-uebernehmen")
    def werte_uebernehmen(self, request, pk=None):
        """Werte (Labor, BIA, Diagnosen) aus diesem Dokument übernehmen: Arbeitskopie als Scan → Prüfansicht in
        „Scans“. Beim Zuordnen entsteht kein neues Dokument (F171)."""
        from scans.dokumente import ErkennungFehler, als_scan

        dok = self.get_object()
        self.pruefe_patient(dok.patient)
        if not request.user.hat_recht("scans_bearbeiten"):
            raise PermissionDenied("Dafür fehlt das Recht „Scans: hochladen, erkennen, zuordnen“.")
        try:
            scan = als_scan(dok, request.user)
        except ErkennungFehler as fehler:
            return Response({"fehler": str(fehler)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"scan": scan.id}, status=status.HTTP_201_CREATED)

    # ------------------------------------------------ falsch zugeordnet: umhängen oder endgültig löschen
    def _nicht_systemdokument(self, dok):
        from infusionen.models import Infusionsplan

        if dok.herkunft == Dokument.Herkunft.SYSTEM:
            raise serializers.ValidationError({"fehler": "Von EPM erzeugte Dokumente (z. B. die PDF eines freigegebenen "
                                                         "Infusionsplans) gehören zu ihrem Plan und bleiben unverändert."})
        if Infusionsplan.objects.filter(freigabe_nachweis=dok).exists():
            raise serializers.ValidationError({"fehler": "Dieses Dokument ist der Nachweis der Freigabe eines "
                                                         "Infusionsplans und bleibt bei seinem Plan."})

    @action(detail=True, methods=["post"], permission_classes=[UmhaengenRecht])
    def umhaengen(self, request, pk=None):
        """Dokument beim falschen Patienten: dem richtigen zuordnen (Festlegung 02.10.2026).
        ``{"patient": ID, "grund": "…"}``. Datei und Prüfsumme bleiben; die bisherige Akte zeigt das Dokument danach
        nur noch neutral, die neue „von einer anderen Akte übernommen“ mit Grund; vollständig im Audit-Log."""
        dok = self.get_object()
        self._nicht_systemdokument(dok)
        grund = str(request.data.get("grund", "")).strip()
        ziel_id = str(request.data.get("patient", ""))
        ziel = patienten_fuer(request.user).filter(pk=ziel_id).first() if ziel_id.isdigit() else None
        fehler = {}
        if len(grund) < 5:
            fehler["grund"] = "Bitte den Grund angeben (mindestens 5 Zeichen)."
        if ziel is None:
            fehler["patient"] = "Bitte den richtigen Patienten auswählen."
        elif ziel.pk == dok.patient_id:
            fehler["patient"] = "Das Dokument gehört bereits zu diesem Patienten."
        elif ziel.ist_test != dok.patient.ist_test:
            fehler["patient"] = "Dokumente wechseln nicht zwischen Testpatienten und echten Akten."
        if fehler:
            return Response(fehler, status=status.HTTP_400_BAD_REQUEST)
        alt = dok.patient
        # Zuordnen dürfen Admins auch bei echten Akten (Festlegung 02.10.2026)
        self.pruefe_patient(alt, recht="dokumente_umhaengen")
        self.pruefe_patient(ziel, recht="dokumente_umhaengen")
        quelle = dok.pfad
        if not quelle.is_file():
            return Response({"fehler": "Die Datei fehlt im Dokumentenverzeichnis. Bitte die Administration informieren."},
                            status=status.HTTP_409_CONFLICT)
        neu_relativ = dokument_pfad(ziel, dok.originalname)
        ziel_pfad = settings.EPM_DOKUMENTE / neu_relativ
        ziel_pfad.parent.mkdir(mode=0o750, parents=True, exist_ok=True)
        # erst verlinken (gleiches Dateisystem: atomar), die alte Datei erst nach dem Speichern entfernen – so zeigt die
        # Datenbank auch nach einem Absturz mittendrin auf eine vorhandene Datei
        os.link(quelle, ziel_pfad)
        try:
            with transaction.atomic():
                dok.patient = ziel
                dok.datei = neu_relativ
                dok._history_user = request.user
                dok._change_reason = "Von einer anderen Akte übernommen"
                dok.save()
                # war das Dokument als unterschriebenes Blatt an einer Erklärung der bisherigen Akte verknüpft,
                # endet die Verknüpfung (die Erklärung selbst bleibt)
                for erklaerung in Erklaerung.objects.filter(dokument=dok):
                    erklaerung.dokument = None
                    erklaerung._history_user = request.user
                    erklaerung._change_reason = "Verknüpftes Dokument einer anderen Akte zugeordnet"
                    erklaerung.save()
                # ebenso der OP-Bericht an einem Eingriff (RGC, 21.11.2026)
                for eingriff in Eingriff.objects.filter(dokument=dok):
                    eingriff.dokument = None
                    eingriff._history_user = request.user
                    eingriff._change_reason = "Verknüpftes Dokument einer anderen Akte zugeordnet"
                    eingriff.save()
                DokumentVorgang.objects.create(art=DokumentVorgang.Art.UMGEHAENGT, dokument_id=dok.id, von_patient=alt,
                                               nach_patient=ziel, grund=grund, person=request.user, sha256=dok.sha256,
                                               datei=neu_relativ)
                protokolliere(SystemEreignis.Art.DOKUMENT_UMGEHAENGT, request, objekt=f"Dokument {dok.id}",
                              titel=dok.titel, von=f"{alt.nachname}, {alt.vorname} (Nr. {alt.nummer})",
                              nach=f"{ziel.nachname}, {ziel.vorname} (Nr. {ziel.nummer})", grund=grund,
                              sha256=dok.sha256, patient_id=alt.id, nach_id=ziel.id)
                transaction.on_commit(lambda: quelle.unlink(missing_ok=True), robust=True)
        except BaseException:
            ziel_pfad.unlink(missing_ok=True)  # Datenbank unverändert → Datei bleibt, wo sie war
            raise
        return Response(DokumentSerializer(dok, context=self.get_serializer_context()).data)

    LOESCHCODE = "epm_loeschcode"
    LOESCH_MINUTEN = 5

    @action(detail=True, methods=["post"], url_path="loeschen-vorbereiten", permission_classes=[LoeschenRecht])
    def loeschen_vorbereiten(self, request, pk=None):
        """Schritt 1 des endgültigen Löschens: Bestätigungscode für dieses Dokument (5 Minuten, in der Sitzung)."""
        import secrets

        dok = self.get_object()
        self._nicht_systemdokument(dok)
        self.pruefe_patient(dok.patient, loeschen=True)
        code = "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(6))
        bis = timezone.now() + timedelta(minutes=self.LOESCH_MINUTEN)
        request.session[self.LOESCHCODE] = {"dokument": dok.id, "code": code, "bis": bis.isoformat(), "versuche": 0}
        return Response({"code": code, "gueltig_bis": bis})

    @action(detail=True, methods=["post"], permission_classes=[LoeschenRecht])
    def loeschen(self, request, pk=None):
        """Schritt 2: endgültig löschen (Mediziner und Admin, Recht „Dokumente endgültig löschen“) mit Grund, Passwort, Code aus der Authenticator-App und dem
        abgetippten Bestätigungscode. Datei und Inhalt sind danach weg; Audit-Log und Verlauf („endgültig gelöscht“)
        bleiben. Jede Ablehnung steht im Audit-Log."""
        from datetime import datetime

        from accounts.zweifaktor import OHNE_ZWEITEN_FAKTOR, fehlertext, hat_zweiten_faktor, zweiter_faktor_bestaetigt

        dok = self.get_object()
        self._nicht_systemdokument(dok)
        self.pruefe_patient(dok.patient, loeschen=True)
        grund = str(request.data.get("grund", "")).strip()
        if len(grund) < 10:
            return Response({"grund": "Bitte den Grund angeben (mindestens 10 Zeichen)."}, status=status.HTTP_400_BAD_REQUEST)

        def abgelehnt(feld, meldung):
            protokolliere(SystemEreignis.Art.DOKUMENT_LOESCHEN_ABGELEHNT, request, objekt=f"Dokument {dok.id}",
                          titel=dok.titel, fehler=meldung, sha256=dok.sha256, patient_id=dok.patient_id)
            return Response({feld: meldung}, status=status.HTTP_400_BAD_REQUEST)

        sitzung = request.session.get(self.LOESCHCODE) or {}
        if sitzung.get("dokument") != dok.id or datetime.fromisoformat(sitzung["bis"]) < timezone.now():
            request.session.pop(self.LOESCHCODE, None)
            return abgelehnt("bestaetigung", "Der Bestätigungscode ist abgelaufen. Bitte einen neuen anfordern.")
        eingabe = "".join(ch for ch in str(request.data.get("bestaetigung", "")).upper() if ch.isalnum())
        if eingabe != sitzung["code"]:
            sitzung["versuche"] = sitzung.get("versuche", 0) + 1
            if sitzung["versuche"] >= 3:
                request.session.pop(self.LOESCHCODE, None)
                return abgelehnt("bestaetigung", "Bestätigungscode dreimal falsch. Bitte einen neuen anfordern.")
            request.session[self.LOESCHCODE] = sitzung
            return abgelehnt("bestaetigung", "Der Bestätigungscode stimmt nicht.")
        from accounts.api import bestaetigung_fehlgeschlagen, bestaetigung_gelungen

        if not hat_zweiten_faktor(request.user):
            # Festlegung 03.10.2026: endgültig löschen nur mit eingerichtetem zweitem Faktor
            return abgelehnt("code", OHNE_ZWEITEN_FAKTOR)
        if not request.user.check_password(str(request.data.get("kennwort", ""))):
            antwort = abgelehnt("kennwort", "Passwort falsch.")
            return bestaetigung_fehlgeschlagen(request, "loeschen_kennwort") or antwort
        if not zweiter_faktor_bestaetigt(request, notfallcodes=False):
            antwort = abgelehnt("code", fehlertext(request, "Code aus der Authenticator-App falsch oder schon verwendet."))
            return bestaetigung_fehlgeschlagen(request, "loeschen_2fa") or antwort
        bestaetigung_gelungen(request)
        request.session.pop(self.LOESCHCODE, None)
        pfad = dok.pfad
        dok_id, sha, datei = dok.id, dok.sha256, dok.datei
        # Frühere Fassungen derselben Datei (z. B. vor „Text erkennen“, F170): auch sie gelten als gelöscht – sonst
        # brächte eine ältere Sicherung das Dokument mit der alten Prüfsumme zurück
        fruehere = sorted({x for x in dok.history.values_list("sha256", flat=True) if x and x != sha})
        akte = f"{dok.patient.nachname}, {dok.patient.vorname} (Nr. {dok.patient.nummer})"
        with transaction.atomic():
            vorgang = DokumentVorgang.objects.create(art=DokumentVorgang.Art.GELOESCHT, dokument_id=dok_id,
                                                     von_patient=dok.patient, grund=grund, person=request.user,
                                                     sha256=sha, datei=datei)
            # Art. 17 DSGVO (U15): kein Titel, kein Dateiname im Nachweis – nur Typ, Größe, Prüfsumme, Zeitpunkte
            protokolliere(SystemEreignis.Art.DOKUMENT_GELOESCHT, request, objekt=f"Dokument {dok_id}", akte=akte,
                          grund=grund, sha256=sha, groesse=dok.groesse, typ=dok.typ.wert if dok.typ else "",
                          hochgeladen_am=dok.hochgeladen_am.isoformat() if dok.hochgeladen_am else "",
                          patient_id=dok.patient_id)
            # Arbeitskopien in „Scans“ (Werte übernehmen, F171) samt Dateien sofort mit entfernen
            from scans import dienst as scans_dienst
            from scans.models import Scan

            for arbeitskopie in Scan.objects.filter(quelldokument=dok):
                scans_dienst.entfernen(arbeitskopie)
            dok._history_user = request.user
            dok._change_reason = "Endgültig gelöscht"
            dok.delete()
            for pruefsumme in (sha, *fruehere):
                schwaerze_dokument(dok_id, pruefsumme)
            eintrag = {"dokument": dok_id, "sha256": sha, "datei": datei, "patient": vorgang.von_patient_id,
                       "person": request.user.id, "geloescht_am": timezone.now().isoformat(timespec="seconds")}
            if fruehere:
                eintrag["fruehere_sha256"] = fruehere
            transaction.on_commit(lambda: trage_ein(eintrag), robust=True)
            transaction.on_commit(lambda: pfad.unlink(missing_ok=True), robust=True)
        return Response(status=status.HTTP_204_NO_CONTENT)

    def get_queryset(self):
        return super().get_queryset().select_related("typ", "hochgeladen_von", "erkannter_text")

    @action(detail=True, methods=["get"])
    def text(self, request, pk=None):
        """Erkannter Text (Scans, F163) zum Lesen und Kopieren."""
        dok = self.get_object()
        t = getattr(dok, "erkannter_text", None)
        if t is None:
            return Response({"fehler": "Für dieses Dokument gibt es keinen erkannten Text."},
                            status=status.HTTP_404_NOT_FOUND)
        return Response({"text": t.text, "sicherheit": t.sicherheit, "verfahren": t.verfahren,
                         "erkannt_am": t.erkannt_am})

    @action(detail=True, methods=["get"])
    def datei(self, request, pk=None):
        """Download: in Produktion liefert Nginx die Datei (X-Accel-Redirect), Django prüft nur das Recht."""
        dok = self.get_object()
        inline = request.query_params.get("anzeigen") == "1"
        art = "inline" if inline else "attachment"
        name = dok.originalname.replace('"', "")
        from urllib.parse import quote
        dispo = f"{art}; filename*=UTF-8''{quote(name)}"
        if settings.EPM_X_ACCEL:
            antwort = HttpResponse(content_type=dok.mime)
            antwort["X-Accel-Redirect"] = settings.EPM_X_ACCEL_PREFIX + dok.datei
        else:
            antwort = FileResponse(open(dok.pfad, "rb"), content_type=dok.mime)
        antwort["Content-Disposition"] = dispo
        antwort["Cache-Control"] = "private, no-store"
        antwort["X-Content-Type-Options"] = "nosniff"
        return antwort


# ================================================================= Startseite
# ================================================================= Bezugspersonen und Ärzte der Akte
class _StammEintragViewSet(AktenEintragViewSet, mixins.ListModelMixin, mixins.RetrieveModelMixin,
                           mixins.CreateModelMixin, mixins.UpdateModelMixin):
    """Teil der Stammdaten der Akte: schreiben mit „Patienten anlegen, Diagnose, Therapie, Stammdaten ändern“.
    Kein Löschen (405): nicht mehr Aktuelles wird mit ``aktiv: false`` markiert und bleibt im Verlauf."""

    permission_classes = [AktenRecht]
    filterset_fields = ["patient", "aktiv"]
    pagination_class = None

    def perform_create(self, serializer):
        self.pruefe_patient(serializer.validated_data["patient"])
        serializer.save(angelegt_von=self.request.user)

    def perform_update(self, serializer):
        self.pruefe_patient(serializer.instance.patient)
        serializer.save()


class _PatientFest:
    def validate_patient(self, patient):
        if self.instance and patient != self.instance.patient:
            raise serializers.ValidationError("Der Patient kann nicht geändert werden.")
        return patient


class BezugspersonSerializer(FirmaFeld, _PatientFest, serializers.ModelSerializer):
    beziehung_name = serializers.CharField(source="beziehung.wert", read_only=True, default=None)
    angelegt_von_name = serializers.SerializerMethodField()

    class Meta:
        model = Bezugsperson
        fields = ["id", "patient", "beziehung", "beziehung_name", "name", "telefon", "mobil", "email", "strasse",
                  "plz", "ort", "notiz", "auskunft_erlaubt", "aktiv", "angelegt_am", "angelegt_von_name"]
        read_only_fields = ["angelegt_am"]

    def get_angelegt_von_name(self, obj):
        return benutzername(obj.angelegt_von)

    def validate_name(self, wert):
        if not wert.strip():
            raise serializers.ValidationError("Bitte einen Namen eingeben.")
        return wert.strip()

    def validate_beziehung(self, wert):
        if wert is not None and wert.liste != Auswahlwert.Liste.BEZIEHUNG:
            raise serializers.ValidationError("Ungültiger Wert für die Liste „Beziehung“.")
        if wert is not None and not wert.aktiv and (self.instance is None or self.instance.beziehung_id != wert.id):
            raise serializers.ValidationError("Dieser Wert ist ausgeblendet.")
        return wert


class BezugspersonViewSet(_StammEintragViewSet):
    """Bezugspersonen (Mutter, Vater, Betreuer/in …) je Patient: ``?patient=ID&aktiv=true``."""

    model = Bezugsperson
    serializer_class = BezugspersonSerializer

    def get_queryset(self):
        return super().get_queryset().select_related("beziehung", "angelegt_von")


class ArztKurzSerializer(serializers.ModelSerializer):
    class Meta:
        model = Arzt
        fields = ["id", "name", "praxis", "fachrichtung", "strasse", "plz", "ort", "telefon", "fax", "email", "aktiv"]


class PatientArztSerializer(FirmaFeld, _PatientFest, serializers.ModelSerializer):
    arzt_daten = ArztKurzSerializer(source="arzt", read_only=True)
    rolle_name = serializers.CharField(source="get_rolle_display", read_only=True)
    angelegt_von_name = serializers.SerializerMethodField()

    class Meta:
        model = PatientArzt
        fields = ["id", "patient", "arzt", "arzt_daten", "rolle", "rolle_name", "notiz", "aktiv", "angelegt_am",
                  "angelegt_von_name"]
        read_only_fields = ["angelegt_am"]

    def get_angelegt_von_name(self, obj):
        return benutzername(obj.angelegt_von)

    def validate_arzt(self, arzt):
        if self.instance is not None and arzt != self.instance.arzt:
            raise serializers.ValidationError("Der Arzt kann nicht getauscht werden; bitte neu zuordnen.")
        if self.instance is None and not arzt.aktiv:
            raise serializers.ValidationError("Dieser Arzt ist deaktiviert.")
        return arzt

    def validate(self, attrs):
        attrs = super().validate(attrs)
        patient = attrs.get("patient") or self.instance.patient
        arzt = attrs.get("arzt") or self.instance.arzt
        rolle = attrs.get("rolle") or (self.instance.rolle if self.instance else PatientArzt.Rolle.HAUSARZT)
        aktiv = attrs.get("aktiv", self.instance.aktiv if self.instance else True)
        if aktiv:
            doppelt = PatientArzt.objects.filter(patient=patient, arzt=arzt, rolle=rolle, aktiv=True)
            if self.instance is not None:
                doppelt = doppelt.exclude(pk=self.instance.pk)
            if doppelt.exists():
                raise serializers.ValidationError({"arzt": "Dieser Arzt ist mit dieser Rolle bereits zugeordnet."})
        return attrs


class PatientArztViewSet(_StammEintragViewSet):
    """Ärzte eines Patienten aus der gemeinsamen Ärzteliste: ``?patient=ID&aktiv=true``."""

    model = PatientArzt
    serializer_class = PatientArztSerializer

    def get_queryset(self):
        return super().get_queryset().select_related("arzt", "angelegt_von")


class DiagnoseSerializer(FirmaFeld, ModelClean, _PatientFest, serializers.ModelSerializer):
    """Diagnose mit ICD-Code und Zusatzkennzeichen (F117)."""

    kennzeichen_name = serializers.CharField(source="get_kennzeichen_display", read_only=True)
    anzeige = serializers.CharField(read_only=True)
    angelegt_von_name = serializers.SerializerMethodField()

    class Meta:
        model = Diagnose
        fields = ["id", "patient", "bezeichnung", "icd_code", "kennzeichen", "kennzeichen_name", "anzeige",
                  "seit", "notiz", "reihenfolge", "aktiv", "beendet_am", "angelegt_am", "angelegt_von_name"]
        read_only_fields = ["angelegt_am", "beendet_am"]

    def get_angelegt_von_name(self, obj):
        return benutzername(obj.angelegt_von)

    def validate_bezeichnung(self, wert):
        if not wert.strip():
            raise serializers.ValidationError("Bitte die Bezeichnung angeben.")
        return wert.strip()

    def validate_icd_code(self, wert):
        """Großschreibung hier vereinheitlichen: ``ModelClean`` prüft nur, gespeichert wird der Serializer-Wert."""
        return (wert or "").strip().upper()


class DiagnoseViewSet(_StammEintragViewSet):
    """Diagnosen eines Patienten: ``?patient=ID&aktiv=true``.

    Jede neue Kombination aus ICD-Code und Bezeichnung wandert in den Katalog unter Vorlagen › Diagnosen,
    damit die Liste im Hintergrund von allein mitwächst (U53)."""

    model = Diagnose
    serializer_class = DiagnoseSerializer

    def get_queryset(self):
        return super().get_queryset().select_related("angelegt_von")

    def _in_katalog(self, diagnose):
        from stammdaten.models import Diagnosevorlage

        Diagnosevorlage.objects.get_or_create(icd_code=diagnose.icd_code, bezeichnung=diagnose.bezeichnung)

    def perform_create(self, serializer):
        super().perform_create(serializer)
        self._in_katalog(serializer.instance)

    def perform_update(self, serializer):
        super().perform_update(serializer)
        self._in_katalog(serializer.instance)


class EingriffSerializer(FirmaFeld, ModelClean, _PatientFest, serializers.ModelSerializer):
    """Durchgeführte Therapie oder Operation mit OPS- und ICD-Code (RGC, 21.11.2026)."""

    art_name = serializers.CharField(source="get_art_display", read_only=True)
    status_name = serializers.CharField(source="get_status_display", read_only=True)
    kennzeichen_name = serializers.CharField(source="get_kennzeichen_display", read_only=True)
    diagnose_anzeige = serializers.CharField(source="diagnose.anzeige", read_only=True, default=None)
    dokument_titel = serializers.CharField(source="dokument.titel", read_only=True, default=None)
    angelegt_von_name = serializers.SerializerMethodField()

    class Meta:
        model = Eingriff
        fields = ["id", "patient", "art", "art_name", "bezeichnung", "ops_codes", "icd_code", "diagnose_bezeichnung",
                  "kennzeichen", "kennzeichen_name", "status", "status_name", "datum", "genehmigt_am", "genehmigung",
                  "notiz", "diagnose", "diagnose_anzeige", "dokument", "dokument_titel", "aktiv", "angelegt_am",
                  "angelegt_von_name"]
        # Festlegung 21.11.2026 (U77): die Diagnose eines Eingriffs kommt immer als „G – gesichert“ in die Liste
        read_only_fields = ["angelegt_am", "diagnose", "kennzeichen"]

    def get_angelegt_von_name(self, obj):
        return benutzername(obj.angelegt_von)

    def validate_bezeichnung(self, wert):
        return wert.strip()

    def validate_diagnose_bezeichnung(self, wert):
        return wert.strip()

    def validate_icd_code(self, wert):
        return (wert or "").strip().upper()

    def validate_ops_codes(self, wert):
        """„5-455.01; 5-469.20“ einheitlich speichern; ungültige Codes meldet ``Eingriff.clean``."""
        from stammdaten.models import ops_codes_ordnen

        geordnet, falsch = ops_codes_ordnen(wert)
        return wert if falsch else geordnet

    def validate(self, attrs):
        # Datum der Genehmigung bzw. des Eingriffs vorbelegen, wenn der Status gesetzt wird und keins angegeben ist
        status = attrs.get("status", self.instance.status if self.instance else Eingriff.Status.BEANTRAGT)
        alt = self.instance.status if self.instance else None
        heute = timezone.localdate()
        if status != alt:
            if status in Eingriff.UEBERNAHME and not attrs.get("genehmigt_am", getattr(self.instance, "genehmigt_am", None)):
                attrs["genehmigt_am"] = heute
            if status == Eingriff.Status.DURCHGEFUEHRT and not attrs.get("datum", getattr(self.instance, "datum", None)):
                attrs["datum"] = heute
        return super().validate(attrs)


class EingriffViewSet(_StammEintragViewSet):
    """Eingriffe eines Patienten (RGC, 21.11.2026): ``?patient=ID&aktiv=true``. Kein Löschen – ``aktiv: false``.

    Mit ``status`` „genehmigt“ oder „durchgefuehrt“ steht die Diagnose des Eingriffs in der Diagnoseliste der Akte
    (``Eingriff.diagnose_uebernehmen``); neue OPS-Codes mit Bezeichnung wandern in die OPS-Liste unter Vorlagen."""

    model = Eingriff
    serializer_class = EingriffSerializer
    filterset_fields = ["patient", "aktiv", "status"]

    def get_queryset(self):
        return super().get_queryset().select_related("angelegt_von", "diagnose", "dokument")

    def _nachher(self, eingriff):
        from stammdaten.models import Opsvorlage

        eingriff.diagnose_uebernehmen(self.request.user)
        codes = [c for c in eingriff.ops_codes.split(", ") if c]
        if len(codes) == 1:
            # nur eindeutige Paare wandern in die Liste: bei mehreren Codes passt die eine Bezeichnung nicht zu jedem
            Opsvorlage.objects.get_or_create(ops_code=codes[0], bezeichnung=eingriff.bezeichnung)

    def perform_create(self, serializer):
        super().perform_create(serializer)
        self._nachher(serializer.instance)

    def perform_update(self, serializer):
        super().perform_update(serializer)
        self._nachher(serializer.instance)


class MedikamentSerializer(FirmaFeld, ModelClean, _PatientFest, serializers.ModelSerializer):
    """Medikament im Medikamentenplan (Wunsch 11.10.2026). ``aktiv: false`` setzt ab (Datum heute, wenn keins
    angegeben ist), ``aktiv: true`` setzt wieder an."""

    schema = serializers.CharField(read_only=True)
    dosierung = serializers.CharField(read_only=True)
    angelegt_von_name = serializers.SerializerMethodField()

    class Meta:
        model = Medikament
        fields = ["id", "patient", "wirkstoff", "handelsname", "staerke", "darreichungsform", "morgens", "mittags",
                  "abends", "nachts", "dosierung_frei", "einheit", "bedarf", "hinweise", "grund", "seit", "aktiv",
                  "abgesetzt_am", "absetzgrund", "reihenfolge", "schema", "dosierung", "angelegt_am",
                  "angelegt_von_name"]
        read_only_fields = ["angelegt_am"]

    def get_angelegt_von_name(self, obj):
        return benutzername(obj.angelegt_von)

    def validate(self, attrs):
        # Freitexte getrimmt speichern (``ModelClean`` prüft nur, gespeichert wird der Serializer-Wert)
        for feld, wert in attrs.items():
            if isinstance(wert, str):
                attrs[feld] = wert.strip()
        return super().validate(attrs)


class MedikamentViewSet(_StammEintragViewSet):
    """Medikamentenplan eines Patienten: ``?patient=ID&aktiv=true``. Kein Löschen – Medikamente werden abgesetzt
    (``POST …/absetzen/``) und bei Bedarf wieder angesetzt (``POST …/ansetzen/``); jede Fassung steht im Verlauf."""

    model = Medikament
    serializer_class = MedikamentSerializer
    filterset_fields = ["patient", "aktiv", "bedarf"]

    def get_queryset(self):
        return super().get_queryset().select_related("angelegt_von")

    def _speichern(self, medikament):
        try:
            medikament.full_clean(exclude=["patient", "angelegt_von", "firma"])
        except DjangoValidationError as e:
            raise serializers.ValidationError(e.message_dict)
        medikament._history_user = self.request.user
        medikament.save()
        return Response(self.get_serializer(medikament).data)

    @action(detail=True, methods=["post"])
    def absetzen(self, request, pk=None):
        """``{"absetzgrund"?, "abgesetzt_am"?: "JJJJ-MM-TT"}`` – ohne Datum gilt heute."""
        m = self.get_object()
        self.pruefe_patient(m.patient)
        if not m.aktiv:
            return Response({"fehler": "Dieses Medikament ist bereits abgesetzt."}, status=status.HTTP_400_BAD_REQUEST)
        datum = serializers.DateField(allow_null=True, required=False)
        try:
            am = datum.to_internal_value(request.data["abgesetzt_am"]) if request.data.get("abgesetzt_am") else None
        except serializers.ValidationError as e:
            return Response({"abgesetzt_am": e.detail}, status=status.HTTP_400_BAD_REQUEST)
        m.aktiv = False
        m.abgesetzt_am = am or timezone.localdate()
        m.absetzgrund = str(request.data.get("absetzgrund") or "").strip()[:200]
        return self._speichern(m)

    @action(detail=True, methods=["post"])
    def ansetzen(self, request, pk=None):
        """Ein abgesetztes Medikament wieder in den Plan nehmen."""
        m = self.get_object()
        self.pruefe_patient(m.patient)
        if m.aktiv:
            return Response({"fehler": "Dieses Medikament steht bereits im Plan."}, status=status.HTTP_400_BAD_REQUEST)
        m.aktiv = True
        m.abgesetzt_am = None
        m.absetzgrund = ""
        return self._speichern(m)


class TherapieschrittSerializer(FirmaFeld, _PatientFest, serializers.ModelSerializer):
    """Schritt im Verlauf der Therapie (Wunsch 10.10.2026)."""

    angelegt_von_name = serializers.SerializerMethodField()

    class Meta:
        model = Therapieschritt
        fields = ["id", "patient", "datum", "text", "aktiv", "angelegt_am", "angelegt_von_name"]
        read_only_fields = ["angelegt_am"]

    def get_angelegt_von_name(self, obj):
        return benutzername(obj.angelegt_von)

    def validate_text(self, wert):
        if not wert.strip():
            raise serializers.ValidationError("Bitte beschreiben, was sich geändert hat.")
        return wert.strip()

    def validate_datum(self, wert):
        if wert > timezone.localdate():
            raise serializers.ValidationError("Das Datum liegt in der Zukunft.")
        return wert


class TherapieschrittViewSet(_StammEintragViewSet):
    """Verlauf der Therapie eines Patienten: ``?patient=ID&aktiv=true``. Kein Löschen, nur ``aktiv: false``."""

    model = Therapieschritt
    serializer_class = TherapieschrittSerializer

    def get_queryset(self):
        return super().get_queryset().select_related("angelegt_von")


# ================================================================= Katheter-Historie (F196, 15.10.2026)
VORHERIGER_OFFEN = "Vorheriger Katheter noch nicht als entfernt eingetragen"


def _pruefe_auswahl(wert, liste, name, instanz_wert_id=None):
    """Wert aus der richtigen Auswahlliste; ausgeblendete Werte nur, wenn sie schon am Eintrag stehen."""
    if wert is None:
        return wert
    if wert.liste != liste:
        raise serializers.ValidationError(f"Ungültiger Wert für die Liste „{name}“.")
    if not wert.aktiv and instanz_wert_id != wert.id:
        raise serializers.ValidationError("Dieser Wert ist ausgeblendet und nicht mehr wählbar.")
    return wert


class KatheterKomplikationSerializer(FirmaFeld, ModelClean, serializers.ModelSerializer):
    """Komplikation an einem Katheter: Datum (in der Liegezeit), Art aus der Liste „Katheter: Komplikation“, Notiz."""

    art_name = serializers.CharField(source="art.wert", read_only=True, default=None)
    ist_infektion = serializers.BooleanField(read_only=True)
    angelegt_von_name = serializers.SerializerMethodField()

    class Meta:
        model = KatheterKomplikation
        fields = ["id", "patient", "katheter", "datum", "art", "art_name", "ist_infektion", "notiz", "aktiv",
                  "angelegt_am", "angelegt_von_name"]
        read_only_fields = ["patient", "angelegt_am"]

    def get_angelegt_von_name(self, obj):
        return benutzername(obj.angelegt_von)

    def get_fields(self):
        """Nur Katheter aus Akten, die die Person sieht – sonst verrieten die Prüfungen Daten fremder Akten."""
        felder = super().get_fields()
        request = self.context.get("request")
        if request is not None and "katheter" in felder and not felder["katheter"].read_only:
            felder["katheter"].queryset = Katheter.objects.filter(patient__in=patienten_fuer(request.user))
        return felder

    def validate_katheter(self, katheter):
        if self.instance is not None and katheter != self.instance.katheter:
            raise serializers.ValidationError("Der Katheter einer Komplikation kann nicht getauscht werden; bitte neu "
                                              "erfassen und die falsche zurücknehmen.")
        if self.instance is None and not katheter.aktiv:
            raise serializers.ValidationError("Dieser Katheter wurde als falsch erfasst zurückgenommen.")
        return katheter

    def validate_art(self, art):
        return _pruefe_auswahl(art, Auswahlwert.Liste.KATHETER_KOMPLIKATION, "Komplikation",
                               self.instance.art_id if self.instance else None)

    def validate_notiz(self, wert):
        return (wert or "").strip()


class KatheterSerializer(FirmaFeld, ModelClean, _PatientFest, serializers.ModelSerializer):
    """Ein Katheter der Akte. ``liegedauer_tage``: bis „Entfernt am“ bzw. bis heute; ``komplikationen``: alle
    Komplikationen dieses Katheters (auch zurückgenommene, mit ``aktiv``), neueste zuerst."""

    typ_name = serializers.CharField(source="typ.wert", read_only=True, default=None)
    entfernungsgrund_name = serializers.CharField(source="entfernungsgrund.wert", read_only=True, default=None)
    liegt = serializers.BooleanField(read_only=True)
    liegedauer_tage = serializers.SerializerMethodField()
    komplikationen = KatheterKomplikationSerializer(many=True, read_only=True)
    angelegt_von_name = serializers.SerializerMethodField()

    class Meta:
        model = Katheter
        fields = ["id", "patient", "typ", "typ_name", "lage", "anlage_am", "entfernt_am", "entfernungsgrund",
                  "entfernungsgrund_name", "notiz", "aktiv", "liegt", "liegedauer_tage", "komplikationen",
                  "angelegt_am", "angelegt_von_name"]
        read_only_fields = ["angelegt_am"]

    def get_angelegt_von_name(self, obj):
        return benutzername(obj.angelegt_von)

    def get_liegedauer_tage(self, obj):
        return obj.liegedauer_tage()

    def validate_typ(self, typ):
        return _pruefe_auswahl(typ, Auswahlwert.Liste.KATHETER, "Katheter", self.instance.typ_id if self.instance else None)

    def validate_entfernungsgrund(self, grund):
        return _pruefe_auswahl(grund, Auswahlwert.Liste.KATHETER_ENTFERNUNG, "Entfernungsgrund",
                               self.instance.entfernungsgrund_id if self.instance else None)

    def validate(self, attrs):
        # Freitexte getrimmt speichern (``ModelClean`` prüft nur, gespeichert wird der Serializer-Wert)
        for feld in ("lage", "notiz"):
            if isinstance(attrs.get(feld), str):
                attrs[feld] = attrs[feld].strip()
        # ohne „Entfernt am“ kein Entfernungsgrund: wer das Datum leert, leert auch den Grund
        if "entfernt_am" in attrs and attrs["entfernt_am"] is None and "entfernungsgrund" not in attrs:
            attrs["entfernungsgrund"] = None
        return super().validate(attrs)


class KatheterViewSet(_StammEintragViewSet):
    """Katheter-Historie eines Patienten: ``?patient=ID&aktiv=true``, neueste Anlage zuerst, mit Komplikationen.
    Lesen mit „Akten lesen“, Schreiben mit „Akten bearbeiten“ (Admin nur bei Testpatienten, abgeschlossene Akten
    nicht). Kein Löschen – falsch Erfasstes mit ``aktiv: false`` zurücknehmen.

    ``POST`` antwortet zusätzlich mit ``kerndaten_aktualisiert`` (Typ in ``Patient.katheter`` übernommen) und
    ``hinweise`` (z. B. „Vorheriger Katheter noch nicht als entfernt eingetragen“).
    ``GET …/kennzahlen/?patient=ID``: aktueller Katheter mit Liegedauer, Kathetertage, Infektionen je 1000
    Kathetertage, Hinweise (``katheter_kennzahlen``)."""

    model = Katheter
    serializer_class = KatheterSerializer

    def get_queryset(self):
        return super().get_queryset().select_related("typ", "entfernungsgrund", "angelegt_von").prefetch_related(
            _komplikationen_prefetch())

    def perform_create(self, serializer):
        super().perform_create(serializer)
        k = serializer.instance
        self._kerndaten = False
        self._hinweise = []
        if k.entfernt_am is None and k.aktiv:
            # Festlegung vom 16.10.2026 (Antwort des Nutzers auf die offene Frage): Ein neuer bzw. gewechselter
            # Katheter ohne „Entfernt am“ aktualisiert das Katheterfeld der Kerndaten (Patient.katheter) und hebt
            # „kein Katheter“ auf. Ein noch offener vorheriger Katheter wird NICHT automatisch beendet – das trägt die
            # Pflege mit Datum und Grund selbst ein; bis dahin gibt es nur den Hinweis.
            p = Patient.objects.get(pk=k.patient_id)  # frisch lesen: nur Katheterfeld und „kein Katheter“ ändern
            if p.katheter_id != k.typ_id or p.kein_katheter:
                p.katheter = k.typ
                p.kein_katheter = False
                p._history_user = self.request.user
                p.save()
                self._kerndaten = True
            if Katheter.objects.filter(patient=p, aktiv=True, entfernt_am__isnull=True).exclude(pk=k.pk).exists():
                self._hinweise.append(VORHERIGER_OFFEN)

    def create(self, request, *args, **kwargs):
        antwort = super().create(request, *args, **kwargs)
        antwort.data["kerndaten_aktualisiert"] = getattr(self, "_kerndaten", False)
        antwort.data["hinweise"] = getattr(self, "_hinweise", [])
        return antwort

    @action(detail=False, methods=["get"])
    def kennzahlen(self, request):
        from .models import katheter_kennzahlen

        pid = request.query_params.get("patient")
        patient = patienten_fuer(request.user).filter(pk=pid).first() if str(pid or "").isdigit() else None
        if patient is None:
            return Response({"patient": "Patient nicht gefunden."}, status=status.HTTP_404_NOT_FOUND)
        daten = katheter_kennzahlen(patient)
        # Dezimalzahl als Zahl wie die übrige API (COERCE_DECIMAL_TO_STRING = False)
        daten["hinweise"] = [VORHERIGER_OFFEN] if daten["offen"] > 1 else []
        return Response(daten)


def _komplikationen_prefetch():
    from django.db.models import Prefetch

    return Prefetch("komplikationen", queryset=KatheterKomplikation.objects.select_related("art", "angelegt_von")
                    .order_by("-datum", "-id"))


class KatheterKomplikationViewSet(_StammEintragViewSet):
    """Komplikationen der Katheter: ``?patient=ID`` bzw. ``?katheter=ID``. Der Patient ergibt sich aus dem Katheter.
    Kein Löschen – ``aktiv: false`` nimmt zurück; jede Fassung steht im Verlauf der Akte."""

    model = KatheterKomplikation
    serializer_class = KatheterKomplikationSerializer
    filterset_fields = ["patient", "katheter", "aktiv"]

    def get_queryset(self):
        return super().get_queryset().select_related("art", "katheter", "angelegt_von")

    def perform_create(self, serializer):
        patient = serializer.validated_data["katheter"].patient
        self.pruefe_patient(patient)
        serializer.save(patient=patient, angelegt_von=self.request.user)


def _zuletzt_eingetragen(patienten, anzahl=10, person=None):
    """Neueste Einträge aus allen Bereichen (Entwurf 2 · „Zuletzt eingetragen“); ``person``: nur eigene (S10)."""
    from infusionen.models import Infusionsplan

    ids = list(patienten.values_list("id", flat=True))
    quellen = [
        ("kontakt", "Kontakt", Kontakt.history.filter(patient_id__in=ids, history_type="+")),
        ("gewicht", "Gewicht", Gewichtsmessung.history.filter(patient_id__in=ids, history_type="+")),
        ("dokument", "Dokument", Dokument.history.filter(patient_id__in=ids, history_type="+")),
        ("termin", "Termin angelegt", Termin.history.filter(patient_id__in=ids, history_type="+")),
        ("termin", "Termin erledigt",
         Termin.history.filter(patient_id__in=ids, history_type="~", erledigt_am__isnull=False)),
        ("plan", "Infusionsplan-Entwurf", Infusionsplan.history.filter(patient_id__in=ids, history_type="+")),
        ("plan", "Infusionsplan freigegeben",
         Infusionsplan.history.filter(patient_id__in=ids, history_type="~", status="aktuell", freigegeben_am__isnull=False)),
    ]
    eintraege = []
    for bereich, bezeichnung, qs in quellen:
        if person is not None:
            qs = qs.filter(history_user=person)
        if bezeichnung == "Termin erledigt":
            # nur die Fassung, in der „erledigt“ gesetzt wurde (spätere Änderungen eines erledigten Termins nicht)
            qs = qs.filter(history_date__lte=F("erledigt_am") + timedelta(seconds=5))
        for h in qs.select_related("history_user").order_by("-history_date")[:anzahl]:
            eintraege.append((h.history_date, bereich, bezeichnung, h))
    eintraege.sort(key=lambda e: e[0], reverse=True)
    namen = dict((p.id, f"{p.nachname}, {p.vorname}") for p in patienten.filter(id__in={e[3].patient_id for e in eintraege}))
    ergebnis = []
    gesehen = set()
    for zeit, bereich, bezeichnung, h in eintraege:
        schluessel = (bereich, h.id, bezeichnung)
        if schluessel in gesehen:
            continue
        gesehen.add(schluessel)
        if bezeichnung == "Infusionsplan freigegeben" and h.abgeschlossen_von_id:
            bezeichnung = "Infusionsplan nach Freigabe abgeschlossen"  # freigegeben hat der Mediziner, außerhalb von EPM
        ergebnis.append({"bereich": bereich, "bezeichnung": bezeichnung, "objekt_id": h.id,
                         "patient": h.patient_id, "name": namen.get(h.patient_id), "zeitpunkt": zeit,
                         "person": benutzername(h.history_user), "person_id": h.history_user_id})
        if len(ergebnis) == anzahl:
            break
    return ergebnis


def _wiedereinbestellung(patienten, e, grenze=50):
    """S04 „Wiedereinbestellung fällig“: Akten in Betreuung, deren letzter Kontakt über „bald fällig“ bzw. „überfällig“
    zurückliegt und für die kein offener Termin geplant ist. Längste Zeit ohne Kontakt zuerst."""
    from .kennzahlen import kontakt_grenzen, kontaktstufe

    offen = kontakt_filter(patienten.filter(abgeschlossen_am__isnull=True), "wiedereinbestellung", e)
    zeilen = list(offen.annotate(letzter=Max("kontakte__zeitpunkt", filter=Q(kontakte__storniert_am__isnull=True)))
                  .order_by(F("letzter").asc(nulls_first=True), "nachname", "vorname")
                  .values("id", "nachname", "vorname", "nummer", "ist_test", "letzter"))
    grenzen = kontakt_grenzen(e)
    stufen = {"ueberfaellig": [], "bald": []}
    for z in zeilen:
        stufe = kontaktstufe(z["letzter"], grenzen)
        if stufe:
            stufen[stufe].append({"patient": z["id"], "name": f"{z['nachname']}, {z['vorname']}", "nummer": z["nummer"],
                                  "ist_test": z["ist_test"], "letzter_kontakt": z["letzter"], "stufe": stufe})
    return {
        "ueberfaellig": stufen["ueberfaellig"][:grenze], "bald": stufen["bald"][:grenze],
        "anzahl_ueberfaellig": len(stufen["ueberfaellig"]), "anzahl_bald": len(stufen["bald"]),
        "bald_monate": e.kontakt_bald_monate, "ueberfaellig_monate": e.kontakt_ueberfaellig_monate,
    }


def _gewichtsverlauf(patient_ids, tage=180):
    """Mini-Verlauf je Patient (S06): Messungen der letzten 6 Monate mit echten Zeitabständen."""
    seit = timezone.localdate() - timedelta(days=tage)
    verlauf = {}
    for pid, am, kg_ in (Gewichtsmessung.objects.filter(patient_id__in=list(patient_ids), gemessen_am__gte=seit)
                         .order_by("patient_id", "gemessen_am", "id").values_list("patient_id", "gemessen_am", "gewicht_kg")):
        verlauf.setdefault(pid, []).append({"am": am, "kg": kg_})
    return verlauf


def _woche(termine_qs, heute):
    """Wochenstreifen (S03): die 7 Tage ab heute mit Anzahl offener Termine, davon Praxistermine, und Feiertagen."""
    from .kalender import feiertage_zwischen

    bis = heute + timedelta(days=6)
    feiertage = {f["datum"]: f["name"] for f in feiertage_zwischen(heute, bis)}
    zaehlung = {}
    for datum_, art in termine_qs.filter(faellig_am__range=(heute, bis)).values_list("faellig_am", "art"):
        z = zaehlung.setdefault(datum_, [0, 0])
        z[0] += 1
        z[1] += art == Termin.Art.PRAXISTERMIN
    return [{"datum": heute + timedelta(days=i), "anzahl": zaehlung.get(heute + timedelta(days=i), [0, 0])[0],
             "praxistermine": zaehlung.get(heute + timedelta(days=i), [0, 0])[1],
             "feiertag": feiertage.get(heute + timedelta(days=i))} for i in range(7)]


BESTAETIGUNG_TAGE = 14  # F185: Praxistermine ab morgen bis in zwei Wochen ohne Terminbestätigung


def tagesliste(user, patienten, termine, wieder, e) -> dict:
    """„Heute zu tun“ auf der Startseite (F184): kurze, priorisierte Liste für die Pflege.

    ``patienten`` und ``termine`` sind schon auf Akten in Betreuung ohne Testpatienten beschränkt (Testzugänge: nur
    Testpatienten). Was erledigt ist, fehlt von allein: erledigte Termine, erstellte Bestätigungen, nachgetragene
    Angaben. Bestätigungen und Praxistermine ohne Ort nur mit dem Recht „Einträge erfassen“."""
    from infusionen.models import Infusionsplan

    from . import infoblatt, luecken

    heute = timezone.localdate()

    def t(qs, n=50):
        return TerminSerializer(qs.order_by("faellig_am", F("uhrzeit").asc(nulls_first=True), "id")[:n], many=True,
                                context={"_bestaetigung_an": e.terminbestaetigung_anbieten}).data

    nachfassen = termine.filter(art__in=[Termin.Art.RUECKRUF, Termin.Art.WIEDERVORLAGE], faellig_am__lte=heute)
    erfassen = user.hat_recht("eintraege_erfassen")
    daten = {
        "termine_heute": t(termine.filter(faellig_am=heute).exclude(
            art__in=[Termin.Art.RUECKRUF, Termin.Art.WIEDERVORLAGE])),
        "rueckrufe": t(nachfassen),
        "rueckrufe_anzahl": nachfassen.count(),
        "rueckrufe_ueberfaellig": nachfassen.filter(faellig_am__lt=heute).count(),
        "kontakt_ueberfaellig": wieder["anzahl_ueberfaellig"],
        "kontakt_monate": e.kontakt_ueberfaellig_monate,
        "plaene_pruefen": Infusionsplan.objects.filter(patient__in=patienten,
                                                       status=Infusionsplan.Status.ENTWURF).count(),
        "fehlende_angaben": luecken.zaehlen(patienten, e),
        "gewicht_fehlt_monate": e.gewicht_fehlt_monate,
        "bestaetigung_fehlt": [],
        "ohne_ort": [],
    }
    if erfassen and e.terminbestaetigung_anbieten:
        kandidaten = termine.filter(art=Termin.Art.PRAXISTERMIN, bestaetigung_am__isnull=True,
                                    faellig_am__range=(heute + timedelta(days=1),
                                                       heute + timedelta(days=BESTAETIGUNG_TAGE)))
        kandidaten = kandidaten.filter(~Q(patient__email="") | (
            ~Q(patient__strasse="") & ~Q(patient__plz="") & ~Q(patient__ort="")))
        daten["bestaetigung_fehlt"] = t(kandidaten)
    if erfassen:
        # wie das Infoblatt an die Praxis (F177): Praxistermine ohne Ort fehlen dort
        _, ohne = infoblatt.aufteilen(luecken.ort_termine(patienten.values_list("id", flat=True))
                                      .filter(id__in=termine.values("id")).select_related("patient", "ort"),
                                      infoblatt.praxisort())
        daten["ohne_ort"] = TerminSerializer(ohne[:50], many=True).data
    return daten


def startseite_daten(user):
    from accounts.api import notfallcodes_stand
    from infusionen.models import Infusionsplan
    from stammdaten.models import Einstellungen

    from .infoblatt import erinnerung as infoblatt_erinnerung

    heute = timezone.localdate()
    e = Einstellungen.aktuell()
    patienten = patienten_fuer(user).filter(abgeschlossen_am__isnull=True)
    termine = sichtbare_termine(Termin.objects.filter(patient__in=patienten, erledigt_am__isnull=True)).select_related(
        "patient", "ort", "angelegt_von")
    sieben_tage = termine.filter(faellig_am__gte=heute, faellig_am__lte=heute + timedelta(days=6))

    def t(qs):
        # Einstellung zur Terminbestätigung mitgeben, sonst liest jede Liste die Einstellungen erneut
        return TerminSerializer(qs.order_by("faellig_am", "uhrzeit")[:100], many=True,
                                context={"_bestaetigung_an": e.terminbestaetigung_anbieten}).data

    werte = kennzahlen(patienten.only("id", "versorger", "kein_versorger", "nachname", "vorname", "nummer",
                                      *KENNZAHLEN_FELDER))
    gewicht_liste = {p.id: p for p in patienten.only("id", "nachname", "vorname", "nummer")}
    warnungen = sorted(
        ({"patient": pid, "name": f"{gewicht_liste[pid].nachname}, {gewicht_liste[pid].vorname}",
          "nummer": gewicht_liste[pid].nummer, "gewicht": k["gewicht"], "prozent": k["trend"]["prozent"]}
         for pid, k in werte.items() if k["trend"] and k["trend"]["warnung"]),
        key=lambda w: w["prozent"],
    )
    verlauf = _gewichtsverlauf(w["patient"] for w in warnungen)
    for w in warnungen:
        w["verlauf"] = verlauf.get(w["patient"], [])

    grenze = heute - timedelta(days=30 * e.plan_alter_warnung_monate)
    plaene = Infusionsplan.objects.filter(patient__in=patienten).select_related("patient", "erstellt_von",
                                                                               "freigegeben_von")
    entwuerfe = plaene.filter(status=Infusionsplan.Status.ENTWURF).order_by("-erstellt_am")
    alte = plaene.filter(status=Infusionsplan.Status.AKTUELL, gueltig_ab__lt=grenze,
                         patient__kein_plan=False).order_by("gueltig_ab")

    def pl(qs):
        return [{"id": x.id, "patient": x.patient_id, "name": f"{x.patient.nachname}, {x.patient.vorname}",
                 "gueltig_ab": x.gueltig_ab, "status": x.status, "erstellt_am": x.erstellt_am,
                 "erstellt_von": benutzername(x.erstellt_von), "freigegeben_am": x.freigegeben_am}
                for x in qs[:50]]

    statistik = patienten if user.ist_test else patienten.filter(ist_test=False)
    # ``statistik`` ist eine Teilmenge von ``patienten``: deren Kennzahlen gleich mitverwenden
    pruefen = pruefliste(statistik, vorab=werte)
    # Datenschutz-Anfragen betreffen oft abgeschlossene Akten (Löschung, Auskunft) – hier zählen alle Akten im
    # Bereich der Person, für die sie Anfragen sieht; ohne Datenschutz-Recht erscheint nichts.
    pruefen["datenschutz_anfragen"] = pruefen["datenschutz_ueberfaellig"] = 0
    if user.hat_recht("datenschutz_bearbeiten") or user.hat_recht("datenschutz_entscheiden"):
        bereich = patienten_mit_eingeschraenkten(user)
        offen = list(Datenschutzanfrage.objects.filter(
            patient__in=bereich if user.ist_test else bereich.filter(ist_test=False), erledigt_am__isnull=True))
        pruefen["datenschutz_anfragen"] = len(offen)
        pruefen["datenschutz_ueberfaellig"] = sum(1 for a in offen if a.ueberfaellig)
    wieder = _wiedereinbestellung(patienten, e)
    # Kennzahlenleiste (S01) ohne Testpatienten wie „In Betreuung“ (F13: Testpatienten fehlen in Zahlen und Prüfliste) –
    # sonst zählten die Musterdaten der Testumgebung dauerhaft bei „Termine überfällig“ und „Kontakt fällig“ mit.
    # Die Kacheln selbst zeigen Testpatienten wie bisher mit dem Hinweis „Test“.
    stat_termine = termine if user.ist_test else termine.filter(patient__ist_test=False)
    stat_sieben = stat_termine.filter(faellig_am__gte=heute, faellig_am__lte=heute + timedelta(days=6))
    stat_wieder = wieder if user.ist_test else _wiedereinbestellung(statistik, e)
    return {
        "termine": {
            "ueberfaellig": t(termine.filter(faellig_am__lt=heute)),
            "heute": t(termine.filter(faellig_am=heute)),
            # heute und die 6 folgenden Tage – wie der Wochenstreifen und die Kennzahl „Termine in 7 Tagen“
            "naechste_7_tage": t(sieben_tage),
        },
        "woche": _woche(termine, heute),
        "gewichtswarnungen": warnungen,
        "gewicht_schwelle": {"prozent": e.gewicht_warnung_prozent, "monate": e.gewicht_warnung_monate},
        "infusionsplaene": {
            "entwuerfe": pl(entwuerfe),
            "aelter_als_grenze": pl(alte),
            "anzahl_entwuerfe": entwuerfe.count(),
            "anzahl_aelter": alte.count(),
            "grenze_monate": e.plan_alter_warnung_monate,
        },
        "pruefen": pruefen,
        "wiedereinbestellung": wieder,
        "zuletzt_eingetragen": _zuletzt_eingetragen(patienten),
        "zuletzt_von_mir": _zuletzt_eingetragen(patienten, person=user),
        "zahlen": {
            # Statistik ohne Testpatienten (für Testzugänge: nur Testpatienten)
            "in_betreuung": statistik.count(),
            # nur Akten mit mindestens einem offenen Termin (vorher zählten auch Akten ganz ohne Termin mit: der Filter
            # über die Verknüpfung traf bei fehlendem Termin auf NULL)
            "mit_offenem_termin": statistik.filter(
                id__in=Termin.objects.filter(erledigt_am__isnull=True).values("patient_id")).count(),
            # gezählt wie die Kacheln „Termine und Wiedervorlagen“ und „Wiedereinbestellung fällig“, ohne Testpatienten
            "termine_7_tage": stat_sieben.count(),
            "praxistermine_7_tage": stat_sieben.filter(art=Termin.Art.PRAXISTERMIN).count(),
            "termine_ueberfaellig": stat_termine.filter(faellig_am__lt=heute).count(),
            "kontakt_ueberfaellig": stat_wieder["anzahl_ueberfaellig"],
            "kontakt_bald": stat_wieder["anzahl_bald"],
        },
        # S08: Hinweis „Nur noch n Notfall-Codes übrig“ für die angemeldete Person
        "notfallcodes": notfallcodes_stand(user),
        # F177: „Praxis … informieren“ vor dem nächsten Zeitraum, solange dafür noch kein Infoblatt erstellt ist
        "infoblatt": infoblatt_erinnerung(user),
        # F184: „Heute zu tun“ – ohne Testpatienten (für Testzugänge: nur Testpatienten) und ohne abgeschlossene Akten
        "tagesliste": tagesliste(user, statistik, stat_termine, stat_wieder, e),
        # Kopfzeile (O-07): Zustand der Sicherungen vom Systemagenten – für alle sichtbar, ohne Zugangsdaten
        "sicherung": sicherung_kurz(),
    }


def sicherung_kurz():
    from system.sicherung import kurzstatus

    return kurzstatus()


class StartseiteViewSet(viewsets.ViewSet):
    permission_classes = [recht("akten_lesen")]

    def list(self, request):
        from audit.bereinigung import taeglich

        taeglich()  # abgelaufene Sitzungen, Audit-Log nach der eingestellten Aufbewahrung (höchstens einmal am Tag)
        return Response(startseite_daten(request.user))


class KalenderViewSet(viewsets.ViewSet):
    """
    GET /api/kalender/?von=JJJJ-MM-TT&bis=JJJJ-MM-TT&erledigte=1&faelligkeiten=0
    Globaler Kalender: Termine aller Patienten im Zeitraum, offene überfällige Termine, berechnete Fälligkeiten
    (Kontakt, Infusionsplan) und Feiertage. Lesen mit „Akten lesen“; Termine anlegen/ändern über /api/termine/.
    """

    permission_classes = [recht("akten_lesen")]

    def list(self, request):
        from stammdaten.models import Einstellungen

        from .kalender import MAX_TAGE, faelligkeiten, feiertage_zwischen

        p = request.query_params
        von, bis = _datum(p.get("von", "")), _datum(p.get("bis", ""))
        fehler = {}
        if von is None:
            fehler["von"] = "Bitte ein Datum (JJJJ-MM-TT) angeben."
        if bis is None:
            fehler["bis"] = "Bitte ein Datum (JJJJ-MM-TT) angeben."
        if not fehler and bis < von:
            fehler["bis"] = "„bis“ liegt vor „von“."
        if not fehler and (bis - von).days > MAX_TAGE:
            fehler["bis"] = f"Höchstens {MAX_TAGE} Tage auf einmal."
        if fehler:
            return Response(fehler, status=status.HTTP_400_BAD_REQUEST)
        heute = timezone.localdate()
        patienten = patienten_fuer(request.user)
        # F142: ausgeblendete Termine erscheinen nicht im Kalender (zurückholen in der Akte)
        termine = (sichtbare_termine(Termin.objects.filter(patient__in=patienten)).select_related("patient", "ort", "angelegt_von",
                                                                                                    "erledigt_von")
                   .order_by("faellig_am", F("uhrzeit").asc(nulls_first=True), "id"))
        im_zeitraum = termine.filter(faellig_am__range=(von, bis))
        if str(p.get("erledigte", "1")).lower() in ("0", "false", "nein"):
            im_zeitraum = im_zeitraum.filter(erledigt_am__isnull=True)
        ueberfaellig = termine.filter(erledigt_am__isnull=True, faellig_am__lt=heute,
                                      patient__abgeschlossen_am__isnull=True)
        daten = {
            "von": von, "bis": bis, "heute": heute,
            "termine": TerminSerializer(im_zeitraum[:2000], many=True).data,
            "termine_ueberfaellig": TerminSerializer(ueberfaellig[:300], many=True).data,
            "faelligkeiten": [],
            "grenzen": {},
            "feiertage": feiertage_zwischen(von, bis),
            # Infoblatt an die Praxis (F177): Vorschlag für den Zeitraum im Dialog (nächste Woche oder nächster Monat)
            "infoblatt_rhythmus": Einstellungen.aktuell().infoblatt_rhythmus,
        }
        if str(p.get("faelligkeiten", "1")).lower() not in ("0", "false", "nein"):
            daten["faelligkeiten"], daten["grenzen"] = faelligkeiten(patienten, bis)
        return Response(daten)

    @action(detail=False, methods=["post"], permission_classes=[EintragRecht])
    def ankuendigung(self, request):
        """Infoblatt an die Praxis (F177, vorher Patientenankündigung F173): Praxistermine im Zeitraum, nach Tag und
        Uhrzeit.

        ``{"von", "bis", "ort"?, "telefon_mit"?, "ausgabe": "liste"|"pdf"|"email"|"eml", "anlagen"?, "betreff"?,
        "text"?, "an"?}`` – mit ``ort`` stehen nur die Praxistermine an diesem Ort auf dem Blatt, mit ``telefon_mit``
        zusätzlich Telefon- und Videotermine (mit Telefonnummer als Hinweis); Praxistermine ohne Ort fehlen und stehen
        in der Vorschau als Warnung. Ohne ``ort`` alle Praxistermine. Testpatienten und ausgeblendete Termine
        erscheinen nicht. ``liste`` liefert die Vorschau als JSON (patienten/infoblatt.py); PDF und E-Mail (.eml)
        werden mit einem Schnappschuss der Termine gemerkt – außer mit ``"vorschau": true`` („PDF ansehen“)."""
        from vorlagen.felder import Kontext
        from vorlagen.schreiben import ausgeben

        from . import infoblatt

        d = request.data
        von, bis = _datum(str(d.get("von") or "")), _datum(str(d.get("bis") or ""))
        fehler = {}
        if von is None:
            fehler["von"] = "Bitte ein Datum (JJJJ-MM-TT) angeben."
        if bis is None:
            fehler["bis"] = "Bitte ein Datum (JJJJ-MM-TT) angeben."
        if not fehler and bis < von:
            fehler["bis"] = "„bis“ liegt vor „von“."
        if not fehler and (bis - von).days > 62:
            fehler["bis"] = "Höchstens zwei Monate auf einmal."
        ort = None
        if d.get("ort") not in (None, ""):
            ort = Auswahlwert.objects.filter(pk=d.get("ort") if isinstance(d.get("ort"), int) else None,
                                             liste=Auswahlwert.Liste.TERMINORT).first()
            if ort is None:
                fehler["ort"] = "Unbekannter Terminort."
        telefon_mit = d.get("telefon_mit", False)
        if not isinstance(telefon_mit, bool):
            fehler["telefon_mit"] = "Ja oder nein (true/false)."
        ausgabe = d.get("ausgabe", "pdf")
        if fehler:
            return Response(fehler, status=status.HTTP_400_BAD_REQUEST)
        if ausgabe == "liste":
            return Response(infoblatt.vorschau(request.user, von, bis, ort, telefon_mit))
        termine, _ = infoblatt.aufteilen(infoblatt.praxistermine(request.user, von, bis), ort, telefon_mit)
        kontext = Kontext(patient=None, zeitraum=(von, bis), terminort=ort, termine=termine, benutzer=request.user)
        dateiname = f"Patientenankuendigung-{von:%Y-%m-%d}"
        antwort, pdf = ausgeben(request, "patientenankuendigung", kontext, dateiname,
                                f"Patientenankündigung {von:%d.%m.%Y}–{bis:%d.%m.%Y}")
        if pdf is not None and antwort.status_code == 200:
            # „PDF ansehen“ im Dialog (``vorschau``) gilt nicht als verschickt
            if d.get("vorschau") is not True:
                infoblatt.merken(request.user, von, bis, ort, telefon_mit, ausgabe, termine)
            protokolliere(SystemEreignis.Art.EXPORT, request, objekt="Patientenankündigung",
                          was="Infoblatt an die Praxis", von=str(von), bis=str(bis), termine=len(termine),
                          ausgabe=ausgabe)
        return antwort
