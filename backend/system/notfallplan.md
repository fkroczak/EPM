# EPM – Notfallplan: Wiederaufbau nach einem Ausfall

Stand 10.10.2026 · gilt für EPM mit Notfallpaket (F188). Diese Datei liegt im Notfallpaket als `NOTFALLPLAN.md` und
`NOTFALLPLAN.pdf`, im Repository unter `docs/NOTFALLPLAN.md` und in EPM unter Administration › System › Notfall.

**Wofür:** Der Server ist komplett ausgefallen (Platte defekt, VPS weg, Verschlüsselungstrojaner). EPM wird auf neuer
Hardware oder einer neuen VM wieder aufgebaut – **ohne Internet**, nur mit dem Notfallpaket, dem Ubuntu-
Installationsmedium und dem Passwortblatt aus dem Tresor.

**Wie lange:** etwa 1,5 bis 3 Stunden. Ubuntu installieren 30–45 Minuten, Aufbau aus dem Notfallpaket 20–40 Minuten,
Sicherung einspielen 10–60 Minuten (je nach Menge der Dokumente), Prüfen und Geräte 20 Minuten.

**Wer:** jemand mit IT-Grundwissen, der eine Tastatur am Server bedienen und Befehle abtippen kann. Befehle stehen
in grauen Kästen; Groß- und Kleinschreibung beachten.

---

## Teil A · Vorbereitung im Normalbetrieb (einmal einrichten, regelmäßig wiederholen)

1. **Notfallpaket erstellen** – in EPM unter Administration › System › Notfall: „Notfallpaket erstellen“ (Passwort und
   Code aus der Authenticator-App). Danach „Herunterladen“.
   - Erneut erstellen **nach jedem EPM-Update** und mindestens **alle 30 Tage** (die Ampel der Systemverwaltung
     erinnert daran).
   - Mit oder ohne die jüngste Sicherung: „mit Sicherung“ ist bequemer; wer die Sicherungen ohnehin getrennt (NAS,
     Nextcloud) aufbewahrt, kann sie weglassen.
2. **Notfallpaket lagern** – auf einem USB-Stick oder der NAS, **getrennt vom Server**, am besten zwei Kopien an zwei
   Orten. Die Datei heißt `epm-notfall-<Version>-<Datum>.tar`. Die angezeigte SHA-256 auf dem Zettel im Tresor notieren.
3. **Ubuntu-Installationsmedium** bereithalten: USB-Stick mit **Ubuntu Server in genau der Version des Servers** (steht
   im Notfallpaket in `INHALT.json` unter „ubuntu“ und in EPM unter System › Übersicht). Andere Versionen können mit
   den Paketen im Notfallpaket nicht zusammenpassen.
4. **Passwortblatt im Tresor**: das Sicherungs-Passwort (Administration › Backup › Verschlüsselung › Passwortblatt).
   Ohne dieses Passwort lässt sich keine Sicherung lesen – auch nicht vom Hersteller.
5. **Probe** einmal im Jahr: das Notfallpaket auf einer Test-VM aufbauen (Teil C), danach die Test-VM wieder löschen.

### Checkliste „Was ich im Notfall brauche“

- [ ] Notfallpaket `epm-notfall-….tar` (USB-Stick oder NAS) und die SHA-256 vom Zettel
- [ ] Ubuntu-Server-USB-Stick in der passenden Version
- [ ] Passwortblatt der Sicherung (Tresor)
- [ ] neue Hardware oder VM: mind. 4 Kerne, 8 GB RAM, Platte mind. doppelt so groß wie Dokumente + Sicherungen
- [ ] Zugang zur OPNsense (DNS-Eintrag, ggf. Zeitserver) und die IP-Adresse, unter der EPM erreichbar sein soll
- [ ] falls vorhanden: die jüngste Sicherung von der NAS/Nextcloud (`epm-sicherung_….tar`), wenn das Paket keine enthält
- [ ] SSH-Schlüssel des Admin-PCs (nur für Schritt 3 der Härtung; ohne ihn bleibt SSH vorerst so, wie Ubuntu es einrichtet)

---

## Teil B · Neue Hardware oder VM mit Ubuntu installieren

**Schritt B1 – Ubuntu Server installieren.** Vom USB-Stick starten, „Ubuntu Server“ wählen, Sprache Deutsch, Tastatur
Deutsch. Netzwerk: die Verwaltungs-Netzwerkkarte bekommt **dieselbe IP-Adresse wie der alte Server** (steht in
`konfiguration/epm.conf` als `EPM_MGMT_IP`). Benutzer `epmadmin` anlegen, „OpenSSH server“ ankreuzen, keine weiteren
Pakete („Featured snaps“ leer lassen).

