/**
 * CODE Rx — PHANTOM Storage Management Centre client (M14).
 *
 * Every call rides the existing member bearer token; PHANTOM authority is
 * re-checked on the server for each one, so this file being importable proves
 * nothing about permission.
 */

import { API_BASE } from './cloudflare';

export interface ProviderCapabilities {
  provider: 'r2';
  binding: string;
  list: boolean;
  metadata: boolean;
  delete: boolean;
  usage: 'computed-from-registry';
  capacity: 'unsupported';
  archive: 'quarantine-flag';
  restore: boolean;
  expansion: 'external-action-required';
  multiProvider: boolean;
  notes: string[];
}

export interface StorageOverview {
  provider: ProviderCapabilities;
  capacity: {
    platformAllocationBytes: number;
    reservedBytes: number;
    usableAllocationBytes: number;
    providerReportedBytes: number | null;
    providerReportedAt: string | null;
    capacityUnavailable: boolean;
  };
  usage: {
    totalBytes: number;
    objectCount: number;
    quarantinedCount: number;
    pendingCount: number;
    failedCount: number;
    unclassifiedCount: number;
    percentOfAllocation: number;
  };
  creators: { total: number; overQuota: number; suspended: number };
  games: { withMedia: number };
  byCategory: Array<{ category: string; bytes: number; objects: number }>;
  byFeature: Array<{ feature: string; bytes: number; objects: number }>;
  largest: Array<{ id: number; key: string; size: number; creatorUserId: number | null; uploadedAt: string }>;
  oldest: Array<{ id: number; key: string; size: number; uploadedAt: string }>;
  cleanup: { candidates: number; recoverableBytes: number; lastRunAt: string | null; failures: number };
  alerts: Array<{ id: number; kind: string; severity: string; message: string; createdAt: string }>;
  recentActivity: Array<{ id: number; action: string; actor: string; target: string | null; at: string; status: string }>;
  activityWindow: { measuredSince: string | null };
  growth: Array<{ day: string; bytes: number }>;
}

export interface StorageSettings {
  version: number;
  platformAllocationBytes: number;
  reservedBytes: number;
  defaultQuotaBytes: number;
  maxFileBytes: number;
  policy: {
    minAgeDays: number;
    maxEligibleSizeBytes: number;
    categories: string[];
    creators: number[];
    games: number[];
    quarantineRetentionDays: number;
    frequencyHours: number;
    maxVolumePerRunBytes: number;
    requiresApproval: boolean;
    cleanupBeforeUpload: boolean;
  };
  toggles: Record<string, boolean>;
  updatedAt: string | null;
  updatedBy: string;
}

export interface CreatorRow {
  creatorUserId: number;
  name: string | null;
  email: string | null;
  objects: number;
  bytes: number;
  quotaBytes: number;
  remainingBytes: number;
  percent: number;
  overQuota: boolean;
  suspended: boolean;
  tier: string;
  games: number;
  lastUploadAt: string | null;
  unclassified: number;
}

export interface FileRow {
  id: number;
  key: string;
  feature: string;
  category: string;
  creatorUserId: number | null;
  creatorName: string | null;
  gameId: number | null;
  gameTitle: string | null;
  mime: string;
  size: number;
  status: string;
  refStatus: string;
  ownerStatus: string;
  uploadedAt: string;
  quarantineEligible: boolean;
}

export interface CleanupCandidate {
  id: number;
  key: string;
  sizeBytes: number;
  creatorUserId: number | null;
  gameId: number | null;
  category: string;
  feature: string;
  reason: string;
  eligible: boolean;
  protection: string | null;
  uploadedAt: string;
  ageDays: number;
}

export interface CleanupRun {
  id: number;
  mode: string;
  status: string;
  candidates: number;
  bytes: number;
  executed: number;
  archived: number;
  failed: number;
  actor_label: string;
  created_at: string;
  completed_at: string | null;
  detail_json: string;
}

export interface StorageAlert {
  id: number;
  kind: string;
  severity: 'info' | 'warning' | 'critical';
  message: string;
  target: string | null;
  count: number;
  first_seen_at: string;
  last_seen_at: string;
  acknowledged_at: string | null;
}

export interface ResourceRow {
  id: number;
  label: string;
  provider: string;
  bindingLabel: string;
  bucketName: string;
  status: string;
  physicalBytes: number | null;
  physicalReportedAt: string | null;
  notes: string | null;
  usable: boolean;
  objects: number;
  bytes: number;
}

export class StorageError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'StorageError';
    this.status = status;
  }
}

const request = async <T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> => {
  const { getToken } = await import('./cloudflare');
  const token = await getToken();
  const headers = new Headers({ Accept: 'application/json' });
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch (failure: any) {
    if (failure?.name === 'AbortError') throw new StorageError('The storage service took too long to answer.', 0);
    throw new StorageError('We could not reach the storage service.', 0);
  } finally {
    clearTimeout(timer);
  }
  let json: any = null;
  try { json = await response.json(); } catch { /* non-JSON */ }
  if (!response.ok) throw new StorageError(json?.error || 'The request could not be completed.', response.status);
  return (json?.data !== undefined ? json.data : json) as T;
};

