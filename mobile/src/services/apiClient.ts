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

  private uploadMultipartViaXhr<T>(
    url: string,
    formData: FormData
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.timeout = 90_000;
      xhr.setRequestHeader('Accept', 'application/json');
      if (this.token) {
        xhr.setRequestHeader('Authorization', `Bearer ${this.token}`);
      }

      xhr.onload = () => {
        let data: { error?: ApiErrorInfo };
        try {
          data = xhr.responseText
            ? (JSON.parse(xhr.responseText) as { error?: ApiErrorInfo })
            : {};
        } catch {
          data = {};
        }

        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data as T);
          return;
        }

        reject(
          new ApiClientError(xhr.status, {
            code: data.error?.code || 'INTERNAL_ERROR',
            message:
              data.error?.message ||
              `Lỗi kết nối máy chủ (HTTP ${xhr.status}).`,
            messageEn: data.error?.messageEn,
            retryAfterSeconds: data.error?.retryAfterSeconds,
            details: data.error?.details
          })
        );
      };

      xhr.onerror = () => {
        reject(new Error('Network error while uploading audio recording.'));
      };

      xhr.ontimeout = () => {
        reject(new Error('Audio upload timed out. Please try again.'));
      };

      xhr.send(formData);
    });
  }

  async processVoiceRecording(params: {
    audioUri?: string | null;
    durationSeconds: number;
    outputLanguage: OutputLanguage;
    demoTranscript?: string;
  }): Promise<{ script: GeneratedScriptItem; quota: QuotaSnapshot }> {
    const formData = new FormData();
    formData.append('outputLanguage', params.outputLanguage);
    formData.append(
      'durationSeconds',
      String(Math.max(1, Math.round(params.durationSeconds)))
    );

    const endpoint = `${this.baseUrl}/api/voice/process`;

    if (params.audioUri) {
      const cleanUri = params.audioUri.trim();
      const withoutQuery = cleanUri.split('?')[0];
      const extCandidate = withoutQuery.includes('.')
        ? withoutQuery.split('.').pop()?.toLowerCase()
        : undefined;
      const extension =
        extCandidate && /^[a-z0-9]{2,5}$/.test(extCandidate)
          ? extCandidate
          : 'm4a';
      const mimeType =
        extension === 'wav'
          ? 'audio/wav'
          : extension === 'webm'
            ? 'audio/webm'
            : extension === 'mp3'
              ? 'audio/mpeg'
              : 'audio/mp4';

      // Web MediaRecorder returns blob: URLs; fetch as a real Blob for standard fetch()
      if (cleanUri.startsWith('blob:')) {
        const blobRes = await fetch(cleanUri);
        const audioBlob = await blobRes.blob();
        formData.append('audio', audioBlob, `recording.${extension}`);
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: this.authHeaders(),
          body: formData
        });
        return this.parseJsonOrThrow(res);
      }

      const normalizedUri =
        cleanUri.startsWith('/') ? `file://${cleanUri}` : cleanUri;

      formData.append('audio', {
        uri: normalizedUri,
        name: `recording.${extension}`,
        type: mimeType
      } as unknown as Blob);

      // Expo SDK 58 replaces global fetch with expo/fetch, which rejects React Native
      // FormData { uri, name, type } parts. XMLHttpRequest routes through RCTNetworking
      // and natively streams local file:// recordings on iOS and Android (including Expo Go).
      if (typeof XMLHttpRequest !== 'undefined') {
        return this.uploadMultipartViaXhr(endpoint, formData);
      }
    } else if (params.demoTranscript) {
      formData.append('demoTranscript', params.demoTranscript);
    }

    const res = await fetch(endpoint, {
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