- *Danach sehen Sie:* die Anmeldung `epm login:`.
- *Wenn nicht:* Netzwerk später mit `sudo nano /etc/netplan/50-cloud-init.yaml` einstellen und `sudo netplan apply`.
- *Wichtig:* Die Karten in Netplan **per MAC-Adresse** binden (`match: macaddress:` und `set-name:`), nie nur über den
  Namen – nach einem Kernel- oder Bootparameter-Wechsel heißen sie sonst anders (z. B. `ens4` statt `eth1`), Netplan
  greift nicht und die Karte holt sich per DHCP eine fremde Adresse. Eine Karte mit öffentlicher IP bekommt
  `activation-mode: off`. Die MACs zeigt `ip -br link`; sie gehören auch als `EPM_MGMT_MAC` bzw.
  `EPM_OEFFENTLICH_MAC` in `epm.conf` (Netzwächter der Selbstheilung). Beispiel:

```
network:
  version: 2
  renderer: networkd
  ethernets:
    ens3:                      # öffentliche Karte: immer aus
      match:
        macaddress: 86:bd:6b:ad:06:64
      set-name: ens3
      dhcp4: false
      dhcp6: false
      accept-ra: false
      link-local: []
      optional: true
      activation-mode: off
    ens4:                      # Verwaltung: feste IP
      match:
        macaddress: 86:bd:6b:ad:06:65
      set-name: ens4
      dhcp4: false
      addresses: [192.168.60.100/24]
      routes:
        - to: default
          via: 192.168.60.254
      nameservers:
        addresses: [192.168.60.254]
```

**Schritt B2 – anmelden und Netzwerkkarte prüfen.**

```
ip -brief addr
```

- *Danach sehen Sie:* eine Zeile mit der IP-Adresse aus `EPM_MGMT_IP`, z. B. `enp0s8 UP 192.168.56.10/24`. Den Namen
  der Karte (hier `enp0s8`) merken – er muss zu `EPM_MGMT_IF` passen.
- *Wenn nicht:* IP in Netplan eintragen (siehe B1).

---

## Teil C · EPM aus dem Notfallpaket aufbauen

**Schritt C1 – Notfallpaket auf den Server kopieren.** USB-Stick anstecken:

```
lsblk
sudo mkdir -p /mnt/usb && sudo mount /dev/sdb1 /mnt/usb
mkdir -p ~/notfall && cp /mnt/usb/epm-notfall-*.tar ~/notfall/
```

(`/dev/sdb1` aus der Ausgabe von `lsblk` nehmen: das Gerät mit der Größe des USB-Sticks.) Von der NAS geht es auch
per `scp` vom Admin-PC: `scp epm-notfall-….tar epmadmin@<IP>:~/notfall/`.

**Schritt C2 – Prüfsumme der Datei vergleichen.**

```
sha256sum ~/notfall/epm-notfall-*.tar
```

- *Danach sehen Sie:* eine lange Zeichenfolge – sie muss **genau** der SHA-256 vom Zettel bzw. aus EPM entsprechen.
- *Wenn nicht:* die Datei ist beschädigt oder nicht die richtige. Zweite Kopie nehmen.

**Schritt C3 – auspacken und Inhalt prüfen.**

```
cd ~/notfall && tar -xf epm-notfall-*.tar && sha256sum -c --quiet SHA256SUMS && echo PRUEFSUMMEN OK
```

- *Danach sehen Sie:* `PRUEFSUMMEN OK`.
- *Wenn nicht:* eine Zeile `… FEHLER` nennt die beschädigte Datei – zweite Kopie des Notfallpakets nehmen.

**Schritt C4 – Einstellungen prüfen.** Die Einstellungen des alten Servers liegen ohne Passwörter in
`konfiguration/epm.conf`:

```
nano ~/notfall/konfiguration/epm.conf
```

Prüfen bzw. anpassen: `EPM_MGMT_IF` (Name der Netzwerkkarte aus B2), `EPM_MGMT_IP`, `EPM_WEB_NAME`, `EPM_NTP_SERVER`.
Speichern mit Strg+O, Enter, Strg+X.

**Schritt C5 – Aufbau starten (ein Befehl).**

```
cd ~/notfall && sudo ./epm-notfall-aufbau.sh
```

