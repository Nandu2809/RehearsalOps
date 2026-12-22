export type Status = 'verified' | 'warning' | 'failed' | 'running' | 'queued' | 'neutral';
export interface Stage { name: string; agent: string; status: Status; elapsedSeconds: number | null }
export interface Check { name: string; result: string; status: Status }
export interface Outcome { attempts: number; accepted: number; timeouts: number; violations: string[] }
export interface RehearsalCycle {
  slot: number;
  completed: boolean;
  baseline: 'PASS' | 'FAIL';
  repair: 'PASS' | 'FAIL' | null;
  recheck: 'PASS' | 'FAIL' | 'verification-error' | null;
  status: Status;
}
export interface DashboardSnapshot {
  shift: {
    id: string; status: Status; completed: number; scheduled: number; verified: number; duplicates: number;
    mode?: string; recordedStatus?: string;
    elapsedSeconds?: number;
    cycles?: RehearsalCycle[];
    budget: { used: number | null; limit: number };
    timeline: { time: string; title: string; detail: string; status: Status }[];
  };
  stages: Stage[];
  scenarios: { id: 'S01' | 'S02'; name: string; baseline: Outcome; candidate: Outcome | null }[];
  repairs: {
    id: string; title: string; explanation: string; file: string; before: string; after: string;
    diff?: string;
    fingerprints: { artifact: string; digest: string }[]; checks: Check[]; reviewStatus: string;
  }[];
  recoveries: {
    checkpoint: string; persistedAt: string; original: string; resumed: string | null;
    completed: string[]; remaining: string[]; history: { time: string; detail: string }[];
  }[];
  quality: {
    gate: Check; coveragePercent: number | null; regressions: Check[];
    lineCoveragePercent?: number | null;
    branchCoveragePercent?: number | null;
    projectKey?: string;
    repositoryReadiness?: { status: 'ready' | 'blocked'; reason: string };
    candidateReadiness?: { status: 'blocked' | 'ready'; reason: string };
    commitSha?: string;
    subscriptionCoveredUsd?: number | null;
    estimate: { amount: number; currency: string; basis: string } | null;
  } | null;
  reports: { id: string; summary: string; checks: Check[] }[];
}

export interface DashboardSource {
  readonly provenance: 'demo' | 'recorded';
  load(signal: AbortSignal): Promise<DashboardSnapshot | null>;
}
