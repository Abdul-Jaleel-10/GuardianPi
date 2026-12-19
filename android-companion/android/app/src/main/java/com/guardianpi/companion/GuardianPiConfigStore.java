package com.guardianpi.companion;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Thread-safe persistent store for GuardianPi Companion configuration,
 * monitoring status snapshots, and duplicate-call prevention across restarts.
 */
public class GuardianPiConfigStore {

    private static final String PREFS_NAME = "guardianpi_companion_native";
    private static final int MAX_HANDLED_CALL_IDS = 120;

    private static final String KEY_BASE_URL = "base_url";
    private static final String KEY_PAIRING_TOKEN = "pairing_token";
    private static final String KEY_AUTO_CALL = "auto_call_enabled";
    private static final String KEY_MONITORING_DESIRED = "monitoring_desired";
    private static final String KEY_SERVICE_ACTIVE = "service_active";
    private static final String KEY_GPS_STATUS = "gps_status";
    private static final String KEY_CALL_MONITOR_STATUS = "call_monitor_status";
    private static final String KEY_NETWORK_CONNECTED = "network_connected";
    private static final String KEY_LAST_LAT = "last_lat";
    private static final String KEY_LAST_LON = "last_lon";
    private static final String KEY_LAST_ACC = "last_acc";
    private static final String KEY_LAST_GPS_TS = "last_gps_ts";
    private static final String KEY_LAST_GPS_LOCAL_TIME = "last_gps_local_time";
    private static final String KEY_LAST_GPS_SYNC_AT = "last_gps_sync_at";
    private static final String KEY_LAST_BACKEND_SYNC_AT = "last_backend_sync_at";
    private static final String KEY_LAST_ERROR = "last_error";
    private static final String KEY_LAST_CALL_REQUEST_ID = "last_call_request_id";
    private static final String KEY_LAST_CALL_INCIDENT_ID = "last_call_incident_id";
    private static final String KEY_LAST_CALL_STATUS = "last_call_status";
    private static final String KEY_LAST_CALL_MASKED = "last_call_masked";
    private static final String KEY_LAST_CALL_TIME = "last_call_time";
    private static final String KEY_HANDLED_CALL_IDS = "handled_call_ids_csv";

    private static final Pattern DIALABLE_PATTERN = Pattern.compile("^\\+?\\d{7,15}$");
    private static final Set<String> FORBIDDEN_SHORT_CODES = new HashSet<>(
        Arrays.asList("100", "101", "102", "108", "112", "911", "999", "000")
    );

    private final SharedPreferences prefs;

