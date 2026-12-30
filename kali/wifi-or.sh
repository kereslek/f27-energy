#!/bin/bash
# Wi-Fi-őr a Kalira (Alfa AWUS036ACM, MT7612U, mt76x2u meghajtó). Ha az adapter terhelés alatt lefagy ("vendor request
# ... failed:-110"), az újracsatlakozás nem segít, magát az adaptert kell újraindítani. 2. változat (2026.12.30):
#   - a lefagyást a kernel naplójából is felismeri (kb. fél perc), nem csak abból, hogy nincs hálózat;
#   - egyetlen parancsra sem vár a végtelenségig: lefagyott meghajtónál a hálózati parancsok is beragadhatnak.
#   telepítés:  sudo bash wifi-or.sh telepit      próba (kb. fél perc kiesés):  sudo systemctl kill --kill-whom=main -s USR1 wifi-or
#   napló:      journalctl -t wifi-or             leszedés:  sudo bash wifi-or.sh torol
# Csak a Wi-Fi-adaptert indítja újra: a gépet, az USB-vezérlőt és a mentés lemezét soha.
SYS=${SYS:-/sys/bus/usb/devices} VID=${VID:-0e8d} PID=${PID:-7612} DRV=${DRV:-mt76x2u} STEP=${STEP:-15} FAILS=${FAILS:-6}
RUN=${RUN:-/run/wifi-or} INET=${INET:-1.1.1.1 8.8.8.8} PAUSE=${PAUSE:-3} SETTLE=${SETTLE:-60}
say() { logger -t wifi-or -- "$*"; }

lim() {   # lim <mp> <parancs…>: legfeljebb ennyi ideig vár; a beragadt (meg nem ölhető) folyamatot otthagyja, 124-gyel tér vissza
  local n=$(($1 * 5)) p; shift; "$@" & p=$!
  while kill -0 "$p" 2>/dev/null; do [ $((n--)) -le 0 ] && { kill -9 "$p" 2>/dev/null; disown "$p" 2>/dev/null; return 124; }; sleep 0.2; done
  wait "$p"
}

