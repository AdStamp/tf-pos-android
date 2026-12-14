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

const WATCHDOG_TIMEOUT_MS = 20000; // หน้าเว็บต้องตอบภายในเท่านี้ ไม่งั้นถือว่าค้าง
const HEARTBEAT_MS = 60 * 60 * 1000; // log บอกว่ายังทำงานอยู่ ชั่วโมงละครั้ง (ดูย้อนหลังได้ว่าดับไปตอนไหน)
const CLOCK_WAIT_MS = 2 * 60 * 1000; // รอนาฬิกาตรงหลังบูตได้นานสุดเท่านี้

const log = (...a) => console.log(new Date().toLocaleString('th-TH'), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * แจ้งเตือนเข้ามือถือเจ้าของร้าน (ไม่ตั้งก็ได้ — ไม่มีค่าใน config = ไม่ส่ง)
 * รองรับ Telegram (`telegramBotToken` + `telegramChatId`) และ LINE Messaging API (`lineChannelToken` + `lineUserId`)
 * เรื่องเดียวกันส่งซ้ำไม่เกิน 1 ครั้งต่อ ALERT_COOLDOWN_MS กันมือถือเด้งรัว
 */
const ALERT_COOLDOWN_MS = 15 * 60 * 1000;
const lastAlertAt = new Map();
const SHOP_LABEL = config.shopName || STORE_ID;

async function notify(key, text, { force = false } = {}) {
  const now = Date.now();
  if (!force && now - (lastAlertAt.get(key) || 0) < ALERT_COOLDOWN_MS) return false;
  lastAlertAt.set(key, now);
  const msg = `🖨️ ${SHOP_LABEL}: ${text}`;
  const jobs = [];
  if (config.telegramBotToken && config.telegramChatId) {
    jobs.push(fetch(`https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: config.telegramChatId, text: msg }),
    }));
  }
  if (config.lineChannelToken && config.lineUserId) {
    jobs.push(fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.lineChannelToken}` },
      body: JSON.stringify({ to: config.lineUserId, messages: [{ type: 'text', text: msg }] }),
    }));
  }
  if (jobs.length === 0) return false;
  const results = await Promise.allSettled(jobs.map((j) => Promise.race([j, sleep(8000).then(() => { throw new Error('timeout'); })])));
  let sent = false;
  for (const r of results) {
    if (r.status === 'fulfilled' && r.value.ok) sent = true;
    else log('ส่งแจ้งเตือนไม่ได้:', r.status === 'fulfilled' ? `HTTP ${r.value.status}` : r.reason?.message);
  }
  return sent;
}

/** แจ้งเตือนแล้วค่อยออก ให้ systemd เปิดใหม่ — รอส่งไม่เกิน 8 วิ */
async function alertAndExit(key, text, code = 1) {
  log(text);
  await notify(key, text).catch(() => {});
  process.exit(code);
}

const SCHEDULED_FLAG = path.join(DIR, '.scheduled-restart');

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
  notify(`print:${ip}`, `⚠️ ส่งงานไปเครื่องพิมพ์ ${ip} ไม่ได้ (${last}) — เช็คว่าเครื่องพิมพ์เปิดอยู่และกระดาษไม่หมด`).catch(() => {});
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

/**
 * Pi ไม่มีถ่านนาฬิกา หลังไฟดับเวลาจะย้อนไปค่าที่จำไว้ล่าสุดจนกว่าจะต่อเน็ตได้
 * ระบบจองใบกันพิมพ์ซ้ำในเว็บ (printLease) ใช้นาฬิกาเครื่อง — เวลาผิดอาจทำให้แย่งใบกับเครื่องอื่นผิดจังหวะ
 * จึงรอให้นาฬิกาตรงก่อน (สูงสุด 2 นาที) ถ้ายังไม่ตรงก็เริ่มทำงานต่อ ดีกว่าไม่พิมพ์เลย
 */
async function waitForClockSync() {
  const { execFileSync } = require('child_process');
  const synced = () => {
    try {
      return execFileSync('timedatectl', ['show', '-p', 'NTPSynchronized', '--value'], { encoding: 'utf8' }).trim() === 'yes';
    } catch {
      return true; // ไม่มีคำสั่ง timedatectl (เช่นทดสอบบนคอม) — ข้าม
    }
  };
  const until = Date.now() + CLOCK_WAIT_MS;
  if (synced()) return;
  log('รอนาฬิกาเครื่องตรงกับอินเทอร์เน็ต...');
  while (Date.now() < until) {
    await sleep(5000);
    if (synced()) { log('นาฬิกาตรงแล้ว'); return; }
  }
  log('⚠️ นาฬิกายังไม่ตรงหลังรอ 2 นาที — เริ่มทำงานต่อ (เช็คเน็ตร้าน)');
  notify('clock', '⚠️ นาฬิกา Pi ยังไม่ตรงหลังเปิดเครื่อง — เน็ตร้านอาจมีปัญหา').catch(() => {});
}

