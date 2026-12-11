package expo.modules.dorothyinbox

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.graphics.Rect
import android.os.Bundle
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo

/**
 * "휴대폰 화면 대신 조작" (GitHub #252 ①): lets Dorothy read another app's screen and do ONE action in it
 * (tap, type, scroll, back, open an app). Off until the owner turns it on in Android's accessibility
 * settings. The JS side only ever calls an action after the owner tapped [실행] on a confirm card in chat.
 *
 * Rules kept here too (not only in JS):
 *  - banking / payment / wallet / OTP / authenticator apps and Dorothy itself: no reading, no acting
 *    (Android settings, package installer and permission screens: reading only).
 *  - password fields: their text is never read ("(비밀번호 칸)") and nothing is typed into them.
 *  - node ids are indexes into the most recent dump, tagged with a sequence number; an action for an
 *    older dump, or a node that is no longer on screen, fails with a clear message instead of guessing.
 *
 * While the owner is chatting, Dorothy herself is the app in front. So reading or acting first brings the
 * target app to the front (the one the owner used last, or the one asked for), does its one thing, takes
 * a fresh dump, and brings Dorothy back so the owner sees the result in chat.
 *
 * Wallet apps (GCash, Maya) refuse to open while any accessibility service is on, so — like the reply
 * watcher — this service switches itself off when one comes to the front and posts a notice.
 */
class DorothyPhoneControl : AccessibilityService() {
  @Volatile private var lastPackage: String = ""
  private var steppedAside = false

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    val e = event ?: return
    if (e.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
    val pkg = e.packageName?.toString() ?: return
    WALLETS[pkg]?.let { name ->
      stepAsideFor(name)
      return
    }
    if (pkg != packageName && !IGNORED_FRONT.contains(pkg) && !pkg.contains("inputmethod") && !pkg.contains("keyboard")) lastPackage = pkg
  }

  private fun stepAsideFor(appName: String) {
    if (steppedAside) return
    steppedAside = true
    DorothyAlerts.accessibilityOff(applicationContext, appName, "휴대폰 화면 대신 조작", 9291)
    try {
      disableSelf()
    } catch (t: Throwable) {
      Log.w("DorothyInbox", "phone control disableSelf", t)
    }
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

  /* ───────────── screen ───────────── */

  /** The root of the app window in front (not the keyboard, not the status bar). */
  private fun appRoot(): AccessibilityNodeInfo? {
    try {
      val ws = windows
      val apps = ws.filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION }
      val w = apps.firstOrNull { it.isActive } ?: apps.firstOrNull { it.isFocused } ?: apps.firstOrNull()
      val r = w?.root
      if (r != null) return r
    } catch (t: Throwable) {
      Log.w("DorothyInbox", "phone control windows", t)
    }
    return rootInActiveWindow
  }

  private fun frontPackage(): String = appRoot()?.packageName?.toString().orEmpty()

  private fun waitForFront(pkg: String, timeoutMs: Long): Boolean {
    val until = System.currentTimeMillis() + timeoutMs
    while (System.currentTimeMillis() < until) {
      if (frontPackage() == pkg) return true
      Thread.sleep(150)
    }
    return frontPackage() == pkg
  }

  private fun startPackage(pkg: String): Boolean {
    val intent = packageManager.getLaunchIntentForPackage(pkg) ?: return false
    return try {
      startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      true
    } catch (t: Throwable) {
      Log.w("DorothyInbox", "phone control start $pkg", t)
      false
    }
  }

  /** Brings the app to the front (resuming where it was). True once it is in front. */
  private fun bringToFront(pkg: String): Boolean {
    if (frontPackage() == pkg) return true
    if (!startPackage(pkg)) return false
    return waitForFront(pkg, 4000)
  }

  private fun backToDorothy() {
    startPackage(packageName)
  }

