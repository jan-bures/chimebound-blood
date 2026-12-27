package game.chimebound;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.json.JSONObject;

/** Hosts the Blood/WebAssembly game, which ships inside the app as one offline HTML file. */
public class MainActivity extends Activity {
    // Google reserves this host for content served from app assets. A fixed https origin
    // keeps localStorage, where the game saves, in the same place across updates.
    private static final String ORIGIN="https://appassets.androidplatform.net/";
    private WebView game;

    @SuppressLint("SetJavaScriptEnabled")
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if(Build.VERSION.SDK_INT>=28) {
            WindowManager.LayoutParams params=getWindow().getAttributes();
            params.layoutInDisplayCutoutMode=WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(params);
        }
        game=new WebView(this);
        game.setBackgroundColor(0xff031b29);
        game.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings settings=game.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        // The board and its controls are laid out together at a fixed scale.
        settings.setTextZoom(100);
        game.addJavascriptInterface(new Native(),"ChimeboundNative");
        game.setWebViewClient(new Client());
        setContentView(game);
        game.requestFocus();
        if(Build.VERSION.SDK_INT>=33)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,this::back);
        immersive();
        game.loadUrl(ORIGIN);
    }

    /** Called from the page on a WebView thread. Only the bundled game is ever loaded here. */
    private final class Native {
        /** Progress and settings of the Java app this version replaces. */
        @JavascriptInterface public String legacySave() {
            JSONObject all=new JSONObject();
            for(Map.Entry<String,?> entry:getSharedPreferences("lake",0).getAll().entrySet()) {
                try { all.put(entry.getKey(),String.valueOf(entry.getValue())); }
                catch(org.json.JSONException e) { throw new IllegalStateException(e); }
            }
            return all.toString();
        }
        @JavascriptInterface public void haptic() {
            game.post(() -> game.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK));
        }
    }

    private final class Client extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest request) {
            if(request.getUrl().toString().equals(ORIGIN)) {
                try {
                    // The shell script has to run before the game reads its save.
                    String html=asset("chimebound.html");
                    int head=html.indexOf("<head>")+"<head>".length();
                    html=html.substring(0,head)+"<script>"+asset("native-shell.js")+"</script>"+html.substring(head);
                    return new WebResourceResponse("text/html","utf-8",
                        new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8)));
                } catch(IOException e) { throw new IllegalStateException("The game file is missing",e); }
            }
            // Everything else is inline. Answer locally so nothing can reach the network.
            return new WebResourceResponse("text/plain","utf-8",404,"Not Found",Map.of(),new ByteArrayInputStream(new byte[0]));
        }
        @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request) {
            if("https".equals(request.getUrl().getScheme())) {
                try { startActivity(new Intent(Intent.ACTION_VIEW,request.getUrl())); }
                catch(ActivityNotFoundException ignored) { /* No browser installed. */ }
            }
            return true;
        }
        @Override public boolean onRenderProcessGone(WebView view,RenderProcessGoneDetail detail) {
            // Android may reclaim the page's memory in the background. Progress is already saved.
            recreate();
            return true;
        }
    }

    private String asset(String name) throws IOException {
        try(InputStream in=getAssets().open(name)) {
            ByteArrayOutputStream out=new ByteArrayOutputStream(Math.max(8192,in.available()));
            byte[] buffer=new byte[65536];
            for(int n;(n=in.read(buffer))>0;) out.write(buffer,0,n);
            return new String(out.toByteArray(),StandardCharsets.UTF_8);
        }
    }

    private void immersive() {
        if(Build.VERSION.SDK_INT>=30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController c=getWindow().getInsetsController();
            if(c==null) return;
            c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            c.hide(WindowInsets.Type.systemBars());
        } else {
            getWindow().getDecorView().setSystemUiVisibility(5894);
        }
    }

    private void back() {
        game.evaluateJavascript("window.__chimeboundBack?window.__chimeboundBack():false",
            handled -> { if(!"true".equals(handled)) finish(); });
    }
    // Only the pre-33 fallback. Newer devices use the dispatcher registered in onCreate.
    @SuppressLint("GestureBackNavigation")
    @Override public void onBackPressed() { back(); }
    @Override public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if(focus) immersive();
    }
    @Override protected void onResume() { super.onResume(); game.onResume(); }
    @Override protected void onPause() { game.onPause(); super.onPause(); }
    @Override protected void onDestroy() { game.destroy(); super.onDestroy(); }
}