async function main() {
  if (!SETUP) await waitForClockSync();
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
      // หน้า Cashier รับเฉพาะแอป 1.3 ขึ้นไป (versionCode 4) — Pi ทำตัวเป็นแอปเวอร์ชันนั้น
      appVersion: () => 4,
    };
  });
  // ชื่อเครื่องที่โชว์ในแท็บครัวว่าใบนี้ใครพิมพ์ (TF-POS สาขา claude/device-print-log)
  // ใส่เฉพาะตอนยังไม่มีชื่อ — ถ้าเคยตั้งชื่อในหน้า Cashier ของ Pi แล้วจะไม่ทับ
  await page.evaluateOnNewDocument((name) => {
    try { if (!localStorage.getItem('tfpos_device_name')) localStorage.setItem('tfpos_device_name', name); } catch {}
  }, config.deviceName || 'Raspberry Pi');
  // Pi เป็นเครื่องพิมพ์หลัก (หยิบใบใหม่ทันที) ถ้ายังไม่เคยตั้ง · เครื่องอื่นตั้งเป็นสำรองที่หน้า Cashier ของเครื่องนั้น
  await page.evaluateOnNewDocument((role) => {
    try { if (!localStorage.getItem('tfpos_print_role')) localStorage.setItem('tfpos_print_role', role); } catch {}
  }, config.printRole === 'backup' ? 'backup' : 'main');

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
  page.on('error', (e) => { alertAndExit('crash', `หน้าเว็บพัง (${e.message}) — กำลังเปิดใหม่เอง`); });
  browser.on('disconnected', () => { alertAndExit('crash', 'Chromium ปิดไป — กำลังเปิดใหม่เอง'); });

  await page.goto(CASHIER_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  log('เปิดหน้า Cashier แล้ว — รอคิวพิมพ์');
  // รีสตาร์ทตามเวลา (ตี 4) ไม่ต้องแจ้ง · เปิดเองหลังไฟดับ/ค้าง = แจ้ง จะได้รู้ว่าเครื่องกลับมาแล้ว
  if (fs.existsSync(SCHEDULED_FLAG)) fs.rmSync(SCHEDULED_FLAG, { force: true });
  else notify('start', '✅ Pi เปิดหน้า Cashier แล้ว พร้อมพิมพ์', { force: true }).catch(() => {});

  const startedAt = Date.now();
  let lastBeat = Date.now();
  setInterval(async () => {
    // หน้าเว็บค้าง (JS ไม่ตอบ) = คิวพิมพ์ไม่เดินแต่โปรแกรมยังดูเหมือนปกติ → ออกให้ systemd เปิดใหม่
    const alive = await Promise.race([
      page.evaluate(() => document.readyState).then(() => true).catch(() => false),
      sleep(WATCHDOG_TIMEOUT_MS).then(() => false),
    ]);
    if (!alive) {
      await alertAndExit('watchdog', `⚠️ หน้าเว็บไม่ตอบเกิน ${WATCHDOG_TIMEOUT_MS / 1000} วิ — รีสตาร์ทโปรแกรมเอง`);
    }
    if (Date.now() - lastBeat >= HEARTBEAT_MS) {
      lastBeat = Date.now();
      log('ยังทำงานอยู่ — รอคิวพิมพ์');
    }
    // แอปพังจนขึ้นจอ "ระบบขัดข้องชั่วคราว" (เช่น Firestore INTERNAL ASSERTION FAILED)
    // หน้าเว็บยังตอบ watchdog ได้ แต่คิวพิมพ์หยุดเดิน → โหลดหน้าใหม่ให้เอง
    const crashed = await page
      .evaluate(() => !!document.body && document.body.innerText.includes('ระบบขัดข้องชั่วคราว'))
      .catch(() => false);
    if (crashed) {
      log('⚠️ หน้าเว็บขึ้น "ระบบขัดข้องชั่วคราว" — โหลดหน้าใหม่');
      notify('crash-screen', '⚠️ หน้า Cashier ขึ้น "ระบบขัดข้องชั่วคราว" Pi โหลดหน้าใหม่ให้แล้ว').catch(() => {});
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    }
    const url = page.url();
    if (!url.includes('/cashier')) {
      log(`⚠️ หลุดจากหน้า Cashier (${url}) — ต้อง login ใหม่: node print-station.js setup`);
      notify('logout', '❌ Pi หลุด login ร้าน ไม่พิมพ์แล้ว — เข้า Pi Connect → Screen sharing → Terminal → tfpos → ข้อ 4').catch(() => {});
      await page.goto(CASHIER_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
    }
    const now = new Date();
    if (now.getHours() === RESTART_HOUR && Date.now() - startedAt > 2 * 3600 * 1000) {
      log('รีสตาร์ทประจำวัน');
      fs.writeFileSync(SCHEDULED_FLAG, String(Date.now()));
      process.exit(0);
    }
  }, 60 * 1000);
}

if (require.main === module) {
  if (process.argv[2] === 'test-alert') {
    notify('test', 'ทดสอบแจ้งเตือน — ถ้าเห็นข้อความนี้ แปลว่าตั้งค่าถูกแล้ว', { force: true })
      .then((ok) => { log(ok ? '✅ ส่งแจ้งเตือนแล้ว' : '❌ ส่งไม่ได้ หรือยังไม่ได้ใส่ค่าแจ้งเตือนใน config.json'); process.exit(ok ? 0 : 1); });
  } else {
    main().catch((e) => alertAndExit('start-fail', `เริ่มโปรแกรมไม่ได้ (${e.message}) — กำลังลองใหม่เอง`));
  }
}
module.exports = { printRaw, probe, notify };
