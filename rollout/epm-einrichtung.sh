#!/usr/bin/env bash
# EPM – Einrichtungsassistent auf der Konsole (Plan „EPM neutral“)
#
#   sudo epm-einrichtung code      neuer Einrichtungscode (der alte wird ungültig), z. B. wenn 24 Stunden um sind
#   sudo epm-einrichtung status    Stand des Assistenten
#   sudo epm-einrichtung starten   nur auf einem neuen Server (ruft installieren.sh auf)
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo ausführen: sudo epm-einrichtung ${1:-code}"; exit 1; }
source /etc/epm/epm.conf
AKTION="${1:-code}"
case "$AKTION" in
  code|starten) EXTRA=(--adresse "https://$EPM_WEB_NAME") ;;
  status) EXTRA=() ;;
  -h|--hilfe) sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) echo "Unbekannt: $AKTION (code, status, starten)"; exit 2 ;;
esac
cd "$EPM_BASE"
exec docker compose exec -T backend python manage.py epm_einrichtung "$AKTION" "${EXTRA[@]}"