  /** Walks the tree and keeps the nodes worth showing (text, description, clickable, editable, scrollable). */
  private fun collect(root: AccessibilityNodeInfo, pkg: String): Map<String, Any?> {
    val nodes = ArrayList<AccessibilityNodeInfo>()
    val out = ArrayList<Map<String, Any?>>()
    var truncated = false
    val stack = ArrayDeque<Pair<AccessibilityNodeInfo, Int>>()
    stack.addLast(root to 0)
    val r = Rect()
    while (stack.isNotEmpty()) {
      val (n, depth) = stack.removeLast()
      if (!n.isVisibleToUser) continue
      val text = n.text?.toString()?.trim().orEmpty()
      val desc = n.contentDescription?.toString()?.trim().orEmpty()
      val keep = text.isNotEmpty() || desc.isNotEmpty() || n.isClickable || n.isEditable || n.isScrollable || n.isCheckable
      if (keep) {
        if (out.size >= MAX_NODES) {
          truncated = true
          break
        }
        n.getBoundsInScreen(r)
        val id = nodes.size
        nodes.add(n)
        out.add(
          mapOf(
            "id" to id,
            "text" to if (n.isPassword) "(비밀번호 칸)" else text.take(200),
            "desc" to desc.take(120),
            "viewId" to (n.viewIdResourceName ?: "").substringAfter(":id/"),
            "cls" to (n.className?.toString() ?: "").substringAfterLast('.'),
            "clickable" to n.isClickable,
            "editable" to n.isEditable,
            "scrollable" to n.isScrollable,
            "checked" to if (n.isCheckable) n.isChecked else null,
            "password" to n.isPassword,
            "bounds" to listOf(r.left, r.top, r.right, r.bottom),
          )
        )
      }
      if (depth < 40) {
        // Children pushed in reverse so they come out in screen order.
        for (i in n.childCount - 1 downTo 0) n.getChild(i)?.let { stack.addLast(it to depth + 1) }
      }
    }
    val now = synchronized(lock) {
      seq += 1
      lastNodes = nodes
      lastPkg = pkg
      seq
    }
    return mapOf("ok" to true, "seq" to now, "package" to pkg, "nodes" to out, "truncated" to truncated)
  }

  private fun dumpFront(): Map<String, Any?> {
    val root = appRoot() ?: return fail("screen", "화면 내용을 읽지 못했어요(앱이 화면을 알려 주지 않아요).")
    val pkg = root.packageName?.toString().orEmpty()
    if (pkg == packageName) return fail("self", "도로시 자신의 화면은 읽지 않아요.")
    blockedReason(pkg, read = true)?.let { return fail("blocked", it) }
    return collect(root, pkg)
  }

  /** Reads the app the owner used last (or `pkg`), then comes back to Dorothy. */
  fun dump(pkg: String?): Map<String, Any?> {
    val target = pkg?.trim().orEmpty().ifEmpty { if (frontPackage() != packageName) frontPackage() else lastPackage }
    if (target.isEmpty()) return fail("no_app", "어느 앱 화면을 볼지 몰라요. 먼저 그 앱을 한 번 열어 주세요(또는 앱 열기 카드).")
    if (target == packageName) return fail("self", "도로시 자신의 화면은 읽지 않아요.")
    blockedReason(target, read = true)?.let { return fail("blocked", it) }
    val wasDorothy = frontPackage() == packageName
    if (!bringToFront(target)) return fail("open", "그 앱($target)을 앞으로 가져오지 못했어요.")
    Thread.sleep(500)
    val r = dumpFront()
    if (wasDorothy) backToDorothy()
    return r
  }

  /* ───────────── actions ───────────── */

  /** The node `id` from dump `forSeq`, refreshed; or an error map. Brings its app to the front first. */
  private fun nodeFor(forSeq: Int, id: Int): Pair<AccessibilityNodeInfo?, Map<String, Any?>?> {
    val (node, pkg) = synchronized(lock) {
      if (forSeq != seq) return null to fail("stale", "화면 정보가 바뀌었어요(더 새로 본 화면이 있어요). 화면을 다시 보고 카드를 새로 띄워 주세요.")
      if (id < 0 || id >= lastNodes.size) return null to fail("stale", "그 번호($id)의 칸이 없어요. 화면을 다시 봐 주세요.")
      lastNodes[id] to lastPkg
    }
    blockedReason(pkg, read = false)?.let { return null to fail("blocked", it) }
    if (!bringToFront(pkg)) return null to fail("open", "그 앱($pkg)을 앞으로 가져오지 못했어요.")
    Thread.sleep(300)
    if (!node.refresh()) return null to fail("stale", "그 칸이 지금 화면에 없어요(화면이 바뀜). 화면을 다시 보고 카드를 새로 띄워 주세요.")
    val nodePkg = node.packageName?.toString().orEmpty()
    if (nodePkg != pkg) return null to fail("stale", "그 칸이 다른 앱 화면에 있어요. 화면을 다시 봐 주세요.")
    return node to null
  }

  /** After an action: wait a moment, read the new screen, go back to Dorothy. */
  private fun finish(okMessage: String): Map<String, Any?> {
    Thread.sleep(800)
    val screen = try { dumpFront() } catch (t: Throwable) { fail("screen", "결과 화면을 못 읽었어요.") }
    backToDorothy()
    return mapOf("ok" to true, "message" to okMessage, "screen" to screen)
  }

  private fun clickableOf(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
    var n: AccessibilityNodeInfo? = node
    var hops = 0
    while (n != null && hops < 6) {
      if (n.isClickable) return n
      n = n.parent
      hops++
    }
    return null
  }

