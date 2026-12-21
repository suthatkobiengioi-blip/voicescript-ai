import { QuotaSnapshot, UiLanguage } from '../types/models';

export function formatSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getQuotaUsageRatio(quota: QuotaSnapshot): number {
  if (quota.plan === 'unlimited' || quota.isUnlimited) return 0;
  if (quota.limit <= 0) return 1;
  return Math.min(1, Math.max(0, quota.used / quota.limit));
}

export function formatQuotaStatusLabel(
  quota: QuotaSnapshot,
  lang: UiLanguage
): string {
  if (quota.plan === 'unlimited' || quota.isUnlimited) {
    return lang === 'vi'
      ? `Đã dùng ${quota.used} bản • Không giới hạn`
      : `${quota.used} recordings used • Unlimited`;
  }

  if (lang === 'vi') {
    if (quota.plan === 'free') {
      return `${quota.used}/${quota.limit} bản miễn phí đã dùng`;
    }
    return `${quota.used}/${quota.limit} bản Pro đã dùng tháng này`;
  }

  if (quota.plan === 'free') {
    return `${quota.used}/${quota.limit} free recordings used`;
  }
  return `${quota.used}/${quota.limit} Pro recordings used this month`;
}

export function shouldAutoStopRecording(
  elapsedSeconds: number,
  maxDurationSeconds: number
): boolean {
  return elapsedSeconds >= maxDurationSeconds;
}

/**
 * Keeps HomeScreen ultra-clean for Pro / Unlimited / Admin accounts by hiding
 * the QuotaBanner there (plan & quota remain accessible in SettingsScreen),
 * while still showing Free users their remaining free quota (e.g. 1/2).
 */
export function shouldShowHomeQuotaBanner(quota: QuotaSnapshot): boolean {
  return quota.plan === 'free' && !quota.isUnlimited;
}
