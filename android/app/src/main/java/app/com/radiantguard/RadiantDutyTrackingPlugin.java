package app.com.radiantguard;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Start / stop the live location of a duty from the web screens (src/lib/duty-tracking.ts). */
@CapacitorPlugin(
  name = "RadiantDutyTracking",
  permissions = @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION })
)
public class RadiantDutyTrackingPlugin extends Plugin {

  @PluginMethod
  public void start(PluginCall call) {
    if (getPermissionState("location") != PermissionState.GRANTED) {
      requestPermissionForAlias("location", call, "afterPermission");
      return;
    }
    begin(call);
  }

  @PermissionCallback
  private void afterPermission(PluginCall call) {
    if (getPermissionState("location") != PermissionState.GRANTED) {
      call.reject("Location is not allowed", "denied");
      return;
    }
    begin(call);
  }

  private void begin(PluginCall call) {
    String key = call.getString("key", "");
    String url = call.getString("url", "");
    String duty = call.getString("duty", "");
    // Only our own server ever receives a location.
    String own = getBridge().getServerUrl();
    if (key.isEmpty() || own == null || !url.startsWith(own.replaceAll("/+$", "") + "/")) {
      call.reject("Not valid");
      return;
    }
    Context context = getContext();
    SharedPreferences p = DutyTrackingService.prefs(context);
    SharedPreferences.Editor e = p.edit();
    if (!duty.equals(p.getString("duty", ""))) e.remove("points");
    e.putString("key", key).putString("url", url).putString("duty", duty).putString("lang", call.getString("lang", "en"))
      .putLong("until", call.getData().optLong("until", 0))
      .putInt("fix", call.getInt("fix", 15)).putInt("send", call.getInt("send", 45)).putInt("move", call.getInt("move", 50)).commit();
    try {
      ContextCompat.startForegroundService(context, new Intent(context, DutyTrackingService.class));
      call.resolve(state());
    } catch (RuntimeException notAllowed) {
      call.reject("Could not start: " + notAllowed.getMessage());
    }
  }

  @PluginMethod
  public void stop(PluginCall call) {
    DutyTrackingService.forget(getContext());
    call.resolve(state());
  }

  @PluginMethod
  public void status(PluginCall call) {
    call.resolve(state());
  }

  /** The phone's own list of apps that may keep running; the person decides there. */
  @PluginMethod
  public void openBatterySettings(PluginCall call) {
    Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    try {
      getContext().startActivity(i);
      call.resolve();
    } catch (RuntimeException missing) {
      call.reject("Not available on this phone");
    }
  }

  private JSObject state() {
    PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
    JSObject out = new JSObject();
    out.put("running", DutyTrackingService.running);
    out.put("duty", DutyTrackingService.prefs(getContext()).getString("duty", ""));
    out.put("batteryFree", pm == null || pm.isIgnoringBatteryOptimizations(getContext().getPackageName()));
    return out;
  }
}
