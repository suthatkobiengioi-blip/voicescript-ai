import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { z } from 'zod';
import { AuthService } from '../middleware/authMiddleware';
import {
  TwoFactorError,
  TwoFactorService
} from '../services/twoFactorService';

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    void fn(req, res, next).catch(next);
  };
}

const twoFactorCodeSchema = z.object({
  code: z.string().trim().min(4).max(32)
});

function handleTwoFactorError(err: unknown, res: Response, next: NextFunction) {
  if (err instanceof TwoFactorError) {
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

/**
 * Per-account 2FA (TOTP + 8 One-Time Recovery Codes) router.
 * Mounted at both `/api/auth/2fa` and `/auth/2fa`.
 */
export function createTwoFactorRouter(
  authService: AuthService,
  twoFactorService: TwoFactorService
): Router {
  const router = Router();

  router.use(authService.middleware());

  router.get(
    '/status',
    asyncHandler(async (req: Request, res: Response) => {
      const user = req.authUser!;
      const twoFactor = await twoFactorService.getPublicStatus(user.uid);
      res.status(200).json({ twoFactor });
    })
  );

  router.post(
    '/totp/setup',
    asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
      try {
        const user = req.authUser!;
        const result = await twoFactorService.setupTotp(user);
        res.status(200).json(result);
      } catch (err) {
        handleTwoFactorError(err, res, next);
      }
    })
  );

  router.post(
    '/totp/verify-enroll',
    asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
      const parsed = twoFactorCodeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Vui lòng nhập mã xác thực 6 chữ số hợp lệ.',
            messageEn: 'Please provide a valid 6-digit verification code.'
          }
        });
        return;
      }

      try {
        const user = req.authUser!;
        const result = await twoFactorService.verifyAndEnrollTotp(
          user,
          parsed.data.code
        );
        res.status(200).json(result);
      } catch (err) {
        handleTwoFactorError(err, res, next);
      }
    })
  );

  router.post(
    '/challenge',
    asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
      const parsed = twoFactorCodeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Vui lòng nhập mã TOTP 6 số hoặc mã khôi phục hợp lệ.',
            messageEn:
              'Please provide a valid 6-digit TOTP code or recovery code.'
          }
        });
        return;
      }

      try {
        const user = req.authUser!;
        const result = await twoFactorService.verifyChallenge(
          user,
          parsed.data.code
        );
        res.status(200).json(result);
      } catch (err) {
        handleTwoFactorError(err, res, next);
      }
    })
  );

  router.post(
    '/disable',
    asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
      const parsed = twoFactorCodeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message:
              'Vui lòng nhập mã TOTP 6 số hoặc mã khôi phục để tắt 2FA.',
            messageEn:
              'Please provide a valid 6-digit TOTP code or recovery code to disable 2FA.'
          }
        });
        return;
      }

      try {
        const user = req.authUser!;
        const result = await twoFactorService.disableTotp(
          user,
          parsed.data.code
        );
        res.status(200).json(result);
      } catch (err) {
        handleTwoFactorError(err, res, next);
      }
    })
  );

  return router;
}
