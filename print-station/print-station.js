#!/usr/bin/env node
/**
 * TF-POS Print Station — ใช้แทนแท็บเล็ต APK
 *
 * เปิดหน้า Cashier ของเว็บใน Chromium แบบไม่มีจอ แล้วสร้าง window.AndroidPrint
 * ให้เหมือนในแอป APK ทุกอย่าง → worker เดิมในเว็บพิมพ์ได้โดยไม่ต้องแก้โค้ดเว็บ
 * (วาดสลิปไทย / แยกครัว-บาร์ / จองกันพิมพ์ซ้ำ — ทำในเว็บเหมือนเดิม)
 *
 *   node print-station.js setup   → เปิดหน้าต่างให้เห็น ใช้ login ครั้งแรก
 *   node print-station.js         → โหมดใช้งานจริง ไม่มีหน้าต่าง (systemd เรียกอันนี้)
 */
const fs = require('fs');
const net = require('net');
const path = require('path');
const puppeteer = require('puppeteer-core');

const DIR = __dirname;
const config = JSON.parse(fs.readFileSync(path.join(DIR, 'config.json'), 'utf8'));
const STORE_ID = config.storeId;
const BASE_URL = (config.baseUrl || 'https://tf-pos.web.app').replace(/\/$/, '');
const CASHIER_URL = `${BASE_URL}/${STORE_ID}/cashier`;
const PROFILE_DIR = path.join(DIR, 'profile');
const SETUP = process.argv[2] === 'setup';
const RESTART_HOUR = config.dailyRestartHour ?? 4; // รีสตาร์ทวันละครั้ง ตี 4 → ได้เว็บเวอร์ชันใหม่ + ล้างหน่วยความจำ

// ค่าเดียวกับ PrintBridge.kt ในแอป APK
const CONNECT_TIMEOUT_MS = 6000;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 800;

const log = (...a) => console.log(new Date().toLocaleString('th-TH'), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChromium() {
  if (config.chromiumPath) return config.chromiumPath;
  for (const p of ['/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('หา Chromium ไม่เจอ — sudo apt install chromium');
}

function sendOnce(ip, port, bytes) {
  return new Promise((resolve, reject) => {
    const s = net.createConnection({ host: ip, port });
    s.setNoDelay(true);
    s.setTimeout(CONNECT_TIMEOUT_MS, () => s.destroy(new Error('timeout')));
    s.once('error', reject);
    s.once('connect', () => {
      s.write(bytes, () => {
        // รอให้เครื่องพิมพ์รับข้อมูลหมดก่อนปิด ไม่งั้นท้ายสลิปยาวๆ โดนตัด
        setTimeout(() => s.end(() => resolve()), 300);
      });
    });
    s.once('close', (hadErr) => { if (!hadErr) resolve(); });
  });
}

async function printRaw(ip, port, b64) {
  const bytes = Buffer.from(b64, 'base64');
  port = port > 0 ? port : 9100;
  let last = 'unknown';
  for (let i = 1; i <= MAX_ATTEMPTS; i++) {
    try {
      await sendOnce(ip, port, bytes);
      log(`พิมพ์แล้ว → ${ip}:${port} (${bytes.length} bytes, ครั้งที่ ${i})`);
      return 'OK';
    } catch (e) {
      last = e.message;
      log(`ส่งไม่ได้ ${ip}:${port} ครั้งที่ ${i} — ${last}`);
      if (i < MAX_ATTEMPTS) await sleep(RETRY_DELAY_MS);
    }
  }
  return `ERR:${last}`;
}

async function probe(ip, port) {
  port = port > 0 ? port : 9100;
  return new Promise((resolve) => {
    const s = net.createConnection({ host: ip, port });
    s.setTimeout(CONNECT_TIMEOUT_MS, () => { s.destroy(); resolve('ERR:timeout'); });
    s.once('connect', () => { s.end(); resolve('OK'); });
    s.once('error', (e) => resolve(`ERR:${e.message}`));
  });
}

async function main() {
  log(SETUP ? '== โหมดตั้งค่า (login) ==' : '== เริ่ม Print Station ==', CASHIER_URL);
  const browser = await puppeteer.launch({
    executablePath: findChromium(),
    headless: !SETUP,
    userDataDir: PROFILE_DIR,
    defaultViewport: SETUP ? null : { width: 1280, height: 800 },
    args: [
      '--password-store=basic',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--no-first-run',
      ...(config.extraArgs || []),
    ],
  });

  const [page] = await browser.pages();

  // สะพานแบบเดียวกับ window.AndroidPrint ใน APK
  await page.exposeFunction('__tfposPrintRaw', printRaw);
  await page.exposeFunction('__tfposProbe', probe);
  await page.evaluateOnNewDocument(() => {
    const reply = (callId, p) =>
      p.then((r) => window.__printResult && window.__printResult(callId, r));
    window.AndroidPrint = {
      printRaw: (callId, ip, port, b64) => { reply(callId, window.__tfposPrintRaw(ip, port, b64)); },
      probe: (callId, ip, port) => { reply(callId, window.__tfposProbe(ip, port)); },
      isAvailable: () => true,
    };
  });

  page.on('console', (m) => {
    if (m.type() === 'error') log('[เว็บ error]', m.text());
  });

  if (SETUP) {
    await page.goto(`${BASE_URL}/${STORE_ID}`, { waitUntil: 'domcontentloaded' });
    log('login ให้เสร็จจนเข้าหน้า Cashier ได้ แล้วปิดหน้าต่าง Chromium');
    await new Promise((r) => browser.on('disconnected', r));
    log('บันทึก login แล้ว — สั่ง sudo systemctl restart tfpos-print ได้เลย');
    return;
  }

  // หน้าเว็บค้าง/พัง → ออกจากโปรแกรม ให้ systemd เปิดใหม่เอง
  page.on('error', (e) => { log('หน้าเว็บพัง:', e.message); process.exit(1); });
  browser.on('disconnected', () => { log('Chromium ปิดไป'); process.exit(1); });

  await page.goto(CASHIER_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  log('เปิดหน้า Cashier แล้ว — รอคิวพิมพ์');

  const startedAt = Date.now();
  setInterval(async () => {
    const url = page.url();
    if (!url.includes('/cashier')) {
      log(`⚠️ หลุดจากหน้า Cashier (${url}) — ต้อง login ใหม่: node print-station.js setup`);
      await page.goto(CASHIER_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
    }
    const now = new Date();
    if (now.getHours() === RESTART_HOUR && Date.now() - startedAt > 2 * 3600 * 1000) {
      log('รีสตาร์ทประจำวัน');
      process.exit(0);
    }
  }, 60 * 1000);
}

main().catch((e) => { log('เริ่มไม่ได้:', e); process.exit(1); });
