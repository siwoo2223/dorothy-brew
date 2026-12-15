package expo.modules.dorothyinbox

import android.app.Notification
import android.content.Context
import android.os.Bundle
import android.service.notification.StatusBarNotification
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.util.PriorityQueue

/**
 * Messenger notifications saved as JSON lines in the app's private storage. The app reads these when
 * the user asks Dorothy to sum things up. KakaoTalk ones also go to the company server, but only when
 * the owner turned that on in Settings (see PhoneUplink).
 */
object InboxStore {
  /**
   * Known messengers, with friendly names. Any other app is read too when its notification is a chat
   * message (CATEGORY_MESSAGE or MessagingStyle), so new messengers work without an update.
   */
  val APPS = mapOf(
    "com.kakao.talk" to "카카오톡",
    "com.facebook.orca" to "Messenger",
    "com.facebook.mlite" to "Messenger",
    "com.viber.voip" to "Viber",
    "com.whatsapp" to "WhatsApp",
    "com.whatsapp.w4b" to "WhatsApp Business",
    "org.telegram.messenger" to "Telegram",
    "jp.naver.line.android" to "LINE",
    "com.tencent.mm" to "WeChat",
    "com.instagram.android" to "Instagram",
    "com.discord" to "Discord",
    "com.Slack" to "Slack",
    "com.microsoft.teams" to "Teams",
    "com.samsung.android.messaging" to "문자",
    "com.google.android.apps.messaging" to "문자",
  )

  private const val FILE = "dorothy-inbox.jsonl"
  /**
   * Chats imported from export files (e.g. KakaoTalk "대화 내보내기") and notifications that aged out of
   * the recent file (see prune); kept regardless of age. The app also backs this file up to Drive.
   * Once it passes MAX_HISTORY_BYTES it is renamed to dorothy-history-<n>.jsonl (n = 1, 2, …) and a new
   * one starts: history is never trimmed, and every file stays searchable (see rotateHistoryIfFull).
   */
  private const val HISTORY = "dorothy-history.jsonl"
  private const val MAX_HISTORY_BYTES = 40L * 1024 * 1024
  private val ROTATED = Regex("^dorothy-history-(\\d+)\\.jsonl$")
  /** How much of the history file's end to scan for keys when moving pruned entries (dedupe a retried prune). */
  private const val HISTORY_TAIL_SCAN = 4L * 1024 * 1024
  private const val KEEP_MS = 14L * 24 * 60 * 60 * 1000
  private const val MAX_BYTES = 2L * 1024 * 1024

  // Verification codes are useless for planning and sensitive; never store them.
  private val OTP = Regex("(인증|verification|OTP|passcode|code|코드|일회용)", RegexOption.IGNORE_CASE)
  private val DIGITS = Regex("\\b\\d{4,8}\\b")

  // Apps re-post the same notification as new messages arrive; remember what was already saved.
  private val seen = LinkedHashSet<String>()

  private fun file(context: Context) = File(context.filesDir, FILE)

  @Synchronized
  fun capture(context: Context, sbn: StatusBarNotification) {
    if (sbn.packageName == context.packageName) return
    val n = sbn.notification
    if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
    val extras = n.extras ?: return
    val isChat = n.category == Notification.CATEGORY_MESSAGE || extras.containsKey(Notification.EXTRA_MESSAGES)
    val app = APPS[sbn.packageName] ?: (if (isChat) appLabel(context, sbn.packageName) else null) ?: return
    val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
    val conversation = (extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)
      ?: extras.getCharSequence(Notification.EXTRA_SUB_TEXT))?.toString()?.trim().orEmpty()

