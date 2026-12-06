#!/usr/bin/env bash
# EPM – Installationspaket für einen neuen Server bauen (Plan „EPM neutral“, Stufe 4)
#
#   werkzeuge/installationspaket.sh               baut die Images (werkzeuge/bauen.sh) und packt alles zusammen
#   werkzeuge/installationspaket.sh epm-2.3.4.tar nimmt eine schon gebaute Image-Datei
#
# Ergebnis: epm-installation-X.Y.Z.tar.gz mit installieren.sh, rollout/, Images und Prüfsummen. Auf dem Server:
#   scp epm-installation-X.Y.Z.tar.gz admin@server:   →   tar xzf … && cd epm-installation-X.Y.Z && sudo ./installieren.sh
set -euo pipefail
cd "$(dirname "$0")/.."
TAR="${1:-}"
if [[ -z "$TAR" ]]; then
  werkzeuge/bauen.sh
  TAR="epm-$(werkzeuge/version.sh).tar"
fi
[[ -f "$TAR" ]] || { echo "Image-Datei $TAR nicht gefunden."; exit 1; }
VERSION="$(basename "$TAR" .tar)"; VERSION="${VERSION#epm-}"
ZIEL="epm-installation-$VERSION"
ARBEIT="$(mktemp -d)"; trap 'rm -rf "$ARBEIT"' EXIT
mkdir -p "$ARBEIT/$ZIEL"
cp -r rollout "$ARBEIT/$ZIEL/rollout"
find "$ARBEIT/$ZIEL/rollout" -name __pycache__ -prune -exec rm -rf {} +
rm -f "$ARBEIT/$ZIEL/rollout/epm.conf"          # eigene Einstellungen der Test-VM gehören nicht ins Paket
mv "$ARBEIT/$ZIEL/rollout/installieren.sh" "$ARBEIT/$ZIEL/installieren.sh"
ln -s ../installieren.sh "$ARBEIT/$ZIEL/rollout/installieren.sh"
cp "$TAR" "$ARBEIT/$ZIEL/epm-$VERSION.tar"
cat > "$ARBEIT/$ZIEL/LIESMICH.txt" <<TEXT
EPM $VERSION – Installation auf einem neuen Ubuntu Server

1. Diese Datei auf den Server kopieren und auspacken:
     tar xzf epm-installation-$VERSION.tar.gz && cd epm-installation-$VERSION
2. Installieren (fragt nach Netzwerkkarte/IP, erlaubtem Netz und Namen im Browser):
     sudo ./installieren.sh
3. Die angezeigte Adresse im Browser öffnen, den Einrichtungscode eingeben und dem Assistenten folgen.

Neuer Einrichtungscode: sudo epm-einrichtung code
TEXT
(cd "$ARBEIT/$ZIEL" && sha256sum "epm-$VERSION.tar" > SHA256SUMS)
tar -C "$ARBEIT" -czf "$ZIEL.tar.gz" "$ZIEL"
echo "Fertig: $PWD/$ZIEL.tar.gz"
