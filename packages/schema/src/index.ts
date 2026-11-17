export type ObservedSignalState =
  | 'DISCONNECTED'
  | 'WARMING_UP'
  | 'PRESENT_UNREADY'
  | 'ARMED'
  | 'SUSPENDED'
  | 'ERROR';

export type SignalId =
  | 'face.blinking'
  | 'cardio.pulseRate'
  | 'breathing.rate'
  | 'cardio.hrv';

export type SignalKind = 'event' | 'rolling-signal';

export type ValidationPolicyId =
  | 'event-native'
  | 'cardio-capture'
  | 'breathing-capture';

export interface NumericSignalSample {
  value: number | null;
  confidence: number | null;
  stable: boolean | null;
  timestamp: string | null;
}

export interface HrvSignalSample {
  rmssd: number | null;
  meanNn: number | null;
  sdnn: number | null;
  baevsky: number | null;
  confidence: number | null;
  stable: boolean | null;
  timestamp: string | null;
}

export interface LiveSignal<TSample> {
  state: ObservedSignalState;
  sample: TSample | null;
}

export interface SmartSpectraSnapshot {
  processingStatus: string;
  validation: {
    code: string;
    hint: string | null;
  };
  pulse: LiveSignal<NumericSignalSample>;
  breathing: LiveSignal<NumericSignalSample>;
  hrv: LiveSignal<HrvSignalSample>;
  blinkCount: number;
  telemetryEnabled: false;
  updatedAt: string;
}

export interface AdapterError {
  code: string | number;
  message: string;
  retryable: boolean | null;
}

export interface SourceRuleEvent {
  source: SignalId;
  operator: 'rising-edge';
}

export interface SourceRuleDependency {
  signal: SignalId;
}

export interface SourceRuleAction {
  type: string;
  target?: string;
}

export interface SourceRule {
  id: string;
  description?: string;
  event: SourceRuleEvent;
  when: SourceRuleDependency[];
  action: SourceRuleAction;
}
