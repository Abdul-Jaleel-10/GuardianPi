package com.guardianpi.companion;

import android.Manifest;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.telephony.TelephonyManager;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Native Android Foreground Service providing continuous GPS sharing and
 * emergency call request polling when the Capacitor WebView is minimized or locked.
 * Never attempts unsupported background activity launch bypasses.
 */
public class SafetyMonitoringService extends Service {

    private static final String TAG = "GuardianPiMonitorSvc";

    public static final String ACTION_START = "com.guardianpi.companion.action.START_MONITORING";
    public static final String ACTION_STOP = "com.guardianpi.companion.action.STOP_MONITORING";
    public static final String ACTION_UPDATE_CONFIG = "com.guardianpi.companion.action.UPDATE_CONFIG";
    public static final String BROADCAST_STATUS = "com.guardianpi.companion.MONITORING_STATUS";

    private static final String MONITOR_CHANNEL_ID = "guardianpi_safety_monitor";
    private static final int MONITOR_NOTIFICATION_ID = 202701;
    private static final String EMERGENCY_CHANNEL_ID = "guardianpi_emergency_call";
    private static final int EMERGENCY_NOTIFICATION_BASE_ID = 202750;

    private static final long GPS_UPDATE_MIN_MS = 3000L;
    private static final long GPS_SYNC_INTERVAL_MS = 5000L;
    private static final long GPS_FRESH_MAX_AGE_MS = 20000L;
    private static final long CALL_POLL_INTERVAL_MS = 3000L;
    private static final long MAX_RETRY_BACKOFF_MS = 15000L;
    private static final int HTTP_TIMEOUT_MS = 8000;

    private static final Object SERVICE_LOCK = new Object();
    private static volatile boolean sServiceRunning = false;

    private GuardianPiConfigStore configStore;
    private PowerManager.WakeLock wakeLock;
    private LocationManager locationManager;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;

    private ScheduledExecutorService scheduler;
    private ExecutorService networkExecutor;
    private ScheduledFuture<?> callPollTask;
    private ScheduledFuture<?> gpsSyncTask;

    private final AtomicBoolean pollInFlight = new AtomicBoolean(false);
    private final AtomicBoolean gpsUploadInFlight = new AtomicBoolean(false);
    private volatile boolean stopRequested = false;

    private volatile Location latestLocation = null;
    private volatile long lastGpsSentAtMs = 0L;
    private volatile int consecutiveCallPollErrors = 0;
    private volatile boolean networkConnected = true;
    private volatile String gpsStatus = "WAITING_FIX";
    private volatile String callMonitorStatus = "Active";
    private volatile String lastError = null;
    private volatile String lastNotifText = "";

    private final LocationListener locationListener = new LocationListener() {
        @Override
        public void onLocationChanged(@NonNull Location location) {
            handleNewLocation(location);
        }

        @Override
        public void onProviderEnabled(@NonNull String provider) {
            if ("STOPPED".equals(gpsStatus) || "PROVIDER_DISABLED".equals(gpsStatus)) {
                gpsStatus = "WAITING_FIX";
                lastError = null;
                persistAndBroadcastStatus();
            }
        }

        @Override
        public void onProviderDisabled(@NonNull String provider) {
            if (LocationManager.GPS_PROVIDER.equals(provider)) {
                gpsStatus = "PROVIDER_DISABLED";
                lastError = "Device GPS / Location services appear disabled.";
                persistAndBroadcastStatus();
            }
        }

        @Override
        @SuppressWarnings("deprecation")
        public void onStatusChanged(String provider, int status, Bundle extras) {
            // Deprecated in API 29, retained for older minSdk 23 compatibility
        }
    };

