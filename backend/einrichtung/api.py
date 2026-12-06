"""API des Einrichtungsassistenten (Plan „EPM neutral“, Stufe 3) unter ``/api/einrichtung/``.

Vor dem ersten Admin gibt es kein Login: ``code/`` prüft den Einrichtungscode (nur auf der Server-Konsole bekannt) und
merkt sich das in der Sitzung; damit darf ``admin/`` genau einmal den ersten Admin anlegen. Alle weiteren Schritte
verlangen einen voll angemeldeten Admin (Passwort und, wie bei jedem Admin, ggf. zweiter Faktor) und einen offenen
Assistenten. Nach „Einrichtung abschließen“ antwortet alles außer ``status/`` mit 403; geändert wird dann unter
Administration. Jeder Schritt steht im Audit-Log.
"""
import re

from django.contrib.auth import password_validation
from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from audit.models import SystemEreignis, protokolliere

from . import dienst
from .models import Installation

SITZUNG_CODE = "epm_einrichtung_code"
HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")


def fehler(text, code=status.HTTP_400_BAD_REQUEST, **extra):
    return Response({"fehler": text, **extra}, status=code)


def _daten(request) -> dict:
    return request.data if isinstance(request.data, dict) else {}


@method_decorator(csrf_protect, name="dispatch")
class StatusView(APIView):
    """Öffentlich: läuft der Assistent? (Die Oberfläche leitet dann auf /einrichtung.)"""

    permission_classes = [AllowAny]

    def get(self, request):
        inst = Installation.aktuell()
        if not inst.offen:
            return Response({"offen": False})
        return Response({**dienst.status(), "code_ok": bool(request.session.get(SITZUNG_CODE)),
                         "admin_angelegt": "admin" in inst.erledigt,
                         "angemeldet": bool(request.user and request.user.is_authenticated)})


@method_decorator(csrf_protect, name="dispatch")
class CodeView(APIView):
    permission_classes = [AllowAny]
    throttle_scope = "anmeldung"

    def post(self, request):
        if not Installation.aktuell().offen:
            return fehler("Die Einrichtung ist abgeschlossen.", status.HTTP_403_FORBIDDEN)
        if not dienst.code_pruefen(str(_daten(request).get("code", ""))):
            protokolliere(SystemEreignis.Art.SYSTEM, request, objekt="Einrichtung", aktion="code_falsch")
            return fehler("Der Einrichtungscode stimmt nicht oder ist abgelaufen. Einen neuen gibt es auf dem Server "
                          "mit „sudo epm-einrichtung code“.", status.HTTP_403_FORBIDDEN)
        request.session[SITZUNG_CODE] = True
        return Response({"ok": True})


@method_decorator(csrf_protect, name="dispatch")
class AdminView(APIView):
    """Ersten Admin anlegen: {benutzername, vorname, nachname, titel?, kennwort}."""

    permission_classes = [AllowAny]
    throttle_scope = "anmeldung"

    @transaction.atomic
    def post(self, request):
        from accounts.models import Rolle, User

        inst = Installation.aktuell()
        if not inst.offen or not request.session.get(SITZUNG_CODE):
            return fehler("Bitte zuerst den Einrichtungscode eingeben.", status.HTTP_403_FORBIDDEN)
        if "admin" in inst.erledigt:
            return fehler("Der erste Admin ist schon angelegt – bitte anmelden.", status.HTTP_409_CONFLICT)
        d = _daten(request)
        name = str(d.get("benutzername", "")).strip().lower()
        vorname, nachname = str(d.get("vorname", "")).strip(), str(d.get("nachname", "")).strip()
        kennwort = str(d.get("kennwort", ""))
        felder = {}
        if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{1,39}", name):
            felder["benutzername"] = "2–40 Zeichen: Kleinbuchstaben, Ziffern, Punkt, Bindestrich."
        elif User.objects.filter(username__iexact=name).exists():
            felder["benutzername"] = "Diesen Benutzernamen gibt es schon."
        if not vorname:
            felder["vorname"] = "Bitte angeben."
        if not nachname:
            felder["nachname"] = "Bitte angeben."
        user = User(username=name, first_name=vorname, last_name=nachname, titel=str(d.get("titel", "")).strip()[:40],
                    rolle=Rolle.ADMIN, muss_kennwort_aendern=False)
        try:
            password_validation.validate_password(kennwort, user)
        except ValidationError as e:
            felder["kennwort"] = " ".join(e.messages)
        if felder:
            return Response(felder, status=status.HTTP_400_BAD_REQUEST)
        user.set_password(kennwort)
        user.save()
        dienst.schritt_erledigt("admin")
        request.session.pop(SITZUNG_CODE, None)
        protokolliere(SystemEreignis.Art.BENUTZER_ANGELEGT, request, benutzername=name, objekt=name,
                      aktion="einrichtung_erster_admin")
        return Response({"ok": True, "benutzername": name}, status=status.HTTP_201_CREATED)


