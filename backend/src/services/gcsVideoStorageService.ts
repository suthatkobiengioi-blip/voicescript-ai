import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { GoogleAuth } from 'google-auth-library';

export interface ResumableUploadInitParams {
  objectPath: string;
  contentType: string;
  contentLength?: number;
  origin?: string;
}

export interface ResumableUploadInitResult {
  uploadUrl: string;
  uploadMethod: 'PUT';
  objectPath: string;
  bucket: string;
  expiresAt: string;
}

export interface VideoObjectMetadata {
  exists: boolean;
  sizeBytes: number;
  contentType: string | null;
}

export interface VideoObjectReadStream {
  stream: NodeJS.ReadableStream;
  contentLength?: number;
  contentType: string;
}

export interface VideoObjectStorage {
  isConfigured(): boolean;
  getBucketName(): string;
  buildGsUri(objectPath: string): string;
  initiateResumableUpload(
    params: ResumableUploadInitParams
  ): Promise<ResumableUploadInitResult>;
  getObjectMetadata(objectPath: string): Promise<VideoObjectMetadata>;
  downloadObjectToFile(objectPath: string, destFilePath: string): Promise<number>;
  uploadFileToObject(
    srcFilePath: string,
    objectPath: string,
    contentType: string
  ): Promise<{ sizeBytes: number; gsUri: string }>;
  openObjectReadStream(objectPath: string): Promise<VideoObjectReadStream>;
  deleteObject(objectPath: string): Promise<void>;
}

/**
 * Direct-to-GCS temporary video object storage client using Cloud Run's IAM ADC
 * (via `google-auth-library`) and GCS JSON API — zero static keys and zero
 * `signBlob` / `serviceAccountTokenCreator` self-impersonation required.
 */
export class GcsVideoStorageService implements VideoObjectStorage {
  private readonly auth: GoogleAuth;

  constructor(private readonly bucketName: string) {
    this.auth = new GoogleAuth({
      scopes: ['https://www.googleapis.com/auth/devstorage.read_write']
    });
  }

  isConfigured(): boolean {
    return this.bucketName.trim().length > 0;
  }

  getBucketName(): string {
    return this.bucketName;
  }

  buildGsUri(objectPath: string): string {
    return `gs://${this.bucketName}/${objectPath.replace(/^\/+/, '')}`;
  }

  private async getAccessToken(): Promise<string> {
    const client = await this.auth.getClient();
    const tokenRes = await client.getAccessToken();
    const token =
      typeof tokenRes === 'string' ? tokenRes : tokenRes?.token ?? '';
    if (!token) {
      throw new Error('Unable to acquire Google Cloud Storage access token.');
    }
    return token;
  }

  async initiateResumableUpload(
    params: ResumableUploadInitParams
  ): Promise<ResumableUploadInitResult> {
    if (!this.isConfigured()) {
      throw new Error('VIDEO_TEMP_BUCKET is not configured.');
    }

    const token = await this.getAccessToken();
    const cleanPath = params.objectPath.replace(/^\/+/, '');
    const initEndpoint = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(
      this.bucketName
    )}/o?uploadType=resumable&name=${encodeURIComponent(cleanPath)}`;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': params.contentType
    };
    if (
      typeof params.contentLength === 'number' &&
      Number.isFinite(params.contentLength) &&
      params.contentLength > 0
    ) {
      headers['X-Upload-Content-Length'] = String(
        Math.floor(params.contentLength)
      );
    }
    if (params.origin && params.origin.trim()) {
      headers.Origin = params.origin.trim();
    }

    const res = await fetch(initEndpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        contentType: params.contentType
      })
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(
        `GCS resumable upload init failed (HTTP ${res.status}): ${detail.slice(0, 240)}`
      );
    }

    const uploadUrl = res.headers.get('location');
    if (!uploadUrl) {
      throw new Error('GCS resumable upload init did not return a Location URL.');
    }

    // Resumable upload sessions remain valid for up to 7 days; advertise 1h client window.
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    return {
      uploadUrl,
      uploadMethod: 'PUT',
      objectPath: cleanPath,
      bucket: this.bucketName,
      expiresAt
    };
  }

  async getObjectMetadata(objectPath: string): Promise<VideoObjectMetadata> {
    if (!this.isConfigured()) {
      return { exists: false, sizeBytes: 0, contentType: null };
    }
    const token = await this.getAccessToken();
    const cleanPath = objectPath.replace(/^\/+/, '');
    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
      this.bucketName
    )}/o/${encodeURIComponent(cleanPath)}`;

    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` }
    });

    if (res.status === 404) {
      return { exists: false, sizeBytes: 0, contentType: null };
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(
        `GCS metadata lookup failed (HTTP ${res.status}): ${detail.slice(0, 240)}`
      );
    }

    const json = (await res.json()) as {
      size?: string | number;
      contentType?: string;
    };
    const sizeBytes = Number(json.size ?? 0);
    return {
      exists: true,
      sizeBytes: Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : 0,
      contentType: json.contentType ?? null
    };
  }

  async downloadObjectToFile(
    objectPath: string,
    destFilePath: string
  ): Promise<number> {
    const token = await this.getAccessToken();
    const cleanPath = objectPath.replace(/^\/+/, '');
    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
      this.bucketName
    )}/o/${encodeURIComponent(cleanPath)}?alt=media`;

    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` }
    });

    if (!res.ok || !res.body) {
      throw new Error(
        `Failed to download video from GCS (HTTP ${res.status}).`
      );
    }

    const nodeStream = Readable.fromWeb(
      res.body as unknown as WebReadableStream
    );
    await pipeline(nodeStream, fs.createWriteStream(destFilePath));
    const stat = await fsp.stat(destFilePath);
    return stat.size;
  }

  async uploadFileToObject(
    srcFilePath: string,
    objectPath: string,
    contentType: string
  ): Promise<{ sizeBytes: number; gsUri: string }> {
    const stat = await fsp.stat(srcFilePath);
    const session = await this.initiateResumableUpload({
      objectPath,
      contentType,
      contentLength: stat.size
    });

    const fileStream = fs.createReadStream(srcFilePath);
    const res = await fetch(session.uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(stat.size)
      },
      // Node 22 native fetch supports streaming Readable bodies with duplex: 'half'
      body: Readable.toWeb(fileStream) as unknown as BodyInit,
      // @ts-expect-error Node fetch duplex option for streaming uploads
      duplex: 'half'
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(
        `Failed to upload rendered video to GCS (HTTP ${res.status}): ${detail.slice(0, 240)}`
      );
    }

    return {
      sizeBytes: stat.size,
      gsUri: this.buildGsUri(objectPath)
    };
  }

  async openObjectReadStream(
    objectPath: string
  ): Promise<VideoObjectReadStream> {
    const token = await this.getAccessToken();
    const cleanPath = objectPath.replace(/^\/+/, '');
    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
      this.bucketName
    )}/o/${encodeURIComponent(cleanPath)}?alt=media`;

    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` }
    });

    if (!res.ok || !res.body) {
      throw new Error(
        `Failed to stream output video from GCS (HTTP ${res.status}).`
      );
    }

    const clHeader = res.headers.get('content-length');
    const parsedLen = clHeader ? Number(clHeader) : NaN;
    return {
      stream: Readable.fromWeb(res.body as unknown as WebReadableStream),
      contentLength:
        Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : undefined,
      contentType: res.headers.get('content-type') || 'video/mp4'
    };
  }

  async deleteObject(objectPath: string): Promise<void> {
    if (!this.isConfigured()) return;
    try {
      const token = await this.getAccessToken();
      const cleanPath = objectPath.replace(/^\/+/, '');
      const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
        this.bucketName
      )}/o/${encodeURIComponent(cleanPath)}`;
      await fetch(url, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
    } catch {
      // Best-effort cleanup; 24h GCS bucket lifecycle acts as safety net
    }
  }
}

