#!/bin/bash
# ติดตั้ง TF-POS Print Station บน Raspberry Pi — รันครั้งเดียว: bash install.sh
set -e
cd "$(dirname "$0")"

echo "== 1/4 ติดตั้งโปรแกรมที่ต้องใช้ (ใช้เวลา 5-15 นาที) =="
sudo apt update
sudo apt install -y nodejs npm git curl netcat-openbsd fonts-noto-core fonts-thai-tlwg
sudo apt install -y chromium || sudo apt install -y chromium-browser

echo "== 2/4 ติดตั้งส่วนของ Print Station =="
npm install --omit=dev

echo "== 3/4 ไฟล์ตั้งค่า =="
if [ ! -f config.json ]; then
  cp config.example.json config.json
  echo ">> สร้าง config.json แล้ว — ต้องแก้ storeId ก่อนใช้งาน: nano config.json"
fi

echo "== 4/4 ตั้งให้เปิดเองตอนเปิดเครื่อง =="
sed "s|__DIR__|$PWD|g; s|__USER__|$USER|g" tfpos-print.service | sudo tee /etc/systemd/system/tfpos-print.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable tfpos-print

# ดูแลจากระยะไกล: Raspberry Pi Connect + ให้ทำงานต่อแม้ไม่มีใคร login หน้าจอ
sudo apt install -y rpi-connect || echo ">> ติดตั้ง rpi-connect ไม่ได้ — ดูคู่มือข้อ 5"
sudo loginctl enable-linger "$USER"

# Pi ค้างทั้งเครื่อง (ไม่ใช่แค่โปรแกรม) → ชิปเฝ้าเครื่องรีสตาร์ทให้เองใน 15 วิ (มีผลหลังรีบูตครั้งถัดไป)
sudo mkdir -p /etc/systemd/system.conf.d
printf '[Manager]\nRuntimeWatchdogSec=15\n' | sudo tee /etc/systemd/system.conf.d/tfpos-watchdog.conf >/dev/null

# เก็บ log ไว้ไม่เกิน 200MB กันการ์ดเต็ม
sudo mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=200M\nStorage=persistent\n' | sudo tee /etc/systemd/journald.conf.d/tfpos.conf >/dev/null
sudo systemctl restart systemd-journald

# เมนูดูแลเครื่อง — พิมพ์ `tfpos` ที่ไหนก็ได้
chmod +x tfpos-menu.sh
sudo ln -sf "$PWD/tfpos-menu.sh" /usr/local/bin/tfpos

echo
echo "ติดตั้งเสร็จ ขั้นต่อไป:"
echo "  1) nano config.json            (ใส่ storeId)"
echo "  2) login ครั้งแรกบนหน้าจอ Pi:  cd $PWD && node print-station.js setup"
echo "  3) sudo systemctl restart tfpos-print"
echo "  4) ดูการทำงาน: journalctl -u tfpos-print -f"
echo
echo "ครั้งต่อไปพิมพ์แค่  tfpos  จะได้เมนูดูแลเครื่อง"
