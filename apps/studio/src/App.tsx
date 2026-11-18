import { useEffect, useMemo, useRef, useState } from 'react';

import {
  type AdapterError,
  type CaptureTruth,
  type PreviewFrame,
  type SmartSpectraSnapshot,
} from '@signalspec/smartspectra-adapter';
import { getSignalContract } from '@signalspec/contracts';
import {
  SignalRuntimeEngine,
  type RuleDecision,
  type RuntimeStateMap,
} from '@signalspec/runtime';

import { applyHeroDecision, DEMO_CARDS, downloadHeroArtifact, HERO_ARTIFACT, HERO_EXPORT_FILENAME } from './hero';
import { StudioSessionController } from './session';
import { snapshotToRuntimeObservation } from './runtimeBridge';
import {
  advanceHrvWitness,
  formatWitnessMs,
  initialHrvWitnessState,
} from './hrvWitness';

const initialSnapshot: SmartSpectraSnapshot = {
  processingStatus: 'DISCONNECTED',
  validation: { code: 'UNKNOWN', hint: null },
  pulse: { state: 'DISCONNECTED', sample: null },
  breathing: { state: 'DISCONNECTED', sample: null },
  hrv: { state: 'DISCONNECTED', sample: null },
  blinkCount: 0,
  telemetryEnabled: false,
  updatedAt: new Date().toISOString(),
};

const initialRuntime: RuntimeStateMap = Object.freeze({
  'face.blinking': 'DISCONNECTED',
  'cardio.pulseRate': 'DISCONNECTED',
  'breathing.rate': 'DISCONNECTED',
  'cardio.hrv': 'DISCONNECTED',
});

interface TraceEntry {
  id: number;
  at: string;
  decision: RuleDecision['decision'];
  reason: string;
  pulseState: string;
  validation: string;
  artifactSha256: string;
}

function fmt(value: number | null | undefined, digits = 1): string {
  return value == null || !Number.isFinite(value) ? '—' : value.toFixed(digits);
}

function stateClass(state: string): string {
  return `state state-${state.toLowerCase().replaceAll('_', '-')}`;
}

function ContractNode(props: {
  eyebrow: string;
  title: string;
  state: string;
  meta: string;
  active?: boolean;
}) {
  return (
    <div className={`contract-node ${props.active ? 'contract-node-active' : ''}`}>
      <div className="node-head">
        <span className="eyebrow">{props.eyebrow}</span>
        <span className={stateClass(props.state)}>{props.state}</span>
      </div>
      <strong>{props.title}</strong>
      <span className="node-meta">{props.meta}</span>
    </div>
  );
}

