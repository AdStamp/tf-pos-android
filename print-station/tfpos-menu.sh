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
  echo " 1) ดูสถานะ"
  echo " 2) ดู log สด (กด Ctrl+C เพื่อหยุดดู)"
  echo " 3) รีสตาร์ทโปรแกรมพิมพ์"
  echo " 4) login ร้านใหม่ (ต้องเห็นหน้าจอ Pi)"
  echo " 5) เปลี่ยน Store ID"
  echo " 6) เช็คว่าต่อถึงเครื่องพิมพ์ไหม"
  echo " 7) อัปเดตโปรแกรมจาก GitHub"
  echo " 8) รีสตาร์ท Pi ทั้งเครื่อง"
  echo " 9) ปิด Pi (ก่อนถอดปลั๊ก)"
  echo " 0) ออก"
  read -rp "เลือก: " c
  echo
  case "$c" in
    1) show_status; pause ;;
    2) journalctl -u "$SVC" -f -o cat ;;
    3) sudo systemctl restart "$SVC" && echo "✅ รีสตาร์ทแล้ว"; pause ;;
    4) relogin; pause ;;
    5) change_store; pause ;;
    6) check_printer; pause ;;
    7) update_program; pause ;;
    8) sudo reboot ;;
    9) echo "รอไฟเขียวบน Pi หยุดกะพริบแล้วค่อยถอดปลั๊ก"; sudo shutdown now ;;
    0) exit 0 ;;
  esac
done