adapter() { local d; for d in "$SYS"/*; do [ "$(cat "$d/idVendor" 2>/dev/null)" = "$VID" ] && [ "$(cat "$d/idProduct" 2>/dev/null)" = "$PID" ] && { echo "$d"; return 0; }; done; return 1; }

route() { ip -4 route show default > "$RUN/route" 2>/dev/null; }
png() { ping -c 2 -W 2 -q "$1" >/dev/null 2>&1; }
klog() { journalctl -k -q --no-pager --since "-40s" > "$RUN/klog" 2>/dev/null; }

state() {   # fagyott: a meghajtó hibázik | halozat: a router sem érhető el | internet: csak az internet nem | jo
  : > "$RUN/klog"; lim 8 klog
  [ "$(grep -cE "$DRV.*(vendor request.*failed|mcu_wait_resp failed)" "$RUN/klog")" -ge 3 ] && { S=fagyott; return; }
  : > "$RUN/route"; lim 5 route
  local g i; g=$(awk '{for(i=1;i<NF;i++) if($i=="via"){print $(i+1); exit}}' "$RUN/route"); [ -n "$g" ] && GW=$g
  { [ -n "$g" ] && lim 8 png "$g"; } || { S=halozat; return; }
  for i in $INET; do lim 8 png "$i" && { S=jo; return; }; done
  S=internet
}

steps() {   # az adapter teljes újraindítása: leválasztás, meghajtó ki, vissza, USB-reset, meghajtó be
  local d=$1
  echo 0 > "$d/authorized"; sleep "$PAUSE"; modprobe -r "$DRV"; sleep "$PAUSE"
  echo 1 > "$d/authorized"; [ -e "$d/power/control" ] && echo on > "$d/power/control"
  python3 - "$d" <<'P'
import fcntl, os, sys
n = [int(open(f"{sys.argv[1]}/{k}").read()) for k in ("busnum", "devnum")]
f = os.open("/dev/bus/usb/%03d/%03d" % tuple(n), os.O_WRONLY); fcntl.ioctl(f, 0x5514, 0); os.close(f)   # USBDEVFS_RESET
P
  modprobe "$DRV"
}
revive() {
  local d r; d=$(adapter) || { say "az adapter nem látszik az USB-n: ki kell húzni és visszadugni"; return 1; }
  say "az adapter újraindítása ($(basename "$d"))"
  lim 90 steps "$d"; r=$?
  [ "$r" = 124 ] && say "az újraindítás 90 mp alatt nem lett kész, beragadt" || say "az újraindítás lefutott ($r)"
}
reconnect() { say "van router, de nincs internet: újracsatlakozás"; lim 40 nmcli dev disconnect wlan0; lim 60 nmcli dev connect wlan0; }

run() {
  local bad=0 tries=0 next=0 S="" GW="" T0 pr=0
  mkdir -p "$RUN"; trap 'pr=1' USR1
  say "elindult (2. változat)"
  while :; do
    [ "$pr" = 1 ] && { pr=0; say "próba, a tulaj kérte"; revive; sleep "$SETTLE"; state; say "a próba után: $S"; }
    state
    if [ "$S" = jo ]; then
      [ "$tries" -gt 0 ] && say "helyreállt, $tries próbálkozás után"
      bad=0 tries=0 next=0
    else
      bad=$((bad + 1)); [ "$bad" = 1 ] && say "hiba: $S"
      # fagyásnál azonnal, különben kb. 1,5 perc után; két gyors újra után 10 percenként
      if [ "$SECONDS" -ge "$next" ] && { [ "$S" = fagyott ] || [ "$bad" -ge "$FAILS" ]; }; then
        tries=$((tries + 1)); say "$tries. próbálkozás ($S)"
        [ "$S" = internet ] && reconnect || revive
        [ "$tries" -lt 3 ] && next=$((SECONDS + SETTLE)) || next=$((SECONDS + SETTLE * 10))
      fi
    fi
    sleep "$STEP" & wait $!
  done
}

case "$1" in
  telepit)
    [ "$(id -u)" = 0 ] || { echo "sudo kell hozzá"; exit 1; }
    d=$(adapter) || { echo "HIBA: nem látom a Wi-Fi-adaptert ($VID:$PID)"; exit 1; }
    install -m 755 "$0" /usr/local/sbin/wifi-or
    # a meghajtó egyszerűbb USB-átviteli módja (scatter-gather nélkül), és az adapter ne menjen USB-alvásba
    echo "options mt76_usb disable_usb_sg=1" > /etc/modprobe.d/wifi-or.conf
    [ -e /sys/module/mt76_usb/parameters/disable_usb_sg ] && echo 1 > /sys/module/mt76_usb/parameters/disable_usb_sg
    [ -e "$d/power/control" ] && echo on > "$d/power/control"
    nmcli -t -f NAME,TYPE con show --active | awk -F: '$2=="802-11-wireless"{print $1}' | while read -r c; do
      nmcli con modify "$c" connection.autoconnect-retries 0 802-11-wireless.powersave 2; done
    printf '%s\n' '[Unit]' 'Description=Wi-Fi-or: a lefagyott USB-s adapter ujrainditasa' 'After=NetworkManager.service' 'StartLimitIntervalSec=0' \
      '[Service]' 'ExecStart=/usr/local/sbin/wifi-or run' 'Restart=always' 'RestartSec=10' 'TimeoutStopSec=5' '[Install]' 'WantedBy=multi-user.target' > /etc/systemd/system/wifi-or.service
    systemctl daemon-reload; systemctl enable -q wifi-or; systemctl restart wifi-or; sleep 2
    systemctl is-active -q wifi-or && echo "Kész, a Wi-Fi-őr 2. változata fut." || { echo "HIBA, nem indult el:"; journalctl -u wifi-or -n 10 --no-pager; } ;;
  torol) systemctl disable --now wifi-or; rm -f /etc/systemd/system/wifi-or.service /etc/modprobe.d/wifi-or.conf /usr/local/sbin/wifi-or; systemctl daemon-reload; echo "Leszedve." ;;
  run) run ;;
  *) echo "használat: sudo bash $0 telepit | torol" ;;
esac
