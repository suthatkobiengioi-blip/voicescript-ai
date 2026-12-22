export type AuthFormMode = 'login' | 'register';

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmailAddress(raw: string): boolean {
  return SIMPLE_EMAIL_REGEX.test(raw.trim());
}

export function normalizeSixDigitOtpInput(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 6);
}

export function validateEmailPasswordForm(params: {
  mode: AuthFormMode;
  email: string;
  password: string;
  confirmPassword?: string;
}): 'ok' | 'invalid_email' | 'password_too_short' | 'password_mismatch' {
  if (!isValidEmailAddress(params.email)) {
    return 'invalid_email';
  }
  if (params.mode === 'register') {
    if (params.password.length < 8) {
      return 'password_too_short';
    }
    if (
      params.confirmPassword !== undefined &&
      params.password !== params.confirmPassword
    ) {
      return 'password_mismatch';
    }
  } else if (params.password.length < 1) {
    return 'password_too_short';
  }
  return 'ok';
}

export function isGoogleOAuthConfigured(
  clientId?: string | null
): boolean {
  const candidate =
    clientId !== undefined
      ? clientId
      : process.env.EXPO_PUBLIC_GOOGLE_OAUTH_CLIENT_ID;
  return Boolean(candidate && candidate.trim().length > 10);
}
