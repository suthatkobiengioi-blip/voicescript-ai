import crypto from 'node:crypto';
import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ALLOWED_VIDEO_MIME_TYPES,
  AppConfig,
  getPlanVideoUploadLimits,
  isAdminTestEmail,
  MAX_AUDIO_FILE_BYTES,
  MAX_IMAGE_FILE_BYTES,
  MAX_TEXT_INPUT_CHARS,
  MAX_TTS_TEXT_CHARS,
  MAX_VIDEO_FILE_BYTES,
  PLAN_POLICIES
} from '../config/env';
import { AuthService } from '../middleware/authMiddleware';
import {
  createMaintenanceGuard,
  sendMaintenanceResponse
} from '../middleware/maintenanceMiddleware';
import {
  AiRateLimiter,
  TtsRateLimiter
} from '../middleware/rateLimitMiddleware';
import { AccountService } from '../services/accountService';
import { CreditError, CreditService } from '../services/creditService';
import {
  EMAIL_OTP_RESEND_COOLDOWN_MS,
  EMAIL_OTP_TTL_MS,
  EmailVerificationService,
  sanitizeUserForClient
} from '../services/emailVerificationService';
import { GeminiGenerator } from '../services/geminiService';
import { QuotaError, QuotaService } from '../services/quotaService';
import { normalizeTtsText, TtsGenerator } from '../services/ttsService';
import { TtsVideoGenerator } from '../services/ttsVideoService';
import { TwoFactorService } from '../services/twoFactorService';
import {
  countSpokenScriptWords,
  MAX_VIDEO_DURATION_SECONDS,
  probeVideoDuration
} from '../services/videoDurationService';
import { VideoJobError, VideoJobService } from '../services/videoJobService';
import { VideoVoiceoverRenderer } from '../services/videoVoiceoverService';
import { StorageRepository } from '../storage/storageRepository';
import {
  ContentInputType,
  DEFAULT_WRITING_STYLE,
  GeneratedScriptItem,
  OutputLanguage,
  WRITING_STYLES,
  WritingStyle
} from '../types/domain';
import { createEmailAuthRouter } from './emailAuthRoutes';
import { createTwoFactorRouter } from './twoFactorRoutes';

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    void fn(req, res, next).catch(next);
  };
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_AUDIO_FILE_BYTES,
    files: 1
  }
});

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_FILE_BYTES,
    files: 1
  }
});

const videoUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_VIDEO_FILE_BYTES,
    files: 1
  }
});

function resolveUploadedVideoMimeType(
  rawMimeType?: string,
  originalName?: string
): string | null {
  const cleanMime = (rawMimeType || '').split(';')[0].trim().toLowerCase();
  if (ALLOWED_VIDEO_MIME_TYPES.has(cleanMime)) {
    return cleanMime === 'video/x-m4v' ? 'video/mp4' : cleanMime;
  }

  // Only sniff extension when the client sends generic octet-stream
  if (!cleanMime || cleanMime === 'application/octet-stream') {
    const ext = (originalName || '').split('.').pop()?.trim().toLowerCase();
    if (ext === 'mp4' || ext === 'm4v') return 'video/mp4';
    if (ext === 'mov') return 'video/quicktime';
    if (ext === 'webm') return 'video/webm';
    if (ext === '3gp' || ext === '3gpp') return 'video/3gpp';
    if (ext === 'mpeg' || ext === 'mpg') return 'video/mpeg';
  }

  return null;
}

const localSessionSchema = z.object({
  email: z.string().email(),
  displayName: z.string().min(1).max(80).optional()
});

const processBodySchema = z.object({
  outputLanguage: z.enum(['vi', 'en']).default('vi'),
  writingStyle: z.enum(WRITING_STYLES).default(DEFAULT_WRITING_STYLE),
  durationSeconds: z.coerce.number().positive(),
  demoTranscript: z.string().max(4000).optional()
});

const contentBodySchema = z.object({
  outputLanguage: z.enum(['vi', 'en']).default('vi'),
  writingStyle: z.enum(WRITING_STYLES).default(DEFAULT_WRITING_STYLE),
  text: z.string().optional()
});

const videoBodySchema = z.object({
  outputLanguage: z.enum(['vi', 'en']).default('vi'),
  writingStyle: z.enum(WRITING_STYLES).default(DEFAULT_WRITING_STYLE),
  durationSeconds: z.coerce.number().min(0).optional()
});

const directVideoUploadInitSchema = z.object({
  fileName: z.string().min(1).max(200),
  mimeType: z.string().max(120).optional(),
  fileSizeBytes: z.coerce.number().finite(),
  durationSeconds: z.coerce.number().min(0).optional()
});

const createVideoJobSchema = z.object({
  jobType: z.enum(['script', 'voiceover']).default('script'),
  objectPath: z.string().min(1).max(400),
  fileName: z.string().max(200).optional(),
  mimeType: z.string().max(120).optional(),
  outputLanguage: z.enum(['vi', 'en']).default('vi'),
  writingStyle: z.enum(WRITING_STYLES).default(DEFAULT_WRITING_STYLE),
  durationSeconds: z.coerce.number().min(0).optional(),
  scriptId: z.string().min(1).max(120).optional(),
  text: z.string().optional(),
  voiceGender: z.enum(['female', 'male', 'neutral']).default('female'),
  voiceTier: z.enum(['standard', 'pro']).optional(),
  voiceRegion: z.enum(['north', 'south']).optional()
});

const videoVoiceoverBodySchema = z.object({
  text: z.string().optional(),
  scriptId: z.string().min(1).max(120).optional(),
  language: z.enum(['vi', 'vi-VN', 'en', 'en-AU', 'en-US']).default('vi'),
  voiceGender: z.enum(['female', 'male', 'neutral']).default('female'),
  voiceTier: z.enum(['standard', 'pro']).optional(),
  voiceRegion: z.enum(['north', 'south']).optional()
});

const ttsBodySchema = z.object({
  text: z.string(),
  language: z.enum(['vi', 'vi-VN', 'en', 'en-AU', 'en-US']).default('vi'),
  voiceGender: z.enum(['female', 'male', 'neutral']).default('female'),
  voiceTier: z.enum(['standard', 'pro']).optional(),
  voiceRegion: z.enum(['north', 'south']).optional()
});

const iapSyncSchema = z.object({
  provider: z.enum(['apple', 'google', 'revenuecat', 'sandbox']),
  plan: z.enum(['free', 'pro']),
  entitlementId: z.string().min(1).optional(),
  expiresAt: z.string().datetime().nullable().optional()
});

export interface ApiRouterDeps {
  config: AppConfig;
  storage: StorageRepository;
  authService: AuthService;
  quotaService: QuotaService;
  creditService: CreditService;
  rateLimiter: AiRateLimiter;
  ttsRateLimiter: TtsRateLimiter;
  geminiService: GeminiGenerator;
  ttsService: TtsGenerator;
  ttsVideoService: TtsVideoGenerator;
  videoVoiceoverService: VideoVoiceoverRenderer;
  videoJobService: VideoJobService;
  accountService: AccountService;
  twoFactorService: TwoFactorService;
  emailVerificationService: EmailVerificationService;
}