Das Skript arbeitet ohne Internet und zeigt jeden Schritt an: Pakete aus `debs/` installieren (Docker und
Werkzeuge), Ubuntu einrichten (`01-basis.sh`), Docker (`02-docker.sh`), Projektordner, Secrets, Zertifikat, Systemagent
(`04-projekt.sh`), Programme laden (`docker load`), EPM starten. Es fragt nach dem **Sicherungs-Passwort** (vom
Passwortblatt) – damit wird die eigene Zertifizierungsstelle (CA) entschlüsselt und die Sicherung eingespielt.

- *Danach sehen Sie:* `EPM läuft wieder` und die Adresse `https://<EPM_WEB_NAME>/`.
- *Wenn nicht:* Das Skript nennt den Schritt, der fehlschlug. Häufige Ursachen:
  - „Pakete fehlen“: Die Ubuntu-Version passt nicht zum Paket (siehe `INHALT.json`), oder im Paket fehlten Pakete
    (Liste „fehlt“ in `INHALT.json`). Dann einmalig mit Internet: `sudo ./epm-notfall-aufbau.sh --mit-internet`.
  - „Backend startet nicht“: `cd /srv/epm && sudo docker compose logs --tail 50 backend` ansehen.
  - Das Skript lässt sich nach einer Korrektur **erneut starten**; erledigte Schritte schaden nicht.

**Schritt C6 – Sicherung einspielen** (macht das Skript selbst, wenn das Paket eine Sicherung enthält). Liegt die
Sicherung getrennt vor (NAS, Nextcloud: Datei `epm-sicherung_….tar`):

```
sudo epm-systemagent notfall-einspielen ~/epm-sicherung_<Zeitpunkt>.tar
```

Das Sicherungs-Passwort eingeben (vom Passwortblatt). Hat man nur die einzelnen Dateien aus der Nextcloud
(`epm-db_….dump.gpg`, `epm-dokumente_….tar.gz.gpg`, `epm_….sha256`, `epm_….json`), vorher zu einer Datei packen:
`tar -cf ~/epm-sicherung_<Zeitpunkt>.tar epm-db_… epm-dokumente_… epm_…`. Ist die jüngste eine **Teilsicherung**
(Datei `epm-aenderungen_<Zeitpunkt>.seit-<Vollsicherung>.tar.gz.gpg`), gehören die Dateien der genannten
Vollsicherung mit in dieselbe Datei – EPM liest beide ein und spielt Vollsicherung + Änderungen zurück.

- *Danach sehen Sie:* `Sicherung wiederhergestellt`.
- *Wenn nicht:* „Passwort passt nicht“: anderes Passwortblatt (ältere Sicherungen haben evtl. ein älteres Passwort).

**Schritt C7 – prüfen.** Am Admin-PC `https://<EPM_WEB_NAME>/` öffnen (ggf. vorher Teil D1) und:

1. mit dem eigenen Benutzer anmelden – Passwort und Code aus der Authenticator-App gelten weiter;
2. eine Akte öffnen, ein Dokument ansehen;
3. unter Scans eine Testseite hochladen (Texterkennung);
4. Administration › Systemverwaltung: alle Kacheln grün bzw. nur bekannte Hinweise; Administration › Backup:
   „Jetzt sichern“.

---

## Teil D · Danach

**D1 – Name und Zertifikat.** Auf der OPNsense unter Dienste › Unbound DNS › Überschreibungen den EPM-Namen auf die
IP des neuen Servers zeigen lassen (meist bleibt alles gleich). War die eigene CA im Notfallpaket (verschlüsselt mit
dem Sicherungs-Passwort), hat das Skript nur ein neues Serverzertifikat derselben CA ausgestellt – **die Geräte merken
nichts**. Sonst wurde eine neue CA angelegt: Auf jedem PC und Telefon das neue Stammzertifikat
`https://<EPM_WEB_NAME>/epm-ca.crt` installieren (Anleitung in EPM unter Hilfe › „Passkey statt Code“). Passkeys gehen
weiter, solange der EPM-Name gleich bleibt.

**D2 – Übertragungsziel neu einrichten.** Administration › Backup › Übertragung › „Ziel festlegen“: Adresse, Benutzer
und Ordner stehen in `konfiguration/einstellungen.json`; das Passwort für das Ziel (App-Passwort der Nextcloud) neu
eingeben bzw. neu erzeugen.

**D3 – Zeitplan, Zeitserver, Aufbewahrung** wie in `konfiguration/einstellungen.json` einstellen (Administration ›
Backup › Zeitplan, System › Wartung › Uhrzeit).

