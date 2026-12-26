import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { z } from 'zod';
import { AppConfig, PLAN_POLICIES } from '../config/env';
import { AuthService } from '../middleware/authMiddleware';
import { createMaintenanceGuard } from '../middleware/maintenanceMiddleware';
import { CreditService } from '../services/creditService';
import {
  EmailAuthError,
  EmailVerificationService,
  sanitizeUserForClient
} from '../services/emailVerificationService';
import { QuotaService } from '../services/quotaService';
import { TwoFactorService } from '../services/twoFactorService';

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    void fn(req, res, next).catch(next);
  };
}

const registerSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
  displayName: z.string().trim().min(1).max(80).optional()
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128)
});

const sendOtpSchema = z.object({
  email: z.string().trim().email()
});

const verifyOtpSchema = z.object({
  email: z.string().trim().email(),
  code: z.string().trim().min(4).max(16)
});

function handleEmailAuthError(
  err: unknown,
  res: Response,
  next: NextFunction
) {
  if (err instanceof EmailAuthError) {
    if (err.retryAfterSeconds) {
      res.setHeader('Retry-After', String(err.retryAfterSeconds));
    }
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.messageVi,
        messageEn: err.messageEn,
        ...(err.retryAfterSeconds
          ? { retryAfterSeconds: err.retryAfterSeconds }
          : {})
      }
    });
    return;
  }
  next(err);
}

export interface EmailAuthRouterDeps {
  config: AppConfig;
  authService: AuthService;
  quotaService: QuotaService;
  creditService?: CreditService;
  twoFactorService: TwoFactorService;
  emailVerificationService: EmailVerificationService;
}

/**
 * Public Email+Password + Mandatory 6-Digit Email OTP Verification routes
 * + Milestone 2 Google Sign-In readiness endpoint.
 * Mounted at both `/api/auth` and `/auth`.
 */
