import { NextFunction, Request, RequestHandler, Response } from 'express';
import { AppConfig, isAdminTestEmail } from '../config/env';
import { AuthService } from './authMiddleware';

/**
 * Authorization middleware requiring an authenticated user whose email is listed
 * in `ADMIN_TEST_EMAILS`. Returns HTTP 401 when unauthenticated (via AuthService)
 * and HTTP 403 FORBIDDEN when authenticated as a non-admin account.
 */
export function requireAdmin(
  authService: AuthService,
  config: Pick<AppConfig, 'adminTestEmails'>
): RequestHandler[] {
  const verifyAdminRole: RequestHandler = (
    req: Request,
    res: Response,
    next: NextFunction
  ): void => {
    const user = req.authUser;
    if (!user) {
      res.status(401).json({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Thiếu mã xác thực. Vui lòng đăng nhập lại.',
          messageEn: 'Missing authentication token. Please sign in again.'
        }
      });
      return;
    }

    if (user.disabled) {
      res.status(403).json({
        error: {
          code: 'ACCOUNT_DISABLED',
          message: 'Tài khoản quản trị này đang bị khóa.',
          messageEn: 'This administrator account has been disabled.'
        }
      });
      return;
    }

    if (!isAdminTestEmail(user.email, config.adminTestEmails)) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'Tài khoản này không có quyền quản trị viên Toorex.',
          messageEn: 'This account does not have Toorex admin privileges.'
        }
      });
      return;
    }

    next();
  };

  return [authService.middleware(), verifyAdminRole];
}
