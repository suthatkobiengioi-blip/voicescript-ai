import { APP_CONFIG } from '../config/appConfig';
import {
  ApiErrorInfo,
  GeneratedScriptItem,
  LegalLinks,
  OutputLanguage,
  PlanTier,
  QuotaSnapshot,
  SessionResponse,
  UserAccount
} from '../types/models';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly info: ApiErrorInfo
  ) {
    super(info.message);
    this.name = 'ApiClientError';
  }
}

export class VoiceScriptApiClient {
  private baseUrl: string;
  private token: string | null = null;

  constructor(baseUrl: string = APP_CONFIG.defaultApiBaseUrl) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  setBaseUrl(url: string): void {
    this.baseUrl = url.trim().replace(/\/+$/, '');
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  setToken(token: string | null): void {
    this.token = token;
  }

  private authHeaders(): Record<string, string> {
    if (!this.token) return {};
    return { Authorization: `Bearer ${this.token}` };
  }

  private async parseJsonOrThrow<T>(response: Response): Promise<T> {
    const data = (await response.json().catch(() => ({}))) as {
      error?: ApiErrorInfo;
    };

    if (!response.ok) {
      throw new ApiClientError(response.status, {
        code: data.error?.code || 'INTERNAL_ERROR',
        message:
          data.error?.message ||
          `Lỗi kết nối máy chủ (HTTP ${response.status}).`,
        messageEn: data.error?.messageEn,
        retryAfterSeconds: data.error?.retryAfterSeconds,
        details: data.error?.details
      });
    }

    return data as T;
  }

  async signInLocal(
    email: string,
    displayName?: string
  ): Promise<SessionResponse> {
    const res = await fetch(`${this.baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, displayName })
    });
    const session = await this.parseJsonOrThrow<SessionResponse>(res);
    this.token = session.token;
    return session;
  }

  async getMe(): Promise<{
    user: UserAccount;
    quota: QuotaSnapshot;
    legal: LegalLinks;
  }> {
    const res = await fetch(`${this.baseUrl}/api/me`, {
      headers: this.authHeaders()
    });
    return this.parseJsonOrThrow(res);
  }

  async processVoiceRecording(params: {
    audioUri?: string | null;
    durationSeconds: number;
    outputLanguage: OutputLanguage;
    demoTranscript?: string;
  }): Promise<{ script: GeneratedScriptItem; quota: QuotaSnapshot }> {
    const formData = new FormData();
    formData.append('outputLanguage', params.outputLanguage);
    formData.append('durationSeconds', String(Math.max(1, Math.round(params.durationSeconds))));

    if (params.audioUri) {
      const extension = params.audioUri.split('.').pop()?.toLowerCase() || 'm4a';
      const mimeType =
        extension === 'wav'
          ? 'audio/wav'
          : extension === 'webm'
            ? 'audio/webm'
            : extension === 'mp3'
              ? 'audio/mpeg'
              : 'audio/mp4';

      formData.append('audio', {
        uri: params.audioUri,
        name: `recording.${extension}`,
        type: mimeType
      } as unknown as Blob);
    } else if (params.demoTranscript) {
      formData.append('demoTranscript', params.demoTranscript);
    }

    const res = await fetch(`${this.baseUrl}/api/voice/process`, {
      method: 'POST',
      headers: this.authHeaders(),
      body: formData
    });

    return this.parseJsonOrThrow(res);
  }

  async listHistory(): Promise<GeneratedScriptItem[]> {
    const res = await fetch(`${this.baseUrl}/api/history`, {
      headers: this.authHeaders()
    });
    const data = await this.parseJsonOrThrow<{ items: GeneratedScriptItem[] }>(
      res
    );
    return data.items;
  }

  async deleteHistoryItem(id: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/history/${id}`, {
      method: 'DELETE',
      headers: this.authHeaders()
    });
    await this.parseJsonOrThrow(res);
  }

  async syncSubscription(params: {
    provider: 'apple' | 'google' | 'revenuecat' | 'sandbox';
    plan: PlanTier;
    entitlementId?: string;
  }): Promise<{ user: UserAccount; quota: QuotaSnapshot }> {
    const res = await fetch(`${this.baseUrl}/api/subscription/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...this.authHeaders()
      },
      body: JSON.stringify(params)
    });
    return this.parseJsonOrThrow(res);
  }

  async deleteAccount(): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/account`, {
      method: 'DELETE',
      headers: this.authHeaders()
    });
    await this.parseJsonOrThrow(res);
    this.token = null;
  }
}
