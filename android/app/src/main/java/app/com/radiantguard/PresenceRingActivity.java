package app.com.radiantguard;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** The ringing screen over the lock screen: what to do in two languages and one big button. Works without internet. */
public class PresenceRingActivity extends Activity {

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    MainActivity.overLockScreen(this, true);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    draw();
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    draw();
  }

  private TextView line(String text, int size, boolean bold, int color, int below) {
    TextView t = new TextView(this);
    t.setText(text);
    t.setTextSize(size);
    t.setTextColor(color);
    t.setGravity(Gravity.CENTER);
    if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
    t.setPadding(0, 0, 0, dp(below));
    return t;
  }

  private int dp(int v) {
    return Math.round(v * getResources().getDisplayMetrics().density);
  }

  private void open(String link) {
    startActivity(PresenceRing.openApp(this, link));
    finish();
  }

  private void draw() {
    String link = getIntent().getStringExtra(PresenceRing.EXTRA_LINK);
    if (!PresenceRing.isCheck(link)) {
      finish();
      return;
    }
    LinearLayout box = new LinearLayout(this);
    box.setOrientation(LinearLayout.VERTICAL);
    box.setGravity(Gravity.CENTER);
    box.setPadding(dp(24), dp(48), dp(24), dp(48));
    box.setBackgroundColor(Color.parseColor("#0B1220"));
    boolean check = PresenceRing.isPresence(link);
    String title = getIntent().getStringExtra(PresenceRing.EXTRA_TITLE);
    if (check || title == null || title.isEmpty()) title = "Presence check\nमौजूदगी की जाँच";
    box.addView(line(title, 30, true, Color.WHITE, 20));
    if (check) box.addView(line("Full uniform, cap to shoes\nपूरी वर्दी, टोपी से जूते तक", 22, true, Color.parseColor("#FDE68A"), 20));
    String body = getIntent().getStringExtra(PresenceRing.EXTRA_BODY);
    if (body != null && !body.isEmpty()) box.addView(line(body, 15, false, Color.parseColor("#CBD5E1"), 32));
    Button go = new Button(this);
    go.setText(check ? "Take photo / फोटो लें" : "Open / खोलें");
    go.setAllCaps(false);
    go.setTextSize(22);
    go.setTypeface(Typeface.DEFAULT_BOLD);
    go.setTextColor(Color.WHITE);
    GradientDrawable green = new GradientDrawable();
    green.setColor(Color.parseColor("#16A34A"));
    green.setCornerRadius(dp(36));
    go.setBackground(green);
    go.setOnClickListener(v -> {
      go.setEnabled(false);
      PresenceRing.cancel(this);
      KeyguardManager lock = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
      if (check || Build.VERSION.SDK_INT < Build.VERSION_CODES.O || lock == null || !lock.isKeyguardLocked()) {
        open(link);
        return;
      }
      // Duty, a trip or a task: the phone asks for its own lock first, then the app opens.
      lock.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
        @Override
        public void onDismissSucceeded() {
          open(link);
        }

        @Override
        public void onDismissCancelled() {
          go.setEnabled(true);
        }

        @Override
        public void onDismissError() {
          open(link);
        }
      });
    });
    box.addView(go, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(72)));
    setContentView(box);
  }
}
