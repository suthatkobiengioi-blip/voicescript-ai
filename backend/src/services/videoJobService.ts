import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  ALLOWED_VIDEO_MIME_TYPES,
  AppConfig,
  getPlanVideoUploadLimits,
  MAX_LONG_VIDEO_TTS_CHARS,
  UNLIMITED_MAX_DURATION_SECONDS
} from '../config/env';
import { StorageRepository } from '../storage/storageRepository';
import {
  ApiErrorCode,
  CreditSnapshot,
  DEFAULT_WRITING_STYLE,
  GeneratedScriptItem,
  OutputLanguage,
  QuotaSnapshot,
  UserAccount,
  VideoJobRecord,
  WritingStyle
} from '../types/domain';
import { CreditService } from './creditService';
import { GeminiGenerator } from './geminiService';
import {
  VideoObjectReadStream,
  VideoObjectStorage
} from './gcsVideoStorageService';
import { QuotaError, QuotaService } from './quotaService';
import {
  normalizeTtsText,
  TtsGenerator,
  TtsVoiceGender,
  TtsVoiceRegion,
  TtsVoiceTier
} from './ttsService';
import { probeVideoDurationFromFile } from './videoDurationService';
import { VideoVoiceoverRenderer } from './videoVoiceoverService';

export const DEFAULT_STALE_PROCESSING_TIMEOUT_MS = 6 * 60 * 1000; // 6 minutes without heartbeat

export class VideoJobError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: ApiErrorCode,
    public readonly messageVi: string,
    public readonly messageEn: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(messageEn);
    this.name = 'VideoJobError';
  }
}

export interface InitDirectVideoUploadInput {
  fileName: string;
  mimeType?: string;
  fileSizeBytes: number;
  durationSeconds?: number;
}

export interface InitDirectVideoUploadResult {
  uploadUrl: string;
  uploadMethod: 'PUT';
  objectPath: string;
  bucket: string;
  contentType: string;
  maxFileBytes: number;
  maxFileMb: number;
  maxDurationSeconds: number;
  expiresAt: string;
}

export interface CreateVideoScriptJobInput {
  objectPath: string;
  fileName?: string;
  mimeType?: string;
  outputLanguage: OutputLanguage;
  writingStyle?: WritingStyle;
  durationSeconds?: number;
}

export interface CreateVideoVoiceoverJobInput {
  objectPath: string;
  fileName?: string;
  mimeType?: string;
  scriptId?: string;
  text: string;
  outputLanguage: OutputLanguage;
  voiceGender?: TtsVoiceGender;
  voiceTier?: TtsVoiceTier;
  voiceRegion?: TtsVoiceRegion;
  durationSeconds?: number;
}

const EXT_TO_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.webm': 'video/webm',
  '.3gp': 'video/3gpp',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg'
};

const MIME_TO_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/x-m4v': '.m4v',
  'video/webm': '.webm',
  'video/3gpp': '.3gp',
  'video/mpeg': '.mpeg'
};

export function normalizeAndValidateVideoMime(
  rawMime?: string | null,
  fileName?: string | null
): string | null {
  const cleaned = (rawMime || '').split(';')[0].trim().toLowerCase();
  if (cleaned === 'video/m4v') return 'video/x-m4v';
  if (cleaned && ALLOWED_VIDEO_MIME_TYPES.has(cleaned)) {
    return cleaned;
  }

  if (fileName) {
    const ext = path.extname(fileName.trim().toLowerCase());
    const inferred = EXT_TO_MIME[ext];
    if (
      inferred &&
      (!cleaned || cleaned === 'application/octet-stream') &&
      ALLOWED_VIDEO_MIME_TYPES.has(inferred)
    ) {
      return inferred;
    }
  }
  return null;
}

function sanitizeFileName(raw?: string): string {
  const base = path.basename((raw || 'video.mp4').trim());
  const safe = base.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120);
  return safe || 'video.mp4';
}

export class VideoJobService {
  private readonly staleProcessingTimeoutMs: number;

  constructor(
    private readonly config: AppConfig,
    private readonly storage: StorageRepository,
    private readonly videoStorage: VideoObjectStorage,
    private readonly quotaService: QuotaService,
    private readonly creditService: CreditService,
    private readonly geminiService: GeminiGenerator,
    private readonly ttsService: TtsGenerator,
    private readonly videoVoiceoverService: VideoVoiceoverRenderer,
    private readonly nowFn: () => Date = () => new Date(),
    staleProcessingTimeoutMs: number = DEFAULT_STALE_PROCESSING_TIMEOUT_MS
  ) {
    this.staleProcessingTimeoutMs = Math.max(1000, staleProcessingTimeoutMs);
  }

