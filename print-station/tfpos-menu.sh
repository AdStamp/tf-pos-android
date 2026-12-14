#!/bin/bash
# เมนูดูแล TF-POS Print Station — พิมพ์ `tfpos` ในหน้าต่างคำสั่งของ Pi แล้วเลือกเลข
# ไม่ต้องจำคำสั่ง linux เอง
DIR="$HOME/print-station"
REPO="$HOME/tf-pos-android"
SVC=tfpos-print

pause() { echo; read -rp "กด Enter เพื่อกลับเมนู..." _; }

has_screen() { [ -n "$DISPLAY" ] || [ -n "$WAYLAND_DISPLAY" ]; }

show_status() {
  if systemctl is-active --quiet "$SVC"; then
    echo "✅ โปรแกรมพิมพ์ทำงานอยู่"
  else
    echo "❌ โปรแกรมพิมพ์ไม่ทำงาน — ลองข้อ 3 (รีสตาร์ท)"
  fi
  echo "Store ID: $(grep -o '"storeId"[^,}]*' "$DIR/config.json" 2>/dev/null | sed 's/.*: *"\(.*\)"/\1/')"
  echo "IP ของ Pi: $(hostname -I | awk '{print $1}')"
  echo "นาฬิกา: $(date '+%d/%m/%Y %H:%M') (ตรงกับเน็ตแล้ว: $(timedatectl show -p NTPSynchronized --value 2>/dev/null))"
  echo
  echo "--- 10 บรรทัดล่าสุด ---"
  journalctl -u "$SVC" -n 10 --no-pager -o cat
}

printer_ips() {
  # IP เครื่องพิมพ์ที่ Pi เคยส่งงานใน 7 วันล่าสุด (เครื่องพิมพ์ตั้งไว้ในเว็บ Pi ไม่รู้ล่วงหน้า)
  journalctl -u "$SVC" --since "7 days ago" -o cat 2>/dev/null | grep -oE '(→|ส่งไม่ได้) [0-9]+\.[0-9]+\.[0-9]+\.[0-9]+' | awk '{print $2}' | sort -u
}

health_check() {
  echo "===== เช็คสุขภาพเครื่อง ====="
  ok() { echo "✅ $1"; }; bad() { echo "❌ $1"; }
  systemctl is-active --quiet "$SVC" && ok "โปรแกรมพิมพ์ทำงานอยู่" || bad "โปรแกรมพิมพ์ไม่ทำงาน → ข้อ 3"
  curl -s -o /dev/null -m 8 https://tf-pos.web.app && ok "ต่อเน็ตได้" || bad "ต่อเน็ตไม่ได้ → เช็ค router / สาย LAN"
  [ "$(timedatectl show -p NTPSynchronized --value 2>/dev/null)" = "yes" ] && ok "นาฬิกาตรง" || bad "นาฬิกายังไม่ตรง (มักเพราะเน็ต)"
  if command -v vcgencmd >/dev/null; then
    t=$(vcgencmd measure_temp | grep -oE '[0-9]+\.[0-9]+'); t=${t%.*}
    [ "${t:-0}" -lt 75 ] && ok "อุณหภูมิ ${t}°C" || bad "ร้อนเกิน ${t}°C → ย้ายที่ให้อากาศถ่ายเท / เช็คพัดลม"
    th=$(vcgencmd get_throttled | cut -d= -f2)
    [ "$th" = "0x0" ] && ok "ไฟเลี้ยงปกติ" || bad "ไฟเลี้ยงเคยตก ($th) → เปลี่ยนอะแดปเตอร์ของแท้"
  fi
  disk=$(df --output=pcent / | tail -1 | tr -dc 0-9)
  [ "${disk:-0}" -lt 85 ] && ok "พื้นที่การ์ดใช้ไป ${disk}%" || bad "การ์ดใกล้เต็ม ${disk}% → sudo journalctl --vacuum-size=100M"
  mem=$(free -m | awk '/Mem:/{print $7}')
  [ "${mem:-0}" -gt 300 ] && ok "แรมว่าง ${mem}MB" || bad "แรมเหลือน้อย ${mem}MB → ข้อ 3 หรือ 8"
  ips=$(printer_ips)
  if [ -z "$ips" ]; then
    echo "➖ ยังไม่มีประวัติส่งงานใน 7 วัน เลยไม่รู้ IP เครื่องพิมพ์ (ใช้ข้อ 6 ใส่ IP เอง)"
  else
    for ip in $ips; do
      nc -z -w 6 "$ip" 9100 2>/dev/null && ok "ต่อถึงเครื่องพิมพ์ $ip" || bad "ต่อไม่ถึงเครื่องพิมพ์ $ip → เปิดเครื่อง / เช็คสาย / IP เปลี่ยน"
    done
  fi
  echo
  echo "งานพิมพ์ที่ส่งไม่ได้วันนี้: $(journalctl -u "$SVC" --since today -o cat 2>/dev/null | grep -c 'ครั้งที่ 3 —')"
  echo "หลุด login วันนี้: $(journalctl -u "$SVC" --since today -o cat 2>/dev/null | grep -c 'หลุดจากหน้า Cashier')"
}

reset_login() {
  if ! has_screen; then
    echo "⚠️ ข้อนี้ต้องเห็นหน้าจอ Pi"
    echo "เปิด connect.raspberrypi.com → Screen sharing → เปิดโปรแกรม Terminal บนจอ Pi แล้วพิมพ์ tfpos อีกครั้ง"
    return
  fi
  read -rp "ลบ login เดิมทั้งหมดแล้ว login ใหม่? พิมพ์ yes เพื่อยืนยัน: " a
  [ "$a" = "yes" ] || { echo "ยกเลิก"; return; }
  sudo systemctl stop "$SVC"
  rm -rf "$DIR/profile"
  relogin
}

