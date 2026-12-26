import crypto from 'node:crypto';
import { AppConfig } from '../config/env';
import { StorageRepository } from '../storage/storageRepository';
import {
  ApiErrorCode,
  RecoveryCodeRecord,
  TwoFactorPublicStatus,
  UserAccount,
  UserTwoFactorRecord
} from '../types/domain';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;
const TOTP_WINDOW_STEPS = 1; // +/- 30s clock skew
const RECOVERY_CODE_COUNT = 8;
const TWO_FACTOR_ISSUER = 'Toorex';
const CHALLENGE_MAX_FAILED_ATTEMPTS = 5;
const CHALLENGE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

export class TwoFactorError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: ApiErrorCode,
    public readonly messageVi: string,
    public readonly messageEn: string,
    public readonly retryAfterSeconds?: number
  ) {
    super(messageEn);
    this.name = 'TwoFactorError';
  }
}

/**
 * RFC 4648 Base32 encoding (uppercase, no padding) for TOTP secrets.
 */
export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

/**
 * RFC 4648 Base32 decoding (case-insensitive, ignores spaces/dashes/padding).
 */
export function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[\s=-]+/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) {
      throw new Error(`Invalid Base32 character: ${ch}`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/**
 * Generates a cryptographically strong 160-bit Base32 TOTP secret.
 */
export function generateTotpSecret(byteLength = 20): string {
  return base32Encode(crypto.randomBytes(byteLength));
}

export function formatManualSecret(secret: string): string {
  return secret.replace(/(.{4})/g, '$1 ').trim();
}

export function buildOtpAuthUri(params: {
  issuer?: string;
  accountName: string;
  secret: string;
}): string {
  const issuer = params.issuer ?? TWO_FACTOR_ISSUER;
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(params.accountName.trim().toLowerCase())}`;
  const query = new URLSearchParams({
    secret: params.secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS)
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

/**
 * RFC 6238 TOTP code generation (HMAC-SHA1, 6 digits, 30-second period).
 */
export function generateTotpCode(
  secretBase32: string,
  timestampMs: number = Date.now(),
  stepSeconds: number = TOTP_STEP_SECONDS,
  digits: number = TOTP_DIGITS
): string {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const modulo = 10 ** digits;
  return String(binary % modulo).padStart(digits, '0');
}

export function normalizeTotpInput(raw: string): string {
  return raw.replace(/[\s-]+/g, '').trim();
}

export function verifyTotpCode(
  secretBase32: string,
  rawCode: string,
  options?: {
    timestampMs?: number;
    windowSteps?: number;
    lastUsedStep?: number | null;
  }
): { valid: boolean; matchedStep: number | null; replayed: boolean } {
  const code = normalizeTotpInput(rawCode);
  if (!/^\d{6}$/.test(code)) {
    return { valid: false, matchedStep: null, replayed: false };
  }

  const nowMs = options?.timestampMs ?? Date.now();
  const windowSteps = options?.windowSteps ?? TOTP_WINDOW_STEPS;
  const currentStep = Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
  const providedBuf = Buffer.from(code, 'utf8');

  for (let offset = -windowSteps; offset <= windowSteps; offset += 1) {
    const candidateStep = currentStep + offset;
    if (candidateStep < 0) continue;
    const expected = generateTotpCode(
      secretBase32,
      candidateStep * TOTP_STEP_SECONDS * 1000
    );
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (
      providedBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      if (
        typeof options?.lastUsedStep === 'number' &&
        candidateStep <= options.lastUsedStep
      ) {
        return { valid: false, matchedStep: candidateStep, replayed: true };
      }
      return { valid: true, matchedStep: candidateStep, replayed: false };
    }
  }

  return { valid: false, matchedStep: null, replayed: false };
}

/**
 * Generates N single-use recovery codes formatted as XXXX-XXXX.
 */
export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes: string[] = [];
  const alphabetLen = RECOVERY_ALPHABET.length;

  for (let i = 0; i < count; i += 1) {
    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (let j = 0; j < 8; j += 1) {
      raw += RECOVERY_ALPHABET[bytes[j] % alphabetLen];
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`);
  }

  return codes;
}

