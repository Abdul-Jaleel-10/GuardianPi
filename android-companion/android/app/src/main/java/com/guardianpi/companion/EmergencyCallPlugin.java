package com.guardianpi.companion;

import android.Manifest;
import android.app.Activity;
import android.app.KeyguardManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.telephony.TelephonyManager;

import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "EmergencyCall",
    permissions = {
        @Permission(alias = "phone", strings = { Manifest.permission.CALL_PHONE }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
        @Permission(
            alias = "location",
            strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }
        )
    }
)
public class EmergencyCallPlugin extends Plugin {

    private static final String CHANNEL_ID = "guardianpi_emergency_call";
    private static final int NOTIFICATION_ID_BASE = 202700;

    private static volatile boolean sForegroundActive = true;

    private GuardianPiConfigStore configStore;
    private BroadcastReceiver statusReceiver;

    public static boolean isAppCurrentlyForeground() {
        return sForegroundActive;
    }

    @Override
    public void load() {
        super.load();
        configStore = new GuardianPiConfigStore(getContext());
        createEmergencyNotificationChannel();

        statusReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                notifyListeners("monitoringStatusChanged", buildMonitoringStatusObject());
            }
        };
        ContextCompat.registerReceiver(
            getContext(),
            statusReceiver,
            new IntentFilter(SafetyMonitoringService.BROADCAST_STATUS),
            ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    @Override
    protected void handleOnDestroy() {
        if (statusReceiver != null) {
            try {
                getContext().unregisterReceiver(statusReceiver);
            } catch (Exception ignored) {
                // Ignore if already unregistered
            }
            statusReceiver = null;
        }
        super.handleOnDestroy();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        sForegroundActive = true;
        notifyListeners("monitoringStatusChanged", buildMonitoringStatusObject());
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        sForegroundActive = false;
    }

    @PluginMethod
    public void getCallCapabilities(PluginCall call) {
        call.resolve(buildCapabilitiesObject());
    }

    @PluginMethod
    public void requestCallPermissions(PluginCall call) {
        if (!hasNativePermission(Manifest.permission.CALL_PHONE)) {
            requestPermissionForAlias("phone", call, "phonePermissionCallback");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && !hasNativePermission(Manifest.permission.POST_NOTIFICATIONS)) {
            requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
            return;
        }
        call.resolve(buildCapabilitiesObject());
    }

    @PermissionCallback
    private void phonePermissionCallback(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && !hasNativePermission(Manifest.permission.POST_NOTIFICATIONS)) {
            requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
            return;
        }
        call.resolve(buildCapabilitiesObject());
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        call.resolve(buildCapabilitiesObject());
    }

    @PluginMethod
    public void startSafetyMonitoring(PluginCall call) {
        String baseUrl = GuardianPiConfigStore.normalizeBaseUrl(call.getString("baseUrl", ""));
        String pairingToken = call.getString("pairingToken", "");
        boolean autoCallEnabled = call.getBoolean("autoCallEnabled", false);

        if (baseUrl.isEmpty() || pairingToken == null || pairingToken.trim().isEmpty()) {
            call.reject("INVALID_CONFIG: Configure HTTPS gateway URL and pairing token before starting monitoring.");
            return;
        }

        configStore.saveConfig(baseUrl, pairingToken, autoCallEnabled);

        if (!hasLocationPermission()) {
            requestPermissionForAlias("location", call, "startMonitoringLocationCallback");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && !hasNativePermission(Manifest.permission.POST_NOTIFICATIONS)) {
            requestPermissionForAlias("notifications", call, "startMonitoringNotifCallback");
            return;
        }

        launchForegroundMonitoringService();
        call.resolve(buildMonitoringStatusObject());
    }

    @PermissionCallback
    private void startMonitoringLocationCallback(PluginCall call) {
        if (!hasLocationPermission()) {
            call.reject("PERMISSION_DENIED: Location permission is required for GuardianPi GPS monitoring.");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && !hasNativePermission(Manifest.permission.POST_NOTIFICATIONS)) {
            requestPermissionForAlias("notifications", call, "startMonitoringNotifCallback");
            return;
        }
        launchForegroundMonitoringService();
        call.resolve(buildMonitoringStatusObject());
    }

    @PermissionCallback
    private void startMonitoringNotifCallback(PluginCall call) {
        if (!hasLocationPermission()) {
            call.reject("PERMISSION_DENIED: Location permission is required for GuardianPi GPS monitoring.");
            return;
        }
        launchForegroundMonitoringService();
        call.resolve(buildMonitoringStatusObject());
    }

    private void launchForegroundMonitoringService() {
        configStore.setMonitoringDesired(true);
        Intent startIntent = new Intent(getContext(), SafetyMonitoringService.class);
        startIntent.setAction(SafetyMonitoringService.ACTION_START);
        ContextCompat.startForegroundService(getContext(), startIntent);
    }

    @PluginMethod
    public void stopSafetyMonitoring(PluginCall call) {
        configStore.setMonitoringDesired(false);
        if (SafetyMonitoringService.isRunning()) {
            Intent stopIntent = new Intent(getContext(), SafetyMonitoringService.class);
            stopIntent.setAction(SafetyMonitoringService.ACTION_STOP);
            getContext().startService(stopIntent);
        } else {
            configStore.setServiceState(false, "STOPPED", "Stopped", true, null);
        }
        call.resolve(buildMonitoringStatusObject());
    }

    @PluginMethod
    public void updateMonitoringConfig(PluginCall call) {
        String baseUrl = call.getString("baseUrl", configStore.getBaseUrl());
        String pairingToken = call.getString("pairingToken", configStore.getPairingToken());
        boolean autoCallEnabled = call.getBoolean("autoCallEnabled", configStore.isAutoCallEnabled());
        configStore.saveConfig(baseUrl, pairingToken, autoCallEnabled);

        if (SafetyMonitoringService.isRunning()) {
            Intent updateIntent = new Intent(getContext(), SafetyMonitoringService.class);
            updateIntent.setAction(SafetyMonitoringService.ACTION_UPDATE_CONFIG);
            getContext().startService(updateIntent);
        }
        call.resolve(buildMonitoringStatusObject());
    }

    @PluginMethod
    public void getMonitoringStatus(PluginCall call) {
        call.resolve(buildMonitoringStatusObject());
    }

    @PluginMethod
    public void getBatteryOptimizationStatus(PluginCall call) {
        JSObject obj = new JSObject();
        obj.put("batteryOptimizationIgnored", isIgnoringBatteryOptimizations());
        call.resolve(obj);
    }

    @PluginMethod
    public void openBatteryOptimizationSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ok = new JSObject();
            ok.put("opened", true);
            call.resolve(ok);
        } catch (Exception ex) {
            try {
                Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                fallback.setData(Uri.parse("package:" + getContext().getPackageName()));
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                JSObject ok = new JSObject();
                ok.put("opened", true);
                call.resolve(ok);
            } catch (Exception inner) {
                call.reject("SETTINGS_UNAVAILABLE: Open App Info -> Battery settings manually on this device.");
            }
        }
    }

    @PluginMethod
    public void placeEmergencyCall(PluginCall call) {
        Context context = getContext();
        Activity activity = getActivity();
        String rawNumber = call.getString("phoneNumber", "");
        String callRequestId = call.getString("callRequestId", "");
        String incidentId = call.getString("incidentId", "");
        String recipientMasked = call.getString("recipientMasked", "");
        boolean allowNotificationFallback = call.getBoolean("allowNotificationFallback", true);

        String sanitized = GuardianPiConfigStore.sanitizePhoneNumber(rawNumber);
        if (sanitized == null) {
            call.reject("INVALID_NUMBER: Configured emergency contact number is missing or invalid.");
            return;
        }

        if (callRequestId != null && !callRequestId.isEmpty() && !"TEST-CALL-MANUAL".equals(callRequestId)) {
            configStore.markCallHandled(callRequestId);
        }

        PackageManager pm = context.getPackageManager();
        if (!pm.hasSystemFeature(PackageManager.FEATURE_TELEPHONY)) {
            call.reject("UNSUPPORTED_DEVICE: Device does not support cellular voice telephony.");
            return;
        }

        SimStatus sim = readSimStatus(context);
        if (!sim.ready) {
            call.reject("SIM_UNAVAILABLE: Cellular SIM is not ready (" + sim.label + ").");
            return;
        }

        if (!hasNativePermission(Manifest.permission.CALL_PHONE)) {
            if (allowNotificationFallback) {
                postActionableCallNotification(sanitized, recipientMasked, incidentId, callRequestId, false);
            }
            call.reject("PERMISSION_DENIED: CALL_PHONE runtime permission has not been granted.");
            return;
        }

        boolean lockedOrScreenOff = isDeviceLockedOrScreenOff(context);
        boolean appForegroundNow = sForegroundActive && activity != null && !activity.isFinishing();

        // Respect Android 10+ (API 29+) background activity launch restrictions honestly
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && (!appForegroundNow || lockedOrScreenOff)) {
            boolean posted = false;
            if (allowNotificationFallback) {
                posted = postActionableCallNotification(sanitized, recipientMasked, incidentId, callRequestId, true);
            }
            JSObject result = new JSObject();
            result.put("initiated", false);
            result.put("blockedByBackgroundPolicy", true);
            result.put("userInteractionRequired", true);
            result.put("notificationPosted", posted);
            result.put(
                "reason",
                "Android restricts automatic background or locked-screen call activity launches; posted actionable notification for user-initiated call."
            );
            call.resolve(result);
            return;
        }

        Intent callIntent = new Intent(Intent.ACTION_CALL);
        callIntent.setData(Uri.parse("tel:" + sanitized));
        callIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        if (callIntent.resolveActivity(pm) == null) {
            call.reject("UNSUPPORTED_DEVICE: No Android Phone dialer available to handle ACTION_CALL.");
            return;
        }

        try {
            if (activity != null) {
                activity.startActivity(callIntent);
            } else {
                context.startActivity(callIntent);
            }
            JSObject ok = new JSObject();
            ok.put("initiated", true);
            ok.put("blockedByBackgroundPolicy", false);
            ok.put("mode", "ACTION_CALL_INTENT");
            ok.put("simState", sim.label);
            ok.put("callRequestId", callRequestId);
            ok.put("incidentId", incidentId);
            call.resolve(ok);
        } catch (SecurityException secEx) {
            boolean posted = false;
            if (allowNotificationFallback) {
                posted = postActionableCallNotification(sanitized, recipientMasked, incidentId, callRequestId, false);
            }
            JSObject blocked = new JSObject();
            blocked.put("initiated", false);
            blocked.put("blockedByBackgroundPolicy", true);
            blocked.put("notificationPosted", posted);
            blocked.put("reason", "Android SecurityException launching ACTION_CALL: " + secEx.getMessage());
            call.resolve(blocked);
        } catch (ActivityNotFoundException | IllegalStateException launchEx) {
            call.reject("CALL_LAUNCH_ERROR: " + launchEx.getMessage());
        }
    }

    @PluginMethod
    public void showEmergencyCallNotification(PluginCall call) {
        String sanitized = GuardianPiConfigStore.sanitizePhoneNumber(call.getString("phoneNumber", ""));
        if (sanitized == null) {
            call.reject("INVALID_NUMBER: Cannot post emergency call notification without valid contact.");
            return;
        }
        String incidentId = call.getString("incidentId", "GuardianPi Alert");
        String callRequestId = call.getString("callRequestId", "");
        String recipientMasked = call.getString("recipientMasked", "");
        boolean hasCallPerm = hasNativePermission(Manifest.permission.CALL_PHONE);

        boolean posted = postActionableCallNotification(
            sanitized,
            recipientMasked,
            incidentId,
            callRequestId,
            hasCallPerm
        );
        JSObject res = new JSObject();
        res.put("posted", posted);
        call.resolve(res);
    }

    private JSObject buildCapabilitiesObject() {
        Context context = getContext();
        PackageManager pm = context.getPackageManager();
        boolean supported = pm.hasSystemFeature(PackageManager.FEATURE_TELEPHONY);
        SimStatus sim = readSimStatus(context);
        boolean locked = isDeviceLockedOrScreenOff(context);

        JSObject obj = new JSObject();
        obj.put("nativePlugin", true);
        obj.put("supported", supported);
        obj.put("simReady", supported && sim.ready);
        obj.put("simState", sim.label);
        obj.put("callPermission", permissionStateLabel("phone", Manifest.permission.CALL_PHONE));
        obj.put(
            "notificationPermission",
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? permissionStateLabel("notifications", Manifest.permission.POST_NOTIFICATIONS)
                : "granted"
        );
        obj.put("locationPermission", hasLocationPermission() ? "granted" : permissionStateLabel("location", Manifest.permission.ACCESS_FINE_LOCATION));
        obj.put("isAppForeground", sForegroundActive);
        obj.put("isScreenLocked", locked);
        obj.put("batteryOptimizationIgnored", isIgnoringBatteryOptimizations());
        return obj;
    }

    private JSObject buildMonitoringStatusObject() {
        boolean running = SafetyMonitoringService.isRunning();
        JSObject obj = new JSObject();
        obj.put("serviceActive", running);
        obj.put("gpsStatus", running ? configStore.getGpsStatus() : "STOPPED");
        obj.put("callMonitorStatus", running ? configStore.getCallMonitorStatus() : "Stopped");
        obj.put("networkConnected", configStore.isNetworkConnectedFlag());
        obj.put("gpsPermission", hasLocationPermission() ? "granted" : permissionStateLabel("location", Manifest.permission.ACCESS_FINE_LOCATION));
        obj.put(
            "notificationPermission",
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? permissionStateLabel("notifications", Manifest.permission.POST_NOTIFICATIONS)
                : "granted"
        );
        obj.put("callPermission", permissionStateLabel("phone", Manifest.permission.CALL_PHONE));
        obj.put("batteryOptimizationIgnored", isIgnoringBatteryOptimizations());
        obj.put("lastError", configStore.getLastError());

        Double lat = configStore.getLastLat();
        Double lon = configStore.getLastLon();
        Double acc = configStore.getLastAccuracy();
        if (lat != null && lon != null) {
            obj.put("latitude", lat);
            obj.put("longitude", lon);
        }
        if (acc != null) {
            obj.put("accuracyM", acc);
        }
        obj.put("gpsTimestamp", configStore.getLastGpsTimestamp());
        obj.put("gpsLocalTime", configStore.getLastGpsLocalTime());
        obj.put("lastGpsSyncAt", configStore.getLastGpsSyncAt());
        obj.put("lastBackendSyncAt", configStore.getLastBackendSyncAt());

        String lastCallId = configStore.getLastCallRequestId();
        if (lastCallId != null && !lastCallId.isEmpty()) {
            JSObject callEvt = new JSObject();
            callEvt.put("callRequestId", lastCallId);
            callEvt.put("incidentId", configStore.getLastCallIncidentId());
            callEvt.put("status", configStore.getLastCallStatus());
            callEvt.put("recipientMasked", configStore.getLastCallMasked());
            callEvt.put("time", configStore.getLastCallTime());
            obj.put("lastCallEvent", callEvt);
        }
        return obj;
    }

    private boolean isIgnoringBatteryOptimizations() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return true;
        }
        try {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            return pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean hasLocationPermission() {
        return hasNativePermission(Manifest.permission.ACCESS_FINE_LOCATION)
            || hasNativePermission(Manifest.permission.ACCESS_COARSE_LOCATION);
    }

    private boolean hasNativePermission(String manifestPerm) {
        return ActivityCompat.checkSelfPermission(getContext(), manifestPerm) == PackageManager.PERMISSION_GRANTED;
    }

    private String permissionStateLabel(String alias, String manifestPerm) {
        if (hasNativePermission(manifestPerm)) {
            return "granted";
        }
        PermissionState state = getPermissionState(alias);
        if (state == null) return "prompt";
        return state.toString().toLowerCase();
    }

    private boolean isDeviceLockedOrScreenOff(Context context) {
        try {
            KeyguardManager km = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            boolean locked = km != null && km.isKeyguardLocked();
            boolean interactive = pm == null || pm.isInteractive();
            return locked || !interactive;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static class SimStatus {
        final boolean ready;
        final String label;

        SimStatus(boolean ready, String label) {
            this.ready = ready;
            this.label = label;
        }
    }

    private SimStatus readSimStatus(Context context) {
        try {
            TelephonyManager tm = (TelephonyManager) context.getSystemService(Context.TELEPHONY_SERVICE);
            if (tm == null) {
                return new SimStatus(false, "TELEPHONY_UNAVAILABLE");
            }
            int state = tm.getSimState();
            switch (state) {
                case TelephonyManager.SIM_STATE_READY:
                    return new SimStatus(true, "READY");
                case TelephonyManager.SIM_STATE_ABSENT:
                    return new SimStatus(false, "ABSENT");
                case TelephonyManager.SIM_STATE_PIN_REQUIRED:
                    return new SimStatus(false, "PIN_REQUIRED");
                case TelephonyManager.SIM_STATE_PUK_REQUIRED:
                    return new SimStatus(false, "PUK_REQUIRED");
                case TelephonyManager.SIM_STATE_NETWORK_LOCKED:
                    return new SimStatus(false, "NETWORK_LOCKED");
                case TelephonyManager.SIM_STATE_NOT_READY:
                    return new SimStatus(false, "NOT_READY");
                case TelephonyManager.SIM_STATE_PERM_DISABLED:
                    return new SimStatus(false, "PERM_DISABLED");
                case TelephonyManager.SIM_STATE_CARD_IO_ERROR:
                    return new SimStatus(false, "CARD_IO_ERROR");
                default:
                    return new SimStatus(false, "UNKNOWN");
            }
        } catch (Exception ex) {
            return new SimStatus(false, "ERROR");
        }
    }

    private void createEmergencyNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "GuardianPi Emergency Call Alerts",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Actionable notifications when background automatic SIM calling is blocked by Android.");
            NotificationManager nm = getContext().getSystemService(NotificationManager.class);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    private boolean postActionableCallNotification(
        String sanitizedNumber,
        String recipientMasked,
        String incidentId,
        String callRequestId,
        boolean useActionCall
    ) {
        Context context = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && !hasNativePermission(Manifest.permission.POST_NOTIFICATIONS)) {
            return false;
        }

        createEmergencyNotificationChannel();

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        int notifId = NOTIFICATION_ID_BASE + Math.abs((callRequestId != null ? callRequestId : "0").hashCode() % 1000);
        PendingIntent verifyAndCallPendingIntent = EmergencyCallActionActivity.buildActionPendingIntent(
            context,
            notifId,
            callRequestId,
            incidentId,
            recipientMasked
        );

        Intent openAppIntent = new Intent(context, MainActivity.class);
        openAppIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openAppPendingIntent = PendingIntent.getActivity(context, notifId + 1, openAppIntent, flags);

        String targetLabel = (recipientMasked != null && !recipientMasked.isEmpty()) ? recipientMasked : "emergency contact";
        String bodyText = "Incident " + incidentId + ": tap Place Emergency Call to verify alert and dial " + targetLabel + " via SIM.";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.sym_action_call)
            .setContentTitle("GuardianPi Emergency Call Needed")
            .setContentText(bodyText)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(bodyText))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setAutoCancel(true)
            .setContentIntent(openAppPendingIntent)
            .addAction(android.R.drawable.sym_action_call, "Place Emergency Call", verifyAndCallPendingIntent);

        try {
            NotificationManagerCompat.from(context).notify(notifId, builder.build());
            return true;
        } catch (SecurityException ex) {
            return false;
        }
    }
}