    val entries = mutableListOf<JSONObject>()
    @Suppress("DEPRECATION")
    val messages = extras.getParcelableArray(Notification.EXTRA_MESSAGES)
    if (!messages.isNullOrEmpty()) {
      for (m in messages) {
        val b = m as? Bundle ?: continue
        val text = b.getCharSequence("text")?.toString()?.trim().orEmpty()
        val sender = b.getCharSequence("sender")?.toString()?.trim().orEmpty().ifEmpty { title }
        val time = b.getLong("time").takeIf { it > 0 } ?: sbn.postTime
        entry(sbn.packageName, app, conversation.ifEmpty { title }, sender, text, time, exactTime = true)?.let(entries::add)
      }
    } else {
      val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
        ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString()?.trim().orEmpty()
      entry(sbn.packageName, app, conversation.ifEmpty { title }, title, text, sbn.postTime, exactTime = false)?.let(entries::add)
    }
    if (entries.isEmpty()) return

    val f = file(context)
    if (seen.isEmpty()) loadRecentKeys(f)
    val fresh = entries.filter { seen.add(it.getString("key")) }
    if (fresh.isEmpty()) return
    while (seen.size > 500) seen.remove(seen.first())
    f.appendText(fresh.joinToString("") { it.toString() + "\n" })
    if (f.length() > MAX_BYTES) prune(context, f)

