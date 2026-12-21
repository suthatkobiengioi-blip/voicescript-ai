import { NextFunction, Request, Response } from 'express';
import {
  isAdminTestEmail,
  RATE_LIMIT_WINDOW_MS,
  TTS_RATE_LIMIT_MAX_REQUESTS,
  TTS_RATE_LIMIT_WINDOW_MS
} from '../config/env';

export interface RateLimitCheckResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * Enforces anti-spam rate limit: at most 1 AI processing request per minute per account.
 * Emails listed in ADMIN_TEST_EMAILS bypass this limit for rapid testing.
 */
export class AiRateLimiter {
  private readonly lastRequestAt = new Map<string, number>();

  constructor(
    private readonly windowMs: number = RATE_LIMIT_WINDOW_MS,
    private readonly nowMsFn: () => number = () => Date.now(),
    private readonly adminTestEmails: readonly string[] = []
  ) {}

  consume(uid: string): RateLimitCheckResult {
    const now = this.nowMsFn();
    const prev = this.lastRequestAt.get(uid);

    if (prev !== undefined) {
      const elapsed = now - prev;
      if (elapsed < this.windowMs) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((this.windowMs - elapsed) / 1000)
        );
        return { allowed: false, retryAfterSeconds };
      }
    }

    this.lastRequestAt.set(uid, now);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  clearUser(uid: string): void {
    this.lastRequestAt.delete(uid);
  }

  middleware() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const uid = req.authUser?.uid;
      if (!uid) {
        res.status(401).json({
          error: {
            code: 'UNAUTHORIZED',
            message: 'Vui lòng đăng nhập để tiếp tục.',
            messageEn: 'Authentication required.'
          }
        });
        return;
      }

      if (isAdminTestEmail(req.authUser?.email, this.adminTestEmails)) {
        next();
        return;
      }

      const check = this.consume(uid);
      if (!check.allowed) {
        res.setHeader('Retry-After', String(check.retryAfterSeconds));
        res.status(429).json({
          error: {
            code: 'RATE_LIMITED',
            retryAfterSeconds: check.retryAfterSeconds,
            message: `Bạn đang thao tác quá nhanh. Vui lòng đợi ${check.retryAfterSeconds} giây trước khi gửi yêu cầu AI tiếp theo (tối đa 1 yêu cầu/phút).`,
            messageEn: `Too many requests. Please wait ${check.retryAfterSeconds} seconds before your next AI request (max 1 request/minute).`
          }
        });
        return;
      }

      next();
    };
  }
}

/**
 * Sliding-window rate limiter dedicated to uncached Cloud TTS synthesis calls.
 * Allows listening to multiple script sections naturally while protecting against
 * scripted abuse. Cache hits bypass this limiter completely.
 */
export class TtsRateLimiter {
  private readonly requestTimestamps = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number = TTS_RATE_LIMIT_MAX_REQUESTS,
    private readonly windowMs: number = TTS_RATE_LIMIT_WINDOW_MS,
    private readonly nowMsFn: () => number = () => Date.now(),
    private readonly adminTestEmails: readonly string[] = []
  ) {}

  isBypassed(email?: string): boolean {
    return isAdminTestEmail(email, this.adminTestEmails);
  }

  consume(uid: string): RateLimitCheckResult {
    const now = this.nowMsFn();
    const cutoff = now - this.windowMs;
    const recent = (this.requestTimestamps.get(uid) ?? []).filter(
      (ts) => ts > cutoff
    );

    if (recent.length >= this.maxRequests) {
      const oldestInWindow = recent[0];
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldestInWindow + this.windowMs - now) / 1000)
      );
      this.requestTimestamps.set(uid, recent);
      return { allowed: false, retryAfterSeconds };
    }

    recent.push(now);
    this.requestTimestamps.set(uid, recent);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  clearUser(uid: string): void {
    this.requestTimestamps.delete(uid);
  }
}
