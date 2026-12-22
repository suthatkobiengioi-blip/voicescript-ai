import crypto from 'node:crypto';
import { AppConfig } from '../config/env';
import { StorageRepository } from '../storage/storageRepository';
import {
  ApiErrorCode,
  EmailVerificationRecord,
  UserAccount
} from '../types/domain';

export const EMAIL_OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const EMAIL_OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const EMAIL_OTP_SEND_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const EMAIL_OTP_MAX_SENDS_PER_WINDOW = 5;
export const EMAIL_OTP_MAX_VERIFY_ATTEMPTS = 5;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

export class EmailAuthError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: ApiErrorCode,
    public readonly messageVi: string,
    public readonly messageEn: string,
    public readonly retryAfterSeconds?: number
  ) {
    super(messageEn);
    this.name = 'EmailAuthError';
  }
}

export interface EmailOtpSender {
  sendVerificationOtp(params: {
    to: string;
    code: string;
    ttlMinutes: number;
  }): Promise<{ deliveryMode: 'email' | 'sandbox' }>;
}

export interface EmailOtpDispatchResult {
  email: string;
  maskedEmail: string;
  resendAfterSeconds: number;
  ttlSeconds: number;
  deliveryMode: 'email' | 'sandbox';
  /**
   * Populated ONLY when AUTH_MODE=local and no live SMTP/Resend provider is configured,
   * allowing Expo Go testers to complete the full 6-digit OTP verification flow safely.
   */
  sandboxOtpCode?: string;
}

export function sanitizeUserForClient(
  user: UserAccount
): Omit<UserAccount, 'passwordHash' | 'passwordSalt'> {
  const { passwordHash: _hash, passwordSalt: _salt, ...safe } = user;
  void _hash;
  void _salt;
  return {
    ...safe,
    emailVerified: Boolean(safe.emailVerified)
  };
}

export function maskEmailAddress(email: string): string {
  const normalized = email.trim().toLowerCase();
  const [local, domain] = normalized.split('@');
  if (!local || !domain) return normalized;
  if (local.length <= 2) {
    return `${local[0]}***@${domain}`;
  }
  return `${local.slice(0, 2)}***@${domain}`;
}

export function hashSecretValue(value: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto
    .scryptSync(value, salt, 32, SCRYPT_PARAMS)
    .toString('hex');
  return { salt, hash };
}

export function verifySecretValue(
  value: string,
  salt: string,
  expectedHashHex: string
): boolean {
  const derived = crypto.scryptSync(value, salt, 32, SCRYPT_PARAMS);
  const stored = Buffer.from(expectedHashHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

export function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100_000, 1_000_000));
}

export function normalizeOtpCodeInput(raw: string): string {
  return raw.replace(/[\s-]+/g, '').trim();
}

export class ResendOrSandboxEmailSender implements EmailOtpSender {
  constructor(private readonly config: AppConfig) {}

  async sendVerificationOtp(params: {
    to: string;
    code: string;
    ttlMinutes: number;
  }): Promise<{ deliveryMode: 'email' | 'sandbox' }> {
    if (!this.config.resendApiKey) {
      return { deliveryMode: 'sandbox' };
    }

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.resendApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: this.config.emailFrom,
        to: [params.to],
        subject: 'Mã xác minh email Toorex / Toorex Email Verification Code',
        text: `Mã xác minh 6 số của bạn là: ${params.code}\nMã có hiệu lực trong ${params.ttlMinutes} phút.\n\nYour 6-digit Toorex verification code is: ${params.code}\nExpires in ${params.ttlMinutes} minutes.`
      })
    });

    if (!res.ok) {
      throw new EmailAuthError(
        502,
        'INTERNAL_ERROR',
        'Không thể gửi email xác minh lúc này. Vui lòng thử lại sau.',
        'Failed to deliver verification email right now. Please try again shortly.'
      );
    }

    return { deliveryMode: 'email' };
  }
}

export class EmailVerificationService {
  private readonly sender: EmailOtpSender;

  constructor(
    private readonly config: AppConfig,
    private readonly storage: StorageRepository,
    private readonly nowMsFn: () => number = () => Date.now(),
    sender?: EmailOtpSender
  ) {
    this.sender = sender ?? new ResendOrSandboxEmailSender(config);
  }

