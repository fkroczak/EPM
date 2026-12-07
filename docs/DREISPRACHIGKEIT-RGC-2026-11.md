# Dreisprachigkeit der Regeneration Clinic (18.11.2026)

Die RGC arbeitet künftig auf Deutsch, Englisch und Lettisch. Festlegungen (Rückfragen vom 18.11.2026):

| Frage | Entscheidung |
|---|---|
| Umfang der Oberfläche | stufenweise: zuerst Sprachschalter, Menü, Seitentitel, Reiter der Akte, Labor; danach Bereich für Bereich |
| Wer sieht den Schalter | nur in der Firma RGC; die DSKM bleibt deutsch |
| Speicherung | im Benutzerkonto (gilt auf allen Geräten) |
| Neue Parameter beim Import | Vorschau; neu angelegt wird nur, was angehakt ist |

## Oberfläche
* Flaggen (Deutschland, Vereinigtes Königreich, Lettland) rechts in der Kopfzeile, am Telefon im Kopf –
  `frontend/src/components/layout/SprachSchalter.tsx`. Speichern: `PATCH /api/auth/ich/ {"sprache": "lv"}`.
* `frontend/src/lib/sprache.tsx`: `useSprache()`, `useT()` (deutscher Text → Übersetzung, sonst Deutsch),
  Wörterbuch `frontend/src/lib/uebersetzungen.ts`. Weitere Bereiche: Texte durch `t()` schicken und Einträge ergänzen.
* Labor: `frontend/src/lib/labor.ts` – Parameter- und Gruppennamen in der gewählten Sprache (Akte › Labor:
  Erfassungsmaske und Befund; der deutsche Name steht im Tooltip).

## Laborparameter
* `Laborparameter.name` = Deutsch, dazu `name_en`, `name_lv` (Migration `stammdaten/0027`, füllt die Übersetzungen
  des mitgelieferten Katalogs). Neue Gruppen: Gerinnung, Hormone, Immunologie und Autoantikörper, Allergologie und
  Mastzellen, Urin und Stuhl.
* Werte werden sprachunabhängig gespeichert (`Laborwert.parameter`). Ein lettischer Befund mit „Fosfors neorganiskais“
  landet beim Parameter „Phosphat“ – in jeder Sprache derselbe Verlauf.
* Wörterbuch `backend/stammdaten/laborbegriffe.py`: rund 230 Parameter DE · EN · LV mit Gruppe, Einheit, Kurzname und
  weiteren Schreibweisen aus den RGC-Vorlagen und lettischen Befunden.

## Texterkennung (Scans und KI)
* Der Katalogindex (`scans/ocr/auswertung.katalog_index`) kennt je Parameter den deutschen, englischen und lettischen
  Namen, die Synonyme, die Suchbegriffe und alle Schreibweisen des Wörterbuchs. Dieselbe Zuordnung nutzt die KI
  (`ki/pruefung.Katalog`); das Modell liest den Namen wie gedruckt, ohne zu übersetzen.
* Kürzel aus drei Großbuchstaben mit abgekürzter Erläuterung („MCV Eritroc.vid.tilp.“, „MCH Vid.Hb saturs er.“)
  treffen den Parameter.
* Begriffe des Wörterbuchs, die einen *anderen* Wert bezeichnen, sperren die Zuordnung über den Wortanfang:
  „Kalcijs jonizētais“/„Calcium ionisiert“ wird nicht mehr zu Calcium, „TSH receptoru antivielas“ nicht zu TSH.
* „Rezultāts sekos“ (Ergebnis folgt), „pending“, „negatīvs/pozitīvs“ gelten als Textwerte bzw. ausstehend.

## Export und Import (Vorlagen › Laborparameter, Recht „Vorlagen pflegen“)
* **Exportieren (CSV)** – `GET /api/laborparameter/export/`: Semikolon, UTF-8 mit BOM (Excel), Spalten
  `id;gruppe;name_de;name_en;name_lv;kurzname;einheit;referenz_von;referenz_bis;suchbegriffe;aktiv`.
