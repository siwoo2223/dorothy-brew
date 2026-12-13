package expo.modules.dorothyinbox

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * 2026-12-13 사장님 요청 - "한국지사가, 또는 kf물류가 문의를 하면 내 카톡 내용에서 바로바로 찾을수
 * 있게": 지켜보는 방(앱에서 정함, 기본 한국지사·KF물류)에 "누구 거예요?" 같은 주인 문의가 오면 앱이
 * 꺼져 있어도 바로 알림을 띄운다. 알림을 누르면 앱이 열리고, 앱이 카톡 기록에서 후보를 찾아 대화에
 * 올린다(ownerHunt.ts). 메시지 글은 폰 밖으로 나가지 않는다. 규칙은 ownerHuntText.ts 의 ASK_RE 와 같게.
 */
object OwnerHuntAlert {
  private const val PREF = "dorothy_owner_hunt"
  private const val CHANNEL = "dorothy-owner-hunt"
  private var idSeq = 7400
  private val DEFAULT_ROOMS = setOf("한국지사", "kf물류", "케이에프물류", "kf logistics", "kflogistics")
  private val ASK = Regex(
    "누구\\s*(꺼|거|것|껀|건|의|화물|물건|박스|짐)|누구\\s*인지|주인|이름\\s*(이\\s*)?(없|안\\s*적|미기재|누락)|이름없음|신원\\s*미상|" +
      "미확인\\s*(화물|박스|입고)|어느\\s*(고객|분|회사|업체)|누가\\s*보낸|unknown\\s*(owner|cargo|box)|who\\s*(owns|sent)",
    RegexOption.IGNORE_CASE,
  )

  fun configure(context: Context, on: Boolean, rooms: List<String>) {
    val clean = rooms.map { it.trim() }.filter { it.length >= 2 }.toSet()
    context.getSharedPreferences(PREF, Context.MODE_PRIVATE).edit()
      .putBoolean("on", on)
      .putStringSet("rooms", clean.ifEmpty { DEFAULT_ROOMS })
      .apply()
  }

  private fun norm(s: String) = s.lowercase().replace(Regex("[\\s_\\-·.()\\[\\]]+"), "")

  fun check(context: Context, conversation: String, sender: String, text: String, app: String) {
    try {
      if (text.isBlank()) return
      val prefs = context.getSharedPreferences(PREF, Context.MODE_PRIVATE)
      if (!prefs.getBoolean("on", true)) return
      val rooms = prefs.getStringSet("rooms", null) ?: DEFAULT_ROOMS
      val room = conversation.ifEmpty { sender }
      val r = norm(room)
      if (r.isEmpty() || rooms.none { val k = norm(it); k.length >= 2 && r.contains(k) }) return
      if (!ASK.containsMatchIn(text)) return
      notify(context, room.ifEmpty { app }, text)
    } catch (t: Throwable) {
      Log.w("DorothyInbox", "owner hunt check", t)
    }
  }

  private fun notify(context: Context, room: String, text: String) {
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(CHANNEL) == null) {
      nm.createNotificationChannel(
        NotificationChannel(CHANNEL, "주인 찾기 문의", NotificationManager.IMPORTANCE_HIGH).apply {
          description = "지사 방에 '누구 화물인지' 문의가 오면 바로 알려 줍니다."
        }
      )
    }
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
    val pi = launch?.let { PendingIntent.getActivity(context, 7400, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE) }
    val body = text.take(160) + "\n눌러서 도로시를 열면 카톡 기록에서 주인 후보를 찾아 드려요."
    val n = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(context.applicationInfo.icon)
      .setContentTitle("📦 주인 문의 — $room")
      .setContentText(text.take(120))
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setAutoCancel(true)
      .apply { if (pi != null) setContentIntent(pi) }
      .build()
    try {
      NotificationManagerCompat.from(context).notify(idSeq++, n)
    } catch (se: SecurityException) {
      Log.w("DorothyInbox", "owner hunt notify blocked", se)
    }
  }
}