  getDefaultDeliveryMode(): 'email' | 'sandbox' {
    return this.config.resendApiKey ? 'email' : 'sandbox';
  }

  async registerWithEmail(params: {
    email: string;
    password: string;
    displayName?: string;
  }): Promise<EmailOtpDispatchResult> {
    const normalizedEmail = params.email.trim().toLowerCase();
    const password = params.password;

    if (password.length < 8 || password.length > 128) {
      throw new EmailAuthError(
        400,
        'INVALID_INPUT',
        'Mật khẩu phải có từ 8 đến 128 ký tự.',
        'Password must be between 8 and 128 characters.'
      );
    }

    const existing = await this.storage.getUserByEmail(normalizedEmail);
    if (existing && existing.emailVerified && existing.passwordHash) {
      throw new EmailAuthError(
        409,
        'EMAIL_ALREADY_EXISTS',
        'Email này đã được đăng ký. Vui lòng chuyển sang tab Đăng nhập.',
        'This email is already registered. Please switch to Sign In.'
      );
    }

    const { salt, hash } = hashSecretValue(password);
    const nowIso = new Date(this.nowMsFn()).toISOString();

    let user: UserAccount;
    if (existing) {
      user = await this.storage.upsertUser({
        ...existing,
        displayName:
          params.displayName?.trim() ||
          existing.displayName ||
          normalizedEmail.split('@')[0],
        emailVerified: false,
        authProvider: 'email',
        passwordSalt: salt,
        passwordHash: hash,
        updatedAt: nowIso
      });
    } else {
      const uid = `usr_${crypto
        .createHash('sha256')
        .update(`${normalizedEmail}:${this.nowMsFn()}:${crypto.randomUUID()}`)
        .digest('hex')
        .slice(0, 20)}`;

      user = await this.storage.upsertUser({
        uid,
        email: normalizedEmail,
        displayName:
          params.displayName?.trim() || normalizedEmail.split('@')[0],
        plan: 'free',
        emailVerified: false,
        authProvider: 'email',
        passwordSalt: salt,
        passwordHash: hash,
        subscriptionExpiresAt: null,
        createdAt: nowIso,
        updatedAt: nowIso
      });
    }

    return this.issueAndSendOtp(user, false);
  }

  async loginWithEmail(params: {
    email: string;
    password: string;
  }): Promise<
    | { verificationRequired: false; user: UserAccount }
    | ({ verificationRequired: true } & EmailOtpDispatchResult)
  > {
    const normalizedEmail = params.email.trim().toLowerCase();
    const password = params.password;

    const existing = await this.storage.getUserByEmail(normalizedEmail);
    if (!existing) {
      throw new EmailAuthError(
        401,
        'INVALID_CREDENTIALS',
        'Email hoặc mật khẩu không đúng. Nếu chưa có tài khoản, hãy chuyển sang tab Đăng ký.',
        'Invalid email or password. If you are new, please switch to Sign Up.'
      );
    }

    if (await this.storage.isUserDeleted(existing.uid)) {
      throw new EmailAuthError(
        401,
        'ACCOUNT_DELETED',
        'Tài khoản này đã bị xóa vĩnh viễn.',
        'This account has been permanently deleted.'
      );
    }

    let user = existing;

    if (existing.passwordHash && existing.passwordSalt) {
      const passwordMatches = verifySecretValue(
        password,
        existing.passwordSalt,
        existing.passwordHash
      );
      if (!passwordMatches) {
        throw new EmailAuthError(
          401,
          'INVALID_CREDENTIALS',
          'Email hoặc mật khẩu không đúng.',
          'Invalid email or password.'
        );
      }
    } else {
      // Legacy local account created before password support: bind password & enforce email OTP verification
      if (password.length < 8 || password.length > 128) {
        throw new EmailAuthError(
          400,
          'INVALID_INPUT',
          'Mật khẩu phải có từ 8 đến 128 ký tự.',
          'Password must be between 8 and 128 characters.'
        );
      }
      const { salt, hash } = hashSecretValue(password);
      user = await this.storage.upsertUser({
        ...existing,
        emailVerified: false,
        authProvider: 'email',
        passwordSalt: salt,
        passwordHash: hash,
        updatedAt: new Date(this.nowMsFn()).toISOString()
      });
    }

    if (!user.emailVerified) {
      const dispatch = await this.issueAndSendOtp(user, true);
      return {
        verificationRequired: true,
        ...dispatch
      };
    }

    return {
      verificationRequired: false,
      user
    };
  }

