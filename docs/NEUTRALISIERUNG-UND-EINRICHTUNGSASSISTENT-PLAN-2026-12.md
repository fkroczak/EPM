# EPM neutral machen, Einrichtungsassistent, einfache Installation – Plan (06.12.2026)

**Anforderung (06.12.2026):** EPM soll zusätzlich in einer Privatpraxis eingeführt werden. Die Software ist heute fest
auf DSKM und Regeneration Clinic (RGC) zugeschnitten. Ziel:

1. Eine **neue Installation ist neutral** (keine Firmennamen, Logos, Farben, Texte oder Sonderwege von DSKM/RGC) und hat
   trotzdem **alle vorhandenen Funktionen**.
2. Bei der Ersteinrichtung führt ein **Assistent im Browser** durch alles: Firmierung, Adresse, Design,
   Dokumentvorlagen, Funktionen ein/aus, Benutzer, Sicherung, KI, Updates.
3. Der **Echtbetrieb DSKM/RGC bleibt wie er ist**: kein Update verändert Stil oder Einstellungen; neue Funktionen
   kommen trotzdem an.
4. **Installation so einfach wie möglich:** Datei auf einen Ubuntu Server laden, 2–3 Angaben (IP, erlaubtes Netz,
   Name), der Rest im Browser.


## Stand der Umsetzung (06.12.2026)

| Stufe | Stand | Wo |
|---|---|---|
| 0 Bestandsschutz | fertig: API-Schnappschuss je Firma (`epm/test_bestandsschutz.py`), Pixelvergleich alt/neu ohne Unterschied | Tests |
| 1 Entkoppeln | fertig: Firma-Eigenschaften (`hauptfirma`, `funktionen`, `abgeschaltet`, `sprachen`, `darstellung`, `logo_mitgeliefert`) statt Kürzel; Migration schreibt für DSKM/RGC das bisherige Verhalten; Wächter-Test gegen neue Kürzel-Abfragen (`epm/test_neutral.py`) | Backend + Frontend |
| 2 Neutrale Neuinstallation | fertig: `manage.py epm_einrichtung starten` (nur ohne echte Patienten) macht eine neutrale Firma „Meine Praxis“, neutrale Startvorlagen im Entwurfsmodus, Einrichtungscode | `backend/einrichtung/` |
| 3 Assistent | fertig: `/einrichtung` – Code → erster Admin → Anmeldung → Firmierung, Adresse, Logo/Farben, Vorlagen, Funktionen, Praxisregeln, Server, Benutzer → Abschluss; API unter `/api/einrichtung/`; alles im Audit-Log | `einrichtung/api.py`, `seiten/Einrichtung.tsx` |
| 4 Installation aus einer Datei | fertig (im Probelauf geprüft, noch nicht auf einer frischen VM): `werkzeuge/installationspaket.sh` → `epm-installation-X.Y.Z.tar.gz`; auf dem Server `sudo ./installieren.sh` (fragt Karte/IP, Netz, Name), Konsole: `sudo epm-einrichtung code` | `rollout/installieren.sh` |
| 5 Einführung Privatpraxis | offen: frische Test-VM, Durchlauf, offene Entscheidungen (Abschnitt 6) | – |

Bestand (DSKM/RGC): Der Assistent startet dort nie (echte Patienten); `/api/einrichtung/status/` antwortet `{"offen": false}`,
die Oberfläche zeigt nichts davon. Kleine bekannte Restpunkte für neutrale Installationen: Hilfetexte nennen noch DSKM/RGC
(`hilfe/inhalt.py`), Beschriftung der Briefkopf-Arten.

---

## 1. Bestandsaufnahme: Wo hängt EPM an DSKM/RGC?

Gute Nachricht: Seit 11.10.2026 gibt es das Modell `Firma` (Mandanten mit Rollen je Firma, Logo und Briefkopf je
Firma, Firmenumschalter). Das Gerüst für „mehrere Firmen“ ist also da. Fest verdrahtet ist, **welche** Firmen es gibt
und **was** sie unterscheidet:

