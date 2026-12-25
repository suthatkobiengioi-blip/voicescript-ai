import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import {
  UiLanguage,
  VoiceGender,
  VoicePreference,
  VoiceRegion
} from '../types/models';

interface ProVoiceSelectorProps {
  uiLang: UiLanguage;
  isPro: boolean;
  voicePreference: VoicePreference;
  onChangeVoicePreference: (next: VoicePreference) => void;
  onOpenUpgrade: () => void;
  showRegion?: boolean;
  compact?: boolean;
}

/**
 * Clean, responsive Pro AI Voice selector for Vietnamese (Male/Female x North/South)
 * and English (Male/Female). Free users see a PRO lock badge and tapping any locked
 * option opens the UpgradeModal cleanly.
 */
export function ProVoiceSelector({
  uiLang,
  isPro,
  voicePreference,
  onChangeVoicePreference,
  onOpenUpgrade,
  showRegion = true,
  compact = false
}: ProVoiceSelectorProps) {
  const t = getStrings(uiLang).voiceSelector;

  const handleSelectGender = (gender: VoiceGender) => {
    if (!isPro) {
      onOpenUpgrade();
      return;
    }
    onChangeVoicePreference({
      tier: 'pro',
      gender,
      region: voicePreference.region
    });
  };

  const handleSelectRegion = (region: VoiceRegion) => {
    if (!isPro) {
      onOpenUpgrade();
      return;
    }
    onChangeVoicePreference({
      tier: 'pro',
      gender: voicePreference.gender,
      region
    });
  };

  const activeGenderLabel =
    voicePreference.gender === 'male' ? t.male : t.female;
  const activeRegionLabel =
    voicePreference.region === 'south' ? t.south : t.north;

  const summaryText = isPro
    ? t.activeSummary(
        activeGenderLabel,
        showRegion ? activeRegionLabel : undefined
      )
    : t.standardSummary;

  return (
    <View style={[styles.card, compact && styles.cardCompact]}>
      <View style={styles.headerRow}>
        <View style={styles.titleWrap}>
          <Ionicons
            name={isPro ? 'sparkles' : 'lock-closed'}
            size={15}
            color={isPro ? THEME.secondary : THEME.accent}
          />
          <Text style={styles.sectionTitle} numberOfLines={1}>
            {t.sectionTitle}
          </Text>
          <View style={[styles.proPill, !isPro && styles.proPillLocked]}>
            <Text style={styles.proPillText}>{t.proBadge}</Text>
          </View>
        </View>

        {!isPro ? (
          <TouchableOpacity
            style={styles.unlockChip}
            onPress={onOpenUpgrade}
            accessibilityRole="button"
            accessibilityLabel={t.unlockCta}
          >
            <Text style={styles.unlockChipText}>{t.unlockCta}</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <Text style={styles.summaryText}>{summaryText}</Text>

      <View style={styles.group}>
        <Text style={styles.groupLabel}>{t.genderLabel}</Text>
        <View style={styles.pillRow}>
          {(
            [
              { key: 'female', label: t.female, icon: 'woman-outline' },
              { key: 'male', label: t.male, icon: 'man-outline' }
            ] as const
          ).map((opt) => {
            const active =
              isPro &&
              voicePreference.tier === 'pro' &&
              voicePreference.gender === opt.key;
            return (
              <TouchableOpacity
                key={opt.key}
                style={[
                  styles.optionBtn,
                  active && styles.optionBtnActive,
                  !isPro && styles.optionBtnLocked
                ]}
                onPress={() => handleSelectGender(opt.key)}
                accessibilityRole="button"
                accessibilityLabel={opt.label}
              >
                <Ionicons
                  name={isPro ? opt.icon : 'lock-closed-outline'}
                  size={14}
                  color={
                    active
                      ? THEME.white
                      : isPro
                        ? THEME.accent
                        : THEME.textMuted
                  }
                />
                <Text
                  style={[
                    styles.optionText,
                    active && styles.optionTextActive,
                    !isPro && styles.optionTextLocked
                  ]}
                  numberOfLines={1}
                >
                  {opt.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {showRegion ? (
        <View style={styles.group}>
          <Text style={styles.groupLabel}>{t.regionLabel}</Text>
          <View style={styles.pillRow}>
            {(
              [
                { key: 'north', label: t.north },
                { key: 'south', label: t.south }
              ] as const
            ).map((opt) => {
              const active =
                isPro &&
                voicePreference.tier === 'pro' &&
                voicePreference.region === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  style={[
                    styles.optionBtn,
                    active && styles.optionBtnActive,
                    !isPro && styles.optionBtnLocked
                  ]}
                  onPress={() => handleSelectRegion(opt.key)}
                  accessibilityRole="button"
                  accessibilityLabel={opt.label}
                >
                  <Ionicons
                    name={isPro ? 'location-outline' : 'lock-closed-outline'}
                    size={14}
                    color={
                      active
                        ? THEME.white
                        : isPro
                          ? THEME.accent
                          : THEME.textMuted
                    }
                  />
                  <Text
                    style={[
                      styles.optionText,
                      active && styles.optionTextActive,
                      !isPro && styles.optionTextLocked
                    ]}
                    numberOfLines={1}
                  >
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      ) : null}

      {!compact ? (
        <Text style={styles.hintText}>{isPro ? t.proHint : t.freeHint}</Text>
      ) : !isPro ? (
        <Text style={styles.hintText}>{t.freeHint}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 16,
    gap: 10
  },
  cardCompact: {
    padding: 13,
    gap: 8
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8
  },
  titleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1
  },
  sectionTitle: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '800',
    flexShrink: 1
  },
  proPill: {
    backgroundColor: THEME.secondarySoftStrong,
    borderWidth: 1,
    borderColor: THEME.secondaryBright,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999
  },
  proPillLocked: {
    backgroundColor: THEME.primarySoft,
    borderColor: THEME.primarySoftBorder
  },
  proPillText: {
    color: THEME.secondaryText,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4
  },
  unlockChip: {
    backgroundColor: THEME.primary,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999
  },
  unlockChipText: {
    color: THEME.white,
    fontSize: 11,
    fontWeight: '700'
  },
  summaryText: {
    color: THEME.accent,
    fontSize: 12,
    fontWeight: '600'
  },
  group: {
    gap: 6
  },
  groupLabel: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5
  },
  pillRow: {
    flexDirection: 'row',
    gap: 8
  },
  optionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 10
  },
  optionBtnActive: {
    backgroundColor: THEME.primary,
    borderColor: THEME.primary
  },
  optionBtnLocked: {
    opacity: 0.8
  },
  optionText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1
  },
  optionTextActive: {
    color: THEME.white
  },
  optionTextLocked: {
    color: THEME.textSecondary
  },
  hintText: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 17
  }
});