export const storage = {
  overview: () => request<StorageOverview>('/api/phantom/storage/overview'),
  capabilities: () => request<{ provider: ProviderCapabilities; resources: ResourceRow[] }>('/api/phantom/storage/capabilities'),
  resources: () => request<{ provider: ProviderCapabilities; resources: ResourceRow[]; unsupported: string[]; expansionRequires: string }>('/api/phantom/storage/resources'),
  settings: () => request<{ settings: StorageSettings; version: number; updatedAt: string | null; updatedBy: string }>('/api/phantom/storage/settings'),
  saveSettings: (body: Record<string, unknown>) =>
    request<{ settings: StorageSettings }>('/api/phantom/storage/settings', { method: 'PATCH', body }),
  creators: () => request<{ creators: CreatorRow[]; defaultQuotaBytes: number; unclassifiedNote: string }>('/api/phantom/storage/creators'),
  creator: (userId: number) => request<{ profile: CreatorRow | null; usage: any; files: FileRow[]; history: any[] }>(`/api/phantom/storage/creators/${userId}`),
  setQuota: (userId: number, body: { quotaBytes?: number; suspended?: boolean; tier?: string; reason?: string; resetToDefault?: boolean }) =>
    request<{ usage: any; before: any; deletedFiles: number; note: string }>(`/api/phantom/storage/quotas/${userId}`, { method: 'PATCH', body }),
  files: (query: Record<string, string | number | undefined>) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    return request<{ files: FileRow[]; count: number }>(`/api/phantom/storage/files?${params.toString()}`);
  },
  quarantine: (id: number, reason?: string) =>
    request<{ quarantined: boolean; id: number }>(`/api/phantom/storage/files/${id}/quarantine`, { method: 'POST', body: { reason } }),
  restore: (id: number) => request<{ restored: boolean }>(`/api/phantom/storage/files/${id}/restore`, { method: 'POST', body: {} }),
  candidates: (body: Record<string, unknown>) =>
    request<{ candidates: CleanupCandidate[]; eligible: number; protected: number; recoverableBytes: number; policy: StorageSettings['policy'] }>(
      '/api/phantom/storage/cleanup/candidates',
      { method: 'POST', body },
    ),
  previewCleanup: (body: Record<string, unknown>) =>
    request<{ run: { id: number; status: string; candidates: number; bytes: number }; items: CleanupCandidate[]; requiresApproval: boolean }>(
      '/api/phantom/storage/cleanup/preview',
      { method: 'POST', body },
    ),
  cleanupRuns: () => request<{ runs: CleanupRun[] }>('/api/phantom/storage/cleanup/runs'),
  cleanupRun: (id: number) => request<{ run: CleanupRun; items: any[] }>(`/api/phantom/storage/cleanup/runs/${id}`),
  executeCleanup: (id: number, body: { confirmRunId: number; reason?: string }) =>
    request<{ run: any; protectedAction: string }>(`/api/phantom/storage/cleanup/runs/${id}/execute`, { method: 'POST', body }),
  alerts: () => request<{ alerts: StorageAlert[] }>('/api/phantom/storage/alerts'),
  acknowledgeAlert: (id: number) => request<{ acknowledged: boolean }>(`/api/phantom/storage/alerts/${id}/acknowledge`, { method: 'POST', body: {} }),
  evaluateAlerts: () => request<{ raised: string[]; alertsEnabled: boolean }>('/api/phantom/storage/alerts/evaluate', { method: 'POST', body: {} }),
  analytics: () => request<{
    snapshots: Array<{ id: number; captured_at: string; total_bytes: number; object_count: number; creator_count: number }>;
    trustworthyFrom: string | null;
    historyNote: string;
    current: { totalBytes: number; objectCount: number; byCategory: any[]; byFeature: any[] };
    unsupported: string[];
  }>('/api/phantom/storage/analytics'),
  snapshot: () => request<{ captured: boolean; at: string }>('/api/phantom/storage/analytics/snapshot', { method: 'POST', body: {} }),
  audit: (query: Record<string, string | number | undefined>) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    return request<{ audit: any[]; immutable: boolean }>(`/api/phantom/storage/audit?${params.toString()}`);
  },
  reconcile: () => request<{
    checkedAt: string;
    registryObjects: number;
    bucketListed: number;
    missingFromBucket: Array<{ id: number; key: string }>;
    inBucketNotRegistered: string[];
    listTruncated: boolean;
  }>('/api/phantom/storage/reconcile', { method: 'POST', body: {} }),
};

/** Bytes as a person reads them. Never rounds a real number up to a promise. */
export const bytesLabel = (value: number | null | undefined): string => {
  if (value === null || value === undefined) return 'Unavailable';
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return 'Unavailable';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const scaled = bytes / Math.pow(1024, exponent);
  return `${scaled >= 100 || exponent === 0 ? Math.round(scaled) : scaled.toFixed(1)} ${units[exponent]}`;
};
