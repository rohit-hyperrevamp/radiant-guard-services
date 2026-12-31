package app.com.radiantguard;

import static org.junit.Assert.assertEquals;

import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Phone keyboards send text in three ways: one digit at a time, several at once (paste, suggestion, autofill) and
 * as "composing" text that is still being written. All three must reach the mobile number box on the login page.
 */
@RunWith(AndroidJUnit4.class)
public class KeyboardTypingTest {

  interface Keyboard { void type(InputConnection to); }

  @Test public void oneDigitAtATime() throws Exception {
    assertEquals("9876543210", typed(to -> { for (char c : "9876543210".toCharArray()) to.commitText(String.valueOf(c), 1); }));
  }

  @Test public void severalDigitsAtOnce() throws Exception {
    assertEquals("9876543210", typed(to -> to.commitText("9876543210", 1)));
  }

  @Test public void composingDigits() throws Exception {
    assertEquals("9876543210", typed(to -> { for (int i = 1; i <= 10; i++) to.setComposingText("9876543210".substring(0, i), 1); }));
  }

  /** What the page itself accepted: its own Continue button opens only for ten digits it has received. */
  private String typed(Keyboard keyboard) throws Exception {
    try (ActivityScenario<MainActivity> app = ActivityScenario.launch(MainActivity.class)) {
      String box = "document.getElementById('mobile-number')";
      for (int i = 0; i < 40 && !"true".equals(js(app, "!!" + box + " && Object.keys(" + box + ").some(k => k.startsWith('__reactProps'))")); i++) Thread.sleep(500);
      Thread.sleep(1500);
      app.onActivity(a -> a.getBridge().getWebView().requestFocus());
      js(app, box + ".focus()");
      Thread.sleep(1000);
      app.onActivity(a -> {
        WebView web = a.getBridge().getWebView();
        keyboard.type(web.onCreateInputConnection(new EditorInfo()));
      });
      Thread.sleep(1500);
      String got = js(app, box + ".value");
      String open = js(app, "!" + box + ".form.querySelector('button[type=submit]').disabled");
      return "true".equals(open) ? got.replace("\"", "") : "shown " + got + ", Continue open: " + open;
    }
  }

  private static String js(ActivityScenario<MainActivity> app, String code) throws Exception {
    AtomicReference<String> out = new AtomicReference<>();
    CountDownLatch done = new CountDownLatch(1);
    app.onActivity(a -> a.getBridge().getWebView().evaluateJavascript(code, v -> { out.set(v); done.countDown(); }));
    done.await(10, TimeUnit.SECONDS);
    return out.get();
  }
}
