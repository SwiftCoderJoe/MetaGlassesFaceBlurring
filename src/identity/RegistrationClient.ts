// Client for the simulated platform registration service. Only registration
// IDs, statuses, and authorization secrets are exchanged; never names or faces.
export type ReportedStatus = 'pending' | 'active' | 'revoked' | 'expired' | 'unknown';
export interface CreatedRegistration { id: string; deviceToken: string; approvalToken: string }
export interface RegistrationLookup { id: string; status: ReportedStatus; createdAt: number; approvedAt?: number }

export interface RegistrationClient {
  create(): Promise<CreatedRegistration>;
  statuses(ids: string[]): Promise<Record<string, ReportedStatus>>;
  revokeAsDevice(id: string, deviceToken: string): Promise<void>;
}

const base = () => new URL(`${import.meta.env.BASE_URL}api/registrations`, location.href).href;

async function post<T>(path: string, body: unknown = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(base() + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
  } catch { throw new Error('The registration service is unreachable.'); }
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof value.error === 'string' ? value.error : 'The registration service rejected the request.');
  return value as T;
}

export const httpRegistrationClient: RegistrationClient = {
  create: () => post<CreatedRegistration>(''),
  statuses: async ids => (await post<{ statuses: Record<string, ReportedStatus> }>('/status', { ids })).statuses,
  revokeAsDevice: async (id, deviceToken) => { await post(`/${encodeURIComponent(id)}/revoke`, { deviceToken }); },
};

// Calls made from the consent page by the person being registered.
export const consentApi = {
  lookup: (id: string, token: string) => post<RegistrationLookup>(`/${encodeURIComponent(id)}/lookup`, { token }),
  approve: (id: string, approvalToken: string, revokeToken: string) => post<{ status: ReportedStatus }>(`/${encodeURIComponent(id)}/approve`, { approvalToken, revokeToken }),
  decline: (id: string, approvalToken: string) => post<{ status: ReportedStatus }>(`/${encodeURIComponent(id)}/decline`, { approvalToken }),
  revoke: (id: string, revokeToken: string) => post<{ status: ReportedStatus }>(`/${encodeURIComponent(id)}/revoke`, { revokeToken }),
};

export function consentUrl(id: string, approvalToken: string): string {
  const url = new URL(`${import.meta.env.BASE_URL}consent.html`, location.href);
  url.hash = new URLSearchParams({ id, approve: approvalToken }).toString();
  return url.href;
}

export function revocationUrl(id: string, revokeToken: string): string {
  const url = new URL(`${import.meta.env.BASE_URL}consent.html`, location.href);
  url.hash = new URLSearchParams({ id, revoke: revokeToken }).toString();
  return url.href;
}
