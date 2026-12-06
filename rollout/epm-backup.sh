#!/usr/bin/env bash
# EPM – Sicherung: Datenbank (pg_dump) + Patientendokumente + Löschliste, 7, 14 oder 30 Tage aufbewahrt
# (endgültig gelöschte Akten und Dokumente stecken damit höchstens 30 Tage in älteren Sicherungen)
#
#   sudo epm-backup [--art nachts|von_hand|vor_update|vor_aenderung|vor_wiederherstellung|vor_leeren] [--von BENUTZER]
#
# Läuft täglich um 02:00 per systemd-Timer (--art nachts), „Jetzt sichern“ und die Sicherung vor Updates, Neustart und
# Wiederherstellen stößt der Systemagent an (Administration › Backup bzw. › System).
#
# Aufbewahrung: 7, 14 oder 30 Tage, wählbar unter Administration › Backup (der Systemagent schreibt die Auswahl nach
# /etc/epm/sicherung/aufbewahrung); ohne Auswahl EPM_BACKUP_TAGE aus /etc/epm/epm.conf, sonst 30 Tage.
#
# Verschlüsselung (Festlegung 02.10.2026: symmetrisch mit einem Passwort, das die Administration in der Oberfläche
# festlegt; Art. 32 DSGVO): Das Passwort liegt nur für root lesbar in /etc/epm/sicherung/passwort-<Nr.>, die aktuelle
# Nummer in /etc/epm/sicherung/aktuell (beides schreibt der Systemagent). Ist eines gesetzt, werden Datenbank, Dokumente
# und Löschliste mit GnuPG verschlüsselt (OpenPGP, AES-256, Endung .gpg). Sonst bleibt alles unverschlüsselt – mit
# Hinweis in der Ausgabe – und wird auch nicht übertragen.
# Von Hand entschlüsseln (Passwort vom Passwortblatt):   gpg -d -o epm-db_….dump epm-db_….dump.gpg
#
# Laufzeit (05.12.2026): Datenbank und Dokumente werden gleichzeitig gesichert; die Dokumente packt pigz auf allen
# Kernen mit schneller Stufe (gescannte PDFs und Bilder lassen sich ohnehin kaum verkleinern). Das Ergebnis bleibt ein
# gewöhnliches .tar.gz – Wiederherstellung, Übertragung und Notfallpaket brauchen kein pigz. Fehlt pigz, nimmt das
# Skript gzip (gleiche Stufe, ein Kern).
#
# Je Sicherung entstehen:  epm-db_<Stempel>.dump[.gpg], epm-dokumente_<Stempel>.tar.gz[.gpg],
#   epm-loeschliste_<Stempel>.jsonl[.gpg] (falls vorhanden), epm_<Stempel>.sha256 (Prüfsummen, relative Namen) und
#   epm_<Stempel>.json (Zeitpunkt, Art, ausgelöst von, Passwort-Nr., Dateien – ohne Patientendaten).
set -euo pipefail
B="${EPM_BASIS:-/srv/epm}"
ZIEL="$B/backup"
KONF="${EPM_SICHERUNG_KONF:-/etc/epm/sicherung}"
TAGE="${EPM_BACKUP_TAGE:-}"
if [[ -s "$KONF/aufbewahrung" ]]; then
  TAGE="$(tr -dc '0-9' < "$KONF/aufbewahrung")"
elif [[ -z "$TAGE" && -r /etc/epm/epm.conf ]]; then
  TAGE="$(sed -n 's/^EPM_BACKUP_TAGE=["'"'"']\{0,1\}\([0-9]*\).*/\1/p' /etc/epm/epm.conf | head -1)"
fi
TAGE="${TAGE:-30}"
PROJEKT="${EPM_COMPOSE_PROJEKT:-}"
ART="nachts"
VON=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --art) ART="${2:-}"; shift ;;
    --von) VON="${2:-}"; shift ;;
    *) sed -n '2,9p' "$0"; exit 2 ;;
  esac
  shift
done
[[ "$ART" =~ ^(nachts|von_hand|vor_update|vor_aenderung|vor_wiederherstellung|vor_leeren)$ ]] || { echo "Unbekannte Art: $ART" >&2; exit 2; }
[[ -z "$VON" || "$VON" =~ ^[A-Za-z0-9_.@+-]{1,150}$ ]] || { echo "Ungültiger Benutzername." >&2; exit 2; }
[[ "$TAGE" =~ ^[1-9][0-9]*$ ]] || { echo "EPM_BACKUP_TAGE muss eine Zahl ab 1 sein (ist: $TAGE)." >&2; exit 2; }
STAMP="$(date +%F_%H%M%S)"
BEGINN="$(date +%s)"
cd "$B"
install -d -m 0700 "$ZIEL"

# nie zwei Läufe zugleich (der zweite würde die halbfertigen Dateien des ersten wegräumen)
exec 9>"$ZIEL/.epm-backup.sperre"
flock -n 9 || { echo "epm-backup läuft bereits." >&2; exit 1; }