* **Importieren (CSV)** – `POST /api/laborparameter/import/` mit `datei` → Vorschau; mit `zeilen` und
  `uebernehmen: true` → übernehmen. Mit `id` ändert eine Zeile alle gefüllten Spalten des Parameters; ohne `id` wird
  über Namen/Übersetzungen/Synonyme zugeordnet und nur Englisch und Lettisch ergänzt. Leere Zellen löschen nichts.
* **Aus RGC-Vorlagen übernehmen** – `GET /api/laborparameter/aus-vorlagen/` (Vorschau) bzw. `?als=csv`: alle
  Ankreuzzeilen der aktiven Laboranforderungen und Laborprofile der RGC (MRT, Röntgen, Echo, EKG und Röhrchenübersichten
  bleiben außen vor), über das Wörterbuch zugeordnet. Status je Zeile: *ergänzt vorhandenen* (vorgewählt),
  *schon vorhanden*, *neuer Parameter*, *unklar* (Profile wie „Kleines Blutbild“, Funktionstests). Namen und Gruppe neuer
  bzw. unklarer Zeilen lassen sich in der Vorschau korrigieren.
* Alles steht im Audit-Log („Laborparameter exportiert/importiert“).

## Ganze Oberfläche übersetzt (06.12.2026)
* **Alle Texte der Oberfläche** (rund 5 700) stehen sinngemäß in Englisch und Lettisch in
  `frontend/src/lib/uebersetzungen.ts`. Umgeschaltet wird wie bisher über die Flaggen (nur in der RGC); die Flagge
  „Deutsch“ ist senkrecht geteilt: links Deutschland, rechts Österreich.
* **Mechanik** (`frontend/src/lib/uebersetzer.ts`): Ein MutationObserver ersetzt angezeigte Texte und die Attribute
  `placeholder`, `title`, `aria-label`, `alt` anhand des Wörterbuchs; das Original bleibt gemerkt, zurück auf Deutsch
  wird es wiederhergestellt. Texte mit Platzhaltern („Seite {0}“) gelten als Muster, deutsche Monats- und Tagesnamen in
  Datumsangaben werden umgestellt, `confirm`/`alert`/`prompt` zeigen den übersetzten Text.
* **Patientendaten werden nicht übersetzt**: Eingabefelder, Editoren, Freitext-Blöcke (`whitespace-pre-wrap/-line`)
  und alles unter `translate="no"`, `.notranslate` oder `data-keine-uebersetzung` bleiben im Original. Sehr allgemeine
  Muster („von {0}“, „{0} am {1}“) greifen nur, wenn ein Wert eine Zahl enthält oder selbst übersetzbar ist.
  GROSS geschriebene Werte (Bestätigungswörter zum Eintippen) bleiben unverändert.
* **Vollständigkeit ist geprüft**: `npm run texte` (Teil von `npm run build`) sammelt mit dem TypeScript-Compiler alle
  Texte aus `src/` und bricht ab, wenn einer im Wörterbuch fehlt. Technisches (Pfade, CSS, Dateinamen, Platzhalter der
  Vorlagen) wird ausgelassen; einzelne Zeilen lassen sich mit `// i18n-ignore` ausnehmen.

## Freitext und Scans mit der lokalen KI übersetzen (06.12.2026)
Ziel: Jede Person dokumentiert in ihrer Sprache (Deutsch, Englisch, Lettisch), alle anderen lesen es ohne Umweg.
* **Nur das lokale Modell** (`ki-modell`, Qwen) übersetzt – Patientendaten verlassen den Server nicht. Ablauf wie beim
  KI-Chat: Das Backend legt einen Auftrag an (`ki.KiUebersetzung`), der KI-Dienst (`epm_ki`) übersetzt ihn im Platz des
  Chats (Vorrang, auch tagsüber). Schnittstelle `POST /api/ki/uebersetzungen/` (nur in der RGC).