  fun click(forSeq: Int, id: Int): Map<String, Any?> {
    val (node, err) = nodeFor(forSeq, id)
    if (err != null || node == null) return err ?: fail("stale", "그 칸을 못 찾았어요.")
    val target = clickableOf(node) ?: return backFail("not_clickable", "그 칸은 누를 수 없는 곳이에요.")
    if (!target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return backFail("failed", "눌렀는데 앱이 받아들이지 않았어요.")
    return finish("눌렀어요.")
  }

  fun setText(forSeq: Int, id: Int, text: String): Map<String, Any?> {
    val (node, err) = nodeFor(forSeq, id)
    if (err != null || node == null) return err ?: fail("stale", "그 칸을 못 찾았어요.")
    if (node.isPassword) return backFail("password", "비밀번호 칸에는 도로시가 입력하지 않아요. 사장님이 직접 입력해 주세요.")
    if (!node.isEditable) return backFail("not_editable", "그 칸은 글을 넣는 칸이 아니에요.")
    node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
    val args = Bundle()
    args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
    if (!node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return backFail("failed", "글을 넣었는데 앱이 받아들이지 않았어요.")
    return finish("글을 넣었어요(보내기·확인 버튼은 누르지 않았어요).")
  }

  fun scroll(forSeq: Int, id: Int, direction: String): Map<String, Any?> {
    val down = direction != "up"
    val action = if (down) AccessibilityNodeInfo.ACTION_SCROLL_FORWARD else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
    val target: AccessibilityNodeInfo
    if (id >= 0) {
      val (node, err) = nodeFor(forSeq, id)
      if (err != null || node == null) return err ?: fail("stale", "그 칸을 못 찾았어요.")
      var n: AccessibilityNodeInfo? = node
      var hops = 0
      while (n != null && !n.isScrollable && hops < 8) {
        n = n.parent
        hops++
      }
      target = n ?: return backFail("not_scrollable", "그 칸 근처에 굴릴 수 있는 목록이 없어요.")
    } else {
      val pkg = synchronized(lock) {
        if (forSeq != seq) return fail("stale", "화면 정보가 바뀌었어요. 화면을 다시 봐 주세요.")
        lastPkg
      }
      blockedReason(pkg, read = false)?.let { return fail("blocked", it) }
      if (!bringToFront(pkg)) return fail("open", "그 앱($pkg)을 앞으로 가져오지 못했어요.")
      Thread.sleep(300)
      val root = appRoot() ?: return backFail("screen", "화면 내용을 읽지 못했어요.")
      target = firstScrollable(root, 0) ?: return backFail("not_scrollable", "이 화면에는 굴릴 수 있는 목록이 없어요.")
    }
    if (!target.performAction(action)) return backFail("failed", "더 굴릴 수 없어요(끝이거나 앱이 받아들이지 않음).")
    return finish(if (down) "아래로 굴렸어요." else "위로 굴렸어요.")
  }

  private fun firstScrollable(n: AccessibilityNodeInfo, depth: Int): AccessibilityNodeInfo? {
    if (n.isScrollable && n.isVisibleToUser) return n
    if (depth > 30) return null
    for (i in 0 until n.childCount) {
      val c = n.getChild(i) ?: continue
      firstScrollable(c, depth + 1)?.let { return it }
    }
    return null
  }

  /** Back in the app the owner used last (never in Dorothy). */
  fun back(): Map<String, Any?> {
    val pkg = synchronized(lock) { lastPkg }.ifEmpty { lastPackage }
    if (pkg.isEmpty() || pkg == packageName) return fail("no_app", "어느 앱에서 뒤로 갈지 몰라요. 먼저 화면을 봐 주세요.")
    if (!bringToFront(pkg)) return fail("open", "그 앱($pkg)을 앞으로 가져오지 못했어요.")
    Thread.sleep(300)
    if (!performGlobalAction(GLOBAL_ACTION_BACK)) return backFail("failed", "뒤로 가기가 되지 않았어요.")
    Thread.sleep(500)
    // Back may have left the app: read whatever is in front now, unless that is a blocked app or Dorothy.
    val front = frontPackage()
    if (front.isEmpty() || front == packageName || blockedReason(front, read = true) != null) {
      backToDorothy()
      return mapOf("ok" to true, "message" to "뒤로 갔어요.", "screen" to fail("screen", "뒤로 간 뒤의 화면은 읽지 않았어요."))
    }
    return finish("뒤로 갔어요.")
  }

  fun home(): Map<String, Any?> {
    if (!performGlobalAction(GLOBAL_ACTION_HOME)) return fail("failed", "홈 화면으로 가지 못했어요.")
    Thread.sleep(500)
    backToDorothy()
    return mapOf("ok" to true, "message" to "홈 화면으로 보냈어요(앱은 뒤에 그대로 있어요).")
  }

  fun launch(pkg: String): Map<String, Any?> {
    if (pkg == packageName) return fail("self", "도로시 자신은 열지 않아요.")
    blockedReason(pkg, read = false)?.let { return fail("blocked", it) }
    if (packageManager.getLaunchIntentForPackage(pkg) == null) return fail("not_installed", "그 앱($pkg)이 이 휴대폰에 없거나 열 수 없어요.")
    if (!startPackage(pkg)) return fail("open", "그 앱($pkg)을 열지 못했어요.")
    if (!waitForFront(pkg, 6000)) {
      backToDorothy()
      return fail("open", "그 앱($pkg)이 앞으로 나오지 않았어요(로딩이 길거나 다른 화면이 떴어요).")
    }
    lastPackage = pkg
    Thread.sleep(1200)
    return finish("앱을 열었어요.")
  }

  private fun backFail(code: String, message: String): Map<String, Any?> {
    backToDorothy()
    return fail(code, message)
  }

  companion object {
    private const val MAX_NODES = 150

    private val WALLETS = mapOf(
      "com.globe.gcash.android" to "GCash",
      "com.paymaya" to "Maya",
    )

    // Things that come to the front but are not "the app the owner was using".
    private val IGNORED_FRONT = setOf("com.android.systemui", "android")

    // Kept in sync with BLOCKED_PATTERNS / READ_ONLY_PACKAGES in src/lib/phoneControl.ts.
    private val BLOCKED = listOf(
      Regex("bank"), Regex("pay"), Regex("wallet"), Regex("otp"), Regex("authenticator"), Regex("auth\\b"),
      Regex("gcash"), Regex("maya"), Regex("toss"), Regex("kakaobank"), Regex("coin"), Regex("crypto"),
      Regex("binance"), Regex("upbit"), Regex("bithumb"), Regex("bitget"), Regex("metamask"), Regex("trustwallet"),
      Regex("securities"), Regex("invest"), Regex("vault"), Regex("password"), Regex("1password"), Regex("lastpass"),
      Regex("bitwarden"), Regex("com\\.dorothybrew"),
    )
    private val READ_ONLY = setOf(
      "com.android.settings", "com.samsung.android.settings", "com.android.packageinstaller",
      "com.google.android.packageinstaller", "com.android.permissioncontroller", "com.google.android.permissioncontroller",
    )

    private val lock = Any()
    private var seq = 0
    private var lastNodes: List<AccessibilityNodeInfo> = emptyList()
    private var lastPkg = ""

    @Volatile
    private var instance: DorothyPhoneControl? = null

    /** Why Dorothy may not read (read=true) or act in (read=false) this app; null when allowed. */
    fun blockedReason(pkg: String, read: Boolean): String? {
      val p = pkg.lowercase()
      if (p.isEmpty()) return null
      if (BLOCKED.any { it.containsMatchIn(p) }) return "은행·결제·지갑·인증(OTP) 앱이나 도로시 자신은 도로시가 보거나 조작하지 않아요($pkg). 사장님이 직접 해 주세요."
      if (!read && READ_ONLY.contains(p)) return "휴대폰 설정·앱 설치·권한 화면은 도로시가 누르거나 바꾸지 않아요(보기만). 사장님이 직접 해 주세요."
      return null
    }

    fun fail(code: String, message: String): Map<String, Any?> = mapOf("ok" to false, "error" to code, "message" to message)

    private fun off(): Map<String, Any?> = fail("off", "휴대폰 화면 대신 조작이 꺼져 있어요(접근성 설정에서 ‘도로시 화면 대신 조작’을 켜야 해요).")

    fun isRunning(): Boolean = instance != null

    private inline fun withService(block: (DorothyPhoneControl) -> Map<String, Any?>): Map<String, Any?> {
      val s = instance ?: return off()
      return try {
        block(s)
      } catch (t: Throwable) {
        Log.w("DorothyInbox", "phone control", t)
        fail("error", "하지 못했어요: ${t.message ?: t.javaClass.simpleName}")
      }
    }

    fun dumpScreen(pkg: String?): Map<String, Any?> = withService { it.dump(pkg) }
    fun clickNode(forSeq: Int, id: Int): Map<String, Any?> = withService { it.click(forSeq, id) }
    fun setNodeText(forSeq: Int, id: Int, text: String): Map<String, Any?> = withService { it.setText(forSeq, id, text) }
    fun scrollNode(forSeq: Int, id: Int, direction: String): Map<String, Any?> = withService { it.scroll(forSeq, id, direction) }
    fun goBack(): Map<String, Any?> = withService { it.back() }
    fun goHome(): Map<String, Any?> = withService { it.home() }
    fun launchApp(pkg: String): Map<String, Any?> = withService { it.launch(pkg) }

    /** Turns this service off from inside the app. */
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
