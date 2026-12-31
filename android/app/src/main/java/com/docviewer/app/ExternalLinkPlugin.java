package com.docviewer.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Security-hardened native Android hyperlink launcher.
 * Strictly allows http, https, mailto, tel, and sms schemes only.
 * Uses ACTION_DIAL (never auto-calls), ACTION_SENDTO (never auto-sends),
 * and ACTION_VIEW + CATEGORY_BROWSABLE (supports App Links / native app redirection with browser fallback).
 */
@CapacitorPlugin(name = "ExternalLink")
public class ExternalLinkPlugin extends Plugin {

    private static final Set<String> ALLOWED_SCHEMES = new HashSet<>(
        Arrays.asList("http", "https", "mailto", "tel", "sms")
    );

    @PluginMethod
    public void openUrl(PluginCall call) {
        String rawUrl = call.getString("url", "");
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("Empty link.");
            return;
        }

        Uri uri;
        try {
            uri = Uri.parse(rawUrl.trim());
        } catch (Exception ex) {
            call.reject("Malformed link.", ex);
            return;
        }

        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
        if (!ALLOWED_SCHEMES.contains(scheme)) {
            call.reject("Blocked unsupported or unsafe link scheme: " + scheme);
            return;
        }

        Intent intent;
        if ("tel".equals(scheme)) {
            intent = new Intent(Intent.ACTION_DIAL, uri);
        } else if ("mailto".equals(scheme) || "sms".equals(scheme)) {
            intent = new Intent(Intent.ACTION_SENDTO, uri);
        } else {
            intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        try {
            getContext().startActivity(intent);
            JSObject out = new JSObject();
            out.put("ok", true);
            out.put("scheme", scheme);
            call.resolve(out);
        } catch (ActivityNotFoundException ex) {
            call.reject("No application available to handle this link.", ex);
        } catch (Exception ex) {
            call.reject("Could not open link: " + (ex.getMessage() != null ? ex.getMessage() : "unknown error"), ex);
        }
    }
}
