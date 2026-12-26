import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createVoiceScriptApp } from '../app';
import { loadConfig } from '../config/env';
import {
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpCode
} from '../services/twoFactorService';

function createTwoFactorHarness(startIso = '2026-12-22T07:00:00.000Z') {
  let currentMs = new Date(startIso).getTime();

  const config = loadConfig({
    NODE_ENV: 'test',
    GOOGLE_CLOUD_PROJECT: 'project-06e7aa23-67ed-4e16-802',
    AI_MODE: 'mock',
    STORAGE_MODE: 'memory',
    AUTH_MODE: 'local',
    TWO_FACTOR_ENCRYPTION_KEY: 'unit-test-2fa-encryption-key-material'
  });

  const bundle = createVoiceScriptApp({
    config,
    nowFn: () => new Date(currentMs),
    nowMsFn: () => currentMs
  });

  return {
    ...bundle,
    getNowMs: () => currentMs,
    advanceSeconds: (sec: number) => {
      currentMs += sec * 1000;
    }
  };
}

async function signIn(
  app: ReturnType<typeof createTwoFactorHarness>['app'],
  email: string,
  displayName?: string
) {
  const res = await request(app)
    .post('/api/auth/session')
    .send({ email, displayName });
  expect(res.status).toBe(200);
  return res.body as {
    token: string;
    user: { uid: string; email: string };
    twoFactor: {
      enabled: boolean;
      status: string;
      recoveryCodesRemaining: number;
    };
    requiresTwoFactor: boolean;
  };
}

