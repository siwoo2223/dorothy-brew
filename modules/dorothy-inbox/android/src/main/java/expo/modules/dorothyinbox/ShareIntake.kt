package expo.modules.dorothyinbox

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.MimeTypeMap
import java.io.File
import java.io.FileOutputStream

/**
 * "공유 → 도로시": photos, text, PDFs and Excel/Word files shared INTO Dorothy from another app
 * (a schedule photo or a message from KakaoTalk). They arrive as a SEND / SEND_MULTIPLE intent whose
 * files are content:// streams that can be read only while that intent is alive, so each one is
 * copied into the app's cache (cache/dorothy-share) where the JS side reads it like a picked file.
 * Large photos are shrunk to a size Claude accepts. Nothing leaves the phone from here.
 */
object ShareIntake {
  private const val DIR = "dorothy-share"
  private const val TAKEN = "expo.modules.dorothyinbox.SHARE_TAKEN"
  private const val MAX_FILES = 8
  private const val MAX_FILE_BYTES = 25L * 1024 * 1024
  private const val MAX_TEXT = 20000
  private const val MAX_SIDE = 2000
  private const val MAX_IMAGE_BYTES = 3L * 1024 * 1024
  private const val KEEP_MS = 24L * 60 * 60 * 1000

  // A share delivered while the app was already open (onNewIntent); read before the launch intent.
  @Volatile
  private var pending: Intent? = null

  /** A share that has not been read yet. Relaunching from Recents replays the old intent, so skip that. */
  fun isShare(intent: Intent?): Boolean {
    if (intent == null) return false
    if (intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE) return false
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return false
    return !intent.getBooleanExtra(TAKEN, false)
  }

  /** Keeps a share that reached the running app. Returns true when it is one. */
  fun offer(intent: Intent?): Boolean {
    if (!isShare(intent)) return false
    pending = intent
    return true
  }

  /**
   * Reads the waiting share (the newest one first, else the intent that launched the app), copies
   * its files into the cache, and marks it read. Null when nothing was shared.
   * Shape: { id, text, files: [{ uri, name, mimeType, size }], skipped: [name] }.
   */
  @Synchronized
  fun take(context: Context, launch: Intent?): Map<String, Any>? {
    val fresh = pending
    pending = null
    val intent = fresh?.takeIf { isShare(it) } ?: launch?.takeIf { isShare(it) } ?: return null
    intent.putExtra(TAKEN, true)
    cleanOld(context)

    val stamp = System.currentTimeMillis()
    val dir = File(File(context.cacheDir, DIR), stamp.toString()).apply { mkdirs() }
    val text = sharedText(intent).take(MAX_TEXT)
    val files = ArrayList<Map<String, Any>>()
    val skipped = ArrayList<String>()
    val uris = streams(intent)
    for ((i, uri) in uris.withIndex()) {
      if (files.size >= MAX_FILES) {
        skipped.add(displayName(context, uri) ?: "파일 ${i + 1}")
        continue
      }
      try {
        val copied = copy(context, uri, intent.type, dir, i)
        if (copied == null) skipped.add(displayName(context, uri) ?: "파일 ${i + 1}") else files.add(copied)
      } catch (t: Throwable) {
        Log.w("DorothyInbox", "share copy", t)
        skipped.add(displayName(context, uri) ?: "파일 ${i + 1}")
      }
    }
    if (text.isEmpty() && files.isEmpty() && skipped.isEmpty()) return null
    return mapOf("id" to stamp.toString(), "text" to text, "files" to files, "skipped" to skipped)
  }

