package com.denys.suilpwidget

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import android.os.Bundle
import android.view.Gravity
import android.widget.*

class MainActivity : Activity() {
    private var healthUpdater: (() -> Unit)? = null

    override fun onResume() {
        super.onResume()
        healthUpdater?.invoke()
        RefreshWorker.schedule(this)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = (16 * resources.displayMetrics.density).toInt()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad * 2, pad, pad)
            setBackgroundColor(Color.parseColor("#12161C"))
        }
        fun label(t: String) = TextView(this).apply { text = t; setTextColor(Color.parseColor("#8A94A3")); textSize = 12f }
        fun input(v: String) = EditText(this).apply { setText(v); setTextColor(Color.WHITE); setSingleLine() }
        val url = input(Store.baseUrl(this))
        val wallet = input(Store.wallet(this)).apply { hint = "empty = all wallets summed"; setHintTextColor(Color.GRAY) }
        val appName = input(Store.appLabel(this))
        val status = TextView(this).apply { setTextColor(Color.parseColor("#E8EDF3")); gravity = Gravity.START; setPadding(0, pad, 0, 0) }
        val save = Button(this).apply {
            text = "Save & refresh"
            setOnClickListener {
                Store.saveSettings(this@MainActivity, url.text.toString(), wallet.text.toString(), appName.text.toString())
                RefreshWorker.schedule(this@MainActivity)
                RefreshWorker.now(this@MainActivity)
                status.text = "Saved. Widget refreshes in a few seconds.\n" + Store.describeApp(this@MainActivity, appName.text.toString())
            }
        }
        root.addView(TextView(this).apply { text = "SuiLP Widget"; setTextColor(Color.WHITE); textSize = 22f })
        root.addView(label("Server URL")); root.addView(url)
        root.addView(label("Wallet address")); root.addView(wallet)
        root.addView(label("App to open on tap (installed app name, e.g. SUI LP)")); root.addView(appName)
        root.addView(save); root.addView(status)

        // Health: when the widget last got data, and whether the phone may stop its background refresh.
        val health = TextView(this).apply { setTextColor(Color.parseColor("#E8EDF3")); setPadding(0, pad, 0, 0) }
        val battery = Button(this).apply {
            text = "Allow background refresh"
            setOnClickListener {
                try {
                    startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
                } catch (e: Exception) {
                    startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                }
            }
        }
        fun refreshHealth() {
            val at = Store.fetchedAt(this)
            val ago = if (at == 0L) "never" else "${(System.currentTimeMillis() - at) / 60000} min ago"
            val err = Store.error(this)?.let { "\nLast error: $it (is Tailscale connected?)" } ?: ""
            val pm = getSystemService(PowerManager::class.java)
            val free = pm?.isIgnoringBatteryOptimizations(packageName) == true
            health.text = "Last update: $ago$err\nBackground refresh: " + if (free) "allowed" else "may be paused by battery saver"
            battery.visibility = if (free) android.view.View.GONE else android.view.View.VISIBLE
        }
        root.addView(health); root.addView(battery)
        healthUpdater = ::refreshHealth
        root.addView(TextView(this).apply {
            setTextColor(Color.parseColor("#8A94A3")); textSize = 12f; setPadding(0, pad, 0, 0)
            text = "Long-press the home screen → Widgets → SuiLP Widget. Needs Tailscale connected."
        })
        setContentView(ScrollView(this).apply { addView(root) })
    }
}
