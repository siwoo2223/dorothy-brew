package expo.modules.dorothyinbox

import android.accessibilityservice.AccessibilityService
import android.graphics.Rect
import android.os.Build
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

/**
 * Watches messenger apps (KakaoTalk etc.) to notice when the OWNER sends a message, so Dorothy can
 * auto-clear a "회신 대기" without being told. Limited to messenger packages (see android:packageNames),
 * records only {app, room-hint, time} — never the message text — and runs only after accessibility is
 * granted.
 *
 * KakaoTalk's view ids change between releases, so detection uses signals that do not depend on them:
 *   1) the chat input going from a real draft to empty in one go (the box clears on send). An empty
 *      box reports its HINT text ("메시지 입력" …) as its text, so the hint counts as empty;
 *   2) the typed text appearing as a NEW on-screen bubble (one more non-editable node with exactly
 *      that text than before) — also used to confirm very short drafts like "네", which a backspace
 *      could empty just as well;
 *   3) a click on a control labelled like "send" (전송 / 보내기 / Send) while the input had text.
 * The room name is captured best-effort from the SHORT texts in the top strip of the screen.
 *
 * Wallet apps (GCash, Maya) refuse to open while any accessibility service is on, so when one comes to
 * the front the service turns itself off and posts a notification that leads back to the switch
 * (Android lets only the owner turn it back on).
 *
 * A debug toggle (SentStore.setDebug) logs what the service actually receives from a messenger, so a
 * phone where detection misses can be tuned from real data instead of guesswork.
 */