| Bereich | Heute | Fundstellen (Auswahl) |
|---|---|---|
| Hauptfirma | `HAUPTFIRMA = "dskm"`; `User.rolle` gilt nur für DSKM, alle anderen über `Mitgliedschaft` | `epm/firma.py`, `accounts/api.py` (≈ 15 Stellen), `Benutzer.tsx`, `epm_firmenadmin` |
| Funktionen je Firma | `ich.firma === "rg"` schaltet Fälle/Abrechnung, Eingriffe, Reiter je Dokumenttyp, Sprachen | `Shell.tsx`, `Akte.tsx`, `Kataloge.tsx`, `faelle/erzeugung.py`, `vorlagen/models.py` (`NUR_FIRMA`) |
| Firmen selbst | Daten-Migrationen legen DSKM und RG an | `patienten/0020_firmen_dskm_rg`, `stammdaten/0022_firma_rgc` |
| Briefkopf | Auswahlliste `Absender = stiftung / gug / rg` mit Vorbelegung (Adresse, Vorstand, Bank) im Code | `stammdaten/models.py` (`Absenderangaben.VORBELEGUNG`) |
| Logos | Stiftungs- und RGC-Logo im Frontend-Bundle; „Logo ohne Firma = DSKM“ | `components/layout/logo.tsx`, `Logo.aktuell` |
| Design | Standardfarben = Stiftungsorange; RGC-Farben (Salbei/Anthrazit) im Code als Standard für `rg` | `index.css`, `lib/darstellung.ts`, `Konto.tsx`, `accounts/api.py` (`darstellung_fuer`) |
| Briefpapier | `briefpapier.py` mit fest eingebautem Briefpapier „rgc“ | `vorlagen/briefpapier.py` |
| Dokumentvorlagen | Startvorlagen mit Stiftungs-Texten, Unterschrift „Prof. Dr. Masin“, Einwilligung „DSKM ↔ RGC“; RGC-Vorlagen 01–12, Laborprofile per Migration | `vorlagen/bloecke.py`, `vorlagen/rgc.py`, `faelle/startvorlagen.py`, `vorlagen/0007…0015` |
| Altdaten-Import | MS-Access-Import des Altsystems der DSKM | `altimport/` (`Firma.altdaten`) |
| Sprachen | DE/EN/LV nur in der RGC | `lib/sprache.tsx`, `uebersetzungen.ts` |
| Hilfe | Texte nennen DSKM/RGC/Stiftung | `hilfe/inhalt.py` |
| Server | Zeitzone Europe/Berlin, Namen `epm-test`/`epm.test`, Anleitung OPNsense/VPN | `rollout/*`, `epm.conf.beispiel` |

Umfang: ≈ 250 Stellen in ≈ 80 Dateien (ohne Tests), dazu ≈ 150 Stellen in Tests. Fachlich sind einige Funktionen sehr
spezifisch (Infusionspläne/parenterale Ernährung, BIA, Praxisvorgabe je kg, Infoblatt an die Praxis) – sie bleiben
erhalten, werden aber **Funktionsmodule**, die sich abschalten lassen.

---

## 2. Grundprinzip: „Code ist neutral, alles Firmenspezifische sind Daten“

Drei Regeln, die ab jetzt für jede Änderung gelten:

1. **Kein Firmenkürzel im Code.** Statt `kuerzel == "dskm"` / `firma === "rg"` fragt der Code nach Eigenschaften:
   `firma.hauptfirma`, `firma.hat("faelle")`, `firma.sprachen`. Ein Test sucht im Code nach `"dskm"`/`"rg"` außerhalb
   der Bestands-Migrationen und Testdaten und schlägt an.
2. **Aussehen und Einstellungen liegen nur in der Datenbank bzw. im Datenordner**, nie als Vorgabe im Code, auf die
   sich eine bestehende Installation verlässt. Was der Code als Vorgabe mitbringt, gilt nur für **neue** Installationen.