class SchrittView(APIView):
    """Grundlage der Schritte nach der Anmeldung: nur Admin, nur solange der Assistent offen ist."""

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        from rest_framework.exceptions import PermissionDenied

        if not Installation.aktuell().offen:
            raise PermissionDenied("Die Einrichtung ist abgeschlossen – Änderungen unter Administration.")
        if not getattr(request.user, "ist_admin", False):
            raise PermissionDenied("Nur ein Admin richtet EPM ein.")

    def erledigt(self, request, schritt, **details):
        dienst.schritt_erledigt(schritt)
        protokolliere(SystemEreignis.Art.SYSTEM, request, objekt="Einrichtung", aktion=f"schritt_{schritt}", **details)
        return Response(daten())


def daten() -> dict:
    """Alles, was der Assistent anzeigt (aktueller Stand jedes Schritts)."""
    from patienten.kalender import BUNDESLAENDER
    from stammdaten.api import ABSENDER_FELDER
    from stammdaten.models import Absenderangaben, Einstellungen, Firma

    f = Firma.haupt()
    a = Absenderangaben.aktuelle(f)
    e = Einstellungen.aktuell()
    return {
        **dienst.status(),
        "firma": {"kuerzel": f.kuerzel, "name": f.name, "kurzname": f.kurzname} if f else None,
        "adresse": {k: getattr(a, k) for k in ABSENDER_FELDER},
        "design": {"farben": (f.darstellung or {}).get("farben", {}) if f else {}},
        "funktionen": {
            "an": list(f.funktionen or []) if f else [], "aus": list(f.abgeschaltet or []) if f else [],
            "sprachen": f.sprachen_liste() if f else ["de"],
            "zuschaltbar": [{"id": k, "titel": t} for k, t in Firma.FUNKTIONEN.items()],
            "abschaltbar": [{"id": k, "titel": t} for k, t in Firma.ABSCHALTBAR.items()],
            "alle_sprachen": [{"id": k, "titel": t} for k, t in Firma.SPRACHEN.items()],
        },
        "regeln": {k: getattr(e, k) for k in REGELN},
        "bundeslaender": [{"id": k, "titel": t} for k, t in BUNDESLAENDER.items()],
    }


REGELN = ("feiertage_land", "aufbewahrung_jahre", "wiedervorlage_tage", "kontakt_bald_monate",
          "kontakt_ueberfaellig_monate", "infoblatt_rhythmus")


class DatenView(SchrittView):
    def get(self, request):
        return Response(daten())


class FirmaView(SchrittView):
    """{name, kurzname}"""

    def post(self, request):
        from stammdaten.models import Firma

        d = _daten(request)
        name, kurz = str(d.get("name", "")).strip(), str(d.get("kurzname", "")).strip()
        felder = {}
        if not 2 <= len(name) <= 200:
            felder["name"] = "Bitte den Namen der Praxis bzw. Firma angeben (2–200 Zeichen)."
        if not 1 <= len(kurz) <= 40:
            felder["kurzname"] = "Bitte einen Kurznamen angeben (höchstens 40 Zeichen)."
        if felder:
            return Response(felder, status=status.HTTP_400_BAD_REQUEST)
        f = Firma.haupt()
        f.name, f.kurzname = name, kurz
        f._history_user = request.user
        f.save()
        return self.erledigt(request, "firma", name=name)


