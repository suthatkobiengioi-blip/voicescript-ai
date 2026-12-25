import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  LayoutAnimation,
  PanResponder,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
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
import {
  countActiveHistoryFilters,
  DEFAULT_HISTORY_FILTERS,
  filterHistoryItems,
  hasActiveHistoryQueryOrFilters,
  HistoryFilterCriteria,
  shouldCaptureFilterSwipeUp,
  shouldDismissFilterSwipeUp
} from '../services/historySearch';
import {
  getWritingStyleLabel,
  WRITING_STYLE_OPTIONS
} from '../services/writingStyleHelpers';
import {
  ContentInputType,
  GeneratedScriptItem,
  OutputLanguage,
  QuotaSnapshot,
  UiLanguage,
  VoicePreference,
  WritingStyle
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
 * Master–Detail History Screen with instant Vietnamese-diacritic-insensitive search,
 * quoted exact-phrase search ("..."), and collapsible Type / Language / Writing Style filters:
 * - Compact search bar + Filter toggle directly below AppTopBar
 * - Filter panel supports both tapping the Filter button and swiping up smoothly (PanResponder)
 * - Filtered records flow into `groupHistoryByLocalDate` (`dd/MM/yyyy` sticky headers)
 * - Tapping any compact 2-line row opens HistoryDetailModal (with full content, voice selector,
 *   Copy, Nghe Audio, Lưu Ảnh MP4, MP3, and Delete)
 * - Preserves AdMob policy: hidden for PRO/UNLIMITED/ADMIN, inline card after 1st item
 *   for FREE accounts with >= 2 visible records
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
  const [filters, setFilters] = useState<HistoryFilterCriteria>(
    DEFAULT_HISTORY_FILTERS
  );
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const filterDragY = useRef(new Animated.Value(0)).current;

  const closeFilterPanel = useCallback(() => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    filterDragY.setValue(0);
    setFilterPanelOpen(false);
  }, [filterDragY]);

  const toggleFilterPanel = useCallback(() => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    filterDragY.setValue(0);
    setFilterPanelOpen((prev) => !prev);
  }, [filterDragY]);

  const filterPanResponder = useMemo(
    () =>
      PanResponder.create({
        // Never intercept initial taps so filter chips receive onPress cleanly
        onStartShouldSetPanResponder: () => false,
        onStartShouldSetPanResponderCapture: () => false,
        onMoveShouldSetPanResponder: (_evt, gesture) =>
          shouldCaptureFilterSwipeUp(gesture.dx, gesture.dy),
        onPanResponderMove: (_evt, gesture) => {
          filterDragY.setValue(Math.min(0, gesture.dy));
        },
        onPanResponderRelease: (_evt, gesture) => {
          if (shouldDismissFilterSwipeUp(gesture.dy, gesture.vy)) {
            closeFilterPanel();
          } else {
            Animated.spring(filterDragY, {
              toValue: 0,
              useNativeDriver: true,
              speed: 24,
              bounciness: 6
            }).start();
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(filterDragY, {
            toValue: 0,
            useNativeDriver: true,
            speed: 24,
            bounciness: 6
          }).start();
        }
      }),
    [closeFilterPanel, filterDragY]
  );

  const filterPanelOpacity = filterDragY.interpolate({
    inputRange: [-80, 0],
    outputRange: [0.45, 1],
    extrapolate: 'clamp'
  });

  const activeFilterCount = useMemo(
    () => countActiveHistoryFilters(filters),
    [filters]
  );
  const isSearchingOrFiltering = useMemo(
    () => hasActiveHistoryQueryOrFilters(filters),
    [filters]
  );

  const filteredItems = useMemo(
    () => filterHistoryItems(items, filters),
    [items, filters]
  );

  const sections = useMemo<HistoryDateSection<GeneratedScriptItem>[]>(
    () => groupHistoryByLocalDate(filteredItems),
    [filteredItems]
  );

  const firstItemId = sections[0]?.data[0]?.id ?? null;
  const showInlineAd = shouldShowInlineHistoryAd(quota, filteredItems.length);

  const selectedDetailItem = useMemo(
    () => items.find((entry) => entry.id === selectedItemId) ?? null,
    [items, selectedItemId]
  );

  const handleResetFilters = () => {
    setFilters(DEFAULT_HISTORY_FILTERS);
    closeFilterPanel();
  };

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
    if (item.inputType === 'video') {
      return {
        icon: 'videocam-outline' as const,
        label: t.history.typeVideo
      };
    }
    return {
      icon: 'mic-outline' as const,
      label: t.history.typeAudio
    };
  };

  const inputTypeOptions: ReadonlyArray<{
    key: 'all' | ContentInputType;
    label: string;
  }> = [
    { key: 'all', label: t.history.filterAll },
    { key: 'audio', label: t.history.typeAudio },
    { key: 'text', label: t.history.typeText },
    { key: 'image', label: t.history.typeImage },
    { key: 'video', label: t.history.typeVideo }
  ];

  const langOptions: ReadonlyArray<{
    key: 'all' | OutputLanguage;
    label: string;
  }> = [
    { key: 'all', label: t.history.filterAll },
    { key: 'vi', label: '🇻🇳 VI' },
    { key: 'en', label: '🇦🇺 EN' }
  ];

  return (
    <View style={styles.container}>
      {items.length > 0 ? (
        <View style={styles.searchSection}>
          {/* Compact 1-row Search Bar + Filter Toggle */}
          <View style={styles.searchRow}>
            <View style={styles.searchInputWrap}>
              <Ionicons
                name="search-outline"
                size={16}
                color={THEME.textMuted}
              />
              <TextInput
                style={styles.searchInput}
                value={filters.query}
                onChangeText={(text) =>
                  setFilters((prev) => ({ ...prev, query: text }))
                }
                placeholder={t.history.searchPlaceholder}
                placeholderTextColor={THEME.textMuted}
                returnKeyType="search"
                autoCorrect={false}
                autoCapitalize="none"
                accessibilityLabel={t.history.searchPlaceholder}
              />
              {filters.query.length > 0 ? (
                <TouchableOpacity
                  onPress={() =>
                    setFilters((prev) => ({ ...prev, query: '' }))
                  }
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={t.history.clearSearchLabel}
                >
                  <Ionicons
                    name="close-circle"
                    size={17}
                    color={THEME.textSecondary}
                  />
                </TouchableOpacity>
              ) : null}
            </View>

            <TouchableOpacity
              style={[
                styles.filterToggleBtn,
                (filterPanelOpen || activeFilterCount > 0) &&
                  styles.filterToggleBtnActive
              ]}
              onPress={toggleFilterPanel}
              activeOpacity={0.78}
              accessibilityRole="button"
              accessibilityState={{ expanded: filterPanelOpen }}
              accessibilityLabel={t.history.filterBtn}
            >
              <Ionicons
                name="options-outline"
                size={15}
                color={
                  filterPanelOpen || activeFilterCount > 0
                    ? THEME.white
                    : THEME.accent
                }
              />
              <Text
                style={[
                  styles.filterToggleText,
                  (filterPanelOpen || activeFilterCount > 0) &&
                    styles.filterToggleTextActive
                ]}
                numberOfLines={1}
              >
                {activeFilterCount > 0
                  ? `${t.history.filterBtn} (${activeFilterCount})`
                  : t.history.filterBtn}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Collapsible Filter Panel — toggle via button OR swipe up smoothly */}
          {filterPanelOpen ? (
            <Animated.View
              {...filterPanResponder.panHandlers}
              style={[
                styles.filterPanel,
                {
                  transform: [{ translateY: filterDragY }],
                  opacity: filterPanelOpacity
                }
              ]}
            >
              {/* Input Type filter */}
              <View style={styles.filterGroup}>
                <Text style={styles.filterGroupLabel}>
                  {t.history.filterTypeLabel}
                </Text>
                <View style={styles.filterChipWrap}>
                  {inputTypeOptions.map((opt) => {
                    const active = filters.inputType === opt.key;
                    return (
                      <TouchableOpacity
                        key={opt.key}
                        style={[
                          styles.filterChip,
                          active && styles.filterChipActive
                        ]}
                        onPress={() =>
                          setFilters((prev) => ({
                            ...prev,
                            inputType: opt.key
                          }))
                        }
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                      >
                        <Text
                          style={[
                            styles.filterChipText,
                            active && styles.filterChipTextActive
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

              {/* Language filter */}
              <View style={styles.filterGroup}>
                <Text style={styles.filterGroupLabel}>
                  {t.history.filterLangLabel}
                </Text>
                <View style={styles.filterChipWrap}>
                  {langOptions.map((opt) => {
                    const active = filters.outputLanguage === opt.key;
                    return (
                      <TouchableOpacity
                        key={opt.key}
                        style={[
                          styles.filterChip,
                          active && styles.filterChipActive
                        ]}
                        onPress={() =>
                          setFilters((prev) => ({
                            ...prev,
                            outputLanguage: opt.key
                          }))
                        }
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                      >
                        <Text
                          style={[
                            styles.filterChipText,
                            active && styles.filterChipTextActive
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

              {/* Writing Style filter */}
              <View style={styles.filterGroup}>
                <Text style={styles.filterGroupLabel}>
                  {t.history.filterStyleLabel}
                </Text>
                <View style={styles.filterChipWrap}>
                  {(
                    [
                      { key: 'all' as const, label: t.history.filterAll },
                      ...WRITING_STYLE_OPTIONS.map((opt) => ({
                        key: opt.key as WritingStyle,
                        label: getWritingStyleLabel(opt.key, uiLang)
                      }))
                    ] as ReadonlyArray<{
                      key: 'all' | WritingStyle;
                      label: string;
                    }>
                  ).map((opt) => {
                    const active = filters.writingStyle === opt.key;
                    return (
                      <TouchableOpacity
                        key={opt.key}
                        style={[
                          styles.filterChip,
                          active && styles.filterChipActive
                        ]}
                        onPress={() =>
                          setFilters((prev) => ({
                            ...prev,
                            writingStyle: opt.key
                          }))
                        }
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                      >
                        <Text
                          style={[
                            styles.filterChipText,
                            active && styles.filterChipTextActive
                          ]}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.85}
                        >
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* Subtle bottom drag handle pill (swipe up or tap to collapse) */}
              <TouchableOpacity
                style={styles.dragHandleArea}
                onPress={closeFilterPanel}
                activeOpacity={0.7}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={t.history.closeDetail}
              >
                <View style={styles.dragHandlePill} />
              </TouchableOpacity>
            </Animated.View>
          ) : null}

          {/* Result count + quick Clear Filters link while searching/filtering */}
          {isSearchingOrFiltering ? (
            <View style={styles.resultMetaRow}>
              <Text style={styles.resultCountText}>
                {t.history.resultsCount(filteredItems.length)}
              </Text>
              <TouchableOpacity
                onPress={handleResetFilters}
                hitSlop={6}
                accessibilityRole="button"
              >
                <Text style={styles.clearInlineLink}>
                  {t.history.clearFiltersBtn}
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>
      ) : null}

      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        stickySectionHeadersEnabled
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onScrollBeginDrag={() => {
          if (filterPanelOpen) {
            closeFilterPanel();
          }
        }}
        contentContainerStyle={
          sections.length === 0 ? styles.emptyList : styles.listContent
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={THEME.accent}
          />
        }
        ListEmptyComponent={
          items.length > 0 && isSearchingOrFiltering ? (
            <View style={styles.emptyBox}>
              <Ionicons
                name="search-outline"
                size={40}
                color={THEME.textMuted}
              />
              <Text style={styles.emptyTitle}>{t.history.noResultsTitle}</Text>
              <Text style={styles.emptySubtitle}>
                {t.history.noResultsSubtitle}
              </Text>
              <TouchableOpacity
                style={styles.clearFiltersBtn}
                onPress={handleResetFilters}
                accessibilityRole="button"
              >
                <Ionicons name="refresh" size={15} color={THEME.white} />
                <Text style={styles.clearFiltersBtnText}>
                  {t.history.clearFiltersBtn}
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.emptyBox}>
              <Ionicons
                name="document-text-outline"
                size={44}
                color={THEME.textMuted}
              />
              <Text style={styles.emptyTitle}>{t.history.emptyTitle}</Text>
              <Text style={styles.emptySubtitle}>{t.history.emptySubtitle}</Text>
            </View>
          )
        }
        renderSectionHeader={({ section }) => {
          const isFirstSection = sections[0]?.dateKey === section.dateKey;
          return (
            <View
              style={[
                styles.sectionHeaderOuter,
                !isFirstSection && styles.sectionHeaderOuterSpaced
              ]}
            >
              {!isFirstSection ? <View style={styles.sectionDivider} /> : null}
              <View style={styles.sectionHeader}>
                <View style={styles.sectionHeaderLeft}>
                  <Ionicons
                    name="calendar"
                    size={15}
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
            </View>
          );
        }}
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
    backgroundColor: THEME.groupedBg,
    paddingHorizontal: 16,
    paddingTop: 10
  },
  searchSection: {
    gap: 8,
    marginBottom: 4
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  searchInputWrap: {
    flex: 1,
    minWidth: 0,
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 6
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    color: THEME.textPrimary,
    fontSize: 13,
    paddingVertical: 0
  },
  filterToggleBtn: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 6
  },
  filterToggleBtnActive: {
    backgroundColor: THEME.primary,
    borderColor: THEME.primary
  },
  filterToggleText: {
    color: THEME.accent,
    fontSize: 12,
    fontWeight: '700'
  },
  filterToggleTextActive: {
    color: THEME.white
  },
  filterPanel: {
    backgroundColor: THEME.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.border,
    paddingHorizontal: 11,
    paddingTop: 11,
    paddingBottom: 6,
    gap: 9
  },
  dragHandleArea: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 4,
    paddingBottom: 4
  },
  dragHandlePill: {
    width: 38,
    height: 4,
    borderRadius: 999,
    backgroundColor: THEME.dragHandle
  },
  filterGroup: {
    gap: 5
  },
  filterGroupLabel: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '700'
  },
  filterChipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6
  },
  filterChip: {
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5
  },
  filterChipActive: {
    backgroundColor: THEME.primary,
    borderColor: THEME.primary
  },
  filterChipText: {
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '700'
  },
  filterChipTextActive: {
    color: THEME.white
  },
  resultMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2
  },
  resultCountText: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '600'
  },
  clearInlineLink: {
    color: THEME.accent,
    fontSize: 12,
    fontWeight: '700'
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
    fontWeight: '700',
    textAlign: 'center'
  },
  emptySubtitle: {
    color: THEME.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19
  },
  clearFiltersBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: THEME.primary,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 9,
    marginTop: 4
  },
  clearFiltersBtnText: {
    color: THEME.white,
    fontSize: 13,
    fontWeight: '700'
  },
  sectionHeaderOuter: {
    backgroundColor: THEME.groupedBg,
    paddingTop: 8,
    paddingBottom: 8
  },
  sectionHeaderOuterSpaced: {
    paddingTop: 18
  },
  sectionDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: THEME.border,
    marginBottom: 12
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.primarySoft,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    borderLeftWidth: 3,
    borderLeftColor: THEME.primary,
    paddingVertical: 10,
    paddingHorizontal: 12
  },
  sectionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  sectionHeaderTitle: {
    color: THEME.primaryTextStrong,
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.3,
    fontVariant: ['tabular-nums']
  },
  sectionCountBadge: {
    backgroundColor: THEME.white,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    paddingHorizontal: 9,
    paddingVertical: 3
  },
  sectionCountText: {
    color: THEME.primaryText,
    fontSize: 11,
    fontWeight: '700'
  },
  rowContainer: {
    marginBottom: 9
  },
  itemRow: {
    marginLeft: 6,
    backgroundColor: THEME.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.border,
    paddingHorizontal: 12,
    paddingVertical: 11,
    gap: 9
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
    fontSize: 13
  },
  styleTag: {
    backgroundColor: THEME.primarySoft,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
    flexShrink: 1
  },
  styleTagText: {
    color: THEME.primaryText,
    fontSize: 11,
    fontWeight: '600'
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
    fontSize: 10,
    fontWeight: '600'
  },
  timeText: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '500',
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
    lineHeight: 20,
    flex: 1
  },
  inlineAdSpacing: {
    marginTop: 10
  }
});
