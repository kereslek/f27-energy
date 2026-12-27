#!/usr/bin/env bash
# A termosztát-híd telepítése a Kalira (O2B). Folyamatosan fut; csak a dashboardon megerősített hőfokot állítja be. Újrafuttatható.
# Eltávolítás: sudo systemctl disable --now termosztat; sudo rm /etc/systemd/system/termosztat.*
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
# a régi, percenkénti időzítő helyett folyamatosan futó szolgáltatás
sudo systemctl disable --now termosztat.timer 2>/dev/null || true
sudo tee /etc/systemd/system/termosztat.service >/dev/null <<EOF
[Unit]
Description=O2B termosztat hid
Wants=network-online.target
After=network-online.target
StartLimitIntervalSec=0
[Service]
User=$USER
ExecStart="$D/bin/python" "$D/termosztat.py"
Restart=always
RestartSec=10
NoNewPrivileges=yes
MemoryMax=200M
[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable termosztat.service
sudo systemctl restart termosztat.service
sleep 12
systemctl is-active --quiet termosztat.service && echo "Kész, fut:" || echo "HIBA, nem fut:"
journalctl -u termosztat -n 4 --no-pager -o cat