  private logStage(
    job: Pick<VideoJobRecord, 'id' | 'jobType'>,
    stage: string,
    extra: Record<string, unknown> = {}
  ): void {
    console.info(
      JSON.stringify({
        tag: 'video_job',
        jobId: job.id,
        jobType: job.jobType,
        stage,
        ...extra
      })
    );
  }

  isDirectUploadEnabled(): boolean {
    return this.videoStorage.isConfigured();
  }

  private assertStorageReady(): void {
    if (!this.videoStorage.isConfigured()) {
      throw new VideoJobError(
        503,
        'STORAGE_UNAVAILABLE',
        'Tính năng tải video dài trực tiếp lên đám mây hiện chưa được bật trên máy chủ.',
        'Direct cloud video upload is not configured on this server.'
      );
    }
  }

  private validateUserObjectPath(uid: string, objectPath: string): string {
    const trimmed = (objectPath || '').trim().replace(/^\/+/, '');
    if (!trimmed || trimmed.includes('..') || trimmed.includes('\\')) {
      throw new VideoJobError(
        400,
        'INVALID_INPUT',
        'Đường dẫn tệp video không hợp lệ.',
        'Invalid video object path.'
      );
    }
    const expectedPrefix = `uploads/${uid}/`;
    if (!trimmed.startsWith(expectedPrefix)) {
      if (trimmed.startsWith('uploads/')) {
        throw new VideoJobError(
          403,
          'FORBIDDEN',
          'Bạn không có quyền truy cập tệp video của tài khoản khác.',
          'You do not have permission to access another user video object.'
        );
      }
      throw new VideoJobError(
        400,
        'INVALID_INPUT',
        'Đường dẫn tệp video không nằm trong không gian tải lên hợp lệ.',
        'Video object path must be inside your upload prefix.'
      );
    }
    return trimmed;
  }

  async initDirectUpload(
    user: UserAccount,
    input: InitDirectVideoUploadInput,
    origin?: string
  ): Promise<InitDirectVideoUploadResult> {
    this.assertStorageReady();

    const effectivePlan = this.quotaService.resolveEffectivePlan(user);
    const limits = getPlanVideoUploadLimits(effectivePlan, true);
    const safeName = sanitizeFileName(input.fileName);

    const normalizedMime = normalizeAndValidateVideoMime(
      input.mimeType,
      safeName
    );
    if (!normalizedMime) {
      throw new VideoJobError(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        'Định dạng video chưa được hỗ trợ. Vui lòng chọn tệp MP4, MOV, M4V hoặc WebM.',
        'Unsupported video format. Please upload MP4, MOV, M4V, or WebM.',
        { allowedMimeTypes: limits.allowedMimeTypes }
      );
    }

    if (
      !Number.isFinite(input.fileSizeBytes) ||
      input.fileSizeBytes <= 0
    ) {
      throw new VideoJobError(
        400,
        'INVALID_INPUT',
        'Dung lượng tệp video không hợp lệ.',
        'Invalid video file size.'
      );
    }

    if (input.fileSizeBytes > limits.maxFileBytes) {
      throw new VideoJobError(
        413,
        'FILE_TOO_LARGE',
        effectivePlan === 'free'
          ? `Gói Miễn phí hỗ trợ tải video tối đa ${limits.maxFileMb} MB. Hãy nâng cấp gói Pro để tải video tới 250 MB.`
          : `Tệp video vượt quá giới hạn ${limits.maxFileMb} MB của gói hiện tại. Vui lòng nén hoặc cắt ngắn video.`,
        effectivePlan === 'free'
          ? `Free plan supports videos up to ${limits.maxFileMb} MB. Upgrade to Pro for uploads up to 250 MB.`
          : `Video file exceeds your plan limit of ${limits.maxFileMb} MB. Please trim or compress the video.`,
        {
          plan: effectivePlan,
          fileSizeBytes: input.fileSizeBytes,
          maxFileBytes: limits.maxFileBytes,
          maxFileMb: limits.maxFileMb,
          upgradeRequired: effectivePlan === 'free'
        }
      );
    }

    if (
      typeof input.durationSeconds === 'number' &&
      Number.isFinite(input.durationSeconds) &&
      input.durationSeconds > 0
    ) {
      this.quotaService.validateDuration(effectivePlan, input.durationSeconds);
    }

    const ext = MIME_TO_EXT[normalizedMime] || '.mp4';
    const token = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    const objectPath = `uploads/${user.uid}/${Date.now()}_${token}${ext}`;

    const session = await this.videoStorage.initiateResumableUpload({
      objectPath,
      contentType: normalizedMime,
      contentLength: Math.floor(input.fileSizeBytes),
      origin
    });

    return {
      uploadUrl: session.uploadUrl,
      uploadMethod: session.uploadMethod,
      objectPath: session.objectPath,
      bucket: session.bucket,
      contentType: normalizedMime,
      maxFileBytes: limits.maxFileBytes,
      maxFileMb: limits.maxFileMb,
      maxDurationSeconds: limits.maxDurationSeconds,
      expiresAt: session.expiresAt
    };
  }

