package com.docviewer.app;

import android.app.DownloadManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.UUID;

/**
 * Native Android public Downloads saving plugin using MediaStore.Downloads (Android 10+ / API 29+)
 * with safe pending-entry publishing, duplicate-safe filenames, zero broad storage permissions,
 * and chunked streaming from app-private cache files (never requiring one huge Base64 string).
 */
@CapacitorPlugin(name = "DownloadSaver")
public class DownloadSaverPlugin extends Plugin {

    private static final String STAGE_DIR = "export_stage";
    private static final int BUFFER_BYTES = 64 * 1024;

    @PluginMethod
    public void beginStageFile(PluginCall call) {
        try {
            File dir = new File(getContext().getCacheDir(), STAGE_DIR);
            if (!dir.exists() && !dir.mkdirs()) {
                call.reject("Could not create temporary staging directory.");
                return;
            }
            String stageId = UUID.randomUUID().toString() + ".tmp";
            File f = new File(dir, stageId);
            if (!f.createNewFile()) {
                call.reject("Could not create staged file.");
                return;
            }
            JSObject out = new JSObject();
            out.put("stageId", stageId);
            call.resolve(out);
        } catch (Exception ex) {
            call.reject("Failed to start staged file write.", ex);
        }
    }

    @PluginMethod
    public void appendStageChunk(PluginCall call) {
        String stageId = call.getString("stageId", "");
        String chunkBase64 = call.getString("data", "");
        if (!isSafeStageId(stageId)) {
            call.reject("Invalid stage file id.");
            return;
        }
        try {
            File f = new File(new File(getContext().getCacheDir(), STAGE_DIR), stageId);
            byte[] decoded = Base64.decode(chunkBase64, Base64.DEFAULT);
            try (FileOutputStream out = new FileOutputStream(f, true)) {
                out.write(decoded);
            }
            call.resolve();
        } catch (Exception ex) {
            call.reject("Failed to write staged file chunk.", ex);
        }
    }

    @PluginMethod
    public void commitStageToDownloads(PluginCall call) {
        String stageId = call.getString("stageId", "");
        String requestedName = call.getString("fileName", "document.pdf");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        String subfolder = call.getString("subfolder", "DOCVIEWER");
        boolean preventOverwrite = call.getBoolean("preventOverwrite", true);

        if (!isSafeStageId(stageId)) {
            call.reject("Invalid stage file id.");
            return;
        }
        File staged = new File(new File(getContext().getCacheDir(), STAGE_DIR), stageId);
        if (!staged.exists() || staged.length() == 0) {
            //noinspection ResultOfMethodCallIgnored
            if (staged.exists()) staged.delete();
            call.reject("Converted output is empty (0 bytes).");
            return;
        }

        try {
            JSObject saved = saveStreamToDownloads(getContext(), staged, requestedName, mimeType, subfolder, preventOverwrite);
            call.resolve(saved);
        } catch (Exception ex) {
            call.reject("Could not save to Downloads: " + (ex.getMessage() != null ? ex.getMessage() : "unknown error"), ex);
        } finally {
            //noinspection ResultOfMethodCallIgnored
            if (staged.exists()) staged.delete();
        }
    }

    @PluginMethod
    public void abortStageFile(PluginCall call) {
        String stageId = call.getString("stageId", "");
        if (isSafeStageId(stageId)) {
            File staged = new File(new File(getContext().getCacheDir(), STAGE_DIR), stageId);
            if (staged.exists()) {
                //noinspection ResultOfMethodCallIgnored
                staged.delete();
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void openSavedUri(PluginCall call) {
        String uriString = call.getString("uri", "");
        String mimeType = call.getString("mimeType", "*/*");
        if (uriString == null || uriString.isEmpty()) {
            call.reject("Missing saved file URI.");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(Uri.parse(uriString), mimeType);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(Intent.createChooser(intent, "Open file"));
            call.resolve();
        } catch (Exception ex) {
            call.reject("No app found to open this file.", ex);
        }
    }

    @PluginMethod
    public void shareSavedUri(PluginCall call) {
        String uriString = call.getString("uri", "");
        String mimeType = call.getString("mimeType", "*/*");
        String fileName = call.getString("fileName", "document");
        if (uriString == null || uriString.isEmpty()) {
            call.reject("Missing saved file URI.");
            return;
        }
        try {
            Uri uri = Uri.parse(uriString);
            Intent intent = new Intent(Intent.ACTION_SEND);
            intent.setType(mimeType);
            intent.putExtra(Intent.EXTRA_STREAM, uri);
            intent.putExtra(Intent.EXTRA_SUBJECT, fileName);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(Intent.createChooser(intent, "Share " + fileName));
            call.resolve();
        } catch (Exception ex) {
            call.reject("Could not share saved file.", ex);
        }
    }

    @PluginMethod
    public void showInFolder(PluginCall call) {
        try {
            Intent intent = new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception ex) {
            call.reject("Could not open Downloads folder.", ex);
        }
    }

    private static JSObject saveStreamToDownloads(
        Context ctx,
        File sourceFile,
        String requestedName,
        String mimeType,
        String subfolder,
        boolean preventOverwrite
    ) throws Exception {
        String cleanName = sanitizeName(requestedName);
        String cleanFolder = sanitizeSubfolder(subfolder);
        String relativePath = cleanFolder.isEmpty()
            ? Environment.DIRECTORY_DOWNLOADS + "/"
            : Environment.DIRECTORY_DOWNLOADS + "/" + cleanFolder + "/";

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = ctx.getContentResolver();
            String finalName = preventOverwrite
                ? resolveUniqueMediaName(resolver, relativePath, cleanName)
                : cleanName;

            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, finalName);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType != null && !mimeType.isEmpty() ? mimeType : "application/octet-stream");
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);

            Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                throw new IllegalStateException("MediaStore rejected the Downloads entry.");
            }