compose() { if [[ -n "$PROJEKT" ]]; then docker compose -p "$PROJEKT" "$@"; else docker compose "$@"; fi; }

VERSCHLUESSELN=0
NR=""
if [[ -s "$KONF/aktuell" ]]; then
  NR="$(tr -dc '0-9' < "$KONF/aktuell")"
  if [[ -n "$NR" && -s "$KONF/passwort-$NR" ]]; then
    if command -v gpg >/dev/null 2>&1; then
      VERSCHLUESSELN=1
    else
      echo "WARNUNG: Ein Sicherungs-Passwort ist festgelegt, aber GnuPG fehlt (sudo apt install gnupg) – Sicherung unverschlüsselt." >&2
      NR=""
    fi
  else
    echo "WARNUNG: $KONF/aktuell nennt ein Passwort, das fehlt – Sicherung unverschlüsselt." >&2
    NR=""
  fi
fi

# GnuPG ohne Schlüsselbund und ohne zwischengespeichertes Passwort, in einem eigenen Ordner, der danach gelöscht wird
GNUPGHOME="$(mktemp -d)"
export GNUPGHOME
FERTIG=0
# KI (Experimentell, 14.10.2026): Marke für den KI-Dienst – solange sie liegt, pausiert er (kein Wettlauf um CPU,
# Speicher und Platte mit pg_dump/tar). Ältere Marken als 6 Stunden ignoriert er (abgebrochener Lauf).
MARKE_KI="$B/system/status/backup-laeuft"
install -d -m 0755 "$B/system/status" 2>/dev/null || true
touch "$MARKE_KI" 2>/dev/null || true
DB_PID=""
aufraeumen() {
  # Bricht der Lauf ab, während der Datenbank-Dump noch im Hintergrund läuft: ihn samt pg_dump/gpg beenden, bevor
  # seine Dateien entfernt werden (sonst benennt er danach noch eine halbe Datei um)
  if [[ -n "$DB_PID" ]] && kill -0 "$DB_PID" 2>/dev/null; then
    pkill -P "$DB_PID" 2>/dev/null || true
    kill "$DB_PID" 2>/dev/null || true
    wait "$DB_PID" 2>/dev/null || true
  fi
  rm -f "$MARKE_KI"
  gpgconf --homedir "$GNUPGHOME" --kill all >/dev/null 2>&1 || true
  rm -rf "$GNUPGHOME"
  rm -f "$ZIEL"/epm-*_"$STAMP".*.teil
  if [[ "$FERTIG" != 1 ]]; then
    # Abbruch mitten im Lauf (z. B. tar gescheitert, nachdem der Datenbank-Dump schon fertig war): Auch die fertigen
    # Dateien dieses Laufs entfernen. Sonst läge ein Dump ohne Dokumente, Prüfsummen und Angaben als „Sicherung“ im
    # Ordner – er stünde in der Liste und würde, wenn verschlüsselt, mit übertragen (im Ziel wird nie gelöscht).
    rm -f "$ZIEL"/epm-*_"$STAMP".* "$ZIEL"/epm_"$STAMP".*
    echo "Sicherung $STAMP abgebrochen – es bleibt keine unvollständige Sicherung liegen." >&2
  fi
}
trap aufraeumen EXIT

# sichern <Zieldatei> <Befehl …>: schreibt die Ausgabe des Befehls nach <Zieldatei> (verschlüsselt nach
# <Zieldatei>.gpg, wenn ein Passwort festgelegt ist). Die Datei bekommt ihren Namen erst, wenn der Befehl UND das
# Schreiben gelungen sind. Scheitert pg_dump, tar oder ein späterer Schritt, bricht das Skript ab; „aufraeumen“
# entfernt dann alle Dateien dieses Laufs – es bleibt keine halbe Sicherung liegen.
DATEIEN=()
sichern() {
  local ziel="$1"; shift
  if [[ "$VERSCHLUESSELN" == 1 ]]; then
    ziel="$ziel.gpg"
    "$@" | gpg --batch --yes --quiet --no-symkey-cache --pinentry-mode loopback \
      --passphrase-file "$KONF/passwort-$NR" --symmetric --cipher-algo AES256 \
      --s2k-mode 3 --s2k-digest-algo SHA512 --s2k-count 65011712 --compress-algo none -o "$ziel.teil"
  else
    "$@" > "$ziel.teil"
  fi
  mv "$ziel.teil" "$ziel"
  DATEIEN+=("$(basename "$ziel")")
}

# Datenbank im Hintergrund, Dokumente gleichzeitig im Vordergrund (zwei getrennte Engpässe: pg_dump im Container,
# Packen und Verschlüsseln hier). Der Hintergrund-Lauf kann DATEIEN nicht ergänzen – der Name wird nach dem Warten
# eingetragen. Scheitert er, bricht „wait“ das Skript ab (set -e) und „aufraeumen“ räumt alles weg.
E=""; [[ "$VERSCHLUESSELN" == 1 ]] && E=".gpg"
sichern "$ZIEL/epm-db_$STAMP.dump" compose exec -T db pg_dump -U epm -d epm -Fc &
DB_PID=$!
if command -v pigz >/dev/null 2>&1; then
  PACKER="pigz -1 -p $(nproc)"