/**
 * In-memory GCS video storage double for fast deterministic unit & integration tests.
 */
export class InMemoryVideoObjectStorage implements VideoObjectStorage {
  private readonly objects = new Map<
    string,
    { buffer: Buffer; contentType: string }
  >();

  constructor(
    private readonly bucketName = 'test-toorex-video-temp',
    private readonly configured = true
  ) {}

  isConfigured(): boolean {
    return this.configured && this.bucketName.length > 0;
  }

  getBucketName(): string {
    return this.bucketName;
  }

  buildGsUri(objectPath: string): string {
    return `gs://${this.bucketName}/${objectPath.replace(/^\/+/, '')}`;
  }

  seedObject(objectPath: string, buffer: Buffer, contentType = 'video/mp4'): void {
    this.objects.set(objectPath.replace(/^\/+/, ''), { buffer, contentType });
  }

  hasObject(objectPath: string): boolean {
    return this.objects.has(objectPath.replace(/^\/+/, ''));
  }

  async initiateResumableUpload(
    params: ResumableUploadInitParams
  ): Promise<ResumableUploadInitResult> {
    if (!this.isConfigured()) {
      throw new Error('VIDEO_TEMP_BUCKET is not configured.');
    }
    const cleanPath = params.objectPath.replace(/^\/+/, '');
    return {
      uploadUrl: `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(
        this.bucketName
      )}/o?uploadType=resumable&name=${encodeURIComponent(cleanPath)}&upload_id=mock-session`,
      uploadMethod: 'PUT',
      objectPath: cleanPath,
      bucket: this.bucketName,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString()
    };
  }

  async getObjectMetadata(objectPath: string): Promise<VideoObjectMetadata> {
    const found = this.objects.get(objectPath.replace(/^\/+/, ''));
    if (!found) {
      return { exists: false, sizeBytes: 0, contentType: null };
    }
    return {
      exists: true,
      sizeBytes: found.buffer.length,
      contentType: found.contentType
    };
  }

  async downloadObjectToFile(
    objectPath: string,
    destFilePath: string
  ): Promise<number> {
    const found = this.objects.get(objectPath.replace(/^\/+/, ''));
    if (!found) {
      throw new Error(`Mock GCS object not found: ${objectPath}`);
    }
    await fsp.writeFile(destFilePath, found.buffer);
    return found.buffer.length;
  }

  async uploadFileToObject(
    srcFilePath: string,
    objectPath: string,
    contentType: string
  ): Promise<{ sizeBytes: number; gsUri: string }> {
    const buffer = await fsp.readFile(srcFilePath);
    const cleanPath = objectPath.replace(/^\/+/, '');
    this.objects.set(cleanPath, { buffer, contentType });
    return {
      sizeBytes: buffer.length,
      gsUri: this.buildGsUri(cleanPath)
    };
  }

  async openObjectReadStream(
    objectPath: string
  ): Promise<VideoObjectReadStream> {
    const found = this.objects.get(objectPath.replace(/^\/+/, ''));
    if (!found) {
      throw new Error(`Mock GCS object not found: ${objectPath}`);
    }
    return {
      stream: Readable.from(found.buffer),
      contentLength: found.buffer.length,
      contentType: found.contentType
    };
  }

  async deleteObject(objectPath: string): Promise<void> {
    this.objects.delete(objectPath.replace(/^\/+/, ''));
  }
}
