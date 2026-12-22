import { describe, expect, it } from 'vitest';
import {
  isGoogleOAuthConfigured,
  isValidEmailAddress,
  normalizeSixDigitOtpInput,
  validateEmailPasswordForm
} from '../services/authFlowHelpers';

describe('authFlowHelpers', () => {
  it('validates standard email formats including Gmail and custom domains', () => {
    expect(isValidEmailAddress('user@gmail.com')).toBe(true);
    expect(isValidEmailAddress('creator+test@toorex.au')).toBe(true);
    expect(isValidEmailAddress('invalid-email')).toBe(false);
    expect(isValidEmailAddress('missing@domain')).toBe(false);
  });

  it('normalizes 6-digit OTP input by stripping spaces and non-digits', () => {
    expect(normalizeSixDigitOtpInput('123 456')).toBe('123456');
    expect(normalizeSixDigitOtpInput('12-34-56-78')).toBe('123456');
    expect(normalizeSixDigitOtpInput('abc987654xyz')).toBe('987654');
  });

  it('validates login and register password rules accurately', () => {
    expect(
      validateEmailPasswordForm({
        mode: 'register',
        email: 'user@gmail.com',
        password: 'short',
        confirmPassword: 'short'
      })
    ).toBe('password_too_short');

    expect(
      validateEmailPasswordForm({
        mode: 'register',
        email: 'user@gmail.com',
        password: 'Password#2026',
        confirmPassword: 'Password#2027'
      })
    ).toBe('password_mismatch');

    expect(
      validateEmailPasswordForm({
        mode: 'register',
        email: 'user@gmail.com',
        password: 'Password#2026',
        confirmPassword: 'Password#2026'
      })
    ).toBe('ok');

    expect(
      validateEmailPasswordForm({
        mode: 'login',
        email: 'user@gmail.com',
        password: 'Password#2026'
      })
    ).toBe('ok');
  });

  it('detects Google OAuth Client ID configuration safely for Expo Go fallback', () => {
    expect(isGoogleOAuthConfigured('')).toBe(false);
    expect(isGoogleOAuthConfigured(null)).toBe(false);
    expect(
      isGoogleOAuthConfigured('1234567890-abcdef.apps.googleusercontent.com')
    ).toBe(true);
  });
});
