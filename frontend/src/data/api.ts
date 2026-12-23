import type { DashboardSnapshot, DashboardSource } from './contracts.js';
import type { MorningReport } from './morning-report.js';

export interface ShiftSummary { id: string; status: string; startedAt: number }

async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]), cache: 'no-store' });
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json() as Promise<T>;
}

export async function loadShifts(signal: AbortSignal) {
  const { shifts } = await getJson<{ shifts: ShiftSummary[] }>('/api/shifts', signal);
  return [...shifts].sort((a, b) => b.startedAt - a.startedAt);
}

function shiftUrl(id: string) {
  return `/api/shifts/${encodeURIComponent(id)}`;
}

export function recordedSource(id: string): DashboardSource {
  return { provenance: 'recorded', load: (signal) => getJson<DashboardSnapshot>(shiftUrl(id), signal) };
}

export function reportUrl(id: string, format: 'json' | 'markdown' | 'log' = 'json') {
  return `${shiftUrl(id)}/${format === 'json' ? 'report' : `report-${format}`}`;
}

export function loadMorningReport(id: string, signal: AbortSignal) {
  return getJson<MorningReport>(reportUrl(id), signal);
}