  async createScriptJob(
    user: UserAccount,
    input: CreateVideoScriptJobInput
  ): Promise<{
    job: VideoJobRecord;
    credits: CreditSnapshot;
    quota: QuotaSnapshot & {
      creditBalance: number;
      creditMonthlyAllowance: number;
    };
  }> {
    this.assertStorageReady();

    const objectPath = this.validateUserObjectPath(user.uid, input.objectPath);
    const effectivePlan = this.quotaService.resolveEffectivePlan(user);
    const limits = getPlanVideoUploadLimits(effectivePlan, true);
    const safeFileName = sanitizeFileName(
      input.fileName || path.basename(objectPath)
    );

    const meta = await this.videoStorage.getObjectMetadata(objectPath);
    if (!meta.exists || meta.sizeBytes <= 0) {
      throw new VideoJobError(
        400,
        'INVALID_INPUT',
        'Không tìm thấy tệp video đã tải lên trên đám mây. Vui lòng tải lên lại.',
        'Uploaded video object was not found in cloud storage. Please upload again.'
      );
    }

    if (meta.sizeBytes > limits.maxFileBytes) {
      throw new VideoJobError(
        413,
        'FILE_TOO_LARGE',
        `Tệp video vượt quá giới hạn ${limits.maxFileMb} MB của gói hiện tại.`,
        `Uploaded video exceeds your plan limit of ${limits.maxFileMb} MB.`,
        {
          plan: effectivePlan,
          fileSizeBytes: meta.sizeBytes,
          maxFileBytes: limits.maxFileBytes,
          maxFileMb: limits.maxFileMb,
          upgradeRequired: effectivePlan === 'free'
        }
      );
    }

    const normalizedMime = normalizeAndValidateVideoMime(
      meta.contentType || input.mimeType,
      safeFileName
    );
    if (!normalizedMime) {
      throw new VideoJobError(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        'Định dạng video chưa được hỗ trợ. Vui lòng dùng MP4, MOV, M4V hoặc WebM.',
        'Unsupported video format. Please upload MP4, MOV, M4V, or WebM.'
      );
    }

    const durationSeconds =
      typeof input.durationSeconds === 'number' &&
      Number.isFinite(input.durationSeconds) &&
      input.durationSeconds > 0
        ? Math.round(input.durationSeconds)
        : undefined;

    if (durationSeconds) {
      this.quotaService.validateDuration(effectivePlan, durationSeconds);
    }

    const writingStyle: WritingStyle =
      input.writingStyle ?? DEFAULT_WRITING_STYLE;

    const creditCharge = await this.creditService.chargeCredits(
      user,
      'video_script',
      {
        durationSeconds,
        inputBytes: meta.sizeBytes,
        metadata: {
          outputLanguage: input.outputLanguage,
          writingStyle,
          asyncJob: true,
          objectPath
        }
      }
    );

    let reservation: { monthKey: string; snapshot: QuotaSnapshot };
    try {
      reservation = await this.quotaService.reserveContentQuota(user);
    } catch (err) {
      if (creditCharge.amount > 0) {
        await this.creditService.refundCredits(
          user,
          creditCharge.amount,
          'video_script',
          { reason: 'QUOTA_RESERVATION_FAILED' },
          creditCharge.estimatedCostUsd
        );
      }
      throw err;
    }

    const nowIso = this.nowFn().toISOString();
    const job: VideoJobRecord = {
      id: `vjob_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      uid: user.uid,
      email: user.email,
      jobType: 'script',
      status: 'queued',
      stage: 'queued',
      progressPercent: 10,
      objectPath,
      fileName: safeFileName,
      mimeType: normalizedMime,
      fileSizeBytes: meta.sizeBytes,
      ...(durationSeconds ? { durationSeconds } : {}),
      outputLanguage: input.outputLanguage,
      writingStyle,
      chargedCredits: creditCharge.amount,
      chargedCostUsd: creditCharge.estimatedCostUsd,
      reservedMonthKey: reservation.monthKey,
      creditRefunded: false,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    await this.storage.saveVideoJob(job);

    return {
      job,
      credits: creditCharge.snapshot,
      quota: {
        ...reservation.snapshot,
        creditBalance: creditCharge.snapshot.balance,
        creditMonthlyAllowance: creditCharge.snapshot.monthlyAllowance
      }
    };
  }

  async createVoiceoverJob(
    user: UserAccount,
    input: CreateVideoVoiceoverJobInput
  ): Promise<{
    job: VideoJobRecord;
    credits: CreditSnapshot;
  }> {
    this.assertStorageReady();

    const objectPath = this.validateUserObjectPath(user.uid, input.objectPath);
    const effectivePlan = this.quotaService.resolveEffectivePlan(user);
    const limits = getPlanVideoUploadLimits(effectivePlan, true);
    const safeFileName = sanitizeFileName(
      input.fileName || path.basename(objectPath)
    );

    const normalizedText = normalizeTtsText(input.text || '');
    if (!normalizedText) {
      throw new VideoJobError(
        400,
        'INVALID_INPUT',
        'Vui lòng nhập nội dung kịch bản để lồng tiếng video.',
        'Please provide script text for AI voiceover.'
      );
    }
    if (normalizedText.length > MAX_LONG_VIDEO_TTS_CHARS) {
      throw new VideoJobError(
        400,
        'INVALID_INPUT',
        `Nội dung lời đọc cho video dài tối đa ${MAX_LONG_VIDEO_TTS_CHARS.toLocaleString('en-US')} ký tự.`,
        `Voiceover script exceeds the ${MAX_LONG_VIDEO_TTS_CHARS.toLocaleString('en-US')}-character ceiling for long videos.`
      );
    }

    const voiceTier: TtsVoiceTier =
      input.voiceTier === 'pro' ? 'pro' : 'standard';
    if (voiceTier === 'pro' && effectivePlan === 'free') {
      throw new VideoJobError(
        403,
        'FORBIDDEN',
        'Giọng đọc AI Cao cấp (Pro) chỉ dành cho tài khoản Pro. Hãy nâng cấp gói Pro để mở khóa.',
        'Pro AI Voices are available for Pro subscribers only. Upgrade to Pro to unlock.',
        { upgradeRequired: true }
      );
    }

    const meta = await this.videoStorage.getObjectMetadata(objectPath);
    if (!meta.exists || meta.sizeBytes <= 0) {
      throw new VideoJobError(
        400,
        'INVALID_INPUT',
        'Không tìm thấy tệp video gốc trên đám mây (có thể đã hết hạn 24 giờ). Vui lòng tải lại video.',
        'Source video object was not found in cloud storage (it may have expired after 24 hours). Please upload again.'
      );
    }

    if (meta.sizeBytes > limits.maxFileBytes) {
      throw new VideoJobError(
        413,
        'FILE_TOO_LARGE',
        `Tệp video vượt quá giới hạn ${limits.maxFileMb} MB của gói hiện tại.`,
        `Uploaded video exceeds your plan limit of ${limits.maxFileMb} MB.`,
        {
          plan: effectivePlan,
          fileSizeBytes: meta.sizeBytes,
          maxFileBytes: limits.maxFileBytes,
          maxFileMb: limits.maxFileMb,
          upgradeRequired: effectivePlan === 'free'
        }
      );
    }

    const normalizedMime = normalizeAndValidateVideoMime(
      meta.contentType || input.mimeType,
      safeFileName
    );
    if (!normalizedMime) {
      throw new VideoJobError(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        'Định dạng video chưa được hỗ trợ. Vui lòng dùng MP4, MOV, M4V hoặc WebM.',
        'Unsupported video format. Please upload MP4, MOV, M4V, or WebM.'
      );
    }

    const durationSeconds =
      typeof input.durationSeconds === 'number' &&
      Number.isFinite(input.durationSeconds) &&
      input.durationSeconds > 0
        ? Math.round(input.durationSeconds)
        : undefined;

    const voiceGender: 'female' | 'male' =
      input.voiceGender === 'male' ? 'male' : 'female';
    const voiceRegion: TtsVoiceRegion =
      input.voiceRegion === 'north' ? 'north' : 'south';

    const creditCharge = await this.creditService.chargeCredits(
      user,
      'dubbed_video',
      {
        durationSeconds,
        inputBytes: meta.sizeBytes,
        metadata: {
          outputLanguage: input.outputLanguage,
          voiceGender,
          voiceTier,
          voiceRegion,
          asyncJob: true,
          objectPath
        }
      }
    );

    const nowIso = this.nowFn().toISOString();
    const job: VideoJobRecord = {
      id: `vjob_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      uid: user.uid,
      email: user.email,
      jobType: 'voiceover',
      status: 'queued',
      stage: 'queued',
      progressPercent: 10,
      objectPath,
      fileName: safeFileName,
      mimeType: normalizedMime,
      fileSizeBytes: meta.sizeBytes,
      ...(durationSeconds ? { durationSeconds } : {}),
      outputLanguage: input.outputLanguage,
      ...(input.scriptId ? { scriptId: input.scriptId } : {}),
      voiceText: normalizedText,
      voiceGender,
      voiceTier,
      voiceRegion,
      chargedCredits: creditCharge.amount,
      chargedCostUsd: creditCharge.estimatedCostUsd,
      creditRefunded: false,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    await this.storage.saveVideoJob(job);

    return {
      job,
      credits: creditCharge.snapshot
    };
  }

  /**
   * Atomically transitions a non-terminal job to `failed` and refunds credits ONCE
   * (guarded by `failVideoJobIfNotTerminal` so worker errors and watchdog timeouts
   * can NEVER double-refund credits).
   */
  private async failJobAtomicallyAndRefund(
    job: VideoJobRecord,
    user: UserAccount,
    errorInfo: {
      code: string;
      messageVi: string;
      messageEn: string;
    }
  ): Promise<VideoJobRecord> {
    const failIso = this.nowFn().toISOString();
    const { transitioned, job: transitionedJob } =
      await this.storage.failVideoJobIfNotTerminal(job.id, user.uid, {
        progressPercent: job.progressPercent,
        errorCode: errorInfo.code,
        errorMessageVi: errorInfo.messageVi,
        errorMessageEn: errorInfo.messageEn,
        completedAt: failIso,
        updatedAt: failIso
      });

    if (!transitioned) {
      return transitionedJob ?? job;
    }

    const creditAction =
      job.jobType === 'voiceover' ? 'dubbed_video' : 'video_script';
    let refunded = false;
    if (job.chargedCredits > 0 && !job.creditRefunded) {
      try {
        await this.creditService.refundCredits(
          user,
          job.chargedCredits,
          creditAction,
          { reason: errorInfo.code, jobId: job.id },
          job.chargedCostUsd
        );
        refunded = true;
      } catch (refundErr) {
        console.error(
          `[Toorex Backend] Credit refund error for VideoJob ${job.id}:`,
          refundErr
        );
      }
    }

    if (job.reservedMonthKey) {
      await this.quotaService
        .releaseQuota(user.uid, job.reservedMonthKey)
        .catch(() => {});
    }

    const finalJob =
      (await this.storage.updateVideoJob(job.id, {
        creditRefunded: refunded,
        updatedAt: this.nowFn().toISOString()
      })) ?? {
        ...(transitionedJob ?? job),
        status: 'failed' as const,
        stage: 'failed' as const,
        creditRefunded: refunded,
        errorCode: errorInfo.code,
        errorMessageVi: errorInfo.messageVi,
        errorMessageEn: errorInfo.messageEn
      };

    this.logStage(job, 'failed', {
      errorCode: errorInfo.code,
      creditRefunded: refunded,
      chargedCredits: job.chargedCredits
    });

    return finalJob;
  }

  async getJobForUser(
    jobId: string,
    uid: string,
    userForWatchdog?: UserAccount
  ): Promise<VideoJobRecord> {
    const job = await this.storage.getVideoJob(jobId);
    if (!job) {
      throw new VideoJobError(
        404,
        'NOT_FOUND',
        'Không tìm thấy tác vụ xử lý video này.',
        'Video processing job not found.'
      );
    }
    if (job.uid !== uid) {
      throw new VideoJobError(
        403,
        'FORBIDDEN',
        'Bạn không có quyền xem tác vụ xử lý video của tài khoản khác.',
        'You do not have permission to view this video job.'
      );
    }

    // Stale-job watchdog: recover jobs whose Cloud Run worker crashed/OOM'd/timed out mid-flight
    if (job.status === 'processing') {
      const lastBeatIso = job.updatedAt || job.startedAt || job.createdAt;
      const lastBeatMs = Date.parse(lastBeatIso);
      const nowMs = this.nowFn().getTime();
      if (
        Number.isFinite(lastBeatMs) &&
        nowMs - lastBeatMs >= this.staleProcessingTimeoutMs
      ) {
        const owner =
          userForWatchdog ?? (await this.storage.getUser(job.uid));
        if (owner) {
          return this.failJobAtomicallyAndRefund(job, owner, {
            code: 'JOB_TIMEOUT',
            messageVi:
              'Tác vụ xử lý video bị gián đoạn hoặc quá thời gian chờ trên máy chủ. Credit của bạn đã được hoàn lại tự động — bạn có thể bấm Thử lại.',
            messageEn:
              'Video processing timed out or was interrupted on the server. Your credits were automatically refunded — you can click Retry.'
          });
        }
      }
    }

    return job;
  }

  async openJobDownloadForUser(
    jobId: string,
    uid: string
  ): Promise<{
    job: VideoJobRecord;
    fileName: string;
    streamResult: VideoObjectReadStream;
  }> {
    this.assertStorageReady();
    const job = await this.getJobForUser(jobId, uid);
    if (job.jobType !== 'voiceover') {
      throw new VideoJobError(
        400,
        'INVALID_INPUT',
        'Tác vụ này không tạo tệp video tải về.',
        'This job does not produce a downloadable video file.'
      );
    }
    if (job.status !== 'completed' || !job.outputObjectPath) {
      throw new VideoJobError(
        409,
        'JOB_NOT_READY',
        'Video lồng tiếng vẫn đang được xử lý hoặc chưa hoàn tất.',
        'Dubbed video is still processing or not ready for download.'
      );
    }
    const streamResult = await this.videoStorage.openObjectReadStream(
      job.outputObjectPath
    );
    const fileName = `toorex-video-${job.outputLanguage}.mp4`;
    return { job, fileName, streamResult };
  }

  /**
   * Executes a queued video job idempotently with atomic claim, per-stage structured
   * telemetry, live ffmpeg progress heartbeats, `/tmp` streaming cleanup in `finally`,
   * and atomic credit refund on any error.
   */
  async processJob(
    jobId: string,
    user: UserAccount
  ): Promise<{
    job: VideoJobRecord;
    credits: CreditSnapshot;
    alreadyHandled: boolean;
  }> {
    const existing = await this.getJobForUser(jobId, user.uid, user);
    if (existing.status !== 'queued') {
      const credits = await this.creditService.getCreditSnapshot(user);
      return { job: existing, credits, alreadyHandled: true };
    }

    const claimed = await this.storage.claimVideoJobForProcessing(
      jobId,
      user.uid,
      this.nowFn().toISOString()
    );
    if (!claimed) {
      const latest = await this.getJobForUser(jobId, user.uid, user);
      const credits = await this.creditService.getCreditSnapshot(user);
      return { job: latest, credits, alreadyHandled: true };
    }

    const jobStartedMs = Date.now();
    const tempDir = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'toorex-video-job-')
    );
    const inputExt = MIME_TO_EXT[claimed.mimeType] || '.mp4';
    const inputFilePath = path.join(tempDir, `input${inputExt}`);

