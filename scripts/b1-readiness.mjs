import process from 'node:process';

import {
  SmartSpectraSDK,
  CameraSelection,
  MetricType,
  breathingMetrics,
  cardioMetrics,
} from '@smartspectra/node-sdk';

const apiKey = (process.env.SMARTSPECTRA_API_KEY ?? '').trim();

if (!apiKey) {
  console.error('READINESS_FAIL: SMARTSPECTRA_API_KEY is required.');
  process.exit(2);
}

const sdk = new SmartSpectraSDK({
  apiKey,
  requestedMetrics: [
    ...breathingMetrics,
    ...cardioMetrics,
    MetricType.BLINKING,
  ],
  enableTelemetry: false,
});

sdk.useCamera(CameraSelection.default, {
  width: 640,
  height: 480,
  fps: 30,
});

console.log('');
console.log('=== SIGNALSPEC FINAL DEVICE READINESS ===');
console.log(`SMARTSPECTRA_VERSION=${SmartSpectraSDK.version}`);
console.log('WORKLOAD=breathing + cardio/HRV + blink');
console.log('CAMERA=default 640x480@30');
console.log('TELEMETRY=OFF');
console.log('MEASUREMENT_STARTED=NO');
console.log('');

try {
  const result = await sdk.checkDeviceReadiness();

  console.log(`READINESS_VERDICT=${result.verdict}`);
  console.log(`READINESS_REASON=${result.reason}`);

  if (result.verdict === 'ready') {
    console.log('PROCEED_RECOMMENDATION=YES');
  } else {
    console.log('PROCEED_RECOMMENDATION=FIX_CONDITIONS_AND_RECHECK');
  }

  process.exitCode = result.verdict === 'ready' ? 0 : 3;
} catch (error) {
  console.error(
    `READINESS_EXCEPTION=${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 4;
} finally {
  await sdk.destroy().catch(() => undefined);
}