update_os() {
  echo "อัปเดตระบบ Pi ใช้เวลานาน และอาจต้องรีสตาร์ทเครื่อง — ทำหลังร้านปิดเท่านั้น"
  read -rp "เริ่มเลย? พิมพ์ yes เพื่อยืนยัน: " a
  [ "$a" = "yes" ] || { echo "ยกเลิก"; return; }
  sudo apt update && sudo apt full-upgrade -y && echo "✅ อัปเดตระบบเสร็จ — แนะนำข้อ 8 (รีสตาร์ท Pi)"
}

relogin() {
  if ! has_screen; then
    echo "⚠️ ข้อนี้ต้องเห็นหน้าจอ Pi"
    echo "เปิด connect.raspberrypi.com → Screen sharing → เปิดโปรแกรม Terminal บนจอ Pi แล้วพิมพ์ tfpos อีกครั้ง"
    return
  fi
  sudo systemctl stop "$SVC"
  echo "หน้าต่าง Chromium จะเปิดขึ้น → login ร้านจนเข้าหน้า Cashier ได้ แล้วปิดหน้าต่าง"
  (cd "$DIR" && node print-station.js setup)
  sudo systemctl restart "$SVC"
  echo "✅ เริ่มโปรแกรมพิมพ์ใหม่แล้ว"
}

change_store() {
  read -rp "Store ID ใหม่ (เว้นว่าง = ยกเลิก): " sid
  [ -z "$sid" ] && return
  node -e '
    const fs=require("fs"); const f=process.argv[1];
    const c=JSON.parse(fs.readFileSync(f,"utf8")); c.storeId=process.argv[2];
    fs.writeFileSync(f, JSON.stringify(c,null,2)+"\n");' "$DIR/config.json" "$sid" || { echo "❌ แก้ไฟล์ไม่ได้"; return; }
  sudo systemctl restart "$SVC"
  echo "✅ เปลี่ยนเป็น $sid แล้ว — ถ้าเป็นร้านใหม่ ต้องทำข้อ 4 (login ใหม่) ด้วย"
}

check_printer() {
  read -rp "IP เครื่องพิมพ์ (เช่น 192.168.1.50): " ip
  [ -z "$ip" ] && return
  if nc -z -w 6 "$ip" 9100 2>/dev/null; then
    echo "✅ ต่อถึงเครื่องพิมพ์ $ip ได้"
  else
    echo "❌ ต่อไม่ถึง $ip — เครื่องพิมพ์ปิดอยู่ / IP เปลี่ยน / อยู่คนละ router"
  fi
}

update_program() {
  [ -d "$REPO/.git" ] || { echo "❌ ไม่พบ $REPO — ดูคู่มือข้อ 6"; return; }
  git -C "$REPO" pull --ff-only || { echo "❌ ดึงเวอร์ชันใหม่ไม่ได้ (เช็คเน็ต)"; return; }
  # ไม่แตะ config.json (Store ID) และ profile (login) ของเครื่องนี้
  for f in print-station.js package.json install.sh tfpos-print.service tfpos-menu.sh README.md config.example.json; do
    cp "$REPO/print-station/$f" "$DIR/$f"
  done
  (cd "$DIR" && npm install --omit=dev --no-audit --no-fund) || { echo "❌ npm install ไม่สำเร็จ"; return; }
  sudo systemctl restart "$SVC"
  echo "✅ อัปเดตแล้ว"
}

while true; do
  clear
  echo "===== TF-POS Print Station ====="
  echo " 1) ดูสถานะ + log ล่าสุด"
  echo " 2) เช็คสุขภาพเครื่องทั้งหมด (เน็ต ไฟ ความร้อน เครื่องพิมพ์)"
  echo " 3) รีสตาร์ทโปรแกรมพิมพ์"
  echo " 4) login ร้านใหม่ (ต้องเห็นหน้าจอ Pi)"
  echo " 5) เปลี่ยน Store ID"
  echo " 6) เช็คว่าต่อถึงเครื่องพิมพ์ไหม (ใส่ IP เอง)"
  echo " 7) อัปเดตโปรแกรมพิมพ์จาก GitHub"
  echo " 8) รีสตาร์ท Pi ทั้งเครื่อง"
  echo " 9) ดู log สด (กด Ctrl+C เพื่อหยุดดู)"
  echo "10) ทดสอบส่งแจ้งเตือนเข้ามือถือ"
  echo "11) อัปเดตระบบ Pi (ทำหลังร้านปิด)"
  echo "12) รีเซ็ต login (ลบของเดิมแล้ว login ใหม่ · ต้องเห็นหน้าจอ)"
  echo "13) ปิด Pi (ก่อนถอดปลั๊ก)"
  echo " 0) ออก"
  read -rp "เลือก: " c
  echo
  case "$c" in
    1) show_status; pause ;;
    2) health_check; pause ;;
    3) sudo systemctl restart "$SVC" && echo "✅ รีสตาร์ทแล้ว"; pause ;;
    4) relogin; pause ;;
    5) change_store; pause ;;
    6) check_printer; pause ;;
    7) update_program; pause ;;
    8) sudo reboot ;;
    9) journalctl -u "$SVC" -f -o cat ;;
    10) (cd "$DIR" && node print-station.js test-alert); pause ;;
    11) update_os; pause ;;
    12) reset_login; pause ;;
    13) echo "รอไฟเขียวบน Pi หยุดกะพริบแล้วค่อยถอดปลั๊ก"; sudo shutdown now ;;
    0) exit 0 ;;
  esac
done
