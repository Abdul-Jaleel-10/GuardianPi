package com.guardianpi.companion;

import android.Manifest;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.telephony.TelephonyManager;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Revalidates an emergency notification tap with the authenticated GuardianPi backend
 * before placing an outgoing SIM Intent.ACTION_CALL. Rejects expired, cancelled,
 * already-handled, or unverifiable (offline) requests without auto-dialling.
 */
public class EmergencyCallActionActivity extends AppCompatActivity {

    public static final String EXTRA_CALL_REQUEST_ID = "guardianpi_call_request_id";
    public static final String EXTRA_INCIDENT_ID = "guardianpi_incident_id";
    public static final String EXTRA_RECIPIENT_MASKED = "guardianpi_recipient_masked";
    public static final String EXTRA_NOTIFICATION_ID = "guardianpi_notification_id";

    private GuardianPiConfigStore configStore;
    private ExecutorService executor;

    private String callRequestId = "";
    private String incidentId = "";
    private String recipientMasked = "";
    private int notificationId = -1;
    private String manualDialNumber = null;

    private TextView badgeView;
    private TextView titleView;
    private TextView detailView;
    private Button retryBtn;
    private Button manualDialBtn;
    private Button openCompanionBtn;
    private Button closeBtn;

    public static PendingIntent buildActionPendingIntent(
        Context context,
        int notifId,
        String callRequestId,
        String incidentId,
        String recipientMasked
    ) {
        Intent actionIntent = new Intent(context, EmergencyCallActionActivity.class);
        actionIntent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        actionIntent.putExtra(EXTRA_CALL_REQUEST_ID, callRequestId != null ? callRequestId : "");
        actionIntent.putExtra(EXTRA_INCIDENT_ID, incidentId != null ? incidentId : "");
        actionIntent.putExtra(EXTRA_RECIPIENT_MASKED, recipientMasked != null ? recipientMasked : "");
        actionIntent.putExtra(EXTRA_NOTIFICATION_ID, notifId);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(context, notifId, actionIntent, flags);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureLockScreenDisplay();
        configStore = new GuardianPiConfigStore(this);
        executor = Executors.newSingleThreadExecutor();
        buildUi();
        consumeIntent(getIntent());
        startVerification();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        consumeIntent(intent);
        startVerification();
    }

    @Override
    protected void onDestroy() {
        if (executor != null) {
            executor.shutdownNow();
        }
        super.onDestroy();
    }

