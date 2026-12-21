import { describe, expect, it } from 'vitest';
import {
  formatQuotaStatusLabel,
  formatSeconds,
  getAccountAvatarInitial,
  getAccountHeaderLabel,
  getPlanBadgeLabel,
  getQuotaUsageRatio,
  shouldAutoStopRecording,
  shouldShowHomeQuotaBanner
} from '../services/quotaHelpers';
import { QuotaSnapshot } from '../types/models';

const freeQuota: QuotaSnapshot = {
  plan: 'free',
  monthKey: '2026-12',
  used: 1,
  limit: 2,
  remaining: 1,
  maxDurationSeconds: 120,
  rateLimitWindowSeconds: 60,
  isExhausted: false,
  fairUsePolicyNote: {
    vi: 'Gói Miễn phí 2 bản/tháng',
    en: 'Free plan 2/month'
  }
};

const proQuota: QuotaSnapshot = {
  plan: 'pro',
  monthKey: '2026-12',
  used: 40,
  limit: 100,
  remaining: 60,
  maxDurationSeconds: 300,
  rateLimitWindowSeconds: 60,
  isExhausted: false,
  fairUsePolicyNote: {
    vi: 'Gói Pro 100 bản/tháng',
    en: 'Pro plan 100/month'
  }
};

const unlimitedQuota: QuotaSnapshot = {
  plan: 'unlimited',
  isUnlimited: true,
  monthKey: '2026-12',
  used: 12,
  limit: 999999,
  remaining: 999999,
  maxDurationSeconds: 600,
  rateLimitWindowSeconds: 0,
  isExhausted: false,
  fairUsePolicyNote: {
    vi: 'Tài khoản Admin/Test — không giới hạn',
    en: 'Admin/Test account — unlimited'
  }
};

describe('Mobile quota & recording timer helpers', () => {
  it('formats recording timer accurately', () => {
    expect(formatSeconds(0)).toBe('00:00');
    expect(formatSeconds(9)).toBe('00:09');
    expect(formatSeconds(120)).toBe('02:00');
    expect(formatSeconds(300)).toBe('05:00');
  });

  it('formats Vietnamese and English quota banners accurately', () => {
    expect(formatQuotaStatusLabel(freeQuota, 'vi')).toBe(
      '1/2 bản miễn phí đã dùng'
    );
    expect(formatQuotaStatusLabel(freeQuota, 'en')).toBe(
      '1/2 free recordings used'
    );
    expect(formatQuotaStatusLabel(proQuota, 'vi')).toBe(
      '40/100 bản Pro đã dùng tháng này'
    );
    expect(formatQuotaStatusLabel(unlimitedQuota, 'vi')).toBe(
      'Đã dùng 12 bản • Không giới hạn'
    );
    expect(formatQuotaStatusLabel(unlimitedQuota, 'en')).toBe(
      '12 recordings used • Unlimited'
    );
  });

  it('computes progress bar ratio and auto-stop boundaries safely', () => {
    expect(getQuotaUsageRatio(freeQuota)).toBe(0.5);
    expect(getQuotaUsageRatio(proQuota)).toBe(0.4);
    expect(getQuotaUsageRatio(unlimitedQuota)).toBe(0);
    expect(shouldAutoStopRecording(119, 120)).toBe(false);
    expect(shouldAutoStopRecording(120, 120)).toBe(true);
    expect(shouldAutoStopRecording(299, 300)).toBe(false);
    expect(shouldAutoStopRecording(300, 300)).toBe(true);
  });

  it('shows HomeScreen QuotaBanner only for Free accounts and hides it for Pro/Unlimited', () => {
    expect(shouldShowHomeQuotaBanner(freeQuota)).toBe(true);
    expect(shouldShowHomeQuotaBanner(proQuota)).toBe(false);
    expect(shouldShowHomeQuotaBanner(unlimitedQuota)).toBe(false);
    expect(
      shouldShowHomeQuotaBanner({ ...freeQuota, isUnlimited: true })
    ).toBe(false);
  });

  it('formats compact account header initial, label, and plan badge cleanly', () => {
    expect(
      getAccountAvatarInitial({
        displayName: 'Nguyễn An',
        email: 'an@gmail.com'
      })
    ).toBe('N');
    expect(
      getAccountAvatarInitial({
        displayName: '   ',
        email: 'suthatkobiengioi@gmail.com'
      })
    ).toBe('S');
    expect(
      getAccountHeaderLabel({
        displayName: 'Sen Nguyen',
        email: 'sen@gmail.com'
      })
    ).toBe('Sen Nguyen');
    expect(
      getAccountHeaderLabel({
        displayName: '',
        email: 'suthatkobiengioi@gmail.com'
      })
    ).toBe('suthatkobiengioi@gmail.com');

    expect(getPlanBadgeLabel(freeQuota)).toBe('FREE');
    expect(getPlanBadgeLabel(proQuota)).toBe('PRO');
    expect(getPlanBadgeLabel(unlimitedQuota)).toBe('UNLIMITED');
  });
});
