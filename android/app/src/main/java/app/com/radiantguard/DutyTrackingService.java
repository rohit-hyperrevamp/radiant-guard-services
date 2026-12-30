package app.com.radiantguard;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Live location from Start duty to End duty, also with the screen off or another app open.
 * It is started only while the app is open, shows a notification the whole time, keeps points on the
 * phone while there is no network, and stops itself when the duty ends (the server answers "stop").
 */
public class DutyTrackingService extends Service implements LocationListener {

  static final String PREFS = "radiant_duty_tracking";
  private static final String CHANNEL = "radiant_duty";
  private static final int NOTE_ID = 7101;
  private static final int RESUME_NOTE_ID = 7102;
  private static final int MAX_KEPT = 5000;
  private static final int BATCH = 300;
  private static final float MAX_ACCURACY_M = 100f;

  static volatile boolean running = false;

  private final Object lock = new Object();
  private HandlerThread thread;
  private Handler worker;
  private LocationManager locations;
  private Location lastKept;
  private Location latest;
  private long lastSendAt;
  private boolean sending;
  private boolean stopped;
  private long fixMs;
  private long sendMs;
  private float moveM;

  static SharedPreferences prefs(Context context) {
    return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
  }

  static void forget(Context context) {
    prefs(context).edit().clear().apply();
    context.stopService(new Intent(context, DutyTrackingService.class));
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    SharedPreferences p = prefs(this);
    long until = p.getLong("until", 0);
    if (p.getString("key", "").isEmpty() || System.currentTimeMillis() / 1000 > until) {
      finish(false);
      return START_NOT_STICKY;
    }
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
      askToOpen();
      finish(false);
      return START_NOT_STICKY;
    }
    try {
      ServiceCompat.startForeground(
        this, NOTE_ID, note(gpsOn()),
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0
      );
    } catch (RuntimeException notAllowed) {
      // Android restarted us in the background, where it does not allow location. One tap brings it back.
      askToOpen();
      finish(false);
      return START_NOT_STICKY;
    }
    stopped = false;
    running = true;
    ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).cancel(RESUME_NOTE_ID);
    if (thread == null) {
      thread = new HandlerThread("radiant-duty");
      thread.start();
      worker = new Handler(thread.getLooper());
    }
    readPace();
    listen();
    lastSendAt = 0;
    return START_STICKY;
  }

  private void readPace() {
    SharedPreferences p = prefs(this);
    fixMs = Math.max(5, p.getInt("fix", 15)) * 1000L;
    sendMs = Math.max(15, p.getInt("send", 45)) * 1000L;
    moveM = Math.max(10, p.getInt("move", 50));
  }

  private boolean gpsOn() {
    LocationManager lm = (LocationManager) getSystemService(LOCATION_SERVICE);
    return lm != null && (lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER));
  }

  private void listen() {
    locations = (LocationManager) getSystemService(LOCATION_SERVICE);
    if (locations == null) return;
    locations.removeUpdates(this);
    List<String> use = new ArrayList<>();
    List<String> has = locations.getAllProviders();
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && has.contains(LocationManager.FUSED_PROVIDER)) use.add(LocationManager.FUSED_PROVIDER);
    if (has.contains(LocationManager.GPS_PROVIDER)) use.add(LocationManager.GPS_PROVIDER);
    if (has.contains(LocationManager.NETWORK_PROVIDER)) use.add(LocationManager.NETWORK_PROVIDER);
    for (String provider : use) {
      try {
        locations.requestLocationUpdates(provider, fixMs, 0f, this, thread.getLooper());
      } catch (SecurityException | IllegalArgumentException ignored) {
        // this source is not available on the phone; the others go on
      }
    }
  }

  @Override
  public void onLocationChanged(Location l) {
    if (stopped) return;
    if (!l.hasAccuracy() || l.getAccuracy() > MAX_ACCURACY_M) return;
    if (Math.abs(System.currentTimeMillis() - l.getTime()) > 120_000) return;
    synchronized (lock) {
      // Two sources answer together: keep the sharper one when they are seconds apart.
      if (latest != null && l.getTime() - latest.getTime() < fixMs / 2 && l.getAccuracy() > latest.getAccuracy()) return;
      latest = l;
      if (lastKept == null || lastKept.distanceTo(l) >= Math.max(moveM, l.getAccuracy())) {
        lastKept = l;
        keep(l);
      }
    }
    if (System.currentTimeMillis() - lastSendAt >= sendMs) send();
  }

  @Override
  public void onProviderDisabled(String provider) {
    refreshNote();
  }

  @Override
  public void onProviderEnabled(String provider) {
    refreshNote();
  }

  @Override
  @SuppressWarnings("deprecation")
  public void onStatusChanged(String provider, int status, Bundle extras) {
    // needed on Android 9 and older
  }

  private void refreshNote() {
    if (!stopped) ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(NOTE_ID, note(gpsOn()));
  }

  // ---- points kept on the phone until the server has them ----

  private JSONArray kept() {
    try {
      return new JSONArray(prefs(this).getString("points", "[]"));
    } catch (Exception e) {
      return new JSONArray();
    }
  }

  private void save(JSONArray points, int from) throws Exception {
    JSONArray out = new JSONArray();
    for (int i = Math.max(from, points.length() - MAX_KEPT); i < points.length(); i++) out.put(points.get(i));
    prefs(this).edit().putString("points", out.toString()).commit();
  }

  private void keep(Location l) {
    try {
      JSONArray all = kept();
      all.put(json(l));
      save(all, 0);
    } catch (Exception ignored) {
      // a point that cannot be written is not worth stopping for
    }
  }

  private static JSONObject json(Location l) throws Exception {
    SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
    iso.setTimeZone(TimeZone.getTimeZone("UTC"));
    return new JSONObject().put("lat", l.getLatitude()).put("lng", l.getLongitude()).put("accuracy", Math.round(l.getAccuracy() * 10) / 10.0).put("at", iso.format(new Date(l.getTime())));
  }

  private void send() {
    synchronized (lock) {
      if (sending || stopped) return;
      sending = true;
    }
    lastSendAt = System.currentTimeMillis();
    final PowerManager.WakeLock wake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "radiant:duty");
    wake.acquire(40_000);
    new Thread(() -> {
      try {
        for (int round = 0; round < 20; round++) {
          JSONArray batch = new JSONArray();
          JSONObject body;
          int left;
          synchronized (lock) {
            JSONArray all = kept();
            for (int i = 0; i < Math.min(BATCH, all.length()); i++) batch.put(all.get(i));
            left = all.length() - batch.length();
            body = new JSONObject().put("key", prefs(this).getString("key", "")).put("points", batch);
            if (latest != null) body.put("last", json(latest));
          }
          addPhone(body);
          JSONObject reply = post(body);
          if (reply == null) break; // no network or server busy: everything stays for the next try
          synchronized (lock) {
            save(kept(), batch.length());
          }
          if (reply.optBoolean("stop")) {
            worker.post(() -> finish(true));
            return;
          }
          if (reply.has("fix")) {
            int fix = reply.optInt("fix", 15);
            boolean changed = fix != prefs(this).getInt("fix", 15);
            prefs(this).edit().putInt("fix", fix).putInt("send", reply.optInt("send", 45)).putInt("move", reply.optInt("move", 50)).apply();
            readPace();
            if (changed) worker.post(this::listen);
          }
          if (left <= 0) break;
        }
        if (System.currentTimeMillis() / 1000 > prefs(this).getLong("until", 0)) worker.post(() -> finish(true));
      } catch (Exception ignored) {
        // next try sends it
      } finally {
        synchronized (lock) {
          sending = false;
        }
        if (wake.isHeld()) wake.release();
      }
    }, "radiant-duty-send").start();
  }

  private void addPhone(JSONObject body) throws Exception {
    Intent battery = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
    if (battery != null) {
      int level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
      int scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
      int status = battery.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
      if (level >= 0 && scale > 0) body.put("battery", Math.round(level * 100f / scale));
      body.put("charging", status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL);
    }
    ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
    NetworkCapabilities caps = cm == null || cm.getActiveNetwork() == null ? null : cm.getNetworkCapabilities(cm.getActiveNetwork());
    if (caps != null) body.put("network", caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ? "WiFi" : "Cellular");
  }

  private JSONObject post(JSONObject body) {
    HttpURLConnection c = null;
    try {
      c = (HttpURLConnection) new URL(prefs(this).getString("url", "")).openConnection();
      c.setConnectTimeout(15_000);
      c.setReadTimeout(15_000);
      c.setRequestMethod("POST");
      c.setRequestProperty("Content-Type", "application/json");
      c.setDoOutput(true);
      try (OutputStream out = c.getOutputStream()) {
        out.write(body.toString().getBytes(StandardCharsets.UTF_8));
      }
      if (c.getResponseCode() != 200) return null;
      try (InputStream in = c.getInputStream()) {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        byte[] b = new byte[2048];
        for (int n; (n = in.read(b)) > 0; ) buf.write(b, 0, n);
        return new JSONObject(buf.toString("UTF-8"));
      }
    } catch (Exception e) {
      return null;
    } finally {
      if (c != null) c.disconnect();
    }
  }

  // ---- notifications ----

  private NotificationCompat.Builder builder() {
    NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL) == null) {
      NotificationChannel ch = new NotificationChannel(CHANNEL, "On duty", NotificationManager.IMPORTANCE_LOW);
      ch.setDescription("Shown while your location is shared during duty");
      nm.createNotificationChannel(ch);
    }
    Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
    PendingIntent tap = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    return new NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_stat_duty).setContentIntent(tap).setOnlyAlertOnce(true);
  }

  private Notification note(boolean gps) {
    boolean hi = "hi".equals(prefs(this).getString("lang", "en"));
    String title = hi ? "ड्यूटी चालू है" : "You are on duty";
    String text = gps
      ? (hi ? "आपकी लोकेशन ड्यूटी खत्म होने तक मैनेजर को दिखती है।" : "Your location is shared with your manager until you end duty.")
      : (hi ? "फ़ोन की लोकेशन बंद है। कृपया चालू करें।" : "Your phone's location is off. Please turn it on.");
    return builder().setContentTitle(title).setContentText(text).setStyle(new NotificationCompat.BigTextStyle().bigText(text)).setOngoing(true)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE).build();
  }

  private void askToOpen() {
    boolean hi = "hi".equals(prefs(this).getString("lang", "en"));
    ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(RESUME_NOTE_ID, builder()
      .setContentTitle(hi ? "Radiant खोलें" : "Open Radiant").setContentText(hi ? "आप ड्यूटी पर हैं। लोकेशन चालू रखने के लिए टैप करें।" : "You are on duty. Tap to keep your location on.")
      .setAutoCancel(true).build());
  }

  private void finish(boolean dutyOver) {
    stopped = true;
    running = false;
    if (locations != null) locations.removeUpdates(this);
    if (dutyOver) prefs(this).edit().clear().apply();
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
    stopSelf();
  }

  @Override
  public void onDestroy() {
    stopped = true;
    running = false;
    if (locations != null) locations.removeUpdates(this);
    if (thread != null) thread.quitSafely();
    super.onDestroy();
  }
}
