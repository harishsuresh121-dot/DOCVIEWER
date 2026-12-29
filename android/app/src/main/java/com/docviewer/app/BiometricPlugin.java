package com.docviewer.app;

import android.app.KeyguardManager;
import android.content.Context;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.Executor;

@CapacitorPlugin(name = "DocViewerBiometric")
public class BiometricPlugin extends Plugin {

    private int safeCanAuthenticate(BiometricManager manager, int authenticators) {
        try {
            return manager.canAuthenticate(authenticators);
        } catch (Exception ex) {
            return BiometricManager.BIOMETRIC_ERROR_UNSUPPORTED;
        }
    }

    private boolean isDeviceSecure(Context context) {
        try {
            KeyguardManager km = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
            return km != null && km.isDeviceSecure();
        } catch (Exception ex) {
            return false;
        }
    }

    private String describeStatus(int strongStatus, int weakStatus, boolean deviceSecure) {
        if (strongStatus == BiometricManager.BIOMETRIC_SUCCESS || weakStatus == BiometricManager.BIOMETRIC_SUCCESS) {
            return deviceSecure
                ? "Fingerprint, face unlock, or device screen lock is ready."
                : "Fingerprint or face unlock is ready.";
        }
        if (deviceSecure) {
            return "Device screen lock (PIN, pattern, or password) is ready.";
        }
        int code = weakStatus != BiometricManager.BIOMETRIC_ERROR_UNSUPPORTED ? weakStatus : strongStatus;
        switch (code) {
            case BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED:
                return "No fingerprint, face unlock, or screen lock is set up on this phone. Add one in phone Settings.";
            case BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE:
                return "No biometric sensor found and no screen lock is set up.";
            case BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE:
                return "Biometric sensor is temporarily unavailable. Try again in a moment.";
            case BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED:
                return "A security update is required before biometrics can be used.";
            default:
                return "Set up a fingerprint, face unlock, or screen lock in phone Settings to enable this.";
        }
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        Context context = getContext();
        BiometricManager manager = BiometricManager.from(context);
        int strongStatus = safeCanAuthenticate(manager, BiometricManager.Authenticators.BIOMETRIC_STRONG);
        int weakStatus = safeCanAuthenticate(manager, BiometricManager.Authenticators.BIOMETRIC_WEAK);
        boolean deviceSecure = isDeviceSecure(context);

        boolean hasBiometric =
            strongStatus == BiometricManager.BIOMETRIC_SUCCESS
            || weakStatus == BiometricManager.BIOMETRIC_SUCCESS;
        boolean available = hasBiometric || deviceSecure;

        JSObject result = new JSObject();
        result.put("available", available);
        result.put("hasBiometric", hasBiometric);
        result.put("hasCredential", deviceSecure);
        result.put("biometryType", hasBiometric ? "biometric" : (deviceSecure ? "credential" : "none"));
        result.put("strongStatus", strongStatus);
        result.put("weakStatus", weakStatus);
        result.put("sdkInt", Build.VERSION.SDK_INT);
        result.put("reason", describeStatus(strongStatus, weakStatus, deviceSecure));
        call.resolve(result);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        FragmentActivity activity = getActivity();
        if (activity == null) {
            JSObject result = new JSObject();
            result.put("verified", false);
            result.put("error", "Activity unavailable.");
            call.resolve(result);
            return;
        }

        String title = call.getString("title", "Unlock DOCVIEWER");
        String subtitle = call.getString("subtitle", "Verify it\u2019s you to open your private library.");

        Context context = getContext();
        BiometricManager manager = BiometricManager.from(context);
        int strongStatus = safeCanAuthenticate(manager, BiometricManager.Authenticators.BIOMETRIC_STRONG);
        int weakStatus = safeCanAuthenticate(manager, BiometricManager.Authenticators.BIOMETRIC_WEAK);
        boolean deviceSecure = isDeviceSecure(context);
        boolean hasBiometric =
            strongStatus == BiometricManager.BIOMETRIC_SUCCESS
            || weakStatus == BiometricManager.BIOMETRIC_SUCCESS;

        if (!hasBiometric && !deviceSecure) {
            JSObject result = new JSObject();
            result.put("verified", false);
            result.put("error", describeStatus(strongStatus, weakStatus, false));
            call.resolve(result);
            return;
        }

        activity.runOnUiThread(() -> {
            Executor executor = ContextCompat.getMainExecutor(activity);
            BiometricPrompt prompt = new BiometricPrompt(
                activity,
                executor,
                new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult authResult) {
                        JSObject result = new JSObject();
                        result.put("verified", true);
                        call.resolve(result);
                    }

                    @Override
                    public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                        JSObject result = new JSObject();
                        result.put("verified", false);
                        result.put("errorCode", errorCode);
                        result.put("error", errString.toString());
                        call.resolve(result);
                    }

                    @Override
                    public void onAuthenticationFailed() {
                        // Let BiometricPrompt allow retries.
                    }
                }
            );

            try {
                BiometricPrompt.PromptInfo promptInfo = buildPromptInfo(title, subtitle, hasBiometric, deviceSecure);
                prompt.authenticate(promptInfo);
            } catch (Exception firstError) {
                try {
                    // Safe universal fallback: biometric only with negative cancel button.
                    BiometricPrompt.PromptInfo fallback = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title)
                        .setSubtitle(subtitle)
                        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK)
                        .setNegativeButtonText("Cancel")
                        .build();
                    prompt.authenticate(fallback);
                } catch (Exception secondError) {
                    JSObject result = new JSObject();
                    result.put("verified", false);
                    result.put(
                        "error",
                        secondError.getMessage() != null ? secondError.getMessage() : "Authentication failed."
                    );
                    call.resolve(result);
                }
            }
        });
    }

    @SuppressWarnings("deprecation")
    private BiometricPrompt.PromptInfo buildPromptInfo(
        String title,
        String subtitle,
        boolean hasBiometric,
        boolean deviceSecure
    ) {
        BiometricPrompt.PromptInfo.Builder builder = new BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setSubtitle(subtitle);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (hasBiometric && deviceSecure) {
                builder.setAllowedAuthenticators(
                    BiometricManager.Authenticators.BIOMETRIC_WEAK
                    | BiometricManager.Authenticators.DEVICE_CREDENTIAL
                );
            } else if (hasBiometric) {
                builder.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK);
                builder.setNegativeButtonText("Cancel");
            } else {
                builder.setAllowedAuthenticators(BiometricManager.Authenticators.DEVICE_CREDENTIAL);
            }
        } else {
            // Android 10 (API 29) and older do not allow BIOMETRIC_WEAK | DEVICE_CREDENTIAL together.
            if (hasBiometric) {
                builder.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK);
                builder.setNegativeButtonText("Use App PIN");
            } else {
                builder.setDeviceCredentialAllowed(true);
            }
        }

        return builder.build();
    }
}
