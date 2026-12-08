"""
Gruppen und lesbare Beschreibungen der Systemereignisse (Entwurf 20 · Audit-Log).

Die Beschreibung wird beim Lesen aus Art und Details gebildet; gespeichert wird nur,
was tatsächlich passiert ist. So bleiben auch ältere Einträge lesbar.
"""
from .models import SystemEreignis

A = SystemEreignis.Art

# Filterknöpfe im Entwurf: Anmeldung · Fehlversuch · Benutzer · Vorlage · Backup · Export · Abschluss
GRUPPEN = {
    "anmeldung": ("Anmeldung", [A.ANMELDUNG, A.ABMELDUNG, A.KENNWORT_GEAENDERT, A.ZWEITER_FAKTOR_EINGERICHTET]),
    "fehlversuch": ("Fehlversuch", [A.ANMELDUNG_FEHLGESCHLAGEN, A.ZWEITER_FAKTOR_FEHLGESCHLAGEN, A.ANMELDUNG_GESPERRT,
                                    A.DOKUMENT_LOESCHEN_ABGELEHNT, A.AKTE_LOESCHEN_ABGELEHNT]),
    "benutzer": ("Benutzer", [A.BENUTZER_ANGELEGT, A.BENUTZER_GEAENDERT, A.BENUTZER_GESPERRT, A.EINMAL_KENNWORT,
                              A.ZWEITER_FAKTOR_ZURUECKGESETZT, A.TESTDATEN, A.RECHTE_GEAENDERT]),
    "vorlage": ("Vorlage", [A.VORLAGE, A.STAMMDATEN]),
    "backup": ("Backup", [A.BACKUP]),
    "export": ("Export", [A.EXPORT]),
    "abschluss": ("Abschluss", [A.AKTE_ABGESCHLOSSEN, A.AKTE_GEOEFFNET]),
    # ohne eigenen Filterknopf im Entwurf, erscheint unter „alle“
    "infusionsplan": ("Infusionsplan", [A.PLAN_FREIGEGEBEN]),
    "dokument": ("Dokument", [A.DOKUMENT_UMGEHAENGT, A.DOKUMENT_GELOESCHT, A.DOKUMENT_LOESCHUNG_NACHGEHOLT,
                              A.DOKUMENT_TEXT_ERKANNT]),
    # Administration › System: Aufträge an den Server, Wartung des EPM, Hinweise an alle Benutzer
    "system": ("System", [A.SYSTEM]),
    "scan": ("Scan", [A.SCAN]),
    "ki": ("KI", [A.KI]),
    "datenschutz": ("Datenschutz", [A.DATENSCHUTZ, A.AKTE_EINGESCHRAENKT, A.AKTE_EINSCHRAENKUNG_AUFGEHOBEN,
                                    A.AKTE_EINSICHT, A.AKTE_GELOESCHT, A.PROTOKOLL_BEREINIGT]),
}
GRUPPE_JE_ART = {art: schluessel for schluessel, (_, arten) in GRUPPEN.items() for art in arten}


def gruppe(art: str) -> str:
    return GRUPPE_JE_ART.get(art, "")


def gruppe_name(art: str) -> str:
    return GRUPPEN[GRUPPE_JE_ART[art]][0] if art in GRUPPE_JE_ART else ""


def stufe(e) -> str:
    """„fehler“, „warn“ oder „“ – für die Hervorhebung im Audit-Log und auf der Startseite (Administration · zuletzt):
    fehlgeschlagene Aufträge und Wartungen, Eingriffe der Selbstheilung, gesperrte Anmeldungen."""
    d = e.details if isinstance(e.details, dict) else {}
    ereignis = d.get("ereignis")
    if e.art == A.ANMELDUNG_GESPERRT:
        return "warn"
    if ereignis == "abgeschlossen":
        return "fehler" if d.get("status") == "fehler" else ""
    if ereignis == "wartung":
        return {"fehler": "fehler", "zurueckgesetzt": "warn"}.get(d.get("ergebnis"), "")
    if ereignis == "heilung" and d.get("heilung_art") == "abschalten":
        return "fehler"     # eine öffentliche Karte war aktiv (Netzwächter, 08.12.2026): immer hervorheben
    if ereignis in ("heilung", "heilung_rueckfall"):
        return "warn" if d.get("ok") else "fehler"
    if ereignis in ("heilung_platte", "passwort_falsch"):
        return "warn"
    return ""


