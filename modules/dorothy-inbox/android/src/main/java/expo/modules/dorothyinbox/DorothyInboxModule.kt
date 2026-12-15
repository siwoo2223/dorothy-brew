package expo.modules.dorothyinbox

import android.Manifest
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import android.provider.CallLog
import android.provider.Settings
import android.provider.Telephony
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DorothyInboxModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext) { "React context is not ready" }

  /** Starts an activity from the open screen when there is one (so Back returns to Dorothy). */
  private fun launch(intent: Intent) {
    val activity = appContext.currentActivity
    if (activity != null) activity.startActivity(intent) else context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  override fun definition() = ModuleDefinition {
    Name("DorothyInbox")

    // "onShare": something was shared into Dorothy while she was open (read it with takeSharedPayload).
    Events("onShare")

    // --- "공유 → 도로시": photos, text and files shared from KakaoTalk etc. ---
    OnNewIntent { intent ->
      if (ShareIntake.offer(intent)) sendEvent("onShare", mapOf<String, Any?>("at" to System.currentTimeMillis().toDouble()))
    }

    AsyncFunction("takeSharedPayload") {
      ShareIntake.take(context, appContext.currentActivity?.intent)
    }

    // Opens KakaoTalk's own share screen with the text filled in (the owner picks the room and taps
    // send there). Falls back to the system share sheet when KakaoTalk is not installed.
    Function("shareToKakao") { text: String ->
      val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
      try {
        launch(Intent(send).setPackage("com.kakao.talk"))
        "kakao"
      } catch (e: Throwable) {
        launch(Intent.createChooser(send, "보내기"))
        "chooser"
      }
    }

    Function("isNotificationAccessGranted") {
      val enabled = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners").orEmpty()
      val me = ComponentName(context, DorothyNotificationListener::class.java)
      enabled.split(":").any { ComponentName.unflattenFromString(it) == me }
    }

    Function("openNotificationAccessSettings") {
      context.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    // --- KakaoTalk reply auto-detection (accessibility) ---
    Function("isReplyWatchGranted") {
      val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
      val me = ComponentName(context, DorothyReplyListener::class.java)
      enabled.split(":").any { ComponentName.unflattenFromString(it) == me }
    }

    Function("openAccessibilitySettings") {
      context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    // Turn the reply-watch accessibility service off from inside the app, so banking apps
    // (GCash/Maya) that refuse to run while accessibility is on can be opened.
    Function("disableReplyWatch") { DorothyReplyListener.disableNow() }

    // --- 휴대폰 화면 대신 조작 (#252): read another app's screen; one action per owner-approved card ---
    Function("isPhoneControlEnabled") {
      val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
      val me = ComponentName(context, DorothyPhoneControl::class.java)
      enabled.split(":").any { ComponentName.unflattenFromString(it) == me }
    }
    Function("isPhoneControlRunning") { DorothyPhoneControl.isRunning() }
    Function("openPhoneControlSettings") {
      context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    Function("disablePhoneControl") { DorothyPhoneControl.disableNow() }
    Function("phoneBlockedReason") { pkg: String, read: Boolean -> DorothyPhoneControl.blockedReason(pkg, read) }
    // The actions wait for the other app (bring it to front, act, read the result, come back), so they
    // run off the JS thread as AsyncFunctions. Node ids come from the dump whose `seq` is passed back.
    AsyncFunction("phoneDumpScreen") { pkg: String? -> DorothyPhoneControl.dumpScreen(pkg) }
    AsyncFunction("phoneClick") { seq: Int, nodeId: Int -> DorothyPhoneControl.clickNode(seq, nodeId) }
    AsyncFunction("phoneSetText") { seq: Int, nodeId: Int, text: String -> DorothyPhoneControl.setNodeText(seq, nodeId, text) }
    AsyncFunction("phoneScroll") { seq: Int, nodeId: Int, direction: String -> DorothyPhoneControl.scrollNode(seq, nodeId, direction) }
    AsyncFunction("phoneBack") { DorothyPhoneControl.goBack() }
    AsyncFunction("phoneHome") { DorothyPhoneControl.goHome() }
    AsyncFunction("phoneLaunchApp") { pkg: String -> DorothyPhoneControl.launchApp(pkg) }

    // --- Send a reply straight into a messenger chat via its notification quick-reply action ---
    AsyncFunction("repliableRooms") { maxAgeMs: Double ->
      NotificationReplier.repliableRooms(maxAgeMs.toLong())
    }

    AsyncFunction("replyToRoom") { room: String, text: String ->
      NotificationReplier.reply(context, room, text)
    }

    // Opens a messenger chat room the way tapping its notification would; else the messenger itself.
    // false only when nothing could be opened (the app shows a short notice then).
    AsyncFunction("openConversation") { app: String, room: String ->
      ConversationOpener.open(context, appContext.currentActivity, app, room)
    }

    AsyncFunction("getSentReplies") { sinceMs: Double, limit: Int ->
      SentStore.read(context, sinceMs.toLong(), limit)
    }

    Function("clearSentReplies") { SentStore.clear(context) }

    // Rooms whose chat notification the messenger itself took away (the owner opened that room).
    AsyncFunction("getSeenRooms") { sinceMs: Double, limit: Int ->
      SentStore.readSeen(context, sinceMs.toLong(), limit)
    }

    // --- 카톡 알림을 회사 서버로 (설정에서 켠 폰만) ---
    Function("configurePhoneUplink") { on: Boolean, url: String, token: String -> PhoneUplink.configure(context, on, url, token) }
    Function("refreshPhoneUplink") { url: String, token: String -> PhoneUplink.refresh(context, url, token) }
    Function("phoneUplinkStatus") { PhoneUplink.status(context) }

    Function("setOwnerHunt") { on: Boolean, rooms: List<String> -> OwnerHuntAlert.configure(context, on, rooms) }

    AsyncFunction("getChatPhotos") { sinceMs: Double, limit: Int ->
      ChatPhotoStore.read(context, sinceMs.toLong(), limit)
    }

    // --- Real-time keyword alerts ---
    Function("setWatchKeywords") { list: List<String> -> KeywordAlert.setKeywords(context, list) }
    Function("getWatchKeywords") { KeywordAlert.getKeywords(context) }

    Function("setReplyDebug") { on: Boolean -> SentStore.setDebug(context, on) }
    Function("isReplyDebug") { SentStore.debugEnabled(context) }
    AsyncFunction("getReplyDebug") { limit: Int -> SentStore.readDebug(context, limit) }

    // Sideloaded apps on Android 13+ must first be allowed "restricted settings" from their App info page.
    Function("openAppDetails") {
      context.startActivity(
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    }

    AsyncFunction("getMessages") { sinceMs: Double, limit: Int ->
      InboxStore.read(context, sinceMs.toLong(), limit)
    }

    Function("messageCount") { InboxStore.count(context) }

    Function("historyCount") { InboxStore.historyCount(context) }

    // The sample rate / channels of an audio file, so the recognizer is told the true rate
    // (feeding 48kHz audio as 16kHz makes transcription fail).
    AsyncFunction("audioInfo") { uriString: String ->
      val extractor = MediaExtractor()
      try {
        val uri = Uri.parse(uriString)
        if (uri.scheme == "content") {
          context.contentResolver.openFileDescriptor(uri, "r")!!.use { pfd -> extractor.setDataSource(pfd.fileDescriptor) }
        } else {
          extractor.setDataSource(uri.path ?: uriString.removePrefix("file://"))
        }
        var result = mapOf("sampleRate" to 16000, "channels" to 1)
        for (i in 0 until extractor.trackCount) {
          val f = extractor.getTrackFormat(i)
          if (f.getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true) {
            result = mapOf(
              "sampleRate" to if (f.containsKey(MediaFormat.KEY_SAMPLE_RATE)) f.getInteger(MediaFormat.KEY_SAMPLE_RATE) else 16000,
              "channels" to if (f.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) f.getInteger(MediaFormat.KEY_CHANNEL_COUNT) else 1,
            )
            break
          }
        }
        result
      } catch (e: Throwable) {
        mapOf("sampleRate" to 16000, "channels" to 1)
      } finally {
        extractor.release()
      }
    }

    AsyncFunction("importMessages") { messages: List<Map<String, Any>> ->
      InboxStore.importChats(context, messages)
    }

    AsyncFunction("searchMessages") { keyword: String, sinceMs: Double, limit: Int ->
      InboxStore.search(context, keyword, sinceMs.toLong(), limit)
    }

    Function("clearMessages") { InboxStore.clear(context) }

    AsyncFunction("getCalls") { sinceMs: Double, limit: Int ->
      if (context.checkSelfPermission(Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED) {
        throw SecurityException("통화 기록 권한이 없어요.")
      }
      val calls = mutableListOf<Map<String, Any>>()
      context.contentResolver.query(
        CallLog.Calls.CONTENT_URI,
        arrayOf(CallLog.Calls.NUMBER, CallLog.Calls.CACHED_NAME, CallLog.Calls.TYPE, CallLog.Calls.DATE, CallLog.Calls.DURATION),
        "${CallLog.Calls.DATE} >= ?",
        arrayOf(sinceMs.toLong().toString()),
        "${CallLog.Calls.DATE} DESC",
      )?.use { c ->
        while (c.moveToNext() && calls.size < limit) {
          calls += mapOf(
            "number" to (c.getString(0) ?: ""),
            "name" to (c.getString(1) ?: ""),
            "type" to when (c.getInt(2)) {
              CallLog.Calls.INCOMING_TYPE -> "incoming"
              CallLog.Calls.OUTGOING_TYPE -> "outgoing"
              CallLog.Calls.MISSED_TYPE -> "missed"
              CallLog.Calls.REJECTED_TYPE -> "rejected"
              else -> "other"
            },
            "time" to c.getLong(3).toDouble(),
            "durationSec" to c.getLong(4).toDouble(),
          )
        }
      }
      calls
    }

    // Reads real SMS text messages (not KakaoTalk — Android forbids reading another app's chats).
    AsyncFunction("getSms") { sinceMs: Double, limit: Int ->
      if (context.checkSelfPermission(Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
        throw SecurityException("문자 권한이 없어요.")
      }
      val list = mutableListOf<Map<String, Any>>()
      context.contentResolver.query(
        Telephony.Sms.CONTENT_URI,
        arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE, Telephony.Sms.TYPE),
        "${Telephony.Sms.DATE} >= ?",
        arrayOf(sinceMs.toLong().toString()),
        "${Telephony.Sms.DATE} DESC",
      )?.use { c ->
        while (c.moveToNext() && list.size < limit) {
          list += mapOf(
            "address" to (c.getString(0) ?: ""),
            "body" to (c.getString(1) ?: ""),
            "time" to c.getLong(2).toDouble(),
            "type" to when (c.getInt(3)) {
              Telephony.Sms.MESSAGE_TYPE_INBOX -> "received"
              Telephony.Sms.MESSAGE_TYPE_SENT -> "sent"
              else -> "other"
            },
          )
        }
      }
      list
    }
  }
}
