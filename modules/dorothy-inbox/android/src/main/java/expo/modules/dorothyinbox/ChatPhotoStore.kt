package expo.modules.dorothyinbox

import android.app.Notification
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import android.service.notification.StatusBarNotification
import android.util.Log
import org.json.JSONObject
import java.io.File

/**
 * 2026-12-13 사장님 요청 - "사진으로 들어오는 경우가 있으니까 그것도 따로 정리": 메신저(카톡 등)
 * 알림에 사진이 같이 실려 오면 그 사진을 앱 안(filesDir/chat_photos)에 작게 저장하고 방·보낸 사람·
 * 시각을 적어 둔다. 도로시는 이걸 방별로 보여 주고, 사진 속 주문서를 읽어 신원미상 화물과 맞춘다.
 *
 * 알림에 사진이 안 실리는 경우(앱·설정에 따라 "사진" 글자만 옴)는 저장할 사진이 없다 - 그때는
 * 도로시가 "사진만 온 방"으로 따로 보여 준다(글 쪽에서 처리). 두 가지 경로를 시도한다:
 *   1) MessagingStyle 메시지 묶음의 이미지 uri(type image/...) - 열 권한이 없으면 조용히 건너뜀
 *   2) BigPicture 스타일의 EXTRA_PICTURE 비트맵
 * 최근 30일·최대 300장만 둔다(오래된 것부터 지움). 휴대폰 밖으로 보내지 않는다.
 */
object ChatPhotoStore {
  private const val DIR = "chat_photos"
  private const val INDEX = "index.jsonl"
  private const val MAX_ITEMS = 300
  private const val MAX_AGE_MS = 30L * 24 * 3600 * 1000
  private const val MAX_SIDE = 1280
  private val seen = LinkedHashSet<String>()

  private fun dir(context: Context): File = File(context.filesDir, DIR).apply { mkdirs() }

  fun capture(context: Context, sbn: StatusBarNotification) {
    if (sbn.packageName == context.packageName) return
    val app = InboxStore.APPS[sbn.packageName] ?: return
    val n = sbn.notification ?: return
    if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
    val extras = n.extras ?: return
    val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
    val room = (extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)
      ?: extras.getCharSequence(Notification.EXTRA_SUB_TEXT))?.toString()?.trim().orEmpty().ifEmpty { title }
    if (room.isEmpty()) return
    if (seen.isEmpty()) loadKeys(context)

    @Suppress("DEPRECATION")
    val messages = extras.getParcelableArray(Notification.EXTRA_MESSAGES)
    if (!messages.isNullOrEmpty()) {
      for (m in messages) {
        val b = m as? Bundle ?: continue
        val type = b.getString("type").orEmpty()
        @Suppress("DEPRECATION")
        val uri = b.getParcelable<Uri>("uri") ?: continue
        if (!type.startsWith("image/")) continue
        val time = b.getLong("time").takeIf { it > 0 } ?: sbn.postTime
        val sender = b.getCharSequence("sender")?.toString()?.trim().orEmpty().ifEmpty { title }
        val key = "$app|$room|$time|$uri"
        if (seen.contains(key)) continue
        val bmp = runCatching { decodeUri(context, uri) }.onFailure { Log.i("DorothyInbox", "photo uri not readable") }.getOrNull() ?: continue
        save(context, key, app, room, sender, time, bmp)
      }
    }

    @Suppress("DEPRECATION")
    val picture = runCatching { extras.get(Notification.EXTRA_PICTURE) as? Bitmap }.getOrNull()
    if (picture != null && picture.width > 0 && picture.height > 0) {
      val key = "$app|$room|pic|${fingerprint(picture)}"
      if (!seen.contains(key)) save(context, key, app, room, title, sbn.postTime, picture)
    }
  }

  private fun decodeUri(context: Context, uri: Uri): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= MAX_SIDE) sample *= 2
    val opts = BitmapFactory.Options().apply { inSampleSize = sample }
    return context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
  }

  /** 같은 사진이 알림 갱신마다 다시 오는 것을 거르는 작은 지문(크기 + 몇 점의 색). */
  private fun fingerprint(b: Bitmap): String {
    val sb = StringBuilder("${b.width}x${b.height}")
    for (i in 1..4) for (j in 1..4) {
      sb.append(':').append(Integer.toHexString(b.getPixel(b.width * i / 5, b.height * j / 5)))
    }
    return sb.toString()
  }

  private fun save(context: Context, key: String, app: String, room: String, sender: String, time: Long, src: Bitmap) {
    try {
      val scale = minOf(1.0, MAX_SIDE.toDouble() / maxOf(src.width, src.height))
      val bmp = if (scale < 1.0) Bitmap.createScaledBitmap(src, (src.width * scale).toInt().coerceAtLeast(1), (src.height * scale).toInt().coerceAtLeast(1), true) else src
      val d = dir(context)
      val name = "p_${time}_${Integer.toHexString(key.hashCode())}.jpg"
      File(d, name).outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 82, it) }
      val o = JSONObject().put("key", key).put("time", time).put("app", app).put("room", room).put("sender", sender).put("file", name)
      File(d, INDEX).appendText(o.toString() + "\n")
      seen.add(key)
      while (seen.size > 600) seen.remove(seen.first())
      prune(context)
    } catch (e: Throwable) {
      Log.w("DorothyInbox", "save chat photo", e)
    }
  }

  private fun loadKeys(context: Context) {
    val f = File(dir(context), INDEX)
    if (!f.exists()) return
    f.readLines().takeLast(600).forEach { line -> runCatching { seen.add(JSONObject(line).getString("key")) } }
  }

  private fun prune(context: Context) {
    val d = dir(context)
    val f = File(d, INDEX)
    if (!f.exists()) return
    val cutoff = System.currentTimeMillis() - MAX_AGE_MS
    val rows = f.readLines().mapNotNull { runCatching { JSONObject(it) }.getOrNull() }
    val keep = rows.filter { it.optLong("time") >= cutoff }.takeLast(MAX_ITEMS)
    if (keep.size == rows.size) return
    val keepFiles = keep.map { it.optString("file") }.toSet()
    rows.forEach { r -> val nm = r.optString("file"); if (nm.isNotEmpty() && nm !in keepFiles) File(d, nm).delete() }
    f.writeText(keep.joinToString("") { it.toString() + "\n" })
  }

  /** 최근 사진 목록(오래된 것부터). uri 는 file:// 경로. */
  fun read(context: Context, sinceMs: Long, limit: Int): List<Map<String, Any>> {
    val d = dir(context)
    val f = File(d, INDEX)
    if (!f.exists()) return emptyList()
    return f.readLines().mapNotNull { line ->
      runCatching {
        val o = JSONObject(line)
        if (o.getLong("time") < sinceMs) return@runCatching null
        val file = File(d, o.optString("file"))
        if (!file.exists()) return@runCatching null
        mapOf(
          "time" to o.getLong("time").toDouble(),
          "app" to o.optString("app"),
          "room" to o.optString("room"),
          "sender" to o.optString("sender"),
          "uri" to Uri.fromFile(file).toString(),
        )
      }.getOrNull()
    }.takeLast(limit)
  }
}