export function normalizeRecoveryCodeInput(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function hashRecoveryCode(rawCode: string): RecoveryCodeRecord {
  const normalized = normalizeRecoveryCodeInput(rawCode);
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto
    .scryptSync(normalized, salt, 32, SCRYPT_PARAMS)
    .toString('hex');

  return {
    id: crypto.randomUUID(),
    salt,
    hash,
    usedAt: null
  };
}

export function verifyRecoveryCodeAgainstRecord(
  rawCode: string,
  record: RecoveryCodeRecord
): boolean {
  if (record.usedAt !== null) return false;
  const normalized = normalizeRecoveryCodeInput(rawCode);
  if (normalized.length < 8) return false;

  const derived = crypto.scryptSync(normalized, record.salt, 32, SCRYPT_PARAMS);
  const stored = Buffer.from(record.hash, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

/**
 * Derives a 32-byte AES-256-GCM encryption key from TWO_FACTOR_ENCRYPTION_KEY.
 */
function deriveAes256Key(keyMaterial: string): Buffer {
  return crypto
    .createHash('sha256')
    .update(`toorex-2fa-aes256gcm-v1:${keyMaterial}`, 'utf8')
    .digest();
}

export function encryptTotpSecret(
  plaintextSecret: string,
  uid: string,
  keyMaterial: string
): string {
  const key = deriveAes256Key(keyMaterial);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`uid:${uid}`, 'utf8'));
  const encrypted = Buffer.concat([
    cipher.update(plaintextSecret, 'utf8'),
    cipher.final()
  ]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptTotpSecret(
  envelope: string,
  uid: string,
  keyMaterial: string
): string {
  const parts = envelope.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Malformed encrypted TOTP secret envelope.');
  }
  const [, ivB64, tagB64, cipherB64] = parts;
  const key = deriveAes256Key(keyMaterial);
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivB64, 'base64')
  );
  decipher.setAAD(Buffer.from(`uid:${uid}`, 'utf8'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(cipherB64, 'base64')),
    decipher.final()
  ]);
  return decrypted.toString('utf8');
}

/**
 * Decrypts a stored TOTP secret using the primary key first, falling back to
 * `previousKeyMaterial` during a key-rotation window so existing 2FA accounts
 * can be transparently re-encrypted without locking out users.
 */
export function decryptTotpSecretWithFallback(
  envelope: string,
  uid: string,
  primaryKeyMaterial: string,
  previousKeyMaterial?: string
): { secret: string; rotatedFromPrevious: boolean } {
  try {
    return {
      secret: decryptTotpSecret(envelope, uid, primaryKeyMaterial),
      rotatedFromPrevious: false
    };
  } catch (primaryErr) {
    if (previousKeyMaterial && previousKeyMaterial !== primaryKeyMaterial) {
      return {
        secret: decryptTotpSecret(envelope, uid, previousKeyMaterial),
        rotatedFromPrevious: true
      };
    }
    throw primaryErr;
  }
}

export interface TotpSetupResult {
  otpauthUri: string;
  manualKey: string;
  formattedManualKey: string;
  issuer: string;
  accountName: string;
  status: TwoFactorPublicStatus;
}

export interface TotpVerifyEnrollResult {
  enabled: boolean;
  recoveryCodes: string[];
  status: TwoFactorPublicStatus;
}

export interface TwoFactorChallengeResult {
  verified: boolean;
  methodUsed: 'totp' | 'recovery_code';
  recoveryCodesRemaining: number;
  verifiedAt: string;
  status: TwoFactorPublicStatus;
}

export interface TwoFactorDisableResult {
  disabled: boolean;
  status: TwoFactorPublicStatus;
}

export class TwoFactorService {
  private readonly failedAttempts = new Map<string, number[]>();

  constructor(
    private readonly config: AppConfig,
    private readonly storage: StorageRepository,
    private readonly nowMsFn: () => number = () => Date.now()
  ) {}

