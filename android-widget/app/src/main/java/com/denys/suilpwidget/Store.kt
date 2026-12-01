package com.denys.suilpwidget

import android.content.Context
import org.json.JSONObject

const val DEFAULT_URL = "http://100.111.122.104:4173"

object Store {
    private fun p(c: Context) = c.getSharedPreferences("suilp", Context.MODE_PRIVATE)
    fun baseUrl(c: Context): String = p(c).getString("url", DEFAULT_URL) ?: DEFAULT_URL
    fun wallet(c: Context): String = p(c).getString("wallet", "") ?: ""
    fun appLabel(c: Context): String = p(c).getString("appLabel", "SUI LP") ?: "SUI LP"
    fun saveSettings(c: Context, url: String, wallet: String, appLabel: String) {
        p(c).edit().putString("url", url.trim().trimEnd('/')).putString("wallet", wallet.trim())
            .putString("appLabel", appLabel.trim()).apply()
    }

    /** Finds an installed launcher app (e.g. the Chrome-installed PWA "SUI LP") by its label. */
    fun findApp(c: Context, label: String): android.content.ComponentName? {
        if (label.isBlank()) return null
        val i = android.content.Intent(android.content.Intent.ACTION_MAIN).addCategory(android.content.Intent.CATEGORY_LAUNCHER)
        return c.packageManager.queryIntentActivities(i, 0)
            .firstOrNull { it.loadLabel(c.packageManager).toString().equals(label, ignoreCase = true) && it.activityInfo.packageName != c.packageName }
            ?.let { android.content.ComponentName(it.activityInfo.packageName, it.activityInfo.name) }
    }
    fun saveData(c: Context, json: String) { p(c).edit().putString("data", json).putLong("fetchedAt", System.currentTimeMillis()).apply() }
    fun saveError(c: Context, msg: String) { p(c).edit().putString("error", msg).apply() }
    fun clearError(c: Context) { p(c).edit().remove("error").apply() }
    fun error(c: Context): String? = p(c).getString("error", null)
    fun data(c: Context): JSONObject? = try { p(c).getString("data", null)?.let { JSONObject(it) } } catch (_: Exception) { null }
    fun fetchedAt(c: Context): Long = p(c).getLong("fetchedAt", 0L)
}
