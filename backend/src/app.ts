import cors from 'cors';
import express, { Express } from 'express';
import helmet from 'helmet';
import {
  AppConfig,
  loadConfig,
  RATE_LIMIT_WINDOW_MS,
  TTS_RATE_LIMIT_MAX_REQUESTS,
  TTS_RATE_LIMIT_WINDOW_MS
} from './config/env';
import { AuthService } from './middleware/authMiddleware';
import {
  AiRateLimiter,
  TtsRateLimiter
} from './middleware/rateLimitMiddleware';
import { createAdminRouter } from './routes/adminRoutes';
import { createApiRouter } from './routes/apiRoutes';
import { createEmailAuthRouter } from './routes/emailAuthRoutes';
import { createTwoFactorRouter } from './routes/twoFactorRoutes';
import { AccountService } from './services/accountService';
import { AdminAlertService } from './services/adminAlertService';
import {
  AdminAssistantRateLimiter,
  AdminAssistantService
} from './services/adminAssistantService';
import { CreditService } from './services/creditService';
import {
  EmailOtpSender,
  EmailVerificationService
} from './services/emailVerificationService';
import { GeminiFlashService, GeminiGenerator } from './services/geminiService';
import {
  GcsVideoStorageService,
  VideoObjectStorage
} from './services/gcsVideoStorageService';
import { QuotaService } from './services/quotaService';
import { GoogleCloudTtsService, TtsGenerator } from './services/ttsService';
import {
  FfmpegTtsVideoService,
  TtsVideoGenerator
} from './services/ttsVideoService';
import { TwoFactorService } from './services/twoFactorService';
import { VideoJobService } from './services/videoJobService';
import {
  FfmpegVideoVoiceoverService,
  VideoVoiceoverRenderer
} from './services/videoVoiceoverService';
import { FirestoreStorageRepository } from './storage/firestoreStorage';
import { MemoryStorageRepository } from './storage/memoryStorage';
import { StorageRepository } from './storage/storageRepository';

const STATIC_ALLOWED_CORS_ORIGINS = new Set([
  'https://toorex.com.au',
  'https://www.toorex.com.au',
  'https://project-06e7aa23-67ed-4e16-802.web.app',
  'https://project-06e7aa23-67ed-4e16-802.firebaseapp.com'
]);

export function isAllowedCorsOrigin(origin?: string): boolean {
  if (!origin) return true; // Mobile apps (Expo / React Native), curl, server-to-server
  const normalized = origin.trim().toLowerCase();
  if (STATIC_ALLOWED_CORS_ORIGINS.has(normalized)) {
    return true;
  }
  if (/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/.test(normalized)) {
    return true;
  }
  const extraRaw = process.env.CORS_ALLOWED_ORIGINS || '';
  if (extraRaw) {
    const extras = extraRaw
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter((item) => item.length > 0);
    if (extras.includes(normalized)) {
      return true;
    }
  }
  return false;
}

export interface CreateAppOptions {
  config?: AppConfig;
  storage?: StorageRepository;
  videoStorage?: VideoObjectStorage;
  geminiService?: GeminiGenerator;
  ttsService?: TtsGenerator;
  ttsVideoService?: TtsVideoGenerator;
  videoVoiceoverService?: VideoVoiceoverRenderer;
  emailSender?: EmailOtpSender;
  nowFn?: () => Date;
  nowMsFn?: () => number;
  rateLimitWindowMs?: number;
  ttsRateLimitMaxRequests?: number;
  staleVideoJobTimeoutMs?: number;
}

export interface VoiceScriptAppBundle {
  app: Express;
  config: AppConfig;
  storage: StorageRepository;
  videoStorage: VideoObjectStorage;
  videoJobService: VideoJobService;
  authService: AuthService;
  quotaService: QuotaService;
  creditService: CreditService;
  rateLimiter: AiRateLimiter;
  ttsRateLimiter: TtsRateLimiter;
  ttsService: TtsGenerator;
  ttsVideoService: TtsVideoGenerator;
  videoVoiceoverService: VideoVoiceoverRenderer;
  twoFactorService: TwoFactorService;
  emailVerificationService: EmailVerificationService;
}

