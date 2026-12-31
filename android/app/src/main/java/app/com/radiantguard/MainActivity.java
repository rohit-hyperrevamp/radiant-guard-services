package app.com.radiantguard;

import android.app.Activity;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebSettings;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

  /** The app is in front: a presence check is then shown by the page itself. */
  static volatile boolean onScreen = false;

  @Override
  public void onCreate(Bundle savedInstanceState) {
    registerPlugin(RadiantDeviceTelemetryPlugin.class);
    registerPlugin(RadiantDutyTrackingPlugin.class);
    registerPlugin(RadiantPresenceRingPlugin.class);
    answering(getIntent());
    super.onCreate(savedInstanceState);
    limitTextZoom();
  }

  /**
   * The WebView enlarges every word by the phone's own font size setting (up to 200%) but not the boxes around
   * them, so the app looked zoomed in and ran off the screen. Larger text is kept up to 115%, which every screen fits.
   */
  private void limitTextZoom() {
    if (getBridge() == null || getBridge().getWebView() == null) return;
    WebSettings settings = getBridge().getWebView().getSettings();
    int phone = Math.round(getResources().getConfiguration().fontScale * 100);
    settings.setTextZoom(Math.max(100, Math.min(phone, 115)));
  }

  @Override
  protected void onNewIntent(Intent intent) {
    answering(intent);
    super.onNewIntent(intent);
  }

  /** Only for a photo check opened from the ring: the camera works without unlocking, like answering a call. Duty, trips and tasks need the phone unlocked. */
  private void answering(Intent intent) {
    if (intent == null || !intent.getBooleanExtra(PresenceRing.EXTRA_OPENED, false)) return;
    PresenceRing.cancel(this);
    overLockScreen(this, PresenceRing.isPresence(intent.getStringExtra(PresenceRing.EXTRA_LINK)));
  }

  static void overLockScreen(Activity a, boolean on) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      a.setShowWhenLocked(on);
      a.setTurnScreenOn(on);
      return;
    }
    int flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON;
    if (on) a.getWindow().addFlags(flags);
    else a.getWindow().clearFlags(flags);
  }

  @Override
  public void onResume() {
    super.onResume();
    onScreen = true;
  }

  @Override
  public void onPause() {
    onScreen = false;
    super.onPause();
  }
}
