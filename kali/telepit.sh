#!/usr/bin/env bash
# A termosztát-híd telepítése a Kalira (O2B). Percenként olvas; csak a dashboardon megerősített hőfokot állítja be. Újrafuttatható.
# Eltávolítás: sudo systemctl disable --now termosztat.timer; sudo rm /etc/systemd/system/termosztat.*
set -euo pipefail
[ "$(id -u)" -ne 0 ] || { echo "Sima felhasználóként futtasd, ne rootként."; exit 1; }
D="$HOME/termosztat"
SRC="https://raw.githubusercontent.com/kereslek/f27-energy/claude/nifty-feynman-rpt0u4/kali"
[ -x "$D/bin/python" ] || python3 -m venv "$D"
"$D/bin/pip" -q install broadlink==0.19.0
curl -fsSL "$SRC/termosztat.py" -o "$D/termosztat.py"
umask 077
curl -fsSL https://kereslek.github.io/f27-energy/o2b/config.js | "$D/bin/python" -c '
import hashlib, json, os, secrets, sys
from pathlib import Path
p = Path(sys.argv[1]) / "config.json"
js = json.loads(sys.stdin.read().split("=", 1)[1].strip().rstrip(";"))
old = json.loads(p.read_text()) if p.exists() else {}
tok = old.get("token") or secrets.token_hex(32)
p.write_text(json.dumps({"url": js["supabaseUrl"], "key": js["supabaseKey"], "token": tok}))
os.chmod(p, 0o600)
print("\nA Kali azonosítója (LENYOMAT). Ezt a sort másold be a chatbe, nem titok:\n" + hashlib.sha256(tok.encode()).hexdigest() + "\n")
' "$D"
sudo tee /etc/systemd/system/termosztat.service >/dev/null <<EOF
[Unit]
Description=O2B termosztat hid
Wants=network-online.target
After=network-online.target
[Service]
Type=oneshot
User=$USER
ExecStart="$D/bin/python" "$D/termosztat.py"
TimeoutStartSec=90
NoNewPrivileges=yes
EOF
sudo tee /etc/systemd/system/termosztat.timer >/dev/null <<EOF
[Unit]
Description=O2B termosztat percenkent
[Timer]
OnBootSec=2min
OnUnitActiveSec=1min
AccuracySec=5s
[Install]
WantedBy=timers.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable termosztat.timer
sudo systemctl restart termosztat.timer
echo "Kész: percenként fut. Amíg a lenyomat nincs bejegyezve, a naplóban \"ismeretlen kulcs\" látszik, ez rendben van. Napló: journalctl -u termosztat -n 5 --no-pager"
