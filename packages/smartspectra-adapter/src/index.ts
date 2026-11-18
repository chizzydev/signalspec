import type {
  AdapterError,
  SmartSpectraSnapshot,
} from '@signalspec/schema';

export interface PreviewFrame {
  data: Uint8Array;
  width: number;
  height: number;
  stride: number;
  pixelFormat: number;
  timestampUs: string;
}

export interface CaptureTruth {
  width: number | null;
  height: number | null;
  observedFps: number | null;
}

export interface SmartSpectraAdapterHandlers {
  onSnapshot?: (snapshot: SmartSpectraSnapshot) => void;
  onBlinkEdge?: (snapshot: SmartSpectraSnapshot) => void;
  onError?: (error: AdapterError) => void;
  onFrame?: (frame: PreviewFrame) => void;
  onCaptureTruth?: (truth: CaptureTruth) => void;
}

type NativeEvent =
  | 'snapshot'
  | 'blinkEdge'
  | 'error'
  | 'frame'
  | 'captureTruth';

interface SignalSpecNativeBridge {
  start(apiKey: string): Promise<{ ok: true }>;
  stop(): Promise<{ released: boolean }>;
  subscribe(eventName: NativeEvent, callback: (payload: any) => void): number;
  unsubscribe(id: number): void;
}

declare global {
  interface Window {
    signalspecNative?: SignalSpecNativeBridge;
  }
}

function bridge(): SignalSpecNativeBridge {
  const value = window.signalspecNative;
  if (!value) {
    throw new Error('SignalSpec native bridge is unavailable.');
  }
  return value;
}

const INITIAL_SNAPSHOT: SmartSpectraSnapshot = {
  processingStatus: 'DISCONNECTED',
  validation: { code: 'UNKNOWN', hint: null },
  pulse: { state: 'DISCONNECTED', sample: null },
  breathing: { state: 'DISCONNECTED', sample: null },
  hrv: { state: 'DISCONNECTED', sample: null },
  blinkCount: 0,
  telemetryEnabled: false,
  updatedAt: new Date().toISOString(),
};

export class SmartSpectraRendererAdapter {
  private handlers: SmartSpectraAdapterHandlers;
  private destroyed = false;
  private generation = 0;
  private cleanup: Promise<void> | null = null;
  private subscriptions: number[] = [];
  private snapshot = structuredClone(INITIAL_SNAPSHOT);

  constructor(
    private apiKey: string,
    handlers: SmartSpectraAdapterHandlers = {},
  ) {
    this.handlers = handlers;
  }

  get currentSnapshot(): SmartSpectraSnapshot {
    return structuredClone(this.snapshot);
  }

  private unsubscribeAll(native: SignalSpecNativeBridge): void {
    for (const id of this.subscriptions) native.unsubscribe(id);
    this.subscriptions = [];
  }

  async start(): Promise<void> {
    if (this.destroyed) throw new Error('Adapter has already been destroyed.');
    if (this.cleanup || this.subscriptions.length) {
      throw new Error('Adapter session is already active or stopping.');
    }

    const native = bridge();
    const generation = ++this.generation;
    const active = () =>
      !this.destroyed &&
      this.generation === generation &&
      this.subscriptions.length > 0;

    this.subscriptions = [
      native.subscribe('snapshot', (snapshot: SmartSpectraSnapshot) => {
        if (!active()) return;
        this.snapshot = structuredClone(snapshot);
        this.handlers.onSnapshot?.(this.currentSnapshot);
      }),
      native.subscribe('blinkEdge', (snapshot: SmartSpectraSnapshot) => {
        if (!active()) return;
        this.handlers.onBlinkEdge?.(structuredClone(snapshot));
      }),
      native.subscribe('error', (error: AdapterError) => {
        if (!active()) return;
        this.handlers.onError?.(structuredClone(error));
      }),
      native.subscribe('frame', (frame: PreviewFrame) => {
        if (!active()) return;
        this.handlers.onFrame?.(frame);
      }),
      native.subscribe('captureTruth', (truth: CaptureTruth) => {
        if (!active()) return;
        this.handlers.onCaptureTruth?.(structuredClone(truth));
      }),
    ];

    try {
      await native.start(this.apiKey);
      if (!active()) throw new Error('Adapter start cancelled.');
    } catch (error) {
      await this.stop().catch(() => undefined);
      throw error;
    }
  }

  stop(): Promise<void> {
    ++this.generation;
    if (this.cleanup) return this.cleanup;

    const native = bridge();

    this.cleanup = (async () => {
      try {
        await native.stop();
      } finally {
        this.unsubscribeAll(native);
        this.snapshot = structuredClone(INITIAL_SNAPSHOT);
      }
    })().finally(() => {
      this.cleanup = null;
    });

    return this.cleanup;
  }

  destroy(): Promise<void> {
    this.destroyed = true;
    this.apiKey = '';
    return this.stop();
  }
}

export { observedState } from './state';
export type {
  AdapterError,
  HrvSignalSample,
  NumericSignalSample,
  SmartSpectraSnapshot,
} from '@signalspec/schema';