def _dokument(e) -> str:
    """„Dokument „Titel““ – nach dem endgültigen Löschen (Art. 17 DSGVO) nur noch Nummer, Typ und Prüfsumme."""
    from patienten.loeschung import PLATZHALTER

    d = e.details or {}
    titel = d.get("titel")
    if titel and titel != PLATZHALTER:
        return f"Dokument „{titel}“"
    nummer = e.objekt.removeprefix("Dokument ").strip()
    teile = [t for t in (d.get("typ"), f"SHA-256 {d['sha256'][:8]}…" if d.get("sha256") else "") if t]
    return f"Dokument Nr. {nummer}" + (f" ({', '.join(teile)})" if teile else "")


def _datum(wert: str) -> str:
    from datetime import datetime

    from django.utils import timezone

    try:
        zeit = datetime.fromisoformat(wert)
    except (TypeError, ValueError):
        return str(wert or "")
    if timezone.is_aware(zeit):
        zeit = timezone.localtime(zeit)
    return zeit.strftime("%d.%m.%Y %H:%M")


def _akte(e) -> str:
    d = e.details or {}
    try:
        nummer = f"Nr. {int(e.objekt):04d}"
    except (TypeError, ValueError):
        nummer = e.objekt
    return f"Akte {d['name']} ({nummer})" if d.get("name") else f"Akte {nummer}"


def _wert(w) -> str:
    if w is True:
        return "ein"
    if w is False:
        return "aus"
    return "–" if w in (None, "") else str(w)


def _aenderungen(d) -> str:
    teile = []
    for feld, werte in (d.get("aenderungen") or {}).items():
        name = (d.get("bezeichnungen") or {}).get(feld, feld)
        if isinstance(werte, (list, tuple)) and len(werte) in (2, 3):
            einheit = f" {werte[2]}" if len(werte) == 3 and werte[2] else ""
            teile.append(f"„{name}“ von {_wert(werte[0])} auf {_wert(werte[1])}{einheit} geändert")
        else:
            teile.append(f"„{name}“ geändert")
    return "; ".join(teile)


