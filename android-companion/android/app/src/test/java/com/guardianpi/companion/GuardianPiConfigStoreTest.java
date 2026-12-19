package com.guardianpi.companion;

import org.junit.Test;
import static org.junit.Assert.*;

public class GuardianPiConfigStoreTest {

    @Test
    public void sanitizePhoneNumber_acceptsValidAndBlocksEmergencyShortCodes() {
        assertEquals("+919876543210", GuardianPiConfigStore.sanitizePhoneNumber(" +91 98765-43210 "));
        assertEquals("9876543210", GuardianPiConfigStore.sanitizePhoneNumber("(987) 654-3210"));

        assertNull(GuardianPiConfigStore.sanitizePhoneNumber("112"));
        assertNull(GuardianPiConfigStore.sanitizePhoneNumber("911"));
        assertNull(GuardianPiConfigStore.sanitizePhoneNumber("108"));
        assertNull(GuardianPiConfigStore.sanitizePhoneNumber("100"));
        assertNull(GuardianPiConfigStore.sanitizePhoneNumber("abc123"));
        assertNull(GuardianPiConfigStore.sanitizePhoneNumber(""));
        assertNull(GuardianPiConfigStore.sanitizePhoneNumber(null));
    }

    @Test
    public void computeBackoffDelayMs_boundsExponentialBackoff() {
        assertEquals(3000L, GuardianPiConfigStore.computeBackoffDelayMs(0, 3000L, 15000L));
        assertEquals(6000L, GuardianPiConfigStore.computeBackoffDelayMs(1, 3000L, 15000L));
        assertEquals(12000L, GuardianPiConfigStore.computeBackoffDelayMs(2, 3000L, 15000L));
        assertEquals(15000L, GuardianPiConfigStore.computeBackoffDelayMs(3, 3000L, 15000L));
        assertEquals(15000L, GuardianPiConfigStore.computeBackoffDelayMs(10, 3000L, 15000L));
    }

    @Test
    public void isGpsFixFresh_rejectsStaleAndNegativeAges() {
        assertTrue(GuardianPiConfigStore.isGpsFixFresh(0L, 20000L));
        assertTrue(GuardianPiConfigStore.isGpsFixFresh(5000L, 20000L));
        assertTrue(GuardianPiConfigStore.isGpsFixFresh(20000L, 20000L));
        assertFalse(GuardianPiConfigStore.isGpsFixFresh(20001L, 20000L));
        assertFalse(GuardianPiConfigStore.isGpsFixFresh(-1L, 20000L));
    }

    @Test
    public void normalizeBaseUrl_stripsTrailingSlashesSafely() {
        assertEquals("https://demo.trycloudflare.com", GuardianPiConfigStore.normalizeBaseUrl("https://demo.trycloudflare.com///"));
        assertEquals("", GuardianPiConfigStore.normalizeBaseUrl("   "));
        assertEquals("", GuardianPiConfigStore.normalizeBaseUrl(null));
    }

    @Test
    public void isCallRequestEligibleStatusForTap_rejectsTerminalAndExpiredStates() {
        assertTrue(GuardianPiConfigStore.isCallRequestEligibleStatusForTap("PENDING"));
        assertTrue(GuardianPiConfigStore.isCallRequestEligibleStatusForTap("CLAIMED"));
        assertTrue(GuardianPiConfigStore.isCallRequestEligibleStatusForTap("USER_INTERACTION_REQUIRED"));
        assertTrue(GuardianPiConfigStore.isCallRequestEligibleStatusForTap("CALL_BLOCKED"));

        assertFalse(GuardianPiConfigStore.isCallRequestEligibleStatusForTap("EXPIRED"));
        assertFalse(GuardianPiConfigStore.isCallRequestEligibleStatusForTap("CANCELLED"));
        assertFalse(GuardianPiConfigStore.isCallRequestEligibleStatusForTap("CALL_INITIATED"));
        assertFalse(GuardianPiConfigStore.isCallRequestEligibleStatusForTap("NOTIFICATION_TAPPED"));
        assertFalse(GuardianPiConfigStore.isCallRequestEligibleStatusForTap("FAILED"));
        assertFalse(GuardianPiConfigStore.isCallRequestEligibleStatusForTap(null));
    }

    @Test
    public void classifyPollConnectionState_distinguishesOfflineAuthAndGateway() {
        assertEquals("NO_NETWORK", GuardianPiConfigStore.classifyPollConnectionState(false, 200));
        assertEquals("AUTH_REJECTED", GuardianPiConfigStore.classifyPollConnectionState(true, 401));
        assertEquals("AUTH_REJECTED", GuardianPiConfigStore.classifyPollConnectionState(true, 403));
        assertEquals("BACKEND_UNREACHABLE", GuardianPiConfigStore.classifyPollConnectionState(true, 502));
        assertEquals("CONNECTED", GuardianPiConfigStore.classifyPollConnectionState(true, 200));
    }
}