    public static boolean isRunning() {
        return sServiceRunning;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        configStore = new GuardianPiConfigStore(this);
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        scheduler = Executors.newSingleThreadScheduledExecutor();
        networkExecutor = Executors.newFixedThreadPool(2);
        createChannels();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;

        if (ACTION_STOP.equals(action)) {
            stopMonitoringGracefully(true);
            return START_NOT_STICKY;
        }

        if (ACTION_UPDATE_CONFIG.equals(action)) {
            if (sServiceRunning) {
                if (configStore.getBaseUrl().isEmpty() || configStore.getPairingToken().isEmpty()) {
                    lastError = "Gateway URL or pairing token missing.";
                    stopMonitoringGracefully(false);
                    return START_NOT_STICKY;
                }
                consecutiveCallPollErrors = 0;
                updateForegroundNotification();
                persistAndBroadcastStatus();
            }
            return START_STICKY;
        }

        // ACTION_START (or system restart via START_STICKY if monitoringDesired was true)
        if (!hasLocationPermission()) {
            configStore.setMonitoringDesired(false);
            configStore.setServiceState(false, "PERMISSION_DENIED", "Stopped", networkConnected, "Location permission required.");
            broadcastStatusUpdate();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (configStore.getBaseUrl().isEmpty() || configStore.getPairingToken().isEmpty()) {
            configStore.setMonitoringDesired(false);
            configStore.setServiceState(false, "ERROR", "Unpaired", networkConnected, "Configure gateway URL and pairing token first.");
            broadcastStatusUpdate();
            stopSelf();
            return START_NOT_STICKY;
        }

        synchronized (SERVICE_LOCK) {
            stopRequested = false;
            boolean alreadyRunning = sServiceRunning;
            sServiceRunning = true;
            configStore.setMonitoringDesired(true);
            networkConnected = checkCurrentNetworkConnected();

            startAsForeground();

            if (!alreadyRunning) {
                acquirePartialWakeLock();
                registerConnectivityObserver();
                startLocationUpdates();
                scheduleNextCallPoll(150L);
                scheduleGpsSyncLoop();
            } else {
                consecutiveCallPollErrors = 0;
            }
        }

        persistAndBroadcastStatus();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        stopMonitoringInternal(false);
        if (scheduler != null) {
            scheduler.shutdownNow();
        }
        if (networkExecutor != null) {
            networkExecutor.shutdownNow();
        }
        super.onDestroy();
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        lastError = "Android OS stopped foreground safety monitoring due to a foreground service runtime timeout. Open GuardianPi to restart.";
        stopMonitoringInternal(false);
        callMonitorStatus = "Stopped — OS FGS Timeout";
        configStore.setServiceState(false, "STOPPED", callMonitorStatus, networkConnected, lastError);
        postMonitoringInterruptedNotification(lastError);
        broadcastStatusUpdate();
        stopSelf(startId);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void startAsForeground() {
        Notification notification = buildMonitoringNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // Only the location foreground service type is used (avoids Android 15 dataSync 6h quota).
            startForeground(MONITOR_NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(MONITOR_NOTIFICATION_ID, notification);
        }
    }

    private boolean hasLocationPermission() {
        return ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void acquirePartialWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) return;
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "GuardianPi:SafetyMonitor");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire();
            }
        } catch (Exception ex) {
            Log.w(TAG, "Unable to acquire partial wake lock: " + ex.getMessage());
        }
    }

    private void releasePartialWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {
            // Safe cleanup
        }
    }

    private void registerConnectivityObserver() {
        if (connectivityManager == null || networkCallback != null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(@NonNull Network network) {
                    boolean wasOffline = !networkConnected;
                    networkConnected = true;
                    if (wasOffline && sServiceRunning && !stopRequested) {
                        consecutiveCallPollErrors = 0;
                        lastError = null;
                        scheduleNextCallPoll(200L);
                        maybeSendLatestGpsNow();
                        persistAndBroadcastStatus();
                    }
                }

                @Override
                public void onLost(@NonNull Network network) {
                    networkConnected = checkCurrentNetworkConnected();
                    if (!networkConnected && sServiceRunning) {
                        callMonitorStatus = "Offline — waiting for network";
                        persistAndBroadcastStatus();
                    }
                }
            };
            try {
                connectivityManager.registerDefaultNetworkCallback(networkCallback);
            } catch (Exception ex) {
                Log.w(TAG, "Connectivity callback registration warning: " + ex.getMessage());
            }
        }
    }

    private void unregisterConnectivityObserver() {
        if (connectivityManager != null && networkCallback != null) {
            try {
                connectivityManager.unregisterNetworkCallback(networkCallback);
            } catch (Exception ignored) {
                // Ignore if already unregistered
            }
            networkCallback = null;
        }
    }

    private boolean checkCurrentNetworkConnected() {
        if (connectivityManager == null) return true;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network active = connectivityManager.getActiveNetwork();
                if (active == null) return false;
                NetworkCapabilities caps = connectivityManager.getNetworkCapabilities(active);
                return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
            }
            @SuppressWarnings("deprecation")
            android.net.NetworkInfo info = connectivityManager.getActiveNetworkInfo();
            return info != null && info.isConnected();
        } catch (Exception ignored) {
            return true;
        }
    }

    private void startLocationUpdates() {
        if (locationManager == null || !hasLocationPermission()) {
            gpsStatus = "PERMISSION_DENIED";
            lastError = "Location permission missing.";
            return;
        }

        gpsStatus = "WAITING_FIX";
        boolean anyProviderEnabled = false;
        try {
            if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                anyProviderEnabled = true;
                locationManager.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    GPS_UPDATE_MIN_MS,
                    0f,
                    locationListener,
                    Looper.getMainLooper()
                );
            }
            if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                anyProviderEnabled = true;
                locationManager.requestLocationUpdates(
                    LocationManager.NETWORK_PROVIDER,
                    GPS_UPDATE_MIN_MS,
                    0f,
                    locationListener,
                    Looper.getMainLooper()
                );
            }
            if (!anyProviderEnabled) {
                gpsStatus = "PROVIDER_DISABLED";
                lastError = "Enable Location (GPS) in phone settings.";
            }
        } catch (SecurityException secEx) {
            gpsStatus = "PERMISSION_DENIED";
            lastError = "Location permission revoked.";
        } catch (Exception ex) {
            gpsStatus = "ERROR";
            lastError = "Location service error: " + ex.getMessage();
        }
    }

    private void stopLocationUpdates() {
        if (locationManager != null) {
            try {
                locationManager.removeUpdates(locationListener);
            } catch (Exception ignored) {
                // Ignore
            }
        }
    }

    private void handleNewLocation(Location loc) {
        if (!sServiceRunning || stopRequested || loc == null) return;
        long ageMs = computeFixAgeMs(loc);
        if (!GuardianPiConfigStore.isGpsFixFresh(ageMs, GPS_FRESH_MAX_AGE_MS)) {
            return;
        }
        latestLocation = loc;
        gpsStatus = "ACTIVE";
        if (lastError != null && lastError.startsWith("GPS")) {
            lastError = null;
        }
        String isoTs = formatIsoUtc(loc.getTime() > 0 ? loc.getTime() : System.currentTimeMillis());
        String localTxt = formatLocalTime(loc.getTime() > 0 ? loc.getTime() : System.currentTimeMillis());
        double accRounded = Math.round((loc.hasAccuracy() ? loc.getAccuracy() : 0.0) * 10.0) / 10.0;
        configStore.setLastLocation(loc.getLatitude(), loc.getLongitude(), accRounded, isoTs, localTxt);

        long now = SystemClock.elapsedRealtime();
        if (now - lastGpsSentAtMs >= GPS_SYNC_INTERVAL_MS - 300L) {
            maybeSendLatestGpsNow();
        }
        persistAndBroadcastStatus();
    }

    private long computeFixAgeMs(Location loc) {
        if (loc == null) return Long.MAX_VALUE;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.JELLY_BEAN_MR1) {
            long elapsedNanos = loc.getElapsedRealtimeNanos();
            if (elapsedNanos > 0L) {
                return Math.max(0L, (SystemClock.elapsedRealtimeNanos() - elapsedNanos) / 1_000_000L);
            }
        }
        if (loc.getTime() > 0L) {
            return Math.max(0L, System.currentTimeMillis() - loc.getTime());
        }
        return 0L;
    }

    private void scheduleGpsSyncLoop() {
        if (scheduler == null || scheduler.isShutdown()) return;
        if (gpsSyncTask != null && !gpsSyncTask.isCancelled()) {
            gpsSyncTask.cancel(false);
        }
        gpsSyncTask = scheduler.scheduleWithFixedDelay(
            () -> {
                if (!sServiceRunning || stopRequested) return;
                if (!hasLocationPermission()) {
                    gpsStatus = "PERMISSION_DENIED";
                    lastError = "Location permission revoked.";
                    stopLocationUpdates();
                    persistAndBroadcastStatus();
                    return;
                }
                maybeSendLatestGpsNow();
            },
            GPS_SYNC_INTERVAL_MS,
            GPS_SYNC_INTERVAL_MS,
            TimeUnit.MILLISECONDS
        );
    }

    private void maybeSendLatestGpsNow() {
        if (!sServiceRunning || stopRequested) return;
        if (!checkCurrentNetworkConnected()) {
            networkConnected = false;
            return;
        }
        Location snap = latestLocation;
        if (snap == null) return;
        if (!GuardianPiConfigStore.isGpsFixFresh(computeFixAgeMs(snap), GPS_FRESH_MAX_AGE_MS)) {
            gpsStatus = "WAITING_FIX";
            persistAndBroadcastStatus();
            return;
        }
        if (!gpsUploadInFlight.compareAndSet(false, true)) {
            return;
        }

        final String baseUrl = configStore.getBaseUrl();
        final String token = configStore.getPairingToken();
        if (baseUrl.isEmpty() || token.isEmpty()) {
            gpsUploadInFlight.set(false);
            return;
        }

        networkExecutor.execute(() -> {
            try {
                JSONObject body = new JSONObject();
                body.put("latitude", snap.getLatitude());
                body.put("longitude", snap.getLongitude());
                double accRounded = Math.round((snap.hasAccuracy() ? snap.getAccuracy() : 0.0) * 10.0) / 10.0;
                body.put("accuracy_m", accRounded);
                body.put("gps_timestamp", formatIsoUtc(snap.getTime() > 0 ? snap.getTime() : System.currentTimeMillis()));

                HttpResult res = doHttp(baseUrl + "/api/mobile-location", "POST", token, body.toString());
                if (res.statusCode == 401) {
                    lastError = "UNAUTHORIZED: Pairing token rejected. Re-pair in app.";
                    stopMonitoringGracefully(false);
                    return;
                }
                if (res.statusCode >= 200 && res.statusCode < 300) {
                    lastGpsSentAtMs = SystemClock.elapsedRealtime();
                    networkConnected = true;
                    String recvAt = null;
                    try {
                        JSONObject j = new JSONObject(res.body);
                        recvAt = j.optString("received_at", "");
                    } catch (Exception ignored) {
                        // Use local clock fallback
                    }
                    String tsLabel = (recvAt != null && !recvAt.isEmpty()) ? recvAt : formatLocalTime(System.currentTimeMillis());
                    configStore.setLastGpsSyncAt(tsLabel);
                    if (lastError != null && lastError.startsWith("GPS sync")) {
                        lastError = null;
                    }
                } else {
                    lastError = "GPS sync HTTP " + res.statusCode;
                }
            } catch (Exception ex) {
                lastError = "GPS sync network error: " + ex.getMessage();
            } finally {
                gpsUploadInFlight.set(false);
                persistAndBroadcastStatus();
            }
        });
    }

    private void scheduleNextCallPoll(long delayMs) {
        if (scheduler == null || scheduler.isShutdown() || stopRequested || !sServiceRunning) return;
        if (callPollTask != null && !callPollTask.isDone()) {
            callPollTask.cancel(false);
        }
        callPollTask = scheduler.schedule(this::runSingleCallPoll, delayMs, TimeUnit.MILLISECONDS);
    }

    private void runSingleCallPoll() {
        if (!sServiceRunning || stopRequested) return;
        if (!pollInFlight.compareAndSet(false, true)) {
            scheduleNextCallPoll(CALL_POLL_INTERVAL_MS);
            return;
        }

        long nextDelayMs = CALL_POLL_INTERVAL_MS;
        boolean scheduleMore = true;

        try {
            if (!checkCurrentNetworkConnected()) {
                networkConnected = false;
                consecutiveCallPollErrors += 1;
                nextDelayMs = GuardianPiConfigStore.computeBackoffDelayMs(consecutiveCallPollErrors, CALL_POLL_INTERVAL_MS, MAX_RETRY_BACKOFF_MS);
                callMonitorStatus = "Offline — waiting for network";
                persistAndBroadcastStatus();
                return;
            }
            networkConnected = true;

            String baseUrl = configStore.getBaseUrl();
            String token = configStore.getPairingToken();
            if (baseUrl.isEmpty() || token.isEmpty()) {
                scheduleMore = false;
                stopMonitoringGracefully(false);
                return;
            }

            HttpResult res = doHttp(baseUrl + "/api/mobile-calls/pending", "GET", token, null);
            if (res.statusCode == 401) {
                lastError = "Pairing token rejected by gateway. Re-enter pairing token.";
                scheduleMore = false;
                stopMonitoringGracefully(false);
                return;
            }
            if (res.statusCode < 200 || res.statusCode >= 300) {
                throw new IllegalStateException("Gateway/backend HTTP " + res.statusCode);
            }

            consecutiveCallPollErrors = 0;
            configStore.setLastBackendSyncAt(formatLocalTime(System.currentTimeMillis()));
            if (lastError != null && lastError.startsWith("Call poll")) {
                lastError = null;
            }

            JSONObject json = new JSONObject(res.body);
            JSONObject req = json.optJSONObject("call_request");
            if (req == null || req.optString("call_request_id", "").isEmpty()) {
                callMonitorStatus = configStore.isAutoCallEnabled()
                    ? "Active — 3s background poll connected"
                    : "GPS active — auto-call toggle OFF";
                persistAndBroadcastStatus();
                return;
            }

            processPendingCallRequest(baseUrl, token, req);
        } catch (Exception ex) {
            consecutiveCallPollErrors += 1;
            nextDelayMs = GuardianPiConfigStore.computeBackoffDelayMs(consecutiveCallPollErrors, CALL_POLL_INTERVAL_MS, MAX_RETRY_BACKOFF_MS);
            long sec = Math.max(1L, Math.round(nextDelayMs / 1000.0));
            callMonitorStatus = "Temporary connection issue; retrying in " + sec + "s";
            lastError = "Call poll warning: " + ex.getMessage();
            persistAndBroadcastStatus();
        } finally {
            pollInFlight.set(false);
            if (scheduleMore && sServiceRunning && !stopRequested) {
                scheduleNextCallPoll(nextDelayMs);
            }
        }
    }

    private void processPendingCallRequest(String baseUrl, String token, JSONObject req) {
        String callRequestId = req.optString("call_request_id", "").trim();
        String incidentId = req.optString("incident_id", "GuardianPi Alert");
        if (callRequestId.isEmpty()) return;

        if (!configStore.isAutoCallEnabled()) {
            callMonitorStatus = "Call request " + callRequestId + " skipped (Auto-call OFF)";
            persistAndBroadcastStatus();
            return;
        }
        if (configStore.isCallHandled(callRequestId)) {
            callMonitorStatus = "Duplicate request ignored (" + callRequestId + ")";
            persistAndBroadcastStatus();
            return;
        }

        // Persist immediately before claim to avoid duplicate handling on restart
        configStore.markCallHandled(callRequestId);
        callMonitorStatus = "Claiming call request " + callRequestId + "...";
        persistAndBroadcastStatus();

        JSONObject claimBody = new JSONObject();
        try {
            claimBody.put("client_device", "android-companion-service");
        } catch (Exception ignored) {
            // No-op
        }

        HttpResult claimRes;
        try {
            claimRes = doHttp(baseUrl + "/api/mobile-calls/" + Uri.encode(callRequestId) + "/claim", "POST", token, claimBody.toString());
        } catch (Exception ex) {
            lastError = "Call claim failed: " + ex.getMessage();
            callMonitorStatus = "Claim failed";
            persistAndBroadcastStatus();
            return;
        }

        if (claimRes.statusCode < 200 || claimRes.statusCode >= 300) {
            callMonitorStatus = "Request expired or cancelled (" + claimRes.statusCode + ")";
            persistAndBroadcastStatus();
            return;
        }

        String rawPhone = "";
        String recipientMasked = "";
        try {
            JSONObject claimJson = new JSONObject(claimRes.body);
            rawPhone = claimJson.optString("phone_number", "");
            recipientMasked = claimJson.optString("recipient_masked", "");
        } catch (Exception ignored) {
            // Handled below
        }

        String sanitized = GuardianPiConfigStore.sanitizePhoneNumber(rawPhone);
        if (sanitized == null) {
            acknowledgeCallOutcome(baseUrl, token, callRequestId, incidentId, recipientMasked, "FAILED", "Invalid or unauthorized emergency phone number.");
            return;
        }

        PackageManager pm = getPackageManager();
        if (!pm.hasSystemFeature(PackageManager.FEATURE_TELEPHONY)) {
            acknowledgeCallOutcome(baseUrl, token, callRequestId, incidentId, recipientMasked, "FAILED", "Device has no cellular telephony hardware.");
            return;
        }

        String simState = readSimReadyState();
        if (!"READY".equals(simState)) {
            acknowledgeCallOutcome(baseUrl, token, callRequestId, incidentId, recipientMasked, "FAILED", "Cellular SIM not ready (" + simState + ").");
            return;
        }

        boolean hasCallPerm = ActivityCompat.checkSelfPermission(this, Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED;
        if (!hasCallPerm) {
            postEmergencyCallNotification(recipientMasked, incidentId, callRequestId);
            acknowledgeCallOutcome(baseUrl, token, callRequestId, incidentId, recipientMasked, "PERMISSION_UNAVAILABLE", "CALL_PHONE permission missing; actionable dial notification posted.");
            return;
        }

        boolean appForeground = EmergencyCallPlugin.isAppCurrentlyForeground();
        boolean lockedOrScreenOff = isDeviceLockedOrScreenOff();

        // Android 10+ (API 29+) restricts automatic activity starts from background or locked screens.
        // We never spoof or bypass BAL restrictions; if not foreground+unlocked, notify rider cleanly.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && (!appForeground || lockedOrScreenOff)) {
            boolean posted = postEmergencyCallNotification(recipientMasked, incidentId, callRequestId);
            String reason = lockedOrScreenOff
                ? "Phone screen locked: Android restricts locked-screen call launch; emergency tap-to-call notification posted (" + (posted ? "delivered" : "notification permission missing") + ")."
                : "App minimized in background: Android restricts background call activity launch; emergency tap-to-call notification posted (" + (posted ? "delivered" : "notification permission missing") + ").";
            acknowledgeCallOutcome(baseUrl, token, callRequestId, incidentId, recipientMasked, "USER_INTERACTION_REQUIRED", reason);
            return;
        }

        // App is foreground and unlocked -> attempt Intent.ACTION_CALL directly
        Intent callIntent = new Intent(Intent.ACTION_CALL, Uri.parse("tel:" + sanitized));
        callIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(callIntent);
            acknowledgeCallOutcome(baseUrl, token, callRequestId, incidentId, recipientMasked, "CALL_INITIATED", null);
        } catch (SecurityException secEx) {
            postEmergencyCallNotification(recipientMasked, incidentId, callRequestId);
            acknowledgeCallOutcome(baseUrl, token, callRequestId, incidentId, recipientMasked, "CALL_BLOCKED", "Android blocked background call start: " + secEx.getMessage());
        } catch (Exception ex) {
            acknowledgeCallOutcome(baseUrl, token, callRequestId, incidentId, recipientMasked, "FAILED", "Dialer launch error: " + ex.getMessage());
        }
    }

    private void acknowledgeCallOutcome(
        String baseUrl,
        String token,
        String callRequestId,
        String incidentId,
        String recipientMasked,
        String ackStatus,
        String reason
    ) {
        try {
            JSONObject ackBody = new JSONObject();
            ackBody.put("status", ackStatus);
            if (reason != null && !reason.isEmpty()) {
                ackBody.put("reason", reason);
            }
            doHttp(baseUrl + "/api/mobile-calls/" + Uri.encode(callRequestId) + "/ack", "POST", token, ackBody.toString());
        } catch (Exception ex) {
            Log.w(TAG, "Call ack HTTP warning: " + ex.getMessage());
        }

        String nowClock = formatLocalTime(System.currentTimeMillis());
        configStore.setLastCallEvent(callRequestId, incidentId, ackStatus, recipientMasked, nowClock);
        if ("CALL_INITIATED".equals(ackStatus)) {
            callMonitorStatus = "SIM dialer launched for " + incidentId;
            lastError = null;
        } else if ("USER_INTERACTION_REQUIRED".equals(ackStatus)) {
            callMonitorStatus = "Tap emergency notification to call (" + incidentId + ")";
            lastError = reason;
        } else {
            callMonitorStatus = "Call status: " + ackStatus;
            lastError = reason;
        }
        persistAndBroadcastStatus();
    }

    private String readSimReadyState() {
        try {
            TelephonyManager tm = (TelephonyManager) getSystemService(Context.TELEPHONY_SERVICE);
            if (tm == null) return "UNAVAILABLE";
            switch (tm.getSimState()) {
                case TelephonyManager.SIM_STATE_READY:
                    return "READY";
                case TelephonyManager.SIM_STATE_ABSENT:
                    return "ABSENT";
                case TelephonyManager.SIM_STATE_PIN_REQUIRED:
                    return "PIN_REQUIRED";
                case TelephonyManager.SIM_STATE_NOT_READY:
                    return "NOT_READY";
                default:
                    return "NOT_READY";
            }
        } catch (Exception ignored) {
            return "ERROR";
        }
    }

    private boolean isDeviceLockedOrScreenOff() {
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            boolean locked = km != null && km.isKeyguardLocked();
            boolean interactive = pm == null || pm.isInteractive();
            return locked || !interactive;
        } catch (Exception ignored) {
            return false;
        }
    }

    private void stopMonitoringGracefully(boolean notifyBackendStop) {
        final String baseUrl = configStore.getBaseUrl();
        final String token = configStore.getPairingToken();
        stopMonitoringInternal(true);
        if (notifyBackendStop && !baseUrl.isEmpty() && !token.isEmpty()) {
            ExecutorService tmpExec = Executors.newSingleThreadExecutor();
            tmpExec.execute(() -> {
                try {
                    doHttp(baseUrl + "/api/mobile-location/stop", "POST", token, "{}");
                } catch (Exception ignored) {
                    // Best-effort backend stop
                } finally {
                    tmpExec.shutdown();
                }
            });
        }
        stopSelf();
    }

    private void stopMonitoringInternal(boolean clearDesired) {
        synchronized (SERVICE_LOCK) {
            stopRequested = true;
            sServiceRunning = false;
            if (clearDesired) {
                configStore.setMonitoringDesired(false);
            }
            if (callPollTask != null) {
                callPollTask.cancel(false);
                callPollTask = null;
            }
            if (gpsSyncTask != null) {
                gpsSyncTask.cancel(false);
                gpsSyncTask = null;
            }
            stopLocationUpdates();
            unregisterConnectivityObserver();
            releasePartialWakeLock();
            gpsStatus = "STOPPED";
            callMonitorStatus = "Stopped";
            latestLocation = null;
            configStore.setServiceState(false, gpsStatus, callMonitorStatus, networkConnected, lastError);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                @SuppressWarnings("deprecation")
                boolean remove = true;
                stopForeground(remove);
            }
            broadcastStatusUpdate();
        }
    }

    private void persistAndBroadcastStatus() {
        configStore.setServiceState(sServiceRunning, gpsStatus, callMonitorStatus, networkConnected, lastError);
        updateForegroundNotification();
        broadcastStatusUpdate();
    }

    private void broadcastStatusUpdate() {
        Intent i = new Intent(BROADCAST_STATUS);
        i.setPackage(getPackageName());
        sendBroadcast(i);
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm == null) return;

            NotificationChannel monChannel = new NotificationChannel(
                MONITOR_CHANNEL_ID,
                "GuardianPi Safety Monitoring",
                NotificationManager.IMPORTANCE_LOW
            );
            monChannel.setDescription("Persistent notification while background GPS sharing and emergency call monitoring are active.");
            monChannel.setShowBadge(false);
            nm.createNotificationChannel(monChannel);

            NotificationChannel emgChannel = new NotificationChannel(
                EMERGENCY_CHANNEL_ID,
                "GuardianPi Emergency Call Alerts",
                NotificationManager.IMPORTANCE_HIGH
            );
            emgChannel.setDescription("High-priority alerts requiring rider tap when background SIM calling is restricted.");
            nm.createNotificationChannel(emgChannel);
        }
    }

    private Notification buildMonitoringNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent openPending = PendingIntent.getActivity(this, 1, openIntent, flags);

        Intent stopIntent = new Intent(this, SafetyMonitoringService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(this, 2, stopIntent, flags);

        String gpsLabel = "ACTIVE".equals(gpsStatus) ? "GPS Active"
            : "PERMISSION_DENIED".equals(gpsStatus) ? "GPS Permission Denied"
            : "PROVIDER_DISABLED".equals(gpsStatus) ? "GPS Off"
            : "GPS Waiting";
        String netLabel = networkConnected ? "Connected" : "Offline";
        String contentText = gpsLabel + " | " + netLabel + " | " + callMonitorStatus;
        lastNotifText = contentText;

        return new NotificationCompat.Builder(this, MONITOR_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle("GuardianPi Safety Monitoring Active")
            .setContentText(contentText)
            .setStyle(new NotificationCompat.BigTextStyle().bigText("Monitoring GPS and emergency call requests (" + contentText + ")."))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop Monitoring", stopPending)
            .build();
    }

    private void updateForegroundNotification() {
        if (!sServiceRunning || stopRequested) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ActivityCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        String gpsLabel = "ACTIVE".equals(gpsStatus) ? "GPS Active"
            : "PERMISSION_DENIED".equals(gpsStatus) ? "GPS Permission Denied"
            : "PROVIDER_DISABLED".equals(gpsStatus) ? "GPS Off"
            : "GPS Waiting";
        String netLabel = networkConnected ? "Connected" : "Offline";
        String candidate = gpsLabel + " | " + netLabel + " | " + callMonitorStatus;
        if (candidate.equals(lastNotifText)) {
            return;
        }
        try {
            NotificationManagerCompat.from(this).notify(MONITOR_NOTIFICATION_ID, buildMonitoringNotification());
        } catch (SecurityException ignored) {
            // Ignored if notification permission revoked
        }
    }

    private void postMonitoringInterruptedNotification(String reason) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ActivityCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        createChannels();
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent openPending = PendingIntent.getActivity(this, MONITOR_NOTIFICATION_ID + 10, openIntent, flags);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, EMERGENCY_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_warning)
            .setContentTitle("GuardianPi Safety Monitoring Stopped")
            .setContentText(reason)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(reason))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(openPending);
        try {
            NotificationManagerCompat.from(this).notify(MONITOR_NOTIFICATION_ID + 10, builder.build());
        } catch (SecurityException ignored) {
            // Ignored if notification permission revoked
        }
    }

    private boolean postEmergencyCallNotification(
        String recipientMasked,
        String incidentId,
        String callRequestId
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ActivityCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        createChannels();

        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        int notifId = EMERGENCY_NOTIFICATION_BASE_ID + Math.abs((callRequestId != null ? callRequestId : "0").hashCode() % 1000);
        PendingIntent verifyAndCallPendingIntent = EmergencyCallActionActivity.buildActionPendingIntent(
            this,
            notifId,
            callRequestId,
            incidentId,
            recipientMasked
        );

        Intent openAppIntent = new Intent(this, MainActivity.class);
        openAppIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openAppPendingIntent = PendingIntent.getActivity(this, notifId + 1, openAppIntent, flags);

        String targetLabel = (recipientMasked != null && !recipientMasked.isEmpty()) ? recipientMasked : "emergency contact";
        String bodyText = "Incident " + incidentId + ": tap Place Emergency Call to verify alert and dial " + targetLabel + " via SIM.";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, EMERGENCY_CHANNEL_ID)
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
            NotificationManagerCompat.from(this).notify(notifId, builder.build());
            return true;
        } catch (SecurityException ignored) {
            return false;
        }
    }

    static class HttpResult {
        final int statusCode;
        final String body;

        HttpResult(int statusCode, String body) {
            this.statusCode = statusCode;
            this.body = body;
        }
    }

    static HttpResult doHttp(String urlStr, String method, String pairingToken, String jsonBody) throws Exception {
        URL url = new URL(urlStr);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setConnectTimeout(HTTP_TIMEOUT_MS);
        conn.setReadTimeout(HTTP_TIMEOUT_MS);
        conn.setRequestMethod(method);
        conn.setRequestProperty("Accept", "application/json");
        if (pairingToken != null && !pairingToken.isEmpty()) {
            conn.setRequestProperty("X-Pairing-Token", pairingToken);
        }
        if (jsonBody != null) {
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
            byte[] payload = jsonBody.getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload);
            }
        }
        int code = conn.getResponseCode();
        InputStream stream = (code >= 200 && code < 400) ? conn.getInputStream() : conn.getErrorStream();
        StringBuilder sb = new StringBuilder();
        if (stream != null) {
            try (BufferedReader br = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) {
                    sb.append(line);
                }
            }
        }
        conn.disconnect();
        return new HttpResult(code, sb.toString());
    }

    private static String formatIsoUtc(long epochMs) {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date(epochMs));
    }

    static String formatLocalTime(long epochMs) {
        SimpleDateFormat sdf = new SimpleDateFormat("HH:mm:ss", Locale.US);
        return sdf.format(new Date(epochMs));
    }
}
