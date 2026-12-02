package expo.modules.dorothyinbox

import android.app.Activity
import android.app.ActivityOptions
import android.app.Notification
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.os.Build
import android.service.notification.StatusBarNotification
import android.util.Log

/**
 * Lets a line in Dorothy's "🔎 도로시가 확인했어요" digest jump to the original chat room. A messenger
 * notification carries its own tap action (contentIntent: "open this room"); this remembers it per
 * (app, room) while notification access is on, and fires it when the owner taps the line — the same
 * thing as tapping that notification. When there is none (the notification is gone, or the process
 * restarted and it is no longer on screen) or it no longer works, it opens the messenger itself.
 *
 * Nothing is stored on disk; the intents live only in memory, at most MAX rooms (oldest dropped).
 */
object ConversationOpener {
  private data class Entry(val pkg: String, val app: String, val room: String, val intent: PendingIntent, val time: Long)

  // Keyed by app label + room; newest at the end. Capped so it can't grow without bound.
  private val rooms = LinkedHashMap<String, Entry>()
  // App label → the package that last posted a chat under it (for apps not in InboxStore.APPS).
  private val packages = LinkedHashMap<String, String>()
  private const val MAX = 100

  private fun key(app: String, room: String) = "$app\u0000$room"

  /** Remembers the room's "open" action from a messenger notification (same app/room naming as InboxStore). */
  @Synchronized
  fun register(context: Context, sbn: StatusBarNotification) {
    try {
      if (sbn.packageName == context.packageName) return
      val n = sbn.notification ?: return
      if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
      val extras = n.extras ?: return
      val isChat = n.category == Notification.CATEGORY_MESSAGE || extras.containsKey(Notification.EXTRA_MESSAGES)
      val app = InboxStore.APPS[sbn.packageName] ?: (if (isChat) InboxStore.appLabel(context, sbn.packageName) else null) ?: return

      val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
      val conversation = (extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)
        ?: extras.getCharSequence(Notification.EXTRA_SUB_TEXT))?.toString()?.trim().orEmpty()
      val room = conversation.ifEmpty { title }
      if (room.isEmpty()) return

      packages.remove(app)
      packages[app] = sbn.packageName
      while (packages.size > 40) packages.remove(packages.keys.first())

      val pi = n.contentIntent ?: return
      val k = key(app, room)
      rooms.remove(k) // keep newest at the end
      rooms[k] = Entry(sbn.packageName, app, room, pi, sbn.postTime)
      while (rooms.size > MAX) rooms.remove(rooms.keys.first())
    } catch (t: Throwable) {
      Log.w("DorothyInbox", "register open intent", t)
    }
  }

  /**
   * Opens that room (its notification's tap action), else the messenger app. Returns false only when
   * nothing could be opened.
   */
  fun open(context: Context, activity: Activity?, app: String, room: String): Boolean {
    val a = app.trim()
    val r = room.trim()
    val (entry, pkgHint) = synchronized(this) {
      val exact = rooms[key(a, r)]
      val match = exact ?: rooms.values
        .filter { it.app == a && (it.room.equals(r, ignoreCase = true) || (r.length >= 2 && (it.room.contains(r, ignoreCase = true) || r.contains(it.room, ignoreCase = true)))) }
        .maxByOrNull { it.time }
      Pair(match, match?.pkg ?: packages[a])
    }
    if (entry != null) {
      if (send(context, entry.intent)) return true
      // The intent no longer works (notification cancelled it): forget it and fall back.
      synchronized(this) { rooms.remove(key(entry.app, entry.room)) }
    }
    return launchApp(context, activity, a, pkgHint)
  }

  /** Fires a messenger's PendingIntent. Android 14+ needs the sender (Dorothy, in the foreground) to allow the activity start. */
  @Suppress("DEPRECATION")
  private fun send(context: Context, pi: PendingIntent): Boolean {
    return try {
      if (Build.VERSION.SDK_INT >= 34) {
        val options = ActivityOptions.makeBasic()
        options.setPendingIntentBackgroundActivityStartMode(ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED)
        pi.send(context, 0, null, null, null, null, options.toBundle())
      } else {
        pi.send()
      }
      true
    } catch (e: PendingIntent.CanceledException) {
      false
    } catch (t: Throwable) {
      Log.w("DorothyInbox", "open room", t)
      false
    }
  }

  /** Opens the messenger itself (its launcher screen). Tries every package known under that app name. */
  private fun launchApp(context: Context, activity: Activity?, app: String, pkgHint: String?): Boolean {
    val candidates = LinkedHashSet<String>()
    pkgHint?.let { candidates.add(it) }
    for ((pkg, label) in InboxStore.APPS) if (label == app) candidates.add(pkg)
    if (app.contains('.') && !app.contains(' ')) candidates.add(app) // a raw package name
    val pm = context.packageManager
    for (pkg in candidates) {
      val intent = (pm.getLaunchIntentForPackage(pkg)
        ?: Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(pkg))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        if (activity != null) activity.startActivity(intent) else context.startActivity(intent)
        return true
      } catch (e: ActivityNotFoundException) {
        // not installed — try the next one
      } catch (t: Throwable) {
        Log.w("DorothyInbox", "launch $pkg", t)
      }
    }
    return false
  }
}
