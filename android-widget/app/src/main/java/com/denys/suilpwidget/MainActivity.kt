package com.denys.suilpwidget

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.widget.*

class MainActivity : Activity() {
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
        root.addView(TextView(this).apply {
            setTextColor(Color.parseColor("#8A94A3")); textSize = 12f; setPadding(0, pad, 0, 0)
            text = "Long-press the home screen → Widgets → SuiLP Widget. Needs Tailscale connected."
        })
        setContentView(ScrollView(this).apply { addView(root) })
    }
}
