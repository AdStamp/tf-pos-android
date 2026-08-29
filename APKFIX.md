# 🛠️ APKFIX — ใบกำกับภาษี A4 ไม่พิมพ์ + ป๊อปอัพค้างบนแท็บเล็ต

> ตรวจ 28 ส.ค. 2569 — ยืนยันจากโค้ดจริงทั้ง `MainActivity.kt`, `PrintBridge.kt`, `app/build.gradle.kts` และ `.github/workflows/build.yml`
>
> ## ✅ แก้แล้วใน `MainActivity.kt` (versionCode 2 / versionName 1.1)
> โค้ดตามแนวทางข้างล่างถูกนำไปใช้จริงแล้วทั้งหมด — **ยังไม่ได้ทดสอบบนแท็บเล็ตจริง** (คอมไพล์ Kotlin ในเครื่องที่แก้ไม่ได้ ต้องรอ GitHub Actions build แล้วลองของจริง)
> ถ้า build ไม่ผ่านหรือทดสอบแล้วยังมีปัญหา ดูรายละเอียดสาเหตุ+โค้ดอ้างอิงในเอกสารนี้ประกอบ
>
> อาการจากหน้าร้าน:
> 1. แท็บเล็ตกดออกใบกำกับภาษีแล้ว **ไม่พิมพ์** (iPhone/iPad พิมพ์ได้ปกติ)
> 2. พอป๊อปอัพเปิดขึ้นมาแล้ว **กลับไปหน้าสั่งอาหารไม่ได้** ปิด/เปิดแอปใหม่ก็ไม่หาย ต้อง uninstall แล้วลงใหม่

---

## สรุปสั้น

2 อาการนี้เป็น**คนละสาเหตุ** ที่โผล่พร้อมกันเพราะมาจากจุดเดียวกัน (`window.open()` ของหน้าเว็บสั่งพิมพ์ใบกำกับภาษี A4):

| อาการ | สาเหตุ | ประเภทงาน |
|---|---|---|
| ไม่พิมพ์ A4 | แอปไม่มีโค้ดเชื่อมกับระบบพิมพ์ของ Android เลย — **ไม่เกี่ยวกับ printer role** | เขียนใหม่ (ไม่เคยมี) |
| ค้างหน้าป๊อปอัพ ต้อง uninstall | `window.open()` ทับหน้าหลักแทนที่จะเปิดแยก + ระบบจำ URL ล่าสุดดันจำหน้าที่ทับนั้นไว้ | แก้ config WebView เดิม |

---

## ⚙️ วิธี build APK — ไม่ต้องลงโปรแกรมอะไรเลย

repo นี้มี **GitHub Actions** ตั้งไว้แล้วที่ `.github/workflows/build.yml` — build ให้อัตโนมัติทุกครั้งที่ push เข้า `main`

```
push เข้า main  →  GitHub build ให้เอง (~3-5 นาที)
                →  ได้ APK ที่ Releases tag "latest"
                →  https://github.com/AdStamp/tf-pos-android/releases/tag/latest
                →  โหลด app-debug.apk ลงแท็บเล็ตได้เลย
```

สั่ง build เองโดยไม่ต้อง push ก็ได้ที่แท็บ **Actions → Build APK → Run workflow**

> **ไม่ต้องมี Android Studio / Android SDK / gradle ในเครื่อง** — แก้โค้ด Kotlin ในเครื่อง แล้ว push ก็พอ

---

## 🚨 ต้อง uninstall ก่อนติดตั้งตัวใหม่ (ทุกครั้ง) — และวิธีแก้ให้ไม่ต้องทำแบบนี้อีก

### ปัญหา
`app/build.gradle.kts` **ไม่มี `signingConfig`** และ CI สั่ง `gradle assembleDebug` — เป็น debug build ที่เซ็นด้วย `~/.android/debug.keystore`

CI รันบนเครื่องใหม่เอี่ยมทุกครั้ง (`runs-on: ubuntu-latest`) และ `gradle/actions/setup-gradle` แคชแค่ `~/.gradle` **ไม่ได้แคช `~/.android`** → Android Gradle Plugin จึงสร้าง debug keystore ใหม่ที่มีคู่กุญแจสุ่มใหม่ทุก build

**ผลคือ APK แต่ละ build เซ็นด้วยกุญแจคนละดอกกัน** → Android ปฏิเสธการติดตั้งทับ (`INSTALL_FAILED_UPDATE_INCOMPATIBLE` / ขึ้นว่า "แอปไม่ได้ติดตั้ง") **ต้อง uninstall ตัวเก่าก่อนเสมอ**