    try {
      const dlStart = Date.now();
      const downloadedBytes = await this.videoStorage.downloadObjectToFile(
        claimed.objectPath,
        inputFilePath
      );
      this.logStage(claimed, 'gcs_download', {
        status: 'ok',
        bytes: downloadedBytes,
        durationMs: Date.now() - dlStart
      });

      if (claimed.jobType === 'script') {
        const effectivePlan = this.quotaService.resolveEffectivePlan(user);
        const probeStart = Date.now();
        const probedDuration = await probeVideoDurationFromFile(inputFilePath);
        const effectiveDuration =
          probedDuration ??
          (claimed.durationSeconds && claimed.durationSeconds > 0
            ? Math.round(claimed.durationSeconds)
            : 60);
        this.logStage(claimed, 'ffprobe', {
          status: 'ok',
          durationSeconds: effectiveDuration,
          durationMs: Date.now() - probeStart
        });

        if (effectiveDuration > UNLIMITED_MAX_DURATION_SECONDS) {
          throw new QuotaError(
            400,
            'DURATION_EXCEEDED',
            'Video vượt quá giới hạn tối đa 10 phút. Vui lòng cắt ngắn video.',
            'Video exceeds the 10-minute maximum ceiling. Please trim the video.',
            {
              durationSeconds: effectiveDuration,
              maxDurationSeconds: UNLIMITED_MAX_DURATION_SECONDS
            }
          );
        }
        this.quotaService.validateDuration(effectivePlan, effectiveDuration);

        await this.storage.updateVideoJob(claimed.id, {
          stage: 'analyzing',
          progressPercent: 45,
          durationSeconds: effectiveDuration
        });

        const writingStyle: WritingStyle =
          claimed.writingStyle ?? DEFAULT_WRITING_STYLE;
        const gsUri = this.videoStorage.buildGsUri(claimed.objectPath);

        // On Vertex AI, Gemini reads directly from gs:// URI without loading 250–500 MB into RAM.
        // Only read buffer when live mode runs against non-Vertex AI API key.
        const needsBuffer =
          this.config.aiMode === 'live' && !this.config.useVertexAi;
        const videoBuffer = needsBuffer
          ? await fsp.readFile(inputFilePath)
          : undefined;

        if (!this.geminiService.generateFromVideo) {
          throw new Error('Video AI generation is not available on this Gemini service.');
        }

        const aiStart = Date.now();
        const aiResult = await this.geminiService.generateFromVideo({
          gcsUri: gsUri,
          videoBuffer,
          mimeType: claimed.mimeType,
          outputLanguage: claimed.outputLanguage,
          writingStyle,
          durationSeconds: effectiveDuration
        });
        this.logStage(claimed, 'vertex_ai', {
          status: 'ok',
          model: aiResult.modelUsed,
          wordCount: aiResult.wordCount,
          durationMs: Date.now() - aiStart
        });

        const item: GeneratedScriptItem = {
          id: `scr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          uid: user.uid,
          inputType: 'video',
          outputLanguage: claimed.outputLanguage,
          writingStyle,
          durationSeconds: effectiveDuration,
          wordCount: aiResult.wordCount,
          transcript: aiResult.transcript,
          videoScript60s: aiResult.videoScript60s,
          socialPost: aiResult.socialPost,
          modelUsed: aiResult.modelUsed,
          createdAt: this.nowFn().toISOString()
        };

        await this.storage.saveScript(item);

        const doneIso = this.nowFn().toISOString();
        const completed =
          (await this.storage.updateVideoJob(claimed.id, {
            status: 'completed',
            stage: 'completed',
            progressPercent: 100,
            durationSeconds: effectiveDuration,
            scriptId: item.id,
            resultScript: item,
            wordCount: aiResult.wordCount,
            completedAt: doneIso,
            updatedAt: doneIso
          })) ?? {
            ...claimed,
            status: 'completed' as const,
            stage: 'completed' as const,
            progressPercent: 100,
            resultScript: item
          };

        this.logStage(claimed, 'completed', {
          totalDurationMs: Date.now() - jobStartedMs,
          scriptId: item.id
        });

        const credits = await this.creditService.getCreditSnapshot(user);
        return { job: completed, credits, alreadyHandled: false };
      }

      // jobType === 'voiceover'
      await this.storage.updateVideoJob(claimed.id, {
        stage: 'synthesizing_tts',
        progressPercent: 35,
        updatedAt: this.nowFn().toISOString()
      });

      const ttsStart = Date.now();
      const ttsInput = {
        text: claimed.voiceText || '',
        language: claimed.outputLanguage,
        voiceGender: claimed.voiceGender ?? 'female',
        voiceTier: claimed.voiceTier ?? 'standard',
        voiceRegion: claimed.voiceRegion ?? 'south'
      };
      const cachedTts = this.ttsService.getCached(ttsInput);
      const ttsResult =
        cachedTts ?? (await this.ttsService.synthesize(ttsInput));
      this.logStage(claimed, 'tts', {
        status: 'ok',
        voiceName: ttsResult.voiceName,
        cacheHit: ttsResult.cacheHit,
        textChars: (claimed.voiceText || '').length,
        audioBytes: ttsResult.audioBuffer.length,
        durationMs: Date.now() - ttsStart
      });

      await this.storage.updateVideoJob(claimed.id, {
        stage: 'merging_video',
        progressPercent: 60,
        ttsVoiceName: ttsResult.voiceName,
        ttsCacheStatus: ttsResult.cacheHit ? 'HIT' : 'MISS',
        updatedAt: this.nowFn().toISOString()
      });

      const encodeStart = Date.now();
      let lastDbHeartbeatAt = Date.now();
      let encodeMode: 'stream_copy' | 'reencode' = 'stream_copy';
      const outputFilePath = path.join(tempDir, 'dubbed-output.mp4');

      if (this.videoVoiceoverService.renderVideoWithVoiceoverFromFile) {
        const rendered =
          await this.videoVoiceoverService.renderVideoWithVoiceoverFromFile({
            inputVideoPath: inputFilePath,
            videoMimeType: claimed.mimeType,
            audioBuffer: ttsResult.audioBuffer,
            outputVideoPath: outputFilePath,
            expectedDurationSeconds: claimed.durationSeconds,
            onProgress: async (fraction) => {
              const now = Date.now();
              if (now - lastDbHeartbeatAt < 2500) return;
              lastDbHeartbeatAt = now;
              const pct = Math.min(84, Math.max(61, 60 + Math.round(fraction * 24)));
              await this.storage
                .updateVideoJob(claimed.id, {
                  stage: 'merging_video',
                  progressPercent: pct,
                  updatedAt: this.nowFn().toISOString()
                })
                .catch(() => {});
            }
          });
        encodeMode = rendered.encodeMode ?? 'stream_copy';
      } else {
        const videoBuf = await fsp.readFile(inputFilePath);
        const rendered =
          await this.videoVoiceoverService.renderVideoWithVoiceover({
            videoBuffer: videoBuf,
            videoMimeType: claimed.mimeType,
            audioBuffer: ttsResult.audioBuffer
          });
        await fsp.writeFile(outputFilePath, rendered.videoBuffer);
      }

      const outStat = await fsp.stat(outputFilePath);
      this.logStage(claimed, 'ffmpeg_encode', {
        status: 'ok',
        encodeMode,
        inputBytes: downloadedBytes,
        outputBytes: outStat.size,
        durationMs: Date.now() - encodeStart
      });

      await this.storage.updateVideoJob(claimed.id, {
        stage: 'uploading_output',
        progressPercent: 86,
        encodeMode,
        updatedAt: this.nowFn().toISOString()
      });

      const uploadStart = Date.now();
      const outputObjectPath = `outputs/${user.uid}/${claimed.id}.mp4`;
      const uploaded = await this.videoStorage.uploadFileToObject(
        outputFilePath,
        outputObjectPath,
        'video/mp4'
      );
      this.logStage(claimed, 'gcs_upload', {
        status: 'ok',
        outputObjectPath,
        outputBytes: uploaded.sizeBytes,
        durationMs: Date.now() - uploadStart
      });

      const doneIso = this.nowFn().toISOString();
      const completed =
        (await this.storage.updateVideoJob(claimed.id, {
          status: 'completed',
          stage: 'completed',
          progressPercent: 100,
          encodeMode,
          outputObjectPath,
          outputSizeBytes: uploaded.sizeBytes,
          completedAt: doneIso,
          updatedAt: doneIso
        })) ?? {
          ...claimed,
          status: 'completed' as const,
          stage: 'completed' as const,
          progressPercent: 100,
          encodeMode,
          outputObjectPath,
          outputSizeBytes: uploaded.sizeBytes
        };

      this.logStage(claimed, 'completed', {
        totalDurationMs: Date.now() - jobStartedMs,
        encodeMode,
        outputBytes: uploaded.sizeBytes
      });

      const credits = await this.creditService.getCreditSnapshot(user);
      return { job: completed, credits, alreadyHandled: false };
    } catch (err: unknown) {
      let errorCode = 'AI_PROCESSING_FAILED';
      let errorMessageVi =
        claimed.jobType === 'voiceover'
          ? 'Không thể ghép video với giọng đọc AI lúc này. Credit của bạn đã được hoàn lại tự động.'
          : 'Không thể phân tích video bằng AI lúc này. Credit của bạn đã được hoàn lại tự động.';
      let errorMessageEn =
        claimed.jobType === 'voiceover'
          ? 'Failed to render dubbed video. Your credits were automatically refunded.'
          : 'Failed to analyze video with AI. Your credits were automatically refunded.';

      if (err instanceof QuotaError) {
        errorCode = err.code;
        errorMessageVi = err.messageVi;
        errorMessageEn = err.messageEn;
      } else if (err instanceof VideoJobError) {
        errorCode = err.code;
        errorMessageVi = err.messageVi;
        errorMessageEn = err.messageEn;
      } else if (
        err instanceof Error &&
        /timed out|timeout/i.test(err.message)
      ) {
        errorCode = 'JOB_TIMEOUT';
        errorMessageVi =
          'Quá thời gian xử lý video trên máy chủ. Credit của bạn đã được hoàn lại tự động — vui lòng thử lại.';
        errorMessageEn =
          'Video processing timed out on the server. Your credits were automatically refunded — please try again.';
        console.error(
          `[Toorex Backend] VideoJob ${claimed.id} (${claimed.jobType}) timed out:`,
          err.message
        );
      } else {
        console.error(
          `[Toorex Backend] VideoJob ${claimed.id} (${claimed.jobType}) failed:`,
          err
        );
      }

      const failed = await this.failJobAtomicallyAndRefund(claimed, user, {
        code: errorCode,
        messageVi: errorMessageVi,
        messageEn: errorMessageEn
      });

      const credits = await this.creditService.getCreditSnapshot(user);
      return { job: failed, credits, alreadyHandled: false };
    } finally {
      await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