* **Automatisch**: Ist ein Freitext (Kontakte, Notizen, Therapie, Befund-Beurteilungen, Briefe, Terminnotizen)
  erkennbar in einer anderen der drei Sprachen als die der Person und kürzer als 4 000 Zeichen, wird er beim Anzeigen
  ohne Klick übersetzt. Jede Übersetzung wird gespeichert (je Text, Ziel- und Ausgangssprache) – alle Weiteren sehen
  sie sofort. Nach `KiEinstellung.chat_tage` ohne Aufruf wird sie gelöscht.
* **Scans und erkannte Dokumenttexte**: Knopf „Übersetzen (KI)“; lange Texte in Abschnitten („Teil 2 von 5“).
* **Ausgangssprache**: erkennt das Modell (auch Polnisch, Tschechisch, Russisch … – 37 Sprachen zur Wahl); daneben
  steht sie mit einer Auswahl. Eine andere Wahl übersetzt mit dieser Vorgabe neu; bei Scans lässt sie sich vorher wählen.
* **Kennzeichnung**: Die Übersetzung steht gestrichelt umrandet unter dem Original mit „Maschinell übersetzt (lokale KI)
  – maßgeblich ist das Original“. Zahlen/Daten, die im Original nicht stehen, werden markiert.
* **Rückfall Deutsch**: Fehlt ein Wörterbucheintrag, steht der deutsche Text; ist die KI nicht bereit oder scheitert
  sie, bleibt das Original stehen, der Knopf versucht es erneut. Automatisch wird ein Fehlschlag nicht wiederholt.
* Inhalte stehen nicht im Audit-Log, nur „Übersetzung angefordert“ (Anzahl, Zielsprache) beim Klick.
* Auch die Hilfe (mitgelieferte Abschnitte und eigene Ergänzungen) lässt sich so übersetzen.

## Auswahllisten dreisprachig (06.12.2026)

* Jeder Auswahlwert (Stammdaten, `Auswahlwert`) hat neben `wert` (Deutsch) die Felder `wert_en` und `wert_lv`.
  Gespeichert, gefiltert und ausgewertet wird **immer der deutsche Wert** – Berichte und Statistiken bleiben gleich.
* Angezeigt wird in der Sprache der Person: Das Frontend lädt alle Werte einmal und ergänzt damit das Wörterbuch der
  Oberfläche (`ergaenzeWoerter`). So erscheinen die Werte überall übersetzt – in Auswahlfeldern, Tabellen, Filtern.
  Fehlt eine Übersetzung, steht der deutsche Wert (Deutsch ist die Hauptsprache).
* Die üblichen Werte (Katheter, Dokumenttypen, Terminorte, Beziehungen, Kontaktarten, Berichtarten, Komplikationen …)
  sind ab Migration `stammdaten.0032` schon übersetzt; neue bzw. geänderte Werte ergänzt der Server aus derselben Liste
  (`stammdaten/auswahl_uebersetzung.py`).
* Verwaltung → Auswahllisten: im Dialog je Wert „Englisch“ und „Lettisch“, dazu „Mit KI vorschlagen“ (lokale KI, keine
  externen Dienste; Vorschlag bitte prüfen). Die Tabelle zeigt die Übersetzungen bzw. „Übersetzung fehlt“.

## Meldungen und Bezeichnungen des Backends (06.12.2026)

* Fehlermeldungen, Hinweise, Bezeichnungen der Auswahlen (`TextChoices`), Titel der Hilfe und die Eingabefehler von
  DRF (`epm/fehlertexte.py`) stehen im Wörterbuch der Oberfläche – die Oberfläche übersetzt sie wie ihre eigenen
  Texte; f-Strings sind Muster mit `{0}`, `{1}`.
* **Geprüft**: `epm.test_servertexte` (läuft mit den Backend-Tests) sammelt diese Texte aus dem Python-Code
  (`epm/servertexte.py`) und schlägt fehl, wenn einer im Wörterbuch fehlt. Ausnehmen: `# i18n-ignore` an der Zeile.