def beschreibung(e) -> str:
    d = e.details or {}
    art = e.art
    if d.get("verborgen"):
        # Verarbeitung der Akte eingeschränkt, die lesende Person darf keine Einsicht nehmen (nur für die Anzeige)
        return f"{e.get_art_display()}: {e.objekt}"
    if d.get("entfernt"):
        # Die Akte ist endgültig gelöscht: Der Eintrag bleibt (wer, wann, was), Namen und Inhalte sind entfernt
        return f"{e.get_art_display()}: {e.objekt} – Angaben mit der Akte gelöscht"
    if art == A.ANMELDUNG:
        return {
            "2fa": "Anmeldung mit 2FA",
            "notfallcode": f"Anmeldung mit Notfall-Code (noch {d.get('verbleibend', '?')} übrig)",
            "kennwort": "Passwort richtig, zweiter Faktor ausstehend",
            "ohne_2fa": "Anmeldung mit Passwort (ohne zweiten Faktor)",
        }.get(d.get("schritt"), "Anmeldung")
    if art == A.ABMELDUNG:
        return "Abmeldung"
    if art == A.ANMELDUNG_FEHLGESCHLAGEN:
        if d.get("grund") == "einmal_kennwort_abgelaufen":
            return "Einmal-Passwort abgelaufen"
        if d.get("grund") == "bestaetigung":
            return f"Falsches Passwort bei der Bestätigung: {d.get('was', 'Systemaktion')}"
        return "Falsches Passwort" + (f" ({d['versuch']}. Versuch)" if d.get("versuch") else "")
    if art == A.ZWEITER_FAKTOR_FEHLGESCHLAGEN:
        if d.get("schritt") == "einrichten":
            return "Falscher Code bei der Einrichtung des Authenticators"
        if d.get("schritt") == "bestaetigung":
            return f"Falscher 2FA-Code bei der Bestätigung: {d.get('was', 'Systemaktion')}"
        return "Falscher 2FA-Code" + (f" ({d['versuch']}. Versuch)" if d.get("versuch") else "")
    if art == A.ANMELDUNG_GESPERRT:
        if d.get("versuch_trotz_sperre"):
            return "Anmeldeversuch bei gesperrtem Konto"
        was = "falsche Passwörter" if d.get("letzter_fehler") == "kennwort" else "Fehlversuche"
        zeit = f" in {d['minuten']} Minuten" if d.get("minuten") else ""
        return f"{d.get('fehlversuche', '')} {was}{zeit}, Konto gesperrt".strip()
    if art == A.KENNWORT_GEAENDERT:
        return "Eigenes Passwort bei der ersten Anmeldung gesetzt" if d.get("erstanmeldung") else "Passwort geändert"
    if art == A.ZWEITER_FAKTOR_EINGERICHTET:
        if d.get("notfallcodes_neu"):
            return "Notfall-Codes neu erzeugt"
        return "Authenticator eingerichtet" + (" (Kommandozeile)" if d.get("quelle") == "Kommandozeile" else "")
    if art == A.BENUTZER_ANGELEGT:
        from accounts.models import Rolle

        rolle = dict(Rolle.choices).get(d.get("rolle"), d.get("rolle", ""))
        if d.get("quelle") == "altdaten":
            return f"Benutzer {e.objekt} bei der Übernahme der Altdaten angelegt ({rolle}), noch ohne Passwort"
        if d.get("ohne_login"):
            return f"Benutzer {e.objekt} ohne Login angelegt (keine Rechte)"
        return f"Benutzer {e.objekt} angelegt ({rolle}), Einmal-Passwort erzeugt"
    if art == A.BENUTZER_GEAENDERT:
        if d.get("entsperrt"):
            return f"Benutzer {e.objekt} entsperrt"
        if d.get("ohne_login"):
            return f"Benutzer {e.objekt} auf „ohne Login“ gesetzt (keine Anmeldung, keine Rechte)"
        if d.get("login_gegeben"):
            from accounts.models import Rolle

            rolle = dict(Rolle.choices).get(d.get("rolle"), d.get("rolle", ""))
            return f"Benutzer {e.objekt} erhält wieder einen Login ({rolle}), Einmal-Passwort erzeugt"
        felder = ", ".join(d.get("aenderungen") or {})
        return f"Benutzer {e.objekt} geändert" + (f": {felder}" if felder else "")
    if art == A.RECHTE_GEAENDERT and d.get("zweiter_faktor"):
        vorher, jetzt = d["zweiter_faktor"]
        return f"Zweiter Faktor bei der Anmeldung: {jetzt} (vorher {vorher})"
    if art == A.RECHTE_GEAENDERT:
        teile = [f"{t['rolle']} {'darf jetzt' if t['erlaubt'] else 'darf nicht mehr'} „{t['recht']}“"
                 for t in d.get("aenderungen", [])]
        return "Rechte geändert: " + "; ".join(teile) if teile else "Rechte geändert"
    if art == A.BENUTZER_GESPERRT:
        return f"Benutzer {e.objekt} gesperrt"
    if art == A.EINMAL_KENNWORT:
        return f"Neues Einmal-Passwort für {e.objekt} erzeugt"
    if art == A.ZWEITER_FAKTOR_ZURUECKGESETZT:
        if d.get("selbst"):
            return "Zweiten Faktor (Authenticator-App) selbst ausgeschaltet"
        return f"2FA für {e.objekt} zurückgesetzt, Einmal-Passwort erzeugt"
    if art == A.AKTE_ABGESCHLOSSEN:
        from patienten.models import Patient

        anlass = dict(Patient.Abschlussanlass.choices).get(d.get("anlass"), d.get("anlass", ""))
        return f"{_akte(e)} abgeschlossen, Anlass: {anlass}"
    if art == A.AKTE_GEOEFFNET:
        return f"{_akte(e)} wieder geöffnet, Grund: {d.get('grund', '')}"
    if art == A.PLAN_FREIGEGEBEN:
        if d.get("auf_anordnung"):
            return (f"Infusionsplan nach Freigabe durch {d.get('freigegeben_von', '')} am {d.get('freigegeben_am', '')} "
                    f"({d.get('weg', '')}) abgeschlossen ({e.objekt})")
        return f"Infusionsplan freigegeben ({e.objekt})"
    if art == A.STAMMDATEN:
        if d.get("aenderungen"):
            if e.objekt == "Einstellungen":
                return f"Grenzwert {_aenderungen(d)}"
            return f"{e.objekt}: {_aenderungen(d)}"
        if d.get("aktion") == "Patienten neu zugeordnet":
            return f"{e.objekt}: {d.get('anzahl', 0)} Patienten an {d.get('ziel', '')} übergeben"
        return f"{e.objekt} {d.get('aktion', 'geändert')}"
    if art == A.VORLAGE:
        if d.get("aenderungen"):
            return f"{e.objekt}: {_aenderungen(d)}"
        return f"{e.objekt}: {d.get('aktion', 'geändert')}"
    if art == A.EXPORT:
        als = d.get("format", "PDF")
        return f"{d.get('was', 'Export')} als {als}: {e.objekt}" if e.objekt else f"{d.get('was', 'Export')} als {als}"
    if art == A.TESTDATEN:
        return f"Testdaten zurückgesetzt: {d.get('geloescht', 0)} Testpatienten gelöscht, {d.get('angelegt', 0)} neu angelegt"
    if art == A.DOKUMENT_UMGEHAENGT:
        return (f"{_dokument(e)} von {d.get('von', '')} zu {d.get('nach', '')} verschoben, "
                f"Grund: {d.get('grund', '')}")
    if art == A.DOKUMENT_GELOESCHT:
        return (f"{_dokument(e)} aus {d.get('akte', '')} endgültig gelöscht – Datei, Titel und Inhalt entfernt "
                f"(Art. 17 DSGVO), Grund: {d.get('grund', '')}")
    if art == A.DOKUMENT_LOESCHEN_ABGELEHNT:
        return f"Löschen von {_dokument(e)} abgelehnt: {d.get('fehler', '')}"
    if art == A.DOKUMENT_TEXT_ERKANNT:
        seiten = d.get("seiten")
        return (f"{_dokument(e)}: Text erkannt{f' ({seiten} Seiten)' if seiten else ''} – Datei durch dieselbe PDF mit "
                f"Textebene ersetzt (Prüfsumme vorher {str(d.get('sha256_vorher', ''))[:12]}…)")
    if art == A.DOKUMENT_LOESCHUNG_NACHGEHOLT:
        return (f"{_dokument(e)} war durch eine Wiederherstellung zurückgekommen und wurde erneut gelöscht "
                f"(Löschung vom {_datum(d.get('geloescht_am', ''))})")
    if art == A.SYSTEM:
        return _system(e, d)
    if art == A.BACKUP:
        return _backup(e, d)
    if art == A.DATENSCHUTZ:
        return f"{e.objekt}: {d.get('aktion', '')}" + (f" – {d['hinweis']}" if d.get("hinweis") else "")
    if art == A.AKTE_EINGESCHRAENKT:
        return f"Verarbeitung eingeschränkt: {e.objekt}, Grund: {d.get('grund', '')}"
    if art == A.AKTE_EINSCHRAENKUNG_AUFGEHOBEN:
        return f"Einschränkung aufgehoben: {e.objekt}, Grund: {d.get('grund', '')}"
    if art == A.AKTE_EINSICHT:
        return f"Einsicht in eingeschränkte Akte: {e.objekt}, Grund: {d.get('grund', '')}"
    if art == A.AKTE_GELOESCHT:
        rechtsgrund = {"frist": "Aufbewahrungsfrist abgelaufen", "antrag": "Antrag der betroffenen Person"}.get(
            d.get("rechtsgrund"), d.get("rechtsgrund", ""))
        return f"{e.objekt} endgültig gelöscht ({rechtsgrund}), Grund: {d.get('grund', '')}"
    if art == A.AKTE_LOESCHEN_ABGELEHNT:
        return f"Löschen abgelehnt: {e.objekt} – {d.get('fehler', '')}"
    if art == A.SCAN:
        return _scan(e, d)
    if art == A.KI:
        return _ki(e, d)
    if art == A.PROTOKOLL_BEREINIGT:
        return (f"{d.get('anzahl', 0)} Einträge älter als {d.get('jahre', '?')} Jahre entfernt "
                f"(eingestellte Aufbewahrung des Audit-Logs)")
    return e.get_art_display() + (f" {e.objekt}" if e.objekt else "")