  private fun sharedText(intent: Intent): String {
    val parts = ArrayList<String>()
    val single = runCatching { intent.getCharSequenceExtra(Intent.EXTRA_TEXT) }.getOrNull()?.toString()?.trim()
    if (!single.isNullOrEmpty()) {
      parts.add(single)
    } else {
      runCatching { intent.getCharSequenceArrayListExtra(Intent.EXTRA_TEXT) }.getOrNull()
        ?.mapNotNull { it?.toString()?.trim()?.takeIf { s -> s.isNotEmpty() } }
        ?.let(parts::addAll)
    }
    // Some apps put the text only into the clip data.
    if (parts.isEmpty()) {
      val clip = intent.clipData
      if (clip != null) {
        for (i in 0 until clip.itemCount) clip.getItemAt(i).text?.toString()?.trim()?.takeIf { it.isNotEmpty() }?.let(parts::add)
      }
    }
    // A subject is kept only beside a bare link (a browser's page title); elsewhere it is app noise.
    val subject = runCatching { intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT) }.getOrNull()?.toString()?.trim().orEmpty()
    val bareLink = parts.size == 1 && parts[0].startsWith("http") && !parts[0].contains(' ')
    if (subject.isNotEmpty() && bareLink) parts.add(0, subject)
    return parts.distinct().joinToString("\n")
  }

  /** The shared content:// uris (EXTRA_STREAM, or the clip data when an app only fills that). */
  private fun streams(intent: Intent): List<Uri> {
    @Suppress("DEPRECATION")
    val raw: Any? = runCatching { intent.extras?.get(Intent.EXTRA_STREAM) }.getOrNull()
    val out = LinkedHashSet<Uri>()
    when (raw) {
      is Uri -> out.add(raw)
      is String -> out.add(Uri.parse(raw))
      is Collection<*> -> raw.forEach { item -> ((item as? Uri) ?: (item as? String)?.let(Uri::parse))?.let(out::add) }
      is Array<*> -> raw.forEach { item -> ((item as? Uri) ?: (item as? String)?.let(Uri::parse))?.let(out::add) }
    }
    if (out.isEmpty()) {
      val clip = intent.clipData
      if (clip != null) for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let(out::add)
    }
    // Only other apps' shared content; a bare file:// path could point anywhere.
    return out.filter { it.scheme == "content" }
  }

  private fun displayName(context: Context, uri: Uri): String? = runCatching {
    context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
      if (c.moveToFirst() && !c.isNull(0)) c.getString(0) else null
    }
  }.getOrNull()?.trim()?.takeIf { it.isNotEmpty() }

  private fun sizeOf(context: Context, uri: Uri): Long = runCatching {
    context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { c ->
      if (c.moveToFirst() && !c.isNull(0)) c.getLong(0) else -1L
    } ?: -1L
  }.getOrDefault(-1L)

  /** Copies one shared stream into `dir`. Null when it is too big or unreadable. */
  private fun copy(context: Context, uri: Uri, intentType: String?, dir: File, index: Int): Map<String, Any>? {
    val resolver = context.contentResolver
    var mime = runCatching { resolver.getType(uri) }.getOrNull()
      ?: intentType?.takeIf { !it.contains('*') }
      ?: "application/octet-stream"
    val known = sizeOf(context, uri)
    if (known > MAX_FILE_BYTES) return null
    var name = safeName(displayName(context, uri) ?: "공유${index + 1}", mime)
    // On disk the name stays plain ASCII (the readable name travels separately).
    val ext = name.substringAfterLast('.', "").lowercase().filter { it in 'a'..'z' || it in '0'..'9' }.take(8)
    var dest = File(dir, if (ext.isEmpty()) "$index" else "$index.$ext")
    var total = 0L
    val input = resolver.openInputStream(uri) ?: return null
    input.use { ins ->
      FileOutputStream(dest).use { out ->
        val buf = ByteArray(64 * 1024)
        while (true) {
          val n = ins.read(buf)
          if (n < 0) break
          total += n
          if (total > MAX_FILE_BYTES) break
          out.write(buf, 0, n)
        }
      }
    }
    if (total > MAX_FILE_BYTES || total == 0L) {
      dest.delete()
      return null
    }
    if (mime == "application/octet-stream") {
      // Shared without a type: guess from the file name, else check whether it is a picture.
      MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)?.let { mime = it }
      if (mime == "application/octet-stream") {
        val probe = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        runCatching { BitmapFactory.decodeFile(dest.path, probe) }
        probe.outMimeType?.takeIf { it.startsWith("image/") }?.let { mime = it }
      }
    }
    if (mime.startsWith("image/")) {
      shrinkImage(dest, mime)?.let { jpg ->
        dest = jpg
        mime = "image/jpeg"
        name = name.substringBeforeLast('.') + ".jpg"
      }
    }
    return mapOf(
      "uri" to Uri.fromFile(dest).toString(),
      "name" to name,
      "mimeType" to mime,
      "size" to dest.length().toDouble(),
    )
  }

  /** A readable file name with an extension (the app tells Excel/Word apart by the extension). */
  private fun safeName(raw: String, mime: String): String {
    var name = raw.replace(Regex("[\\\\/:*?\"<>|\\r\\n\\t]"), "_").trim().ifEmpty { "공유" }
    if (!name.contains('.')) {
      MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)?.let { name = "$name.$it" }
    }
    if (name.length > 80) {
      val ext = name.substringAfterLast('.', "")
      name = name.take(60) + if (ext.isNotEmpty() && ext.length <= 6) ".$ext" else ""
    }
    return name
  }

  /**
   * Re-encodes a photo as a JPEG at most MAX_SIDE px on its long side, upright, when it is big, rotated
   * by EXIF, or in a format Claude can't read (HEIC). Returns the new file, or null to keep the original.
   */
  private fun shrinkImage(src: File, mime: String): File? {
    return try {
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(src.path, bounds)
      val w = bounds.outWidth
      val h = bounds.outHeight
      if (w <= 0 || h <= 0) return null
      val rotation = if (mime == "image/jpeg") exifRotation(src) else 0
      val readable = mime == "image/jpeg" || mime == "image/png" || mime == "image/gif" || mime == "image/webp"
      if (readable && rotation == 0 && maxOf(w, h) <= MAX_SIDE && src.length() <= MAX_IMAGE_BYTES) return null
      var sample = 1
      while (maxOf(w, h) / (sample * 2) >= MAX_SIDE) sample *= 2
      val decoded = BitmapFactory.decodeFile(src.path, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
      val scale = minOf(1f, MAX_SIDE.toFloat() / maxOf(decoded.width, decoded.height))
      val m = Matrix()
      if (scale < 1f) m.postScale(scale, scale)
      if (rotation != 0) m.postRotate(rotation.toFloat())
      val bmp = if (m.isIdentity) decoded else Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, m, true)
      val out = File(src.parentFile, src.nameWithoutExtension + "s.jpg")
      FileOutputStream(out).use { bmp.compress(Bitmap.CompressFormat.JPEG, 85, it) }
      if (bmp !== decoded) bmp.recycle()
      decoded.recycle()
      src.delete()
      out
    } catch (t: Throwable) {
      Log.w("DorothyInbox", "shrink image", t)
      null
    }
  }

  private fun exifRotation(f: File): Int = runCatching {
    when (ExifInterface(f.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
      ExifInterface.ORIENTATION_ROTATE_90 -> 90
      ExifInterface.ORIENTATION_ROTATE_180 -> 180
      ExifInterface.ORIENTATION_ROTATE_270 -> 270
      else -> 0
    }
  }.getOrDefault(0)

  /** Removes shares older than a day, so the cache doesn't fill up. */
  private fun cleanOld(context: Context) {
    runCatching {
      val cutoff = System.currentTimeMillis() - KEEP_MS
      File(context.cacheDir, DIR).listFiles()?.forEach { d ->
        val t = d.name.toLongOrNull() ?: d.lastModified()
        if (t < cutoff) d.deleteRecursively()
      }
    }
  }
}
