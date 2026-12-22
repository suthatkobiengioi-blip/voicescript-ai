import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createVoiceScriptApp } from '../app';
import { loadConfig } from '../config/env';
import { EmailOtpSender } from '../services/emailVerificationService';
import { generateTotpCode } from '../services/twoFactorService';

function createEmailAuthHarness(options?: {
  startIso?: string;
  useLiveEmailDelivery?: boolean;
}) {
  let currentMs = new Date(
    options?.startIso ?? '2026-12-22T08:00:00.000Z'
  ).getTime();

  const sentEmails: Array<{ to: string; code: string; ttlMinutes: number }> = [];
  const fakeSender: EmailOtpSender = {
    async sendVerificationOtp(params) {
      sentEmails.push(params);
      return {
        deliveryMode: options?.useLiveEmailDelivery ? 'email' : 'sandbox'
      };
    }
  };

  const config = loadConfig({
    NODE_ENV: 'test',
    GOOGLE_CLOUD_PROJECT: 'project-06e7aa23-67ed-4e16-802',
    AI_MODE: 'mock',
    STORAGE_MODE: 'memory',
    AUTH_MODE: 'local',
    TWO_FACTOR_ENCRYPTION_KEY: 'email-otp-test-encryption-key'
  });

  const bundle = createVoiceScriptApp({
    config,
    emailSender: fakeSender,
    nowFn: () => new Date(currentMs),
    nowMsFn: () => currentMs
  });

  return {
    ...bundle,
    sentEmails,
    getNowMs: () => currentMs,
    advanceSeconds: (sec: number) => {
      currentMs += sec * 1000;
    }
  };
}