def _scan(e, d) -> str:
    """Scans (F160 ff.): Hochladen, Zuordnen, Verlängern, Löschen. Vor dem Zuordnen ohne Titel (Datensparsamkeit:
    ein Dateiname kann einen Namen enthalten)."""
    aktion = d.get("aktion", "")
    seiten = f", {d['seiten']} Seite{'n' if d.get('seiten') != 1 else ''}" if d.get("seiten") else ""
    if aktion == "hochgeladen":
        return f"{e.objekt} hochgeladen{seiten}"
    if aktion == "zugeordnet":
        teile = [f"{e.objekt} {d.get('akte', '')} zugeordnet als Dokument {d.get('dokument', '')}"]
        uebernommen = d.get("uebernommen") or {}
        namen = {"laborwerte": "Laborwerte", "bia": "BIA-Messung", "diagnosen": "Diagnosen", "texte": "Texte"}
        liste = [f"{namen.get(k, k)}: {v}" for k, v in uebernommen.items() if v]
        if liste:
            teile.append("übernommen: " + ", ".join(liste))
        return "; ".join(teile)
    if aktion == "werte_uebernommen":
        namen = {"laborwerte": "Laborwerte", "bia": "BIA-Messung", "diagnosen": "Diagnosen", "texte": "Texte"}
        liste = [f"{namen.get(k, k)}: {v}" for k, v in (d.get("uebernommen") or {}).items() if v]
        return (f"Werte aus Dokument {d.get('dokument', '')} {d.get('akte', '')} übernommen"
                + (f" – {', '.join(liste)}" if liste else ""))
    if aktion == "verlaengert":
        return f"{e.objekt} verlängert bis {_datum(d.get('bis', ''))}"
    if aktion == "geloescht":
        return f"{e.objekt} gelöscht{seiten}"
    if aktion == "abgelaufen":
        return f"{d.get('anzahl', 0)} abgelaufene Scans automatisch gelöscht (Aufbewahrung {d.get('tage', '?')} Tage)"
    if aktion == "obergrenze":
        return f"Scans: Speicher zu {d.get('prozent', '?')} % belegt"
    if aktion == "aufgeteilt":
        return f"{e.objekt} aufgeteilt: {d.get('seiten', '?')} Seiten als Scan Nr. {d.get('neu', '?')}"
    if aktion == "zusammengefuehrt":
        return f"Scan Nr. {d.get('mit', '?')} an {e.objekt} angehängt"
    return f"{e.objekt}: {aktion}"


