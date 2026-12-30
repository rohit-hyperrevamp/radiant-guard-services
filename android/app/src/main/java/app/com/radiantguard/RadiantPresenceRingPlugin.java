package app.com.radiantguard;

import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Ringing on a locked phone, seen from the web screens (src/lib/presence-ring.ts). */
@CapacitorPlugin(name = "RadiantPresenceRing")
public class RadiantPresenceRingPlugin extends Plugin {

  @PluginMethod
  public void status(PluginCall call) {
    JSObject out = new JSObject();
    out.put("fullScreen", PresenceRing.mayFillScreen(getContext()));
    out.put("notices", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
    call.resolve(out);
  }

  /** The phone's own page for this permission; the person decides there. */
  @PluginMethod
  public void allowFullScreen(PluginCall call) {
    if (PresenceRing.mayFillScreen(getContext())) {
      call.resolve();
      return;
    }
    try {
      getContext().startActivity(
        new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getContext().getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      );
      call.resolve();
    } catch (RuntimeException missing) {
      call.reject("Not available on this phone");
    }
  }

  /** Answered: no more ringing, and the lock screen covers the app again. */
  @PluginMethod
  public void done(PluginCall call) {
    PresenceRing.cancel(getContext());
    getActivity().runOnUiThread(() -> MainActivity.overLockScreen(getActivity(), false));
    call.resolve();
  }
}
