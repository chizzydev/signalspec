# SignalSpec

**Every human signal has a contract.**

SignalSpec is a **SmartSpectra-aware signal contract compiler and live runtime** for human-sensing interactions.

A camera-derived signal can exist without being ready to control a product. It may still be warming up, carry insufficient confidence, or become temporarily unsuitable because capture quality changed.

SignalSpec makes that distinction executable.

> **A signal existing is not the same thing as that signal being eligible.**

The Studio compiles a small interaction rule into a guarded artifact, feeds it with live [Presage SmartSpectra](https://presagetech.com/) signals, and allows the product action only while the required signal contract is actually eligible.

[Watch the 95-second SignalSpec demo](https://youtu.be/MRY2_1zjvik)

![SignalSpec live contract — pulse armed, blink allowed, product action executed](docs/evidence/01-hero-allow.png)

## Try the idea in 30 seconds

The included **Pulse-Gated Blink** contract is intentionally easy to judge:

```text
BLINK  →  PULSE CONTRACT  →  ADVANCE CARD
```

The event is always the same real SmartSpectra blink.

What changes is permission.

| Live condition | Blink result | Product consequence |
| --- | --- | --- |
| Pulse is `WARMING_UP` | **BLOCK** | Card stays put |
| Pulse is `ARMED` under valid capture | **ALLOW** | Card advances |
| An armed pulse loses valid capture | **BLOCK** | Contract becomes `SUSPENDED` |
| Valid capture returns | **ALLOW** again | Contract re-arms |

The card has no manual “demo advance” path. Its state changes only from an `ALLOW` decision returned by the production runtime.

### Before eligibility

![SignalSpec blocks a real blink while pulse is still warming](docs/evidence/02-early-block.png)

The blink exists. SmartSpectra validation is `kOk`. But the pulse dependency is still `WARMING_UP`, so SignalSpec produces:

```text
BLOCK_SIGNAL_NOT_ARMED:cardio.pulseRate:WARMING_UP
```

### After eligibility

When pulse becomes `ARMED`, the same rule can return:

```text
ALLOW
```

and the visible card advances.

That is the core product:

> **The interaction follows the signal contract, not the mere presence of a value.**

---

## Why SignalSpec exists

Human-sensing SDKs expose useful measurements and events.

Application code still has to answer a different set of questions:

- Has the measurement accumulated enough evidence to be usable?
- Does its confidence satisfy the interaction policy?
- Is the current capture state valid for this signal?
- What happens if a previously usable signal becomes temporarily invalid?
- Can a product explain *why* an action was blocked?
- Can the rule be exported and verified outside the authoring UI?

Those questions are often scattered through ad-hoc conditionals.

SignalSpec turns them into a small contract system with three layers:

1. **Signal contracts** describe the semantics that matter for eligibility.
2. **The compiler** injects guards the rule author cannot remove.
3. **The runtime** continuously enforces those guards against live SmartSpectra state.

---

## SmartSpectra is structural

SmartSpectra is not an analytics panel attached to an otherwise independent rules engine.

The current contract registry is deliberately limited to signal primitives exercised in the product:

| Signal | Kind | SignalSpec use |
| --- | --- | --- |
| `face.blinking` | Event | Real rising-edge interaction trigger |
| `cardio.pulseRate` | Rolling signal | Hero eligibility dependency |
| `breathing.rate` | Rolling signal | Live contract-ready signal |
| `cardio.hrv` | Rolling signal | Long-window eligibility proof |

SmartSpectra also supplies the live validation state that can suspend a previously armed rolling signal.

Without those live measurements, events and validation states, the submitted interaction has nothing to authorize.

The SDK is initialized with telemetry disabled.

### Native capture and Frame Truth

Studio measurement uses SmartSpectra's native camera acquisition in the Electron main process, requesting **640x480 @ 30 fps** through `CameraSelection.default`. Native metrics, confidence, validation and blink events drive the runtime.

Native `videoOutput` also supplies an in-memory preview. Only that UI forwarding is throttled to about 5 fps before the additional frame copy and IPC. React renders the preview on a canvas; it never supplies measurement frames or determines signal readiness.

Frame Truth labels acquisition and preview separately. A manually observed session showed approximately:

| Readout | Value |
| --- | --- |
| Requested capture | 640x480 @ 30 fps |
| Native videoOutput | 29.8 fps |
| Preview forwarded | 4.7 fps |

These are observed session readings, not fixed guarantees. The 4.7 fps preview is not the measurement frame rate. See the demo for the current native capture and teardown presentation.


---

## Presence is not eligibility

SignalSpec uses the following runtime lifecycle:

```text
DISCONNECTED
     ↓
WARMING_UP
     ↓
PRESENT_UNREADY
     ↓
ARMED
     ↓
SUSPENDED
     └────────→ ARMED
```

`ERROR` is reachable from operational states.

A documented measurement window is useful context. It is **not** treated as a readiness timer.

For a rolling signal, eligibility depends on the actual observation and the compiled contract—for example:

- sample presence;
- confidence policy;
- current SmartSpectra validation;
- whether the signal had previously armed.

That distinction is especially important for HRV.

### Long-window HRV eligibility

HRV follows the same contract model on a slower signal. Confirmation explicitly requires:

- a real HRV sample;
- positive confidence;
- runtime state `ARMED`;
- SmartSpectra validation `kOk`.

Elapsed time alone cannot confirm HRV. The first sample may already be eligible; SignalSpec does not manufacture a `PRESENT_UNREADY` transition. A confirmed historical witness remains distinct from the signal's current state after a later suspension.

---

## The source rule stays small

The author writes the interaction they want:

```json
{
  "id": "pulse-gated-blink",
  "event": {
    "source": "face.blinking",
    "operator": "rising-edge"
  },
  "when": [
    {
      "signal": "cardio.pulseRate"
    }
  ],
  "action": {
    "type": "advance-card",
    "target": "demoDeck"
  }
}
```

The author does **not** write the mandatory eligibility guards.

The compiler resolves the referenced signal contracts and injects them into the executable plan.

For the pulse dependency, that includes:

```text
pulse state must be ARMED
AND
pulse validation policy must pass
```

Unsupported source-rule fields are rejected rather than accepted as an escape hatch.

The compiled JSON artifact also carries:

- SmartSpectra provenance;
- required live sources;
- resolved contract metadata;
- compiler and registry versions;
- deterministic SHA-256 digest.

---

## One screen, two kinds of truth

A live human-sensing product has both:

**Current state**

```text
What is the pulse contract now?
```

and:

**Event-time state**

```text
What was true when this blink was evaluated?
```

SignalSpec displays those separately.

The top judge summary shows the current pulse contract, the last blink decision with its pulse/validation state **at the event**, the visible product consequence, and the compiled-artifact digest.

The full execution trace keeps the same event-time evidence.

This prevents a later recovery from making an earlier blocked decision look inconsistent.

---

## Invalidation and recovery are live

A signal does not stay eligible merely because it armed once.

The production Studio was exercised through:

```text
Pulse ARMED / kOk
        ↓
kFaceNotCentered
        ↓
Pulse SUSPENDED
        ↓
real blink → BLOCK
        ↓
return to valid capture
        ↓
kOk
        ↓
Pulse ARMED
        ↓
real blink → ALLOW
```

The runtime therefore treats capture validity as a live part of the interaction contract.

---

## Portable compiled artifacts

The Studio can export the ordinary compiled rule as:

```text
signalspec-pulse-gated-blink.compiled.json
```

After `npm ci` and `npm run verify`, run the independent witness from the repository root with `node apps/runner/dist/index.js <exported-compiled-rule.json>`. Supply `SMARTSPECTRA_API_KEY` only to that process environment. The runner opens a real camera; intentionally launch it only for a consented live session. It writes private receipts under root `/evidence/`, which is excluded from Git.

The deliberate trials remain ignored through the countdown and open at GO. If pulse is already armed or capture is invalid before the early trial, restart the trial/session; a suspended block is not warm-up evidence.

A separate Node runner can load that artifact and execute it without importing either the Studio or the compiler.

The runner:

1. parses the artifact;
2. independently recomputes its SHA-256 digest;
3. rejects digest mismatch and verifies exact source/plan/registry semantics through the compiler-independent artifact validator;
4. starts its own native SmartSpectra camera path;
5. feeds observations into the shared production runtime;
6. evaluates deliberate real blink events;
7. writes decision receipts bound to the artifact digest.

Receipts bind each deliberate decision to the independently verified artifact SHA. An early trial passes only for a valid-capture warm-up block with no action; the armed trial must produce an allowed action. SDK errors cannot count as a successful witness.

This demonstrates portability beyond the authoring interface while using the same production runtime.

---

## Architecture

```mermaid
flowchart LR
    CAM["Camera"] --> SS["SmartSpectra native SDK / Electron main"]
    SS -->|"blink / rolling metrics / validation"| AD["Native IPC adapter"]
    AD --> RUN["SignalSpec runtime"]
    SS -->|"videoOutput"| PREVIEW["Preview throttle / about 5 fps"]
    PREVIEW --> UI["React canvas / consequence / trace"]

    REG["Signal contract registry"] --> COMP["Compiler"]
    RULE["Source rule"] --> COMP
    COMP --> ART["SHA-bound compiled artifact"]
    ART --> RUN
    RUN -->|"BLOCK / ALLOW + reason"| UI

    ART --> IR["Independent Node runner"]
    SS2["Independent native SmartSpectra camera"] --> IR
    IR -->|"independent SHA + semantic checks"| RCP["SHA-bound receipts"]
```

### Repository layout

```text
apps/
├── studio/                   Electron + React authoring/runtime UI
└── runner/                   independent artifact witness

packages/
├── artifact/                 strict artifact validation and canonical digest
├── schema/                   shared types
├── contracts/                signal contract registry
├── compiler/                 rule validation + guard injection + digest
├── runtime/                  lifecycle and rule evaluation
└── smartspectra-adapter/     native IPC observation and preview boundary

docs/evidence/                final judge-facing screenshots
scripts/                      reproducibility / readiness utilities
tests/                        compiler, runtime, privacy and integration checks
```

---

## Run it

### Requirements

- Windows 11 x64 for the tested desktop configuration
- Node.js **24.13.0** (the tested runtime; also pinned in `.nvmrc`)
- npm **11.6.2**
- a camera
- a SmartSpectra API key

Install:

```bash
git clone <this-repository>
cd SignalSpec
npm ci
```

Run the complete verification suite:

```bash
npm run verify
```

Launch the Electron Studio:

```bash
npm run dev
```

Then:

1. enter the SmartSpectra API key;
2. explicitly consent to camera use;
3. start the local session;
4. blink once before pulse is armed;
5. wait for pulse to become `ARMED`;
6. blink again.

The expected product behavior is:

```text
early blink  → BLOCK → card does not move
armed blink  → ALLOW → card advances
```

A brighter, stable front light and visible face + upper chest improve the SmartSpectra measurement environment.

---

## Verification

The current release verification runs:

```bash
npm run verify
```

That covers:

- workspace TypeScript checking;
- contract-registry behavior;
- compiler validation and mandatory guard injection;
- deterministic SHA-256 vectors and artifact verification;
- runtime lifecycle and recovery;
- Studio/runtime bridging;
- hero action integrity;
- independent-runner boundaries;
- native-camera configuration, terminal teardown and processing epochs;
- custom preload packaging;
- ignored-event isolation;
- privacy/data-minimization invariants;
- HRV witness semantics;
- judge-state/event-state separation;
- Vite production build;
- Electron TypeScript build;
- independent runner build.

The verification command reports current test counts and build results. A passing automated run does not replace a real camera/interaction check.

---

## Privacy and consent

SignalSpec handles camera-derived human signals conservatively.

### Camera

SignalSpec itself does not:

- record raw video;
- save camera frames;
- automatically capture screenshots;
- write raw frames to disk.

SmartSpectra acquires the camera natively in Electron main. Native preview frames remain in memory; the React canvas is not the measurement source.

Stopping or terminal cleanup invalidates the session and awaits native `stopAsync()` followed by `destroy()`. Release PASS is reported only after that teardown succeeds:

```text
Last stop camera release: PASS
Native SmartSpectra camera teardown completed.
```

A failed teardown is reported as an unsuccessful release and blocks unsafe native retry until the application is restarted. A successful teardown permits a fresh explicit session.

### API key

The SmartSpectra API key:

- is entered through a password field;
- is not written to local storage, session storage, IndexedDB, or files;
- is removed from React UI state before the asynchronous session begins;
- is held only for the active local session.

JavaScript strings cannot be cryptographically zeroized. SignalSpec therefore minimizes lifetime and avoids persistence rather than claiming secure memory erasure.

### Derived measurements

Live pulse, breathing, HRV, confidence and validation data are held in memory for the running interaction.

The Studio does not persist those values.

Exported compiled rules contain contract metadata, not live biometric samples.

The independent runner's durable receipts are minimized to proof-relevant decision fields and do not persist numeric pulse measurements.

### Consent

Every live session requires a fresh explicit camera-consent action.

Stopping a session resets consent. Terminal SDK errors synchronously invalidate callbacks, clear rolling observations and validation, notify the controller, and start native cleanup. The controller remains in STOPPING until cleanup settles; retry cannot overlap teardown. Old callbacks cannot revive a failed session.

A processing discontinuity clears rolling samples, validation, and blink edge memory. Re-arming requires observations in the new processing epoch; elapsed time and cached pre-discontinuity measurements cannot re-arm it.

---

## Scope and limitations

SignalSpec is a developer infrastructure prototype.

It is **not** a medical product and does not:

- diagnose disease;
- infer emotion;
- label stress;
- make clinical recommendations;
- claim that a camera-derived measurement is medically actionable.

The current signal registry is intentionally narrow. It includes only the SmartSpectra primitives exercised during this build.

The current compiler is also intentionally constrained. SignalSpec is demonstrating reliable eligibility semantics and portable guarded rules, not pretending to be a universal workflow language.

Camera-derived measurements remain subject to capture conditions, hardware, lighting and the behavior of the underlying SmartSpectra SDK.

---

## Stack

- TypeScript
- React
- Electron
- Vite
- Vitest
- `@smartspectra/node-sdk` 3.5.0
- Node.js

---

## The product in one sentence

> **SignalSpec compiles human-signal readiness into the interaction, so a product can distinguish “the signal exists” from “the signal is allowed to act.”**
