import { Capacitor, registerPlugin } from '@capacitor/core';

const RawEmergencyCallNative = registerPlugin('EmergencyCall', {
  web: () => ({
    async getCallCapabilities() {
      return {
        nativePlugin: false,
        supported: false,
        simReady: false,
        simState: 'WEB_BROWSER',
        callPermission: 'unsupported',
        notificationPermission: 'unsupported',
        locationPermission: typeof navigator !== 'undefined' ? 'prompt' : 'unsupported',
        isAppForeground: typeof document !== 'undefined' ? !document.hidden : true,
        isScreenLocked: false,
        batteryOptimizationIgnored: true,
        reason: 'Running in browser preview; native background monitoring and SIM calling require the compiled Android APK.'
      };
    },
    async requestCallPermissions() {
      return {
        nativePlugin: false,
        callPermission: 'unsupported',
        notificationPermission: 'unsupported',
        reason: 'Android runtime permissions are only available in the native Android app.'
      };
    },
    async startSafetyMonitoring() {
      throw new Error('UNSUPPORTED_DEVICE: Native Foreground Service requires the compiled Android APK.');
    },
    async stopSafetyMonitoring() {
      return { serviceActive: false, gpsStatus: 'STOPPED', callMonitorStatus: 'Stopped' };
    },
    async updateMonitoringConfig() {
      return { serviceActive: false };
    },
    async getMonitoringStatus() {
      return {
        serviceActive: false,
        gpsStatus: 'STOPPED',
        callMonitorStatus: 'Stopped',
        networkConnected: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
        batteryOptimizationIgnored: true
      };
    },
    async getBatteryOptimizationStatus() {
      return { batteryOptimizationIgnored: true };
    },
    async openBatteryOptimizationSettings() {
      return { opened: false, reason: 'Device settings shortcut requires Android APK.' };
    },
    async placeEmergencyCall() {
      throw new Error('UNSUPPORTED_DEVICE: Direct SIM calling requires the native GuardianPi Android app.');
    },
    async showEmergencyCallNotification() {
      return { posted: false, reason: 'Native notification requires Android APK.' };
    },
    async addListener() {
      return { remove: async () => {} };
    }
  })
});

let _testImplOverride = null;

export function setEmergencyCallPluginForTests(mockImpl) {
  _testImplOverride = mockImpl || null;
}

const EmergencyCallNative = new Proxy(RawEmergencyCallNative, {
  get(target, prop, receiver) {
    if (_testImplOverride && prop in _testImplOverride) {
      const val = _testImplOverride[prop];
      return typeof val === 'function' ? val.bind(_testImplOverride) : val;
    }
    return Reflect.get(target, prop, receiver);
  }
});

export function isNativeAndroid() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export default EmergencyCallNative;