### ผลข้างเคียงที่ต้องรู้
uninstall = ล้าง `SharedPreferences` ทั้งหมด แปลว่า:
- ✅ **ข้อดี:** `lastUrl` ที่ค้างหน้าพิมพ์อยู่จะถูกล้างไปด้วย (แก้อาการค้างให้ทันทีในตัว)
- ⚠️ **ข้อเสีย:** ร้านที่จำไว้หายด้วย ต้องพิมพ์ Store ID + login ใหม่ทุกเครื่องหลังอัปเดต

### วิธีแก้ถาวร (แนะนำทำพร้อมรอบนี้)
ให้ทุก build เซ็นด้วยกุญแจดอกเดียวกันตลอด จะได้ติดตั้งทับได้ตามปกติ ไม่ต้อง uninstall อีก

**ทางที่ปลอดภัยกว่า — เก็บ keystore ใน GitHub Secrets:**

1. สร้าง keystore หนึ่งครั้ง (ทำที่เครื่องไหนก็ได้ที่มี Java):
   ```bash
   keytool -genkeypair -v -keystore tfpos-release.jks -keyalg RSA -keysize 2048 \
     -validity 10000 -alias tfpos -storepass <รหัสที่ตั้งเอง> -keypass <รหัสที่ตั้งเอง> \
     -dname "CN=TF POS, O=TF, C=TH"
   ```
2. แปลงเป็น base64 แล้วใส่ GitHub Secrets ชื่อ `KEYSTORE_BASE64`
   (ตั้ง `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD` เพิ่มด้วย)
   ```bash
   base64 -w0 tfpos-release.jks > keystore.b64
   ```
3. เพิ่มใน `build.yml` ก่อนขั้น build:
   ```yaml
   - name: Restore keystore
     run: echo "${{ secrets.KEYSTORE_BASE64 }}" | base64 -d > app/tfpos-release.jks
   ```
4. เพิ่ม `signingConfig` ใน `app/build.gradle.kts` แล้วเปลี่ยน CI เป็น `assembleRelease`

> ⚠️ **ห้าม commit ไฟล์ keystore เข้า repo** — `.gitignore` ปัจจุบันยังไม่ได้กันไฟล์ `*.jks` / `*.keystore` ไว้ ควรเพิ่มเข้าไปด้วยตอนทำเรื่องนี้ กัน commit หลุดโดยไม่ตั้งใจ
>
> **รอบนี้ยังไม่ทำก็ได้** — แค่ต้องรู้ว่าต้อง uninstall ก่อนลงทุกครั้งจนกว่าจะทำ

---

## เรื่องที่ 1: ทำไมแท็บเล็ตพิมพ์ A4 ไม่ออก (iPhone พิมพ์ได้)

### ตัดข้อสงสัยเรื่อง printer role ทิ้งได้เลย

ตรวจ `PrintBridge.kt` ทั้งไฟล์แล้ว — **ไม่มีแนวคิด "role" ในแอปเลยสักบรรทัด**

```kotlin
fun printRaw(callId: String, ip: String, port: Int, dataB64: String)
fun probe(callId: String, ip: String, port: Int)
```

รับแค่ `ip` + `port` ดิบๆ ไม่รู้จัก `kitchen` / `bar` / `receipt` / `general` — ฝั่งเว็บ (`TF_POS/src/services/printQueue.ts`) ตัดสินใจเองว่า IP ไหนคือเครื่องอะไร แล้วส่ง IP/port มาให้ยิงเฉยๆ

> **เพิ่ม role `general` ฝั่งเว็บไปแล้ว ไม่ต้องแก้ APK สักบรรทัด — ไม่ใช่สาเหตุของปัญหานี้**

### สาเหตุจริง: ไม่มีโค้ดเชื่อมระบบพิมพ์ของ Android เลย

ค้นทั้งโปรเจกต์หา `PrintManager`, `createPrintDocumentAdapter`, `PrintDocumentAdapter` — **ไม่เจอสักที่**

`PrintBridge.kt` เขียนไว้ในคอมเมนต์หัวไฟล์เองว่า:
> "Sends raw ESC/POS bytes straight to a network printer over TCP:9100."

นี่คือกลไกพิมพ์ **สลิปความร้อน** (ใบเสร็จ/ครัว/บาร์) เท่านั้น — วาด canvas → แปลงเป็นไบต์ ESC/POS → ยิงตรงผ่าน socket ไม่ผ่านระบบพิมพ์ของ Android เลย