  async sendOtpForEmail(email: string): Promise<EmailOtpDispatchResult> {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.storage.getUserByEmail(normalizedEmail);
    if (!user) {
      throw new EmailAuthError(
        404,
        'NOT_FOUND',
        'Không tìm thấy tài khoản với địa chỉ email này.',
        'No account found for this email address.'
      );
    }
    if (user.emailVerified) {
      throw new EmailAuthError(
        400,
        'INVALID_INPUT',
        'Email này đã được xác minh trước đó.',
        'This email address is already verified.'
      );
    }
    return this.issueAndSendOtp(user, false);
  }

  private async issueAndSendOtp(
    user: UserAccount,
    reuseCooldownGracefully: boolean
  ): Promise<EmailOtpDispatchResult> {
    const nowMs = this.nowMsFn();
    const nowIso = new Date(nowMs).toISOString();
    const existing = await this.storage.getEmailVerificationRecord(user.uid);

    if (existing) {
      const resendAtMs = Date.parse(existing.resendAvailableAt);
      if (Number.isFinite(resendAtMs) && nowMs < resendAtMs) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((resendAtMs - nowMs) / 1000)
        );
        if (reuseCooldownGracefully) {
          const expiresAtMs = Date.parse(existing.expiresAt);
          return {
            email: user.email,
            maskedEmail: maskEmailAddress(user.email),
            resendAfterSeconds: retryAfterSeconds,
            ttlSeconds: Math.max(
              1,
              Math.ceil((expiresAtMs - nowMs) / 1000)
            ),
            deliveryMode: this.getDefaultDeliveryMode()
          };
        }
        throw new EmailAuthError(
          429,
          'EMAIL_OTP_RATE_LIMITED',
          `Vui lòng đợi ${retryAfterSeconds} giây trước khi gửi lại mã xác minh.`,
          `Please wait ${retryAfterSeconds} seconds before requesting another verification code.`,
          retryAfterSeconds
        );
      }

      const windowStartMs = Date.parse(existing.sendCountWindowStart);
      const insideWindow =
        Number.isFinite(windowStartMs) &&
        nowMs - windowStartMs < EMAIL_OTP_SEND_WINDOW_MS;

