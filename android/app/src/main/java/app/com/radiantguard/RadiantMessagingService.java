package app.com.radiantguard;

import android.content.Intent;
import android.os.Bundle;
import com.capacitorjs.plugins.pushnotifications.MessagingService;

/**
 * Messages from the server. While the app is closed Android shows a notice by itself and never asks the app, so a
 * presence check is taken out here, before that, and rings on the full screen. Everything else goes the usual way.
 */
public class RadiantMessagingService extends MessagingService {

  @Override
  public void handleIntent(Intent intent) {
    Bundle e = intent.getExtras();
    String link = e == null ? null : e.getString("link");
    if (PresenceRing.isCheck(link) && !MainActivity.onScreen) {
      String title = e.getString("gcm.notification.title", e.getString("title", "Presence check"));
      String body = e.getString("gcm.notification.body", e.getString("body", ""));
      PresenceRing.show(this, title, body, link, true);
      return;
    }
    super.handleIntent(intent);
  }
}
