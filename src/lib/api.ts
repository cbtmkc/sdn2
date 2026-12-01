class ApiClient {
  private token: string | null = null;
  private csrfToken: string | null = null;

  setCredentials(token: string | null, csrfToken: string | null) {
    this.token = token;
    this.csrfToken = csrfToken;
  }

  getToken() {
    return this.token;
  }

  async request<T>(
    url: string,
    options: RequestInit & { extraHeaders?: Record<string, string> } = {}
  ): Promise<T> {
    const { extraHeaders, headers: customHeaders, ...restOptions } = options;
    const method = (restOptions.method || 'GET').toUpperCase();
    const headers: Record<string, string> = {
      ...(restOptions.body && !(restOptions.body instanceof FormData)
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...(customHeaders as Record<string, string> | undefined),
      ...(extraHeaders || {}),
    };

    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    if (
      this.csrfToken &&
      method !== 'GET' &&
      method !== 'HEAD' &&
      method !== 'OPTIONS'
    ) {
      headers['X-CSRF-Token'] = this.csrfToken;
    }

    const resolvedUrl = url.startsWith('/api/') ? url.slice(1) : url;
    const res = await fetch(resolvedUrl, {
      ...restOptions,
      method,
      headers,
    });

    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
      ? await res.json().catch(() => ({}))
      : {};

    if (!res.ok) {
      throw new Error(
        (data as any)?.error || `Permintaan gagal (HTTP ${res.status}).`
      );
    }

    return data as T;
  }
}

export const api = new ApiClient();

export function formatDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return '-';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatDurationSeconds(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
