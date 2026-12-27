#!/usr/bin/env bash
# A termosztát-olvasó telepítése a Kalira (O2B). Csak olvas, a termosztáton semmit nem állít. Újrafuttatható.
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
print("LENYOMAT (ezt másold be a chatbe, ez nem titok):", hashlib.sha256(tok.encode()).hexdigest())
' "$D"
sudo tee /etc/systemd/system/termosztat.service >/dev/null <<EOF
[Unit]
Description=O2B termosztat olvasas (csak olvas)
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
Description=O2B termosztat olvasas 5 percenkent
[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now termosztat.timer
echo "Kész: 5 percenként fut. Napló: journalctl -u termosztat -n 5 --no-pager"