หน้า `PrintTaxInvoiceA4.tsx` ใช้คนละกลไก — เรียก `window.print()` ของเบราว์เซอร์ (ตั้งใจให้ออกเครื่องเลเซอร์/อิงค์เจ็ต A4) แต่:

> **`window.print()` ไม่มีผลอะไรเลยใน Android WebView ถ้าแอป host ไม่เขียนโค้ดรับช่วงต่อ**

Android WebView ไม่มีระบบพิมพ์ในตัว ต่างจาก Safari ที่มี AirPrint ผูกมากับ iOS อยู่แล้ว (นี่คือเหตุผลที่ iPhone พิมพ์ได้แต่แท็บเล็ตไม่ได้) — ต้องเขียนเชื่อม `android.print.PrintManager` เอง ตอนนี้ยังไม่มีเลยสักบรรทัด จึงกดพิมพ์แล้ว **เงียบสนิท ไม่ error ไม่ครัช**

---

## เรื่องที่ 2: ทำไมค้างหน้าป๊อปอัพ ต้อง uninstall ถึงหาย

### จุดที่ 1 — ไม่ได้ตั้งค่ารองรับหน้าต่างใหม่ (`MainActivity.kt:58-62`)

```kotlin
webView.webChromeClient = object : WebChromeClient() {
    override fun onPermissionRequest(request: PermissionRequest) { ... }
}
```

มีแค่ `onPermissionRequest` (สิทธิ์กล้องสำหรับสแกน QR) **ไม่มี `onCreateWindow`** และ `webView.settings` (`:41-52`) ก็ไม่ได้เปิด `setSupportMultipleWindows(true)` — สองจุดนี้ต้องมีคู่กัน `window.open()` ถึงจะเปิดหน้าต่างแยกได้จริงบน Android WebView

### จุดที่ 2 — WebViewClient ว่างเปล่า (`MainActivity.kt:55`)

```kotlin
webView.webViewClient = object : WebViewClient() {}
```

พอ `window.open(url)` ทำงานโดยไม่มี `onCreateWindow` รองรับ **Android WebView จะนำทาง WebView หลักไปหน้า URL นั้นตรงๆ แทนที่จะเปิดหน้าต่างใหม่** — หน้าสั่งอาหารหลักจึง**ถูกทับหายไปทั้งจอ** (คนละพฤติกรรมกับเบราว์เซอร์เดสก์ท็อปที่เปิดแท็บใหม่ให้เห็นชัด)

### จุดที่ 3 — ทำไมปิดแอปเปิดใหม่ก็ไม่หาย (`MainActivity.kt:79-86`)

```kotlin
override fun onPause() {
    super.onPause()
    webView.url?.let {
        getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putString(KEY_LAST_URL, it).apply()
    }
}
```

โค้ดนี้ตั้งใจดี — จำ URL ล่าสุดไว้เพื่อเปิดแอปครั้งหน้าแล้วทำงานต่อจากเดิม ไม่ต้องพิมพ์ Store ID ใหม่

แต่พอ WebView โดนทับไปหน้าพิมพ์จาก 2 จุดข้างบน → `onPause` บันทึก URL หน้าพิมพ์เป็น "หน้าล่าสุด" ไปด้วย → เปิดแอปใหม่กี่ครั้งก็โหลดหน้าพิมพ์ซ้ำเดิม และเพราะเป็น process ใหม่ (WebView สร้างใหม่) จึง **ไม่มี back-history เลย** — กด Back เจอ `canGoBack()` เป็น `false` แล้วโดน `else finish()` ปิดแอปเฉยๆ

**ต้อง uninstall เพราะเป็นวิธีเดียวที่ล้าง `SharedPreferences` (`tfpos` → `lastUrl`) ได้จริง**

---

## ⚠️ ฝั่งเว็บเพิ่งแก้ไปแล้ว — กระทบพฤติกรรมบนแท็บเล็ตด้วย

28 ส.ค. แก้ `TF_POS/src/pages/CashierApp.tsx` (deploy แล้ว) เพื่อแก้ปัญหา Safari บน iPhone/iPad บล็อกป๊อปอัพ:

```ts
const printWindow = window.open('', '_blank');   // ← เปิดหน้าต่างเปล่าก่อน await ทุกตัว
// ...async: getDoc / getNextReceiptNumber / updateDoc / saveTaxCustomer...
printWindow.location.href = `/${storeId}/print-tax-invoice/${receiptId}`;
```

