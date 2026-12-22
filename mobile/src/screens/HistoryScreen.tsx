import React, { useMemo, useState } from 'react';
import {
  Alert,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AdSlotInlineCard } from '../components/AdSlotInlineCard';
import { HistoryDatePickerModal } from '../components/HistoryDatePickerModal';
import { HistoryDetailModal } from '../components/HistoryDetailModal';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { shouldShowInlineHistoryAd } from '../services/adService';
import { VoiceScriptApiClient } from '../services/apiClient';
import {
  extractHistoryHookPreview,
  formatDateKeyDdMmYyyy,
  formatLocalTimeHm,
  groupHistoryByLocalDate,
  HistoryDateSection
} from '../services/historyGrouping';
import {
  countActiveHistoryFilters,
  DEFAULT_HISTORY_FILTERS,
  extractAvailableHistoryDates,
  filterHistoryItems,
  getTodayLocalDateKey,
  hasActiveHistoryQueryOrFilters,
  HistoryFilterCriteria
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
  const [datePickerOpen, setDatePickerOpen] = useState(false);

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

  const availableDates = useMemo(
    () => extractAvailableHistoryDates(items),
    [items]
  );
  const todayDateKey = getTodayLocalDateKey();
  const selectedDateLabel = filters.dateKey
    ? formatDateKeyDdMmYyyy(filters.dateKey)
    : null;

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
    setFilterPanelOpen(false);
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
    { key: 'image', label: t.history.typeImage }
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
              onPress={() => setFilterPanelOpen((prev) => !prev)}
              activeOpacity={0.78}
              accessibilityRole="button"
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

          {/* Collapsible Filter Panel (takes 0px when collapsed) */}
          {filterPanelOpen ? (
            <View style={styles.filterPanel}>
              {/* Specific Local Date filter (Tất cả / Hôm nay / Chọn ngày... + recent dd/MM/yyyy) */}
              <View style={styles.filterGroup}>
                <Text style={styles.filterGroupLabel}>
                  {t.history.filterDateLabel}
                </Text>
                <View style={styles.filterChipWrap}>
                  <TouchableOpacity
                    style={[
                      styles.filterChip,
                      filters.dateKey === null && styles.filterChipActive
                    ]}
                    onPress={() =>
                      setFilters((prev) => ({ ...prev, dateKey: null }))
                    }
                    accessibilityRole="button"
                    accessibilityState={{ selected: filters.dateKey === null }}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        filters.dateKey === null && styles.filterChipTextActive
                      ]}
                      numberOfLines={1}
                    >
                      {t.history.filterAll}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.filterChip,
                      filters.dateKey === todayDateKey &&
                        styles.filterChipActive
                    ]}
                    onPress={() =>
                      setFilters((prev) => ({
                        ...prev,
                        dateKey:
                          prev.dateKey === todayDateKey ? null : todayDateKey
                      }))
                    }
                    accessibilityRole="button"
                    accessibilityState={{
                      selected: filters.dateKey === todayDateKey
                    }}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        filters.dateKey === todayDateKey &&
                          styles.filterChipTextActive
                      ]}
                      numberOfLines={1}
                    >
                      {t.history.filterToday}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.pickDateChip,
                      filters.dateKey !== null && styles.pickDateChipHighlighted
                    ]}
                    onPress={() => setDatePickerOpen(true)}
                    accessibilityRole="button"
                    accessibilityLabel={t.history.pickDateBtn}
                  >
                    <Ionicons
                      name="calendar-outline"
                      size={12}
                      color={THEME.accent}
                    />
                    <Text style={styles.pickDateChipText} numberOfLines={1}>
                      {t.history.pickDateBtn}
                    </Text>
                  </TouchableOpacity>

                  {selectedDateLabel ? (
                    <TouchableOpacity
                      style={styles.activeDateChip}
                      onPress={() =>
                        setFilters((prev) => ({ ...prev, dateKey: null }))
                      }
                      accessibilityRole="button"
                      accessibilityLabel={`${selectedDateLabel} — ${t.history.clearFiltersBtn}`}
                    >
                      <Text style={styles.activeDateChipText} numberOfLines={1}>
                        {selectedDateLabel}
                      </Text>
                      <Ionicons
                        name="close"
                        size={13}
                        color={THEME.white}
                      />
                    </TouchableOpacity>
                  ) : null}
                </View>

                {availableDates.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={styles.filterDateScrollRow}
                  >
                    {availableDates.map((opt) => {
                      const active = filters.dateKey === opt.dateKey;
                      return (
                        <TouchableOpacity
                          key={opt.dateKey}
                          style={[
                            styles.filterChip,
                            active && styles.filterChipActive
                          ]}
                          onPress={() =>
                            setFilters((prev) => ({
                              ...prev,
                              dateKey:
                                prev.dateKey === opt.dateKey
                                  ? null
                                  : opt.dateKey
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
                            {opt.label} ({opt.count})
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                ) : null}
              </View>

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
            </View>
          ) : null}

          {/* Result count + removable active date chip + Clear Filters link */}
          {isSearchingOrFiltering ? (
            <View style={styles.resultMetaRow}>
              <View style={styles.resultMetaLeft}>
                <Text style={styles.resultCountText}>
                  {t.history.resultsCount(filteredItems.length)}
                </Text>
                {selectedDateLabel && !filterPanelOpen ? (
                  <TouchableOpacity
                    style={styles.activeDateChip}
                    onPress={() =>
                      setFilters((prev) => ({ ...prev, dateKey: null }))
                    }
                    hitSlop={4}
                    accessibilityRole="button"
                    accessibilityLabel={`${selectedDateLabel} — ${t.history.clearFiltersBtn}`}
                  >
                    <Ionicons
                      name="calendar-outline"
                      size={11}
                      color={THEME.white}
                    />
                    <Text style={styles.activeDateChipText} numberOfLines={1}>
                      {selectedDateLabel}
                    </Text>
                    <Ionicons name="close" size={12} color={THEME.white} />
                  </TouchableOpacity>
                ) : null}
              </View>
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
                name={selectedDateLabel ? 'calendar-outline' : 'search-outline'}
                size={40}
                color={THEME.textMuted}
              />
              <Text style={styles.emptyTitle}>
                {selectedDateLabel
                  ? t.history.noResultsOnDateTitle(selectedDateLabel)
                  : t.history.noResultsTitle}
              </Text>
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

      <HistoryDatePickerModal
        visible={datePickerOpen}
        uiLang={uiLang}
        selectedDateKey={filters.dateKey}
        availableDates={availableDates}
        onSelectDateKey={(nextDateKey) =>
          setFilters((prev) => ({ ...prev, dateKey: nextDateKey }))
        }
        onClose={() => setDatePickerOpen(false)}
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
    padding: 11,
    gap: 9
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
  filterDateScrollRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: 4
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
  pickDateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(99, 102, 241, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(129, 140, 248, 0.45)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5
  },
  pickDateChipHighlighted: {
    borderColor: THEME.accent
  },
  pickDateChipText: {
    color: '#C7D2FE',
    fontSize: 11,
    fontWeight: '700'
  },
  activeDateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: THEME.primary,
    borderWidth: 1,
    borderColor: THEME.primary,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4
  },
  activeDateChipText: {
    color: THEME.white,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums']
  },
  resultMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 2
  },
  resultMetaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    flex: 1,
    minWidth: 0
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