KI_AKTIONEN = {
    "verarbeitet": "verarbeitet", "angefordert": "Verarbeitung angefordert", "korrigiert": "Feld korrigiert",
    "felder_freigegeben": "Felder freigegeben", "felder_verworfen": "Felder verworfen", "felder_offen": "Felder offen",
    "uebernommen": "in die Akte übernommen", "abgelehnt": "abgelehnt", "erneut": "erneut zur Verarbeitung",
    "nachverarbeitung": "zur Nachverarbeitung markiert", "bericht_angefordert": "Berichtsentwurf angefordert",
    "bericht_erstellt": "Berichtsentwurf erstellt", "bericht_gespeichert": "als Bericht-Entwurf gespeichert",
    "bericht_verworfen": "Berichtsentwurf verworfen", "einstellungen": "Einstellungen geändert",
    "rechtsgrundlage": "Rechtsgrundlage für das Training dokumentiert", "modell_eingespielt": "Modell eingespielt",
    "modell_aktiviert": "Modell aktiviert", "modell_gesperrt": "Modell gesperrt",
    "evaluation_angefordert": "Evaluation angefordert", "faelle_erzeugt": "Evaluationsfälle erzeugt",
    "training_freigegeben": "Beispiele für das Training freigegeben",
}


def _ki(e, d) -> str:
    """KI (Experimentell, 14.10.2026): mit Modell und Version, wo eines beteiligt war."""
    aktion = d.get("aktion", "")
    text = f"{e.objekt}: {KI_AKTIONEN.get(aktion, aktion)}"
    if aktion == "verarbeitet":
        text += f" ({d.get('felder', 0)} Vorschläge, {', '.join(d.get('verfahren') or [])})"
    if aktion == "uebernommen":
        text += f" ({len(d.get('felder') or [])} Felder)"
    if aktion == "abgelehnt" and d.get("grund"):
        text += f", Grund: {d['grund']}"
    if aktion == "modell_aktiviert" and d.get("bisher"):
        text += f" (vorher: {d['bisher']})"
    if d.get("modell"):
        text += f" · Modell {d['modell']}" + (f" ({d['modell_sha256'][:12]})" if d.get("modell_sha256") else "")
    if d.get("prompt_version"):
        text += f" · Prompt {d['prompt_version']}"
    return text


def _bestaetigt(d) -> str:
    """„mit Passwort und 2FA bestätigt“ – ohne eingerichteten zweiten Faktor (freiwillig, Festlegung 02.10.2026) nur
    mit Passwort. Ältere Einträge ohne die Angabe wurden immer mit beidem bestätigt."""
    if not d.get("bestaetigt"):
        return ""
    return ", mit Passwort und 2FA bestätigt" if d.get("zweiter_faktor", True) else ", mit Passwort bestätigt"


