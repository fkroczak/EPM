#!/usr/bin/env bash
# EPM – Installation auf einem frischen Ubuntu Server (Plan „EPM neutral“, Stufe 4)
#
# Liegt ganz oben im Installationspaket (werkzeuge/installationspaket.sh). Auf dem Server:
#
#   tar xzf epm-installation-X.Y.Z.tar.gz && cd epm-installation-X.Y.Z
#   sudo ./installieren.sh
#
# Das Skript fragt nur drei Dinge – Netzwerkkarte bzw. IP, erlaubtes Netz, Name im Browser – und erledigt den Rest:
# Basis (01), Docker (02), Projekt, Zertifikat, Sicherung, Systemagent (04), EPM starten (05), Härtung (03, nur wenn
# schon ein SSH-Schlüssel hinterlegt ist). Danach stehen Adresse und Einrichtungscode auf dem Bildschirm; alles Weitere
# (Firmierung, Design, Vorlagen, Funktionen, Sicherung, Updates, KI, Benutzer) passiert im Browser.
#
#   sudo ./installieren.sh --unbeaufsichtigt --ip 192.168.1.20 [--karte eth0] [--netz 192.168.1.0/24] [--name epm.praxis.lan]
#   ./installieren.sh --probelauf          nur anzeigen, was geschähe (ohne root, ändert nichts)
#
# Mehrfach ausführbar: Nach einem Abbruch die Ursache beheben und erneut starten – erledigte Schritte schaden nicht.
# Einen neuen Einrichtungscode gibt es jederzeit mit  sudo epm-einrichtung code
set -euo pipefail
HIER="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
PROBE=0; LEISE=0; KARTE=""; IP=""; NETZ=""; WEBNAME=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --probelauf) PROBE=1 ;;
    --unbeaufsichtigt) LEISE=1 ;;
    --karte) KARTE="${2:?}"; shift ;;
    --ip) IP="${2:?}"; shift ;;
    --netz) NETZ="${2:?}"; shift ;;
    --name) WEBNAME="${2:?}"; shift ;;
    -h|--hilfe) sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unbekannte Angabe: $1 (siehe --hilfe)"; exit 2 ;;
  esac
  shift
done
[[ $PROBE -eq 1 || $EUID -eq 0 ]] || { echo "Bitte mit sudo ausführen: sudo ./installieren.sh"; exit 1; }

