package com.denys.suilpwidget

import android.content.Context
import androidx.glance.appwidget.updateAll
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

object Fetcher {
    /** Returns true on success. Stores last good data; on failure keeps old data and records error. */
    suspend fun refresh(ctx: Context): Boolean {
        val base = Store.baseUrl(ctx)
        val w = Store.wallet(ctx)
        val q = if (w.isNotEmpty()) "?wallet=" + URLEncoder.encode(w, "UTF-8") else ""
        return try {
            val conn = URL("$base/api/widget$q").openConnection() as HttpURLConnection
            conn.connectTimeout = 8000
            conn.readTimeout = 12000
            val code = conn.responseCode
            if (code != 200) throw RuntimeException("HTTP $code")
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            conn.disconnect()
            Store.saveData(ctx, body)
            Store.clearError(ctx)
            true
        } catch (e: Exception) {
            Store.saveError(ctx, e.message ?: e.javaClass.simpleName)
            false
        } finally {
            SuiWidget().updateAll(ctx)
        }
    }
}
