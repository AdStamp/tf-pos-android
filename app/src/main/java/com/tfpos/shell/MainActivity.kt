package com.tfpos.shell

import android.Manifest
import android.annotation.SuppressLint
import android.app.Dialog
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.print.PrintAttributes
import android.print.PrintManager
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    companion object {
        private const val START_URL = "https://tf-pos.web.app/"
        private const val PREFS = "tfpos"
        private const val KEY_LAST_URL = "lastUrl"
        private const val REQ_PERMISSIONS = 1001

        /**
         * หน้าที่ต้องยิงเข้าระบบพิมพ์ของ Android เอง
         * WebView ไม่รองรับ `window.print()` ที่หน้าเว็บเรียก — ต้องดักตรงนี้แล้วเรียก PrintManager แทน
         */
        private const val PRINT_PATH = "/print-tax-invoice/"
    }

    private lateinit var webView: WebView

    /** หน้าต่างที่เปิดซ้อนอยู่ตอนนี้ (ถ้ามี) — ปุ่ม Back กับ window.close() ต้องปิดตัวนี้ก่อนหน้าหลักเสมอ */
    private var activePopupDialog: Dialog? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // A POS terminal should not sleep mid-service.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        webView = WebView(this)
        setContentView(webView)

        WebView.setWebContentsDebuggingEnabled(true)

        webView.settings.apply {
            javaScriptEnabled = true
            // The POS keeps login, theme and category order in localStorage.
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            builtInZoomControls = false
            cacheMode = android.webkit.WebSettings.LOAD_DEFAULT
            // ต้องเปิดคู่กับ onCreateWindow ข้างล่าง ไม่งั้น `window.open()` จะไม่เปิดหน้าต่างใหม่
            // แต่ไปโหลดทับ WebView หลักแทน — หน้าสั่งอาหารหายทั้งจอ กลับไม่ได้จนต้องลบแอปทิ้ง
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
        }

        // กันปัดขอบล่างสุด (ซ้าย/ขวา/ขึ้น) ไม่ให้ Android ตีความเป็น system gesture
        // (สลับ app ล่าสุด / กลับหน้า home) ระหว่างพนักงานกดปุ่มเมนูแถวล่างจอ
        // ปัดจากจุดที่สูงกว่าโซนนี้ยังใช้ gesture ปกติได้อยู่
        webView.addOnLayoutChangeListener { v, left, top, right, bottom, _, _, _, _ ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val exclusionHeight = (48 * resources.displayMetrics.density).toInt()
                val height = bottom - top
                v.systemGestureExclusionRects = listOf(
                    Rect(0, (height - exclusionHeight).coerceAtLeast(0), right - left, height)
                )
            }
        }

        // Keep navigation inside the app.
        webView.webViewClient = object : WebViewClient() {}

        webView.webChromeClient = object : WebChromeClient() {
            // Grant camera to the page so the QR-code staff login can use it.
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread { request.grant(request.resources) }
            }

            override fun onCreateWindow(
                view: WebView,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message
            ): Boolean {
                // เปิดค้างไว้อยู่แล้วให้ปิดของเดิมก่อน กัน dialog ซ้อนกันหลายชั้นจนกดปิดไม่ครบ
                activePopupDialog?.dismiss()

                val popup = createPopupWebView()
                val dialog = Dialog(this@MainActivity, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
                dialog.setContentView(popup)
                dialog.setCancelable(true) // ปุ่ม Back ของระบบปิดหน้าต่างนี้ได้เอง
                dialog.setOnDismissListener {
                    // ถอดออกจาก view hierarchy ก่อนค่อย destroy — destroy ทั้งที่ยังติดพ่ออยู่ทำให้ crash ได้
                    (popup.parent as? ViewGroup)?.removeView(popup)
                    popup.destroy()
                    activePopupDialog = null
                }
                dialog.show()
                activePopupDialog = dialog

                (resultMsg.obj as WebView.WebViewTransport).webView = popup
                resultMsg.sendToTarget()
                return true
            }

            // สำรองไว้อีกชั้น — ตัวหลักที่ทำงานจริงคือ WebChromeClient ของ popup เอง (ดู createPopupWebView)
            // ตั้งชื่อพารามิเตอร์เลี่ยง `window` เพราะไปบัง Activity.window ของ Android
            override fun onCloseWindow(win: WebView) {
                activePopupDialog?.dismiss()
            }
        }

        webView.addJavascriptInterface(PrintBridge(webView), "AndroidPrint")

        requestRuntimePermissions()

        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val lastUrl = prefs.getString(KEY_LAST_URL, null)
        webView.loadUrl(lastUrl ?: START_URL)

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
    }

    /**
     * WebView สำหรับหน้าต่างที่เปิดซ้อน (`window.open`) — ตอนนี้มีที่เดียวที่ใช้จริงคือหน้าพิมพ์ใบกำกับภาษี A4
     *
     * ต้องมี WebViewClient ของตัวเองเพื่อดักตอนโหลดเสร็จแล้วยิงเข้าระบบพิมพ์ของ Android
     * เพราะ `window.print()` ที่หน้าเว็บเรียกไม่มีผลอะไรเลยใน WebView (ต่างจาก Safari ที่มี AirPrint ในตัว)
     */
    @SuppressLint("SetJavaScriptEnabled")
    private fun createPopupWebView(): WebView {
        val popup = WebView(this)
        var printed = false // onPageFinished ยิงซ้ำได้ (redirect ฯลฯ) — พิมพ์รอบเดียวพอ

        popup.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            useWideViewPort = true
            loadWithOverviewMode = true
        }

        popup.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) {
                if (!printed && url.contains(PRINT_PATH)) {
                    printed = true
                    printWebView(view)
                }
            }
        }

        // ต้องตั้ง WebChromeClient ให้ popup ด้วย — `window.close()` จากในหน้าเว็บ (ปุ่ม "ปิดหน้าต่าง")
        // เรียก onCloseWindow ของ client ที่ผูกกับ WebView ตัวที่กำลังปิด ไม่ใช่ของ WebView หลัก
        // ไม่ตั้งไว้ = กดปุ่มปิดในหน้าเว็บแล้วไม่มีอะไรเกิดขึ้น ต้องกด Back ของเครื่องอย่างเดียว
        popup.webChromeClient = object : WebChromeClient() {
            override fun onCloseWindow(win: WebView) {
                activePopupDialog?.dismiss()
            }
        }
        return popup
    }

    /** ส่งหน้าที่โหลดอยู่เข้าระบบพิมพ์ของ Android (เด้ง dialog เลือกเครื่องพิมพ์ให้ผู้ใช้) */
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

    /** Resume where the shift left off instead of re-entering the store id every launch. */
    override fun onPause() {
        super.onPause()
        // พับแอปไปอยู่เบื้องหลังแล้ว ให้หน้าเว็บรู้ว่าถูกซ่อน (visibilityState = hidden)
        // หน้า Cashier จะหยุดจองคิวพิมพ์ เครื่องอื่นที่เปิดอยู่จะได้พิมพ์แทน
        webView.onPause()
        val url = webView.url
        // ห้ามจำหน้าพิมพ์เป็นจุดกลับมาทำงานต่อ — เผื่อหน้านี้ไปโผล่บน WebView หลักได้อีกในอนาคต
        // จะได้ไม่ล็อกตัวเองจนต้องลบแอปทิ้งเหมือนที่เคยเจอ
        if (url != null && !url.contains(PRINT_PATH)) {
            getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putString(KEY_LAST_URL, url).apply()
        }
    }

    override fun onResume() {
        super.onResume()
        if (::webView.isInitialized) webView.onResume()
    }

    override fun onDestroy() {
        activePopupDialog?.dismiss()
        activePopupDialog = null
        super.onDestroy()
    }

    private fun requestRuntimePermissions() {
        val needed = listOf(Manifest.permission.CAMERA).filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (needed.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toTypedArray(), REQ_PERMISSIONS)
        }
    }
}