## Dokumente aus Vorlagen in Englisch und Lettisch (06.12.2026)

* Ein Dokument eines Behandlungsfalls aus einer **deutschen** Vorlage (Formulare 01–12, Laboranforderungen …) entsteht
  in der **Sprache des Falls**. Ersetzt werden die festen Texte der Vorlage (Überschriften, Absätze, Bezeichnungen der
  Felder, Spaltenköpfe, Unterschriftszeilen); die eingesetzten Daten bleiben, wie sie sind. Am Ende steht: „Übersetzung
  des deutschen Originals – im Zweifel gilt die deutsche Fassung“ (in der Sprache des Dokuments).
* Die Übersetzungen schlägt **nur die lokale KI** vor (`vorlagen.Vorlagentext`, KI-Dienst `epm_ki`, nachrangig nach
  allem, worauf jemand wartet). Platzhalter (`{{Patient.Name}}`) müssen unverändert bleiben, sonst gilt die Übersetzung
  nicht. Die Migration `vorlagen.0017` merkt die festen Texte aller aktiven RGC-Vorlagen vor; neue Texte merkt jedes
  Veröffentlichen und jede Erzeugung vor.
* **Prüfen und korrigieren**: Vorlagen › Dokumentvorlagen › Vorlage › Karte „Übersetzungen“ (nur in der RGC) –
  Stand je Sprache, Tabelle Deutsch | Englisch | Lettisch, Korrektur von Hand (gilt dann, die KI überschreibt sie nicht),
  „Fehlende von der KI übersetzen lassen“. Die Vorschau hat eine Auswahl „Sprache“.
* **Rückfall Deutsch**: Fehlt eine Übersetzung, steht der deutsche Text; das Dokument entsteht immer.
* **Zweisprachige Vorlagen** (Deutsch/Lettisch: Laboranforderungen, Aufklärungen 07/08, Zusatzbögen – mindestens 30 % der
  Texte lettisch) bleiben im Lettischen, wie sie sind; ins Englische wird jede Angabe einmal übersetzt.
* OP-Bericht, Entlassungsbrief, Konsiliarbericht und Rechnung haben weiterhin je Sprache eine eigene Vorlage.


## Übersetzung einstellbar (07.12.2026)

Administration › KI › Grenzen › Karte „Übersetzung“ (Recht „KI verwalten“, gespeichert in `KiEinstellung`):

- **Was wird übersetzt?** Je ein Schalter für
  - Dokumente aus Vorlagen (`uebersetzung_vorlagen`),
  - Einträge in den Akten (`uebersetzung_eintraege`: Notizen, Kontakte, Befunde, Briefe, Dokumente),
  - Hilfeseiten (`uebersetzung_hilfe`).
- **In welche Sprachen?** Englisch (`uebersetzung_en`) und/oder Lettisch (`uebersetzung_lv`), z. B. nur Englisch.
  Ins Deutsche wird bei Einträgen und Hilfe immer übersetzt, solange der Bereich an ist.
- Vorgabe: alles an.

Wirkung, wenn etwas ausgeschaltet ist:

- Die Oberfläche zeigt dort keinen Knopf „Übersetzen (KI)“ und übersetzt nicht automatisch. Grundlage ist
  `ich.uebersetzung`: die Zielsprachen je Bereich.
- `/api/ki/uebersetzungen/` antwortet mit 403. Der Bereich kommt mit `bereich: eintraege|hilfe`.
- Vorlagen-Dokumente entstehen in einer abgeschalteten Sprache deutsch, ohne Übersetzungshinweis. Die Vorschau bietet
  nur die eingeschalteten Sprachen an.
- Der KI-Dienst lässt vorgemerkte Aufträge abgeschalteter Sprachen und Bereiche liegen.
- Gespeicherte Übersetzungen bleiben erhalten und gelten wieder, sobald man einschaltet.
