import React, { useMemo, useState } from 'react';
import {
  Alert,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AdSlotInlineCard } from '../components/AdSlotInlineCard';
import { HistoryDetailModal } from '../components/HistoryDetailModal';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { shouldShowInlineHistoryAd } from '../services/adService';
import { VoiceScriptApiClient } from '../services/apiClient';
import {
  extractHistoryHookPreview,
  formatLocalTimeHm,
  groupHistoryByLocalDate,
  HistoryDateSection
} from '../services/historyGrouping';
import { getWritingStyleLabel } from '../services/writingStyleHelpers';
import {
  GeneratedScriptItem,
  QuotaSnapshot,
  UiLanguage,
  VoicePreference
} from '../types/models';

interface HistoryScreenProps {
  api: VoiceScriptApiClient;
  quota: QuotaSnapshot;
  items: GeneratedScriptItem[];
  uiLang: UiLanguage;
  isPro: boolean;
  voicePreference: VoicePreference;
  onChangeVoicePreference: (next: VoicePreference) => void;
  onOpenUpgrade: () => void;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenItem?: (item: GeneratedScriptItem) => void;
  onDeleteItem: (id: string) => void;
}

/**
 * Master–Detail History Screen:
 * - Opens directly into the date-grouped SectionList (`dd/MM/yyyy` sticky headers)
 *   right below AppTopBar without a voice-selector accordion taking up list space
 *   (voice selection remains available inside HistoryDetailModal)
 * - Each compact row displays 2 clean lines (meta with non-truncating style pill +
 *   1-line HOOK + confirmed delete)
 * - Tapping any row opens HistoryDetailModal with full HOOK/Body/Closing, Social Post,
 *   Copy, Nghe Audio, Lưu Ảnh (MP4), MP3, and Delete actions
 * - Preserves AdMob policy: hidden for PRO/UNLIMITED/ADMIN, inline card after 1st item
 *   for FREE accounts with >= 2 records
 */
