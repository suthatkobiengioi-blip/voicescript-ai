import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-constants', () => ({
  default: {
    expoConfig: {
      extra: {
        gcpProjectId: 'project-06e7aa23-67ed-4e16-802',
        privacyPolicyUrl: 'https://toorex.com.au/privacy',
        termsOfUseUrl: 'https://toorex.com.au/terms',
        supportUrl: 'https://toorex.com.au/support'
      }
    }
  }
}));

import {
  APP_CONFIG,
  isPlaceholderLegalUrl,
  resolveLegalLinks
} from '../config/appConfig';

describe('appConfig legal & support URLs (toorex.com.au)', () => {
  it('defaults Privacy, Terms, and Support URLs to live https://toorex.com.au routes', () => {
    expect(APP_CONFIG.privacyPolicyUrl).toBe('https://toorex.com.au/privacy');
    expect(APP_CONFIG.termsOfUseUrl).toBe('https://toorex.com.au/terms');
    expect(APP_CONFIG.supportUrl).toBe('https://toorex.com.au/support');
  });

  it('ignores legacy example.com placeholder URLs from server payloads', () => {
    expect(isPlaceholderLegalUrl('https://voicescript-ai.example.com/privacy')).toBe(
      true
    );
    expect(isPlaceholderLegalUrl('https://toorex.com.au/privacy')).toBe(false);

    const resolved = resolveLegalLinks({
      privacyPolicyUrl: 'https://voicescript-ai.example.com/privacy',
      termsOfUseUrl: 'https://voicescript-ai.example.com/terms'
    });

    expect(resolved).toEqual({
      privacyPolicyUrl: 'https://toorex.com.au/privacy',
      termsOfUseUrl: 'https://toorex.com.au/terms',
      supportUrl: 'https://toorex.com.au/support'
    });
  });

  it('preserves valid custom non-placeholder server legal URLs when provided', () => {
    const resolved = resolveLegalLinks({
      privacyPolicyUrl: 'https://toorex.com.au/privacy?lang=en',
      termsOfUseUrl: 'https://toorex.com.au/terms?lang=en',
      supportUrl: 'https://toorex.com.au/support?lang=en'
    });

    expect(resolved).toEqual({
      privacyPolicyUrl: 'https://toorex.com.au/privacy?lang=en',
      termsOfUseUrl: 'https://toorex.com.au/terms?lang=en',
      supportUrl: 'https://toorex.com.au/support?lang=en'
    });
  });
});
