export type BrandPaletteKey =
  | 'royalBlueAmber'
  | 'electricVioletCoral'
  | 'oceanTealLime';

interface BrandAccentTokens {
  primary: string;
  primaryPressed: string;
  accent: string;
  primarySoft: string;
  primarySoftBorder: string;
  primaryText: string;
  primaryTextStrong: string;
  secondary: string;
  secondaryBright: string;
  secondarySoft: string;
  secondarySoftStrong: string;
  secondarySoftBorder: string;
  secondaryText: string;
  secondaryTextDark: string;
  wordmarkColors: readonly [string, string, string];
}

export const BRAND_PALETTES: Record<BrandPaletteKey, BrandAccentTokens> = {
  /** Option 3 (Active): Royal Blue & Sunset Amber */
  royalBlueAmber: {
    primary: '#2563EB',
    primaryPressed: '#1D4ED8',
    accent: '#2563EB',
    primarySoft: '#EFF6FF',
    primarySoftBorder: '#BFDBFE',
    primaryText: '#1D4ED8',
    primaryTextStrong: '#1E3A8A',
    secondary: '#D97706',
    secondaryBright: '#F59E0B',
    secondarySoft: '#FFFBEB',
    secondarySoftStrong: '#FEF3C7',
    secondarySoftBorder: '#FDE68A',
    secondaryText: '#B45309',
    secondaryTextDark: '#92400E',
    wordmarkColors: ['#2563EB', '#0D9488', '#D97706']
  },
  /** Option 1: Electric Violet & Sunset Coral */
  electricVioletCoral: {
    primary: '#7C3AED',
    primaryPressed: '#6D28D9',
    accent: '#7C3AED',
    primarySoft: '#F5F3FF',
    primarySoftBorder: '#DDD6FE',
    primaryText: '#6D28D9',
    primaryTextStrong: '#4C1D95',
    secondary: '#EA580C',
    secondaryBright: '#F97316',
    secondarySoft: '#FFF7ED',
    secondarySoftStrong: '#FFEDD5',
    secondarySoftBorder: '#FED7AA',
    secondaryText: '#C2410C',
    secondaryTextDark: '#9A3412',
    wordmarkColors: ['#7C3AED', '#2563EB', '#EA580C']
  },
  /** Option 2: Ocean Teal & Energetic Lime */
  oceanTealLime: {
    primary: '#0D9488',
    primaryPressed: '#0F766E',
    accent: '#0D9488',
    primarySoft: '#F0FDFA',
    primarySoftBorder: '#99F6E4',
    primaryText: '#0F766E',
    primaryTextStrong: '#115E59',
    secondary: '#65A30D',
    secondaryBright: '#84CC16',
    secondarySoft: '#F7FEE7',
    secondarySoftStrong: '#ECFCCB',
    secondarySoftBorder: '#D9F99D',
    secondaryText: '#4D7C0F',
    secondaryTextDark: '#3F6212',
    wordmarkColors: ['#0D9488', '#2563EB', '#65A30D']
  }
};

export function splitBrandWordmark(title: string): string[] {
  const n = title.length;
  if (n <= 1) return [title];
  if (n === 2) return [title[0], title[1]];
  const firstCut = Math.ceil(n / 3);
  const secondCut = Math.ceil((2 * n) / 3);
  return [
    title.slice(0, firstCut),
    title.slice(firstCut, secondCut),
    title.slice(secondCut)
  ].filter((part) => part.length > 0);
}

export const ACTIVE_BRAND_PALETTE: BrandPaletteKey = 'royalBlueAmber';

const ACTIVE_BRAND = BRAND_PALETTES[ACTIVE_BRAND_PALETTE];

export const THEME = {
  // Base iOS Light surfaces & typography
  bg: '#FFFFFF',
  groupedBg: '#F2F2F7',
  surface: '#FFFFFF',
  surfaceElevated: '#F2F2F7',
  surfaceSubtle: '#F8FAFC',
  surfaceMuted: '#F3F4F6',
  border: '#E5E5EA',
  dragHandle: '#CBD5E1',
  progressTrack: '#E5E7EB',
  textPrimary: '#111827',
  textSecondary: '#6B7280',
  textMuted: '#8E8E93',
  backdrop: 'rgba(17, 24, 39, 0.42)',
  white: '#FFFFFF',

  // Active brand accents (Option 3: Royal Blue & Sunset Amber)
  ...ACTIVE_BRAND,

  // Recording mic button & halo rings
  recordIdle: '#EF4444',
  recordActive: '#DC2626',
  recordRingIdle: '#FEE2E2',
  recordRingIdleBorder: '#FCA5A5',
  recordRingActive: '#FECACA',

  // Semantic statuses (high contrast on light surfaces)
  success: '#059669',
  successSoft: '#ECFDF5',
  successSoftBorder: '#A7F3D0',
  successText: '#047857',

  warning: '#D97706',
  warningSoft: '#FFFBEB',
  warningSoftBorder: '#FDE68A',
  warningText: '#92400E',

  danger: '#DC2626',
  dangerSoft: '#FEF2F2',
  dangerSoftBorder: '#FECACA',
  dangerBorderStrong: '#F87171',
  dangerText: '#B91C1C'
} as const;
