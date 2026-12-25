export const MAX_VIDEO_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB safe ceiling matching backend

export const SUPPORTED_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-m4v',
  'video/3gpp',
  'video/mpeg'
]);

const SUPPORTED_VIDEO_EXTENSIONS = new Set([
  'mp4',
  'mov',
  'm4v',
  'webm',
  '3gp',
  '3gpp',
  'mpeg',
  'mpg'
]);

export type VideoValidationErrorReason =
  | 'too_large'
  | 'too_long'
  | 'unsupported_format';

export interface VideoValidationResult {
  valid: boolean;
  reason?: VideoValidationErrorReason;
}

/**
 * Normalizes expo-image-picker video duration (milliseconds) to whole seconds.
 */
export function normalizeVideoDurationSeconds(
  rawDurationMs?: number | null
): number {
  if (
    typeof rawDurationMs !== 'number' ||
    !Number.isFinite(rawDurationMs) ||
    rawDurationMs <= 0
  ) {
    return 0;
  }
  return Math.max(1, Math.round(rawDurationMs / 1000));
}

/**
 * Formats byte size into a compact human-readable label (e.g., "12.4 MB" or "840 KB").
 */
export function formatVideoFileSize(bytes?: number | null): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Extracts a clean display filename from fileName or URI fallback.
 */
export function resolveVideoDisplayName(
  fileName?: string | null,
  uri?: string | null,
  fallbackName = 'video.mp4'
): string {
  const cleanName = fileName?.trim();
  if (cleanName) return cleanName;

  if (uri) {
    const withoutQuery = uri.split('?')[0];
    const lastSeg = withoutQuery.split('/').pop()?.trim();
    if (lastSeg && lastSeg.includes('.')) {
      return lastSeg;
    }
  }

  return fallbackName;
}

/**
 * Resolves a valid backend-compatible video MIME type from asset metadata or filename/URI extension.
 */
export function resolveVideoMimeType(
  mimeType?: string | null,
  fileName?: string | null,
  uri?: string | null
): string | null {
  const cleanMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (SUPPORTED_VIDEO_MIME_TYPES.has(cleanMime)) {
    return cleanMime === 'video/x-m4v' ? 'video/mp4' : cleanMime;
  }

  const nameOrUri = (fileName || uri || '').split('?')[0];
  const ext = nameOrUri.includes('.')
    ? nameOrUri.split('.').pop()?.trim().toLowerCase()
    : undefined;

  if (!ext || !SUPPORTED_VIDEO_EXTENSIONS.has(ext)) {
    return null;
  }

  if (ext === 'mov') return 'video/quicktime';
  if (ext === 'webm') return 'video/webm';
  if (ext === '3gp' || ext === '3gpp') return 'video/3gpp';
  if (ext === 'mpeg' || ext === 'mpg') return 'video/mpeg';
  return 'video/mp4';
}

/**
 * Validates a selected video file against backend size, plan duration, and format ceilings.
 */
export function validateSelectedVideo(params: {
  fileSize?: number | null;
  durationSeconds?: number;
  maxDurationSeconds: number;
  mimeType?: string | null;
  fileName?: string | null;
  uri?: string | null;
}): VideoValidationResult {
  if (
    typeof params.fileSize === 'number' &&
    params.fileSize > MAX_VIDEO_UPLOAD_BYTES
  ) {
    return { valid: false, reason: 'too_large' };
  }

  if (
    typeof params.durationSeconds === 'number' &&
    params.durationSeconds > 0 &&
    params.maxDurationSeconds > 0 &&
    params.durationSeconds > params.maxDurationSeconds
  ) {
    return { valid: false, reason: 'too_long' };
  }

  const hasExplicitFormatHint = Boolean(
    params.mimeType || params.fileName || params.uri
  );
  if (hasExplicitFormatHint) {
    const resolved = resolveVideoMimeType(
      params.mimeType,
      params.fileName,
      params.uri
    );
    if (!resolved) {
      return { valid: false, reason: 'unsupported_format' };
    }
  }

  return { valid: true };
}