export function createEmailAuthRouter(deps: EmailAuthRouterDeps): Router {
  const router = Router();
  const {
    config,
    authService,
    quotaService,
    creditService,
    twoFactorService,
    emailVerificationService
  } = deps;
  const maintenanceGuard = createMaintenanceGuard(config);

  router.post(
    '/register',
    maintenanceGuard,
    asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message:
              'Vui lòng nhập email hợp lệ và mật khẩu từ 8 ký tự trở lên.',
            messageEn:
              'Please enter a valid email and a password of at least 8 characters.'
          }
        });
        return;
      }

      try {
        const dispatch = await emailVerificationService.registerWithEmail({
          email: parsed.data.email,
          password: parsed.data.password,
          displayName: parsed.data.displayName
        });
        res.status(200).json({
          verificationRequired: true,
          ...dispatch
        });
      } catch (err) {
        handleEmailAuthError(err, res, next);
      }
    })
  );

  router.post(
    '/login',
    asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Vui lòng nhập địa chỉ email và mật khẩu hợp lệ.',
            messageEn: 'Please provide a valid email address and password.'
          }
        });
        return;
      }

      try {
        const result = await emailVerificationService.loginWithEmail({
          email: parsed.data.email,
          password: parsed.data.password
        });

        if (result.verificationRequired) {
          res.status(200).json(result);
          return;
        }

        const user = result.user;
        if (user.disabled) {
          res.status(403).json({
            error: {
              code: 'ACCOUNT_DISABLED',
              message:
                'Tài khoản này đang bị tạm khóa. Vui lòng liên hệ support@toorex.com.au.',
              messageEn:
                'This account is currently disabled. Please contact support@toorex.com.au.'
            }
          });
          return;
        }
        const token = authService.signLocalToken(user.uid, user.email);
        const [quota, twoFactor, credits] = await Promise.all([
          quotaService.getQuotaSnapshot(user),
          twoFactorService.getPublicStatus(user.uid),
          creditService ? creditService.getCreditSnapshot(user) : Promise.resolve(undefined)
        ]);
        const safeUser = sanitizeUserForClient({
          ...user,
          plan: quota.plan,
          ...(credits ? { creditBalance: credits.balance } : {})
        });

        res.status(200).json({
          verificationRequired: false,
          token,
          user: safeUser,
          quota: credits
            ? {
                ...quota,
                creditBalance: credits.balance,
                creditMonthlyAllowance: credits.monthlyAllowance
              }
            : quota,
          ...(credits ? { credits } : {}),
          twoFactor,
          requiresTwoFactor: twoFactor.enabled,
          policies: PLAN_POLICIES,
          legal: {
            privacyPolicyUrl: config.privacyPolicyUrl,
            termsOfUseUrl: config.termsOfUseUrl
          }
        });
      } catch (err) {
        handleEmailAuthError(err, res, next);
      }
    })
  );

  router.post(
    '/email/send-otp',
    asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
      const parsed = sendOtpSchema.safeParse(req.body);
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

      try {
        const dispatch = await emailVerificationService.sendOtpForEmail(
          parsed.data.email
        );
        res.status(200).json({
          sent: true,
          ...dispatch
        });
      } catch (err) {
        handleEmailAuthError(err, res, next);
      }
    })
  );

  router.post(
    '/email/verify-otp',
    asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
      const parsed = verifyOtpSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'EMAIL_OTP_INVALID',
            message: 'Vui lòng nhập email và mã xác minh 6 chữ số hợp lệ.',
            messageEn:
              'Please provide your email and a valid 6-digit verification code.'
          }
        });
        return;
      }

      try {
        const verifiedUser = await emailVerificationService.verifyOtpForEmail(
          parsed.data.email,
          parsed.data.code
        );
        const token = authService.signLocalToken(
          verifiedUser.uid,
          verifiedUser.email
        );
        const [quota, twoFactor, credits] = await Promise.all([
          quotaService.getQuotaSnapshot(verifiedUser),
          twoFactorService.getPublicStatus(verifiedUser.uid),
          creditService
            ? creditService.getCreditSnapshot(verifiedUser)
            : Promise.resolve(undefined)
        ]);
        const safeUser = sanitizeUserForClient({
          ...verifiedUser,
          plan: quota.plan,
          ...(credits ? { creditBalance: credits.balance } : {})
        });

        res.status(200).json({
          verified: true,
          token,
          user: safeUser,
          quota: credits
            ? {
                ...quota,
                creditBalance: credits.balance,
                creditMonthlyAllowance: credits.monthlyAllowance
              }
            : quota,
          ...(credits ? { credits } : {}),
          twoFactor,
          requiresTwoFactor: twoFactor.enabled,
          policies: PLAN_POLICIES,
          legal: {
            privacyPolicyUrl: config.privacyPolicyUrl,
            termsOfUseUrl: config.termsOfUseUrl
          }
        });
      } catch (err) {
        handleEmailAuthError(err, res, next);
      }
    })
  );

  /**
   * Milestone 2 Google Sign-In OAuth / Firebase Auth endpoint.
   * Keeps AUTH_MODE=local untouched until Google OAuth Client ID is enabled.
   */
  router.post('/google', (_req: Request, res: Response) => {
    if (!config.googleSignInEnabled || !config.googleOAuthClientId) {
      res.status(501).json({
        error: {
          code: 'GOOGLE_SIGN_IN_NOT_CONFIGURED',
          message:
            'Đăng nhập nhanh bằng Google (Firebase Auth / OAuth) đang chờ cấu hình Client ID cho Mốc 2. Vui lòng dùng Email & Mật khẩu bên dưới.',
          messageEn:
            'Google Sign-In (Firebase Auth / OAuth) is pending Milestone 2 Client ID setup. Please use Email & Password below.'
        }
      });
      return;
    }

    res.status(501).json({
      error: {
        code: 'GOOGLE_SIGN_IN_NOT_CONFIGURED',
        message:
          'Vui lòng hoàn tất liên kết Firebase Auth để kích hoạt đăng nhập bằng Google.',
        messageEn:
          'Complete Firebase Auth integration to activate Google Sign-In.'
      }
    });
  });

  return router;
}
