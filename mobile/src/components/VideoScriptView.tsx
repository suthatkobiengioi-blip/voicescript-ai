import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { THEME } from '../config/theme';
import {
  parseVideoScriptSections,
  ScriptSectionKind
} from '../services/scriptFormatHelpers';
import { OutputLanguage } from '../types/models';

interface VideoScriptViewProps {
  scriptText: string;
  outputLanguage: OutputLanguage;
  compact?: boolean;
}

const SECTION_ACCENTS: Record<
  ScriptSectionKind,
  { border: string; label: string; badgeBg: string; badgeText: string }
> = {
  hook: {
    border: THEME.secondary,
    label: THEME.secondaryText,
    badgeBg: THEME.secondarySoftStrong,
    badgeText: THEME.secondaryText
  },
  body: {
    border: THEME.primary,
    label: THEME.primaryText,
    badgeBg: THEME.primarySoft,
    badgeText: THEME.primaryText
  },
  closing: {
    border: THEME.success,
    label: THEME.successText,
    badgeBg: THEME.successSoft,
    badgeText: THEME.successText
  }
};

/**
 * Renders a 60-second video script as 3 cleanly separated visual blocks
 * (Hook, Main Body, Soft Closing) with bold section headers, optional time badges,
 * and generous line spacing. Falls back cleanly to raw text for unstructured scripts.
 */
export function VideoScriptView({
  scriptText,
  outputLanguage,
  compact = false
}: VideoScriptViewProps) {
  const sections = useMemo(
    () => parseVideoScriptSections(scriptText, outputLanguage),
    [outputLanguage, scriptText]
  );

  if (!sections) {
    return (
      <Text
        style={compact ? styles.fallbackCompactText : styles.fallbackFullText}
        numberOfLines={compact ? 3 : undefined}
      >
        {scriptText}
      </Text>
    );
  }

  if (compact) {
    const previewSections = sections.slice(0, 2);
    return (
      <View style={styles.compactStack}>
        {previewSections.map((sec, idx) => {
          const accent = SECTION_ACCENTS[sec.kind];
          return (
            <View
              key={`${sec.kind}-${idx}`}
              style={[
                styles.compactBlock,
                { borderLeftColor: accent.border }
              ]}
            >
              <View style={styles.sectionHeaderRow}>
                <Text
                  style={[styles.compactLabel, { color: accent.label }]}
                  numberOfLines={1}
                >
                  {sec.label}
                </Text>
                {sec.timeRange ? (
                  <View
                    style={[
                      styles.timeBadge,
                      { backgroundColor: accent.badgeBg }
                    ]}
                  >
                    <Text
                      style={[
                        styles.timeBadgeText,
                        { color: accent.badgeText }
                      ]}
                    >
                      {sec.timeRange}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text
                style={styles.compactBody}
                numberOfLines={idx === 0 ? 2 : 1}
              >
                {sec.content}
              </Text>
            </View>
          );
        })}
      </View>
    );
  }

  return (
    <View style={styles.fullStack}>
      {sections.map((sec, idx) => {
        const accent = SECTION_ACCENTS[sec.kind];
        return (
          <View
            key={`${sec.kind}-${idx}`}
            style={[
              styles.sectionCard,
              { borderLeftColor: accent.border }
            ]}
          >
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionLabel, { color: accent.label }]}>
                {sec.label}
              </Text>
              {sec.timeRange ? (
                <View
                  style={[
                    styles.timeBadge,
                    { backgroundColor: accent.badgeBg }
                  ]}
                >
                  <Text
                    style={[styles.timeBadgeText, { color: accent.badgeText }]}
                  >
                    {sec.timeRange}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.sectionBody}>{sec.content}</Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  fullStack: {
    gap: 12
  },
  sectionCard: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.border,
    borderLeftWidth: 3,
    paddingHorizontal: 13,
    paddingVertical: 12,
    gap: 8
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6
  },
  timeBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6
  },
  timeBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums']
  },
  sectionBody: {
    color: THEME.textPrimary,
    fontSize: 15,
    lineHeight: 24
  },
  compactStack: {
    gap: 8
  },
  compactBlock: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 10,
    borderLeftWidth: 3,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 4
  },
  compactLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5
  },
  compactBody: {
    color: THEME.textPrimary,
    fontSize: 13,
    lineHeight: 20
  },
  fallbackFullText: {
    color: THEME.textPrimary,
    fontSize: 15,
    lineHeight: 24
  },
  fallbackCompactText: {
    color: THEME.textPrimary,
    fontSize: 14,
    lineHeight: 21
  }
});
