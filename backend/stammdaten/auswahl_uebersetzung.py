"""Übersetzungen der üblichen Auswahlwerte (Dreisprachigkeit der RGC, 06.12.2026). Wortgleich in der Migration
``stammdaten/0031`` (Migrationen importieren keinen App-Code). Neue Werte mit einem dieser Namen bekommen die Übersetzung
automatisch, sofern niemand eine eigene eingetragen hat."""

UEBERSETZUNGEN = {
    # Katheter
    "Port": ("Port", "Ports"), "Hickman": ("Hickman", "Hickman"), "Broviac": ("Broviac", "Broviac"),
    "PICC": ("PICC", "PICC"), "Port 1-Kammer": ("Port, single chamber", "Ports, vienkameras"),
    "Port 2-Kammer": ("Port, dual chamber", "Ports, divkameru"),
    # Dokumenttypen
    "Arztbrief": ("Doctor's letter", "Ārsta vēstule"), "Labor": ("Laboratory", "Laboratorija"), "BIA": ("BIA", "BIA"),
    "Infusionsplan": ("Infusion plan", "Infūziju plāns"), "Bild": ("Image", "Attēls"),
    "Patientendatenblatt": ("Patient data sheet", "Pacienta datu lapa"), "Bericht": ("Report", "Ziņojums"),
    "Sprechstunde": ("Consultation", "Pieņemšana"), "Schreiben": ("Letter", "Vēstule"), "Sonstiges": ("Other", "Cits"),
    "Einwilligung/Datenschutz": ("Consent/data protection", "Piekrišana/datu aizsardzība"),
    "Freigabe": ("Approval", "Apstiprinājums"), "Rechnung": ("Invoice", "Rēķins"),
    "OP-Bericht": ("Surgery report", "Operācijas protokols"),
    "Röntgen / Radiologie": ("X-ray / radiology", "Rentgens / radioloģija"), "Überweisung": ("Referral", "Nosūtījums"),
    "Stationäre Einweisung": ("Hospital admission", "Stacionēšana"),
    # Terminorte
    "Telefon/Video": ("Phone/video", "Tālrunis/video"),
    "Praxis Dr. Holtmeier": ("Dr. Holtmeier practice", "Dr. Holtmeier prakse"),
    # Beziehung der Bezugsperson
    "Mutter": ("Mother", "Māte"), "Vater": ("Father", "Tēvs"), "Ehepartner/in": ("Spouse", "Laulātais/-ā"),
    "Kind": ("Child", "Bērns"), "Betreuer/in (gesetzlich)": ("Legal guardian", "Likumīgais aizbildnis"),
    "Pflegedienst": ("Home care service", "Aprūpes dienests"), "Sonstige": ("Other", "Cits"),
    "Tochter": ("Daughter", "Meita"), "Sohn": ("Son", "Dēls"), "Schwester": ("Sister", "Māsa"),
    "Bruder": ("Brother", "Brālis"), "Ehefrau": ("Wife", "Sieva"), "Ehemann": ("Husband", "Vīrs"),
    "Partner/in": ("Partner", "Partneris/-e"), "Hausarzt": ("GP", "Ģimenes ārsts"),
    # Kontaktarten
    "Telefon (Anruf erhalten)": ("Phone (call received)", "Tālrunis (saņemts zvans)"),
    "Telefon (angerufen)": ("Phone (called)", "Tālrunis (zvanīts)"), "Persönlich": ("In person", "Klātienē"),
    "E-Mail": ("E-mail", "E-pasts"), "Brief/Fax": ("Letter/fax", "Vēstule/fakss"),
    "Versorger": ("Home care provider", "Aprūpes sniedzējs"), "Telefon": ("Phone", "Tālrunis"),
    "Video": ("Video", "Video"), "Hausbesuch": ("Home visit", "Mājas vizīte"),
    # Berichtsarten
    "Fallzusammenfassung": ("Case summary", "Gadījuma kopsavilkums"),
    "Konsultationsbericht": ("Consultation report", "Konsultācijas ziņojums"),
    "Verlaufsbericht": ("Progress report", "Gaitas ziņojums"), "Stellungnahme": ("Statement", "Atzinums"),
    # Katheter: Entfernung und Komplikationen
    "Wechsel": ("Replacement", "Nomaiņa"), "Infektion": ("Infection", "Infekcija"), "Okklusion": ("Occlusion", "Oklūzija"),
    "Dislokation": ("Dislocation", "Dislokācija"), "Therapie beendet": ("Therapy ended", "Terapija pabeigta"),
    "Katheterinfektion": ("Catheter infection", "Katetra infekcija"), "Thrombose": ("Thrombosis", "Tromboze"),
    "Leckage": ("Leakage", "Noplūde"),
}


def ergaenzen(a) -> list[str]:
    """Fehlende Übersetzung eines Auswahlwerts aus der Liste ergänzen; gibt die geänderten Felder zurück."""
    paar = UEBERSETZUNGEN.get(a.wert)
    felder = []
    if paar:
        for feld, text in zip(("wert_en", "wert_lv"), paar):
            if not getattr(a, feld):
                setattr(a, feld, text)
                felder.append(feld)
    return felder
