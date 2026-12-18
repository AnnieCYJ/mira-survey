package com.miraringfashion.app

import android.content.Intent
import android.net.Uri
import android.os.Environment
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.TimeUnit

import okhttp3.OkHttpClient
import okhttp3.Request

/**
 * App 内「下载并安装」原生桥（替代原来「跳系统浏览器下载」的中转方案）。
 * - downloadAndInstall(apkUrl)：下载 APK 到应用私有外部存储 Download 目录，
 *   用 FileProvider 生成 content:// URI，拉起系统安装器（ACTION_VIEW + apk mime）。
 * - 下载进度通过 RCTDeviceEventEmitter 周期性发 "AppUpdaterProgress" 事件（{progress,bytes,total}）。
 * 安装本身仍由系统弹一次用户确认（Android 8+ 安全要求，无法绕过）；覆盖安装保留 App 数据。
 *
 * ★ 2026-12-18 修复（用户：下载一直 0%、安装器不弹）：
 *   1. 改用 OkHttp 下载 —— 它自带 Happy Eyeballs 式多地址回退（IPv6 连不上自动换 IPv4），
 *      解决「手机有 IPv6 但到 Cloudflare 完全黑洞，HttpURLConnection 只试第一个地址卡死」的问题。
 *   2. 断点续传：中断后带 Range 重连续传（服务器不支持 Range 且返回 200 时从头重来）。
 *   3. 自动重试最多 5 次，网络抖动/读超时不再整次失败。
 *   4. 下载放到独立线程，不再阻塞 RN bridge。
 */
class AppUpdaterModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "AppUpdater"

    private fun emitProgress(percent: Int, bytes: Long, total: Long) {
        val map = Arguments.createMap()
        map.putInt("progress", percent)
        map.putDouble("bytes", bytes.toDouble())
        map.putDouble("total", total.toDouble())
        reactContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit("AppUpdaterProgress", map)
    }

    private fun startInstall(file: File) {
        val uri = FileProvider.getUriForFile(
            reactContext.applicationContext,
            "${reactContext.packageName}.fileprovider",
            file,
        )
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        reactContext.applicationContext.startActivity(intent)
    }

    @ReactMethod
    fun downloadAndInstall(apkUrl: String, promise: Promise) {
        val dir = reactContext.applicationContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
            ?: reactContext.applicationContext.getExternalFilesDir(null)
        if (dir == null) {
            promise.reject("NO_STORAGE", "找不到可写存储目录")
            return
        }
        val outFile = File(dir, "mira-update.apk")

        Thread {
            val client = OkHttpClient.Builder()
                .connectTimeout(12, TimeUnit.SECONDS)
                .readTimeout(45, TimeUnit.SECONDS)
                .retryOnConnectionFailure(true)
                .build()
            try {
                // 已下载过的部分直接续传（上次中断的半包）
                var downloaded = if (outFile.exists()) outFile.length() else 0L
                var total = -1L
                var lastPct = -1
                var attempt = 0
                var done = false
                while (!done) {
                    attempt++
                    if (attempt > 5) throw Exception("网络不稳定，下载多次中断，请换个网络重试")
                    val rb = Request.Builder().url(apkUrl)
                    if (downloaded > 0) rb.header("Range", "bytes=$downloaded-")
                    val resp = client.newCall(rb.build()).execute()
                    val body = resp.body
                    if (!resp.isSuccessful || body == null) {
                        resp.close()
                        throw Exception("下载失败：HTTP ${resp.code}")
                    }
                    val len = body.contentLength()
                    val resuming = resp.code == 206 && downloaded > 0
                    if (resp.code == 200 && downloaded > 0 && len > 0) {
                        // 服务器不支持 Range，返回整包：从头重来
                        outFile.delete()
                        downloaded = 0
                    }
                    total = if (resuming && len > 0) downloaded + len else if (len > 0) len else total
                    val input = body.byteStream()
                    val output = FileOutputStream(outFile, resuming)
                    val buffer = ByteArray(1 shl 16)
                    var read: Int
                    try {
                        while (input.read(buffer).also { read = it } != -1) {
                            output.write(buffer, 0, read)
                            downloaded += read
                            if (total > 0) {
                                val pct = ((downloaded * 100) / total).toInt()
                                if (pct != lastPct) {
                                    lastPct = pct
                                    emitProgress(pct, downloaded, total)
                                }
                            }
                        }
                        output.flush()
                        if (total > 0 && downloaded < total) throw Exception("连接中断（$downloaded/$total）")
                        done = true
                    } catch (e: Exception) {
                        // 读写中断：保留已下字节，下一轮带 Range 续传
                    } finally {
                        try { output.close() } catch (_: Exception) {}
                        try { input.close() } catch (_: Exception) {}
                        resp.close()
                    }
                }
                emitProgress(100, downloaded, total)
                startInstall(outFile)
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("DOWNLOAD_FAILED", e.message ?: "下载失败")
            }
        }.start()
    }
}