    public GuardianPiConfigStore(Context context) {
        this.prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static String normalizeBaseUrl(String raw) {
        if (raw == null) return "";
        String trimmed = raw.trim();
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        return trimmed;
    }

    public static String sanitizePhoneNumber(String rawNumber) {
        if (rawNumber == null) return null;
        String cleaned = rawNumber.trim().replaceAll("[\\s\\-().]", "");
        if (!DIALABLE_PATTERN.matcher(cleaned).matches()) {
            return null;
        }
        String digitsOnly = cleaned.startsWith("+") ? cleaned.substring(1) : cleaned;
        if (FORBIDDEN_SHORT_CODES.contains(digitsOnly)) {
            return null;
        }
        return cleaned;
    }

    public static long computeBackoffDelayMs(int consecutiveErrors, long baseDelayMs, long maxDelayMs) {
        if (consecutiveErrors <= 0) {
            return baseDelayMs;
        }
        int cappedExp = Math.min(consecutiveErrors, 4);
        long delay = baseDelayMs * (1L << cappedExp);
        return Math.min(maxDelayMs, delay);
    }

    public static boolean isGpsFixFresh(long fixAgeMs, long maxAgeMs) {
        return fixAgeMs >= 0L && fixAgeMs <= maxAgeMs;
    }

    public static boolean isCallRequestEligibleStatusForTap(String status) {
        if (status == null) return false;
        String upper = status.trim().toUpperCase();
        return "PENDING".equals(upper)
            || "CLAIMED".equals(upper)
            || "USER_INTERACTION_REQUIRED".equals(upper)
            || "CALL_BLOCKED".equals(upper)
            || "PERMISSION_UNAVAILABLE".equals(upper);
    }

    public static String classifyPollConnectionState(boolean networkAvailable, int httpStatus) {
        if (!networkAvailable) return "NO_NETWORK";
        if (httpStatus == 401 || httpStatus == 403) return "AUTH_REJECTED";
        if (httpStatus >= 200 && httpStatus < 300) return "CONNECTED";
        return "BACKEND_UNREACHABLE";
    }

    public synchronized void saveConfig(String baseUrl, String pairingToken, boolean autoCallEnabled) {
        prefs.edit()
            .putString(KEY_BASE_URL, normalizeBaseUrl(baseUrl))
            .putString(KEY_PAIRING_TOKEN, pairingToken != null ? pairingToken.trim() : "")
            .putBoolean(KEY_AUTO_CALL, autoCallEnabled)
            .apply();
    }

    public synchronized void setMonitoringDesired(boolean desired) {
        prefs.edit().putBoolean(KEY_MONITORING_DESIRED, desired).apply();
    }

    public synchronized boolean isMonitoringDesired() {
        return prefs.getBoolean(KEY_MONITORING_DESIRED, false);
    }

    public synchronized String getBaseUrl() {
        return prefs.getString(KEY_BASE_URL, "");
    }

    public synchronized String getPairingToken() {
        return prefs.getString(KEY_PAIRING_TOKEN, "");
    }

    public synchronized boolean isAutoCallEnabled() {
        return prefs.getBoolean(KEY_AUTO_CALL, false);
    }

    public synchronized void setServiceState(
        boolean serviceActive,
        String gpsStatus,
        String callMonitorStatus,
        boolean networkConnected,
        String lastError
    ) {
        SharedPreferences.Editor ed = prefs.edit()
            .putBoolean(KEY_SERVICE_ACTIVE, serviceActive)
            .putBoolean(KEY_NETWORK_CONNECTED, networkConnected);
        if (gpsStatus != null) ed.putString(KEY_GPS_STATUS, gpsStatus);
        if (callMonitorStatus != null) ed.putString(KEY_CALL_MONITOR_STATUS, callMonitorStatus);
        if (lastError != null) {
            ed.putString(KEY_LAST_ERROR, lastError);
        } else {
            ed.remove(KEY_LAST_ERROR);
        }
        ed.apply();
    }

    public synchronized void setLastLocation(
        double lat,
        double lon,
        double accuracyM,
        String gpsTimestampIso,
        String localTimeText
    ) {
        prefs.edit()
            .putString(KEY_LAST_LAT, String.valueOf(lat))
            .putString(KEY_LAST_LON, String.valueOf(lon))
            .putString(KEY_LAST_ACC, String.valueOf(accuracyM))
            .putString(KEY_LAST_GPS_TS, gpsTimestampIso != null ? gpsTimestampIso : "")
            .putString(KEY_LAST_GPS_LOCAL_TIME, localTimeText != null ? localTimeText : "")
            .apply();
    }

    public synchronized void setLastGpsSyncAt(String timeText) {
        prefs.edit()
            .putString(KEY_LAST_GPS_SYNC_AT, timeText != null ? timeText : "")
            .putString(KEY_LAST_BACKEND_SYNC_AT, timeText != null ? timeText : "")
            .apply();
    }

    public synchronized void setLastBackendSyncAt(String timeText) {
        prefs.edit().putString(KEY_LAST_BACKEND_SYNC_AT, timeText != null ? timeText : "").apply();
    }

    public synchronized void setLastCallEvent(
        String callRequestId,
        String incidentId,
        String status,
        String recipientMasked,
        String timeText
    ) {
        prefs.edit()
            .putString(KEY_LAST_CALL_REQUEST_ID, callRequestId != null ? callRequestId : "")
            .putString(KEY_LAST_CALL_INCIDENT_ID, incidentId != null ? incidentId : "")
            .putString(KEY_LAST_CALL_STATUS, status != null ? status : "")
            .putString(KEY_LAST_CALL_MASKED, recipientMasked != null ? recipientMasked : "")
            .putString(KEY_LAST_CALL_TIME, timeText != null ? timeText : "")
            .apply();
    }

    public synchronized boolean isCallHandled(String callRequestId) {
        if (callRequestId == null || callRequestId.trim().isEmpty()) return false;
        return readHandledCallIds().contains(callRequestId.trim());
    }

    public synchronized void markCallHandled(String callRequestId) {
        if (callRequestId == null || callRequestId.trim().isEmpty()) return;
        LinkedHashSet<String> set = readHandledCallIds();
        String trimmed = callRequestId.trim();
        set.remove(trimmed);
        set.add(trimmed);
        while (set.size() > MAX_HANDLED_CALL_IDS) {
            String first = set.iterator().next();
            set.remove(first);
        }
        prefs.edit().putString(KEY_HANDLED_CALL_IDS, joinCsv(set)).apply();
    }

    private LinkedHashSet<String> readHandledCallIds() {
        String raw = prefs.getString(KEY_HANDLED_CALL_IDS, "");
        LinkedHashSet<String> set = new LinkedHashSet<>();
        if (raw == null || raw.isEmpty()) return set;
        for (String item : raw.split(",")) {
            String t = item.trim();
            if (!t.isEmpty()) set.add(t);
        }
        return set;
    }

    private static String joinCsv(Set<String> items) {
        List<String> list = new ArrayList<>(items);
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < list.size(); i++) {
            if (i > 0) sb.append(",");
            sb.append(list.get(i));
        }
        return sb.toString();
    }