class AdresseView(SchrittView):
    """Briefkopf der Hauptfirma: Name, Anschrift, Kontakt, Inhaber bzw. Vorstand, Bank, Fußzeile."""

    def post(self, request):
        from stammdaten.api import AbsenderSerializer
        from stammdaten.models import Absenderangaben, Firma

        a = Absenderangaben.aktuelle(Firma.haupt())
        s = AbsenderSerializer(a, data=_daten(request), partial=True)
        if not s.is_valid():
            return Response(s.errors, status=status.HTTP_400_BAD_REQUEST)
        fehlend = {k: "Bitte angeben." for k in ("name", "strasse", "plz", "ort")
                   if not (s.validated_data.get(k, getattr(a, k)) or "").strip()}
        if fehlend:
            return Response(fehlend, status=status.HTTP_400_BAD_REQUEST)
        s.instance._history_user = request.user
        s.save()
        return self.erledigt(request, "adresse")


class DesignView(SchrittView):
    """{farben: {akzent: "#RRGGBB", hintergrund?: "#RRGGBB"}} – Farben der Firma für alle mit Schema „Standard“.
    Das Logo lädt die Oberfläche über ``/api/briefkopf/logo/`` hoch."""

    def post(self, request):
        from stammdaten.models import Firma

        farben = _daten(request).get("farben") or {}
        if not isinstance(farben, dict) or any(k not in ("akzent", "hintergrund") for k in farben) or \
                any(v and not HEX.match(str(v)) for v in farben.values()):
            return fehler("Farben bitte als #RRGGBB angeben.")
        f = Firma.haupt()
        darstellung = dict(f.darstellung or {})
        sauber = {k: v for k, v in farben.items() if v}
        if sauber:
            darstellung["farben"] = sauber
        else:
            darstellung.pop("farben", None)
        f.darstellung = darstellung
        f._history_user = request.user
        f.save()
        return self.erledigt(request, "design", farben=sauber)


class FunktionenView(SchrittView):
    """{an: [...zuschaltbare], aus: [...abgeschaltete Bereiche], sprachen: ["de", ...]}"""

    def post(self, request):
        from stammdaten.models import Firma

        d = _daten(request)
        an, aus, sprachen = d.get("an", []), d.get("aus", []), d.get("sprachen", ["de"])
        if not all(isinstance(x, list) for x in (an, aus, sprachen)) or \
                any(k not in Firma.FUNKTIONEN for k in an) or any(k not in Firma.ABSCHALTBAR for k in aus) or \
                any(k not in Firma.SPRACHEN for k in sprachen):
            return fehler("Unbekannte Funktion, Bereich oder Sprache.")
        f = Firma.haupt()
        f.funktionen = [k for k in Firma.FUNKTIONEN if k in an]
        f.abgeschaltet = [k for k in Firma.ABSCHALTBAR if k in aus]
        f.sprachen = [k for k in Firma.SPRACHEN if k in sprachen] if len(set(sprachen)) > 1 else []
        f._history_user = request.user
        f.save()
        return self.erledigt(request, "funktionen", an=f.funktionen, aus=f.abgeschaltet, sprachen=f.sprachen)


class RegelnView(SchrittView):
    def post(self, request):
        from stammdaten.models import Einstellungen

        d = _daten(request)
        e = Einstellungen.aktuell()
        for k in REGELN:
            if k in d:
                setattr(e, k, d[k])
        e._history_user = request.user
        try:
            e.save()
        except (ValidationError, ValueError, TypeError) as ex:
            return Response(getattr(ex, "message_dict", None) or {"fehler": str(ex)}, status=status.HTTP_400_BAD_REQUEST)
        return self.erledigt(request, "regeln")


class ErledigtView(SchrittView):
    """Schritte, die auf vorhandene Seiten verweisen (Vorlagen, Server, Benutzer): {schritt}"""

    def post(self, request):
        schritt = str(_daten(request).get("schritt", ""))
        if schritt not in ("vorlagen", "server", "benutzer"):
            return fehler("Diesen Schritt bitte über sein eigenes Formular erledigen.")
        return self.erledigt(request, schritt)


class AbschliessenView(SchrittView):
    def post(self, request):
        try:
            dienst.abschliessen()
        except ValidationError as e:
            return fehler(" ".join(e.messages))
        protokolliere(SystemEreignis.Art.SYSTEM, request, objekt="Einrichtung", aktion="abgeschlossen")
        return Response({"offen": False})