**D4 – erste neue Sicherung** (Administration › Backup › „Jetzt sichern“) und danach ein **neues Notfallpaket**
erstellen und wegsichern.

**D5 – Härtung.** Den SSH-Schlüssel des Admin-PCs hinterlegen (`ssh-copy-id epmadmin@<IP>`), dann
`sudo /srv/epm-code/rollout/03-security.sh` (Firewall, nur Schlüssel). Das Aufbauskript überspringt diesen Schritt,
solange kein Schlüssel hinterlegt ist.

### Was neu entsteht, was bleibt

- **Neu erzeugt** (stehen absichtlich nicht im Notfallpaket): Datenbank-Passwort, Djangos geheimer Schlüssel
  (`/srv/epm/secrets/`). Folge: Alle Anmeldungen enden; **Passwörter, Authenticator-Codes, Notfall-Codes und Passkeys
  der Benutzer bleiben gültig** (sie stehen in der Datenbank bzw. auf den Geräten).
- **Nicht im Paket, aus dem Tresor:** Sicherungs-Passwort (Passwortblatt), Passwort des Übertragungsziels.
- **Aus der Sicherung:** alle Akten, Dokumente, Benutzer, Vorlagen, Einstellungen, das Audit-Log und die Löschliste
  (endgültig gelöschte Akten bleiben gelöscht).
- **Verloren** sind nur Eingaben nach dem Zeitpunkt der Sicherung und Scans, die noch nicht zugeordnet waren.

---

## Teil E · Wenn nur EPM kaputt ist, der Server aber läuft

Kein Neuaufbau nötig – alles in der Oberfläche:

1. **Nach einem Update geht etwas nicht:** Administration › System › Software › Versionen: „Zurückschalten“ auf die
   vorherige Version (vorher sichert der Server automatisch).
2. **Ein Dienst hängt** (z. B. Texterkennung): System › Wartung › Dienste › „Neu starten“.
3. **Fehler ansehen:** System › Protokolle (Container backend, Systemagent, Sicherung, Update).
4. **Daten sind falsch oder gelöscht:** Administration › Backup › Sicherungen › „Wiederherstellen“ bei der
   passenden Sicherung (Passwort und Code; vorher sichert der Server den jetzigen Stand).

Vieles davon erledigt der Server selbst (**Selbstheilung**, System › Wartung › Selbstheilung):

- **Automatischer Rückfall:** Startet eine neue Version nicht, schaltet der Server von selbst auf die „gute Version“
  zurück – beim Update sofort, im Betrieb nach drei vergeblichen Neustarts des Backends. Oben auf jeder Seite steht dann
  „EPM wurde auf Version … zurückgeschaltet, weil … nicht startete“. Dann: Protokolle ansehen (Container backend,
  Update); läuft die gute Version nicht sauber, weil die neue Version die Datenbank schon umgebaut hat, die Sicherung
  von vor dem Update wiederherstellen; den Fehler beheben und erneut aktualisieren.
- **Gute Version bestätigen:** Läuft eine Version einige Tage ohne Probleme, unter Selbstheilung „Als gute Version
  bestätigen“ (ein Update tut das selbst, wenn Musterdaten und Tests bestanden sind). Ihre Images bleiben immer.
- **Selbstheilung ausschalten:** Nur für Wartung von Hand (Container bewusst anhalten): Knopf „Selbstheilung
  ausschalten“ – danach wieder einschalten, sonst startet der Server nichts mehr von selbst neu.
- **Automatische Wartung (System › Wartung › Automatische Wartung):** Nachts (Standard 03:30) spielt der Server alle
  Ubuntu-Updates samt Docker ein und startet bei Bedarf neu. Vorher sichert er EPM und bewahrt die alten Pakete auf
  (`/var/lib/epm-wartung/`). Läuft EPM danach nicht, spielt er die alten Pakete zurück, hält sie fest (`apt-mark hold`)
  und meldet oben auf jeder Seite „Automatische Wartung des Servers fehlgeschlagen …“. Dann: Protokolle › Automatische
  Wartung ansehen, Ursache klären, unter Automatische Wartung „Zurückgehaltene Pakete freigeben“. Bootet ein neuer
  Kernel gar nicht, an der Konsole des Hypervisors im GRUB-Menü (Advanced options) den vorigen Kernel wählen – Ubuntu
  behält ihn. Ausschalten: Einstellungen ändern › „Automatische Wartung an“ abwählen.