    public synchronized boolean isServiceActiveFlag() {
        return prefs.getBoolean(KEY_SERVICE_ACTIVE, false);
    }

    public synchronized String getGpsStatus() {
        return prefs.getString(KEY_GPS_STATUS, "STOPPED");
    }

    public synchronized String getCallMonitorStatus() {
        return prefs.getString(KEY_CALL_MONITOR_STATUS, "Idle");
    }

    public synchronized boolean isNetworkConnectedFlag() {
        return prefs.getBoolean(KEY_NETWORK_CONNECTED, true);
    }

    public synchronized String getLastError() {
        return prefs.getString(KEY_LAST_ERROR, null);
    }

    public synchronized Double getLastLat() {
        return parseNullableDouble(prefs.getString(KEY_LAST_LAT, null));
    }

    public synchronized Double getLastLon() {
        return parseNullableDouble(prefs.getString(KEY_LAST_LON, null));
    }

    public synchronized Double getLastAccuracy() {
        return parseNullableDouble(prefs.getString(KEY_LAST_ACC, null));
    }

    public synchronized String getLastGpsTimestamp() {
        return prefs.getString(KEY_LAST_GPS_TS, "");
    }

    public synchronized String getLastGpsLocalTime() {
        return prefs.getString(KEY_LAST_GPS_LOCAL_TIME, "");
    }

    public synchronized String getLastGpsSyncAt() {
        return prefs.getString(KEY_LAST_GPS_SYNC_AT, "");
    }

    public synchronized String getLastBackendSyncAt() {
        return prefs.getString(KEY_LAST_BACKEND_SYNC_AT, "");
    }

    public synchronized String getLastCallRequestId() {
        return prefs.getString(KEY_LAST_CALL_REQUEST_ID, "");
    }

    public synchronized String getLastCallIncidentId() {
        return prefs.getString(KEY_LAST_CALL_INCIDENT_ID, "");
    }

    public synchronized String getLastCallStatus() {
        return prefs.getString(KEY_LAST_CALL_STATUS, "");
    }

    public synchronized String getLastCallMasked() {
        return prefs.getString(KEY_LAST_CALL_MASKED, "");
    }

    public synchronized String getLastCallTime() {
        return prefs.getString(KEY_LAST_CALL_TIME, "");
    }

    private static Double parseNullableDouble(String val) {
        if (val == null || val.trim().isEmpty()) return null;
        try {
            double d = Double.parseDouble(val);
            return Double.isFinite(d) ? d : null;
        } catch (NumberFormatException ignored) {
            return null;
        }
    }
}