3. **Bestandsschutz bei jedem Update:** Bringt ein Update eine neue Einstellung mit, schreibt seine Migration für
   bestehende Installationen **ausdrücklich das bisherige Verhalten** hinein. Neue Vorgaben (Farben, Texte, Layout)
   wirken nur, wo nichts gespeichert ist – also bei Neuinstallationen.

Damit beantwortet sich die Frage „Löscht ein Update Stil und Einstellungen?“: Nein, weil das Update sie gar nicht
enthält. Images und Code werden ausgetauscht; Datenbank, Logos, Briefpapier, Vorlagen und `/etc/epm` bleiben. Das ist
schon heute bei `epm-update` und den Update-Paketen so – neu ist, dass auch die **Standardwerte im Code** nicht mehr
den Stil des Echtbetriebs bestimmen.

### Neue Datenfelder (Kern)

- **`Installation`** (ein Datensatz): `einrichtung_abgeschlossen`, `einrichtung_schritt`, `profil`
  (`bestand` | `neutral`), `eingerichtet_am`, `design_stand` (Version der Vorgaben, mit der eingerichtet wurde).
- **`Firma`** zusätzlich: `hauptfirma` (genau eine), `funktionen` (Liste der eingeschalteten Module), `sprachen`
  (z. B. `["de"]` bzw. `["de","en","lv"]`), `darstellung` (Standardfarben der Firma für alle, die nichts eigenes
  gewählt haben), Briefkopf-Felder (Name, Anschrift, Kontakt, Fußzeile, Vorstand/Inhaber, Bank, Steuernummer/IK)
  direkt an der Firma statt der Auswahlliste `stiftung/gug/rg`.
- **Briefpapier** als Datei/Datensatz je Firma (hochgeladenes PDF oder Logo + Farben) statt `briefpapier.py`.
- **Logos**: mitgelieferte Logos von DSKM/RGC wandern per Migration als `Logo`-Datensätze in den Datenordner; das
  Frontend-Bundle enthält nur noch ein neutrales EPM-Zeichen.

### Funktionsmodule (Vorschlag)

| Modul | Heute | Standard neue Installation |
|---|---|---|
| Akte, Kontakte, Termine/Kalender, Dokumente, Berichte, Labor, Diagnosen, Medikation | überall | an (Kern, nicht abschaltbar) |
| Infusionspläne + Grenzwerte + Praxisvorgabe je kg | DSKM | im Assistenten wählbar |
| BIA / Gewichtsverlauf-Warnungen / Infoblatt an die Praxis | DSKM | wählbar |
| Eingriffe (OPS), Reiter je Dokumenttyp | RGC | wählbar |
| Fälle und Abrechnung (Dokumentenpakete, Rechnung, Signatur) | RGC | wählbar |
| Mehrsprachigkeit (DE/EN/LV) | RGC | wählbar, Sprachen auswählbar |
| Scans/OCR, Diktate, Freigaben/Datenpflege | alle | an, abschaltbar |
| KI (Experimentell) | alle (hardwareabhängig) | aus, im Assistenten nach Hardwareprüfung |
| Altdaten-Import (MS-Access des Altsystems) | DSKM | aus (nur Bestand) |
| Mehrere Firmen / Firmenumschalter | DSKM+RGC | aus (eine Firma); später zuschaltbar |

Das Backend prüft die Module auch serverseitig (API antwortet 404/403, wenn ein Modul aus ist), nicht nur das Menü.

---

## 3. Vorgehen in Stufen (ja: erst umbauen, dann neutral, dann Assistent)

Die Idee „mehrstufig“ ist richtig und senkt das Risiko für den Echtbetrieb deutlich. Jede Stufe ist ein eigenes Update,
das auf der Test-VM geprüft und dann als Paket auf den VPS geht.

