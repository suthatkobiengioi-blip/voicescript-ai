import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { THEME } from '../config/theme';
import { splitSocialPostParagraphs } from '../services/scriptFormatHelpers';

interface SocialPostViewProps {
  postText: string;
  compact?: boolean;
  compactLabel?: string;
}

/**
 * Renders a 3–4 sentence social media post as 2 clean, airy paragraphs
 * with clear spacing and generous line height (24px) for effortless reading.
 * Safely falls back to a single paragraph for short 1-sentence posts.
 */
export function SocialPostView({
  postText,
  compact = false,
  compactLabel
}: SocialPostViewProps) {
  const paragraphs = useMemo(
    () => splitSocialPostParagraphs(postText),
    [postText]
  );

  if (paragraphs.length === 0) {
    return null;
  }

  if (compact) {
    return (
      <View style={styles.compactContainer}>
        {compactLabel ? (
          <Text style={styles.compactLabel} numberOfLines={1}>
            {compactLabel}
          </Text>
        ) : null}
        <View style={styles.compactParagraphList}>
          {paragraphs.slice(0, 2).map((para, idx) => (
            <Text
              key={`social-compact-${idx}`}
              style={styles.compactParagraph}
              numberOfLines={idx === 0 ? 2 : 1}
            >
              {para}
            </Text>
          ))}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.fullContainer}>
      {paragraphs.map((para, idx) => (
        <View
          key={`social-para-${idx}`}
          style={[
            styles.paragraphBlock,
            idx > 0 && styles.paragraphBlockSeparated
          ]}
        >
          <Text style={styles.fullParagraph}>{para}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  fullContainer: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.border,
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 12
  },
  paragraphBlock: {
    width: '100%'
  },
  paragraphBlockSeparated: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(148, 163, 184, 0.22)',
    paddingTop: 12
  },
  fullParagraph: {
    color: THEME.textPrimary,
    fontSize: 15,
    lineHeight: 24
  },
  compactContainer: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 10,
    borderLeftWidth: 3,
    borderLeftColor: THEME.accent,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 4
  },
  compactLabel: {
    color: THEME.accent,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5
  },
  compactParagraphList: {
    gap: 6
  },
  compactParagraph: {
    color: THEME.textPrimary,
    fontSize: 13,
    lineHeight: 20
  }
});
