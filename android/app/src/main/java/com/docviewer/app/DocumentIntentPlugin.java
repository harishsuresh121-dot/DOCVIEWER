package com.docviewer.app;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.webkit.MimeTypeMap;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native Android bridge for system-level "Open With" (VIEW), Share (SEND), and
 * Multi-Share (SEND_MULTIPLE) document intents. Streams content:// and file:// URIs
 * via ContentResolver into app-private cache storage without Base64 overhead or
 * broad storage permissions.
 */
@CapacitorPlugin(name = "DocumentIntent")
public class DocumentIntentPlugin extends Plugin {

    private static final String INCOMING_DIR = "incoming";
    private static final long STALE_CACHE_MS = 24L * 60L * 60L * 1000L;
    private static final long MAX_COPY_BYTES = 150L * 1024L * 1024L;
    private static final int BUFFER_BYTES = 64 * 1024;

    private static final ExecutorService IO_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final List<JSObject> PENDING_BATCHES = new ArrayList<>();
    private static final Set<String> RECENT_FINGERPRINTS = new LinkedHashSet<>();
    private static DocumentIntentPlugin activeInstance;

    @Override
    public void load() {
        activeInstance = this;
        pruneStaleCache(getContext());
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    /** Called by MainActivity on cold start and onNewIntent(). */
    public static void handleIncomingIntent(Context context, Bridge bridge, Intent intent) {
        if (context == null || intent == null) return;
        final String action = intent.getAction();
        if (!Intent.ACTION_VIEW.equals(action)
            && !Intent.ACTION_SEND.equals(action)
            && !Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            return;
        }

        final List<Uri> uris = extractUris(intent);
        if (uris.isEmpty()) return;

        final String fingerprint = buildFingerprint(intent, uris);
        synchronized (RECENT_FINGERPRINTS) {
            if (RECENT_FINGERPRINTS.contains(fingerprint)) {
                return;
            }
            RECENT_FINGERPRINTS.add(fingerprint);
            while (RECENT_FINGERPRINTS.size() > 24) {
                String oldest = RECENT_FINGERPRINTS.iterator().next();
                RECENT_FINGERPRINTS.remove(oldest);
            }
        }

        final int flags = intent.getFlags();
        final String fallbackMime = intent.getType();
        final Context appCtx = context.getApplicationContext();

        IO_EXECUTOR.execute(() -> {
            JSArray items = new JSArray();
            ContentResolver resolver = appCtx.getContentResolver();
            File dir = new File(appCtx.getCacheDir(), INCOMING_DIR);
            if (!dir.exists() && !dir.mkdirs()) {
                return;
            }

            for (Uri uri : uris) {
                JSObject entry = stageUri(appCtx, resolver, bridge, dir, uri, flags, fallbackMime);
                items.put(entry);
            }

            JSObject batch = new JSObject();
            batch.put("action", action);
            batch.put("fingerprint", fingerprint);
            batch.put("timestamp", System.currentTimeMillis());
            batch.put("items", items);

            DocumentIntentPlugin plugin = activeInstance;
            if (plugin != null && plugin.hasListeners("incomingDocuments")) {
                plugin.notifyListeners("incomingDocuments", batch, false);
            } else {
                synchronized (PENDING_BATCHES) {
                    PENDING_BATCHES.add(batch);
                }
            }
        });
    }

    @PluginMethod
    public void consumePendingIntents(PluginCall call) {
        JSArray batches = new JSArray();
        synchronized (PENDING_BATCHES) {
            for (JSObject batch : PENDING_BATCHES) {
                batches.put(batch);
            }
            PENDING_BATCHES.clear();
        }
        JSObject result = new JSObject();
        result.put("batches", batches);
        call.resolve(result);
    }

    @PluginMethod
    public void cleanupIncomingFile(PluginCall call) {
        String cacheName = call.getString("cacheName", "");
        if (cacheName != null && !cacheName.isEmpty() && !cacheName.contains("/") && !cacheName.contains("\\") && !cacheName.contains("..")) {
            File target = new File(new File(getContext().getCacheDir(), INCOMING_DIR), cacheName);
            if (target.exists()) {
                //noinspection ResultOfMethodCallIgnored
                target.delete();
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.fromParts("package", getContext().getPackageName(), null));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception ex) {
            call.reject("Could not open system app settings.", ex);
        }
    }

    private static JSObject stageUri(
        Context ctx,
        ContentResolver resolver,
        Bridge bridge,
        File dir,
        Uri uri,
        int intentFlags,
        String fallbackMime
    ) {
        JSObject obj = new JSObject();
        obj.put("uri", uri.toString());

        // Best-effort persistable read permission if the provider granted it.
        if ((intentFlags & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0) {
            try {
                resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (SecurityException | IllegalArgumentException ignored) {
                // Most Open With / messaging providers only issue temporary read grants.
            }
        }

        String displayName = queryDisplayName(resolver, uri);
        long declaredSize = queryDeclaredSize(resolver, uri);
        String mime = resolveMime(resolver, uri, fallbackMime);

        File dest = null;
        try (InputStream in = resolver.openInputStream(uri)) {
            if (in == null) {
                obj.put("error", "Unable to access this document. Please select the file again.");
                obj.put("errorCode", "UNREADABLE_URI");
                return obj;
            }

            String safeBase = sanitizeFileName(displayName != null && !displayName.isEmpty() ? displayName : guessName(uri, mime));
            String cacheName = UUID.randomUUID().toString() + "_" + safeBase;
            dest = new File(dir, cacheName);

            byte[] buffer = new byte[BUFFER_BYTES];
            byte[] head = new byte[16];
            int headLen = 0;
            long total = 0;
            int read;

            try (FileOutputStream out = new FileOutputStream(dest)) {
                while ((read = in.read(buffer)) != -1) {
                    if (headLen < head.length) {
                        int take = Math.min(head.length - headLen, read);
                        System.arraycopy(buffer, 0, head, headLen, take);
                        headLen += take;
                    }
                    total += read;
                    if (total > MAX_COPY_BYTES) {
                        throw new IllegalStateException("FILE_TOO_LARGE");
                    }
                    out.write(buffer, 0, read);
                }
                out.flush();
            }

            if (total == 0) {
                //noinspection ResultOfMethodCallIgnored
                dest.delete();
                obj.put("name", safeBase);
                obj.put("error", "This document is empty (0 bytes).");
                obj.put("errorCode", "EMPTY_FILE");
                return obj;
            }

            String signatureHex = bytesToHex(head, headLen);
            String localUrl = (bridge != null ? bridge.getLocalUrl() : "https://localhost")
                + "/_capacitor_file_" + Uri.encode(dest.getAbsolutePath(), "/");

            obj.put("name", displayName != null && !displayName.isEmpty() ? displayName : safeBase);
            obj.put("mime", mime != null ? mime : "");
            obj.put("size", total > 0 ? total : declaredSize);
            obj.put("signatureHex", signatureHex);
            obj.put("cacheName", cacheName);
            obj.put("localUrl", localUrl);
            obj.put("ok", true);
            return obj;
        } catch (SecurityException ex) {
            if (dest != null && dest.exists()) {
                //noinspection ResultOfMethodCallIgnored
                dest.delete();
            }
            obj.put("name", displayName != null ? displayName : "");
            obj.put("error", "Unable to access this document because permission expired. Please select the file again.");
            obj.put("errorCode", "PERMISSION_EXPIRED");
            return obj;
        } catch (IllegalStateException ex) {
            if (dest != null && dest.exists()) {
                //noinspection ResultOfMethodCallIgnored
                dest.delete();
            }
            obj.put("name", displayName != null ? displayName : "");
            obj.put("error", "This document exceeds the 150 MB safety limit for local preview.");
            obj.put("errorCode", "FILE_TOO_LARGE");
            return obj;
        } catch (Exception ex) {
            if (dest != null && dest.exists()) {
                //noinspection ResultOfMethodCallIgnored
                dest.delete();
            }
            obj.put("name", displayName != null ? displayName : "");
            obj.put("error", "Unable to read this document. Please select the file again.");
            obj.put("errorCode", "IO_ERROR");
            return obj;
        }
    }

    private static List<Uri> extractUris(Intent intent) {
        Set<Uri> found = new LinkedHashSet<>();
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action)) {
            Uri data = intent.getData();
            if (data != null) found.add(data);
        } else if (Intent.ACTION_SEND.equals(action)) {
            Uri stream = getParcelableExtraCompat(intent, Intent.EXTRA_STREAM, Uri.class);
            if (stream != null) found.add(stream);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> streams = getParcelableArrayListExtraCompat(intent, Intent.EXTRA_STREAM, Uri.class);
            if (streams != null) {
                for (Uri u : streams) {
                    if (u != null) found.add(u);
                }
            }
        }
        ClipData clip = intent.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri u = clip.getItemAt(i).getUri();
                if (u != null) found.add(u);
            }
        }
        return new ArrayList<>(found);
    }

    @SuppressWarnings("deprecation")
    private static <T> T getParcelableExtraCompat(Intent intent, String key, Class<T> clazz) {
        if (Build.VERSION.SDK_INT >= 33) {
            return intent.getParcelableExtra(key, clazz);
        }
        Object raw = intent.getParcelableExtra(key);
        return clazz.isInstance(raw) ? clazz.cast(raw) : null;
    }

    @SuppressWarnings({"deprecation", "unchecked"})
    private static <T> ArrayList<T> getParcelableArrayListExtraCompat(Intent intent, String key, Class<T> clazz) {
        if (Build.VERSION.SDK_INT >= 33) {
            return intent.getParcelableArrayListExtra(key, clazz);
        }
        return (ArrayList<T>) intent.getParcelableArrayListExtra(key);
    }

    private static String buildFingerprint(Intent intent, List<Uri> uris) {
        StringBuilder sb = new StringBuilder();
        sb.append(intent.getAction()).append('|');
        for (Uri u : uris) {
            sb.append(u.toString()).append(',');
        }
        sb.append('|').append(System.identityHashCode(intent));
        return sb.toString();
    }

    private static String queryDisplayName(ContentResolver resolver, Uri uri) {
        if (ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
            try (Cursor cursor = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (idx >= 0 && !cursor.isNull(idx)) {
                        return cursor.getString(idx);
                    }
                }
            } catch (Exception ignored) {
                // Fall back to path segment below.
            }
        }
        return uri.getLastPathSegment();
    }

    private static long queryDeclaredSize(ContentResolver resolver, Uri uri) {
        if (ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
            try (Cursor cursor = resolver.query(uri, new String[]{OpenableColumns.SIZE}, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    int idx = cursor.getColumnIndex(OpenableColumns.SIZE);
                    if (idx >= 0 && !cursor.isNull(idx)) {
                        return cursor.getLong(idx);
                    }
                }
            } catch (Exception ignored) {
                return -1L;
            }
        }
        return -1L;
    }

    private static String resolveMime(ContentResolver resolver, Uri uri, String fallback) {
        try {
            String queried = resolver.getType(uri);
            if (queried != null && !queried.isEmpty()) return queried;
        } catch (Exception ignored) {
            // Fall through to intent type.
        }
        return fallback;
    }

    private static String sanitizeFileName(String raw) {
        String cleaned = raw.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1F]", "_").trim();
        if (cleaned.isEmpty()) cleaned = "document";
        if (cleaned.length() > 140) {
            int dot = cleaned.lastIndexOf('.');
            if (dot > 0 && cleaned.length() - dot <= 10) {
                String ext = cleaned.substring(dot);
                cleaned = cleaned.substring(0, 140 - ext.length()) + ext;
            } else {
                cleaned = cleaned.substring(0, 140);
            }
        }
        return cleaned;
    }

    private static String guessName(Uri uri, String mime) {
        String ext = mime != null ? MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) : null;
        if (ext != null && !ext.isEmpty()) {
            return "document." + ext.toLowerCase(Locale.ROOT);
        }
        String last = uri.getLastPathSegment();
        return last != null && !last.isEmpty() ? last : "document";
    }

    private static String bytesToHex(byte[] bytes, int len) {
        char[] hex = "0123456789abcdef".toCharArray();
        char[] out = new char[len * 2];
        for (int i = 0; i < len; i++) {
            int v = bytes[i] & 0xFF;
            out[i * 2] = hex[v >>> 4];
            out[i * 2 + 1] = hex[v & 0x0F];
        }
        return new String(out);
    }

    private static void pruneStaleCache(Context context) {
        if (context == null) return;
        IO_EXECUTOR.execute(() -> {
            File dir = new File(context.getCacheDir(), INCOMING_DIR);
            File[] files = dir.listFiles();
            if (files == null) return;
            long cutoff = System.currentTimeMillis() - STALE_CACHE_MS;
            for (File f : files) {
                if (f.isFile() && f.lastModified() < cutoff) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        });
    }
}
