export const UPLOAD_PROGRESS_START = 5;
export const UPLOAD_PROGRESS_END = 35;
export const PROCESSING_PROGRESS_CAP = 95;

/**
 * Maps real XHR upload byte progress (loaded / total) into the 5%–35% phase.
 */
export function computeUploadProgressPercent(
  loaded: number,
  total: number
): number {
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(loaded)) {
    return UPLOAD_PROGRESS_START;
  }
  const fraction = Math.min(1, Math.max(0, loaded / total));
  return Math.round(
    UPLOAD_PROGRESS_START +
      fraction * (UPLOAD_PROGRESS_END - UPLOAD_PROGRESS_START)
  );
}

/**
 * Smoothly advances progress during upload & AI backend processing, slowing
 * down naturally in the 90%–95% band so the UI never stalls at 100% before
 * HTTP 200 is received.
 */
export function advanceProcessingProgress(
  current: number,
  tickCount: number
): number {
  if (current < UPLOAD_PROGRESS_START) {
    return UPLOAD_PROGRESS_START;
  }
  if (current < UPLOAD_PROGRESS_END) {
    return Math.min(UPLOAD_PROGRESS_END, current + 4);
  }
  if (current < 65) {
    return Math.min(65, current + 3);
  }
  if (current < 82) {
    return Math.min(82, current + 2);
  }
  if (current < 90) {
    return current + 1;
  }
  if (current < PROCESSING_PROGRESS_CAP) {
    return tickCount % 3 === 0 ? current + 1 : current;
  }
  return PROCESSING_PROGRESS_CAP;
}