describe('Email+Password Auth, Mandatory 6-Digit OTP Verify & 2FA Chaining', () => {
  it('requires mandatory 6-digit email OTP verification on registration before issuing any session token', async () => {
    const { app, storage, sentEmails } = createEmailAuthHarness({
      useLiveEmailDelivery: true
    });

    // 1. Register with Email + Password -> must NOT return a session token yet
    const regRes = await request(app).post('/api/auth/register').send({
      email: 'creator@example.org',
      password: 'StrongPassword#2026',
      displayName: 'Creator One'
    });

    expect(regRes.status).toBe(200);
    expect(regRes.body.verificationRequired).toBe(true);
    expect(regRes.body.token).toBeUndefined();
    expect(regRes.body.sandboxOtpCode).toBeUndefined(); // live email delivery never leaks OTP in JSON
    expect(regRes.body.deliveryMode).toBe('email');
    expect(regRes.body.resendAfterSeconds).toBe(60);
    expect(regRes.body.ttlSeconds).toBe(600);
    expect(sentEmails).toHaveLength(1);
    const otpCode = sentEmails[0].code;
    expect(otpCode).toMatch(/^\d{6}$/);

    // Verify neither plaintext password nor plaintext OTP is stored
    const storedUser = await storage.getUserByEmail('creator@example.org');
    expect(storedUser?.emailVerified).toBe(false);
    expect(storedUser?.passwordHash).toBeTruthy();
    expect(storedUser?.passwordHash).not.toContain('StrongPassword#2026');

    const storedOtp = await storage.getEmailVerificationRecord(storedUser!.uid);
    expect(storedOtp?.codeHash).toBeTruthy();
    expect(storedOtp?.codeHash).not.toContain(otpCode);

    // 2. Attempting login before verifying email is blocked with verificationRequired=true (no token)
    const loginUnverified = await request(app).post('/api/auth/login').send({
      email: 'creator@example.org',
      password: 'StrongPassword#2026'
    });
    expect(loginUnverified.status).toBe(200);
    expect(loginUnverified.body.verificationRequired).toBe(true);
    expect(loginUnverified.body.token).toBeUndefined();

    // 3. Verify valid 6-digit OTP -> marks emailVerified=true and issues session token
    const verifyRes = await request(app)
      .post('/api/auth/email/verify-otp')
      .send({
        email: 'creator@example.org',
        code: otpCode
      });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verified).toBe(true);
    expect(verifyRes.body.token).toBeTruthy();
    expect(verifyRes.body.user.emailVerified).toBe(true);
    expect(verifyRes.body.user.passwordHash).toBeUndefined();
    expect(verifyRes.body.user.passwordSalt).toBeUndefined();
    expect(verifyRes.body.requiresTwoFactor).toBe(false);

    // 4. Subsequent login with wrong password fails with 401; correct password succeeds
    const badLogin = await request(app).post('/api/auth/login').send({
      email: 'creator@example.org',
      password: 'WrongPassword#999'
    });
    expect(badLogin.status).toBe(401);
    expect(badLogin.body.error.code).toBe('INVALID_CREDENTIALS');

    const okLogin = await request(app).post('/api/auth/login').send({
      email: 'creator@example.org',
      password: 'StrongPassword#2026'
    });
    expect(okLogin.status).toBe(200);
    expect(okLogin.body.verificationRequired).toBe(false);
    expect(okLogin.body.token).toBeTruthy();
    expect(okLogin.body.user.emailVerified).toBe(true);
    expect(okLogin.body.user.passwordHash).toBeUndefined();
  });

  it('enforces OTP TTL (10m), 60s resend cooldown, and 5-attempt brute-force lock', async () => {
    const { app, sentEmails, advanceSeconds } = createEmailAuthHarness();

    await request(app).post('/api/auth/register').send({
      email: 'security-test@toorex.app',
      password: 'SecurePassword#2026'
    });
    expect(sentEmails).toHaveLength(1);

    // Resend within 60s cooldown returns HTTP 429
    const earlyResend = await request(app)
      .post('/api/auth/email/send-otp')
      .send({ email: 'security-test@toorex.app' });
    expect(earlyResend.status).toBe(429);
    expect(earlyResend.body.error.code).toBe('EMAIL_OTP_RATE_LIMITED');

    // 5 consecutive wrong guesses lock the active OTP code
    for (let i = 0; i < 4; i += 1) {
      const wrongRes = await request(app)
        .post('/api/auth/email/verify-otp')
        .send({ email: 'security-test@toorex.app', code: '000001' });
      expect(wrongRes.status).toBe(401);
      expect(wrongRes.body.error.code).toBe('EMAIL_OTP_INVALID');
    }

    const fifthWrong = await request(app)
      .post('/api/auth/email/verify-otp')
      .send({ email: 'security-test@toorex.app', code: '000001' });
    expect(fifthWrong.status).toBe(429);
    expect(fifthWrong.body.error.code).toBe('EMAIL_OTP_LOCKED');

    // Even the real original code is rejected once locked
    const lockedAttempt = await request(app)
      .post('/api/auth/email/verify-otp')
      .send({ email: 'security-test@toorex.app', code: sentEmails[0].code });
    expect(lockedAttempt.status).toBe(429);

    // Wait 61s -> resend issues a fresh OTP
    advanceSeconds(61);
    const resendOk = await request(app)
      .post('/api/auth/email/send-otp')
      .send({ email: 'security-test@toorex.app' });
    expect(resendOk.status).toBe(200);
    expect(sentEmails).toHaveLength(2);
    const secondOtp = sentEmails[1].code;

    // Wait 11 minutes -> OTP expires (TTL = 10 min)
    advanceSeconds(11 * 60);
    const expiredRes = await request(app)
      .post('/api/auth/email/verify-otp')
      .send({ email: 'security-test@toorex.app', code: secondOtp });
    expect(expiredRes.status).toBe(400);
    expect(expiredRes.body.error.code).toBe('EMAIL_OTP_EXPIRED');
  });

  it('chains Email Verify -> TOTP 2FA Challenge when account has 2FA enabled, and exposes Milestone 2 Google readiness', async () => {
    const { app, sentEmails, getNowMs, advanceSeconds } =
      createEmailAuthHarness();

    // Register & verify email
    await request(app).post('/api/auth/register').send({
      email: 'chained-2fa@toorex.app',
      password: 'ChainPassword#2026'
    });
    const verified = await request(app)
      .post('/api/auth/email/verify-otp')
      .send({ email: 'chained-2fa@toorex.app', code: sentEmails[0].code });
    expect(verified.status).toBe(200);
    const token = verified.body.token as string;

    // Enroll TOTP 2FA on this account
    const setupRes = await request(app)
      .post('/api/auth/2fa/totp/setup')
      .set('Authorization', `Bearer ${token}`);
    const secret = setupRes.body.manualKey as string;
    const enrollCode = generateTotpCode(secret, getNowMs());
    const enrollRes = await request(app)
      .post('/api/auth/2fa/totp/verify-enroll')
      .set('Authorization', `Bearer ${token}`)
      .send({ code: enrollCode });
    expect(enrollRes.status).toBe(200);

    // Login again -> email is already verified, so requiresTwoFactor=true is returned
    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'chained-2fa@toorex.app',
      password: 'ChainPassword#2026'
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.verificationRequired).toBe(false);
    expect(loginRes.body.requiresTwoFactor).toBe(true);
    expect(loginRes.body.twoFactor.enabled).toBe(true);

    // Complete 2FA challenge with next TOTP code
    advanceSeconds(30);
    const challengeRes = await request(app)
      .post('/api/auth/2fa/challenge')
      .set('Authorization', `Bearer ${loginRes.body.token}`)
      .send({ code: generateTotpCode(secret, getNowMs()) });
    expect(challengeRes.status).toBe(200);
    expect(challengeRes.body.verified).toBe(true);

    // Milestone 2 Google Sign-In readiness
    const providers = await request(app).get('/api/auth/providers');
    expect(providers.status).toBe(200);
    expect(providers.body.emailPasswordEnabled).toBe(true);
    expect(providers.body.emailVerification.required).toBe(true);
    expect(providers.body.googleSignIn).toEqual({
      enabled: false,
      milestone: 2,
      status: 'planned'
    });

    const googleRes = await request(app).post('/api/auth/google').send({});
    expect(googleRes.status).toBe(501);
    expect(googleRes.body.error.code).toBe('GOOGLE_SIGN_IN_NOT_CONFIGURED');
  });
});