else
  PACKER="gzip -1"
  echo "Hinweis: pigz fehlt (sudo apt install pigz) – Dokumente werden mit gzip auf einem Kern gepackt (langsamer)." >&2
fi
# GNU tar endet mit 1, wenn sich eine Datei während des Lesens ändert (EPM läuft weiter) – das ist kein Abbruchgrund,
# erst ab 2 (schwerer Fehler, auch ein gescheiterter Packer) bricht die Sicherung ab.
dokumente_tar() {
  local rc=0
  tar -C "$B/data" --use-compress-program="$PACKER" -cf - dokumente || rc=$?
  [[ $rc -eq 1 ]] && { echo "Hinweis: Dokumente haben sich während der Sicherung geändert (tar meldet 1) – gesichert ist der gelesene Stand." >&2; rc=0; }
  return "$rc"
}
sichern "$ZIEL/epm-dokumente_$STAMP.tar.gz" dokumente_tar
wait "$DB_PID"
DB_PID=""
DATEIEN=("epm-db_$STAMP.dump$E" "${DATEIEN[@]}")
# Löschliste (Art. 17 DSGVO) getrennt sichern. Sie nennt Patientennummern, Zeitpunkte und den eingetragenen Grund
# der Löschung, keine Namen (die Oberfläche bittet, keine hineinzuschreiben). Bei einer Wiederherstellung bleibt die
# aktuelle Löschliste (data/loeschliste/) unangetastet – das Backend löscht beim Start alle Akten und Dokumente erneut,
# die die Sicherung zurückgebracht hat. Auf einem neuen Server die NEUESTE Löschliste dorthin legen; niemals die
# Löschliste eines anderen Systems einspielen.
if [[ -f "$B/data/loeschliste/loeschliste.jsonl" ]]; then
  sichern "$ZIEL/epm-loeschliste_$STAMP.jsonl" cat "$B/data/loeschliste/loeschliste.jsonl"
fi
(cd "$ZIEL" && sha256sum "${DATEIEN[@]}" > "epm_$STAMP.sha256")

# Angaben zur Sicherung (für die Oberfläche, die Übertragung und das Wiederherstellen; keine Patientendaten)
DATEIEN_JSON="$(cd "$ZIEL" && for d in "${DATEIEN[@]}"; do
  printf '{"name":"%s","groesse":%s,"sha256":"%s"}\n' "$d" "$(stat -c %s "$d")" "$(grep -F "  $d" "epm_$STAMP.sha256" | cut -d' ' -f1)"
done | jq -s .)"
jq -n --arg stempel "$STAMP" --arg zeitpunkt "$(date --iso-8601=seconds)" --arg art "$ART" --arg von "$VON" \
  --argjson verschluesselt "$([[ "$VERSCHLUESSELN" == 1 ]] && echo true || echo false)" \
  --arg nr "$NR" --argjson dateien "$DATEIEN_JSON" --arg version "${EPM_VERSION:-$(grep -s '^EPM_VERSION=' "$B/.env" | cut -d= -f2)}" \
  --argjson dauer "$(( $(date +%s) - BEGINN ))" \
  '{version: 1, stempel: $stempel, zeitpunkt: $zeitpunkt, art: $art, ausgeloest_von: $von, verschluesselt: $verschluesselt,
    verfahren: (if $verschluesselt then "gpg-symmetrisch" else "" end), passwort_nr: (if $nr == "" then null else ($nr | tonumber) end),
    epm_version: $version, dauer_s: $dauer, dateien: $dateien}' > "$ZIEL/epm_$STAMP.json.teil"
mv "$ZIEL/epm_$STAMP.json.teil" "$ZIEL/epm_$STAMP.json"
FERTIG=1   # ab hier ist die Sicherung vollständig (Dateien, Prüfsummen, Angaben)
chmod 0600 "$ZIEL/"epm*"_$STAMP."*

# Ablauf: nur die eigenen Dateien, und alles ab dem Alter von $TAGE Tagen (find rundet das Alter auf ganze Tage ab,
# „-mtime +N“ heißt „älter als N+1 Tage“ – deshalb N = TAGE − 1)
find "$ZIEL" -maxdepth 1 -type f \( -name 'epm-*' -o -name 'epm_*.sha256' -o -name 'epm_*.json' \) -mtime +"$((TAGE - 1))" -delete
if [[ "$VERSCHLUESSELN" == 1 ]]; then
  SCHUTZ="verschlüsselt (Passwort Nr. $NR)"
else
  SCHUTZ="UNVERSCHLÜSSELT – Sicherungs-Passwort unter Administration › Backup festlegen"
fi
echo "Sicherung $STAMP fertig, $SCHUTZ: $(du -sh "$ZIEL" | cut -f1) im Backup-Ordner, Aufbewahrung $TAGE Tage"
