import React, { useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { formatSeconds } from '../services/quotaHelpers';
import { GeneratedScriptItem, UiLanguage } from '../types/models';

interface ResultScreenProps {
  script: GeneratedScriptItem;
  uiLang: UiLanguage;
  onBack: () => void;
}

export function ResultScreen({ script, uiLang, onBack }: ResultScreenProps) {
  const t = getStrings(uiLang);
  const [copiedSection, setCopiedSection] = useState<'video' | 'social' | null>(
    null
  );

  const handleCopy = async (section: 'video' | 'social', text: string) => {
    await Clipboard.setStringAsync(text);
    setCopiedSection(section);
    setTimeout(() => setCopiedSection(null), 2000);
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={onBack}>
          <Ionicons name="arrow-back" size={22} color={THEME.textPrimary} />
          <Text style={styles.backText}>{t.result.back}</Text>
        </TouchableOpacity>
        <View style={styles.metaPill}>
          <Text style={styles.metaText}>
            {script.outputLanguage.toUpperCase()} •{' '}
            {formatSeconds(script.durationSeconds)}
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={styles.screenTitle}>{t.result.title}</Text>

        {/* Output 1: 60-second short video script with engaging Hook */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>{t.result.videoCardTitle}</Text>
            <TouchableOpacity
              style={styles.copyBtn}
              onPress={() => handleCopy('video', script.videoScript60s)}
            >
              <Ionicons
                name={copiedSection === 'video' ? 'checkmark' : 'copy-outline'}
                size={15}
                color={THEME.white}
              />
              <Text style={styles.copyBtnText}>
                {copiedSection === 'video' ? t.result.copiedBtn : t.result.copyBtn}
              </Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.cardBody}>{script.videoScript60s}</Text>
        </View>

        {/* Output 2: Short 3-4 sentence social media post */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>{t.result.socialCardTitle}</Text>
            <TouchableOpacity
              style={styles.copyBtn}
              onPress={() => handleCopy('social', script.socialPost)}
            >
              <Ionicons
                name={copiedSection === 'social' ? 'checkmark' : 'copy-outline'}
                size={15}
                color={THEME.white}
              />
              <Text style={styles.copyBtnText}>
                {copiedSection === 'social' ? t.result.copiedBtn : t.result.copyBtn}
              </Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.cardBody}>{script.socialPost}</Text>
        </View>

        {script.transcript ? (
          <View style={styles.transcriptCard}>
            <Text style={styles.transcriptTitle}>{t.result.transcriptTitle}</Text>
            <Text style={styles.transcriptBody}>{script.transcript}</Text>
            <Text style={styles.modelTag}>AI: {script.modelUsed}</Text>
          </View>
        ) : null}

        <TouchableOpacity style={styles.newBtn} onPress={onBack}>
          <Ionicons name="mic" size={18} color={THEME.white} />
          <Text style={styles.newBtnText}>{t.result.recordNewBtn}</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.bg
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: THEME.border
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  backText: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '600'
  },
  metaPill: {
    backgroundColor: THEME.surfaceElevated,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999
  },
  metaText: {
    color: THEME.accent,
    fontSize: 12,
    fontWeight: '700'
  },
  scroll: {
    padding: 18,
    gap: 14,
    paddingBottom: 32
  },
  screenTitle: {
    color: THEME.textPrimary,
    fontSize: 22,
    fontWeight: '800'
  },
  card: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 16,
    gap: 12
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8
  },
  cardTitle: {
    color: THEME.accent,
    fontSize: 14,
    fontWeight: '700',
    flex: 1
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.primary,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8
  },
  copyBtnText: {
    color: THEME.white,
    fontSize: 12,
    fontWeight: '700'
  },
  cardBody: {
    color: THEME.textPrimary,
    fontSize: 15,
    lineHeight: 23
  },
  transcriptCard: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 14,
    padding: 14,
    gap: 6
  },
  transcriptTitle: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '700'
  },
  transcriptBody: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 19
  },
  modelTag: {
    color: THEME.textMuted,
    fontSize: 11,
    marginTop: 4
  },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.primary,
    borderRadius: 14,
    paddingVertical: 14
  },
  newBtnText: {
    color: THEME.white,
    fontSize: 16,
    fontWeight: '700'
  }
});
