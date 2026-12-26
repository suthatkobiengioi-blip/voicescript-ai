import { APP_CONFIG } from '../config/appConfig';
import {
  ApiErrorInfo,
  CreditLedgerResponse,
  CreditSnapshot,
  EmailLoginResponse,
  EmailRegisterResponse,
  EmailResendOtpResponse,
  EmailVerifyOtpResponse,
  GeneratedScriptItem,
  LegalLinks,
  OutputLanguage,
  PlanTier,
  QuotaSnapshot,
  SessionResponse,
  TotpSetupResponse,
  TotpVerifyEnrollResponse,
  TwoFactorAccountStatus,
  TwoFactorChallengeResponse,
  TwoFactorDisableResponse,
  UserAccount,
  VoiceGender,
  VoiceRegion,
  VoiceTier,
  WritingStyle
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

  async registerWithEmail(params: {
    email: string;
    password: string;
    displayName?: string;
  }): Promise<EmailRegisterResponse> {
    const res = await fetch(`${this.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: params.email,
        password: params.password,
        displayName: params.displayName
      })
    });
    return this.parseJsonOrThrow<EmailRegisterResponse>(res);
  }

  async loginWithEmail(params: {
    email: string;
    password: string;
  }): Promise<EmailLoginResponse> {
    const res = await fetch(`${this.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: params.email,
        password: params.password
      })
    });
    const result = await this.parseJsonOrThrow<EmailLoginResponse>(res);
    if (!result.verificationRequired) {
      this.token = result.token;
    }
    return result;
  }

  async sendEmailVerificationOtp(
    email: string
  ): Promise<EmailResendOtpResponse> {
    const res = await fetch(`${this.baseUrl}/api/auth/email/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    return this.parseJsonOrThrow<EmailResendOtpResponse>(res);
  }

  async verifyEmailOtp(params: {
    email: string;
    code: string;
  }): Promise<EmailVerifyOtpResponse> {
    const res = await fetch(`${this.baseUrl}/api/auth/email/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: params.email,
        code: params.code
      })
    });
    const result = await this.parseJsonOrThrow<EmailVerifyOtpResponse>(res);
    this.token = result.token;
    return result;
  }

  async getMe(): Promise<{
    user: UserAccount;
    quota: QuotaSnapshot;
    credits?: CreditSnapshot;
    twoFactor?: TwoFactorAccountStatus;
    legal: LegalLinks;
  }> {
    const res = await fetch(`${this.baseUrl}/api/me`, {
      headers: this.authHeaders()
    });
    return this.parseJsonOrThrow(res);
  }

  async getCreditsLedger(limit = 20): Promise<CreditLedgerResponse> {
    const safeLimit = Math.min(200, Math.max(1, Math.floor(limit)));
    const res = await fetch(
      `${this.baseUrl}/api/credits/ledger?limit=${safeLimit}`,
      {
        headers: this.authHeaders()
      }
    );
    return this.parseJsonOrThrow(res);
  }

  async getTwoFactorStatus(): Promise<{ twoFactor: TwoFactorAccountStatus }> {
    const res = await fetch(`${this.baseUrl}/api/auth/2fa/status`, {
      headers: this.authHeaders()
    });
    return this.parseJsonOrThrow(res);
  }

  async setupTotp2FA(): Promise<TotpSetupResponse> {
    const res = await fetch(`${this.baseUrl}/api/auth/2fa/totp/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...this.authHeaders()
      }
    });
    return this.parseJsonOrThrow(res);
  }

  async verifyEnrollTotp2FA(code: string): Promise<TotpVerifyEnrollResponse> {
    const res = await fetch(`${this.baseUrl}/api/auth/2fa/totp/verify-enroll`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...this.authHeaders()
      },
      body: JSON.stringify({ code })
    });
    return this.parseJsonOrThrow(res);
  }

  async verifyTwoFactorChallenge(
    code: string
  ): Promise<TwoFactorChallengeResponse> {
    const res = await fetch(`${this.baseUrl}/api/auth/2fa/challenge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...this.authHeaders()
      },
      body: JSON.stringify({ code })
    });
    return this.parseJsonOrThrow(res);
  }

  async disableTwoFactor(code: string): Promise<TwoFactorDisableResponse> {
    const res = await fetch(`${this.baseUrl}/api/auth/2fa/disable`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...this.authHeaders()
      },
      body: JSON.stringify({ code })
    });
    return this.parseJsonOrThrow(res);
  }

  private uploadMultipartViaXhr<T>(
    url: string,
    formData: FormData,
    onUploadProgress?: (loaded: number, total: number) => void,
    timeoutMs = 90_000
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.timeout = timeoutMs;
      xhr.setRequestHeader('Accept', 'application/json');
      if (this.token) {
        xhr.setRequestHeader('Authorization', `Bearer ${this.token}`);
      }

      if (onUploadProgress && xhr.upload) {
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable && event.total > 0) {
            onUploadProgress(event.loaded, event.total);
          }
        };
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
        reject(new Error('Network error while uploading file.'));
      };

      xhr.ontimeout = () => {
        reject(new Error('File upload timed out. Please try again.'));
      };

      xhr.send(formData);
    });
  }

  private uploadMultipartBinaryViaXhr(
    url: string,
    formData: FormData,
    onUploadProgress?: (loaded: number, total: number) => void,
    timeoutMs = 210_000
  ): Promise<{ bytes: Uint8Array; headers: Record<string, string> }> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.timeout = timeoutMs;
      xhr.responseType = 'arraybuffer';
      xhr.setRequestHeader('Accept', 'video/mp4, application/json');
      if (this.token) {
        xhr.setRequestHeader('Authorization', `Bearer ${this.token}`);
      }

      if (onUploadProgress && xhr.upload) {
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable && event.total > 0) {
            onUploadProgress(event.loaded, event.total);
          }
        };
      }

      xhr.onload = () => {
        const rawBuf = xhr.response as ArrayBuffer | null;
        const bytes = rawBuf ? new Uint8Array(rawBuf) : new Uint8Array(0);

        if (xhr.status >= 200 && xhr.status < 300) {
          const headers: Record<string, string> = {};
          const keys = [
            'X-TTS-Voice',
            'X-TTS-Cache',
            'X-TTS-Tier',
            'X-TTS-Model',
            'X-TTS-Region'
          ];
          for (const key of keys) {
            const val = xhr.getResponseHeader(key);
            if (val) headers[key] = val;
          }
          resolve({ bytes, headers });
          return;
        }

        let parsedError: { error?: ApiErrorInfo };
        try {
          const decoded =
            typeof TextDecoder !== 'undefined'
              ? new TextDecoder('utf-8').decode(bytes)
              : String.fromCharCode(...bytes);
          parsedError = decoded
            ? (JSON.parse(decoded) as { error?: ApiErrorInfo })
            : {};
        } catch {
          parsedError = {};
        }

        reject(
          new ApiClientError(xhr.status, {
            code: parsedError.error?.code || 'AI_PROCESSING_FAILED',
            message:
              parsedError.error?.message ||
              `Lỗi kết nối máy chủ (HTTP ${xhr.status}).`,
            messageEn: parsedError.error?.messageEn,
            retryAfterSeconds: parsedError.error?.retryAfterSeconds,
            details: parsedError.error?.details
          })
        );
      };

      xhr.onerror = () => {
        reject(new Error('Network error while creating voiceover video.'));
      };

      xhr.ontimeout = () => {
        reject(new Error('Video rendering timed out. Please try again.'));
      };

      xhr.send(formData);
    });
  }

  async processVoiceRecording(params: {
    audioUri?: string | null;
    durationSeconds: number;
    outputLanguage: OutputLanguage;
    writingStyle?: WritingStyle;
    demoTranscript?: string;
    onUploadProgress?: (loaded: number, total: number) => void;
  }): Promise<{
    script: GeneratedScriptItem;
    quota: QuotaSnapshot;
    credits?: CreditSnapshot;
  }> {
    const formData = new FormData();
    formData.append('outputLanguage', params.outputLanguage);
    if (params.writingStyle) {
      formData.append('writingStyle', params.writingStyle);
    }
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
        return this.uploadMultipartViaXhr(
          endpoint,
          formData,
          params.onUploadProgress
        );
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

  async processTextContent(params: {
    text: string;
    outputLanguage: OutputLanguage;
    writingStyle?: WritingStyle;
  }): Promise<{
    script: GeneratedScriptItem;
    quota: QuotaSnapshot;
    credits?: CreditSnapshot;
  }> {
    const bodyPayload: Record<string, unknown> = {
      text: params.text,
      outputLanguage: params.outputLanguage
    };
    if (params.writingStyle) {
      bodyPayload.writingStyle = params.writingStyle;
    }

    const res = await fetch(`${this.baseUrl}/api/content/process`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...this.authHeaders()
      },
      body: JSON.stringify(bodyPayload)
    });
    return this.parseJsonOrThrow(res);
  }

  async processImageContent(params: {
    imageUri: string;
    mimeType?: string | null;
    fileName?: string | null;
    outputLanguage: OutputLanguage;
    writingStyle?: WritingStyle;
    onUploadProgress?: (loaded: number, total: number) => void;
  }): Promise<{
    script: GeneratedScriptItem;
    quota: QuotaSnapshot;
    credits?: CreditSnapshot;
  }> {
    const endpoint = `${this.baseUrl}/api/content/process`;
    const formData = new FormData();
    formData.append('outputLanguage', params.outputLanguage);
    if (params.writingStyle) {
      formData.append('writingStyle', params.writingStyle);
    }

    const cleanUri = params.imageUri.trim();
    const withoutQuery = cleanUri.split('?')[0];
    const extCandidate = withoutQuery.includes('.')
      ? withoutQuery.split('.').pop()?.toLowerCase()
      : undefined;

    const rawMime = (params.mimeType || '').split(';')[0].trim().toLowerCase();
    const normalizedInputMime =
      rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;

    let resolvedMime = 'image/jpeg';
    if (
      normalizedInputMime === 'image/jpeg' ||
      normalizedInputMime === 'image/png' ||
      normalizedInputMime === 'image/webp'
    ) {
      resolvedMime = normalizedInputMime;
    } else if (extCandidate === 'png') {
      resolvedMime = 'image/png';
    } else if (extCandidate === 'webp') {
      resolvedMime = 'image/webp';
    }

    const extension =
      resolvedMime === 'image/png'
        ? 'png'
        : resolvedMime === 'image/webp'
          ? 'webp'
          : 'jpg';
    const fileName = params.fileName?.trim() || `image.${extension}`;

    // Web browsers return blob: or data: URIs from expo-image-picker
    if (cleanUri.startsWith('blob:') || cleanUri.startsWith('data:')) {
      const blobRes = await fetch(cleanUri);
      const imageBlob = await blobRes.blob();
      formData.append('image', imageBlob, fileName);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: this.authHeaders(),
        body: formData
      });
      return this.parseJsonOrThrow(res);
    }

    const normalizedUri = cleanUri.startsWith('/')
      ? `file://${cleanUri}`
      : cleanUri;

    formData.append('image', {
      uri: normalizedUri,
      name: fileName,
      type: resolvedMime
    } as unknown as Blob);

    // Must use XMLHttpRequest on Expo SDK 58 native to avoid expo/fetch
    // rejecting React Native { uri, name, type } FormData parts.
    if (typeof XMLHttpRequest !== 'undefined') {
      return this.uploadMultipartViaXhr(
        endpoint,
        formData,
        params.onUploadProgress
      );
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: this.authHeaders(),
      body: formData
    });
    return this.parseJsonOrThrow(res);
  }

  async processVideoContent(params: {
    videoUri: string;
    mimeType?: string | null;
    fileName?: string | null;
    durationSeconds?: number;
    outputLanguage: OutputLanguage;
    writingStyle?: WritingStyle;
    onUploadProgress?: (loaded: number, total: number) => void;
  }): Promise<{
    script: GeneratedScriptItem;
    quota: QuotaSnapshot;
    credits?: CreditSnapshot;
  }> {
    const endpoint = `${this.baseUrl}/api/video/process`;
    const formData = new FormData();
    formData.append('outputLanguage', params.outputLanguage);
    if (params.writingStyle) {
      formData.append('writingStyle', params.writingStyle);
    }
    if (
      typeof params.durationSeconds === 'number' &&
      params.durationSeconds > 0
    ) {
      formData.append(
        'durationSeconds',
        String(Math.max(1, Math.round(params.durationSeconds)))
      );
    }

    const cleanUri = params.videoUri.trim();
    const withoutQuery = cleanUri.split('?')[0];
    const extCandidate = withoutQuery.includes('.')
      ? withoutQuery.split('.').pop()?.toLowerCase()
      : undefined;

    const rawMime = (params.mimeType || '').split(';')[0].trim().toLowerCase();
    let resolvedMime = 'video/mp4';
    if (
      rawMime === 'video/mp4' ||
      rawMime === 'video/quicktime' ||
      rawMime === 'video/webm' ||
      rawMime === 'video/3gpp' ||
      rawMime === 'video/mpeg'
    ) {
      resolvedMime = rawMime;
    } else if (rawMime === 'video/x-m4v') {
      resolvedMime = 'video/mp4';
    } else if (extCandidate === 'mov') {
      resolvedMime = 'video/quicktime';
    } else if (extCandidate === 'webm') {
      resolvedMime = 'video/webm';
    } else if (extCandidate === '3gp' || extCandidate === '3gpp') {
      resolvedMime = 'video/3gpp';
    }

    const extension =
      resolvedMime === 'video/quicktime'
        ? 'mov'
        : resolvedMime === 'video/webm'
          ? 'webm'
          : 'mp4';
    const fileName = params.fileName?.trim() || `video.${extension}`;

    // Web browsers return blob: or data: URIs from expo-image-picker
    if (cleanUri.startsWith('blob:') || cleanUri.startsWith('data:')) {
      const blobRes = await fetch(cleanUri);
      const videoBlob = await blobRes.blob();
      formData.append('video', videoBlob, fileName);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: this.authHeaders(),
        body: formData
      });
      return this.parseJsonOrThrow(res);
    }

    const normalizedUri = cleanUri.startsWith('/')
      ? `file://${cleanUri}`
      : cleanUri;

    formData.append('video', {
      uri: normalizedUri,
      name: fileName,
      type: resolvedMime
    } as unknown as Blob);

    // Must use XMLHttpRequest on Expo SDK 58 native to stream local file:// videos
    // and report live upload progress cleanly on iOS and Android.
    if (typeof XMLHttpRequest !== 'undefined') {
      return this.uploadMultipartViaXhr(
        endpoint,
        formData,
        params.onUploadProgress,
        180_000
      );
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: this.authHeaders(),
      body: formData
    });
    return this.parseJsonOrThrow(res);
  }

  async renderVideoWithVoiceover(params: {
    videoUri: string;
    mimeType?: string | null;
    fileName?: string | null;
    scriptId?: string;
    text: string;
    language: OutputLanguage;
    voiceGender?: VoiceGender;
    voiceTier?: VoiceTier;
    voiceRegion?: VoiceRegion;
    onUploadProgress?: (loaded: number, total: number) => void;
  }): Promise<{
    videoBytes: Uint8Array;
    voiceName?: string;
    cacheStatus?: string;
  }> {
    const endpoint = `${this.baseUrl}/api/video/render-with-voiceover`;
    const formData = new FormData();
    formData.append('text', params.text);
    formData.append('language', params.language);
    formData.append('voiceGender', params.voiceGender ?? 'female');
    if (params.scriptId) {
      formData.append('scriptId', params.scriptId);
    }
    if (params.voiceTier) {
      formData.append('voiceTier', params.voiceTier);
    }
    if (params.voiceTier === 'pro' && params.voiceRegion) {
      formData.append('voiceRegion', params.voiceRegion);
    }

    const cleanUri = params.videoUri.trim();
    const withoutQuery = cleanUri.split('?')[0];
    const extCandidate = withoutQuery.includes('.')
      ? withoutQuery.split('.').pop()?.toLowerCase()
      : undefined;

    const rawMime = (params.mimeType || '').split(';')[0].trim().toLowerCase();
    let resolvedMime = 'video/mp4';
    if (
      rawMime === 'video/mp4' ||
      rawMime === 'video/quicktime' ||
      rawMime === 'video/webm' ||
      rawMime === 'video/3gpp' ||
      rawMime === 'video/mpeg'
    ) {
      resolvedMime = rawMime;
    } else if (rawMime === 'video/x-m4v') {
      resolvedMime = 'video/mp4';
    } else if (extCandidate === 'mov') {
      resolvedMime = 'video/quicktime';
    } else if (extCandidate === 'webm') {
      resolvedMime = 'video/webm';
    }

    const extension =
      resolvedMime === 'video/quicktime'
        ? 'mov'
        : resolvedMime === 'video/webm'
          ? 'webm'
          : 'mp4';
    const fileName = params.fileName?.trim() || `source.${extension}`;

    if (cleanUri.startsWith('blob:') || cleanUri.startsWith('data:')) {
      const blobRes = await fetch(cleanUri);
      const videoBlob = await blobRes.blob();
      formData.append('video', videoBlob, fileName);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Accept: 'video/mp4, application/json',
          ...this.authHeaders()
        },
        body: formData
      });
      if (!res.ok) {
        await this.parseJsonOrThrow(res);
      }
      const videoBytes = new Uint8Array(await res.arrayBuffer());
      if (videoBytes.byteLength === 0) {
        throw new Error('Empty MP4 video received from server.');
      }
      return {
        videoBytes,
        voiceName: res.headers?.get?.('X-TTS-Voice') || undefined,
        cacheStatus: res.headers?.get?.('X-TTS-Cache') || undefined
      };
    }

    const normalizedUri = cleanUri.startsWith('/')
      ? `file://${cleanUri}`
      : cleanUri;

    formData.append('video', {
      uri: normalizedUri,
      name: fileName,
      type: resolvedMime
    } as unknown as Blob);

    if (typeof XMLHttpRequest !== 'undefined') {
      const result = await this.uploadMultipartBinaryViaXhr(
        endpoint,
        formData,
        params.onUploadProgress,
        210_000
      );
      if (result.bytes.byteLength === 0) {
        throw new Error('Empty MP4 video received from server.');
      }
      return {
        videoBytes: result.bytes,
        voiceName: result.headers['X-TTS-Voice'],
        cacheStatus: result.headers['X-TTS-Cache']
      };
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Accept: 'video/mp4, application/json',
        ...this.authHeaders()
      },
      body: formData
    });
    if (!res.ok) {
      await this.parseJsonOrThrow(res);
    }
    const videoBytes = new Uint8Array(await res.arrayBuffer());
    return {
      videoBytes,
      voiceName: res.headers?.get?.('X-TTS-Voice') || undefined,
      cacheStatus: res.headers?.get?.('X-TTS-Cache') || undefined
    };
  }

  async synthesizeSpeech(params: {
    text: string;
    language: OutputLanguage;
    voiceGender?: VoiceGender;
    voiceTier?: VoiceTier;
    voiceRegion?: VoiceRegion;
  }): Promise<{
    audioBytes: Uint8Array;
    voiceName?: string;
    cacheStatus?: string;
    voiceTier?: string;
    modelUsed?: string;
    voiceRegion?: string;
  }> {
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller
      ? setTimeout(() => controller.abort(), 60_000)
      : null;

    const payload: Record<string, unknown> = {
      text: params.text,
      language: params.language,
      voiceGender: params.voiceGender ?? 'female'
    };
    if (params.voiceTier) {
      payload.voiceTier = params.voiceTier;
    }
    if (params.voiceTier === 'pro' && params.voiceRegion) {
      payload.voiceRegion = params.voiceRegion;
    }

    try {
      const res = await fetch(`${this.baseUrl}/api/tts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg, application/json',
          ...this.authHeaders()
        },
        body: JSON.stringify(payload),
        signal: controller?.signal
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: ApiErrorInfo;
        };
        throw new ApiClientError(res.status, {
          code: data.error?.code || 'TTS_SYNTHESIS_FAILED',
          message:
            data.error?.message ||
            `Không thể tải giọng đọc AI (HTTP ${res.status}).`,
          messageEn: data.error?.messageEn,
          retryAfterSeconds: data.error?.retryAfterSeconds,
          details: data.error?.details
        });
      }

      const buffer = await res.arrayBuffer();
      const audioBytes = new Uint8Array(buffer);
      if (audioBytes.byteLength === 0) {
        throw new Error('Empty MP3 audio received from TTS endpoint.');
      }

      return {
        audioBytes,
        voiceName: res.headers?.get?.('X-TTS-Voice') || undefined,
        cacheStatus: res.headers?.get?.('X-TTS-Cache') || undefined,
        voiceTier: res.headers?.get?.('X-TTS-Tier') || undefined,
        modelUsed: res.headers?.get?.('X-TTS-Model') || undefined,
        voiceRegion: res.headers?.get?.('X-TTS-Region') || undefined
      };
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  async synthesizeSpeechVideo(params: {
    text: string;
    language: OutputLanguage;
    voiceGender?: VoiceGender;
    voiceTier?: VoiceTier;
    voiceRegion?: VoiceRegion;
  }): Promise<{
    videoBytes: Uint8Array;
    voiceName?: string;
    cacheStatus?: string;
    videoCacheStatus?: string;
    voiceTier?: string;
    modelUsed?: string;
    voiceRegion?: string;
  }> {
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller
      ? setTimeout(() => controller.abort(), 90_000)
      : null;

    const payload: Record<string, unknown> = {
      text: params.text,
      language: params.language,
      voiceGender: params.voiceGender ?? 'female'
    };
    if (params.voiceTier) {
      payload.voiceTier = params.voiceTier;
    }
    if (params.voiceTier === 'pro' && params.voiceRegion) {
      payload.voiceRegion = params.voiceRegion;
    }

    try {
      const res = await fetch(`${this.baseUrl}/api/tts/video`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'video/mp4, application/json',
          ...this.authHeaders()
        },
        body: JSON.stringify(payload),
        signal: controller?.signal
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: ApiErrorInfo;
        };
        throw new ApiClientError(res.status, {
          code: data.error?.code || 'TTS_VIDEO_EXPORT_FAILED',
          message:
            data.error?.message ||
            `Không thể tạo tệp lưu vào Thư viện ảnh (HTTP ${res.status}).`,
          messageEn: data.error?.messageEn,
          retryAfterSeconds: data.error?.retryAfterSeconds,
          details: data.error?.details
        });
      }

      const buffer = await res.arrayBuffer();
      const videoBytes = new Uint8Array(buffer);
      if (videoBytes.byteLength === 0) {
        throw new Error('Empty MP4 video received from TTS video endpoint.');
      }

      return {
        videoBytes,
        voiceName: res.headers?.get?.('X-TTS-Voice') || undefined,
        cacheStatus: res.headers?.get?.('X-TTS-Cache') || undefined,
        videoCacheStatus: res.headers?.get?.('X-TTS-Video-Cache') || undefined,
        voiceTier: res.headers?.get?.('X-TTS-Tier') || undefined,
        modelUsed: res.headers?.get?.('X-TTS-Model') || undefined,
        voiceRegion: res.headers?.get?.('X-TTS-Region') || undefined
      };
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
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
  }): Promise<{
    user: UserAccount;
    quota: QuotaSnapshot;
    credits?: CreditSnapshot;
  }> {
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
