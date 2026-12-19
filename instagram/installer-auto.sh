#!/bin/bash
# Publie automatiquement le post Instagram du jour, tous les jours à 12 h sur ce Mac
# (si le Mac dort à 12 h, la publication part à son réveil).
# Désinstaller : bash instagram/installer-auto.sh --retirer
set -e
LABEL=com.malty.instagram
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
DATA="$HOME/Documents/MALTY - docs internes/instagram"
NODE="$(command -v node)"
if [ "$1" = "--retirer" ]; then launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true; rm -f "$PLIST"; echo "Automatisation Instagram retirée."; exit 0; fi
grep -q "INSTAGRAM_TOKEN=." "$DATA/.env" 2>/dev/null || { echo "Il manque INSTAGRAM_TOKEN dans $DATA/.env"; exit 1; }
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$DIR/instagram/instagram.js</string><string>publier</string></array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>12</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardOutPath</key><string>$DATA/journal.log</string>
  <key>StandardErrorPath</key><string>$DATA/journal.log</string>
</dict></plist>
PL
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Automatisation Instagram installée : tous les jours à 12 h. Journal : $DATA/journal.log"