### Stufe 0 – Sicherheitsnetz für den Bestand (vor jedem Umbau)
- **Bestandsschutz-Test (Backend):** Nach allen Migrationen auf einer Kopie des heutigen Stands müssen Firmen, Rollen,
  Briefköpfe, Logos, Vorlagen, Farben, sichtbare Menüs und Reiter je Firma **genau** wie heute sein (Schnappschuss als
  JSON im Repo, Test vergleicht).
- **Bildvergleich (Playwright):** Startseite, Akte, Briefvorschau, Rechnung jeweils für DSKM und RGC als Referenzbilder;
  der Browsertest vergleicht nach jeder Stufe Pixel (kleine Toleranz).
- **PDF-Vergleich:** Arztbrief, Infusionsplan, RGC-Formular 02 und Rechnung werden erzeugt und mit Referenz-PDFs
  verglichen (Text + gerendertes Bild).
- Vor dem Einspielen jeder Stufe auf dem VPS: Sicherung + Notfallpaket (vorhandene Werkzeuge).

### Stufe 1 – Entkoppeln im Hintergrund (Live sieht keinen Unterschied)
- Felder aus Abschnitt 2 anlegen; **Migration füllt sie für den Bestand mit dem heutigen Verhalten**: DSKM =
  Hauptfirma mit Modulen Infusionen/BIA/Altdaten…, RGC = Fälle/Eingriffe/Sprachen DE-EN-LV, Farben wie heute,
  Briefkopf aus `Absenderangaben`, Logos und Briefpapier „rgc“ in den Datenordner.
- Alle Abfragen auf Kürzel ersetzen (≈ 250 Stellen), `HAUPTFIRMA` entfällt.
- Ergebnis: Code ohne „dskm“/„rg“; Bestandsschutz-Tests grün; Live unverändert.

### Stufe 2 – Neutrale Neuinstallation
- Die Daten-Migrationen, die DSKM/RGC anlegen (Firmen, RGC-Vorlagen, Laborprofile), laufen auf einer **leeren**
  Datenbank nicht mehr (auf dem Live-Server sind sie längst gelaufen – Django führt sie dort nie wieder aus, also kein
  Risiko). Für die Tests legt eine Testvorgabe DSKM/RGC weiterhin an.
- **Vorlagenpakete statt fest eingebauter Texte:** „Neutral / Privatpraxis“ (Standard), „DSKM“, „RGC (DE/LV/EN)“ als
  Datenpakete (JSON + Dateien). Im Assistenten wählbar, später unter Vorlagen › „Vorlagenpaket einspielen“. Neutrale
  Startvorlagen mit Platzhaltern `{{Firma.Name}}`, `{{Firma.Inhaber}}` … statt „Stiftung“/„Prof. Dr. Masin“.
- Neutrale Standardfarben und neutrales Logo; Hilfe-Texte mit `{{Firma.Kurzname}}` statt fester Namen.
- Eine neue Installation startet mit `profil = neutral`, `einrichtung_abgeschlossen = false` → Assistent.

### Stufe 3 – Einrichtungsassistent im Browser
Solange die Einrichtung nicht abgeschlossen ist, zeigt EPM nur den Assistenten. Jeder Schritt speichert sofort,
Zurückgehen und späteres Fortsetzen gehen; alle Angaben sind danach unter Administration weiter änderbar.

1. **Willkommen + Einrichtungscode** (siehe Sicherheit unten), Sprache.
2. **Erster Admin**: Name, Benutzername, Passwort, zweiter Faktor (TOTP oder Passkey) – Pflicht.
3. **Firmierung**: Name, Kurzname, Rechtsform, Inhaber/Ärztin/Arzt bzw. Vorstand, Steuernummer/IK, Fachrichtung.
4. **Adresse & Kontakt**: Anschrift, Telefon, Fax, E-Mail, Internet, Bankverbindung, Fußzeile.
5. **Design**: Logo hochladen (hell/dunkel), Akzent- und Hintergrundfarbe mit Live-Vorschau (Seitenleiste + Briefkopf),
   Schrift, Dichte.