export function App() {
  const [apiKey, setApiKey] = useState('');
  const [consent, setConsent] = useState(false);
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [runtimeStates, setRuntimeStates] =
    useState<RuntimeStateMap>(initialRuntime);
  const [error, setError] = useState<AdapterError | null>(null);
  const [starting, setStarting] = useState(false);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [previewFrame, setPreviewFrame] = useState<PreviewFrame | null>(null);
  const [cardIndex, setCardIndex] = useState(0);
  const [trace, setTrace] = useState<TraceEntry[]>([]);
  const [lastDecision, setLastDecision] =
    useState<RuleDecision | null>(null);
  const [hrvWitness, setHrvWitness] = useState(initialHrvWitnessState);
  const [sessionElapsedMs, setSessionElapsedMs] = useState(0);
  const [cameraTruth, setCameraTruth] = useState<{
    width: number | null;
    height: number | null;
    reportedFps: number | null;
  }>({ width: null, height: null, reportedFps: null });
  const [observedFps, setObservedFps] = useState<number | null>(null);
  const [lastCameraRelease, setLastCameraRelease] =
    useState<boolean | null>(null);

  const controllerRef = useRef(new StudioSessionController());
  const sessionStartedAtRef = useRef<number | null>(null);
  const runtimeRef = useRef(new SignalRuntimeEngine());
  const traceIdRef = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewLastAtRef = useRef<number | null>(null);
  const previewFpsRef = useRef<number | null>(null);

  const pulseContract = getSignalContract('cardio.pulseRate');
  const heroCard = DEMO_CARDS[cardIndex]!;


  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !previewFrame) return;

    const { data, width, height, stride, pixelFormat } = previewFrame;
    if (![0, 1, 2, 3].includes(pixelFormat)) return;

    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return;

    const source = data instanceof Uint8Array ? data : new Uint8Array(data);
    const rgba = new Uint8ClampedArray(width * height * 4);
    const bytesPerPixel = pixelFormat === 0 || pixelFormat === 1 ? 3 : 4;

    for (let y = 0; y < height; y += 1) {
      const row = y * stride;
      for (let x = 0; x < width; x += 1) {
        const src = row + x * bytesPerPixel;
        const dst = (y * width + x) * 4;
        const bgr = pixelFormat === 1 || pixelFormat === 3;
        rgba[dst] = source[src + (bgr ? 2 : 0)] ?? 0;
        rgba[dst + 1] = source[src + 1] ?? 0;
        rgba[dst + 2] = source[src + (bgr ? 0 : 2)] ?? 0;
        rgba[dst + 3] = bytesPerPixel === 4 ? (source[src + 3] ?? 255) : 255;
      }
    }

    context.putImageData(new ImageData(rgba, width, height), 0, 0);
  }, [previewFrame]);

  useEffect(() => {
    return () => {
      void controllerRef.current.stop();
    };
  }, []);

  useEffect(() => {
    if (!running && !starting) return;

    const updateElapsed = () => {
      const startedAt = sessionStartedAtRef.current;
      if (startedAt != null) setSessionElapsedMs(Date.now() - startedAt);
    };

    updateElapsed();
    const timer = window.setInterval(updateElapsed, 500);
    return () => window.clearInterval(timer);
  }, [running, starting]);


  const sessionLabel = useMemo(() => {
    if (stopping) return 'STOPPING';
    if (error) return 'ERROR';
    if (starting) return 'STARTING';
    if (running) return 'LIVE';
    return 'OFFLINE';
  }, [error, running, starting, stopping]);

  const latestTrace = trace[0] ?? null;

  const heroPrompt =
    runtimeStates['cardio.pulseRate'] === 'ARMED'
      ? 'Pulse is ARMED. Blink once to execute the compiled action.'
      : runtimeStates['cardio.pulseRate'] === 'SUSPENDED'
        ? 'Pulse is SUSPENDED. Restore valid capture before blinking.'
        : 'Blink once now. SignalSpec should block the action while pulse warms.';

  function consumeFrame(nextFrame: PreviewFrame) {
    const now = performance.now();
    const previous = previewLastAtRef.current;
    if (previous != null && now > previous) {
      const instantaneous = 1000 / (now - previous);
      const prior = previewFpsRef.current;
      const smoothed = prior == null ? instantaneous : prior * 0.75 + instantaneous * 0.25;
      previewFpsRef.current = smoothed;
      setObservedFps(smoothed);
    }
    previewLastAtRef.current = now;
    setPreviewFrame(nextFrame);
  }

  function consumeCaptureTruth(truth: CaptureTruth) {
    setCameraTruth({
      width: truth.width,
      height: truth.height,
      reportedFps: truth.observedFps,
    });
  }

  function consumeSnapshot(nextSnapshot: SmartSpectraSnapshot) {
    setSnapshot(nextSnapshot);

    const runtimeSnapshot = runtimeRef.current.update(
      snapshotToRuntimeObservation(nextSnapshot),
    );
    setRuntimeStates(runtimeSnapshot);

    const startedAt = sessionStartedAtRef.current;
    const elapsedMs = startedAt == null ? 0 : Date.now() - startedAt;
    setHrvWitness((current) =>
      advanceHrvWitness(current, {
        elapsedMs,
        runtimeState: runtimeSnapshot['cardio.hrv'],
        validationCode: nextSnapshot.validation.code,
        samplePresent: nextSnapshot.hrv.sample !== null,
        confidence: nextSnapshot.hrv.sample?.confidence ?? null,
      }),
    );


  }

  function consumeBlink(nextSnapshot: SmartSpectraSnapshot) {
    // Adapter guarantees consumeSnapshot has already run for this metrics turn.
    const decision = runtimeRef.current.evaluate(HERO_ARTIFACT, {
      source: 'face.blinking',
      operator: 'rising-edge',
    });

    setLastDecision(decision);
    setCardIndex((current) => applyHeroDecision(decision, current));

    traceIdRef.current += 1;
    const entry: TraceEntry = {
      id: traceIdRef.current,
      at: new Date().toLocaleTimeString(),
      decision: decision.decision,
      reason: decision.reason,
      pulseState: runtimeRef.current.getState('cardio.pulseRate'),
      validation: nextSnapshot.validation.code,
      artifactSha256: decision.artifactSha256,
    };

    setTrace((current) => [entry, ...current].slice(0, 8));
  }

  async function startSession() {
    if (!apiKey.trim() || !consent || starting || running || stopping || controllerRef.current.isCleaning) return;

    setError(null);
    setStarting(true);
    setCardIndex(0);
    setTrace([]);
    setLastDecision(null);
    setHrvWitness(initialHrvWitnessState);
    setSessionElapsedMs(0);
    setObservedFps(null);
    setPreviewFrame(null);
    previewLastAtRef.current = null;
    previewFpsRef.current = null;
    setCameraTruth({ width: null, height: null, reportedFps: null });
    sessionStartedAtRef.current = Date.now();
    runtimeRef.current = new SignalRuntimeEngine();
    setRuntimeStates(initialRuntime);

    // Minimize key lifetime in React state. The adapter receives the one
    // in-memory copy needed for this session; SignalSpec never persists it.
    const suppliedApiKey = apiKey.trim();
    setApiKey('');

    await controllerRef.current.start(suppliedApiKey, {
      onFrame: consumeFrame,
      onCaptureTruth: consumeCaptureTruth,
      onCameraRelease: setLastCameraRelease,
      onConsentRequired: () => setConsent(false),
      onSnapshot: consumeSnapshot,
      onBlinkEdge: consumeBlink,
      onPhase: (phase, nextError) => {
        if (nextError) setError(nextError);
        setStarting(phase === 'STARTING');
        setRunning(phase === 'RUNNING');
        setStopping(phase === 'STOPPING');
        if (phase === 'STOPPING') setConsent(false);
        if (phase === 'OFFLINE') {
          setPreviewFrame(null);
          setSnapshot(initialSnapshot);
          runtimeRef.current = new SignalRuntimeEngine();
          setRuntimeStates(initialRuntime);
          setApiKey('');
          setConsent(false);
          sessionStartedAtRef.current = null;
        }
      },
    });
  }

  async function stopSession() {
    await controllerRef.current.stop();
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">S</div>
          <div>
            <h1>SignalSpec</h1>
            <p>Every human signal has a contract.</p>
          </div>
        </div>

        <div className="topbar-status">
          <span className={`session-pill session-${sessionLabel.toLowerCase()}`}>
            <span className="dot" />
            {sessionLabel}
          </span>
          <span className="privacy-pill">Telemetry off</span>
        </div>
      </header>

      {!running && !starting && !stopping ? (
        <section className="welcome-grid">
          <div className="hero-panel">
            <span className="eyebrow">SMARTSPECTRA-AWARE RUNTIME</span>
            <h2>A signal existing is not the same thing as that signal being eligible.</h2>
            <p className="hero-copy">
              SignalSpec compiles signal readiness, confidence, validation and
              provenance into the interaction itself.
            </p>

            <div className="hero-rule">
              <span>BLINK</span>
              <b>→</b>
              <span>PULSE CONTRACT</span>
              <b>→</b>
              <span>ADVANCE CARD</span>
            </div>
          </div>

          <div className="consent-card">
            <span className="eyebrow">LIVE CHAMPIONSHIP PATH</span>
            <h2>Start a local session</h2>
            <p>
              SmartSpectra processes your camera to derive selected signals.
              SignalSpec does not store raw video. SDK telemetry is disabled.
            </p>

            <label className="field">
              <span>SmartSpectra API key</span>
              <input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="Paste key — held in memory only"
                autoComplete="off"
              />
            </label>

            <label className="consent-row">
              <input
                type="checkbox"
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
              />
              <span>I consent to camera use for this local SmartSpectra session.</span>
            </label>

            {error ? (
              <div className="error-box">
                <strong>{String(error.code)}</strong>
                <span>{error.message}</span>
              </div>
            ) : null}

            <button
              className="primary-button"
              disabled={!apiKey.trim() || !consent}
              onClick={() => void startSession()}
            >
              Start Live Session
            </button>

            <div className="privacy-grid">
              <span>✓ No raw video storage</span>
              <span>✓ Telemetry disabled</span>
              <span>✓ Key not persisted</span>
              <span>✓ Local desktop app</span>
              <span>✓ Consent required every session</span>
            </div>

            {lastCameraRelease !== null ? (
              <div
                className={
                  lastCameraRelease
                    ? 'release-proof release-proof-pass'
                    : 'release-proof release-proof-fail'
                }
              >
                <strong>
                  Last stop camera release:{' '}
                  {lastCameraRelease ? 'PASS' : 'NEEDS REVIEW'}
                </strong>
                <span>
                  {lastCameraRelease
                    ? 'Native SmartSpectra camera teardown completed.'
                    : 'Native SmartSpectra teardown did not complete cleanly.'}
                </span>
              </div>
            ) : null}
          </div>
        </section>
      ) : (
        <section className="judge-studio">
          <div className="judge-heading">
            <div>
              <span className="eyebrow">PULSE-GATED BLINK / LIVE</span>
              <h2>Same event. Different permission.</h2>
              <p>{heroPrompt}</p>
            </div>
            <div className="judge-actions">
              <button
                className="secondary-button"
                onClick={() => downloadHeroArtifact()}
                title={`Export ${HERO_EXPORT_FILENAME}`}
              >
                Export compiled rule
              </button>
              <button className="secondary-button" onClick={() => void stopSession()}>
                {stopping ? 'Stopping session…' : 'Stop session'}
              </button>
            </div>
          </div>

          <section className="judge-summary-strip">
            <article>
              <span>CURRENT PULSE CONTRACT</span>
              <strong>{runtimeStates['cardio.pulseRate']}</strong>
              <small>{snapshot.validation.code} now</small>
            </article>

            <article>
              <span>LAST BLINK DECISION</span>
              <strong>{latestTrace?.decision ?? 'WAITING'}</strong>
              <small>
                {latestTrace
                  ? `pulse ${latestTrace.pulseState} · ${latestTrace.validation} at event`
                  : 'No blink receipt yet'}
              </small>
            </article>

            <article>
              <span>PRODUCT CONSEQUENCE</span>
              <strong>{heroCard.kicker}</strong>
              <small>{heroCard.title}</small>
            </article>

            <article>
              <span>COMPILED ARTIFACT</span>
              <strong>{HERO_ARTIFACT.digest.value.slice(0, 10)}...</strong>
              <small>SHA-256 bound</small>
            </article>
          </section>

          <div className="judge-layout">
            <div className="judge-main">
              <article className="canvas-panel">
                <div className="panel-title">
                  <div>
                    <span className="eyebrow">CONTRACT CANVAS</span>
                    <h3>Pulse-Gated Blink</h3>
                  </div>
                  <span className="artifact-chip">
                    SHA {HERO_ARTIFACT.digest.value.slice(0, 10)}...
                  </span>
                </div>

                <div className="contract-flow">
                  <ContractNode
                    eyebrow="EVENT"
                    title="Blink"
                    state={runtimeStates['face.blinking']}
                    meta="SmartSpectra / rising-edge"
                    active
                  />
                  <span className="flow-arrow">→</span>
                  <ContractNode
                    eyebrow="MANDATORY GUARD"
                    title="Pulse"
                    state={runtimeStates['cardio.pulseRate']}
                    meta={`~${(pulseContract.documentedWindowMs ?? 0) / 1000}s / confidence > 0`}
                    active
                  />
                  <span className="flow-arrow">→</span>
                  <ContractNode
                    eyebrow="ACTION"
                    title="Advance card"
                    state={lastDecision?.decision === 'ALLOW' ? 'ARMED' : 'WARMING_UP'}
                    meta="demoDeck"
                  />
                </div>

                <div className={`decision-banner decision-${lastDecision?.decision?.toLowerCase() ?? 'idle'}`}>
                  <span>LAST EVENT DECISION</span>
                  <strong>
                    {latestTrace
                      ? `${latestTrace.decision} — ${latestTrace.reason} · pulse ${latestTrace.pulseState} / ${latestTrace.validation} at event`
                      : 'Waiting for a real blink event'}
                  </strong>
                </div>
              </article>

              <div className="live-stage-grid">
                <article className="camera-panel">
                  <div className="panel-title">
                    <div>
                      <span className="eyebrow">LIVE STAGE</span>
                      <h3>SmartSpectra camera</h3>
                    </div>
                    <span className={stateClass(snapshot.validation.code === 'kOk' ? 'ARMED' : 'PRESENT_UNREADY')}>
                      {snapshot.validation.code}
                    </span>
                  </div>

                  <div className="video-wrap judge-video">
                    {previewFrame ? (
                      <canvas ref={canvasRef} aria-label="Live SmartSpectra native camera preview" />
                    ) : (
                      <div className="video-placeholder">
                        <div className="spinner" />
                        <span>Waiting for native camera frames...</span>
                      </div>
                    )}
                  </div>

                  <div className="live-facts">
                    <div>
                      <span>Pulse</span>
                      <strong>{fmt(snapshot.pulse.sample?.value)} bpm</strong>
                    </div>
                    <div>
                      <span>Confidence</span>
                      <strong>{fmt(snapshot.pulse.sample?.confidence)}</strong>
                    </div>
                    <div>
                      <span>Blinks</span>
                      <strong>{snapshot.blinkCount}</strong>
                    </div>
                  </div>
                </article>

                <article className="demo-card-panel">
                  <span className="eyebrow">REAL PRODUCT CONSEQUENCE</span>
                  <div className="demo-card">
                    <span>{heroCard.kicker}</span>
                    <h3>{heroCard.title}</h3>
                    <p>{heroCard.body}</p>
                    <div className="card-progress">
                      {DEMO_CARDS.map((_, index) => (
                        <span
                          key={index}
                          className={index === cardIndex ? 'card-dot card-dot-active' : 'card-dot'}
                        />
                      ))}
                    </div>
                  </div>
                  <p className="card-proof">
                    No button advances this card. Only an ALLOW receipt from the
                    compiled rule can change it.
                  </p>
                </article>
              </div>
            </div>

            <aside className="judge-side">
              <article className="inspector-panel">
                <span className="eyebrow">CONTRACT INSPECTOR</span>
                <h3>Pulse</h3>
                <dl className="inspector-list">
                  <div><dt>Provider</dt><dd>SmartSpectra</dd></div>
                  <div><dt>State</dt><dd>{runtimeStates['cardio.pulseRate']}</dd></div>
                  <div><dt>Window</dt><dd>~12 s</dd></div>
                  <div><dt>Confidence</dt><dd>&gt; 0</dd></div>
                  <div><dt>Validation</dt><dd>{snapshot.validation.code}</dd></div>
                  <div><dt>Telemetry</dt><dd>OFF</dd></div>
                </dl>
              </article>

              <article className="trace-panel trace-panel-live">
                <span className="eyebrow">EXECUTION TRACE</span>
                <h3>Real blink receipts</h3>

                <div className="trace-stream">
                  {trace.length === 0 ? (
                    <div className="trace-empty">
                      Blink once to create the first receipt.
                    </div>
                  ) : (
                    trace.map((entry) => (
                      <div
                        key={entry.id}
                        className={`trace-entry trace-${entry.decision.toLowerCase()}`}
                      >
                        <div className="trace-entry-head">
                          <strong>{entry.decision}</strong>
                          <span>{entry.at}</span>
                        </div>
                        <code>{entry.reason}</code>
                        <div className="trace-entry-meta">
                          <span>pulse {entry.pulseState}</span>
                          <span>{entry.validation}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </article>
            </aside>
          </div>

          <section className="final-witness-grid">
            <article className="frame-truth-panel">
              <div className="panel-title">
                <div>
                  <span className="eyebrow">FRAME TRUTH</span>
                  <h3>Actual capture, not requested capture</h3>
                </div>
                <span
                  className={stateClass(
                    snapshot.validation.code === 'kOk'
                      ? 'ARMED'
                      : 'PRESENT_UNREADY',
                  )}
                >
                  {snapshot.validation.code}
                </span>
              </div>

              <dl className="witness-list">
                <div>
                  <dt>Requested</dt>
                  <dd>640x480 @ 30 fps</dd>
                </div>
                <div>
                  <dt>Native videoOutput</dt>
                  <dd>
                    {cameraTruth.width ?? '—'}x{cameraTruth.height ?? '—'} @{' '}
                    {cameraTruth.reportedFps == null
                      ? '—'
                      : cameraTruth.reportedFps.toFixed(1)}{' '}
                    fps
                  </dd>
                </div>
                <div>
                  <dt>Preview forwarded</dt>
                  <dd>
                    {observedFps == null ? '—' : observedFps.toFixed(1)} fps
                  </dd>
                </div>
                <div>
                  <dt>Session elapsed</dt>
                  <dd>{(sessionElapsedMs / 1000).toFixed(1)} s</dd>
                </div>
              </dl>
            </article>

            <article className="hrv-witness-panel">
              <div className="panel-title">
                <div>
                  <span className="eyebrow">FINAL HRV WITNESS</span>
                  <h3>Presence is not eligibility</h3>
                </div>
                <span
                  className={
                    hrvWitness.pass
                      ? 'witness-pass-chip'
                      : 'witness-pending-chip'
                  }
                >
                  {hrvWitness.pass ? 'LIVE_HRV_CONFIRMED' : 'WAITING'}
                </span>
              </div>

              <dl className="witness-list">
                <div>
                  <dt>Runtime state</dt>
                  <dd>{runtimeStates['cardio.hrv']}</dd>
                </div>
                <div>
                  <dt>Confidence</dt>
                  <dd>{fmt(snapshot.hrv.sample?.confidence)}</dd>
                </div>
                <div>
                  <dt>First object</dt>
                  <dd>{formatWitnessMs(hrvWitness.firstPresentMs)}</dd>
                </div>
                <div>
                  <dt>First PRESENT_UNREADY</dt>
                  <dd>{formatWitnessMs(hrvWitness.firstPresentUnreadyMs)}</dd>
                </div>
                <div>
                  <dt>First ARMED / kOk</dt>
                  <dd>{formatWitnessMs(hrvWitness.firstArmedMs)}</dd>
                </div>
              </dl>

              <p className="witness-note">
                PASS is latched only from a real HRV sample with positive
                confidence while the production runtime is ARMED under kOk.
                Elapsed time alone can never pass this gate.
              </p>
            </article>
          </section>

          <footer className="judge-footer">
            <span>
              Compiled rule {HERO_ARTIFACT.digest.value.slice(0, 16)}... · SmartSpectra provenance
            </span>
            <span>Raw video not stored · derived values memory-only · key not persisted · telemetry off</span>
          </footer>
        </section>
      )}

      {starting ? (
        <div className="starting-overlay">
          <div className="starting-card">
            <div className="spinner large" />
            <span className="eyebrow">SMARTSPECTRA</span>
            <h2>Starting live session</h2>
            <p>{snapshot.validation.hint ?? 'Opening camera and initializing signal pipeline...'}</p>
            <button className="secondary-button" onClick={() => void stopSession()}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}