    @SuppressWarnings("deprecation")
    private void configureLockScreenDisplay() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                    | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            );
        }
    }

    private void consumeIntent(Intent intent) {
        manualDialNumber = null;
        if (intent == null) return;
        callRequestId = safeTrim(intent.getStringExtra(EXTRA_CALL_REQUEST_ID));
        incidentId = safeTrim(intent.getStringExtra(EXTRA_INCIDENT_ID));
        recipientMasked = safeTrim(intent.getStringExtra(EXTRA_RECIPIENT_MASKED));
        notificationId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, -1);
    }

    private void buildUi() {
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.parseColor("#0B1019"));
        scroll.setFillViewport(true);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        int pad = dp(20);
        root.setPadding(pad, pad, pad, pad);

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        int cardPad = dp(20);
        card.setPadding(cardPad, cardPad, cardPad, cardPad);
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(Color.parseColor("#151E2C"));
        cardBg.setCornerRadius(dp(12));
        cardBg.setStroke(dp(1), Color.parseColor("#263244"));
        card.setBackground(cardBg);

        badgeView = new TextView(this);
        badgeView.setText("GUARDIANPI 2.0");
        badgeView.setTextColor(Color.parseColor("#38BDF8"));
        badgeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        badgeView.setTypeface(Typeface.DEFAULT_BOLD);
        card.addView(badgeView);

        titleView = new TextView(this);
        titleView.setText("Verifying Emergency Request");
        titleView.setTextColor(Color.parseColor("#F1F5F9"));
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        titleLp.topMargin = dp(8);
        card.addView(titleView, titleLp);

        detailView = new TextView(this);
        detailView.setText("Revalidating call request state with the GuardianPi backend...");
        detailView.setTextColor(Color.parseColor("#94A3B8"));
        detailView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        LinearLayout.LayoutParams detailLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        detailLp.topMargin = dp(10);
        detailLp.bottomMargin = dp(18);
        card.addView(detailView, detailLp);

        retryBtn = makeButton("Retry Verification", "#2563EB", "#FFFFFF");
        retryBtn.setOnClickListener(v -> startVerification());
        card.addView(retryBtn, buttonLp());

        manualDialBtn = makeButton("Open Phone Dialer (Manual)", "#EF4444", "#FFFFFF");
        manualDialBtn.setOnClickListener(v -> launchManualDialer());
        card.addView(manualDialBtn, buttonLp());

        openCompanionBtn = makeButton("Open GuardianPi Companion", "#1E293B", "#F1F5F9");
        openCompanionBtn.setOnClickListener(v -> {
            Intent openMain = new Intent(this, MainActivity.class);
            openMain.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            startActivity(openMain);
            finish();
        });
        card.addView(openCompanionBtn, buttonLp());

        closeBtn = makeButton("Dismiss", "#101722", "#94A3B8");
        closeBtn.setOnClickListener(v -> finish());
        card.addView(closeBtn, buttonLp());

        scroll.addView(root);
        root.addView(card, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ));
        setContentView(scroll);
    }

    private Button makeButton(String label, String bgHex, String fgHex) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextColor(Color.parseColor(fgHex));
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        GradientDrawable gd = new GradientDrawable();
        gd.setColor(Color.parseColor(bgHex));
        gd.setCornerRadius(dp(8));
        b.setBackground(gd);
        b.setPadding(dp(14), dp(12), dp(14), dp(12));
        return b;
    }

    private LinearLayout.LayoutParams buttonLp() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lp.topMargin = dp(8);
        return lp;
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            getResources().getDisplayMetrics()
        ));
    }

    private void showState(
        String badge,
        String badgeHex,
        String title,
        String detail,
        boolean showRetry,
        boolean showManualDial
    ) {
        runOnUiThread(() -> {
            badgeView.setText(badge);
            badgeView.setTextColor(Color.parseColor(badgeHex));
            titleView.setText(title);
            detailView.setText(detail);
            retryBtn.setVisibility(showRetry ? View.VISIBLE : View.GONE);
            manualDialBtn.setVisibility(showManualDial ? View.VISIBLE : View.GONE);
            openCompanionBtn.setVisibility(View.VISIBLE);
            closeBtn.setVisibility(View.VISIBLE);
        });
    }

    private void startVerification() {
        if (callRequestId.isEmpty()) {
            cancelAssociatedNotification();
            showState(
                "INVALID REQUEST",
                "#EF4444",
                "Missing Call Request ID",
                "This notification does not reference an identifiable emergency request.",
                false,
                true
            );
            return;
        }

        final String baseUrl = configStore.getBaseUrl();
        final String token = configStore.getPairingToken();
        if (baseUrl.isEmpty() || token.isEmpty()) {
            showState(
                "UNPAIRED DEVICE",
                "#F59E0B",
                "Companion Not Paired",
                "Gateway URL or pairing token is missing on this phone. Open Companion to verify pairing or dial manually.",
                false,
                true
            );
            return;
        }

        String incLabel = incidentId.isEmpty() ? callRequestId : incidentId;
        showState(
            "REVALIDATING",
            "#38BDF8",
            "Checking Request " + incLabel,
            "Confirming with the GuardianPi backend that this emergency alert is still active and not expired or cancelled...",
            false,
            false
        );

        executor.execute(() -> {
            try {
                JSONObject payload = new JSONObject();
                payload.put("client_action", "NOTIFICATION_TAP");
                SafetyMonitoringService.HttpResult res = SafetyMonitoringService.doHttp(
                    baseUrl + "/api/mobile-calls/" + Uri.encode(callRequestId) + "/notification-authorize",
                    "POST",
                    token,
                    payload.toString()
                );

                JSONObject bodyJson = safeJson(res.body);
                if (res.statusCode == 200 && bodyJson.optBoolean("success", false)) {
                    String rawPhone = bodyJson.optString("phone_number", "");
                    String respIncident = bodyJson.optString("incident_id", incLabel);
                    String respMasked = bodyJson.optString("recipient_masked", recipientMasked);
                    String sanitized = GuardianPiConfigStore.sanitizePhoneNumber(rawPhone);

                    cancelAssociatedNotification();

                    if (sanitized == null) {
                        sendAck(baseUrl, token, "FAILED", "Backend returned invalid emergency phone number.");
                        showState(
                            "INVALID CONTACT",
                            "#EF4444",
                            "Emergency Contact Invalid",
                            "The configured destination phone number is invalid for SIM calling.",
                            false,
                            true
                        );
                        return;
                    }

                    manualDialNumber = sanitized;
                    if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_TELEPHONY)) {
                        sendAck(baseUrl, token, "FAILED", "Device has no cellular telephony hardware.");
                        showState(
                            "NO TELEPHONY",
                            "#EF4444",
                            "Cellular Hardware Unavailable",
                            "This device cannot place cellular SIM phone calls.",
                            false,
                            false
                        );
                        return;
                    }

                    if (!isSimReady()) {
                        sendAck(baseUrl, token, "FAILED", "Cellular SIM is not ready.");
                        showState(
                            "SIM NOT READY",
                            "#EF4444",
                            "SIM Card Not Ready",
                            "No active SIM card is ready to place the outgoing emergency call.",
                            false,
                            true
                        );
                        return;
                    }

                    if (ActivityCompat.checkSelfPermission(this, Manifest.permission.CALL_PHONE)
                        != PackageManager.PERMISSION_GRANTED) {
                        sendAck(baseUrl, token, "PERMISSION_UNAVAILABLE", "CALL_PHONE permission missing during notification tap.");
                        showState(
                            "PERMISSION REQUIRED",
                            "#F59E0B",
                            "Phone Permission Missing",
                            "Automatic SIM calling requires CALL_PHONE permission. Tap Open Phone Dialer below to call manually.",
                            false,
                            true
                        );
                        return;
                    }

                    configStore.markCallHandled(callRequestId);
                    Intent callIntent = new Intent(Intent.ACTION_CALL, Uri.parse("tel:" + sanitized));
                    callIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    try {
                        startActivity(callIntent);
                        sendAck(
                            baseUrl,
                            token,
                            "CALL_INITIATED",
                            "Outgoing SIM Intent.ACTION_CALL launched after notification tap revalidation."
                        );
                        configStore.setLastCallEvent(
                            callRequestId,
                            respIncident,
                            "CALL_INITIATED",
                            respMasked,
                            SafetyMonitoringService.formatLocalTime(System.currentTimeMillis())
                        );
                        broadcastServiceRefresh();
                        runOnUiThread(this::finish);
                    } catch (SecurityException secEx) {
                        sendAck(baseUrl, token, "CALL_BLOCKED", "Android blocked call launch: " + secEx.getMessage());
                        showState(
                            "CALL BLOCKED",
                            "#EF4444",
                            "Android Blocked Call Launch",
                            "Android prevented direct call placement. Tap Open Phone Dialer to place the call manually.",
                            false,
                            true
                        );
                    }
                    return;
                }

                if (res.statusCode == 404 || res.statusCode == 409 || res.statusCode == 410 || res.statusCode == 422) {
                    cancelAssociatedNotification();
                    configStore.markCallHandled(callRequestId);
                    String code = bodyJson.optString("code", "REJECTED");
                    String err = bodyJson.optString("error", "This emergency call request is no longer valid.");
                    String title = "EXPIRED".equals(code) ? "Call Request Expired"
                        : "CANCELLED".equals(code) ? "Emergency Alert Cancelled"
                        : "ALREADY_HANDLED".equals(code) ? "Call Already Handled"
                        : "Call Request Inactive";
                    showState(
                        "REQUEST REJECTED (" + code + ")",
                        "#F59E0B",
                        title,
                        err + "\n\nYou can still open your Phone Dialer manually if you wish to contact someone.",
                        false,
                        true
                    );
                    return;
                }

                if (res.statusCode == 401) {
                    showState(
                        "UNAUTHORIZED",
                        "#EF4444",
                        "Pairing Token Rejected",
                        "The backend rejected this phone's pairing token. Open Companion to verify pairing, or open the phone dialer manually.",
                        false,
                        true
                    );
                    return;
                }

                throw new IllegalStateException("Backend returned HTTP " + res.statusCode);
            } catch (Exception ex) {
                // Never auto-call when backend cannot confirm request validity.
                showState(
                    "BACKEND UNREACHABLE",
                    "#EF4444",
                    "Cannot Verify Call Request",
                    "GuardianPi backend could not be reached (" + ex.getMessage() + "). Automatic calling was stopped so an expired or cancelled alert cannot be dialled accidentally.\n\nUse Retry once connected, or use Open Phone Dialer to call manually.",
                    true,
                    true
                );
            }
        });
    }

    private void launchManualDialer() {
        Intent dialIntent = manualDialNumber != null
            ? new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + manualDialNumber))
            : new Intent(Intent.ACTION_DIAL);
        dialIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(dialIntent);
        } catch (Exception ex) {
            showState(
                "DIALER UNAVAILABLE",
                "#EF4444",
                "Unable to Open Phone Dialer",
                "Please place a phone call manually using your device's Phone app.",
                false,
                false
            );
        }
    }

    private boolean isSimReady() {
        try {
            TelephonyManager tm = (TelephonyManager) getSystemService(Context.TELEPHONY_SERVICE);
            return tm != null && tm.getSimState() == TelephonyManager.SIM_STATE_READY;
        } catch (Exception ignored) {
            return false;
        }
    }

    private void cancelAssociatedNotification() {
        if (notificationId >= 0) {
            try {
                NotificationManagerCompat.from(this).cancel(notificationId);
            } catch (Exception ignored) {
                // Best-effort cleanup
            }
        }
    }

    private void broadcastServiceRefresh() {
        Intent i = new Intent(SafetyMonitoringService.BROADCAST_STATUS);
        i.setPackage(getPackageName());
        sendBroadcast(i);
    }

    private void sendAck(String baseUrl, String token, String status, String reason) {
        try {
            JSONObject ackBody = new JSONObject();
            ackBody.put("status", status);
            if (reason != null && !reason.isEmpty()) {
                ackBody.put("reason", reason);
            }
            SafetyMonitoringService.doHttp(
                baseUrl + "/api/mobile-calls/" + Uri.encode(callRequestId) + "/ack",
                "POST",
                token,
                ackBody.toString()
            );
        } catch (Exception ignored) {
            // Non-fatal ack failure
        }
    }

    private static JSONObject safeJson(String raw) {
        if (raw == null || raw.trim().isEmpty()) return new JSONObject();
        try {
            return new JSONObject(raw);
        } catch (Exception ignored) {
            return new JSONObject();
        }
    }

    private static String safeTrim(String val) {
        return val == null ? "" : val.trim();
    }
}