export function createApiRouter(deps: ApiRouterDeps): Router {
  const router = Router();
  const {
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
  } = deps;

  const maintenanceGuard = createMaintenanceGuard(config);
  router.post(
    [
      '/content/process',
      '/voice/process',
      '/video/process',
      '/video/render-with-voiceover',
      '/video/uploads/init',
      '/video/jobs',
      '/video/jobs/:jobId/process',
      '/tts',
      '/tts/video'
    ],
    maintenanceGuard
  );

  function respondIfCreditError(err: unknown, res: Response): boolean {
    if (err instanceof CreditError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.messageVi,
          messageEn: err.messageEn,
          details: err.details
        }
      });
      return true;
    }
    return false;
  }

  function respondIfVideoJobError(err: unknown, res: Response): boolean {
    if (err instanceof VideoJobError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.messageVi,
          messageEn: err.messageEn,
          details: err.details
        }
      });
      return true;
    }
    if (err instanceof QuotaError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.messageVi,
          messageEn: err.messageEn,
          details: err.details
        }
      });
      return true;
    }
    return false;
  }

  /**
   * Public auth capabilities endpoint preparing Sign in with Apple & Google (Milestone 2)
   * without altering the active AUTH_MODE=local flow.
   */
  router.get('/auth/providers', (_req: Request, res: Response) => {
    res.status(200).json({
      authMode: config.authMode,
      localSignInEnabled: config.authMode === 'local',
      emailPasswordEnabled: true,
      emailVerification: {
        required: true,
        otpDigits: 6,
        ttlSeconds: Math.round(EMAIL_OTP_TTL_MS / 1000),
        resendCooldownSeconds: Math.round(EMAIL_OTP_RESEND_COOLDOWN_MS / 1000),
        deliveryMode: emailVerificationService.getDefaultDeliveryMode()
      },
      googleSignIn: {
        enabled: config.googleSignInEnabled,
        milestone: 2,
        status: config.googleSignInEnabled ? 'active' : 'planned'
      },
      appleSignIn: {
        enabled: config.appleSignInEnabled,
        milestone: 2,
        status: config.appleSignInEnabled ? 'active' : 'planned'
      },
      twoFactorMethods: ['totp', 'recovery_codes']
    });
  });

  /**
   * Milestone 2 placeholder for Sign in with Apple token exchange.
   * Keeps AUTH_MODE=local untouched until Firebase Auth / Apple Sign-In is enabled.
   */
  router.post('/auth/apple', (_req: Request, res: Response) => {
    if (!config.appleSignInEnabled) {
      res.status(501).json({
        error: {
          code: 'APPLE_SIGN_IN_NOT_CONFIGURED',
          message:
            'Sign in with Apple thuộc Mốc 2 và chưa được bật ở môi trường hiện tại.',
          messageEn:
            'Sign in with Apple is scheduled for Milestone 2 and is not enabled in this environment yet.'
        }
      });
      return;
    }

    res.status(501).json({
      error: {
        code: 'APPLE_SIGN_IN_NOT_CONFIGURED',
        message:
          'Vui lòng hoàn tất cấu hình Firebase Auth / Apple Service ID trước khi sử dụng.',
        messageEn:
          'Complete Firebase Auth / Apple Service ID setup before exchanging Apple identity tokens.'
      }
    });
  });

  /**
   * Local/sandbox authentication endpoint for Expo Go & automated QA tests.
   * Production Google Cloud deployments verify Firebase Auth ID tokens directly.
   */
  router.post(
    '/auth/session',
    asyncHandler(async (req: Request, res: Response) => {
      if (config.authMode === 'firebase') {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message:
              'Môi trường Production sử dụng Firebase Auth. Vui lòng gửi Firebase ID Token.',
            messageEn:
              'Production uses Firebase Auth. Please authenticate with a Firebase ID Token.'
          }
        });
        return;
      }

      const parsed = localSessionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Địa chỉ email không hợp lệ.',
            messageEn: 'Please provide a valid email address.'
          }
        });
        return;
      }

      if (
        config.maintenanceMode === true &&
        !isAdminTestEmail(parsed.data.email, config.adminTestEmails)
      ) {
        const existingUser = await storage.getUserByEmail(parsed.data.email);
        if (!existingUser) {
          sendMaintenanceResponse(res);
          return;
        }
      }

      const { user, token } = await authService.createOrSignInLocalUser(
        parsed.data.email,
        parsed.data.displayName
      );
      const [quota, twoFactor, credits] = await Promise.all([
        quotaService.getQuotaSnapshot(user),
        twoFactorService.getPublicStatus(user.uid),
        creditService.getCreditSnapshot(user)
      ]);
      const effectiveUser = sanitizeUserForClient({
        ...user,
        plan: quota.plan,
        creditBalance: credits.balance
      });

      res.status(200).json({
        token,
        user: effectiveUser,
        quota: {
          ...quota,
          creditBalance: credits.balance,
          creditMonthlyAllowance: credits.monthlyAllowance
        },
        credits,
        twoFactor,
        requiresTwoFactor: twoFactor.enabled,
        policies: PLAN_POLICIES,
        legal: {
          privacyPolicyUrl: config.privacyPolicyUrl,
          termsOfUseUrl: config.termsOfUseUrl
        }
      });
    })
  );

  // Email+Password + Mandatory 6-Digit Email OTP Verification (/api/auth/*)
  router.use(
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

  // Per-account 2FA endpoints (/api/auth/2fa/*)
  router.use('/auth/2fa', createTwoFactorRouter(authService, twoFactorService));

  /**
   * Public RevenueCat server-to-server webhook for Apple App Store & Google Play
   * In-App Purchase subscription lifecycle events.
   */
  router.post(
    '/subscription/webhook/revenuecat',
    asyncHandler(async (req: Request, res: Response) => {
      if (config.revenueCatWebhookSecret) {
        const authHeader = req.headers.authorization || '';
        if (authHeader !== `Bearer ${config.revenueCatWebhookSecret}`) {
          res.status(401).json({
            error: {
              code: 'UNAUTHORIZED',
              message: 'Webhook secret không hợp lệ.',
              messageEn: 'Invalid webhook secret.'
            }
          });
          return;
        }
      }

      const event = req.body?.event as
        | {
            app_user_id?: string;
            type?: string;
            expiration_at_ms?: number;
          }
        | undefined;

      if (!event?.app_user_id || !event?.type) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Dữ liệu webhook không hợp lệ.',
            messageEn: 'Invalid webhook payload.'
          }
        });
        return;
      }

      const activeTypes = new Set([
        'INITIAL_PURCHASE',
        'RENEWAL',
        'UNCANCELLATION',
        'PRODUCT_CHANGE'
      ]);
      const expiredTypes = new Set(['EXPIRATION', 'BILLING_ISSUE']);

      if (activeTypes.has(event.type)) {
        const expiresAt = event.expiration_at_ms
          ? new Date(event.expiration_at_ms).toISOString()
          : null;
        const upgraded = await storage.updateUserPlan(
          event.app_user_id,
          'pro',
          'revenuecat',
          expiresAt
        );
        if (upgraded) {
          await creditService.grantOnPlanUpgrade(upgraded, 'pro');
        }
      } else if (expiredTypes.has(event.type)) {
        await storage.updateUserPlan(event.app_user_id, 'free', 'revenuecat', null);
      }

      res.status(200).json({ received: true });
    })
  );

  // All routes below require authenticated user
  router.use(authService.middleware());

  router.get(
    '/me',
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const [quota, twoFactor, credits] = await Promise.all([
        quotaService.getQuotaSnapshot(user),
        twoFactorService.getPublicStatus(user.uid),
        creditService.getCreditSnapshot(user)
      ]);
      const effectiveUser = sanitizeUserForClient({
        ...user,
        plan: quota.plan,
        creditBalance: credits.balance
      });

      const videoLimits = getPlanVideoUploadLimits(
        quota.plan,
        videoJobService.isDirectUploadEnabled()
      );

      res.status(200).json({
        user: effectiveUser,
        quota: {
          ...quota,
          creditBalance: credits.balance,
          creditMonthlyAllowance: credits.monthlyAllowance
        },
        credits,
        videoLimits,
        twoFactor,
        policies: PLAN_POLICIES,
        legal: {
          privacyPolicyUrl: config.privacyPolicyUrl,
          termsOfUseUrl: config.termsOfUseUrl
        }
      });
    })
  );

  /**
   * GET /api/credits/ledger?limit=50
   * Returns current Credit Wallet snapshot and transaction history from `credit_ledger`.
   */
  router.get(
    '/credits/ledger',
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const parsedLimit = Number(req.query.limit ?? 50);
      const safeLimit = Number.isFinite(parsedLimit)
        ? Math.min(200, Math.max(1, Math.floor(parsedLimit)))
        : 50;

      const [credits, items] = await Promise.all([
        creditService.getCreditSnapshot(user),
        creditService.listLedger(user.uid, safeLimit)
      ]);

      res.status(200).json({
        credits,
        items,
        count: items.length
      });
    })
  );

  /**
   * Core AI voice-to-script endpoint:
   * 1. Enforces Rate Limit (max 1 AI request/minute/account)
   * 2. Validates audio size (<= 10 MB) & duration (Free <= 2m, Pro <= 5m)
   * 3. Atomically reserves monthly quota (Free <= 2/mo, Pro <= 100/mo)
   * 4. Invokes Gemini Flash on Google Cloud backend
   * 5. Releases quota slot automatically if AI processing fails
   * 6. Saves generated dual output to History and returns result
   */
  router.post(
    '/voice/process',
    rateLimiter.middleware(),
    (req: Request, res: Response, next) => {
      upload.single('audio')(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({
            error: {
              code: 'FILE_TOO_LARGE',
              message:
                'Tệp âm thanh vượt quá giới hạn 10 MB. Vui lòng ghi âm ngắn hơn.',
              messageEn:
                'Audio file exceeds the 10 MB limit. Please record a shorter clip.'
            }
          });
          return;
        }
        if (err) {
          res.status(400).json({
            error: {
              code: 'INVALID_INPUT',
              message: 'Không thể đọc tệp âm thanh tải lên.',
              messageEn: 'Failed to read uploaded audio file.'
            }
          });
          return;
        }
        next();
      });
    },
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const parsed = processBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message:
              'Thiếu thông tin thời lượng, ngôn ngữ đầu ra (vi/en) hoặc phong cách viết không hợp lệ.',
            messageEn:
              'Missing valid durationSeconds, outputLanguage (vi or en), or writingStyle.'
          }
        });
        return;
      }

      const outputLanguage: OutputLanguage = parsed.data.outputLanguage;
      const writingStyle: WritingStyle = parsed.data.writingStyle;
      const durationSeconds = parsed.data.durationSeconds;
      const audioFile = req.file;

      if (!audioFile && !parsed.data.demoTranscript) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Vui lòng gửi tệp âm thanh đã ghi âm.',
            messageEn: 'Please upload a recorded audio file.'
          }
        });
        return;
      }

      let reservedMonthKey: string | null = null;
      let chargedCredits = 0;

      try {
        const effectivePlan = quotaService.resolveEffectivePlan(user);
        quotaService.validateDuration(effectivePlan, durationSeconds);

        const creditCharge = await creditService.chargeCredits(
          user,
          'audio_script',
          {
            durationSeconds,
            inputBytes: audioFile?.buffer.length,
            metadata: {
              outputLanguage,
              writingStyle
            }
          }
        );
        chargedCredits = creditCharge.amount;

        const reservation = await quotaService.reserveQuota(
          user,
          durationSeconds
        );
        reservedMonthKey = reservation.monthKey;

        const aiResult = await geminiService.generateFromAudio({
          audioBuffer: audioFile?.buffer,
          mimeType: audioFile?.mimetype,
          demoTranscript: parsed.data.demoTranscript,
          outputLanguage,
          writingStyle,
          durationSeconds
        });

        const item: GeneratedScriptItem = {
          id: `scr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          uid: user.uid,
          inputType: 'audio',
          outputLanguage,
          writingStyle,
          durationSeconds,
          transcript: aiResult.transcript,
          videoScript60s: aiResult.videoScript60s,
          socialPost: aiResult.socialPost,
          modelUsed: aiResult.modelUsed,
          createdAt: new Date().toISOString()
        };

        await storage.saveScript(item);

        res.status(200).json({
          script: item,
          quota: {
            ...reservation.snapshot,
            creditBalance: creditCharge.snapshot.balance,
            creditMonthlyAllowance: creditCharge.snapshot.monthlyAllowance
          },
          credits: creditCharge.snapshot
        });
      } catch (err: unknown) {
        if (respondIfCreditError(err, res)) {
          return;
        }
        if (err instanceof QuotaError) {
          if (chargedCredits > 0) {
            await creditService.refundCredits(
              user,
              chargedCredits,
              'audio_script',
              { reason: err.code }
            );
          }
          res.status(err.statusCode).json({
            error: {
              code: err.code,
              message: err.messageVi,
              messageEn: err.messageEn,
              details: err.details
            }
          });
          return;
        }

        console.error('[VoiceScript AI Backend] /voice/process error:', err);

        // Roll back charged credits and legacy quota slot if Gemini failed after reservation
        if (chargedCredits > 0) {
          await creditService.refundCredits(
            user,
            chargedCredits,
            'audio_script',
            { reason: 'AI_PROCESSING_FAILED' }
          );
        }
        if (reservedMonthKey) {
          await quotaService.releaseQuota(user.uid, reservedMonthKey);
        }

        res.status(502).json({
          error: {
            code: 'AI_PROCESSING_FAILED',
            message:
              'Không thể xử lý âm thanh bằng AI lúc này. Credit của bạn đã được hoàn lại tự động, vui lòng thử lại sau.',
            messageEn:
              'AI processing failed. Your credits were automatically refunded; please try again.'
          }
        });
      }
    })
  );

  /**
   * Multi-modal content-to-script endpoint supporting:
   * - Raw text / pasted notes (application/json or multipart/form-data) — 1 credit
   * - Images containing text for OCR via Gemini Flash (image/jpeg, image/png, image/webp, <= 5 MB) — 2 credits
   * Enforces Rate Limit, Credit Wallet transaction (402 INSUFFICIENT_CREDITS), and ADMIN_TEST_EMAILS bypass.
   */
  router.post(
    '/content/process',
    rateLimiter.middleware(),
    (req: Request, res: Response, next) => {
      if (!req.is('multipart/form-data')) {
        next();
        return;
      }
      imageUpload.single('image')(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({
            error: {
              code: 'FILE_TOO_LARGE',
              message:
                'Hình ảnh vượt quá giới hạn 5 MB. Vui lòng chọn ảnh có dung lượng nhỏ hơn.',
              messageEn:
                'Image file exceeds the 5 MB limit. Please choose a smaller image.'
            }
          });
          return;
        }
        if (err) {
          res.status(400).json({
            error: {
              code: 'INVALID_INPUT',
              message: 'Không thể đọc tệp hình ảnh tải lên.',
              messageEn: 'Failed to read uploaded image file.'
            }
          });
          return;
        }
        next();
      });
    },
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const parsed = contentBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message:
              'Ngôn ngữ đầu ra (vi/en) hoặc phong cách viết không hợp lệ.',
            messageEn:
              'Invalid outputLanguage (must be vi or en) or writingStyle.'
          }
        });
        return;
      }

      const outputLanguage: OutputLanguage = parsed.data.outputLanguage;
      const writingStyle: WritingStyle = parsed.data.writingStyle;
      const imageFile = req.file;
      const trimmedText = (parsed.data.text ?? '').trim();

      let inputType: ContentInputType;
      let normalizedImageMime = '';

      if (imageFile) {
        const rawMime = (imageFile.mimetype || '').split(';')[0].trim().toLowerCase();
        normalizedImageMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;

        if (!ALLOWED_IMAGE_MIME_TYPES.has(normalizedImageMime)) {
          res.status(400).json({
            error: {
              code: 'INVALID_INPUT',
              message:
                'Định dạng ảnh không được hỗ trợ. Vui lòng dùng ảnh JPG, PNG hoặc WebP.',
              messageEn:
                'Unsupported image format. Please upload a JPG, PNG, or WebP image.'
            }
          });
          return;
        }
        inputType = 'image';
      } else {
        if (trimmedText.length < 3) {
          res.status(400).json({
            error: {
              code: 'INVALID_INPUT',
              message:
                'Vui lòng nhập ít nhất 3 ký tự văn bản hoặc tải lên một hình ảnh.',
              messageEn:
                'Please enter at least 3 characters of text or upload an image.'
            }
          });
          return;
        }
        if (trimmedText.length > MAX_TEXT_INPUT_CHARS) {
          res.status(400).json({
            error: {
              code: 'INVALID_INPUT',
              message: `Văn bản vượt quá giới hạn ${MAX_TEXT_INPUT_CHARS} ký tự.`,
              messageEn: `Text exceeds the ${MAX_TEXT_INPUT_CHARS}-character limit.`
            }
          });
          return;
        }
        inputType = 'text';
      }

      const creditAction = inputType === 'image' ? 'image_script' : 'text_script';
      let reservedMonthKey: string | null = null;
      let chargedCredits = 0;

      try {
        const creditCharge = await creditService.chargeCredits(
          user,
          creditAction,
          {
            inputBytes: imageFile
              ? imageFile.buffer.length
              : Buffer.byteLength(trimmedText, 'utf8'),
            metadata: { outputLanguage, writingStyle }
          }
        );
        chargedCredits = creditCharge.amount;

        const reservation = await quotaService.reserveContentQuota(user);
        reservedMonthKey = reservation.monthKey;

        let aiResult;
        if (inputType === 'image' && imageFile) {
          if (!geminiService.generateFromImage) {
            throw new Error('Gemini image OCR service is not configured.');
          }
          aiResult = await geminiService.generateFromImage({
            imageBuffer: imageFile.buffer,
            mimeType: normalizedImageMime,
            outputLanguage,
            writingStyle
          });
        } else {
          if (!geminiService.generateFromText) {
            throw new Error('Gemini text generation service is not configured.');
          }
          aiResult = await geminiService.generateFromText({
            text: trimmedText,
            outputLanguage,
            writingStyle
          });
        }

        const item: GeneratedScriptItem = {
          id: `scr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          uid: user.uid,
          inputType,
          outputLanguage,
          writingStyle,
          durationSeconds: 0,
          transcript: aiResult.transcript,
          videoScript60s: aiResult.videoScript60s,
          socialPost: aiResult.socialPost,
          modelUsed: aiResult.modelUsed,
          createdAt: new Date().toISOString()
        };

        await storage.saveScript(item);

        res.status(200).json({
          script: item,
          quota: {
            ...reservation.snapshot,
            creditBalance: creditCharge.snapshot.balance,
            creditMonthlyAllowance: creditCharge.snapshot.monthlyAllowance
          },
          credits: creditCharge.snapshot
        });
      } catch (err: unknown) {
        if (respondIfCreditError(err, res)) {
          return;
        }
        if (err instanceof QuotaError) {
          if (chargedCredits > 0) {
            await creditService.refundCredits(
              user,
              chargedCredits,
              creditAction,
              { reason: err.code }
            );
          }
          res.status(err.statusCode).json({
            error: {
              code: err.code,
              message: err.messageVi,
              messageEn: err.messageEn,
              details: err.details
            }
          });
          return;
        }

        console.error('[VoiceScript AI Backend] /content/process error:', err);

        if (chargedCredits > 0) {
          await creditService.refundCredits(user, chargedCredits, creditAction, {
            reason: 'AI_PROCESSING_FAILED'
          });
        }
        if (reservedMonthKey) {
          await quotaService.releaseQuota(user.uid, reservedMonthKey);
        }

        res.status(502).json({
          error: {
            code: 'AI_PROCESSING_FAILED',
            message:
              'Không thể xử lý nội dung bằng AI lúc này. Credit của bạn đã được hoàn lại tự động, vui lòng thử lại sau.',
            messageEn:
              'AI processing failed. Your credits were automatically refunded; please try again.'
          }
        });
      }
    })
  );

  /**
   * Video upload-to-script endpoint (5 credits):
   * - Accepts multipart/form-data (`video` file: MP4, MOV, WebM, M4V, 3GP, MPEG; max 25 MB)
   * - Returns explicit HTTP 413 (FILE_TOO_LARGE), 415 (UNSUPPORTED_MEDIA_TYPE), 400 (INVALID_INPUT / DURATION_EXCEEDED),
   *   402 (INSUFFICIENT_CREDITS)
   * - Extracts dialogue & visual context via Vertex AI Gemini Flash and saves with `inputType: 'video'`
   */
  router.post(
    '/video/process',
    rateLimiter.middleware(),
    (req: Request, res: Response, next) => {
      videoUpload.single('video')(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({
            error: {
              code: 'FILE_TOO_LARGE',
              message:
                'Tệp video vượt quá giới hạn 25 MB. Vui lòng chọn video ngắn hơn hoặc dung lượng nhỏ hơn.',
              messageEn:
                'Video file exceeds the 25 MB limit. Please choose a shorter or smaller video.'
            }
          });
          return;
        }
        if (err) {
          res.status(400).json({
            error: {
              code: 'INVALID_INPUT',
              message: 'Không thể đọc tệp video tải lên.',
              messageEn: 'Failed to read uploaded video file.'
            }
          });
          return;
        }
        next();
      });
    },
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const parsed = videoBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message:
              'Ngôn ngữ đầu ra (vi/en), phong cách viết hoặc thời lượng video không hợp lệ.',
            messageEn:
              'Invalid outputLanguage (vi or en), writingStyle, or durationSeconds.'
          }
        });
        return;
      }

      const videoFile = req.file;
      if (!videoFile || videoFile.buffer.length === 0) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Vui lòng chọn một tệp video để tải lên.',
            messageEn: 'Please upload a video file.'
          }
        });
        return;
      }

      const resolvedVideoMime = resolveUploadedVideoMimeType(
        videoFile.mimetype,
        videoFile.originalname
      );
      if (!resolvedVideoMime) {
        res.status(415).json({
          error: {
            code: 'UNSUPPORTED_MEDIA_TYPE',
            message:
              'Định dạng video không được hỗ trợ. Vui lòng chọn tệp MP4, MOV, M4V hoặc WebM.',
            messageEn:
              'Unsupported video format. Please upload an MP4, MOV, M4V, or WebM video.'
          }
        });
        return;
      }

      const outputLanguage: OutputLanguage = parsed.data.outputLanguage;
      const writingStyle: WritingStyle = parsed.data.writingStyle;
      const clientDurationSeconds = Math.max(
        0,
        Math.round(parsed.data.durationSeconds ?? 0)
      );

      // Probe accurate media duration via ffprobe (with bundled ffmpeg fallback) before calling Vertex AI
      const probedDuration = await probeVideoDuration(
        videoFile.buffer,
        resolvedVideoMime
      );
      const durationSeconds =
        probedDuration !== null && probedDuration > 0
          ? Math.max(1, Math.round(probedDuration))
          : clientDurationSeconds;

      if (durationSeconds > MAX_VIDEO_DURATION_SECONDS) {
        res.status(400).json({
          error: {
            code: 'DURATION_EXCEEDED',
            message:
              'Video vượt quá giới hạn tối đa 10 phút (600 giây). Vui lòng chọn video ngắn hơn.',
            messageEn:
              'Video exceeds the 10-minute (600 seconds) maximum duration limit. Please choose a shorter video.',
            details: {
              durationSeconds,
              maxDurationSeconds: MAX_VIDEO_DURATION_SECONDS
            }
          }
        });
        return;
      }

      let reservedMonthKey: string | null = null;
      let chargedCredits = 0;

      try {
        if (durationSeconds > 0) {
          const effectivePlan = quotaService.resolveEffectivePlan(user);
          quotaService.validateDuration(effectivePlan, durationSeconds);
        }

        const creditCharge = await creditService.chargeCredits(
          user,
          'video_script',
          {
            durationSeconds,
            inputBytes: videoFile.buffer.length,
            metadata: { outputLanguage, writingStyle }
          }
        );
        chargedCredits = creditCharge.amount;

        const reservation =
          durationSeconds > 0
            ? await quotaService.reserveQuota(user, durationSeconds)
            : await quotaService.reserveContentQuota(user);
        reservedMonthKey = reservation.monthKey;

        if (!geminiService.generateFromVideo) {
          throw new Error('Gemini video processing service is not configured.');
        }

        const aiResult = await geminiService.generateFromVideo({
          videoBuffer: videoFile.buffer,
          mimeType: resolvedVideoMime,
          fileName: videoFile.originalname,
          outputLanguage,
          writingStyle,
          durationSeconds
        });

        const wordCount =
          typeof aiResult.wordCount === 'number' && aiResult.wordCount >= 0
            ? aiResult.wordCount
            : countSpokenScriptWords(aiResult.videoScript60s);

        const item: GeneratedScriptItem = {
          id: `scr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          uid: user.uid,
          inputType: 'video',
          outputLanguage,
          writingStyle,
          durationSeconds,
          videoDurationSeconds: durationSeconds,
          wordCount,
          transcript: aiResult.transcript,
          videoScript60s: aiResult.videoScript60s,
          socialPost: aiResult.socialPost,
          modelUsed: aiResult.modelUsed,
          createdAt: new Date().toISOString()
        };

        await storage.saveScript(item);

        res.status(200).json({
          script: item,
          quota: {
            ...reservation.snapshot,
            creditBalance: creditCharge.snapshot.balance,
            creditMonthlyAllowance: creditCharge.snapshot.monthlyAllowance
          },
          credits: creditCharge.snapshot,
          videoDurationSeconds: durationSeconds,
          wordCount
        });
      } catch (err: unknown) {
        if (respondIfCreditError(err, res)) {
          return;
        }
        if (err instanceof QuotaError) {
          if (chargedCredits > 0) {
            await creditService.refundCredits(
              user,
              chargedCredits,
              'video_script',
              { reason: err.code }
            );
          }
          res.status(err.statusCode).json({
            error: {
              code: err.code,
              message: err.messageVi,
              messageEn: err.messageEn,
              details: err.details
            }
          });
          return;
        }

        console.error('[VoiceScript AI Backend] /video/process error:', err);

        if (chargedCredits > 0) {
          await creditService.refundCredits(
            user,
            chargedCredits,
            'video_script',
            { reason: 'AI_PROCESSING_FAILED' }
          );
        }
        if (reservedMonthKey) {
          await quotaService.releaseQuota(user.uid, reservedMonthKey);
        }

        res.status(502).json({
          error: {
            code: 'AI_PROCESSING_FAILED',
            message:
              'Không thể xử lý video bằng AI lúc này. Credit của bạn đã được hoàn lại tự động, vui lòng thử lại sau.',
            messageEn:
              'AI video processing failed. Your credits were automatically refunded; please try again.'
          }
        });
      }
    })
  );

  /**
   * Render a new MP4 video by combining a user's source video with AI-synthesized
   * voiceover audio (replacing/muting original audio track):
   * - Accepts multipart/form-data (`video` file <= 25 MB, `text` or `scriptId`, voice options)
   * - Returns explicit HTTP 413 (FILE_TOO_LARGE), 415 (UNSUPPORTED_MEDIA_TYPE), 400 (INVALID_INPUT),
   *   403 (PRO_REQUIRED), 429 (TTS_RATE_LIMITED)
   * - Reuses cached Cloud TTS MP3 when available (zero extra TTS cost!)
   * - Encodes Photos-compatible H.264 (`libx264`, `yuv420p`) + `aac` + `faststart` MP4 via bundled ffmpeg
   *   and cleans up all `/tmp` files immediately.
   */
  router.post(
    '/video/render-with-voiceover',
    (req: Request, res: Response, next) => {
      videoUpload.single('video')(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({
            error: {
              code: 'FILE_TOO_LARGE',
              message:
                'Tệp video gốc vượt quá giới hạn 25 MB. Vui lòng chọn video ngắn hơn hoặc dung lượng nhỏ hơn.',
              messageEn:
                'Source video exceeds the 25 MB limit. Please choose a shorter or smaller video.'
            }
          });
          return;
        }
        if (err) {
          res.status(400).json({
            error: {
              code: 'INVALID_INPUT',
              message: 'Không thể đọc tệp video gốc tải lên.',
              messageEn: 'Failed to read uploaded source video file.'
            }
          });
          return;
        }
        next();
      });
    },
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const parsed = videoVoiceoverBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message:
              'Tham số tạo video lồng tiếng không hợp lệ (kiểm tra kịch bản, ngôn ngữ và tùy chọn giọng đọc).',
            messageEn:
              'Invalid video voiceover request parameters (check text/scriptId, language, and voice options).'
          }
        });
        return;
      }

      const videoFile = req.file;
      if (!videoFile || videoFile.buffer.length === 0) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Vui lòng gửi kèm video gốc để ghép giọng đọc AI.',
            messageEn: 'Please attach the source video to merge with AI voiceover.'
          }
        });
        return;
      }

      const resolvedVideoMime = resolveUploadedVideoMimeType(
        videoFile.mimetype,
        videoFile.originalname
      );
      if (!resolvedVideoMime) {
        res.status(415).json({
          error: {
            code: 'UNSUPPORTED_MEDIA_TYPE',
            message:
              'Định dạng video không được hỗ trợ. Vui lòng chọn tệp MP4, MOV, M4V hoặc WebM.',
            messageEn:
              'Unsupported video format. Please upload an MP4, MOV, M4V, or WebM video.'
          }
        });
        return;
      }

      let rawScriptText = (parsed.data.text ?? '').trim();
      let effectiveLanguage = parsed.data.language;

      if (!rawScriptText && parsed.data.scriptId) {
        const storedScript = await storage.getScript(
          user.uid,
          parsed.data.scriptId
        );
        if (!storedScript) {
          res.status(404).json({
            error: {
              code: 'NOT_FOUND',
              message: 'Không tìm thấy kịch bản tương ứng để tạo giọng đọc.',
              messageEn: 'Referenced script was not found.'
            }
          });
          return;
        }
        rawScriptText = storedScript.videoScript60s;
        if (!req.body?.language) {
          effectiveLanguage = storedScript.outputLanguage;
        }
      }

      // Strip structural bracket labels like [HOOK 0-3s] when raw script text is passed directly
      const strippedScript = rawScriptText
        .replace(/\[[^\]\n]{1,60}\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const normalizedText = normalizeTtsText(strippedScript);

      if (normalizedText.length === 0) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Vui lòng cung cấp nội dung kịch bản để tạo giọng đọc AI.',
            messageEn: 'Please provide script text for AI voiceover synthesis.'
          }
        });
        return;
      }

      if (normalizedText.length > MAX_TTS_TEXT_CHARS) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: `Nội dung kịch bản vượt quá giới hạn an toàn ${MAX_TTS_TEXT_CHARS} ký tự.`,
            messageEn: `Script text exceeds the ${MAX_TTS_TEXT_CHARS}-character safety limit.`
          }
        });
        return;
      }

      const requestedProVoice =
        parsed.data.voiceTier === 'pro' ||
        parsed.data.voiceRegion !== undefined;

      if (requestedProVoice) {
        const quota = await quotaService.getQuotaSnapshot(user);
        const hasProAccess =
          quota.plan === 'pro' ||
          quota.plan === 'unlimited' ||
          Boolean(quota.isUnlimited);

        if (!hasProAccess) {
          res.status(403).json({
            error: {
              code: 'PRO_REQUIRED',
              message:
                'Giọng đọc AI cao cấp (Nam/Nữ Miền Bắc & Miền Nam) chỉ dành riêng cho tài khoản Pro. Hãy nâng cấp để mở khóa.',
              messageEn:
                'Premium AI voices (regional Male/Female studio voices) require an active Pro subscription.',
              details: {
                upgradeRequired: true,
                currentPlan: quota.plan
              }
            }
          });
          return;
        }
      }

      const effectiveTier = requestedProVoice ? 'pro' : 'standard';
      const ttsInput = {
        text: normalizedText,
        language: effectiveLanguage,
        voiceGender: parsed.data.voiceGender,
        voiceTier: effectiveTier as 'standard' | 'pro',
        voiceRegion: requestedProVoice
          ? (parsed.data.voiceRegion ?? 'north')
          : undefined
      };

      let chargedCredits = 0;

      try {
        // 1. Check cached TTS MP3 & rate limit before charging credits
        let ttsResult = ttsService.getCached(ttsInput);
        let ttsCacheStatus: 'HIT' | 'MISS' = 'HIT';

        if (!ttsResult) {
          ttsCacheStatus = 'MISS';
          if (!ttsRateLimiter.isBypassed(user.email)) {
            const rateCheck = ttsRateLimiter.consume(user.uid);
            if (!rateCheck.allowed) {
              res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
              res.status(429).json({
                error: {
                  code: 'TTS_RATE_LIMITED',
                  retryAfterSeconds: rateCheck.retryAfterSeconds,
                  message: `Bạn đang tạo video quá nhanh. Vui lòng đợi ${rateCheck.retryAfterSeconds} giây.`,
                  messageEn: `Too many video voiceover requests. Please wait ${rateCheck.retryAfterSeconds} seconds.`
                }
              });
              return;
            }
          }
        }

        // 2. Atomically charge 5 credits for dubbed video voiceover render
        const creditCharge = await creditService.chargeCredits(
          user,
          'dubbed_video',
          {
            inputBytes: videoFile.buffer.length,
            metadata: {
              scriptId: parsed.data.scriptId ?? null,
              language: effectiveLanguage,
              voiceTier: effectiveTier
            }
          }
        );
        chargedCredits = creditCharge.amount;

        if (!ttsResult) {
          ttsResult = await ttsService.synthesize(ttsInput);
        }

        // 3. Merge synthesized AI voiceover MP3 with source video via ffmpeg
        const rendered = await videoVoiceoverService.renderVideoWithVoiceover({
          videoBuffer: videoFile.buffer,
          videoMimeType: resolvedVideoMime,
          audioBuffer: ttsResult.audioBuffer
        });

        res.status(200);
        res.setHeader('Content-Type', rendered.contentType);
        res.setHeader('Content-Length', String(rendered.videoBuffer.length));
        res.setHeader(
          'Content-Disposition',
          'attachment; filename="toorex-voiceover-video.mp4"'
        );
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-TTS-Cache', ttsCacheStatus);
        res.setHeader('X-TTS-Voice', ttsResult.voiceName);
        res.setHeader('X-TTS-Language', ttsResult.languageCode);
        res.setHeader('X-TTS-Tier', ttsResult.voiceTier);
        res.setHeader('X-TTS-Model', ttsResult.modelUsed);
        res.setHeader(
          'X-Credits-Balance',
          creditCharge.isUnlimited
            ? 'unlimited'
            : String(creditCharge.snapshot.balance)
        );
        res.setHeader('X-Credits-Charged', String(chargedCredits));
        if (ttsResult.voiceRegion) {
          res.setHeader('X-TTS-Region', ttsResult.voiceRegion);
        }
        res.send(rendered.videoBuffer);
      } catch (err: unknown) {
        if (respondIfCreditError(err, res)) {
          return;
        }
        if (chargedCredits > 0) {
          await creditService.refundCredits(
            user,
            chargedCredits,
            'dubbed_video',
            { reason: 'VIDEO_RENDER_FAILED' }
          );
        }
        console.error(
          '[VoiceScript AI Backend] /video/render-with-voiceover error:',
          err
        );
        res.status(502).json({
          error: {
            code: 'AI_PROCESSING_FAILED',
            message:
              'Không thể ghép giọng đọc AI vào video lúc này. Credit của bạn đã được hoàn lại tự động, vui lòng thử lại sau.',
            messageEn:
              'Could not merge AI voiceover into the video right now. Your credits were refunded automatically; please try again shortly.'
          }
        });
      }
    })
  );

  /**
   * Phase B — Direct-to-GCS Resumable Upload Init:
   * - Validates auth, plan file-size tier (FREE 50 MB / PRO 250 MB / UNLIMITED 500 MB),
   *   MIME type (MP4/MOV/M4V/WebM), and optional duration ceiling
   * - Returns a short-lived GCS Resumable Upload URL scoped to `uploads/{uid}/...`
   *   so large videos bypass Cloud Run's 32 MiB HTTP/1.1 body limit.
   */
  router.post(
    '/video/uploads/init',
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const parsed = directVideoUploadInitSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message:
              'Thiếu tên tệp hoặc dung lượng tệp video hợp lệ để khởi tạo tải lên.',
            messageEn:
              'Missing valid video fileName or fileSizeBytes to initialize upload.'
          }
        });
        return;
      }

      try {
        const result = await videoJobService.initDirectUpload(
          user,
          {
            fileName: parsed.data.fileName,
            mimeType: parsed.data.mimeType,
            fileSizeBytes: parsed.data.fileSizeBytes,
            durationSeconds: parsed.data.durationSeconds
          },
          req.header('origin') ?? undefined
        );
        res.status(200).json(result);
      } catch (err: unknown) {
        if (respondIfCreditError(err, res) || respondIfVideoJobError(err, res)) {
          return;
        }
        console.error('[Toorex Backend] /video/uploads/init error:', err);
        res.status(502).json({
          error: {
            code: 'STORAGE_UNAVAILABLE',
            message:
              'Không thể khởi tạo phiên tải video lên đám mây lúc này. Vui lòng thử lại sau.',
            messageEn:
              'Could not initialize cloud video upload session right now. Please try again.'
          }
        });
      }
    })
  );

  /**
   * Phase B — Create Async Video Job (`script` or `voiceover`):
   * - Validates GCS object ownership + metadata + plan size limits
   * - Charges credits atomically (enforces 402 INSUFFICIENT_CREDITS & PRO COST_CAP_EXCEEDED)
   * - Persists job to Firestore `video_jobs/{jobId}` with `status: 'queued'`
   * - Returns HTTP 202 Accepted immediately with `{ jobId, status, job, credits, quota? }`.
   */
  router.post(
    '/video/jobs',
    (req: Request, res: Response, next: NextFunction) => {
      const jobType =
        typeof req.body?.jobType === 'string' ? req.body.jobType : 'script';
      if (jobType === 'voiceover') {
        next();
        return;
      }
      rateLimiter.middleware()(req, res, next);
    },
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const parsed = createVideoJobSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message:
              'Tham số tạo tác vụ xử lý video không hợp lệ (kiểm tra objectPath, ngôn ngữ, phong cách hoặc nội dung lời đọc).',
            messageEn:
              'Invalid video job request parameters (check objectPath, language, writing style, or voiceover text).'
          }
        });
        return;
      }

      try {
        if (parsed.data.jobType === 'voiceover') {
          let resolvedText = (parsed.data.text ?? '').trim();
          let resolvedLang: OutputLanguage = parsed.data.outputLanguage;
          if (!resolvedText && parsed.data.scriptId) {
            const script = await storage.getScript(
              user.uid,
              parsed.data.scriptId
            );
            if (!script) {
              res.status(404).json({
                error: {
                  code: 'NOT_FOUND',
                  message: 'Không tìm thấy kịch bản đã lưu để lồng tiếng.',
                  messageEn: 'Saved script not found for voiceover.'
                }
              });
              return;
            }
            resolvedText = script.videoScript60s;
            resolvedLang = script.outputLanguage;
          }

          const created = await videoJobService.createVoiceoverJob(user, {
            objectPath: parsed.data.objectPath,
            fileName: parsed.data.fileName,
            mimeType: parsed.data.mimeType,
            scriptId: parsed.data.scriptId,
            text: resolvedText,
            outputLanguage: resolvedLang,
            voiceGender: parsed.data.voiceGender,
            voiceTier: parsed.data.voiceTier,
            voiceRegion: parsed.data.voiceRegion,
            durationSeconds: parsed.data.durationSeconds
          });

          res.status(202).json({
            jobId: created.job.id,
            status: created.job.status,
            job: created.job,
            credits: created.credits
          });
          return;
        }

        const created = await videoJobService.createScriptJob(user, {
          objectPath: parsed.data.objectPath,
          fileName: parsed.data.fileName,
          mimeType: parsed.data.mimeType,
          outputLanguage: parsed.data.outputLanguage,
          writingStyle: parsed.data.writingStyle,
          durationSeconds: parsed.data.durationSeconds
        });

        res.status(202).json({
          jobId: created.job.id,
          status: created.job.status,
          job: created.job,
          credits: created.credits,
          quota: created.quota
        });
      } catch (err: unknown) {
        if (respondIfCreditError(err, res) || respondIfVideoJobError(err, res)) {
          return;
        }
        console.error('[Toorex Backend] POST /video/jobs error:', err);
        res.status(502).json({
          error: {
            code: 'AI_PROCESSING_FAILED',
            message:
              'Không thể khởi tạo tác vụ xử lý video lúc này. Vui lòng thử lại sau.',
            messageEn:
              'Could not create video processing job right now. Please try again.'
          }
        });
      }
    })
  );

  /**
   * Phase B — Execute Queued Async Video Job (idempotent worker trigger):
   * - Atomically claims `queued -> processing` in Firestore transaction
   * - Keeps Cloud Run request CPU active until `completed` or `failed`
   * - Automatically refunds credits (`refund_ai_error`) and cleans `/tmp` on any failure.
   */
  router.post(
    '/video/jobs/:jobId/process',
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const jobId = String(req.params.jobId || '').trim();
      if (!jobId) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Thiếu mã tác vụ video (jobId).',
            messageEn: 'Missing video jobId.'
          }
        });
        return;
      }

      try {
        const result = await videoJobService.processJob(jobId, user);
        res.status(200).json({
          jobId: result.job.id,
          status: result.job.status,
          job: result.job,
          credits: result.credits,
          alreadyHandled: result.alreadyHandled
        });
      } catch (err: unknown) {
        if (respondIfCreditError(err, res) || respondIfVideoJobError(err, res)) {
          return;
        }
        console.error('[Toorex Backend] POST /video/jobs/:jobId/process error:', err);
        res.status(502).json({
          error: {
            code: 'AI_PROCESSING_FAILED',
            message: 'Không thể xử lý tác vụ video lúc này.',
            messageEn: 'Failed to process video job.'
          }
        });
      }
    })
  );

  /**
   * Phase B — Poll Async Video Job Status:
   * Returns current Firestore `video_jobs/{jobId}` state, progress %, resultScript (when completed),
   * download readiness, or localized error + refund flag (when failed).
   * Automatically invokes the stale-job watchdog so crashed/OOM'd workers transition to `failed`
   * and refund credits instead of remaining stuck in `processing`.
   */
  router.get(
    '/video/jobs/:jobId',
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const jobId = String(req.params.jobId || '').trim();
      try {
        const job = await videoJobService.getJobForUser(jobId, user.uid, user);
        const credits = await creditService.getCreditSnapshot(user);
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({ job, credits });
      } catch (err: unknown) {
        if (respondIfVideoJobError(err, res)) {
          return;
        }
        throw err;
      }
    })
  );

  /**
   * Phase B — Stream Finished Dubbed MP4 from GCS:
   * Streams `outputs/{uid}/{jobId}.mp4` using HTTP/1.1 chunked transfer encoding
   * (deliberately omitting `Content-Length` so Cloud Run's 32 MiB non-streaming HTTP/1
   * response cap does NOT abort 50–500 MB dubbed MP4 downloads!).
   */
  router.get(
    '/video/jobs/:jobId/download',
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const jobId = String(req.params.jobId || '').trim();
      try {
        const { job, fileName, streamResult } =
          await videoJobService.openJobDownloadForUser(jobId, user.uid);

        res.status(200);
        res.setHeader('Content-Type', streamResult.contentType || 'video/mp4');
        // Deliberately omit `Content-Length` so Node uses `Transfer-Encoding: chunked`
        // (unlimited streaming size on Cloud Run; setting Content-Length > 32 MiB triggers HTTP 500!)
        if (
          typeof streamResult.contentLength === 'number' &&
          streamResult.contentLength > 0
        ) {
          res.setHeader(
            'X-Output-Size-Bytes',
            String(streamResult.contentLength)
          );
        }
        if (job.encodeMode) {
          res.setHeader('X-Video-Encode-Mode', job.encodeMode);
        }
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${fileName}"`
        );
        res.setHeader('Cache-Control', 'no-store');
        if (job.ttsVoiceName) {
          res.setHeader('X-TTS-Voice', job.ttsVoiceName);
        }
        if (job.ttsCacheStatus) {
          res.setHeader('X-TTS-Cache', job.ttsCacheStatus);
        }
        res.flushHeaders();

        await new Promise<void>((resolve, reject) => {
          streamResult.stream.on('error', reject);
          res.on('finish', resolve);
          res.on('close', () => {
            const destroyable = streamResult.stream as NodeJS.ReadableStream & {
              destroy?: () => void;
            };
            destroyable.destroy?.();
            resolve();
          });
          streamResult.stream.pipe(res);
        });
      } catch (err: unknown) {
        if (res.headersSent) {
          res.end();
          return;
        }
        if (respondIfVideoJobError(err, res)) {
          return;
        }
        console.error('[Toorex Backend] GET /video/jobs/:jobId/download error:', err);
        res.status(502).json({
          error: {
            code: 'STORAGE_UNAVAILABLE',
            message: 'Không thể tải tệp video đã hoàn tất lúc này.',
            messageEn: 'Could not download completed video right now.'
          }
        });
      }
    })
  );

  /**
   * High-quality AI Text-to-Speech endpoint powered by Google Cloud Text-to-Speech:
   * - Free plan: Standard Neural2 voice only (returns HTTP 403 PRO_REQUIRED if requesting Pro voices/regions)
   * - Pro / Unlimited / ADMIN_TEST_EMAILS: Unlocks Gemini-TTS studio voices (Kore, Aoede, Charon, Puck, Zephyr)
   *   with Vietnamese North/South & Male/Female regional control
   * - Serves cached MP3s immediately (X-TTS-Cache: HIT) with ZERO credit cost and no rate-limit penalty
   * - Uncached Pro TTS synthesis charges 1 credit (auto-refunded on synthesis failure); Standard TTS is 0 credits
   */
  router.post(
    '/tts',
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const parsed = ttsBodySchema.safeParse(req.body ?? {});

      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message:
              'Dữ liệu yêu cầu đọc audio không hợp lệ (kiểm tra text, language, voiceGender, voiceTier, voiceRegion).',
            messageEn:
              'Invalid TTS payload (check text, language, voiceGender, voiceTier, and voiceRegion).'
          }
        });
        return;
      }

      const normalizedText = normalizeTtsText(parsed.data.text);
      if (normalizedText.length === 0) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Vui lòng cung cấp văn bản để chuyển thành giọng nói.',
            messageEn: 'Please provide non-empty text for audio synthesis.'
          }
        });
        return;
      }

      if (normalizedText.length > MAX_TTS_TEXT_CHARS) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: `Văn bản đọc audio vượt quá giới hạn an toàn ${MAX_TTS_TEXT_CHARS} ký tự.`,
            messageEn: `Text exceeds the ${MAX_TTS_TEXT_CHARS}-character safety limit for audio synthesis.`
          }
        });
        return;
      }

      const requestedProVoice =
        parsed.data.voiceTier === 'pro' ||
        parsed.data.voiceRegion !== undefined;

      if (requestedProVoice) {
        const quota = await quotaService.getQuotaSnapshot(user);
        const hasProAccess =
          quota.plan === 'pro' ||
          quota.plan === 'unlimited' ||
          Boolean(quota.isUnlimited);

        if (!hasProAccess) {
          res.status(403).json({
            error: {
              code: 'PRO_REQUIRED',
              message:
                'Giọng đọc AI cao cấp (Nam/Nữ Miền Bắc & Miền Nam) chỉ dành riêng cho tài khoản Pro. Hãy nâng cấp để mở khóa.',
              messageEn:
                'Premium AI voices (regional Male/Female studio voices) require an active Pro subscription.',
              details: {
                upgradeRequired: true,
                currentPlan: quota.plan
              }
            }
          });
          return;
        }
      }

      const effectiveTier = requestedProVoice ? 'pro' : 'standard';
      const ttsInput = {
        text: normalizedText,
        language: parsed.data.language,
        voiceGender: parsed.data.voiceGender,
        voiceTier: effectiveTier as 'standard' | 'pro',
        voiceRegion: requestedProVoice
          ? (parsed.data.voiceRegion ?? 'north')
          : undefined
      };

      const sendAudioResponse = (
        result: Awaited<ReturnType<TtsGenerator['synthesize']>>,
        cacheLabel: 'HIT' | 'MISS',
        creditsMeta?: { balanceHeader: string; charged: number }
      ) => {
        res.status(200);
        res.setHeader('Content-Type', result.contentType);
        res.setHeader('Content-Length', String(result.audioBuffer.length));
        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.setHeader('X-TTS-Cache', cacheLabel);
        res.setHeader('X-TTS-Voice', result.voiceName);
        res.setHeader('X-TTS-Language', result.languageCode);
        res.setHeader('X-TTS-Tier', result.voiceTier);
        res.setHeader('X-TTS-Model', result.modelUsed);
        if (creditsMeta) {
          res.setHeader('X-Credits-Balance', creditsMeta.balanceHeader);
          res.setHeader('X-Credits-Charged', String(creditsMeta.charged));
        } else {
          res.setHeader('X-Credits-Charged', '0');
        }
        if (result.voiceRegion) {
          res.setHeader('X-TTS-Region', result.voiceRegion);
        }
        res.setHeader('X-TTS-Key', result.cacheKey.slice(0, 16));
        res.send(result.audioBuffer);
      };

      // Cache hits return immediately with ZERO credit charge, ZERO Cloud TTS API cost, and no rate-limit penalty
      const cached = ttsService.getCached(ttsInput);
      if (cached) {
        const snap = await creditService.getCreditSnapshot(user);
        sendAudioResponse(cached, 'HIT', {
          balanceHeader: snap.isUnlimited ? 'unlimited' : String(snap.balance),
          charged: 0
        });
        return;
      }

      if (!ttsRateLimiter.isBypassed(user.email)) {
        const rateCheck = ttsRateLimiter.consume(user.uid);
        if (!rateCheck.allowed) {
          res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
          res.status(429).json({
            error: {
              code: 'TTS_RATE_LIMITED',
              retryAfterSeconds: rateCheck.retryAfterSeconds,
              message: `Bạn đang tạo âm thanh quá nhanh. Vui lòng đợi ${rateCheck.retryAfterSeconds} giây hoặc nghe lại các đoạn đã tải.`,
              messageEn: `Too many audio synthesis requests. Please wait ${rateCheck.retryAfterSeconds} seconds.`
            }
          });
          return;
        }
      }

      let chargedCredits = 0;
      let balanceHeader = '0';

      try {
        if (effectiveTier === 'pro') {
          const creditCharge = await creditService.chargeCredits(
            user,
            'tts_studio',
            {
              inputBytes: Buffer.byteLength(normalizedText, 'utf8'),
              metadata: {
                language: parsed.data.language,
                voiceGender: parsed.data.voiceGender,
                voiceRegion: ttsInput.voiceRegion ?? null
              }
            }
          );
          chargedCredits = creditCharge.amount;
          balanceHeader = creditCharge.isUnlimited
            ? 'unlimited'
            : String(creditCharge.snapshot.balance);
        } else {
          const snap = await creditService.getCreditSnapshot(user);
          balanceHeader = snap.isUnlimited ? 'unlimited' : String(snap.balance);
        }

        const result = await ttsService.synthesize(ttsInput);
        sendAudioResponse(result, result.cacheHit ? 'HIT' : 'MISS', {
          balanceHeader,
          charged: chargedCredits
        });
      } catch (err: unknown) {
        if (respondIfCreditError(err, res)) {
          return;
        }
        if (chargedCredits > 0) {
          await creditService.refundCredits(
            user,
            chargedCredits,
            'tts_studio',
            { reason: 'TTS_SYNTHESIS_FAILED' }
          );
        }
        console.error('[VoiceScript AI Backend] /tts error:', err);
        res.status(502).json({
          error: {
            code: 'TTS_SYNTHESIS_FAILED',
            message:
              'Không thể tạo giọng đọc AI lúc này. Credit của bạn đã được hoàn lại tự động.',
            messageEn:
              'AI voice synthesis is temporarily unavailable. Any charged credits were automatically refunded.'
          }
        });
      }
    })
  );

  /**
   * 1-tap Photos / Gallery MP4 audio card export endpoint:
   * - Reuses cached TTS MP3 audio when already generated (zero extra Cloud TTS calls!)
   * - Enforces the exact same PRO_REQUIRED (HTTP 403) gate and TTS rate limit
   * - Muxes MP3 audio with the minimalist VoiceScript AI branded cover into a Photos-ready
   *   H.264 + AAC + faststart MP4 video file with bounded LRU caching.
   */
  router.post(
    '/tts/video',
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const parsed = ttsBodySchema.safeParse(req.body ?? {});

      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message:
              'Dữ liệu xuất video audio không hợp lệ (kiểm tra text, language, voiceGender, voiceTier, voiceRegion).',
            messageEn:
              'Invalid audio-video export payload (check text, language, voiceGender, voiceTier, and voiceRegion).'
          }
        });
        return;
      }

      const normalizedText = normalizeTtsText(parsed.data.text);
      if (normalizedText.length === 0) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Vui lòng cung cấp văn bản để tạo file lưu vào Thư viện ảnh.',
            messageEn: 'Please provide non-empty text to export.'
          }
        });
        return;
      }

      if (normalizedText.length > MAX_TTS_TEXT_CHARS) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: `Văn bản vượt quá giới hạn an toàn ${MAX_TTS_TEXT_CHARS} ký tự.`,
            messageEn: `Text exceeds the ${MAX_TTS_TEXT_CHARS}-character safety limit.`
          }
        });
        return;
      }

      const requestedProVoice =
        parsed.data.voiceTier === 'pro' ||
        parsed.data.voiceRegion !== undefined;

      if (requestedProVoice) {
        const quota = await quotaService.getQuotaSnapshot(user);
        const hasProAccess =
          quota.plan === 'pro' ||
          quota.plan === 'unlimited' ||
          Boolean(quota.isUnlimited);

        if (!hasProAccess) {
          res.status(403).json({
            error: {
              code: 'PRO_REQUIRED',
              message:
                'Giọng đọc AI cao cấp (Nam/Nữ Miền Bắc & Miền Nam) chỉ dành riêng cho tài khoản Pro. Hãy nâng cấp để mở khóa.',
              messageEn:
                'Premium AI voices (regional Male/Female studio voices) require an active Pro subscription.',
              details: {
                upgradeRequired: true,
                currentPlan: quota.plan
              }
            }
          });
          return;
        }
      }

      const effectiveTier = requestedProVoice ? 'pro' : 'standard';
      const ttsInput = {
        text: normalizedText,
        language: parsed.data.language,
        voiceGender: parsed.data.voiceGender,
        voiceTier: effectiveTier as 'standard' | 'pro',
        voiceRegion: requestedProVoice
          ? (parsed.data.voiceRegion ?? 'north')
          : undefined
      };

      let chargedCredits = 0;

      try {
        // Reuse cached TTS MP3 directly (no Cloud TTS API call, no credit cost, no rate-limit penalty)
        let ttsResult = ttsService.getCached(ttsInput);
        let ttsCacheStatus: 'HIT' | 'MISS' = 'HIT';

        if (!ttsResult) {
          ttsCacheStatus = 'MISS';
          if (!ttsRateLimiter.isBypassed(user.email)) {
            const rateCheck = ttsRateLimiter.consume(user.uid);
            if (!rateCheck.allowed) {
              res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
              res.status(429).json({
                error: {
                  code: 'TTS_RATE_LIMITED',
                  retryAfterSeconds: rateCheck.retryAfterSeconds,
                  message: `Bạn đang tạo âm thanh quá nhanh. Vui lòng đợi ${rateCheck.retryAfterSeconds} giây.`,
                  messageEn: `Too many synthesis requests. Please wait ${rateCheck.retryAfterSeconds} seconds.`
                }
              });
              return;
            }
          }
          if (effectiveTier === 'pro') {
            const creditCharge = await creditService.chargeCredits(
              user,
              'tts_studio',
              {
                inputBytes: Buffer.byteLength(normalizedText, 'utf8'),
                metadata: {
                  source: 'tts_video',
                  language: parsed.data.language
                }
              }
            );
            chargedCredits = creditCharge.amount;
          }
          ttsResult = await ttsService.synthesize(ttsInput);
        }

        const videoResult = await ttsVideoService.renderMp4FromAudio({
          audioBuffer: ttsResult.audioBuffer,
          cacheKey: ttsResult.cacheKey
        });

        res.status(200);
        res.setHeader('Content-Type', videoResult.contentType);
        res.setHeader('Content-Length', String(videoResult.videoBuffer.length));
        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.setHeader(
          'Content-Disposition',
          'attachment; filename="toorex-audio.mp4"'
        );
        res.setHeader('X-TTS-Cache', ttsCacheStatus);
        res.setHeader(
          'X-TTS-Video-Cache',
          videoResult.cacheHit ? 'HIT' : 'MISS'
        );
        res.setHeader('X-TTS-Voice', ttsResult.voiceName);
        res.setHeader('X-TTS-Language', ttsResult.languageCode);
        res.setHeader('X-TTS-Tier', ttsResult.voiceTier);
        res.setHeader('X-TTS-Model', ttsResult.modelUsed);
        res.setHeader('X-Credits-Charged', String(chargedCredits));
        if (ttsResult.voiceRegion) {
          res.setHeader('X-TTS-Region', ttsResult.voiceRegion);
        }
        res.setHeader('X-TTS-Key', ttsResult.cacheKey.slice(0, 16));
        res.send(videoResult.videoBuffer);
      } catch (err: unknown) {
        if (respondIfCreditError(err, res)) {
          return;
        }
        if (chargedCredits > 0) {
          await creditService.refundCredits(
            user,
            chargedCredits,
            'tts_studio',
            { reason: 'TTS_VIDEO_EXPORT_FAILED' }
          );
        }
        console.error('[VoiceScript AI Backend] /tts/video error:', err);
        res.status(502).json({
          error: {
            code: 'TTS_VIDEO_EXPORT_FAILED',
            message:
              'Không thể tạo tệp lưu vào Thư viện ảnh lúc này. Vui lòng thử lại sau.',
            messageEn:
              'Could not prepare the Photos video file right now. Please try again shortly.'
          }
        });
      }
    })
  );

  router.get(
    '/history',
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const items = await storage.listScripts(user.uid, 100);
      res.status(200).json({ items });
    })
  );

  router.get(
    '/history/:id',
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const item = await storage.getScript(user.uid, String(req.params.id));
      if (!item) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Không tìm thấy bản ghi này.',
            messageEn: 'Script not found.'
          }
        });
        return;
      }
      res.status(200).json({ item });
    })
  );

  router.delete(
    '/history/:id',
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const deleted = await storage.deleteScript(user.uid, String(req.params.id));
      if (!deleted) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Không tìm thấy bản ghi để xóa.',
            messageEn: 'Script not found.'
          }
        });
        return;
      }
      res.status(200).json({ deleted: true });
    })
  );

  /**
   * Synchronize In-App Purchase entitlement from Apple App Store / Google Play / RevenueCat.
   * Strictly rejects external payment gateways; sandbox mode is disabled in production.
   */
  router.post(
    '/subscription/sync',
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const parsed = iapSyncSchema.safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message:
              'Chỉ hỗ trợ thanh toán In-App Purchase chuẩn của Apple App Store và Google Play.',
            messageEn:
              'Only official Apple App Store and Google Play In-App Purchases are supported.'
          }
        });
        return;
      }

      if (parsed.data.provider === 'sandbox' && config.nodeEnv === 'production') {
        res.status(403).json({
          error: {
            code: 'UNAUTHORIZED',
            message: 'Không cho phép chế độ nâng cấp thử nghiệm trên môi trường Production.',
            messageEn: 'Sandbox plan switching is disabled in production.'
          }
        });
        return;
      }

      const updatedUser = await storage.updateUserPlan(
        user.uid,
        parsed.data.plan,
        parsed.data.provider,
        parsed.data.expiresAt ?? null
      );

      if (!updatedUser) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Không tìm thấy tài khoản.',
            messageEn: 'Account not found.'
          }
        });
        return;
      }

      const credits =
        parsed.data.plan === 'pro'
          ? await creditService.grantOnPlanUpgrade(user, 'pro')
          : await creditService.getCreditSnapshot(updatedUser);
      const quota = await quotaService.getQuotaSnapshot(updatedUser);

      res.status(200).json({
        user: { ...updatedUser, creditBalance: credits.balance },
        quota: {
          ...quota,
          creditBalance: credits.balance,
          creditMonthlyAllowance: credits.monthlyAllowance
        },
        credits
      });
    })
  );

  /**
   * Permanent Account Deletion (Apple Guideline 5.1.1(v) & Google Play compliant).
   */
  router.delete(
    '/account',
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      await accountService.deleteAccount(user.uid);
      res.status(200).json({
        deleted: true,
        message:
          'Tài khoản và toàn bộ lịch sử dữ liệu của bạn đã được xóa vĩnh viễn.',
        messageEn:
          'Your account and all associated data have been permanently deleted.'
      });
    })
  );

  return router;
}
