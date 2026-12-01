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

    private fun launchers(c: Context) = c.packageManager.queryIntentActivities(
        android.content.Intent(android.content.Intent.ACTION_MAIN).addCategory(android.content.Intent.CATEGORY_LAUNCHER), 0
    ).filter { it.activityInfo.packageName != c.packageName }

    /** Finds an installed launcher app (e.g. the Chrome-installed PWA "Sui LP") by label: exact match first, then "contains". */
    fun findApp(c: Context, label: String): android.content.ComponentName? {
        val l = label.trim()
        if (l.isEmpty()) return null
        val all = launchers(c).map { it to it.loadLabel(c.packageManager).toString() }
        val hit = all.firstOrNull { it.second.equals(l, ignoreCase = true) } ?: all.firstOrNull { it.second.contains(l, ignoreCase = true) }
        return hit?.first?.let { android.content.ComponentName(it.activityInfo.packageName, it.activityInfo.name) }
    }

    /** Human-readable diagnostics for the settings screen. */
    fun describeApp(c: Context, label: String): String {
        val found = findApp(c, label)
        if (found != null) return "Tap opens: ${found.packageName}"
        val sui = launchers(c).map { it.loadLabel(c.packageManager).toString() }.filter { it.contains("sui", ignoreCase = true) || it.contains("lp", ignoreCase = true) }
        return "No app named \"$label\" visible to the widget (tap falls back to browser). Similar apps: " + (if (sui.isEmpty()) "none" else sui.joinToString())
    }

    fun saveData(c: Context, json: String) { p(c).edit().putString("data", json).putLong("fetchedAt", System.currentTimeMillis()).apply() }
    fun saveError(c: Context, msg: String) { p(c).edit().putString("error", msg).apply() }
    fun clearError(c: Context) { p(c).edit().remove("error").apply() }
    fun error(c: Context): String? = p(c).getString("error", null)
    fun data(c: Context): JSONObject? = try { p(c).getString("data", null)?.let { JSONObject(it) } } catch (_: Exception) { null }
    fun fetchedAt(c: Context): Long = p(c).getLong("fetchedAt", 0L)
}