เดิมเรียก `window.open(url)` หลัง `await` 4 ตัว — Safari ถือว่าสิทธิ์เปิดหน้าต่าง (user activation) หมดอายุแล้วเลยบล็อก

**บนแท็บเล็ตตอนนี้ (ก่อนแก้ APK)** พฤติกรรมจะเปลี่ยนไปจากเดิมเล็กน้อย เพราะเปิด `about:blank` ก่อนแล้วค่อยเปลี่ยน URL — **ยังใช้งานไม่ได้อยู่ดีจนกว่าจะแก้ APK** แต่พอแก้ APK ตามข้างล่างแล้ว ทั้งสองฝั่งจะทำงานถูกต้องเข้ากันพอดี

---

## 🔧 แนวทางแก้ — `MainActivity.kt`

### A. เพิ่ม field ระดับ class

```kotlin
private var activePopupDialog: Dialog? = null
```

### B. เปิด multiple windows + จัดการหน้าต่างใหม่ให้ถูกกลไก

แทนที่บล็อก `webChromeClient` เดิม (`:58-62`) และเพิ่ม settings:

```kotlin
webView.settings.setSupportMultipleWindows(true)
webView.settings.javaScriptCanOpenWindowsAutomatically = true

webView.webChromeClient = object : WebChromeClient() {
    override fun onPermissionRequest(request: PermissionRequest) {
        runOnUiThread { request.grant(request.resources) }
    }

    override fun onCreateWindow(
        view: WebView,
        isDialog: Boolean,
        isUserGesture: Boolean,
        resultMsg: Message
    ): Boolean {
        val popup = WebView(this@MainActivity).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true

            webViewClient = object : WebViewClient() {
                override fun onPageFinished(v: WebView, url: String) {
                    // หน้าใบกำกับภาษีเรียก window.print() เองตอนโหลดเสร็จ แต่ WebView ไม่รองรับ
                    // ต้องยิงเข้าระบบพิมพ์ของ Android เองตรงนี้แทน
                    if (url.contains("/print-tax-invoice/")) {
                        printWebView(v)
                    }
                }
            }
        }

        // ครอบด้วย Dialog เต็มจอ เพื่อไม่ให้ทับหน้าสั่งอาหาร และให้ผู้ใช้ปิดเองได้
        val dialog = Dialog(this@MainActivity, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        dialog.setContentView(popup)
        dialog.setCancelable(true)   // ปุ่ม Back ของระบบปิด dialog ได้เอง
        dialog.setOnDismissListener {
            popup.destroy()
            activePopupDialog = null
        }
        dialog.show()
        activePopupDialog = dialog

        (resultMsg.obj as WebView.WebViewTransport).webView = popup
        resultMsg.sendToTarget()
        return true
    }

    override fun onCloseWindow(window: WebView) {
        // หน้าเว็บกดปุ่ม "ปิดหน้าต่าง" → เรียก window.close() → เข้ามาที่นี่
        activePopupDialog?.dismiss()
    }
}
```

> ในทางปฏิบัติควรห่อ `popup` ด้วย layout ที่มีปุ่ม ✕ มุมบนด้วย เผื่อแท็บเล็ตบางรุ่นซ่อนปุ่ม Back — แต่ `setCancelable(true)` + ปุ่ม "ปิดหน้าต่าง" ในหน้าเว็บก็เพียงพอสำหรับรอบแรก

> ### ⚠️ จุดที่พลาดง่าย — popup ต้องมี `WebChromeClient` ของตัวเองด้วย
> `onCloseWindow` ถูกเรียกที่ **WebChromeClient ของ WebView ตัวที่กำลังปิด** ไม่ใช่ของ WebView หลัก
> ถ้าตั้ง `onCloseWindow` ไว้แค่ที่ตัวหลัก → ปุ่ม **"ปิดหน้าต่าง"** ในหน้าเว็บ (ที่เรียก `window.close()`) จะกดแล้วไม่มีอะไรเกิดขึ้น เหลือทางปิดแค่ปุ่ม Back ของเครื่องอย่างเดียว
> จึงต้องตั้ง `popup.webChromeClient` ที่มี `onCloseWindow` ให้ popup แยกต่างหากด้วยเสมอ (ดู `createPopupWebView()` ในโค้ดจริง)

### C. ฟังก์ชันสั่งพิมพ์ผ่านระบบ Android