describe('Per-Account 2FA (TOTP + One-Time Recovery Codes) & Milestone 2 Readiness', () => {
  it('binds AES-256-GCM encrypted TOTP secrets to uid via AAD so cross-account decryption fails', () => {
    const keyMaterial = 'unit-test-aad-key';
    const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
    const envelope = encryptTotpSecret(secret, 'usr_alice', keyMaterial);

    expect(envelope.startsWith('v1:')).toBe(true);
    expect(envelope).not.toContain(secret);
    expect(decryptTotpSecret(envelope, 'usr_alice', keyMaterial)).toBe(secret);
    expect(() =>
      decryptTotpSecret(envelope, 'usr_bob', keyMaterial)
    ).toThrow();
  });

  it('completes TOTP setup, enroll, anti-replay challenge, one-time recovery code burn, and disable', async () => {
    const { app, storage, getNowMs, advanceSeconds } = createTwoFactorHarness();
    const alice = await signIn(app, 'alice@toorex.app', 'Alice');

    expect(alice.twoFactor.enabled).toBe(false);
    expect(alice.requiresTwoFactor).toBe(false);

    // 1. Setup TOTP via /auth/2fa/totp/setup
    const setupRes = await request(app)
      .post('/auth/2fa/totp/setup')
      .set('Authorization', `Bearer ${alice.token}`);

    expect(setupRes.status).toBe(200);
    expect(setupRes.body.otpauthUri).toMatch(
      /^otpauth:\/\/totp\/Toorex:alice%40toorex\.app\?secret=[A-Z2-7]+/
    );
    expect(setupRes.body.manualKey).toMatch(/^[A-Z2-7]{32}$/);
    expect(setupRes.body.status.status).toBe('pending');
    expect(setupRes.body.status.enabled).toBe(false);

    const manualSecret = setupRes.body.manualKey as string;

    // Verify plaintext secret is NEVER persisted in storage
    const pendingRecord = await storage.getTwoFactorRecord(alice.user.uid);
    expect(pendingRecord?.status).toBe('pending');
    expect(pendingRecord?.pendingEncryptedSecret).toBeTruthy();
    expect(pendingRecord?.pendingEncryptedSecret).not.toContain(manualSecret);

    // Reject wrong 6-digit code during enrollment
    const badEnroll = await request(app)
      .post('/auth/2fa/totp/verify-enroll')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ code: '000000' });
    expect(badEnroll.status).toBe(401);
    expect(badEnroll.body.error.code).toBe('TWO_FACTOR_INVALID_CODE');

    // 2. Verify first 6-digit TOTP code & receive 8 one-time Recovery Codes
    const enrollCode = generateTotpCode(manualSecret, getNowMs());
    const enrollRes = await request(app)
      .post('/auth/2fa/totp/verify-enroll')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ code: enrollCode });

    expect(enrollRes.status).toBe(200);
    expect(enrollRes.body.enabled).toBe(true);
    expect(enrollRes.body.recoveryCodes).toHaveLength(8);
    expect(enrollRes.body.status.enabled).toBe(true);
    expect(enrollRes.body.status.recoveryCodesRemaining).toBe(8);

    const recoveryCodes = enrollRes.body.recoveryCodes as string[];

    // Confirm recovery codes are stored ONLY as scrypt hashes (never plaintext)
    const enabledRecord = await storage.getTwoFactorRecord(alice.user.uid);
    expect(enabledRecord?.status).toBe('enabled');
    expect(enabledRecord?.recoveryCodes).toHaveLength(8);
    for (const raw of recoveryCodes) {
      expect(JSON.stringify(enabledRecord)).not.toContain(raw);
      expect(JSON.stringify(enabledRecord)).not.toContain(raw.replace('-', ''));
    }

    // 3. Anti-replay: re-submitting the exact same 30s TOTP code fails
    const replayRes = await request(app)
      .post('/auth/2fa/challenge')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ code: enrollCode });
    expect(replayRes.status).toBe(401);
    expect(replayRes.body.error.code).toBe('TWO_FACTOR_INVALID_CODE');

    // Advance 30s into next step -> new TOTP code succeeds
    advanceSeconds(30);
    const nextCode = generateTotpCode(manualSecret, getNowMs());
    const totpChallengeRes = await request(app)
      .post('/api/auth/2fa/challenge')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ code: nextCode });

    expect(totpChallengeRes.status).toBe(200);
    expect(totpChallengeRes.body.verified).toBe(true);
    expect(totpChallengeRes.body.methodUsed).toBe('totp');
    expect(totpChallengeRes.body.recoveryCodesRemaining).toBe(8);

    // 4. One-time Recovery Code works once (case-insensitive / without dash), then fails on 2nd use
    const firstRecovery = recoveryCodes[0];
    const recoveryRes = await request(app)
      .post('/auth/2fa/challenge')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ code: firstRecovery.toLowerCase().replace('-', ' ') });

    expect(recoveryRes.status).toBe(200);
    expect(recoveryRes.body.verified).toBe(true);
    expect(recoveryRes.body.methodUsed).toBe('recovery_code');
    expect(recoveryRes.body.recoveryCodesRemaining).toBe(7);

    const reusedRecoveryRes = await request(app)
      .post('/auth/2fa/challenge')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ code: firstRecovery });
    expect(reusedRecoveryRes.status).toBe(401);
    expect(reusedRecoveryRes.body.error.code).toBe('TWO_FACTOR_INVALID_CODE');

    // 5. Disable requires valid TOTP or unused recovery code
    const badDisable = await request(app)
      .post('/auth/2fa/disable')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ code: firstRecovery });
    expect(badDisable.status).toBe(401);

    const disableRes = await request(app)
      .post('/auth/2fa/disable')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ code: recoveryCodes[1] });
    expect(disableRes.status).toBe(200);
    expect(disableRes.body.disabled).toBe(true);
    expect(disableRes.body.status.enabled).toBe(false);
    expect(disableRes.body.status.recoveryCodesRemaining).toBe(0);
  });

  it('strictly isolates 2FA state between two different accounts and enforces per-account rate limiting', async () => {
    const { app, getNowMs, advanceSeconds } = createTwoFactorHarness();
    const alice = await signIn(app, 'alice-iso@toorex.app', 'Alice');
    const bob = await signIn(app, 'bob-iso@toorex.app', 'Bob');

    // Enable 2FA for Alice only
    const setupRes = await request(app)
      .post('/api/auth/2fa/totp/setup')
      .set('Authorization', `Bearer ${alice.token}`);
    const aliceSecret = setupRes.body.manualKey as string;
    const enrollCode = generateTotpCode(aliceSecret, getNowMs());

    const enrollRes = await request(app)
      .post('/api/auth/2fa/totp/verify-enroll')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ code: enrollCode });
    expect(enrollRes.status).toBe(200);

    // Re-signing in as Alice flags requiresTwoFactor = true
    const aliceRelogin = await signIn(app, 'alice-iso@toorex.app');
    expect(aliceRelogin.twoFactor.enabled).toBe(true);
    expect(aliceRelogin.requiresTwoFactor).toBe(true);

    // Bob remains completely unaffected (disabled)
    const bobMe = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${bob.token}`);
    expect(bobMe.status).toBe(200);
    expect(bobMe.body.twoFactor.enabled).toBe(false);
    expect(bobMe.body.twoFactor.recoveryCodesRemaining).toBe(0);

    // Bob cannot verify challenge using Alice's code
    advanceSeconds(30);
    const aliceNextCode = generateTotpCode(aliceSecret, getNowMs());
    const bobChallenge = await request(app)
      .post('/api/auth/2fa/challenge')
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ code: aliceNextCode });
    expect(bobChallenge.status).toBe(400);
    expect(bobChallenge.body.error.code).toBe('TWO_FACTOR_NOT_ENABLED');

    // Rate-limit Alice after 5 failed challenge attempts (6th returns HTTP 429)
    for (let i = 0; i < 5; i += 1) {
      const failRes = await request(app)
        .post('/api/auth/2fa/challenge')
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ code: '999999' });
      expect(failRes.status).toBe(401);
    }

    const rateLimited = await request(app)
      .post('/api/auth/2fa/challenge')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ code: aliceNextCode });
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.body.error.code).toBe('TWO_FACTOR_RATE_LIMITED');

    // After 5-minute window expires, Alice can verify cleanly again
    advanceSeconds(301);
    const recoveredCode = generateTotpCode(aliceSecret, getNowMs());
    const afterCooldown = await request(app)
      .post('/api/auth/2fa/challenge')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ code: recoveredCode });
    expect(afterCooldown.status).toBe(200);
    expect(afterCooldown.body.verified).toBe(true);
  });

  it('exposes Milestone 2 Sign in with Apple readiness without breaking AUTH_MODE=local', async () => {
    const { app } = createTwoFactorHarness();

    const providers = await request(app).get('/api/auth/providers');
    expect(providers.status).toBe(200);
    expect(providers.body.authMode).toBe('local');
    expect(providers.body.localSignInEnabled).toBe(true);
    expect(providers.body.appleSignIn).toEqual({
      enabled: false,
      milestone: 2,
      status: 'planned'
    });
    expect(providers.body.twoFactorMethods).toEqual(['totp', 'recovery_codes']);

    const applePlaceholder = await request(app).post('/api/auth/apple').send({});
    expect(applePlaceholder.status).toBe(501);
    expect(applePlaceholder.body.error.code).toBe(
      'APPLE_SIGN_IN_NOT_CONFIGURED'
    );
  });

  it('fails fast in production when Secret Manager secrets are missing or use dev fallbacks', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        AUTH_MODE: 'local',
        GOOGLE_CLOUD_PROJECT: 'project-06e7aa23-67ed-4e16-802'
      })
    ).toThrow(/LOCAL_AUTH_SECRET/);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        AUTH_MODE: 'local',
        GOOGLE_CLOUD_PROJECT: 'project-06e7aa23-67ed-4e16-802',
        LOCAL_AUTH_SECRET: 'voicescript-local-project-06e7aa23-67ed-4e16-802',
        TWO_FACTOR_ENCRYPTION_KEY: 'a-strong-production-2fa-key-32-chars'
      })
    ).toThrow(/LOCAL_AUTH_SECRET/);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        AUTH_MODE: 'local',
        GOOGLE_CLOUD_PROJECT: 'project-06e7aa23-67ed-4e16-802',
        LOCAL_AUTH_SECRET: 'a-strong-production-local-auth-secret'
      })
    ).toThrow(/TWO_FACTOR_ENCRYPTION_KEY/);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        AUTH_MODE: 'local',
        GOOGLE_CLOUD_PROJECT: 'project-06e7aa23-67ed-4e16-802',
        LOCAL_AUTH_SECRET: 'a-strong-production-local-auth-secret',
        TWO_FACTOR_ENCRYPTION_KEY: 'toorex-2fa-dev-project-06e7aa23-67ed-4e16-802'
      })
    ).toThrow(/TWO_FACTOR_ENCRYPTION_KEY/);

    const validProd = loadConfig({
      NODE_ENV: 'production',
      AUTH_MODE: 'local',
      GOOGLE_CLOUD_PROJECT: 'project-06e7aa23-67ed-4e16-802',
      LOCAL_AUTH_SECRET: 'prod-secret-manager-local-auth-value-64',
      TWO_FACTOR_ENCRYPTION_KEY: 'prod-secret-manager-two-factor-value-64'
    });
    expect(validProd.localAuthSecret).toBe('prod-secret-manager-local-auth-value-64');
    expect(validProd.twoFactorEncryptionKey).toBe(
      'prod-secret-manager-two-factor-value-64'
    );
  });

  it('transparently decrypts and re-encrypts legacy 2FA secrets during key rotation without locking out users', async () => {
    const legacyKey = 'toorex-2fa-dev-project-06e7aa23-67ed-4e16-802';
    const rotatedKey = 'new-secret-manager-2fa-key-material-64-chars';
    let currentMs = new Date('2026-12-26T09:00:00.000Z').getTime();

    // 1. Enroll a user using the legacy key
    const legacyConfig = loadConfig({
      NODE_ENV: 'test',
      GOOGLE_CLOUD_PROJECT: 'project-06e7aa23-67ed-4e16-802',
      AI_MODE: 'mock',
      STORAGE_MODE: 'memory',
      AUTH_MODE: 'local',
      LOCAL_AUTH_SECRET: 'old-local-auth-secret-material-32',
      TWO_FACTOR_ENCRYPTION_KEY: legacyKey
    });
    const legacyBundle = createVoiceScriptApp({
      config: legacyConfig,
      nowFn: () => new Date(currentMs),
      nowMsFn: () => currentMs
    });

    const adminLoginOld = await signIn(legacyBundle.app, 'admin@toorex.app');
    const setupRes = await request(legacyBundle.app)
      .post('/api/auth/2fa/totp/setup')
      .set('Authorization', `Bearer ${adminLoginOld.token}`);
    expect(setupRes.status).toBe(200);
    const totpSecret = setupRes.body.manualKey as string;

    const enrollRes = await request(legacyBundle.app)
      .post('/api/auth/2fa/totp/verify-enroll')
      .set('Authorization', `Bearer ${adminLoginOld.token}`)
      .send({ code: generateTotpCode(totpSecret, currentMs) });
    expect(enrollRes.status).toBe(200);

    const beforeRecord = await legacyBundle.storage.getTwoFactorRecord(
      adminLoginOld.user.uid
    );
    expect(beforeRecord?.encryptedSecret).toBeTruthy();
    // Confirm ciphertext cannot be decrypted by the new key yet
    expect(() =>
      decryptTotpSecret(
        beforeRecord!.encryptedSecret!,
        adminLoginOld.user.uid,
        rotatedKey
      )
    ).toThrow();

    // 2. Rotate BOTH LOCAL_AUTH_SECRET and TWO_FACTOR_ENCRYPTION_KEY (with previous key set for transition)
    const migrationConfig = loadConfig({
      NODE_ENV: 'production',
      GOOGLE_CLOUD_PROJECT: 'project-06e7aa23-67ed-4e16-802',
      AI_MODE: 'mock',
      STORAGE_MODE: 'memory',
      AUTH_MODE: 'local',
      LOCAL_AUTH_SECRET: 'new-secret-manager-local-auth-secret-64',
      TWO_FACTOR_ENCRYPTION_KEY: rotatedKey,
      TWO_FACTOR_PREVIOUS_ENCRYPTION_KEY: legacyKey
    });
    const migrationBundle = createVoiceScriptApp({
      config: migrationConfig,
      storage: legacyBundle.storage,
      nowFn: () => new Date(currentMs),
      nowMsFn: () => currentMs
    });

    // Old session token is invalidated immediately after LOCAL_AUTH_SECRET rotation
    const staleMe = await request(migrationBundle.app)
      .get('/api/me')
      .set('Authorization', `Bearer ${adminLoginOld.token}`);
    expect(staleMe.status).toBe(401);

    // User signs in again and passes TOTP challenge -> triggers automatic re-encryption
    const adminLoginNew = await signIn(migrationBundle.app, 'admin@toorex.app');
    expect(adminLoginNew.requiresTwoFactor).toBe(true);

    currentMs += 30_000;
    const challengeRes = await request(migrationBundle.app)
      .post('/api/auth/2fa/challenge')
      .set('Authorization', `Bearer ${adminLoginNew.token}`)
      .send({ code: generateTotpCode(totpSecret, currentMs) });
    expect(challengeRes.status).toBe(200);
    expect(challengeRes.body.verified).toBe(true);
    expect(challengeRes.body.methodUsed).toBe('totp');

    const upgradedRecord = await legacyBundle.storage.getTwoFactorRecord(
      adminLoginOld.user.uid
    );
    expect(upgradedRecord?.encryptedSecret).toBeTruthy();
    expect(upgradedRecord?.encryptedSecret).not.toBe(
      beforeRecord?.encryptedSecret
    );
    // Stored secret is now encrypted under the NEW key
    expect(
      decryptTotpSecret(
        upgradedRecord!.encryptedSecret!,
        adminLoginOld.user.uid,
        rotatedKey
      )
    ).toBe(totpSecret);

    // 3. Remove TWO_FACTOR_PREVIOUS_ENCRYPTION_KEY -> TOTP still works with new key alone
    const finalConfig = loadConfig({
      NODE_ENV: 'production',
      GOOGLE_CLOUD_PROJECT: 'project-06e7aa23-67ed-4e16-802',
      AI_MODE: 'mock',
      STORAGE_MODE: 'memory',
      AUTH_MODE: 'local',
      LOCAL_AUTH_SECRET: 'new-secret-manager-local-auth-secret-64',
      TWO_FACTOR_ENCRYPTION_KEY: rotatedKey
    });
    const finalBundle = createVoiceScriptApp({
      config: finalConfig,
      storage: legacyBundle.storage,
      nowFn: () => new Date(currentMs),
      nowMsFn: () => currentMs
    });

    currentMs += 30_000;
    const postCleanupChallenge = await request(finalBundle.app)
      .post('/api/auth/2fa/challenge')
      .set('Authorization', `Bearer ${adminLoginNew.token}`)
      .send({ code: generateTotpCode(totpSecret, currentMs) });
    expect(postCleanupChallenge.status).toBe(200);
    expect(postCleanupChallenge.body.verified).toBe(true);
  });
});
