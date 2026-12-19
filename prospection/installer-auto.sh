#!/bin/bash
# Lance la prospection automatiquement du lundi au vendredi à 9 h 30 sur ce Mac
# (recherche + relances + nouveaux emails, plafonné par config.js).
# Désinstaller : bash prospection/installer-auto.sh --retirer
set -e
LABEL=com.malty.prospection
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
DATA="$HOME/Documents/MALTY - docs internes/prospection"
NODE="$(command -v node)"
if [ "$1" = "--retirer" ]; then launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true; rm -f "$PLIST"; echo "Automatisation retirée."; exit 0; fi
[ -f "$DATA/.env" ] || { echo "Il manque $DATA/.env avec BREVO_SMTP_LOGIN et BREVO_SMTP_KEY"; exit 1; }
mkdir -p "$DATA"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$DIR/prospection/prospect.js</string><string>auto</string></array>
  <key>StartCalendarInterval</key><array>
    <dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>30</integer></dict>
    <dict><key>Weekday</key><integer>2</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>30</integer></dict>
    <dict><key>Weekday</key><integer>3</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>30</integer></dict>
    <dict><key>Weekday</key><integer>4</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>30</integer></dict>
    <dict><key>Weekday</key><integer>5</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>30</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$DATA/journal.log</string>
  <key>StandardErrorPath</key><string>$DATA/journal.log</string>
</dict></plist>
PL
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Automatisation installée : du lundi au vendredi à 9 h 30. Journal : $DATA/journal.log"
