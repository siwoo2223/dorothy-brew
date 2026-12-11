package expo.modules.dorothyinbox

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * Notifications Dorothy posts from the native side (no JS needed, so they work while the app is
 * closed), each kind on its own channel so the owner can mute one without losing the others:
 *  - "입금 계좌 변경 경고": a message asking to pay into a changed/new bank account (a common scam).
 *    Dorothy only warns; she never acts on such a message.
 *  - "도로시 상태": e.g. the reply watcher switched itself off so a wallet app (GCash, Maya) can open.
 */
object DorothyAlerts {
  private const val CH_BANK = "dorothy-bank-warning"
  private const val CH_STATUS = "dorothy-status"
  private const val ID_ACCESSIBILITY_OFF = 9290
  private var bankSeq = 9300

  // Phrases that ask to pay into a different account, in Korean, English and Tagalog (Taglish too).
  // Kept in sync with BANK_CHANGE in src/lib/inbox.ts.
  private val BANK_CHANGE = listOf(
    Regex("""계좌\s*(번호)?\s*(가|를|이|도|는)?\s*(변경|바뀌|바뀐|바꼈|바꿨|바꾸|교체)"""),
    Regex("""(변경된|변경한|바뀐|새|새로운|신규)\s*(입금\s*|은행\s*)?계좌"""),
    Regex("""\b(new|change[ds]?|changing|update[ds]?|updating|different)\s+(of\s+)?((our|my|the|your)\s+)?(bank\s*account|banking\s*details|bank\s*details|account\s*(number|no\.?|details)|beneficiary)""", RegexOption.IGNORE_CASE),
    Regex("""(bank\s*account|banking\s*details|bank\s*details|account\s*(number|details))\s+((has|have)\s+)?(been\s+)?(changed|updated)""", RegexOption.IGNORE_CASE),
    Regex("""\bpay\s+(in)?to\s+this\s+(new\s+)?account\s+instead""", RegexOption.IGNORE_CASE),
    Regex("""\b(bagong|ibang|pinalitang|panibagong)\s+(bank\s+)?(account|acct)\b""", RegexOption.IGNORE_CASE),
    Regex("""\b(pinalitan|pinapalitan|binago|nagbago|nagpalit|palitan|papalitan|magpapalit|lumipat)\s+(na\s+)?(po\s+)?(kami\s+|namin\s+|ko\s+)?(ng|ang|sa)\s+(aming\s+|bank\s+)?(account|acct)\b""", RegexOption.IGNORE_CASE),
    Regex("""\b(change|palit)\s+(ng\s+)?(bank\s+)?(account|acct)\b""", RegexOption.IGNORE_CASE),
  )

  /** True when the text asks to pay into a changed or new account. */
  fun isBankChange(text: String): Boolean = text.isNotBlank() && BANK_CHANGE.any { it.containsMatchIn(text) }

  /** Always-on warning (independent of the owner's keyword list). Safe to call on every new message. */
  fun checkBankChange(context: Context, room: String, sender: String, text: String) {
    try {
      if (!isBankChange(text)) return
      ensureChannel(context, CH_BANK, "입금 계좌 변경 경고", "‘계좌가 바뀌었다’는 메시지가 오면 바로 알려 줍니다.", NotificationManager.IMPORTANCE_HIGH)
      val who = if (sender.isNotEmpty() && sender != room) "$sender ($room)" else room
      val big = "$who: ${text.take(200)}\n\n돈 보내기 전에, 원래 알던 번호로 전화해서 꼭 확인하세요. 도로시는 이 메시지로 아무것도 하지 않아요."
      val n = NotificationCompat.Builder(context, CH_BANK)
        .setSmallIcon(context.applicationInfo.icon)
        .setContentTitle("⚠️ 계좌 변경 요청 · $who")
        .setContentText("돈 보내기 전에 원래 알던 번호로 전화해 확인하세요.")
        .setStyle(NotificationCompat.BigTextStyle().bigText(big))
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setCategory(NotificationCompat.CATEGORY_MESSAGE)
        .setAutoCancel(true)
        .apply { openApp(context)?.let { setContentIntent(it) } }
        .build()
      NotificationManagerCompat.from(context).notify(bankSeq++, n)
    } catch (t: Throwable) {
      // POST_NOTIFICATIONS not granted, or the system refused: never break message capture.
      Log.w("DorothyInbox", "bank alert", t)
    }
  }

  /** Tells the owner an accessibility feature (default: the reply watcher) turned itself off for a wallet app; a tap opens the switch. */
  fun accessibilityOff(context: Context, appName: String, feature: String = "카톡 답장 자동 감지", notifId: Int = ID_ACCESSIBILITY_OFF) {
    try {
      ensureChannel(context, CH_STATUS, "도로시 상태", "도로시 기능이 꺼지거나 켜질 때 알려 줍니다.", NotificationManager.IMPORTANCE_DEFAULT)
      val settings = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      val pi = PendingIntent.getActivity(context, notifId, settings, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      val big = "$appName 쓰시라고 $feature(접근성)를 껐어요. $appName 화면이 막혔다면 한 번 닫고 다시 열어 주세요.\n\n다 쓰시면 여기를 눌러 ‘도로시’를 다시 켜 주세요."
      val n = NotificationCompat.Builder(context, CH_STATUS)
        .setSmallIcon(context.applicationInfo.icon)
        .setContentTitle("🏦 $appName 쓰시라고 $feature 기능을 껐어요")
        .setContentText("다 쓰시면 여기를 눌러 다시 켜 주세요.")
        .setStyle(NotificationCompat.BigTextStyle().bigText(big))
        .setPriority(NotificationCompat.PRIORITY_DEFAULT)
        .setCategory(NotificationCompat.CATEGORY_STATUS)
        .setAutoCancel(true)
        .setContentIntent(pi)
        .build()
      NotificationManagerCompat.from(context).notify(notifId, n)
    } catch (t: Throwable) {
      Log.w("DorothyInbox", "accessibility-off notice", t)
    }
  }

  private fun openApp(context: Context): PendingIntent? {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    return PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun ensureChannel(context: Context, id: String, name: String, desc: String, importance: Int) {
    if (Build.VERSION.SDK_INT < 26) return
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(id) == null) {
      nm.createNotificationChannel(NotificationChannel(id, name, importance).apply { description = desc })
    }
  }
}