            long written = 0;
            try (InputStream in = new FileInputStream(sourceFile);
                 OutputStream out = resolver.openOutputStream(uri)) {
                if (out == null) {
                    throw new IllegalStateException("Could not open Downloads output stream.");
                }
                byte[] buf = new byte[BUFFER_BYTES];
                int read;
                while ((read = in.read(buf)) != -1) {
                    out.write(buf, 0, read);
                    written += read;
                }
                out.flush();
            } catch (Exception ex) {
                // Clean up incomplete pending entry on write failure.
                try { resolver.delete(uri, null, null); } catch (Exception ignored) { }
                throw ex;
            }

            if (written <= 0) {
                try { resolver.delete(uri, null, null); } catch (Exception ignored) { }
                throw new IllegalStateException("Zero bytes written to Downloads.");
            }

            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(uri, done, null, null);

            String displayLocation = cleanFolder.isEmpty() ? "Downloads/" : "Downloads/" + cleanFolder + "/";
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("uri", uri.toString());
            result.put("fileName", finalName);
            result.put("size", written);
            result.put("location", displayLocation);
            result.put("relativePath", relativePath);
            return result;
        } else {
            // Android 9 and below legacy public Downloads directory fallback.
            File downloadsRoot = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            File targetDir = cleanFolder.isEmpty() ? downloadsRoot : new File(downloadsRoot, cleanFolder);
            if (!targetDir.exists() && !targetDir.mkdirs()) {
                throw new IllegalStateException("Could not create Downloads directory.");
            }
            String finalName = preventOverwrite ? resolveUniqueDiskName(targetDir, cleanName) : cleanName;
            File dest = new File(targetDir, finalName);
            long written = 0;
            try (InputStream in = new FileInputStream(sourceFile);
                 OutputStream out = new FileOutputStream(dest)) {
                byte[] buf = new byte[BUFFER_BYTES];
                int read;
                while ((read = in.read(buf)) != -1) {
                    out.write(buf, 0, read);
                    written += read;
                }
                out.flush();
            } catch (Exception ex) {
                //noinspection ResultOfMethodCallIgnored
                if (dest.exists()) dest.delete();
                throw ex;
            }
            String displayLocation = cleanFolder.isEmpty() ? "Downloads/" : "Downloads/" + cleanFolder + "/";
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("uri", Uri.fromFile(dest).toString());
            result.put("fileName", finalName);
            result.put("size", written);
            result.put("location", displayLocation);
            result.put("relativePath", relativePath);
            return result;
        }
    }

    private static String resolveUniqueMediaName(ContentResolver resolver, String relativePath, String fileName) {
        if (!mediaEntryExists(resolver, relativePath, fileName)) return fileName;
        int dot = fileName.lastIndexOf('.');
        String stem = dot > 0 ? fileName.substring(0, dot) : fileName;
        String ext = dot > 0 ? fileName.substring(dot) : "";
        for (int n = 1; n <= 999; n++) {
            String candidate = stem + " (" + n + ")" + ext;
            if (!mediaEntryExists(resolver, relativePath, candidate)) return candidate;
        }
        return stem + "_" + System.currentTimeMillis() + ext;
    }

    private static boolean mediaEntryExists(ContentResolver resolver, String relativePath, String fileName) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false;
        String selection = MediaStore.MediaColumns.RELATIVE_PATH + "=? AND " + MediaStore.MediaColumns.DISPLAY_NAME + "=?";
        String[] args = new String[]{relativePath, fileName};
        try (Cursor c = resolver.query(
            MediaStore.Downloads.EXTERNAL_CONTENT_URI,
            new String[]{MediaStore.MediaColumns._ID},
            selection,
            args,
            null
        )) {
            return c != null && c.moveToFirst();
        } catch (Exception ignored) {
            return false;
        }
    }

    private static String resolveUniqueDiskName(File dir, String fileName) {
        if (!new File(dir, fileName).exists()) return fileName;
        int dot = fileName.lastIndexOf('.');
        String stem = dot > 0 ? fileName.substring(0, dot) : fileName;
        String ext = dot > 0 ? fileName.substring(dot) : "";
        for (int n = 1; n <= 999; n++) {
            String candidate = stem + " (" + n + ")" + ext;
            if (!new File(dir, candidate).exists()) return candidate;
        }
        return stem + "_" + System.currentTimeMillis() + ext;
    }

    private static boolean isSafeStageId(String stageId) {
        return stageId != null && !stageId.isEmpty() && !stageId.contains("/") && !stageId.contains("\\") && !stageId.contains("..");
    }

    private static String sanitizeName(String raw) {
        String cleaned = (raw == null ? "document" : raw).replaceAll("[\\\\/:*?\"<>|\\x00-\\x1F]", "_").trim();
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

    private static String sanitizeSubfolder(String raw) {
        if (raw == null) return "";
        String[] parts = raw.split("/");
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            String clean = p.replaceAll("[\\\\:*?\"<>|\\x00-\\x1F]", "").trim();
            if (clean.isEmpty() || ".".equals(clean) || "..".equals(clean)) continue;
            if (sb.length() > 0) sb.append('/');
            sb.append(clean);
        }
        return sb.toString();
    }
}
