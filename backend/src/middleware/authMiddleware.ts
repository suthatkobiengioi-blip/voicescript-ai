import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import admin from 'firebase-admin';
import { AppConfig } from '../config/env';
import { StorageRepository } from '../storage/storageRepository';
import { UserAccount } from '../types/domain';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: UserAccount;
    }
  }
}

interface LocalTokenPayload {
  uid: string;
  email: string;
  iat: number;
}

export class AuthService {
  private readonly localSecret: string;

  constructor(
    private readonly config: AppConfig,
    private readonly storage: StorageRepository
  ) {
    const configuredSecret =
      config.localAuthSecret?.trim() || process.env.LOCAL_AUTH_SECRET?.trim() || '';

    if (
      config.nodeEnv === 'production' &&
      config.authMode === 'local' &&
      (!configuredSecret || configuredSecret.startsWith('voicescript-local-'))
    ) {
      throw new Error(
        'LOCAL_AUTH_SECRET must be configured via Secret Manager in production.'
      );
    }

    this.localSecret =
      configuredSecret || `voicescript-local-${config.gcpProjectId}`;

    if (config.authMode === 'firebase' && admin.apps.length === 0) {
      admin.initializeApp({ projectId: config.gcpProjectId });
    }
  }

  signLocalToken(uid: string, email: string): string {
    const payload: LocalTokenPayload = {
      uid,
      email: email.trim().toLowerCase(),
      iat: Date.now()
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
      'base64url'
    );
    const sig = crypto
      .createHmac('sha256', this.localSecret)
      .update(encoded)
      .digest('base64url');
    return `${encoded}.${sig}`;
  }

  verifyLocalToken(token: string): LocalTokenPayload | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, providedSig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.localSecret)
      .update(encoded)
      .digest('base64url');

    const providedBuf = Buffer.from(providedSig);
    const expectedBuf = Buffer.from(expectedSig);
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return null;
    }

    try {
      const decoded = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8')
      ) as LocalTokenPayload;
      if (!decoded.uid || !decoded.email) return null;
      return decoded;
    } catch {
      return null;
    }
  }

  async createOrSignInLocalUser(
    email: string,
    displayName?: string
  ): Promise<{ user: UserAccount; token: string }> {
    const normalizedEmail = email.trim().toLowerCase();
    let user = await this.storage.getUserByEmail(normalizedEmail);

    if (!user) {
      const now = new Date().toISOString();
      const uid = `usr_${crypto
        .createHash('sha256')
        .update(`${normalizedEmail}:${Date.now()}:${crypto.randomUUID()}`)
        .digest('hex')
        .slice(0, 20)}`;

      user = await this.storage.upsertUser({
        uid,
        email: normalizedEmail,
        displayName: displayName?.trim() || normalizedEmail.split('@')[0],
        plan: 'free',
        subscriptionExpiresAt: null,
        createdAt: now,
        updatedAt: now
      });
    }

    const token = this.signLocalToken(user.uid, user.email);
    return { user, token };
  }

  async deleteAuthProviderUser(uid: string): Promise<void> {
    if (this.config.authMode !== 'firebase') return;
    try {
      await admin.auth().deleteUser(uid);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code !== 'auth/user-not-found') {
        throw err;
      }
    }
  }

  middleware() {
    return async (
      req: Request,
      res: Response,
      next: NextFunction
    ): Promise<void> => {
      try {
        const authHeader = req.headers.authorization || '';
        const match = authHeader.match(/^Bearer\s+(.+)$/i);
        if (!match) {
          res.status(401).json({
            error: {
              code: 'UNAUTHORIZED',
              message: 'Thiếu mã xác thực. Vui lòng đăng nhập lại.',
              messageEn: 'Missing authentication token. Please sign in again.'
            }
          });
          return;
        }

        const token = match[1].trim();
        let uid: string;
        let email: string;
        let displayName: string;

        if (this.config.authMode === 'firebase') {
          try {
            const decoded = await admin.auth().verifyIdToken(token);
            uid = decoded.uid;
            email = decoded.email || `${uid}@voicescript.local`;
            displayName = decoded.name || email.split('@')[0];
          } catch (tokenErr: unknown) {
            console.warn(
              '[VoiceScript AI Auth] Firebase token verification failed:',
              tokenErr
            );
            res.status(401).json({
              error: {
                code: 'UNAUTHORIZED',
                message: 'Xác thực thất bại. Vui lòng đăng nhập lại.',
                messageEn: 'Authentication failed. Please sign in again.'
              }
            });
            return;
          }
        } else {
          const decoded = this.verifyLocalToken(token);
          if (!decoded) {
            res.status(401).json({
              error: {
                code: 'UNAUTHORIZED',
                message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.',
                messageEn: 'Invalid or expired session token.'
              }
            });
            return;
          }
          uid = decoded.uid;
          email = decoded.email;
          displayName = email.split('@')[0];
        }

        if (await this.storage.isUserDeleted(uid)) {
          res.status(401).json({
            error: {
              code: 'ACCOUNT_DELETED',
              message: 'Tài khoản này đã bị xóa vĩnh viễn.',
              messageEn: 'This account has been permanently deleted.'
            }
          });
          return;
        }

        let user = await this.storage.getUser(uid);
        if (!user) {
          if (this.config.authMode === 'local') {
            res.status(401).json({
              error: {
                code: 'UNAUTHORIZED',
                message: 'Không tìm thấy tài khoản. Vui lòng đăng nhập lại.',
                messageEn: 'Account not found. Please sign in again.'
              }
            });
            return;
          }
          const now = new Date().toISOString();
          user = await this.storage.upsertUser({
            uid,
            email,
            displayName,
            plan: 'free',
            subscriptionExpiresAt: null,
            createdAt: now,
            updatedAt: now
          });
        }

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

        req.authUser = user;
        next();
      } catch (err: unknown) {
        console.error('[VoiceScript AI Auth] Storage/middleware error:', err);
        next(err);
      }
    };
  }
}