    // Real-time keyword alerts on each genuinely new message.
    for (o in fresh) {
      PhoneUplink.offer(context, sbn.packageName, o)
      KeywordAlert.check(context, o.optString("conversation"), o.optString("sender"), o.optString("text"), o.optString("app"))
      OwnerHuntAlert.check(context, o.optString("conversation"), o.optString("sender"), o.optString("text"), o.optString("app"))
    }
  }

  // Without per-message times (exactTime false) an updated notification gets a new post time, so the key leaves it out.
  fun appLabel(context: Context, pkg: String): String = runCatching {
    val pm = context.packageManager
    pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
  }.getOrDefault(pkg)

  private fun entry(pkg: String, app: String, conversation: String, sender: String, text: String, time: Long, exactTime: Boolean): JSONObject? {
    if (text.isEmpty()) return null
    if (OTP.containsMatchIn(text) && DIGITS.containsMatchIn(text)) return null
    return JSONObject()
      .put("key", "$pkg|$conversation|$sender|$text|${if (exactTime) time else 0}")
      .put("time", time)
      .put("app", app)
      .put("conversation", conversation)
      .put("sender", sender)
      .put("text", text.take(2000))
  }

  private fun loadRecentKeys(f: File) {
    if (!f.exists()) return
    f.readLines().takeLast(500).forEach { line ->
      runCatching { JSONObject(line).optString("key") }.getOrNull()?.takeIf { it.isNotEmpty() }?.let(seen::add)
    }
  }

  /**
   * Keeps the recent file small (last 14 days, at most 3000 lines and 3/4 of MAX_BYTES). Pruning down to
   * that low watermark, rather than to just under MAX_BYTES, leaves room for many captures before the next
   * prune (otherwise long messages could make every capture prune). Entries that drop out are no longer
   * deleted: they move to the permanent HISTORY file first (deduped by key), so captured chats older than
   * 14 days stay searchable and get backed up. History is written before the recent file is rewritten, so a
   * crash in between can only duplicate (caught by the key check next time), never lose.
   */
  private fun prune(context: Context, f: File) {
    val cutoff = System.currentTimeMillis() - KEEP_MS
    val lines = f.readLines().filter { it.isNotBlank() }
    val recent = lines.filter { line -> runCatching { JSONObject(line).getLong("time") >= cutoff }.getOrDefault(false) }
    // Newest lines first, until 3000 lines or the byte budget.
    val budget = MAX_BYTES * 3 / 4
    var bytes = 0L
    var from = recent.size
    while (from > 0 && recent.size - from < 3000) {
      val next = bytes + recent[from - 1].toByteArray(Charsets.UTF_8).size + 1
      if (next > budget) break
      bytes = next
      from--
    }
    val kept = recent.subList(from, recent.size)
    val keptSet = HashSet(kept)
    val dropped = lines.filter { it !in keptSet }
    if (dropped.isNotEmpty()) {
      runCatching { moveToHistory(context, dropped) }
    }
    f.writeText(kept.joinToString("") { "$it\n" })
  }

  /** Appends pruned notification lines to HISTORY, skipping keys already near its end. */
  private fun moveToHistory(context: Context, dropped: List<String>) {
    val h = File(context.filesDir, HISTORY)
    val known = HashSet<String>()
    if (h.exists() && h.length() > 0) {
      // Only the tail can hold an earlier copy of these lines (a prune that was interrupted).
      RandomAccessFile(h, "r").use { raf ->
        val start = maxOf(0L, raf.length() - HISTORY_TAIL_SCAN)
        val buf = ByteArray((raf.length() - start).toInt())
        raf.seek(start)
        raf.readFully(buf)
        String(buf, Charsets.UTF_8).split('\n').forEach { line ->
          runCatching { JSONObject(line).optString("key") }.getOrNull()?.takeIf { it.isNotEmpty() }?.let(known::add)
        }
      }
    }
    val out = StringBuilder()
    for (line in dropped) {
      val o = runCatching { JSONObject(line) }.getOrNull() ?: continue
      val key = o.optString("key")
      if (key.isEmpty() || !known.add(key)) continue
      out.append(o.toString()).append('\n')
    }
    if (out.isNotEmpty()) h.appendText(out.toString())
    rotateHistoryIfFull(context)
  }

  /** Rotated (full) history files with their numbers, oldest first. They never change after rotation. */
  private fun rotatedHistory(context: Context): List<Pair<Int, File>> =
    (context.filesDir.listFiles() ?: emptyArray())
      .mapNotNull { f -> ROTATED.matchEntire(f.name)?.groupValues?.get(1)?.toIntOrNull()?.let { it to f } }
      .sortedBy { it.first }

  /** Every history file, oldest first: the rotated ones, then the live one (which may not exist yet). */
  private fun historyFiles(context: Context): List<File> =
    rotatedHistory(context).map { it.second } + File(context.filesDir, HISTORY)

  /**
   * When the live history file passes MAX_HISTORY_BYTES, renames it to the next dorothy-history-<n>.jsonl
   * so the next write starts a new file. Nothing is deleted (it used to drop the oldest quarter, imported
   * chats included, and the Drive copy was then overwritten with the shorter file).
   */
  private fun rotateHistoryIfFull(context: Context) {
    val h = File(context.filesDir, HISTORY)
    if (!h.exists() || h.length() <= MAX_HISTORY_BYTES) return
    val next = (rotatedHistory(context).lastOrNull()?.first ?: 0) + 1
    h.renameTo(File(context.filesDir, "dorothy-history-$next.jsonl"))
  }

  /** A 64-bit FNV-1a hash of a dedupe key: remembering every saved key as a number keeps memory small. */
  private fun keyHash(key: String): Long {
    var h = -0x340d631b7bdddcdbL // 0xcbf29ce484222325
    for (ch in key) {
      h = h xor ch.code.toLong()
      h *= 0x100000001b3L
    }
    return h
  }

  @Synchronized
  fun read(context: Context, sinceMs: Long, limit: Int): List<Map<String, Any>> {
    val f = file(context)
    if (!f.exists()) return emptyList()
    return f.readLines().mapNotNull { line ->
      runCatching {
        val o = JSONObject(line)
        if (o.getLong("time") < sinceMs) null else toMap(o)
      }.getOrNull()
    }.takeLast(limit)
  }

  private fun toMap(o: JSONObject): Map<String, Any> = mapOf(
    "time" to o.getLong("time").toDouble(),
    "app" to o.getString("app"),
    "conversation" to o.optString("conversation"),
    "sender" to o.optString("sender"),
    "text" to o.getString("text"),
  )

  /** Adds messages parsed from an export file. Returns how many were new (dedupes against every history file). */
  @Synchronized
  fun importChats(context: Context, messages: List<Map<String, Any>>): Int {
    val f = File(context.filesDir, HISTORY)
    val known = HashSet<Long>()
    for (h in historyFiles(context)) {
      if (!h.exists()) continue
      h.forEachLine { line -> runCatching { JSONObject(line).optString("key") }.getOrNull()?.let { known.add(keyHash(it)) } }
    }
    val lines = StringBuilder()
    var added = 0
    for (m in messages) {
      val text = (m["text"] as? String)?.trim().orEmpty()
      val time = (m["time"] as? Number)?.toLong() ?: continue
      if (text.isEmpty()) continue
      val app = m["app"] as? String ?: "가져온 대화"
      val conversation = m["conversation"] as? String ?: ""
      val sender = m["sender"] as? String ?: ""
      val key = "$app|$conversation|$sender|$text|$time"
      if (!known.add(keyHash(key))) continue
      lines.append(
        JSONObject().put("key", key).put("time", time).put("app", app).put("conversation", conversation)
          .put("sender", sender).put("text", text.take(4000)).toString()
      ).append('\n')
      added++
    }
    if (lines.isNotEmpty()) f.appendText(lines.toString())
    rotateHistoryIfFull(context)
    return added
  }

  private class Match(val time: Long, val file: Int, val line: Int, val o: JSONObject)

  /** Older first: by message time, then file (oldest history first, the recent file last), then line. */
  private val OLDER_FIRST = compareBy<Match>({ it.time }, { it.file }, { it.line })

  /**
   * Searches saved notifications and imported chats (every history file) for a word. Files are streamed
   * line by line, newest file first, and only the newest `limit` matches are kept while reading, so a
   * common word in a big history doesn't fill memory. Returns them oldest first (newest matches last).
   */
  @Synchronized
  fun search(context: Context, keyword: String, sinceMs: Long, limit: Int): List<Map<String, Any>> {
    if (limit <= 0) return emptyList()
    val needle = keyword.lowercase()
    val files = historyFiles(context) + file(context) // oldest first
    val kept = PriorityQueue(limit + 1, OLDER_FIRST) // head = the oldest match kept
    for (rank in files.indices.reversed()) {
      val f = files[rank]
      if (!f.exists()) continue
      var lineNo = 0
      f.forEachLine { line ->
        lineNo++
        if (!line.lowercase().contains(needle)) return@forEachLine
        val o = runCatching { JSONObject(line) }.getOrNull() ?: return@forEachLine
        val time = runCatching { o.getLong("time") }.getOrNull() ?: return@forEachLine
        if (time < sinceMs) return@forEachLine
        val m = Match(time, rank, lineNo, o)
        if (kept.size >= limit && OLDER_FIRST.compare(m, kept.peek()) <= 0) return@forEachLine
        kept.add(m)
        if (kept.size > limit) kept.poll()
      }
    }
    return kept.sortedWith(OLDER_FIRST).mapNotNull { runCatching { toMap(it.o) }.getOrNull() }
  }

  /** Line counts of rotated history files (they never change), keyed by name and size. */
  private val rotatedCounts = HashMap<String, Pair<Long, Int>>()

  private fun countLines(f: File): Int =
    if (f.exists()) f.useLines { lines -> lines.count { it.isNotBlank() } } else 0

  /** Saved history lines in every history file, counted by streaming (never loads a file whole). */
  @Synchronized
  fun historyCount(context: Context): Int {
    var total = 0
    for ((_, f) in rotatedHistory(context)) {
      val size = f.length()
      val cached = rotatedCounts[f.name]
      total += if (cached != null && cached.first == size) cached.second else countLines(f).also { rotatedCounts[f.name] = size to it }
    }
    return total + countLines(File(context.filesDir, HISTORY))
  }

  @Synchronized
  fun count(context: Context): Int {
    val f = file(context)
    return if (f.exists()) f.readLines().count { it.isNotBlank() } else 0
  }

  @Synchronized
  fun clear(context: Context) {
    file(context).delete()
    for (f in historyFiles(context)) f.delete()
    rotatedCounts.clear()
    seen.clear()
  }
}