class DorothyReplyListener : AccessibilityService() {
  // The last REAL text in the chat input (never the hint): what the owner is about to send.
  private var draft: String = ""
  private var draftPkg: String = ""
  // How many non-editable nodes on screen already showed exactly `draft` (old bubbles); -1 = not counted yet.
  private var draftBase: Int = -1
  // A short draft that was just cleared; it counts as sent only if a NEW bubble with it shows up soon.
  private var pending: String = ""
  private var pendingPkg: String = ""
  private var pendingBase: Int = -1
  private var pendingUntil: Long = 0L
  private var lastRecordAt: Long = 0L
  private var steppedAside = false

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    val e = event ?: return
    val pkg = e.packageName?.toString() ?: return
    WALLETS[pkg]?.let { name ->
      if (e.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) stepAsideFor(name)
      return
    }
    if (!InboxStore.APPS.containsKey(pkg)) return
    val debug = SentStore.debugEnabled(applicationContext)
    try {
      when (e.eventType) {
        AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED -> {
          val node = e.source ?: return
          if (!node.isEditable) return
          val raw = e.text?.joinToString(" ")?.trim().orEmpty()
          val hint = showsHint(node, raw)
          val text = if (hint) "" else raw
          if (debug) SentStore.debug(applicationContext, if (hint) "input(hint)" else "input", raw)
          if (text.isNotEmpty()) {
            if (text != draft) {
              draft = text
              draftBase = -1
            }
            draftPkg = pkg
          } else if (draft.isNotEmpty() && draftPkg == pkg) {
            onCleared(pkg, e.removedCount)
          }
        }
        AccessibilityEvent.TYPE_VIEW_CLICKED -> {
          val node = e.source ?: return
          val label = ((node.contentDescription ?: "").toString() + " " + (node.text ?: "").toString()).trim()
          if (debug) SentStore.debug(applicationContext, "click", label)
          if (draft.isNotEmpty() && draftPkg == pkg && SEND_WORDS.any { label.lowercase().contains(it) }) {
            recordSend(pkg, "sendbtn")
            draft = ""
            draftBase = -1
          }
        }
        AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED -> checkBubble(pkg, rebase = false)
        // A new screen (another room, a popup): count its bubbles afresh instead of comparing them
        // with the previous screen's, or an old message there would look like a fresh send.
        AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED -> checkBubble(pkg, rebase = true)
      }
    } catch (t: Throwable) {
      Log.w("DorothyInbox", "reply watch", t)
    }
  }

  /** True when the input is empty and only showing its placeholder (the hint is reported as text). */
  private fun showsHint(node: AccessibilityNodeInfo, text: String): Boolean {
    if (text.isEmpty() || Build.VERSION.SDK_INT < 26) return false
    if (node.isShowingHintText) return true
    val hint = node.hintText?.toString()?.trim().orEmpty()
    return hint.isNotEmpty() && hint == text
  }

  /** The input went from a real draft to empty. A whole draft (2+ letters) wiped in one go is a send. */
  private fun onCleared(pkg: String, removedCount: Int) {
    val sent = draft
    val base = draftBase
    draft = ""
    draftBase = -1
    val wholeAtOnce = removedCount < 0 || removedCount >= sent.length
    if (SentStore.debugEnabled(applicationContext)) SentStore.debug(applicationContext, "cleared", "지운 ${removedCount}자 / 입력 ${sent.length}자")
    if (sent.length >= 2 && wholeAtOnce) {
      recordSend(pkg, "clear")
      pending = ""
    } else {
      // "네" or a partial wipe: a backspace looks the same, so wait for its bubble to appear.
      pending = sent
      pendingPkg = pkg
      pendingBase = base
      pendingUntil = System.currentTimeMillis() + 5000
    }
  }

  /** Confirms a send when one MORE bubble with the draft's exact text is on screen than before. */
  private fun checkBubble(pkg: String, rebase: Boolean) {
    val now = System.currentTimeMillis()
    if (pending.isNotEmpty() && now > pendingUntil) pending = ""
    val watchPending = pending.isNotEmpty() && pendingPkg == pkg && pendingBase >= 0
    val watchDraft = draft.isNotEmpty() && draftPkg == pkg
    if (!watchPending && !watchDraft) return
    val root = rootInActiveWindow ?: return
    try {
      if (watchPending && countBubbles(root, pending, 0) > pendingBase) {
        recordSend(pkg, "bubble")
        pending = ""
      }
      if (watchDraft) {
        val c = countBubbles(root, draft, 0)
        if (draftBase < 0 || rebase) {
          draftBase = c
        } else if (c > draftBase) {
          recordSend(pkg, "bubble")
          draft = ""
          draftBase = -1
        }
      }
    } finally {
      @Suppress("DEPRECATION") root.recycle()
    }
  }

  /** A wallet app came to the front: say so, then switch this service off so the wallet will open. */
  private fun stepAsideFor(appName: String) {
    if (steppedAside) return
    steppedAside = true
    DorothyAlerts.accessibilityOff(applicationContext, appName)
    try {
      disableSelf()
    } catch (t: Throwable) {
      Log.w("DorothyInbox", "disableSelf", t)
    }
  }

  private fun recordSend(pkg: String, how: String) {
    val now = System.currentTimeMillis()
    // The signals can double-fire for one message; collapse them.
    if (now - lastRecordAt < 4000) return
    lastRecordAt = now
    val hints = roomHints()
    if (SentStore.debugEnabled(applicationContext)) SentStore.debug(applicationContext, "SENT($how)", hints.joinToString(" / "))
    SentStore.record(applicationContext, pkg, InboxStore.APPS[pkg] ?: pkg, hints, now)
  }

  /** How many non-editable nodes hold exactly the given text (sent messages show up as such bubbles). */
  private fun countBubbles(node: AccessibilityNodeInfo?, target: String, depth: Int): Int {
    if (node == null || depth > 40) return 0
    val t = node.text?.toString()?.trim()
    var n = if (!t.isNullOrEmpty() && !node.isEditable && t == target) 1 else 0
    for (i in 0 until node.childCount) n += countBubbles(node.getChild(i), target, depth + 1)
    return n
  }

  /** Short texts in the top ~18% of the screen — that's where the room/person title sits. */
  private fun roomHints(): List<String> {
    val root = rootInActiveWindow ?: return emptyList()
    return try {
      val screen = Rect()
      root.getBoundsInScreen(screen)
      val limitY = screen.top + (screen.height() * 0.18).toInt()
      val out = ArrayList<String>()
      collectTop(root, out, limitY, Rect(), 0)
      out.distinct().take(4)
    } finally {
      @Suppress("DEPRECATION")
      root.recycle()
    }
  }

  private fun collectTop(node: AccessibilityNodeInfo?, out: MutableList<String>, limitY: Int, r: Rect, depth: Int) {
    if (node == null || out.size >= 8 || depth > 25) return
    val t = node.text?.toString()?.trim()
    if (!t.isNullOrEmpty() && t.length in 1..24 && !t.contains('\n')) {
      node.getBoundsInScreen(r)
      if (r.top in 0..limitY) out.add(t)
    }
    for (i in 0 until node.childCount) collectTop(node.getChild(i), out, limitY, r, depth + 1)
  }

  override fun onInterrupt() {}

  override fun onServiceConnected() {
    super.onServiceConnected()
    instance = this
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    super.onDestroy()
  }

  companion object {
    private val SEND_WORDS = listOf("전송", "보내기", "send")

    // Wallet apps that refuse to open while an accessibility service is on (package -> name).
    // They are also listed in res/xml/dorothy_reply_config.xml so the service sees them open.
    private val WALLETS = mapOf(
      "com.globe.gcash.android" to "GCash",
      "com.paymaya" to "Maya",
    )

    // Keep a reference to the running service so the app can turn accessibility off in one tap
    // (banking apps like GCash/Maya refuse to run while any accessibility service is enabled).
    @Volatile
    private var instance: DorothyReplyListener? = null

    /** Turns this accessibility service off from inside the app. Returns true if it was running. */
    fun disableNow(): Boolean {
      val s = instance ?: return false
      return try {
        s.disableSelf()
        true
      } catch (e: Throwable) {
        false
      }
    }
  }
}
