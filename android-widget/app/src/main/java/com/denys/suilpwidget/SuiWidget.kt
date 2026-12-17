package com.denys.suilpwidget

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.*
import androidx.glance.action.clickable
import androidx.glance.appwidget.*
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.layout.*
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import org.json.JSONObject
import java.util.Locale
import kotlin.math.abs

private val BG = Color(0xFF12161C)
private val FG = Color(0xFFE8EDF3)
private val MUTED = Color(0xFF8A94A3)
private val GREEN = Color(0xFF3DDC84)
private val RED = Color(0xFFFF5C5C)
private val DIVIDER = Color(0xFF2A313C)
private val AMBER = Color(0xFFFFB84D)

private val SMALL = DpSize(110.dp, 40.dp)
private val LARGE = DpSize(250.dp, 40.dp)

fun usd(v: Double): String = String.format(Locale.US, "$%,.0f", v)
fun signedUsd(v: Double): String = (if (v >= 0) "+" else "-") + String.format(Locale.US, "$%,.0f", abs(v))
fun signedPct(v: Double): String = (if (v >= 0) "+" else "-") + String.format(Locale.US, "%.2f%%", abs(v))

class SuiWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Responsive(setOf(SMALL, LARGE))

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val data = Store.data(context)
        val err = Store.error(context)
        val at = Store.fetchedAt(context)
        provideContent { Content(data, err, at) }
    }

    @Composable
    private fun Content(d: JSONObject?, err: String?, fetchedAt: Long) {
        val large = LocalSize.current.width >= LARGE.width
        val ctx = LocalContext.current
        val app = Store.findApp(ctx, Store.appLabel(ctx))
        val launch = app?.let { ctx.packageManager.getLaunchIntentForPackage(it.packageName) }
        val open = if (launch != null) actionStartActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)) else actionStartActivity(Intent(Intent.ACTION_VIEW, Uri.parse(Store.baseUrl(ctx))))
        Box(
            modifier = GlanceModifier.fillMaxSize().background(BG).padding(horizontal = 14.dp, vertical = 8.dp).clickable(open),
            contentAlignment = Alignment.CenterStart,
        ) {
            if (d == null) {
                Text(err?.let { "Offline: $it" } ?: "Loading…", style = TextStyle(color = ColorProvider(MUTED), fontSize = 12.sp))
                return@Box
            }
            val net = d.optDouble("net", 0.0)
            val d24 = d.optJSONObject("delta24")
            val abs24 = d24?.optDouble("abs", 0.0)
            val pct24 = d24?.optDouble("pct", 0.0)
            val c24 = if ((abs24 ?: 0.0) >= 0) GREEN else RED
            val stale = err != null || System.currentTimeMillis() - fetchedAt > 60 * 60 * 1000
            // Stale: show when the last good update was, so it is clear how old the numbers are.
            val title = "Net worth" + if (stale && fetchedAt > 0) " · " + java.text.SimpleDateFormat(
                if (System.currentTimeMillis() - fetchedAt > 20 * 60 * 60 * 1000) "dd.MM HH:mm" else "HH:mm", Locale.US
            ).format(java.util.Date(fetchedAt)) else if (stale) " · offline" else ""
            val titleColor = if (stale) AMBER else MUTED

            val hf = d.optJSONObject("minHf")
            val lp = d.optJSONObject("lp")
            val out = lp?.optInt("out", 0) ?: 0
            val inRange = ((lp?.optInt("total", 0) ?: 0) - out).coerceAtLeast(0)
            val hfVal = hf?.optDouble("hf")
            val hfColor = if (hfVal == null) MUTED else if (hfVal < 1.3) RED else if (hfVal < 1.6) AMBER else GREEN

            @Composable
            fun badge() {
                if (abs24 != null && pct24 != null) {
                    Box(modifier = GlanceModifier.background(ColorProvider(c24.copy(alpha = 0.18f))).cornerRadius(8.dp).padding(horizontal = 8.dp, vertical = 2.dp)) {
                        Text("${signedUsd(abs24)} · ${signedPct(pct24).trimStart('+', '-')}", style = TextStyle(color = ColorProvider(c24), fontSize = 12.sp, fontWeight = FontWeight.Medium))
                    }
                } else {
                    Text("24h —", style = TextStyle(color = ColorProvider(MUTED), fontSize = 13.sp))
                }
            }

            if (!large) {
                Column {
                    Text(title, style = TextStyle(color = ColorProvider(titleColor), fontSize = 11.sp))
                    Text(usd(net), style = TextStyle(color = ColorProvider(FG), fontSize = 22.sp, fontWeight = FontWeight.Bold))
                    badge()
                }
            } else {
                Row(modifier = GlanceModifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = GlanceModifier.defaultWeight()) {
                        Text(title, style = TextStyle(color = ColorProvider(titleColor), fontSize = 10.sp))
                        Text(usd(net), style = TextStyle(color = ColorProvider(FG), fontSize = 22.sp, fontWeight = FontWeight.Bold))
                        badge()
                    }
                    Box(modifier = GlanceModifier.width(1.dp).fillMaxHeight().background(ColorProvider(DIVIDER))) {}
                    Spacer(GlanceModifier.width(12.dp))
                    Column(modifier = GlanceModifier.defaultWeight()) {
                        Row(modifier = GlanceModifier.fillMaxWidth()) {
                            Stat("Min HF", hfVal?.let { String.format(Locale.US, "%.2f", it) } ?: "—", hfColor)
                            Stat("Unclaimed", usd(d.optDouble("unclaimed", 0.0)), FG)
                        }
                        Spacer(GlanceModifier.height(4.dp))
                        Row(modifier = GlanceModifier.fillMaxWidth()) {
                            Stat("In range", "$inRange", GREEN)
                            Stat("Out", "$out", if (out > 0) RED else MUTED)
                        }
                    }
                }
            }
        }
    }

    @Composable
    private fun RowScope.Stat(label: String, value: String, color: Color) {
        Column(modifier = GlanceModifier.defaultWeight()) {
            Text(label, style = TextStyle(color = ColorProvider(MUTED), fontSize = 10.sp))
            Text(value, style = TextStyle(color = ColorProvider(color), fontSize = 14.sp, fontWeight = FontWeight.Bold))
        }
    }
}

class SuiWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = SuiWidget()

    // Backup trigger: the system's own widget update (every 30 min) re-arms the background job and
    // fetches now, in case the phone's battery saver stopped the 15-min job.
    override fun onUpdate(context: Context, appWidgetManager: android.appwidget.AppWidgetManager, appWidgetIds: IntArray) {
        super.onUpdate(context, appWidgetManager, appWidgetIds)
        RefreshWorker.schedule(context)
        RefreshWorker.now(context)
    }

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        RefreshWorker.schedule(context)
        RefreshWorker.now(context)
    }
}

class SuiWidgetLargeReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = SuiWidget()

    // Backup trigger: the system's own widget update (every 30 min) re-arms the background job and
    // fetches now, in case the phone's battery saver stopped the 15-min job.
    override fun onUpdate(context: Context, appWidgetManager: android.appwidget.AppWidgetManager, appWidgetIds: IntArray) {
        super.onUpdate(context, appWidgetManager, appWidgetIds)
        RefreshWorker.schedule(context)
        RefreshWorker.now(context)
    }

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        RefreshWorker.schedule(context)
        RefreshWorker.now(context)
    }
}
