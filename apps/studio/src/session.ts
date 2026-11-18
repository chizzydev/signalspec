import {
  SmartSpectraRendererAdapter,
  type AdapterError,
  type SmartSpectraAdapterHandlers,
} from '@signalspec/smartspectra-adapter';

export type SessionPhase =
  | 'STARTING'
  | 'RUNNING'
  | 'STOPPING'
  | 'OFFLINE';

export interface SessionHandlers extends SmartSpectraAdapterHandlers {
  onConsentRequired: () => void;
  onCameraRelease?: (released: boolean) => void;
  onPhase: (phase: SessionPhase, error?: AdapterError) => void;
}

type Adapter = Pick<SmartSpectraRendererAdapter, 'start' | 'destroy'>;
type Factory = (
  key: string,
  handlers: SmartSpectraAdapterHandlers,
) => Adapter;

export class StudioSessionController {
  private adapter: Adapter | null = null;
  private generation = 0;
  private cleanup: Promise<void> | null = null;
  private handlers: SessionHandlers | null = null;

  constructor(
    private readonly factory: Factory = (key, handlers) =>
      new SmartSpectraRendererAdapter(key, handlers),
  ) {}

  get activeAdapter(): Adapter | null {
    return this.adapter;
  }

  get isCleaning(): boolean {
    return this.cleanup !== null;
  }

  async start(key: string, handlers: SessionHandlers): Promise<void> {
    if (this.adapter || this.cleanup) {
      throw new Error('Previous session is active or still stopping.');
    }

    this.handlers = handlers;
    const generation = ++this.generation;

    const adapter = this.factory(key, {
      onSnapshot: (snapshot) => {
        if (!active()) return;
        handlers.onSnapshot?.(snapshot);
        if (snapshot.processingStatus === 'kRunning') {
          handlers.onPhase('RUNNING');
        }
      },
      onBlinkEdge: (snapshot) => {
        if (active()) handlers.onBlinkEdge?.(snapshot);
      },
      onFrame: (frame) => {
        if (active()) handlers.onFrame?.(frame);
      },
      onCaptureTruth: (truth) => {
        if (active()) handlers.onCaptureTruth?.(truth);
      },
      onError: (error) => {
        if (active()) void this.stop(error);
      },
    });

    const active = () =>
      this.generation === generation && this.adapter === adapter;

    this.adapter = adapter;
    handlers.onPhase('STARTING');

    try {
      await adapter.start();
    } catch (caught: any) {
      if (active()) {
        await this.stop({
          code: caught?.code ?? 'START_FAILED',
          message: caught?.message ?? String(caught),
          retryable: caught?.retryable ?? null,
        });
      }
    }
  }

  stop(error?: AdapterError): Promise<void> {
    if (this.cleanup) return this.cleanup;

    ++this.generation;
    const adapter = this.adapter;
    const handlers = this.handlers;

    handlers?.onConsentRequired();
    handlers?.onPhase('STOPPING', error);

    let released = true;

    this.cleanup = Promise.resolve()
      .then(() => adapter?.destroy())
      .catch(() => {
        released = false;
      })
      .then(() => {
        this.adapter = null;
        this.handlers = null;
        this.cleanup = null;
        handlers?.onCameraRelease?.(released);
        handlers?.onPhase('OFFLINE', error);
      });

    return this.cleanup;
  }
}