export function createVoiceScriptApp(
  options: CreateAppOptions = {}
): VoiceScriptAppBundle {
  const config = options.config ?? loadConfig();
  const storage =
    options.storage ??
    (config.storageMode === 'firestore'
      ? new FirestoreStorageRepository(config.gcpProjectId)
      : new MemoryStorageRepository());

  const authService = new AuthService(config, storage);
  const quotaService = new QuotaService(
    storage,
    options.nowFn,
    config.adminTestEmails
  );
  const creditService = new CreditService(
    storage,
    quotaService,
    options.nowFn,
    config.costBudget
  );
  const rateLimiter = new AiRateLimiter(
    options.rateLimitWindowMs ?? RATE_LIMIT_WINDOW_MS,
    options.nowMsFn,
    config.adminTestEmails
  );
  const ttsRateLimiter = new TtsRateLimiter(
    options.ttsRateLimitMaxRequests ?? TTS_RATE_LIMIT_MAX_REQUESTS,
    TTS_RATE_LIMIT_WINDOW_MS,
    options.nowMsFn,
    config.adminTestEmails
  );
  const geminiService =
    options.geminiService ?? new GeminiFlashService(config);
  const ttsService =
    options.ttsService ?? new GoogleCloudTtsService(config, options.nowMsFn);
  const ttsVideoService =
    options.ttsVideoService ??
    new FfmpegTtsVideoService(config, options.nowMsFn);
  const videoVoiceoverService =
    options.videoVoiceoverService ?? new FfmpegVideoVoiceoverService(config);
  const videoStorage =
    options.videoStorage ??
    new GcsVideoStorageService(config.videoTempBucket || '');
  const videoJobService = new VideoJobService(
    config,
    storage,
    videoStorage,
    quotaService,
    creditService,
    geminiService,
    ttsService,
    videoVoiceoverService,
    options.nowFn,
    options.staleVideoJobTimeoutMs
  );
  const twoFactorService = new TwoFactorService(
    config,
    storage,
    options.nowMsFn
  );
  const emailVerificationService = new EmailVerificationService(
    config,
    storage,
    options.nowMsFn,
    options.emailSender
  );
  const accountService = new AccountService(
    storage,
    authService,
    rateLimiter,
    twoFactorService
  );

  const app = express();
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (isAllowedCorsOrigin(origin)) {
          callback(null, true);
        } else {
          callback(null, false);
        }
      },
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type'],
      exposedHeaders: [
        'X-TTS-Cache',
        'X-TTS-Video-Cache',
        'X-TTS-Voice',
        'X-TTS-Language',
        'X-TTS-Key',
        'X-TTS-Tier',
        'X-TTS-Model',
        'X-TTS-Region',
        'X-Credits-Balance',
        'X-Credits-Charged',
        'X-Output-Size-Bytes',
        'X-Video-Encode-Mode'
      ]
    })
  );
  app.use(express.json({ limit: '2mb' }));

  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'voicescript-ai-backend',
      gcpProjectId: config.gcpProjectId,
      geminiModel: config.geminiModel,
      geminiTtsModel: config.geminiTtsModel,
      aiMode: config.aiMode,
      storageMode: config.storageMode,
      authMode: config.authMode,
      appleSignInReady: config.appleSignInEnabled,
      googleSignInReady: config.googleSignInEnabled,
      emailVerificationDeliveryMode:
        emailVerificationService.getDefaultDeliveryMode(),
      maintenanceMode: Boolean(config.maintenanceMode),
      adminAiAssistantEnabled: config.adminAiAssistantEnabled !== false,
      directVideoUploadEnabled: videoJobService.isDirectUploadEnabled()
    });
  });

  // Direct `/auth/*` mounts (mirror `/api/auth/*`)
  app.use('/auth/2fa', createTwoFactorRouter(authService, twoFactorService));
  app.use(
    '/auth',
    createEmailAuthRouter({
      config,
      authService,
      quotaService,
      creditService,
      twoFactorService,
      emailVerificationService
    })
  );

  const adminAlertService = new AdminAlertService({
    storage,
    quotaService,
    creditService,
    nowFn: options.nowFn
  });

  const adminAssistantService = new AdminAssistantService({
    config,
    storage,
    quotaService,
    creditService,
    twoFactorService,
    accountService,
    adminAlertService,
    nowFn: options.nowFn
  });
  const adminAssistantRateLimiter = new AdminAssistantRateLimiter(
    20,
    60_000,
    options.nowMsFn
  );

  app.use(
    '/api/admin',
    createAdminRouter({
      config,
      storage,
      authService,
      quotaService,
      creditService,
      twoFactorService,
      accountService,
      adminAlertService,
      adminAssistantService,
      adminAssistantRateLimiter,
      nowFn: options.nowFn
    })
  );

  app.use(
    '/api',
    createApiRouter({
      config,
      storage,
      authService,
      quotaService,
      creditService,
      rateLimiter,
      ttsRateLimiter,
      geminiService,
      ttsService,
      ttsVideoService,
      videoVoiceoverService,
      videoJobService,
      accountService,
      twoFactorService,
      emailVerificationService
    })
  );

  // Global error handler prevents Express 4 async rejections from crashing the process (HTTP 503)
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error('[VoiceScript AI Backend] Unhandled request error:', err);
      if (res.headersSent) return;
      res.status(500).json({
        error: {
          code: 'INTERNAL_ERROR',
          message:
            'Máy chủ gặp sự cố tạm thời khi xử lý yêu cầu. Vui lòng thử lại sau.',
          messageEn:
            'Server encountered an internal error while processing your request. Please try again.'
        }
      });
    }
  );

  return {
    app,
    config,
    storage,
    videoStorage,
    videoJobService,
    authService,
    quotaService,
    creditService,
    rateLimiter,
    ttsRateLimiter,
    ttsService,
    ttsVideoService,
    videoVoiceoverService,
    twoFactorService,
    emailVerificationService
  };
}