```kotlin
private fun printWebView(view: WebView) {
    val printManager = getSystemService(Context.PRINT_SERVICE) as PrintManager
    val jobName = "TF-POS-TaxInvoice-${System.currentTimeMillis()}"
    printManager.print(
        jobName,
        view.createPrintDocumentAdapter(jobName),
        PrintAttributes.Builder()
            .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
            .build()
    )
}
```

### D. ปุ่ม Back ต้องเช็คป๊อปอัพก่อน (`MainActivity.kt:72-76`)

```kotlin
onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
    override fun handleOnBackPressed() {
        val dialog = activePopupDialog
        if (dialog != null && dialog.isShowing) {
            dialog.dismiss()
        } else if (webView.canGoBack()) {
            webView.goBack()
        } else {
            finish()
        }
    }
})
```

### E. ตาข่ายกันสำรอง — อย่าจำหน้าพิมพ์เป็น "หน้าล่าสุด" (`MainActivity.kt:onPause`)

```kotlin
override fun onPause() {
    super.onPause()
    val url = webView.url
    // กันอีกชั้น เผื่ออนาคตมีหน้า popup อื่นเจอปัญหาแบบเดียวกัน จะได้ไม่ล็อกตัวเองซ้ำ
    if (url != null && !url.contains("/print-tax-invoice/")) {
        getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putString(KEY_LAST_URL, url).apply()
    }
}
```

> A-D แก้ต้นตอแล้ว · E เป็นเกราะสำรองราคาถูก เขียนเผื่อไว้เลยเพราะโค้ดสั้นมาก

### import ที่ต้องเพิ่ม

```kotlin
import android.app.Dialog
import android.os.Message
import android.print.PrintAttributes
import android.print.PrintManager
```

ไม่ต้องเพิ่ม permission ใน `AndroidManifest.xml` — `PrintManager` เป็น system service เรียกได้เลย

---

## ขั้นตอนหลังแก้เสร็จ

1. ขยับเวอร์ชันใน `app/build.gradle.kts` — `versionCode = 2`, `versionName = "1.1"` (ปัจจุบัน 1 / "1.0")
2. `git push` เข้า `main` → GitHub Actions build ให้เอง รอ ~3-5 นาที
3. โหลด `app-debug.apk` จาก Releases tag `latest`
4. **uninstall แอปเก่าออกจากแท็บเล็ตก่อน** แล้วค่อยติดตั้งตัวใหม่ (เพราะกุญแจเซ็นคนละดอก — ดูหัวข้อ 🚨 ด้านบน)
5. ติดตั้งครบทุกเครื่อง → ต้อง**พิมพ์ Store ID + login ใหม่** ทุกเครื่อง (prefs หายไปตอน uninstall)
6. ทดสอบตาม checklist ด้านล่าง

## ✅ Checklist ทดสอบหลังติดตั้ง

1. กดออกใบกำกับภาษีจากหน้า Cashier → ต้องเห็นหน้าต่างพิมพ์เปิดซ้อนขึ้นมา **หน้าสั่งอาหารเดิมยังอยู่ข้างหลัง ไม่หายไป**
2. ต้องเห็น **print dialog ของ Android เด้งขึ้นมาเอง** ให้เลือกเครื่องพิมพ์ A4
   - ถ้าไม่มีเครื่องให้เลือก = แท็บเล็ตยังไม่ได้ติดตั้ง print service ของเครื่องพิมพ์ (เช่น Mopria Print Service จาก Play Store) — เป็นเรื่องการตั้งค่าแท็บเล็ต ไม่ใช่บั๊กแอป
3. กดปุ่ม "ปิดหน้าต่าง" ในหน้าเว็บ **หรือ** กด Back ของแท็บเล็ต → ต้องกลับมาหน้าสั่งอาหารทันที
4. ปิดแอปทั้งหมด (swipe ออกจาก recent apps) แล้วเปิดใหม่ → ต้องเข้าหน้าสั่งอาหาร **ไม่ค้างที่หน้าพิมพ์**
5. วนเปิด-ปิดหน้าต่างพิมพ์ 3-4 รอบติดกัน → ต้องไม่มี dialog ค้างซ้อนกัน และแอปไม่อืด
6. เช็คว่าพิมพ์สลิปครัว/บาร์/ใบเสร็จความร้อน (ESC/POS) ยังทำงานปกติ — ส่วนนั้นไม่ได้แก้ แต่ต้องยืนยันว่าไม่พังจากการแก้ config WebView
