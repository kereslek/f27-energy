#!/bin/bash
# Wi-Fi-őr a Kalira: ha az USB-s Wi-Fi-adapter lefagy (mt76x2u, "vendor request failed: -110"), a szoftveres
# újracsatlakozás nem segít, magát az adaptert kell újraindítani. Ez kb. 2 perc hálózat nélkül megteszi.
#   telepítés:  sudo bash wifi-or.sh telepit      próba (kb. fél perc kiesés):  sudo systemctl kill -s USR1 wifi-or
#   napló:      journalctl -t wifi-or             leszedés:  sudo bash wifi-or.sh torol
# Csak a Wi-Fi-adaptert indítja újra: a gépet, az USB-vezérlőt és a mentés lemezét soha.
SYS=${SYS:-/sys/bus/usb/devices} VID=${VID:-0e8d} PID=${PID:-7612} DRV=${DRV:-mt76x2u} STEP=${STEP:-30} FAILS=${FAILS:-4}
say() { logger -t wifi-or -- "$*"; }

adapter() { local d; for d in "$SYS"/*; do [ "$(cat "$d/idVendor" 2>/dev/null)" = "$VID" ] && [ "$(cat "$d/idProduct" 2>/dev/null)" = "$PID" ] && { echo "$d"; return 0; }; done; return 1; }

online() {   # él-e az út a routerig, bármelyik hálózaton (kábelen is); a router címét megjegyzi
  local g; g=$(ip -4 route show default | awk '{for(i=1;i<NF;i++) if($i=="via"){print $(i+1); exit}}'); [ -n "$g" ] && GW=$g
  [ -n "$GW" ] && ping -c 2 -W 3 -q "$GW" >/dev/null 2>&1
}

revive() {
  local d; d=$(adapter) || { say "az adapter nem látszik az USB-n: ki kell húzni és visszadugni"; return 1; }
  say "az adapter újraindítása ($(basename "$d"))"
  echo 0 > "$d/authorized"; sleep "${PAUSE:-3}"; modprobe -r "$DRV"; sleep "${PAUSE:-3}"; echo 1 > "$d/authorized"
  python3 - "$d" <<'P' || say "az USB-reset nem sikerült"
import fcntl, os, sys
n = [int(open(f"{sys.argv[1]}/{k}").read()) for k in ("busnum", "devnum")]
f = os.open("/dev/bus/usb/%03d/%03d" % tuple(n), os.O_WRONLY); fcntl.ioctl(f, 0x5514, 0); os.close(f)   # USBDEVFS_RESET
P
  modprobe "$DRV"
}

run() {
  local bad=0 tries=0 next=$FAILS GW=""
  trap 'say "próba, a tulaj kérte"; revive' USR1
  say "elindult"
  while :; do
    if online; then
      [ "$tries" -gt 0 ] && say "helyreállt, $tries újraindítás után"
      bad=0 tries=0 next=$FAILS
    else
      bad=$((bad + 1))
      if [ -n "$GW" ] && [ "$bad" -ge "$next" ]; then     # 2 perc után, aztán 3 percenként kétszer, végül 15 percenként
        tries=$((tries + 1)); say "nincs hálózat, $tries. próbálkozás"; revive
        next=$((bad + (tries < 3 ? 6 : 30)))
      fi
    fi
    sleep "$STEP" & wait $!
  done
}

case "$1" in
  telepit)
    [ "$(id -u)" = 0 ] || { echo "sudo kell hozzá"; exit 1; }
    adapter >/dev/null || { echo "HIBA: nem látom a Wi-Fi-adaptert ($VID:$PID)"; exit 1; }
    install -m 755 "$0" /usr/local/sbin/wifi-or
    nmcli -t -f NAME,TYPE con show --active | awk -F: '$2=="802-11-wireless"{print $1}' | while read -r c; do
      nmcli con modify "$c" connection.autoconnect-retries 0 802-11-wireless.powersave 2; done
    printf '%s\n' '[Unit]' 'Description=Wi-Fi-or: a lefagyott USB-s adapter ujrainditasa' 'After=NetworkManager.service' 'StartLimitIntervalSec=0' \
      '[Service]' 'ExecStart=/usr/local/sbin/wifi-or run' 'Restart=always' 'RestartSec=10' '[Install]' 'WantedBy=multi-user.target' > /etc/systemd/system/wifi-or.service
    systemctl daemon-reload; systemctl enable -q wifi-or; systemctl restart wifi-or; sleep 2
    systemctl is-active -q wifi-or && echo "Kész, a Wi-Fi-őr fut." || { echo "HIBA, nem indult el:"; journalctl -u wifi-or -n 10 --no-pager; } ;;
  torol) systemctl disable --now wifi-or; rm -f /etc/systemd/system/wifi-or.service /usr/local/sbin/wifi-or; systemctl daemon-reload; echo "Leszedve." ;;
  run) run ;;
  *) echo "használat: sudo bash $0 telepit | torol" ;;
esac
