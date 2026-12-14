package com.tfpos.shell

import android.util.Base64
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject
import java.net.InetSocketAddress
import java.net.Socket

/**
 * Bridge exposed to the web app as `window.AndroidPrint`.
 * Sends raw ESC/POS bytes straight to a network printer over TCP:9100.
 *
 * Async by design: the JS side passes a callId and gets the result back through
 * `window.__printResult(callId, result)` so the WebView never blocks on socket I/O.
 */
class PrintBridge(private val webView: WebView) {

    companion object {
        private const val TAG = "PrintBridge"
        private const val CONNECT_TIMEOUT_MS = 6000
        private const val MAX_ATTEMPTS = 3
        private const val RETRY_DELAY_MS = 800L
    }

    @JavascriptInterface
    fun printRaw(callId: String, ip: String, port: Int, dataB64: String) {
        Thread {
            val result = sendWithRetry(ip, if (port > 0) port else 9100, dataB64)
            postResult(callId, result)
        }.start()
    }

    /** Reachability probe — also wakes printers that sleep in WiFi power-save. */
    @JavascriptInterface
    fun probe(callId: String, ip: String, port: Int) {
        Thread {
            val result = try {
                Socket().use { s ->
                    s.connect(InetSocketAddress(ip, if (port > 0) port else 9100), CONNECT_TIMEOUT_MS)
                }
                "OK"
            } catch (e: Exception) {
                "ERR:${e.javaClass.simpleName}: ${e.message}"
            }
            postResult(callId, result)
        }.start()
    }

    @JavascriptInterface
    fun isAvailable(): Boolean = true

    /**
     * เลขเวอร์ชันของแอป (versionCode) ให้หน้าเว็บเช็คได้
     * หน้า Cashier ใช้เลขนี้ปิดกั้นแอปรุ่นเก่าไม่ให้แตะคิวพิมพ์
     */
    @JavascriptInterface
    fun appVersion(): Int = BuildConfig.VERSION_CODE

    /**
     * Printers on WiFi drop into power-save and refuse the first connection.
     * Retrying is what makes this reliable in the shop.
     */
    private fun sendWithRetry(ip: String, port: Int, dataB64: String): String {
        val bytes = try {
            Base64.decode(dataB64, Base64.DEFAULT)
        } catch (e: Exception) {
            return "ERR:bad base64: ${e.message}"
        }

        var lastError = "unknown"
        for (attempt in 1..MAX_ATTEMPTS) {
            try {
                Socket().use { s ->
                    s.tcpNoDelay = true
                    s.connect(InetSocketAddress(ip, port), CONNECT_TIMEOUT_MS)
                    s.getOutputStream().apply {
                        write(bytes)
                        flush()
                    }
                    // Give the printer a moment to drain before the socket closes,
                    // otherwise the tail of a long raster can be cut off.
                    Thread.sleep(300)
                }
                Log.i(TAG, "printed to $ip:$port on attempt $attempt (${bytes.size} bytes)")
                return "OK"
            } catch (e: Exception) {
                lastError = "${e.javaClass.simpleName}: ${e.message}"
                Log.w(TAG, "attempt $attempt to $ip:$port failed - $lastError")
                if (attempt < MAX_ATTEMPTS) Thread.sleep(RETRY_DELAY_MS)
            }
        }
        return "ERR:$lastError"
    }

    private fun postResult(callId: String, result: String) {
        val js = "window.__printResult && window.__printResult(" +
                "${JSONObject.quote(callId)},${JSONObject.quote(result)})"
        webView.post { webView.evaluateJavascript(js, null) }
    }
}
