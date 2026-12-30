package app.com.radiantguard;

import android.os.Bundle;
import android.webkit.WebSettings;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  @Override
  public void onCreate(Bundle savedInstanceState) {
    registerPlugin(RadiantDeviceTelemetryPlugin.class);
    registerPlugin(RadiantDutyTrackingPlugin.class);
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
}