6. **Dokumentvorlagen**: Vorlagenpaket wählen (Neutral/Privatpraxis …), Briefpapier (PDF hochladen oder aus Logo und
   Farben erzeugen), Vorschau eines Arztbriefs mit Musterpatient, Unterschriften.
7. **Funktionen**: Module aus Abschnitt 2 an/aus, Sprachen, Firmenumschalter.
8. **Praxisregeln**: Aufbewahrungsfristen, Pflicht-Erklärungen, Wiedervorlage, Kontaktfristen (mit Vorgaben).
9. **Server**: Name im Browser und Zertifikat (eigene CA einrichten, Stammzertifikat herunterladen), erlaubte Netze,
   Uhrzeit/NTP, SSH schließen.
10. **Sicherung**: Passwort festlegen, Passwortblatt drucken (Pflicht-Haken „im Tresor verwahrt“), Ziel (WebDAV/
    Nextcloud) optional, Zeitplan, erste Sicherung + Probe-Wiederherstellung anstoßen.
11. **Updates**: Quelle `git` oder `paket`, automatische nächtliche Wartung an/aus, Paket-Schlüssel anzeigen.
12. **KI** (optional): Hardwareprüfung (RAM/Kerne), Empfehlung, Modell herunterladen bzw. hochladen, Nachtfenster.
13. **Benutzer** anlegen (optional, mit Rollen) und **Abschluss**: Zusammenfassung, Checkliste, „Einrichtung
    abschließen“ → Musterdaten aus, Hinweis auf Testpatienten.

Die Server-Schritte (9–12) nutzen die **vorhandenen Aufträge des Systemagenten** (Zertifikat, Zugang, Backup,
Update, `epm-ki`, OCR-Modelle) – sie werden nur in den Assistenten eingebettet, nicht neu gebaut.

### Stufe 4 – Installation aus einer Datei
**Ziel-Ablauf für den Admin:**
```bash
scp epm-installation-<VERSION>.tar admin@server:~
ssh admin@server
tar xf epm-installation-<VERSION>.tar && cd epm-installation
sudo ./installieren.sh
```
`installieren.sh` fragt nur, mit erkannten Vorschlägen:
1. **Netzwerkkarte/IP**, auf der EPM lauschen soll (Liste der Karten, Vorschlag = Standardroute),
2. **erlaubtes Netz** für den Zugriff (Vorschlag = Netz dieser Karte; Hinweis „nur intern/VPN“),
3. **Name im Browser** (Vorschlag `epm.<domain>` bzw. die IP; für Passkeys später ein Name).

Dann laufen `01`–`05` unverändert (sie lesen eine daraus erzeugte `epm.conf`), die Images kommen aus der Datei
(offline, wie Update-/Notfallpaket), EPM startet, und am Ende steht:
```
EPM läuft. Öffnen Sie im Browser:  https://192.168.1.20/einrichtung
Einrichtungscode:                  4821-7735-0094   (gilt 24 Stunden, nur einmal)
```
- Mit Internet ohne Datei geht es auch: `curl … | sudo bash` wäre bequemer, ist für ein Patientensystem aber nicht
  empfehlenswert; die Datei mit Prüfsumme/Signatur bleibt der Standard.
- Docker, Firewall, Fail2ban, Backup-Timer, Selbstheilung, Systemagent richten die Skripte wie heute ein.
- `installieren.sh --unbeaufsichtigt --ip … --netz … --name …` für wiederholbare Installationen (Test-VM).

**Sicherheit des Assistenten:** Vor dem ersten Admin gibt es kein Login. Damit niemand im Netz die Einrichtung
übernimmt, nimmt `/einrichtung` nur Anfragen mit dem **Einrichtungscode** an, den nur die Konsole kennt (gespeichert als
Hash, 24 h gültig, nach Abschluss ungültig, neu erzeugbar mit `sudo epm-einrichtung code`). Alle Schritte stehen im
Audit-Log. Nach „Einrichtung abschließen“ ist der Assistent gesperrt; Änderungen gehen über Administration.

