package expo.modules.dorothyinbox

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import java.security.MessageDigest
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * 2026-12-15 사장님 요청 - "폰 알림 방식도 만들어줘": 카톡 알림의 새 메시지(정확한 방 이름·보낸 사람·글)를 회사 서버
 * (dorothy_kakao_phone.php)에 올린다. 알림 서비스 안에서 돌아서 앱·화면이 꺼져 있어도 된다.
 *
 * 기본은 꺼짐. 설정에서 켠 폰만, 카카오톡만 올린다(인증번호는 InboxStore 가 이미 걸러 냄).
 * 못 올린 것은 폰에 모아 두고 인터넷이 되면 JobScheduler 가 다시 올린다. 서버는 같은 uid 를 한 번만 저장한다.
 * 파일·열쇠·통신은 모두 [worker] 한 줄에서만 한다(알림 콜백은 메인 스레드).
 */
object PhoneUplink {
  private const val TAG = "DorothyInbox"
  private const val KAKAO = "com.kakao.talk"
  private const val PREF = "dorothy_uplink"
  private const val QUEUE = "dorothy-uplink.jsonl"
  private const val KEY_ALIAS = "dorothy-uplink"
  private const val JOB_ID = 74110
  private const val BATCH = 50
  private const val MAX_QUEUE = 500
  private val worker = Executors.newSingleThreadExecutor()

  private fun prefs(c: Context) = c.getSharedPreferences(PREF, Context.MODE_PRIVATE)
  private fun queueFile(c: Context) = File(c.noBackupFilesDir, QUEUE)
  private fun isOn(c: Context) = prefs(c).getBoolean("on", false)

  /** 켜기(주소·토큰 저장) 또는 끄기(토큰과 아직 못 올린 글을 지움). 켜졌으면 true. */
  fun configure(context: Context, on: Boolean, url: String, token: String): Boolean {
    val c = context.applicationContext
    if (!on) {
      prefs(c).edit().clear().apply()
      c.getSystemService(JobScheduler::class.java)?.cancel(JOB_ID)
      worker.execute { queueFile(c).delete() }
      return false
    }
    // 토큰이 암호화 없이 나가지 않게 https 주소만 받는다.
    if (!url.startsWith("https://") || token.isBlank()) return isOn(c)
    prefs(c).edit().putBoolean("on", true).putString("url", url).putString("token", encrypt(token)).remove("error").apply()
    flushSoon(c)
    return true
  }

  /** 이미 켜져 있을 때만 바뀐 주소·토큰을 따라간다. */
  fun refresh(context: Context, url: String, token: String) {
    if (isOn(context)) configure(context, true, url, token)
  }

  fun status(context: Context): Map<String, Any> {
    val p = prefs(context)
    val pending = runCatching { queueFile(context).takeIf { it.exists() }?.useLines { it.count() } ?: 0 }.getOrDefault(0)
    return mapOf(
      "on" to p.getBoolean("on", false),
      "pending" to pending,
      "lastOkAt" to p.getLong("ok", 0L).toDouble(),
      "error" to p.getString("error", "").orEmpty(),
    )
  }

  /** InboxStore 가 새로 저장한 알림 메시지 하나. 카톡이 아니거나 꺼져 있으면 아무것도 안 한다. */
  fun offer(context: Context, pkg: String, entry: JSONObject) {
    val c = context.applicationContext
    if (pkg != KAKAO || !isOn(c)) return
    val room = entry.optString("conversation")
    val text = entry.optString("text")
    // 방 이름이 앱 이름이면 카톡에서 '미리보기 숨김'으로 온 알림이다.
    if (room.isBlank() || room == "카카오톡" || room == "KakaoTalk" || text.startsWith("(광고)")) return
    val time = entry.optLong("time")
    val line = JSONObject()
      .put("uid", sha1(entry.optString("key") + "|" + time))
      .put("room", room)
      .put("sender", entry.optString("sender"))
      .put("text", text.take(500))
      .put("at_ms", time)
      .toString()
    worker.execute {
      try {
        if (!isOn(c)) return@execute
        queueFile(c).appendText(line + "\n")
        if (!flush(c)) schedule(c)
      } catch (e: Throwable) {
        Log.w(TAG, "uplink offer", e)
      }
    }
  }

  /** 서비스가 다시 붙었을 때·켰을 때: 남은 것이 있으면 올린다. */
  fun flushSoon(context: Context) {
    val c = context.applicationContext
    if (!isOn(c)) return
    worker.execute { if (!flush(c)) schedule(c) }
  }

  internal fun flushJob(context: Context, done: (Boolean) -> Unit) {
    worker.execute { done(flush(context.applicationContext)) }
  }