  private toPublicStatus(
    record: UserTwoFactorRecord | null
  ): TwoFactorPublicStatus {
    const recoveryCodesRemaining = record
      ? record.recoveryCodes.filter((item) => item.usedAt === null).length
      : 0;

    return {
      enabled: record?.status === 'enabled',
      status: record?.status ?? 'disabled',
      method: 'totp',
      recoveryCodesRemaining,
      enrolledAt: record?.enrolledAt ?? null,
      updatedAt: record?.updatedAt ?? null,
      authMode: this.config.authMode,
      appleSignInReady: this.config.appleSignInEnabled
    };
  }

  private assertNotRateLimited(uid: string): void {
    const now = this.nowMsFn();
    const cutoff = now - CHALLENGE_WINDOW_MS;
    const recent = (this.failedAttempts.get(uid) ?? []).filter(
      (ts) => ts > cutoff
    );
    if (recent.length > 0) {
      this.failedAttempts.set(uid, recent);
    } else {
      this.failedAttempts.delete(uid);
    }

    if (recent.length >= CHALLENGE_MAX_FAILED_ATTEMPTS) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + CHALLENGE_WINDOW_MS - now) / 1000)
      );
      throw new TwoFactorError(
        429,
        'TWO_FACTOR_RATE_LIMITED',
        `Bạn đã nhập sai mã 2FA quá nhiều lần. Vui lòng thử lại sau ${retryAfterSeconds} giây.`,
        `Too many failed 2FA attempts. Please try again in ${retryAfterSeconds} seconds.`,
        retryAfterSeconds
      );
    }
  }

  private recordFailedAttempt(uid: string): void {
    const now = this.nowMsFn();
    const cutoff = now - CHALLENGE_WINDOW_MS;
    const recent = (this.failedAttempts.get(uid) ?? []).filter(
      (ts) => ts > cutoff
    );
    recent.push(now);
    this.failedAttempts.set(uid, recent);
  }

  clearUserRateLimit(uid: string): void {
    this.failedAttempts.delete(uid);
  }

  async getPublicStatus(uid: string): Promise<TwoFactorPublicStatus> {
    const record = await this.storage.getTwoFactorRecord(uid);
    return this.toPublicStatus(record);
  }

  async setupTotp(user: UserAccount): Promise<TotpSetupResult> {
    const existing = await this.storage.getTwoFactorRecord(user.uid);
    if (existing && existing.status === 'enabled') {
      throw new TwoFactorError(
        409,
        'TWO_FACTOR_ALREADY_ENABLED',
        'Xác thực hai yếu tố (2FA) đã được bật cho tài khoản này. Vui lòng tắt 2FA trước khi thiết lập lại.',
        'Two-Factor Authentication is already enabled for this account. Disable it first before re-enrolling.'
      );
    }

    const secret = generateTotpSecret();
    const encryptedPending = encryptTotpSecret(
      secret,
      user.uid,
      this.config.twoFactorEncryptionKey
    );
    const nowIso = new Date(this.nowMsFn()).toISOString();

    const record: UserTwoFactorRecord = {
      uid: user.uid,
      email: user.email.trim().toLowerCase(),
      status: 'pending',
      method: 'totp',
      encryptedSecret: null,
      pendingEncryptedSecret: encryptedPending,
      recoveryCodes: [],
      lastUsedTotpStep: null,
      enrolledAt: null,
      updatedAt: nowIso
    };

    const saved = await this.storage.saveTwoFactorRecord(record);

    return {
      otpauthUri: buildOtpAuthUri({
        issuer: TWO_FACTOR_ISSUER,
        accountName: user.email,
        secret
      }),
      manualKey: secret,
      formattedManualKey: formatManualSecret(secret),
      issuer: TWO_FACTOR_ISSUER,
      accountName: user.email.trim().toLowerCase(),
      status: this.toPublicStatus(saved)
    };
  }

  async verifyAndEnrollTotp(
    user: UserAccount,
    rawCode: string
  ): Promise<TotpVerifyEnrollResult> {
    this.assertNotRateLimited(user.uid);

    const record = await this.storage.getTwoFactorRecord(user.uid);
    if (record?.status === 'enabled') {
      throw new TwoFactorError(
        409,
        'TWO_FACTOR_ALREADY_ENABLED',
        '2FA đã được bật cho tài khoản này.',
        'Two-Factor Authentication is already enabled for this account.'
      );
    }

    if (!record || record.status !== 'pending' || !record.pendingEncryptedSecret) {
      throw new TwoFactorError(
        400,
        'TWO_FACTOR_SETUP_REQUIRED',
        'Vui lòng tạo khóa thiết lập TOTP trước khi xác minh mã 6 số.',
        'Please start TOTP setup before verifying the 6-digit code.'
      );
    }

    const { secret, rotatedFromPrevious } = decryptTotpSecretWithFallback(
      record.pendingEncryptedSecret,
      user.uid,
      this.config.twoFactorEncryptionKey,
      this.config.twoFactorPreviousEncryptionKey
    );

    const check = verifyTotpCode(secret, rawCode, {
      timestampMs: this.nowMsFn(),
      lastUsedStep: null
    });

    if (!check.valid || check.matchedStep === null) {
      this.recordFailedAttempt(user.uid);
      throw new TwoFactorError(
        401,
        'TWO_FACTOR_INVALID_CODE',
        'Mã TOTP 6 số không đúng hoặc đã hết hạn. Vui lòng kiểm tra đồng hồ thiết bị và thử lại.',
        'Invalid or expired 6-digit TOTP code. Please verify your authenticator app and try again.'
      );
    }

    this.clearUserRateLimit(user.uid);

    const plaintextRecoveryCodes = generateRecoveryCodes(RECOVERY_CODE_COUNT);
    const hashedRecoveryCodes = plaintextRecoveryCodes.map((code) =>
      hashRecoveryCode(code)
    );
    const nowIso = new Date(this.nowMsFn()).toISOString();
    const persistedEncryptedSecret = rotatedFromPrevious
      ? encryptTotpSecret(secret, user.uid, this.config.twoFactorEncryptionKey)
      : record.pendingEncryptedSecret;

    const updated: UserTwoFactorRecord = {
      uid: user.uid,
      email: user.email.trim().toLowerCase(),
      status: 'enabled',
      method: 'totp',
      encryptedSecret: persistedEncryptedSecret,
      pendingEncryptedSecret: null,
      recoveryCodes: hashedRecoveryCodes,
      lastUsedTotpStep: check.matchedStep,
      enrolledAt: nowIso,
      updatedAt: nowIso
    };

    const saved = await this.storage.saveTwoFactorRecord(updated);

    return {
      enabled: true,
      recoveryCodes: plaintextRecoveryCodes,
      status: this.toPublicStatus(saved)
    };
  }

  async verifyChallenge(
    user: UserAccount,
    rawCode: string
  ): Promise<TwoFactorChallengeResult> {
    this.assertNotRateLimited(user.uid);

    const record = await this.storage.getTwoFactorRecord(user.uid);
    if (!record || record.status !== 'enabled' || !record.encryptedSecret) {
      throw new TwoFactorError(
        400,
        'TWO_FACTOR_NOT_ENABLED',
        'Tài khoản này chưa bật xác thực hai yếu tố (2FA).',
        'Two-Factor Authentication is not enabled for this account.'
      );
    }

    const nowMs = this.nowMsFn();
    const nowIso = new Date(nowMs).toISOString();
    const trimmed = rawCode.trim();

    // 1. Check 6-digit TOTP code first (with anti-replay step tracking + lazy key re-encryption)
    const normalizedTotp = normalizeTotpInput(trimmed);
    if (/^\d{6}$/.test(normalizedTotp)) {
      const { secret, rotatedFromPrevious } = decryptTotpSecretWithFallback(
        record.encryptedSecret,
        user.uid,
        this.config.twoFactorEncryptionKey,
        this.config.twoFactorPreviousEncryptionKey
      );
      const totpCheck = verifyTotpCode(secret, normalizedTotp, {
        timestampMs: nowMs,
        lastUsedStep: record.lastUsedTotpStep ?? null
      });

      if (totpCheck.replayed) {
        this.recordFailedAttempt(user.uid);
        throw new TwoFactorError(
          401,
          'TWO_FACTOR_INVALID_CODE',
          'Mã 6 số này vừa được sử dụng. Vui lòng đợi mã TOTP mới (chu kỳ 30 giây).',
          'This 6-digit code was already used. Please wait for the next 30-second TOTP code.'
        );
      }

      if (totpCheck.valid && totpCheck.matchedStep !== null) {
        this.clearUserRateLimit(user.uid);
        const nextEncryptedSecret = rotatedFromPrevious
          ? encryptTotpSecret(
              secret,
              user.uid,
              this.config.twoFactorEncryptionKey
            )
          : record.encryptedSecret;
        const saved = await this.storage.saveTwoFactorRecord({
          ...record,
          encryptedSecret: nextEncryptedSecret,
          lastUsedTotpStep: totpCheck.matchedStep,
          updatedAt: nowIso
        });
        const status = this.toPublicStatus(saved);
        return {
          verified: true,
          methodUsed: 'totp',
          recoveryCodesRemaining: status.recoveryCodesRemaining,
          verifiedAt: nowIso,
          status
        };
      }
    }

    // 2. Check one-time Recovery Codes (mark matched code as used atomically + opportunistically re-encrypt legacy secret)
    const matchedIndex = record.recoveryCodes.findIndex((entry) =>
      verifyRecoveryCodeAgainstRecord(trimmed, entry)
    );

    if (matchedIndex !== -1) {
      this.clearUserRateLimit(user.uid);
      let nextEncryptedSecret = record.encryptedSecret;
      if (this.config.twoFactorPreviousEncryptionKey && record.encryptedSecret) {
        try {
          const { secret, rotatedFromPrevious } = decryptTotpSecretWithFallback(
            record.encryptedSecret,
            user.uid,
            this.config.twoFactorEncryptionKey,
            this.config.twoFactorPreviousEncryptionKey
          );
          if (rotatedFromPrevious) {
            nextEncryptedSecret = encryptTotpSecret(
              secret,
              user.uid,
              this.config.twoFactorEncryptionKey
            );
          }
        } catch {
          // Do not block valid recovery code login if secret re-encryption is unavailable
        }
      }
      const nextRecoveryCodes = record.recoveryCodes.map((entry, idx) =>
        idx === matchedIndex ? { ...entry, usedAt: nowIso } : entry
      );
      const saved = await this.storage.saveTwoFactorRecord({
        ...record,
        encryptedSecret: nextEncryptedSecret,
        recoveryCodes: nextRecoveryCodes,
        updatedAt: nowIso
      });
      const status = this.toPublicStatus(saved);
      return {
        verified: true,
        methodUsed: 'recovery_code',
        recoveryCodesRemaining: status.recoveryCodesRemaining,
        verifiedAt: nowIso,
        status
      };
    }

    this.recordFailedAttempt(user.uid);
    throw new TwoFactorError(
      401,
      'TWO_FACTOR_INVALID_CODE',
      'Mã TOTP hoặc mã khôi phục không hợp lệ hoặc đã được sử dụng.',
      'Invalid or already-used TOTP code or recovery code.'
    );
  }

  async disableTotp(
    user: UserAccount,
    rawCode: string
  ): Promise<TwoFactorDisableResult> {
    // Require valid TOTP or Recovery Code verification before disabling
    await this.verifyChallenge(user, rawCode);

    const nowIso = new Date(this.nowMsFn()).toISOString();
    const disabledRecord: UserTwoFactorRecord = {
      uid: user.uid,
      email: user.email.trim().toLowerCase(),
      status: 'disabled',
      method: 'totp',
      encryptedSecret: null,
      pendingEncryptedSecret: null,
      recoveryCodes: [],
      lastUsedTotpStep: null,
      enrolledAt: null,
      updatedAt: nowIso
    };

    const saved = await this.storage.saveTwoFactorRecord(disabledRecord);
    return {
      disabled: true,
      status: this.toPublicStatus(saved)
    };
  }
}