- **PostgreSQL-Updates (seit 04.12.2026 in der automatischen Wartung):** Nach den Ubuntu-Updates holt der Server das
  neueste Image `postgres:18-alpine` (nur Sicherheitsupdates innerhalb von PostgreSQL 18), spielt die jüngeren
  Sicherheitsupdates von Alpine darüber, sichert vorher und ersetzt den Container – nur, wenn sich etwas geändert hat. Läuft EPM damit nicht, nimmt er sofort das bisherige Image zurück; genau dieses neue Image wird
  übersprungen, bis ein neueres erscheint („Zurückgehalten: postgres:18-alpine“ – freigeben wie Pakete).
- **Startseite:** Die Kachel „Betrieb und Sicherheit“ zeigt rot, was die Administration tun muss (Wartung
  fehlgeschlagen, Selbstheilung hat zurückgeschaltet, Systemagent meldet sich nicht); „Administration · zuletzt“ listet
  die letzten Ereignisse – Fehler rot, Eingriffe der Automatik gelb.
- **Sicherheitslücken (CVE):** GitHub prüft täglich Python- und Frontend-Pakete sowie das PostgreSQL-Image, montags die
  fertigen EPM-Images (Workflow „Sicherheit“, E-Mail bei Rot); Dependabot legt Sicherheitsupdates sofort als Pull
  Request an. Übernehmen, dann `sudo epm-update` – es baut die Images immer mit den neuesten Basis-Images,
  Debian-Sicherheitsupdates und Python-Patches; startet die neue Version nicht, schaltet die Selbstheilung zurück.
- **Wartungsseite:** Zeigt der Browser „EPM startet gerade neu“, läuft gerade ein Neustart, Update oder Rückfall; die
  Seite lädt sich alle 30 Sekunden neu. Bleibt sie länger als 10 Minuten stehen: Protokolle ansehen.

Kommt man nicht mehr in die Oberfläche: per SSH `sudo epm-update --versionen` und `sudo epm-update --zurueck <Version>`
(`sudo epm-update --gut` bestätigt die laufende Version; `touch /srv/epm/system/heilung-aus` hält die Selbstheilung an).

## Teil F · Wenn nur die Datenbank kaputt ist

Symptom: EPM zeigt Fehler „500“ auf allen Seiten, im Protokoll des Backends stehen Datenbankfehler.

1. Administration › Backup › Sicherungen › jüngste unbeschädigte Sicherung › „Wiederherstellen“. Ersetzt Datenbank und
   Dokumente; die Löschliste bleibt.
2. Geht die Oberfläche gar nicht mehr: per SSH die Sicherung über den Systemagenten einspielen:
   `sudo epm-systemagent notfall-einspielen /srv/epm/system/download/epm-sicherung_<Zeitpunkt>.tar` (die Datei zuvor
   unter Backup › „Herunterladen“ bereitgestellt bzw. von der NAS kopiert).
3. Danach „Jetzt sichern“ und den Fehler (Protokoll) an die Betreuung geben.

---

## Notfall-Checkliste zum Ausdrucken

| ✓ | Schritt | Befehl / Ort |
|---|---|---|
| ☐ | Notfallpaket, Ubuntu-Stick, Passwortblatt bereit | Tresor, NAS/USB |
| ☐ | Ubuntu Server (gleiche Version) installieren, IP wie bisher, Benutzer epmadmin | B1 |
| ☐ | Netzwerkkarte prüfen | `ip -brief addr` |
| ☐ | Paket kopieren | `cp /mnt/usb/epm-notfall-*.tar ~/notfall/` |
| ☐ | SHA-256 mit Zettel vergleichen | `sha256sum ~/notfall/epm-notfall-*.tar` |
| ☐ | Auspacken und prüfen | `tar -xf … && sha256sum -c --quiet SHA256SUMS` |
| ☐ | Einstellungen prüfen (Karte, IP, Name) | `nano konfiguration/epm.conf` |
| ☐ | Aufbau starten, Sicherungs-Passwort eingeben | `sudo ./epm-notfall-aufbau.sh` |
| ☐ | Anmelden, Akte öffnen, Testscan, Ampel | Browser |
| ☐ | DNS auf der OPNsense, ggf. neue CA auf Geräte | D1 |
| ☐ | Übertragungsziel neu (Passwort des Ziels) | D2 |
| ☐ | Jetzt sichern, neues Notfallpaket erstellen | D4 |
| ☐ | SSH-Schlüssel, Härtung | D5 |

Dauer gesamt: etwa 1,5 bis 3 Stunden.