def _backup(e, d) -> str:
    """Administration › Backup: Aufträge wie unter System, dazu Passwort und Wiederherstellung (nie ein Passwort)."""
    ereignis = d.get("ereignis")
    if ereignis == "angefordert" and d.get("aktion") == "sicherung_ziel":
        teile = [f"Übertragungsziel festgelegt: {d.get('url', '')}"]
        if d.get("ordner"):
            teile.append(f"Ordner „{d['ordner']}“")
        if d.get("zeitfenster"):
            teile.append(f"Zeitfenster {d['zeitfenster']}")
        if "aufbewahrung_im_ziel" in d:
            tage = d["aufbewahrung_im_ziel"]
            teile.append("im Ziel nie löschen" if not tage else f"im Ziel {tage} Tage aufbewahren")
        teile.append("neues Passwort für das Ziel" if d.get("zugang_neu") else "Passwort für das Ziel unverändert")
        return ", ".join(teile) + _bestaetigt(d)
    if ereignis == "angefordert" and d.get("aktion") == "sicherung_aufbewahrung":
        return f"Aufbewahrung der Sicherungen: {d.get('tage', '?')} Tage" + _bestaetigt(d)
    if ereignis == "angefordert" and d.get("aktion") == "sicherung_bereitstellen":
        zeit = _datum(d.get("sicherung_zeitpunkt", "")) or d.get("stempel", "")
        return (f"Sicherung vom {zeit} zum Herunterladen angefordert"
                + ("" if d.get("verschluesselt") else " (unverschlüsselt)") + _bestaetigt(d))
    if ereignis == "heruntergeladen":
        zeit = _datum(d.get("sicherung_zeitpunkt", "")) or d.get("stempel", "")
        return f"Sicherung vom {zeit} heruntergeladen" + ("" if d.get("verschluesselt") else " (unverschlüsselt)")
    if ereignis == "angefordert" and d.get("aktion") == "sicherung_loeschen":
        liste = d.get("stempel") or []
        groesse = d.get("groesse") or 0
        return (f"{d.get('anzahl', len(liste))} Sicherung(en) zum Löschen angefordert ({', '.join(liste[:10])}"
                f"{' …' if len(liste) > 10 else ''}; zusammen {groesse / 1024 ** 2:.0f} MB)"
                + _bestaetigt(d))
    if ereignis == "angefordert" and d.get("aktion") == "sicherung_zeitplan":
        return (f"Zeitplan der Sicherung: {'werktags' if d.get('tage') == 'werktags' else 'täglich'} um "
                f"{d.get('uhrzeit', '?')} Uhr" + _bestaetigt(d))
    if ereignis == "upload_begonnen" and d.get("upload_art") in ("paket", "ocr"):
        return _system(e, d)
    if ereignis == "upload_begonnen":
        return f"Hochladen einer Sicherung begonnen: {d.get('datei', '')}"
    if ereignis == "upload_abgebrochen":
        return f"Hochgeladene Sicherung verworfen: {d.get('datei', '')}"
    if ereignis == "angefordert" and d.get("aktion") == "sicherung_einlesen":
        return (f"Hochgeladene Sicherung einlesen: {d.get('datei', '')}"
                + (", mit dem Passwort der Sicherung" if d.get("mit_passwort") else ""))
    if ereignis == "angefordert" and d.get("aktion") == "wiederherstellen":
        zeit = _datum(d.get("sicherung_zeitpunkt", "")) or d.get("stempel", "")
        return (f"Wiederherstellen der Sicherung vom {zeit} angefordert"
                + (f", Beginn in {d['minuten']} Min." if d.get("minuten") else "")
                + _bestaetigt(d))
    if ereignis == "wiederhergestellt":
        zeit = _datum(d.get("sicherung_zeitpunkt", "")) or d.get("stempel", "")
        text = f"Sicherung vom {zeit} wiederhergestellt, alle Anmeldungen beendet"
        if d.get("vorher_stempel"):
            text += f" – der Stand davor (auch dieses Audit-Log) ist in der Sicherung {d['vorher_stempel']}"
        return text
    if ereignis == "passwortblatt":
        return f"Passwortblatt für Sicherungs-Passwort Nr. {d.get('nr', '?')} gedruckt"
    if ereignis == "passwort_geprueft":
        return f"Sicherungs-Passwort geprüft: passt zu Nr. {d.get('nr', '?')}"
    if ereignis == "passwort_falsch":
        return "Sicherungs-Passwort geprüft: passt zu keinem hinterlegten Passwort"
    return _system(e, d)