export function HistoryScreen({
  api,
  quota,
  items,
  uiLang,
  isPro,
  voicePreference,
  onChangeVoicePreference,
  onOpenUpgrade,
  refreshing,
  onRefresh,
  onDeleteItem
}: HistoryScreenProps) {
  const t = getStrings(uiLang);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  const sections = useMemo<HistoryDateSection<GeneratedScriptItem>[]>(
    () => groupHistoryByLocalDate(items),
    [items]
  );

  const firstItemId = sections[0]?.data[0]?.id ?? null;
  const showInlineAd = shouldShowInlineHistoryAd(quota, items.length);

  const selectedDetailItem = useMemo(
    () => items.find((entry) => entry.id === selectedItemId) ?? null,
    [items, selectedItemId]
  );

  const confirmDelete = (id: string) => {
    Alert.alert(t.history.deleteConfirmTitle, t.history.deleteConfirmBody, [
      { text: t.history.cancel, style: 'cancel' },
      {
        text: t.history.delete,
        style: 'destructive',
        onPress: () => {
          if (selectedItemId === id) {
            setSelectedItemId(null);
          }
          onDeleteItem(id);
        }
      }
    ]);
  };

  const getInputTypeBadge = (item: GeneratedScriptItem) => {
    if (item.inputType === 'text') {
      return {
        icon: 'document-text-outline' as const,
        label: t.history.typeText
      };
    }
    if (item.inputType === 'image') {
      return {
        icon: 'image-outline' as const,
        label: t.history.typeImage
      };
    }
    return {
      icon: 'mic-outline' as const,
      label: t.history.typeAudio
    };
  };

  return (
    <View style={styles.container}>
      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        stickySectionHeadersEnabled
        showsVerticalScrollIndicator={false}
        contentContainerStyle={
          items.length === 0 ? styles.emptyList : styles.listContent
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={THEME.accent}
          />
        }
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons
              name="document-text-outline"
              size={44}
              color={THEME.textMuted}
            />
            <Text style={styles.emptyTitle}>{t.history.emptyTitle}</Text>
            <Text style={styles.emptySubtitle}>{t.history.emptySubtitle}</Text>
          </View>
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHeader}>
            <View style={styles.sectionHeaderLeft}>
              <Ionicons
                name="calendar-outline"
                size={14}
                color={THEME.accent}
              />
              <Text style={styles.sectionHeaderTitle}>{section.title}</Text>
            </View>
            <View style={styles.sectionCountBadge}>
              <Text style={styles.sectionCountText}>
                {t.history.itemCount(section.count)}
              </Text>
            </View>
          </View>
        )}
        renderItem={({ item }) => {
          const showInlineAfter = showInlineAd && item.id === firstItemId;
          const typeBadge = getInputTypeBadge(item);
          const timeHm = formatLocalTimeHm(item.createdAt);
          const hookPreview = extractHistoryHookPreview(
            item.videoScript60s,
            item.outputLanguage,
            item.transcript
          );

          return (
            <View style={styles.rowContainer}>
              <TouchableOpacity
                style={styles.itemRow}
                onPress={() => setSelectedItemId(item.id)}
                activeOpacity={0.78}
                accessibilityRole="button"
                accessibilityLabel={hookPreview}
              >
                {/* Line 1: Language + Style (full label) + Type + Local Time + Confirmed Delete */}
                <View style={styles.itemTopLine}>
                  <View style={styles.itemMetaLeft}>
                    <Text style={styles.langFlag}>
                      {item.outputLanguage === 'vi' ? '🇻🇳' : '🇦🇺'}
                    </Text>

                    {item.writingStyle ? (
                      <View style={styles.styleTag}>
                        <Text
                          style={styles.styleTagText}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.85}
                          ellipsizeMode="tail"
                        >
                          {getWritingStyleLabel(item.writingStyle, uiLang)}
                        </Text>
                      </View>
                    ) : null}

                    <View style={styles.typeTag}>
                      <Ionicons
                        name={typeBadge.icon}
                        size={11}
                        color={THEME.textSecondary}
                      />
                      <Text style={styles.typeTagText} numberOfLines={1}>
                        {typeBadge.label}
                      </Text>
                    </View>

                    <Text style={styles.timeText}>{timeHm}</Text>
                  </View>

                  <TouchableOpacity
                    style={styles.deleteIconBtn}
                    onPress={() => confirmDelete(item.id)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t.history.delete}
                  >
                    <Ionicons
                      name="trash-outline"
                      size={16}
                      color={THEME.textMuted}
                    />
                  </TouchableOpacity>
                </View>

                {/* Line 2: Clean 1-line HOOK preview + detail chevron */}
                <View style={styles.itemHookRow}>
                  <Text
                    style={styles.hookText}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                  >
                    {hookPreview}
                  </Text>
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={THEME.textMuted}
                  />
                </View>
              </TouchableOpacity>

              {showInlineAfter ? (
                <View style={styles.inlineAdSpacing}>
                  <AdSlotInlineCard
                    quota={quota}
                    uiLang={uiLang}
                    onPressUpgrade={onOpenUpgrade}
                  />
                </View>
              ) : null}
            </View>
          );
        }}
      />

      <HistoryDetailModal
        visible={selectedDetailItem !== null}
        item={selectedDetailItem}
        api={api}
        uiLang={uiLang}
        isPro={isPro}
        voicePreference={voicePreference}
        onChangeVoicePreference={onChangeVoicePreference}
        onOpenUpgrade={onOpenUpgrade}
        onClose={() => setSelectedItemId(null)}
        onDeleteItem={onDeleteItem}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.bg,
    paddingHorizontal: 16,
    paddingTop: 2
  },
  listContent: {
    paddingBottom: 40
  },
  emptyList: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingBottom: 40
  },
  emptyBox: {
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 24
  },
  emptyTitle: {
    color: THEME.textPrimary,
    fontSize: 17,
    fontWeight: '700'
  },
  emptySubtitle: {
    color: THEME.textSecondary,
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.bg,
    paddingTop: 8,
    paddingBottom: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(148, 163, 184, 0.2)',
    marginBottom: 8
  },
  sectionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  sectionHeaderTitle: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.2
  },
  sectionCountBadge: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: THEME.border,
    paddingHorizontal: 8,
    paddingVertical: 2
  },
  sectionCountText: {
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '700'
  },
  rowContainer: {
    marginBottom: 9
  },
  itemRow: {
    backgroundColor: THEME.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.border,
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 7
  },
  itemTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6
  },
  itemMetaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
    minWidth: 0
  },
  langFlag: {
    fontSize: 14
  },
  styleTag: {
    backgroundColor: 'rgba(99, 102, 241, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(129, 140, 248, 0.4)',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
    flexShrink: 1
  },
  styleTagText: {
    color: '#C7D2FE',
    fontSize: 11,
    fontWeight: '700'
  },
  typeTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 2,
    flexShrink: 0
  },
  typeTagText: {
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '600'
  },
  timeText: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 0
  },
  deleteIconBtn: {
    padding: 3
  },
  itemHookRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  hookText: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '600',
    flex: 1
  },
  inlineAdSpacing: {
    marginTop: 9
  }
});
