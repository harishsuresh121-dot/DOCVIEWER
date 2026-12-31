package com.docviewer.app;

import android.content.Intent;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private OnBackPressedCallback backCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DocumentIntentPlugin.class);
        registerPlugin(DownloadSaverPlugin.class);
        registerPlugin(ExternalLinkPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        // Cold-start Open With / Share intent handling (queued until JS bridge is ready).
        DocumentIntentPlugin.handleIncomingIntent(this, getBridge(), getIntent());

        backCallback = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    exitApp();
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){ return Boolean(window.__dvHandleBack && window.__dvHandleBack()); })()",
                    value -> {
                        if (!"true".equals(value)) {
                            runOnUiThread(MainActivity.this::exitApp);
                        }
                    }
                );
            }
        };
        getOnBackPressedDispatcher().addCallback(this, backCallback);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        // Warm / background Open With / Share intent handling.
        DocumentIntentPlugin.handleIncomingIntent(this, getBridge(), intent);
    }

    private void exitApp() {
        backCallback.setEnabled(false);
        getOnBackPressedDispatcher().onBackPressed();
        backCallback.setEnabled(true);
    }
}
