import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import process from 'node:process';

import {
  SmartSpectraSDK,
  CameraSelection,
  MetricType,
  ProcessingStatus,
  ValidationCode,
  breathingMetrics,
  cardioMetrics,
} from '@smartspectra/node-sdk';
import { decodeMetrics } from '@smartspectra/node-sdk/messages';

import { SignalRuntimeEngine } from '@signalspec/runtime';
import { loadCompiledRule } from '@signalspec/artifact';
import { TrialWindow, earlyTrialPass, type TrialKind, type TrialReceipt } from './trial.js';

type AnyRecord = Record<string, any>;

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;

  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`)
    .join(',')}}`;
}

function independentSha256(value: unknown): string {
  return crypto.createHash('sha256').update(canonicalize(value)).digest('hex');
}

function enumName(table: Record<string, unknown>, value: unknown): string {
  for (const [key, candidate] of Object.entries(table)) {
    if (candidate === value && Number.isNaN(Number(key))) return key;
  }
  return String(value);
}

function last(values: any[] | undefined): any | undefined {
  return values?.length ? values[values.length - 1] : undefined;
}

function appendJsonl(file: string, value: unknown): void {
  fs.appendFileSync(file, `${JSON.stringify(value)}\n`, 'utf8');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const artifactPath = path.resolve(process.argv[2] ?? '');
if (!process.argv[2] || !fs.existsSync(artifactPath)) {
  console.error('USAGE=node dist/index.js <compiled-rule.json>');
  process.exit(2);
}

const artifactText = fs.readFileSync(artifactPath, 'utf8');
const parsed = JSON.parse(artifactText) as AnyRecord;
let artifact = parsed;

if (artifact.format !== 'signalspec.compiled-rule.v1') {
  console.error(`B7_FAIL unsupported format=${String(artifact.format)}`);
  process.exit(3);
}

const digest = artifact.digest;
if (!digest || digest.algorithm !== 'sha256' || typeof digest.value !== 'string') {
  console.error('B7_FAIL missing/invalid artifact digest');
  process.exit(3);
}

const { digest: _ignoredDigest, ...core } = artifact;
const independentlyComputedSha = independentSha256(core);

if (independentlyComputedSha !== digest.value) {
  console.error('B7_FAIL artifact SHA verification failed');
  console.error(`EXPECTED=${digest.value}`);
  console.error(`COMPUTED=${independentlyComputedSha}`);
  process.exit(3);
}

try { artifact = loadCompiledRule(parsed); } catch (error) {
  console.error(`B7_FAIL artifact semantics: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(3);
}

console.log('');
console.log('=== SIGNALSPEC B7 INDEPENDENT RUNNER ===');
console.log(`ARTIFACT=${artifactPath}`);
console.log(`ARTIFACT_SHA256=${digest.value}`);
console.log(`RULE_ID=${artifact.sourceRule?.id ?? 'unknown'}`);
console.log('BOUNDARY=runner imports runtime only; no Studio/compiler import');
console.log('');

const apiKey = (process.env.SMARTSPECTRA_API_KEY ?? '').trim();
if (!apiKey) {
  console.error('B7_FAIL SMARTSPECTRA_API_KEY process environment variable is required');
  process.exit(4);
}
console.log('API_KEY_SOURCE=process-environment-only');

const operator = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

async function countdownGo(kind: TrialKind): Promise<void> {
  phase = 'IGNORE';
  trials.ignore();
  for (const value of [3, 2, 1]) {
    console.log(`${value}...`);
    await sleep(650);
  }
  snapshotRuntime();
  trials.open(kind, { epoch: processingEpoch, pulseState: runtime.getState('cardio.pulseRate'), validation: currentValidation });
  console.log('GO');
  phase = kind;
}

const evidenceDir = path.resolve(process.cwd(), 'evidence', 'b7-runner');
fs.mkdirSync(evidenceDir, { recursive: true });
const receiptFile = path.join(evidenceDir, 'B7_RECEIPTS.jsonl');
fs.writeFileSync(receiptFile, '', 'utf8');

const runtime = new SignalRuntimeEngine();
const trials = new TrialWindow();
let processingEpoch = 0;
let processingRunning = false;

let currentValidation = 'UNKNOWN';
let lastLoggedValidation = 'UNKNOWN';

interface CallbackState {
  pulse: { value: number; confidence: number; stable: boolean } | null;
  early: TrialReceipt | null;
  armed: TrialReceipt | null;
}

const callbackState: CallbackState = {
  pulse: null,
  early: null,
  armed: null,
};

function getArmedReceipt(): TrialReceipt | null {
  // Callback-owned state must be re-read through a function boundary after
  // the async trial. This prevents TypeScript from carrying the deliberate
  // pre-trial `armed = null` narrowing across SDK callback activity.
  return callbackState.armed;
}

let lastBlink = false;
let phase:
  | 'IGNORE'
  | 'EARLY'
  | 'WAIT_ARMED'
  | 'ARMED'
  | 'DONE' = 'IGNORE';
let sdkErrors: AnyRecord[] = [];
let blinkEdges = 0;
let actionCardIndex = 0;

const sdk = new SmartSpectraSDK({
  apiKey,
  requestedMetrics: [
    ...breathingMetrics,
    ...cardioMetrics,
    MetricType.BLINKING,
  ],
  enableTelemetry: false,
});

function snapshotRuntime(): void {
  runtime.update({
    session:
      sdk.processingStatus === ProcessingStatus.kRunning ? 'RUNNING' : 'DISCONNECTED',
    validationCode: currentValidation,
    signals: {
      'cardio.pulseRate': {
        present: callbackState.pulse !== null,
        confidence: callbackState.pulse?.confidence ?? null,
      },
    },
  });
}

function handleBlink(): void {
  // Outside an active deliberate trial, a blink is irrelevant to B7.
  // Do not evaluate the artifact, emit a receipt, print noise, or execute
  // the action. Runtime signal state is still continuously updated elsewhere.
  if (phase !== 'EARLY' && phase !== 'ARMED') {
    return;
  }

  const eventAt = performance.now();
  const trial = trials.accept(processingEpoch, eventAt);
  if (!trial) return;
  blinkEdges += 1;
  snapshotRuntime();

  const decision = runtime.evaluate(artifact, {
    source: 'face.blinking',
    operator: 'rising-edge',
  });

  const receipt = {
    at: new Date().toISOString(),
    trial: trial.kind, processingEpoch, trialOpenedAt: trial.openedAt, eventAt,
    actionExecuted: decision.decision === 'ALLOW' && decision.action?.type === 'advance-card' && decision.action?.target === 'demoDeck',
    ruleId: artifact.sourceRule?.id ?? null,
    event: 'face.blinking:rising-edge',
    pulseState: runtime.getState('cardio.pulseRate'),
    validation: currentValidation,
    decision: decision.decision,
    reason: decision.reason,
    action: decision.action,
    artifactSha256: decision.artifactSha256,
  };

  appendJsonl(receiptFile, receipt);

  console.log('');
  console.log(`TRIAL_BLINK=${phase}`);
  console.log(`PULSE_STATE=${receipt.pulseState}`);
  console.log(`VALIDATION=${currentValidation}`);
  console.log(`DECISION=${receipt.decision} reason=${receipt.reason}`);

  if (
    decision.decision === 'ALLOW' &&
    decision.action?.type === 'advance-card' &&
    decision.action?.target === 'demoDeck'
  ) {
    actionCardIndex += 1;
    console.log(`ACTION=advance-card CARD_INDEX=${actionCardIndex}`);
  } else {
    console.log(`ACTION=none CARD_INDEX=${actionCardIndex}`);
  }

  if (phase === 'EARLY') {
    callbackState.early = receipt;
    phase = 'WAIT_ARMED';
  } else {
    callbackState.armed = receipt;
    phase = 'DONE';
  }
}

sdk.on('processingStatus', (status) => {
  processingRunning = status === ProcessingStatus.kRunning;
  if (!processingRunning) {
    ++processingEpoch; callbackState.pulse = null; currentValidation = 'UNKNOWN'; lastBlink = false;
    trials.ignore(); phase = 'IGNORE';
  }
  snapshotRuntime();
  console.log(
    `PROCESSING=${enumName(
      ProcessingStatus as unknown as Record<string, unknown>,
      status,
    )}`,
  );
});

sdk.on('validationStatus', (code, _timestampUs, hint) => {
  if (!processingRunning) return;
  currentValidation = enumName(
    ValidationCode as unknown as Record<string, unknown>,
    code,
  );

  if (currentValidation !== lastLoggedValidation) {
    console.log(
      `VALIDATION=${currentValidation}${hint ? ` :: ${hint}` : ''}`,
    );
    lastLoggedValidation = currentValidation;
  }

  snapshotRuntime();
});

sdk.on('metrics', (buffer) => {
  if (!processingRunning) return;
  const decoded: any = decodeMetrics(buffer);

  const pulse = last(decoded?.cardio?.pulseRate);
  if (pulse) {
    callbackState.pulse = {
      value: Number(pulse.value),
      confidence: Number(pulse.confidence ?? 0),
      stable: Boolean(pulse.stable),
    };
  }

  const blink = last(decoded?.face?.blinking);
  if (blink) {
    const detected = Boolean(blink.detected);
    if (detected && !lastBlink) handleBlink();
    lastBlink = detected;
  }

  snapshotRuntime();
});

sdk.on('error', (code, message, retryable) => {
  const error = {
    at: new Date().toISOString(),
    code,
    message,
    retryable: retryable ?? null,
  };
  sdkErrors.push(error);
  processingRunning = false; ++processingEpoch; trials.ignore(); phase = 'IGNORE';
  callbackState.pulse = null; currentValidation = 'UNKNOWN'; lastBlink = false;
  runtime.update({ session: 'ERROR', validationCode: 'UNKNOWN', signals: {} });
  appendJsonl(receiptFile, { type: 'sdk-error', ...error });
  console.error(`SDK_ERROR=${code} ${message}`);
});

const cameras = SmartSpectraSDK.availableCameras();
console.log(`AVAILABLE_CAMERAS=${cameras.length}`);
for (const camera of cameras) {
  console.log(`CAMERA=${camera.name ?? 'unknown'}`);
}

sdk.useCamera(CameraSelection.default, {
  width: 640,
  height: 480,
  fps: 30,
});

console.log('CAMERA_SOURCE=default 640x480@30');
console.log('Starting SmartSpectra...');
await sdk.start();

const runningDeadline = Date.now() + 45_000;
while (
  sdk.processingStatus !== ProcessingStatus.kRunning &&
  Date.now() < runningDeadline
) {
  await sleep(100);
}

if (sdk.processingStatus !== ProcessingStatus.kRunning) {
  console.error('B7_FAIL SmartSpectra did not reach kRunning');
  await sdk.stopAsync().catch(() => undefined);
  await sdk.destroy().catch(() => undefined);
  operator.close();
  process.exit(5);
}

console.log('');
console.log('=== EARLY_BLOCK_TRIAL ===');
console.log('This must happen before pulse becomes ARMED.');
await operator.question('Press ENTER when ready for one deliberate blink...');
try { await countdownGo('EARLY'); } catch (error) {
  console.error(String(error));
  await sdk.stopAsync().catch(() => undefined); await sdk.destroy().catch(() => undefined); operator.close(); process.exit(6);
}

const earlyDeadline = Date.now() + 10_000;
while (!callbackState.early && Date.now() < earlyDeadline) await sleep(50);

if (!callbackState.early) {
  console.error('B7_FAIL no early blink receipt captured after GO');
  await sdk.stopAsync().catch(() => undefined);
  await sdk.destroy().catch(() => undefined);
  operator.close();
  process.exit(6);
}

console.log('');
console.log('Waiting for pulse contract to become ARMED...');
const armedDeadline = Date.now() + 45_000;
while (
  runtime.getState('cardio.pulseRate') !== 'ARMED' &&
  Date.now() < armedDeadline
) {
  await sleep(100);
}

if (runtime.getState('cardio.pulseRate') !== 'ARMED') {
  console.error('B7_FAIL pulse never became ARMED');
  await sdk.stopAsync().catch(() => undefined);
  await sdk.destroy().catch(() => undefined);
  operator.close();
  process.exit(7);
}

phase = 'IGNORE';
console.log(
  `PULSE_CONTRACT=ARMED`,
);

console.log('');
console.log('=== ARMED_ACTION_TRIAL ===');
console.log('Pulse is ARMED. The next deliberate blink should ALLOW and execute.');
await operator.question('Press ENTER when ready for one deliberate blink...');
callbackState.armed = null;
try { await countdownGo('ARMED'); } catch (error) {
  console.error(String(error));
  await sdk.stopAsync().catch(() => undefined); await sdk.destroy().catch(() => undefined); operator.close(); process.exit(7);
}

const armedBlinkDeadline = Date.now() + 10_000;
while (!getArmedReceipt() && Date.now() < armedBlinkDeadline) await sleep(50);

const armedReceiptAfterTrial = getArmedReceipt();
if (!armedReceiptAfterTrial) {
  console.error('B7_FAIL no armed blink receipt captured after GO');
}

const earlyPass = earlyTrialPass(callbackState.early, digest.value);

const armedPass =
  armedReceiptAfterTrial?.decision === 'ALLOW' &&
  armedReceiptAfterTrial.eventAt >= armedReceiptAfterTrial.trialOpenedAt &&
  armedReceiptAfterTrial.pulseState === 'ARMED' && armedReceiptAfterTrial.validation === 'kOk' &&
  armedReceiptAfterTrial.actionExecuted &&
  armedReceiptAfterTrial?.artifactSha256 === digest.value &&
  actionCardIndex === 1;

const boundaryPass = independentlyComputedSha === digest.value;

const pass =
  earlyPass &&
  armedPass &&
  boundaryPass &&
  sdkErrors.length === 0;

const summary = {
  gate: 'B7',
  artifactPath,
  artifactSha256: digest.value,
  independentlyComputedSha,
  boundaryPass,
  earlyPass,
  armedPass,
  actionCardIndex,
  blinkEdges,
  sdkErrors,
  receiptsFile: receiptFile,
  pass,
};

fs.writeFileSync(
  path.join(evidenceDir, 'B7_SUMMARY.json'),
  `${JSON.stringify(summary, null, 2)}\n`,
  'utf8',
);

console.log('');
console.log('=== B7 SUMMARY ===');
console.log(`EARLY_BLOCK=${earlyPass}`);
console.log(`ARMED_ALLOW=${armedPass}`);
console.log(`ACTION_EXECUTED=${actionCardIndex === 1}`);
console.log(`RECEIPTS_BOUND_TO_SHA=${earlyPass && armedPass}`);
console.log(`INDEPENDENT_SHA_VERIFY=${boundaryPass}`);
console.log(`SDK_ERRORS=${sdkErrors.length}`);
console.log(`B7_GATE=${pass ? 'PASS' : 'FAIL'}`);
console.log(`EVIDENCE=${evidenceDir}`);

await sdk.stopAsync().catch(() => undefined);
await sdk.destroy().catch(() => undefined);
operator.close();

process.exit(pass ? 0 : 8);