  /** 모아 둔 것을 올린다. 다 올렸거나 올릴 것이 없으면 true. [worker] 에서만 부른다. */
  private fun flush(c: Context): Boolean {
    try {
      val f = queueFile(c)
      while (isOn(c) && f.exists()) {
        val all = f.readLines().filter { it.isNotBlank() }
        val lines = all.takeLast(MAX_QUEUE)
        // 오래 못 올려도 파일이 끝없이 커지지 않게 최근 것만 남긴다
        if (all.size > lines.size) f.writeText(lines.joinToString("") { it + "\n" })
        if (lines.isEmpty()) return true
        val batch = lines.take(BATCH)
        val items = JSONArray()
        // 쓰다가 꺼져 잘린 줄은 버린다
        batch.forEach { l -> runCatching { JSONObject(l) }.getOrNull()?.let { items.put(it) } }
        val error = if (items.length() == 0) "" else post(c, JSONObject().put("items", items).toString())
        // 통신하는 사이에 껐으면 상태를 되살리지 않는다
        if (!isOn(c)) return true
        if (error.isNotEmpty()) {
          prefs(c).edit().putString("error", error).apply()
          return false
        }
        val rest = lines.drop(batch.size)
        if (rest.isEmpty()) f.delete() else f.writeText(rest.joinToString("") { it + "\n" })
        prefs(c).edit().putLong("ok", System.currentTimeMillis()).remove("error").apply()
      }
      return true
    } catch (e: Throwable) {
      Log.w(TAG, "uplink flush", e)
      return false
    }
  }

  /** 반환: 성공이면 빈 글, 실패면 설정 화면에 보여 줄 까닭(메시지 내용·토큰은 넣지 않음). */
  private fun post(c: Context, body: String): String {
    val p = prefs(c)
    val token = decrypt(p.getString("token", "").orEmpty()) ?: return "저장된 연결 열쇠를 읽지 못했어요. 껐다가 다시 켜 주세요."
    var conn: HttpURLConnection? = null
    return try {
      conn = URL(p.getString("url", "")).openConnection() as HttpURLConnection
      conn.requestMethod = "POST"
      conn.connectTimeout = 15_000
      conn.readTimeout = 15_000
      conn.instanceFollowRedirects = false // 토큰 머리줄이 다른 주소로 따라가지 않게
      conn.doOutput = true
      conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
      conn.setRequestProperty("X-Dorothy-Token", token)
      conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
      when (val code = conn.responseCode) {
        200 -> {
          val ok = runCatching { JSONObject(conn.inputStream.bufferedReader().use { it.readText() }).optBoolean("ok") }.getOrDefault(false)
          if (ok) "" else "회사 서버 응답을 읽지 못했어요."
        }
        401, 403 -> "회사 서버가 토큰을 거부했어요."
        404 -> "회사 서버에 받는 곳이 아직 없어요."
        else -> "회사 서버 오류 ($code)"
      }
    } catch (e: Exception) {
      "인터넷이 안 되거나 회사 서버에 연결하지 못했어요."
    } finally {
      conn?.disconnect()
    }
  }

  private fun schedule(c: Context) {
    try {
      val job = JobInfo.Builder(JOB_ID, ComponentName(c, PhoneUplinkJob::class.java))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .setMinimumLatency(30_000)
        .setBackoffCriteria(60_000, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
        .build()
      c.getSystemService(JobScheduler::class.java)?.schedule(job)
    } catch (e: Throwable) {
      Log.w(TAG, "uplink schedule", e) // 다음 알림이 오면 그때 다시 올린다
    }
  }

  private fun sha1(s: String): String =
    MessageDigest.getInstance("SHA-1").digest(s.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }

  // --- 토큰은 폰 보안 저장소(Android Keystore) 열쇠로 잠가 둔다 ---
  private fun key(): SecretKey {
    val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (ks.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
    val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    gen.init(
      KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .build()
    )
    return gen.generateKey()
  }

  private fun encrypt(plain: String): String {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
    val data = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
    return Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(data, Base64.NO_WRAP)
  }

  private fun decrypt(stored: String): String? = runCatching {
    val (iv, data) = stored.split(":").map { Base64.decode(it, Base64.NO_WRAP) }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv)) }
    String(cipher.doFinal(data), Charsets.UTF_8)
  }.getOrNull()
}

/** 못 올린 메시지를 인터넷이 될 때 다시 올린다. 또 실패하면 점점 뜸하게 다시 부른다. */
class PhoneUplinkJob : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    PhoneUplink.flushJob(this) { ok -> jobFinished(params, !ok) }
    return true
  }

  override fun onStopJob(params: JobParameters): Boolean = true
}
