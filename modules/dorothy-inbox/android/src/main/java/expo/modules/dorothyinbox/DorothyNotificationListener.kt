package expo.modules.dorothyinbox

import android.app.Notification
import android.os.Handler
import android.os.Looper
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log

/** Runs whenever a notification is posted, even while the app is closed, once notification access is granted. */
class DorothyNotificationListener : NotificationListenerService() {
  private val handler = Handler(Looper.getMainLooper())

  override fun onNotificationPosted(sbn: StatusBarNotification) {
    try {
      InboxStore.capture(applicationContext, sbn)
    } catch (e: Throwable) {
      Log.w("DorothyInbox", "Could not save notification", e)
    }
    // Keep pictures that arrive inside chat notifications (order sheets etc.) for Dorothy to read.
    try {
      ChatPhotoStore.capture(applicationContext, sbn)
    } catch (e: Throwable) {
      Log.w("DorothyInbox", "Could not save chat photo", e)
    }
    // Remember the chat's quick-reply action so Dorothy can reply straight into the room.
    try {
      NotificationReplier.register(applicationContext, sbn)
    } catch (e: Throwable) {
      Log.w("DorothyInbox", "Could not register reply action", e)
    }
    // Remember the room's own "open" action so a digest line in Dorothy can jump to that chat.
    try {
      ConversationOpener.register(applicationContext, sbn)
    } catch (e: Throwable) {
      Log.w("DorothyInbox", "Could not register open action", e)
    }
  }

  // On (re)connect, pick up reply actions from notifications already on screen, so replying works
  // right after the app/phone starts without waiting for a new message.
  override fun onListenerConnected() {
    PhoneUplink.flushSoon(applicationContext)
    try {
      activeNotifications?.forEach {
        NotificationReplier.register(applicationContext, it)
        ConversationOpener.register(applicationContext, it)
      }
    } catch (e: Throwable) {
      Log.w("DorothyInbox", "scan active notifications", e)
    }
  }

  /**
   * A messenger took its own chat notification away (REASON_APP_CANCEL: the owner opened that room on
   * the phone or PC, or answered from the notification) or the owner tapped it open (REASON_CLICK).
   * Remembered as "room opened" so a reply detected right after can be matched to this room. Swiping
   * a notification away (REASON_CANCEL) is not counted. Android 8+ only (older phones never call this).
   */
  override fun onNotificationRemoved(sbn: StatusBarNotification?, rankingMap: RankingMap?, reason: Int) {
    try {
      val s = sbn ?: return
      if (reason != REASON_APP_CANCEL && reason != REASON_CLICK) return
      val app = InboxStore.APPS[s.packageName] ?: return
      val room = roomOf(s) ?: return
      val pkg = s.packageName
      val at = System.currentTimeMillis()
      // Some apps cancel and re-post a room's notification when a new message arrives; that is not
      // the owner opening the room. Wait a moment and skip it if the room's notification is back.
      handler.postDelayed({
        try {
          val back = activeNotifications?.any { it.packageName == pkg && roomOf(it) == room } ?: true
          if (!back) SentStore.recordSeen(applicationContext, pkg, app, room, at)
        } catch (e: Throwable) {
          Log.w("DorothyInbox", "seen check", e)
        }
      }, 2500)
    } catch (e: Throwable) {
      Log.w("DorothyInbox", "notification removed", e)
    }
  }

  /** The chat room a messenger notification belongs to (group-summary notifications are skipped). */
  private fun roomOf(sbn: StatusBarNotification): String? {
    val n = sbn.notification ?: return null
    if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return null
    val extras = n.extras ?: return null
    val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
    val conversation = (extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)
      ?: extras.getCharSequence(Notification.EXTRA_SUB_TEXT))?.toString()?.trim().orEmpty()
    return conversation.ifEmpty { title }.takeIf { it.isNotEmpty() }
  }
}