def _system(e, d) -> str:
    name = d.get("name") or e.objekt or "Systemaktion"
    ereignis = d.get("ereignis")
    # Wartung ohne SSH (F179)
    aktion = d.get("aktion")
    if ereignis == "angefordert" and aktion == "dienst_neustart":
        return (f"Neustart des Dienstes „{d.get('dienst', '')}“ angefordert"
                + (f", Beginn in {d['minuten']} Min." if d.get("minuten") else "") + _bestaetigt(d))
    if ereignis == "angefordert" and aktion == "epm_zurueck":
        return (f"Zurückschalten auf Version {d.get('tag', '')} angefordert (bisher {d.get('bisher') or '?'})"
                + (f", Beginn in {d['minuten']} Min." if d.get("minuten") else "") + _bestaetigt(d))
    if ereignis == "angefordert" and aktion in ("epm_paket", "ocr_modelle"):
        return f"{name} angefordert: {d.get('datei', '')}" + _bestaetigt(d)
    if ereignis == "angefordert" and aktion == "zertifikat_importieren":
        return (f"Zertifikat importieren angefordert: {d.get('inhaber', '')}, ausgestellt von {d.get('aussteller', '')}"
                + (f", gültig bis {_datum(d['gueltig_bis'])}" if d.get("gueltig_bis") else "") + _bestaetigt(d))
    if ereignis == "angefordert" and aktion == "journal_aufraeumen":
        return f"Journal aufräumen angefordert ({'auf' if d.get('journal_art') == 'groesse' else 'älter als'} {d.get('wert', '?')})"
    if ereignis == "angefordert" and aktion == "images_loeschen":
        teile = [*(d.get("dateien") or []), *(f"Docker-Images {t}" for t in d.get("tags") or [])]
        return f"Alte Versionen löschen angefordert: {', '.join(teile[:8])}{' …' if len(teile) > 8 else ''}" + _bestaetigt(d)
    if ereignis == "angefordert" and aktion == "uhr_einstellen":
        teile = [f"Zeitsynchronisation {'an' if d.get('ntp') else 'aus'}"]
        if d.get("server"):
            teile.append(f"Zeitserver {', '.join(d['server'])}")
        if d.get("zeitzone"):
            teile.append(f"Zeitzone {d['zeitzone']}")
        if d.get("zeit"):
            teile.append(f"Uhrzeit {d['zeit']}")
        return "Uhrzeit einstellen angefordert: " + ", ".join(teile) + _bestaetigt(d)
    if ereignis == "angefordert" and aktion == "notfallpaket":
        return ("Notfallpaket angefordert (" + ("mit" if d.get("mit_sicherung") else "ohne") + " jüngste Sicherung)"
                + _bestaetigt(d))
    # Zugang (11.10.2026)
    dienste = {"https": "EPM (HTTPS)", "ssh": "SSH"}
    if ereignis == "angefordert" and aktion == "ssh_oeffnen":
        return (f"SSH für {d.get('stunden', '?')} Stunde(n) öffnen angefordert"
                + (f", nur von {d['nur_ip']} (nur diese Öffnung)" if d.get("nur_ip") else "") + _bestaetigt(d))
    if ereignis == "angefordert" and aktion == "netz_hinzufuegen":
        return (f"Erlaubtes Netz für {dienste.get(d.get('dienst'), '?')} hinzufügen angefordert: {d.get('netz', '')} "
                f"(„{d.get('bezeichnung', '')}“)" + (" – EPM aus dem ganzen Internet erreichbar" if d.get("internet") else "")
                + _bestaetigt(d))
    if ereignis == "angefordert" and aktion == "netz_entfernen":
        return (f"Erlaubtes Netz für {dienste.get(d.get('dienst'), '?')} entfernen angefordert: {d.get('netz', '')}"
                + (f" („{d['bezeichnung']}“)" if d.get("bezeichnung") else "") + _bestaetigt(d))
    if ereignis == "angefordert" and aktion == "https_filter":
        return f"Netzfilter für EPM {'einschalten' if d.get('an') else 'ausschalten'} angefordert" + _bestaetigt(d)
    if ereignis == "angefordert" and aktion == "fail2ban_entsperren":
        return f"Gesperrte Adresse {d.get('ip', '')} freigeben angefordert (Fail2ban, Jail {d.get('jail', '')})"
    # Selbstheilung (13.10.2026)
    if ereignis == "angefordert" and aktion == "version_bestaetigen":
        return f"Version {d.get('tag', '')} als gute Version bestätigen angefordert" + (f" (bisher {d['bisher']})" if d.get("bisher") else "")
    if ereignis == "angefordert" and aktion == "heilung_schalten":
        return f"Selbstheilung {'einschalten' if d.get('an') else 'ausschalten'} angefordert"
    if ereignis == "heilung":
        arten = {"start": "gestartet", "neustart": "neu gestartet", "rueckfall": "Rückfall auf die gute Version angestoßen",
                 "aufraeumen": "aufgeräumt",
                 # Netzwächter (08.12.2026)
                 "abschalten": "abgeschaltet (öffentliche Karte)", "netz": "Netzwerk repariert"}
        return (f"Selbstheilung{' (Probelauf)' if d.get('probelauf') else ''}: {d.get('dienst', '')} "
                f"{arten.get(d.get('heilung_art'), d.get('heilung_art', ''))}" + ("" if d.get("ok") else " – fehlgeschlagen")
                + (f": {d['text']}" if d.get("text") else ""))
    if ereignis == "heilung_rueckfall":
        if d.get("nach") and d.get("ok"):
            return f"Selbstheilung: EPM auf Version {d['nach']} zurückgeschaltet, weil {d.get('von', '?')} nicht startete"
        return (f"Selbstheilung: Version {d.get('von', '?')} startet nicht; Zurückschalten "
                + (f"auf {d['nach']} fehlgeschlagen" if d.get("nach") else "nicht möglich (keine andere Version)"))
    if ereignis == "heilung_platte":
        return f"Selbstheilung: Platte {e.objekt.replace('Platte ', '')} fast voll ({d.get('pfad', '')}) – hängende Images entfernt, Hinweis an alle"
    # Automatische Wartung (04.12.2026)
    if ereignis == "angefordert" and aktion == "wartung_einstellen":
        if not d.get("an"):
            return "Automatische Wartung ausschalten angefordert" + _bestaetigt(d)
        return (f"Automatische Wartung einstellen angefordert: {'werktags' if d.get('tage') == 'werktags' else 'täglich'} um "
                f"{d.get('uhrzeit', '')} Uhr, {'mit' if d.get('neustart') else 'ohne'} automatischen Neustart" + _bestaetigt(d))
    if ereignis == "angefordert" and aktion == "wartung_freigeben":
        return f"Zurückgehaltene Pakete freigeben angefordert: {', '.join(d.get('pakete') or [])}"
    if ereignis == "wartung":
        ergebnisse = {"ok": "erfolgreich", "nichts": "nichts zu tun", "zurueckgesetzt": "fehlgeschlagen, alte Pakete zurückgespielt",
                      "fehler": "FEHLGESCHLAGEN"}
        return (f"Automatische Wartung{' (Probelauf)' if d.get('probelauf') else ''} {ergebnisse.get(d.get('ergebnis'), d.get('ergebnis', ''))}"
                f"{' mit Neustart' if d.get('neustart') else ''}: {d.get('text', '')}")
    if ereignis == "ssh_automatisch":
        return ("SSH nach Ablauf der Zeit vom Server geschlossen" if d.get("ok")
                else "SSH nach Ablauf der Zeit nicht vollständig geschlossen – der Server versucht es weiter") + (
            f": {d['ergebnis']}" if d.get("ergebnis") else "")
    if ereignis == "notfall_heruntergeladen":
        return f"Notfallpaket heruntergeladen: {d.get('datei', '')}"
    if ereignis == "angefordert" and aktion == "protokoll":
        return f"Protokoll abgerufen: {e.objekt} (letzte {d.get('zeilen', '?')} Zeilen)"
    if ereignis == "protokoll_heruntergeladen":
        return f"Protokoll heruntergeladen: {e.objekt}"
    if ereignis == "upload_begonnen":
        return f"Hochladen begonnen ({e.objekt}): {d.get('datei', '')}"
    if ereignis == "upload_abgebrochen":
        return f"Hochgeladene Datei verworfen ({e.objekt}): {d.get('datei', '')}"
    if ereignis == "paket_heruntergeladen":
        return f"{e.objekt} heruntergeladen"
    if ereignis == "angefordert":
        teile = [f"{name} angefordert"]
        if d.get("minuten"):
            teile.append(f"Beginn in {d['minuten']} Min.")
        return ", ".join(teile) + _bestaetigt(d)
    if ereignis == "abgeschlossen":
        zustand = {"erledigt": "erledigt", "fehler": "fehlgeschlagen"}.get(d.get("status"), d.get("status", ""))
        return f"{name} {zustand}" + (f": {d['ergebnis']}" if d.get("ergebnis") else "")
    if ereignis == "abgebrochen":
        return f"{name} zurückgezogen, bevor der Server ihn ausgeführt hat"
    if ereignis == "epm_aufgabe":
        return f"{name}" + (f": {d['ergebnis']}" if d.get("ergebnis") else "")
    if ereignis == "hinweis":
        return f"Hinweis an alle Benutzer: „{d.get('text', '')}“"
    if ereignis == "hinweis_beendet":
        return "Hinweis an alle Benutzer beendet"
    if ereignis == "sitzung_beendet":
        return f"Sitzung von {e.objekt} beendet ({d.get('browser') or 'Browser unbekannt'})"
    if ereignis == "datenbank_geleert":
        return (f"Datenbank geleert: {d.get('patienten', 0)} Akten, {d.get('testpatienten', 0)} Testpatienten, "
                f"{d.get('dokumente', 0)} Dokumente, {d.get('versorger', 0)} Versorger, {d.get('aerzte', 0)} Ärzte, "
                f"{d.get('konten', 0)} Benutzer entfernt; Audit-Log neu begonnen"
                + (f"; vorher gesichert ({d['sicherung']})" if d.get("sicherung") else ""))
    if ereignis == "einstellung":
        return f"{d.get('was', 'Einstellung')}: {d.get('wert', '')}"
    return name