SCHRITT="Start"
schritt() { SCHRITT="$*"; echo; echo "==> $*"; }
trap 'echo; echo "ABBRUCH bei „$SCHRITT“ (Zeile $LINENO). Ursache beheben und  sudo ./installieren.sh  erneut starten."' ERR
tu() { echo "   \$ $*"; if [[ $PROBE -eq 1 ]]; then return 0; fi; "$@"; }
frage() {  # frage "Text" Standard → Antwort (unbeaufsichtigt: Standard)
  local antwort=""
  if [[ $LEISE -eq 1 || $PROBE -eq 1 ]]; then echo "$2"; return; fi
  read -r -p "$1 [$2]: " antwort </dev/tty
  echo "${antwort:-$2}"
}
gueltige_ip() { [[ "$1" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; }

# ---------------------------------------------------------------- Paket prüfen
schritt "Installationspaket prüfen"
TAR="$(ls "$HIER"/epm-[0-9]*.tar 2>/dev/null | sort -V | tail -1 || true)"
[[ -n "$TAR" ]] || { echo "Im Paket fehlt die Datei epm-X.Y.Z.tar (Images)."; exit 1; }
[[ -x "$HIER/rollout/01-basis.sh" ]] || { echo "Im Paket fehlt der Ordner rollout/."; exit 1; }
if [[ -f "$HIER/SHA256SUMS" ]]; then
  (cd "$HIER" && sha256sum --quiet -c SHA256SUMS) || { echo "Prüfsummen stimmen nicht – Datei beim Hochladen beschädigt?"; exit 1; }
  echo "   Prüfsummen in Ordnung"
fi
echo "   Images: $(basename "$TAR")"
. /etc/os-release 2>/dev/null || true
[[ "${ID:-}" == "ubuntu" ]] || echo "   Hinweis: getestet mit Ubuntu Server, hier läuft „${PRETTY_NAME:-unbekannt}“."

# ---------------------------------------------------------------- drei Fragen
schritt "Netzwerk"
STANDARD_KARTE="$(ip -o route get 1.1.1.1 2>/dev/null | sed -n 's/.* dev \([^ ]*\).*/\1/p' || true)"
[[ -n "$STANDARD_KARTE" ]] || STANDARD_KARTE="$(ip -o -4 addr show scope global | awk '{print $2; exit}')"
if [[ $LEISE -eq 0 && $PROBE -eq 0 && -z "$KARTE$IP" ]]; then
  echo "   Netzwerkkarten mit IPv4-Adresse:"
  ip -o -4 addr show scope global | awk '{printf "     %-12s %s\n", $2, $4}'
fi
KARTE="${KARTE:-$(frage "   Netzwerkkarte, über die EPM erreichbar sein soll" "$STANDARD_KARTE")}"
STANDARD_IP="$(ip -o -4 addr show dev "$KARTE" scope global 2>/dev/null | awk '{print $4; exit}')"
STANDARD_NETZ="$(ip -o -4 route show dev "$KARTE" proto kernel 2>/dev/null | awk '{print $1; exit}')"
IP="${IP:-$(frage "   IP-Adresse dieser Karte" "${STANDARD_IP%/*}")}"
gueltige_ip "$IP" || { echo "„$IP“ ist keine IPv4-Adresse."; exit 1; }
NETZ="${NETZ:-$(frage "   Von wo darf EPM erreicht werden (Netz, z. B. Praxis-LAN oder VPN)" "${STANDARD_NETZ:-$IP/32}")}"
[[ "$NETZ" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}$ ]] || { echo "„$NETZ“ ist kein Netz wie 192.168.1.0/24."; exit 1; }
WEBNAME="${WEBNAME:-$(frage "   Name im Browser (für Passkeys; im Router/DNS auf $IP zeigen lassen)" "epm.praxis.lan")}"
[[ "$WEBNAME" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] || { echo "„$WEBNAME“ ist kein gültiger Name."; exit 1; }
ADMIN_USER="${SUDO_USER:-$(logname 2>/dev/null || echo root)}"
[[ "$ADMIN_USER" != root ]] || ADMIN_USER="$(frage "   Linux-Benutzer für SSH" "epmadmin")"
echo "   Karte $KARTE · IP $IP · erlaubt aus $NETZ · Name $WEBNAME · SSH-Benutzer $ADMIN_USER"

# ---------------------------------------------------------------- epm.conf
schritt "Einstellungen schreiben (/etc/epm/epm.conf)"
if [[ -f /etc/epm/epm.conf ]]; then
  echo "   /etc/epm/epm.conf ist schon da – bleibt unverändert (eigene Anpassungen gehen vor)."
else
  tu install -d -m 0755 /etc/epm
  if [[ $PROBE -eq 0 ]]; then
    sed -E \
      -e "s|^EPM_HOSTNAME=.*|EPM_HOSTNAME=\"epm\"|" \
      -e "s|^EPM_ADMIN_USER=.*|EPM_ADMIN_USER=\"$ADMIN_USER\"|" \
      -e "s|^EPM_MGMT_IF=.*|EPM_MGMT_IF=\"$KARTE\"|" \
      -e "s|^EPM_MGMT_IP=.*|EPM_MGMT_IP=\"$IP\"|" \
      -e "s|^EPM_MGMT_NET=.*|EPM_MGMT_NET=\"$NETZ\"|" \
      -e "s|^EPM_WEB_NAME=.*|EPM_WEB_NAME=\"$WEBNAME\"|" \
      -e "s|^EPM_UPDATE_QUELLE=.*|EPM_UPDATE_QUELLE=\"paket\"|" \
      "$HIER/rollout/epm.conf.beispiel" > /etc/epm/epm.conf
    echo "# installiert mit installieren.sh am $(date +%F)" >> /etc/epm/epm.conf
    chmod 0644 /etc/epm/epm.conf
  fi
fi
# Die Docker-Netze dürfen sich nicht mit dem erlaubten Netz überschneiden (02-docker.sh): 10.231.x ist selten belegt
[[ "$NETZ" != 10.231.* ]] || echo "   WARNUNG: $NETZ überschneidet sich mit den Docker-Netzen – EPM_DOCKER_BIP/POOL in /etc/epm/epm.conf ändern."

# ---------------------------------------------------------------- Rollout
cd "$HIER/rollout"
schritt "Basis: Updates, Zeitzone, automatische Sicherheitsupdates (01)";  tu ./01-basis.sh
schritt "Docker (02)";                                                     tu ./02-docker.sh
schritt "Projekt, Zertifikat, Sicherung, Systemagent (04)";               tu ./04-projekt.sh
schritt "EPM starten (05)";                                               tu env EPM_NEUINSTALLATION=1 ./05-backend.sh "$TAR"

schritt "Härtung: SSH, Firewall, Fail2ban (03)"
ADMIN_HOME="$(getent passwd "$ADMIN_USER" | cut -d: -f6 || true)"
if [[ -n "$ADMIN_HOME" && -s "$ADMIN_HOME/.ssh/authorized_keys" ]]; then
  tu ./03-security.sh
  HAERTUNG="erledigt"
else
  echo "   Übersprungen: Für $ADMIN_USER ist noch kein SSH-Schlüssel hinterlegt (sonst sperrte die Härtung dich aus)."
  echo "   Später:  ssh-copy-id $ADMIN_USER@$IP  am PC, dann  sudo $HIER/rollout/03-security.sh"
  HAERTUNG="offen"
fi

# ---------------------------------------------------------------- Einrichtungsassistent
schritt "Einrichtungsassistent starten"
AUSGABE=""
if [[ $PROBE -eq 0 ]]; then
  AUSGABE="$(/usr/local/sbin/epm-einrichtung starten)"
else
  echo "   \$ epm-einrichtung starten"
fi

trap - ERR
echo
echo "=================================================================================================="
echo " EPM ist installiert."
echo
echo "$AUSGABE" | sed 's/^/ /'
echo
echo " Auch über die IP erreichbar:  https://$IP/einrichtung"
echo " Der Browser warnt beim ersten Aufruf vor dem Zertifikat (eigene Zertifizierungsstelle). Das Stammzertifikat"
echo " gibt es auf der Anmeldeseite unter „Dieses Gerät einrichten“."
[[ "$HAERTUNG" == offen ]] && echo " Noch offen: Härtung (SSH-Schlüssel hinterlegen, dann rollout/03-security.sh)."
echo " Neuer Einrichtungscode:  sudo epm-einrichtung code"
echo "=================================================================================================="