      if (
        insideWindow &&
        existing.sendCountInWindow >= EMAIL_OTP_MAX_SENDS_PER_WINDOW
      ) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil(
            (windowStartMs + EMAIL_OTP_SEND_WINDOW_MS - nowMs) / 1000
          )
        );
        throw new EmailAuthError(
          429,
          'EMAIL_OTP_RATE_LIMITED',
          `Bạn đã yêu cầu gửi mã quá nhiều lần. Vui lòng thử lại sau ${retryAfterSeconds} giây.`,
          `Too many verification code requests. Please try again in ${retryAfterSeconds} seconds.`,
          retryAfterSeconds
        );
      }
    }

    const code = generateSixDigitOtp();
    const { salt, hash } = hashSecretValue(code);
    const windowStartMs = existing
      ? Date.parse(existing.sendCountWindowStart)
      : Number.NaN;
    const insideWindow =
      Number.isFinite(windowStartMs) &&
      nowMs - windowStartMs < EMAIL_OTP_SEND_WINDOW_MS;

    const record: EmailVerificationRecord = {
      uid: user.uid,
      email: user.email.trim().toLowerCase(),
      codeSalt: salt,
      codeHash: hash,
      expiresAt: new Date(nowMs + EMAIL_OTP_TTL_MS).toISOString(),
      attempts: 0,
      resendAvailableAt: new Date(
        nowMs + EMAIL_OTP_RESEND_COOLDOWN_MS
      ).toISOString(),
      sendCountWindowStart: insideWindow
        ? existing!.sendCountWindowStart
        : nowIso,
      sendCountInWindow: insideWindow
        ? (existing?.sendCountInWindow ?? 0) + 1
        : 1,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso
    };

    const delivery = await this.sender.sendVerificationOtp({
      to: user.email,
      code,
      ttlMinutes: Math.round(EMAIL_OTP_TTL_MS / 60_000)
    });

    await this.storage.saveEmailVerificationRecord(record);

    return {
      email: user.email,
      maskedEmail: maskEmailAddress(user.email),
      resendAfterSeconds: Math.round(EMAIL_OTP_RESEND_COOLDOWN_MS / 1000),
      ttlSeconds: Math.round(EMAIL_OTP_TTL_MS / 1000),
      deliveryMode: delivery.deliveryMode,
      ...(delivery.deliveryMode === 'sandbox' && this.config.authMode === 'local'
        ? { sandboxOtpCode: code }
        : {})
    };
  }

  async verifyOtpForEmail(email: string, rawCode: string): Promise<UserAccount> {
    const normalizedEmail = email.trim().toLowerCase();
    const code = normalizeOtpCodeInput(rawCode);

    if (!/^\d{6}$/.test(code)) {
      throw new EmailAuthError(
        400,
        'EMAIL_OTP_INVALID',
        'Vui lòng nhập đủ 6 chữ số mã xác minh.',
        'Please enter a valid 6-digit verification code.'
      );
    }

    const user = await this.storage.getUserByEmail(normalizedEmail);
    if (!user) {
      throw new EmailAuthError(
        404,
        'NOT_FOUND',
        'Không tìm thấy tài khoản với email này.',
        'Account not found for this email.'
      );
    }

    const record = await this.storage.getEmailVerificationRecord(user.uid);
    if (!record) {
      throw new EmailAuthError(
        400,
        'EMAIL_OTP_EXPIRED',
        'Chưa có mã xác minh hợp lệ. Vui lòng bấm "Gửi lại mã".',
        'No active verification code found. Please tap "Resend code".'
      );
    }

    const nowMs = this.nowMsFn();
    const expiresAtMs = Date.parse(record.expiresAt);
    if (!Number.isFinite(expiresAtMs) || nowMs > expiresAtMs) {
      await this.storage.deleteEmailVerificationRecord(user.uid);
      throw new EmailAuthError(
        400,
        'EMAIL_OTP_EXPIRED',
        'Mã xác minh đã hết hạn (quá 10 phút). Vui lòng bấm "Gửi lại mã".',
        'Verification code expired (over 10 minutes). Please request a new code.'
      );
    }

    if (record.attempts >= EMAIL_OTP_MAX_VERIFY_ATTEMPTS) {
      throw new EmailAuthError(
        429,
        'EMAIL_OTP_LOCKED',
        'Bạn đã nhập sai quá 5 lần. Vui lòng bấm "Gửi lại mã" để nhận mã mới.',
        'Too many incorrect attempts (max 5). Please request a fresh verification code.'
      );
    }

    const matches = verifySecretValue(code, record.codeSalt, record.codeHash);
    if (!matches) {
      const nextAttempts = record.attempts + 1;
      await this.storage.saveEmailVerificationRecord({
        ...record,
        attempts: nextAttempts,
        updatedAt: new Date(nowMs).toISOString()
      });

      if (nextAttempts >= EMAIL_OTP_MAX_VERIFY_ATTEMPTS) {
        throw new EmailAuthError(
          429,
          'EMAIL_OTP_LOCKED',
          'Bạn đã nhập sai 5 lần liên tiếp. Mã hiện tại đã bị khóa — vui lòng bấm "Gửi lại mã".',
          '5 consecutive wrong attempts. This code is locked — please request a new code.'
        );
      }

      const remaining = EMAIL_OTP_MAX_VERIFY_ATTEMPTS - nextAttempts;
      throw new EmailAuthError(
        401,
        'EMAIL_OTP_INVALID',
        `Mã xác minh 6 số không đúng (còn ${remaining} lần thử).`,
        `Invalid 6-digit verification code (${remaining} attempts left).`
      );
    }

    // Success: mark emailVerified=true in Firestore and delete single-use OTP record
    const verifiedUser = await this.storage.upsertUser({
      ...user,
      emailVerified: true,
      updatedAt: new Date(nowMs).toISOString()
    });
    await this.storage.deleteEmailVerificationRecord(user.uid);
    return verifiedUser;
  }
}
