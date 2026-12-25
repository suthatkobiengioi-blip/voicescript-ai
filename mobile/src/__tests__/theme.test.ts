import { describe, expect, it } from 'vitest';
import {
  ACTIVE_BRAND_PALETTE,
  BRAND_PALETTES,
  THEME
} from '../config/theme';

describe('Toorex iOS Light Theme & Brand Palettes', () => {
  it('uses native iOS Light Theme base surfaces and high-contrast ink', () => {
    expect(THEME.bg).toBe('#FFFFFF');
    expect(THEME.groupedBg).toBe('#F2F2F7');
    expect(THEME.surface).toBe('#FFFFFF');
    expect(THEME.border).toBe('#E5E5EA');
    expect(THEME.textPrimary).toBe('#111827');
    expect(THEME.textSecondary).toBe('#6B7280');
  });

  it('activates Option 3 (Royal Blue & Sunset Amber) by default', () => {
    expect(ACTIVE_BRAND_PALETTE).toBe('royalBlueAmber');
    expect(THEME.primary).toBe('#2563EB');
    expect(THEME.primaryPressed).toBe('#1D4ED8');
    expect(THEME.secondary).toBe('#D97706');
    expect(THEME.secondaryBright).toBe('#F59E0B');
  });

  it('provides complete switchable presets for Options 1, 2, and 3', () => {
    const keys = Object.keys(BRAND_PALETTES);
    expect(keys).toEqual([
      'royalBlueAmber',
      'electricVioletCoral',
      'oceanTealLime'
    ]);

    for (const palette of Object.values(BRAND_PALETTES)) {
      expect(palette.primary).toMatch(/^#[0-9A-F]{6}$/i);
      expect(palette.primaryPressed).toMatch(/^#[0-9A-F]{6}$/i);
      expect(palette.secondary).toMatch(/^#[0-9A-F]{6}$/i);
      expect(palette.secondaryBright).toMatch(/^#[0-9A-F]{6}$/i);
      expect(palette.primarySoft).toMatch(/^#[0-9A-F]{6}$/i);
      expect(palette.secondarySoftStrong).toMatch(/^#[0-9A-F]{6}$/i);
    }
  });
});