### Stufe 5 – Einführung Privatpraxis
Test-VM frisch mit `installieren.sh` aufsetzen → Assistent mit der Praxis durchgehen → Vorlagen anpassen → Probebetrieb
mit Testpatienten → Echtbetrieb auf eigenem Server. **Eigene Installation je Praxis** (eigener Server/VM, eigene
Datenbank) – nicht als weitere Firma auf dem Server der DSKM: getrennte Verantwortliche nach DSGVO, getrennte
Sicherungen, keine gemeinsamen Ärztelisten/Präparate.

---

## 4. Updates nach dem Umbau

- **Ein Code für alle Installationen**, eine Versionsnummer, dieselben Update-Pakete (signiert wie bisher).
- Was ein Update ändern darf: Programm, Images, Datenbank-Schema, **neue** Einstellungen mit Bestandsschutz-Werten.
- Was ein Update nie ändert: Firmierung, Briefkopf, Logos, Briefpapier, Farben, Vorlagen, Module an/aus, Sprachen,
  Server-Einstellungen (`/etc/epm`, `.env`, `backend.env`).
- **Neue Funktionen**: kommen auf allen Installationen an. Ändert eine neue Funktion Bedienung oder Aussehen spürbar,
  kommt sie auf bestehenden Installationen als Modul **ausgeschaltet** an und erscheint unter Administration ›
  Funktionen als „Neu verfügbar“ (einschalten mit einem Klick); reine Verbesserungen ohne Stiländerung sind sofort an.
- **Konfigurationsexport:** Administration › Einrichtung › „Einstellungen exportieren“ (Firmierung, Design, Vorlagen,
  Module als eine Datei) – zum Sichern, zum Übertragen von der Test-VM auf den Echtserver und zum Vergleich vorher/
  nachher. Ist zusätzlich Teil jeder Sicherung.

---

## 5. Aufwand und Reihenfolge

| Stufe | Inhalt | Größe | Risiko Live |
|---|---|---|---|
| 0 | Bestandsschutz-Tests, Referenzbilder/-PDFs | klein–mittel | keins |
| 1 | Entkoppeln, Kürzel raus, Module/Design/Briefkopf als Daten | **groß** (≈ 250 Stellen) | mittel → durch Stufe 0 abgesichert |
| 2 | Neutrale Neuinstallation, Vorlagenpakete, Hilfe-Texte | mittel–groß | gering (betrifft nur leere DB) |
| 3 | Einrichtungsassistent | mittel | keins (bei `profil = bestand` nie sichtbar) |
| 4 | `installieren.sh` + Installationsdatei + Einrichtungscode | mittel | keins |
| 5 | Einführung Privatpraxis | – | keins |

Stufe 0 und 1 zuerst, jeweils als eigenes Update auf die Test-VM und erst nach grünem Bestandsschutz auf den VPS.
Stufen 2–4 lassen sich danach parallel bauen und auf einer frischen Test-VM erproben.

---

## 6. Offene Entscheidungen

1. **Eigener Server für die Privatpraxis** (empfohlen) oder als weitere Firma auf dem bestehenden Server?
2. **Welche Module braucht die Privatpraxis?** Insbesondere: Infusionspläne/parenterale Ernährung, Fälle und
   Abrechnung (Rechnungen nach GOÄ?), Mehrsprachigkeit, KI.
3. **Neue Funktionen auf dem Bestand**: Vorschlag aus Abschnitt 4 (spürbare Änderungen ausgeschaltet + „Neu
   verfügbar“) – oder immer sofort an?
4. **Updatequelle der Praxis**: wie der VPS nur Pakete (ohne Internet) oder `git` von GitHub?
5. **Rechnungen der Privatpraxis**: Reicht das Rechnungsmodul der RGC (Leistungskatalog frei), oder wird GOÄ mit
   Ziffern, Steigerungsfaktoren und Begründungen gebraucht? (wäre ein eigenes Modul)
