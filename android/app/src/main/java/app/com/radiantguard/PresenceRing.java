package app.com.radiantguard;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import androidx.core.app.NotificationCompat;

/**
 * Random presence check on a locked phone: rings like a call and opens PresenceRingActivity over the lock screen.
 * Where the phone does not allow a full screen (Android 14+, until the person allows it) the same notice still rings
 * loudly at the top of the screen.
 */
final class PresenceRing {

  static final String CHANNEL = "radiant_presence_ring";
  static final String EXTRA_LINK = "link";
  static final String EXTRA_TITLE = "ring_title";
  static final String EXTRA_BODY = "ring_body";
  static final String EXTRA_OPENED = "radiant_presence_opened";
  /** Two notice numbers in turn: Android opens the full screen only for a new notice, not for one that is already shown. */
  private static final int NOTE_ID = 7201;
  private static final String PREFS = "radiant_presence";
  private static final int[] BUZZ = { 0, 700, 300, 700, 300, 700 };
  /** The sound repeats this long; the server rings again if there is no answer. */
  private static final long RING_MS = 90_000;

  private PresenceRing() {}

  /** Our own links only: a check, the start or end of the duty, and a new trip, duty or task. */
  static boolean isCheck(String link) {
    return link != null && link.matches("/admin/[a-z/-]*\\?((presence|trip|duty|task|visit|night)=[0-9a-fA-F-]{36}|ring=(start|end))");
  }

  static boolean isPresence(String link) {
    return link != null && link.contains("?presence=");
  }

  private static void clear(Context c) {
    manager(c).cancel(NOTE_ID);
    manager(c).cancel(NOTE_ID + 1);
  }

  private static int nextId(Context c) {
    android.content.SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    int id = p.getInt("id", NOTE_ID) == NOTE_ID ? NOTE_ID + 1 : NOTE_ID;
    p.edit().putInt("id", id).apply();
    return id;
  }

  private static NotificationManager manager(Context c) {
    return (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
  }

  static boolean mayFillScreen(Context c) {
    return Build.VERSION.SDK_INT < 34 || manager(c).canUseFullScreenIntent();
  }

  static void show(Context c, String title, String body, String link, boolean ring) {
    long[] buzz = new long[BUZZ.length];
    for (int i = 0; i < BUZZ.length; i++) buzz[i] = BUZZ[i];
    Uri sound = Uri.parse("android.resource://" + c.getPackageName() + "/raw/presence_alarm");
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      NotificationChannel ch = new NotificationChannel(CHANNEL, "Duty and check ring", NotificationManager.IMPORTANCE_HIGH);
      ch.setDescription("Rings for checks, duty time and new work");
      ch.setSound(sound, new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
      ch.enableVibration(true);
      ch.setVibrationPattern(buzz);
      ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
      manager(c).createNotificationChannel(ch);
    }
    int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    Intent full = new Intent(c, PresenceRingActivity.class)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)
      .putExtra(EXTRA_LINK, link).putExtra(EXTRA_TITLE, title).putExtra(EXTRA_BODY, body);
    Notification note = new NotificationCompat.Builder(c, CHANNEL)
      .setSmallIcon(R.drawable.ic_stat_duty)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setAutoCancel(true)
      .setOngoing(ring)
      .setOnlyAlertOnce(!ring)
      .setSound(sound)
      .setVibrate(buzz)
      .setContentIntent(PendingIntent.getActivity(c, 1, openApp(c, link), flags))
      .setFullScreenIntent(ring ? PendingIntent.getActivity(c, 2, full, flags) : null, true)
      .build();
    if (ring) note.flags |= Notification.FLAG_INSISTENT;
    try {
      clear(c);
      manager(c).notify(nextId(c), note);
    } catch (SecurityException notAllowed) {
      return; // notifications are switched off for the app
    }
    if (ring) quietLater(c, title, body, link);
  }

  /** The app itself, on the check: the web page opens the camera by itself (same path as a tapped notification). */
  static Intent openApp(Context c, String link) {
    return new Intent(c, MainActivity.class)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
      .putExtra("google.message_id", "presence-" + System.currentTimeMillis())
      .putExtra(EXTRA_LINK, link)
      .putExtra(EXTRA_OPENED, true);
  }

  static void cancel(Context c) {
    clear(c);
    AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
    if (am != null) am.cancel(quietIntent(c, null, null, null));
  }

  private static PendingIntent quietIntent(Context c, String title, String body, String link) {
    Intent i = new Intent(c, Quiet.class).putExtra(EXTRA_TITLE, title).putExtra(EXTRA_BODY, body).putExtra(EXTRA_LINK, link);
    return PendingIntent.getBroadcast(c, 3, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  private static void quietLater(Context c, String title, String body, String link) {
    AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
    if (am != null) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, System.currentTimeMillis() + RING_MS, quietIntent(c, title, body, link));
  }

  /** After the ring time the notice stays, without sound, until it is answered or the server rings again. */
  public static class Quiet extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
      Bundle e = intent.getExtras();
      if (e == null || !isCheck(e.getString(EXTRA_LINK))) return;
      show(context, e.getString(EXTRA_TITLE), e.getString(EXTRA_BODY), e.getString(EXTRA_LINK), false);
    }
  }
}
