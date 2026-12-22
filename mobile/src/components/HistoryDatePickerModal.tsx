import React, { useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { formatDateKeyDdMmYyyy } from '../services/historyGrouping';
import {
  buildMonthCalendarGrid,
  getTodayLocalDateKey,
  HistoryDateOption,
  parseDateInputToLocalKey
} from '../services/historySearch';
import { UiLanguage } from '../types/models';

interface HistoryDatePickerModalProps {
  visible: boolean;
  uiLang: UiLanguage;
  selectedDateKey: string | null;
  availableDates: readonly HistoryDateOption[];
  onSelectDateKey: (dateKey: string | null) => void;
  onClose: () => void;
}

const WEEKDAYS_VI = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;
const WEEKDAYS_EN = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;

function parseYearMonthFromKey(dateKey: string | null): {
  year: number;
  month: number;
} {
  if (dateKey) {
    const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(dateKey);
    if (m) {
      return { year: Number(m[1]), month: Number(m[2]) };
    }
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

/**
 * Pure React Native (100% Expo Go & EAS Build compatible) visual month calendar
 * + manual `dd/MM/yyyy` input modal for selecting any exact local calendar date.
 * Highlights days containing history records with visual markers & record counts.
 */
export function HistoryDatePickerModal({
  visible,
  uiLang,
  selectedDateKey,
  availableDates,
  onSelectDateKey,
  onClose
}: HistoryDatePickerModalProps) {
  const t = getStrings(uiLang).history;
  const todayKey = getTodayLocalDateKey();

  const initialYm = parseYearMonthFromKey(selectedDateKey);
  const [viewYear, setViewYear] = useState(initialYm.year);
  const [viewMonth, setViewMonth] = useState(initialYm.month);
  const [manualInput, setManualInput] = useState(
    selectedDateKey ? formatDateKeyDdMmYyyy(selectedDateKey) : ''
  );
  const [inputError, setInputError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    const ym = parseYearMonthFromKey(selectedDateKey);
    setViewYear(ym.year);
    setViewMonth(ym.month);
    setManualInput(
      selectedDateKey ? formatDateKeyDdMmYyyy(selectedDateKey) : ''
    );
    setInputError(null);
  }, [visible, selectedDateKey]);

  const dateCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of availableDates) {
      map.set(entry.dateKey, entry.count);
    }
    return map;
  }, [availableDates]);

  const cells = useMemo(
    () => buildMonthCalendarGrid(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  const shiftMonth = (delta: number) => {
    let nextMonth = viewMonth + delta;
    let nextYear = viewYear;
    while (nextMonth < 1) {
      nextMonth += 12;
      nextYear -= 1;
    }
    while (nextMonth > 12) {
      nextMonth -= 12;
      nextYear += 1;
    }
    if (nextYear < 1900 || nextYear > 2100) return;
    setViewYear(nextYear);
    setViewMonth(nextMonth);
  };

  const shiftYear = (delta: number) => {
    const nextYear = viewYear + delta;
    if (nextYear < 1900 || nextYear > 2100) return;
    setViewYear(nextYear);
  };

  const handleApplyManualInput = () => {
    const trimmed = manualInput.trim();
    if (!trimmed) {
      onSelectDateKey(null);
      onClose();
      return;
    }

    const parsedKey = parseDateInputToLocalKey(trimmed);
    if (!parsedKey) {
      setInputError(t.dateInputInvalid);
      return;
    }

    setInputError(null);
    onSelectDateKey(parsedKey);
    onClose();
  };

  const handleSelectCell = (dateKey: string) => {
    setInputError(null);
    onSelectDateKey(dateKey);
    onClose();
  };

  const weekdays = uiLang === 'vi' ? WEEKDAYS_VI : WEEKDAYS_EN;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.dialog}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <Ionicons name="calendar" size={18} color={THEME.accent} />
              <Text style={styles.title} numberOfLines={1}>
                {t.datePickerTitle}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={onClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t.closeDetail}
            >
              <Ionicons name="close" size={20} color={THEME.textPrimary} />
            </TouchableOpacity>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.body}
          >
            {/* Manual dd/MM/yyyy Input */}
            <View style={styles.manualSection}>
              <Text style={styles.fieldLabel}>{t.dateInputLabel}</Text>
              <View style={styles.manualRow}>
                <TextInput
                  style={[
                    styles.manualInput,
                    inputError ? styles.manualInputError : null
                  ]}
                  value={manualInput}
                  onChangeText={(text) => {
                    setManualInput(text);
                    if (inputError) setInputError(null);
                  }}
                  placeholder={t.dateInputPlaceholder}
                  placeholderTextColor={THEME.textMuted}
                  keyboardType="numbers-and-punctuation"
                  returnKeyType="done"
                  onSubmitEditing={handleApplyManualInput}
                  maxLength={12}
                  autoCorrect={false}
                />
                <TouchableOpacity
                  style={styles.applyBtn}
                  onPress={handleApplyManualInput}
                  accessibilityRole="button"
                >
                  <Text
                    style={styles.applyBtnText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.85}
                  >
                    {t.dateInputApply}
                  </Text>
                </TouchableOpacity>
              </View>
              {inputError ? (
                <Text style={styles.errorText}>{inputError}</Text>
              ) : null}
            </View>

            {/* Visual Month Calendar */}
            <View style={styles.calendarBox}>
              {/* Month & Year Navigation */}
              <View style={styles.navRow}>
                <View style={styles.navBtnGroup}>
                  <TouchableOpacity
                    style={styles.navBtn}
                    onPress={() => shiftYear(-1)}
                    hitSlop={6}
                    accessibilityRole="button"
                  >
                    <Ionicons
                      name="play-back-outline"
                      size={14}
                      color={THEME.textSecondary}
                    />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.navBtn}
                    onPress={() => shiftMonth(-1)}
                    hitSlop={6}
                    accessibilityRole="button"
                  >
                    <Ionicons
                      name="chevron-back"
                      size={16}
                      color={THEME.textPrimary}
                    />
                  </TouchableOpacity>
                </View>

                <Text style={styles.monthYearText} numberOfLines={1}>
                  {t.monthYearLabel(viewMonth, viewYear)}
                </Text>

                <View style={styles.navBtnGroup}>
                  <TouchableOpacity
                    style={styles.navBtn}
                    onPress={() => shiftMonth(1)}
                    hitSlop={6}
                    accessibilityRole="button"
                  >
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={THEME.textPrimary}
                    />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.navBtn}
                    onPress={() => shiftYear(1)}
                    hitSlop={6}
                    accessibilityRole="button"
                  >
                    <Ionicons
                      name="play-forward-outline"
                      size={14}
                      color={THEME.textSecondary}
                    />
                  </TouchableOpacity>
                </View>
              </View>

              {/* Weekday Headers */}
              <View style={styles.weekHeaderRow}>
                {weekdays.map((wd) => (
                  <View key={wd} style={styles.weekHeaderCell}>
                    <Text style={styles.weekHeaderText}>{wd}</Text>
                  </View>
                ))}
              </View>

              {/* Day Cells Grid */}
              <View style={styles.daysGrid}>
                {cells.map((cell, idx) => {
                  if (!cell.dateKey || cell.day === null) {
                    return <View key={`blank-${idx}`} style={styles.dayCellWrap} />;
                  }

                  const dateKey = cell.dateKey;
                  const count = dateCountMap.get(dateKey) ?? 0;
                  const hasData = count > 0;
                  const isSelected = selectedDateKey === dateKey;
                  const isToday = dateKey === todayKey;

                  return (
                    <View key={dateKey} style={styles.dayCellWrap}>
                      <TouchableOpacity
                        style={[
                          styles.dayCell,
                          hasData && styles.dayCellHasData,
                          isToday && styles.dayCellToday,
                          isSelected && styles.dayCellSelected
                        ]}
                        onPress={() => handleSelectCell(dateKey)}
                        activeOpacity={0.75}
                        accessibilityRole="button"
                        accessibilityLabel={`${formatDateKeyDdMmYyyy(dateKey)}${hasData ? ` (${count})` : ''}`}
                      >
                        <Text
                          style={[
                            styles.dayNumber,
                            hasData && styles.dayNumberHasData,
                            isSelected && styles.dayNumberSelected
                          ]}
                        >
                          {cell.day}
                        </Text>
                        {hasData ? (
                          <View
                            style={[
                              styles.countDot,
                              isSelected && styles.countDotSelected
                            ]}
                          >
                            <Text
                              style={[
                                styles.countDotText,
                                isSelected && styles.countDotTextSelected
                              ]}
                            >
                              {count > 99 ? '99+' : count}
                            </Text>
                          </View>
                        ) : (
                          <View style={styles.countDotPlaceholder} />
                        )}
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </View>

              {/* Legend */}
              <View style={styles.legendRow}>
                <View style={styles.legendDot} />
                <Text style={styles.legendText}>{t.dateLegendHasData}</Text>
              </View>
            </View>

            {/* Footer quick buttons */}
            <View style={styles.footerRow}>
              <TouchableOpacity
                style={styles.footerSecondaryBtn}
                onPress={() => {
                  onSelectDateKey(todayKey);
                  onClose();
                }}
                accessibilityRole="button"
              >
                <Text
                  style={styles.footerSecondaryText}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                >
                  {t.filterToday}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.footerSecondaryBtn}
                onPress={() => {
                  onSelectDateKey(null);
                  onClose();
                }}
                accessibilityRole="button"
              >
                <Text
                  style={styles.footerSecondaryText}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                >
                  {t.allDatesBtn}
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.82)',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 24
  },
  dialog: {
    backgroundColor: THEME.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: THEME.border,
    maxHeight: '90%',
    overflow: 'hidden'
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: THEME.border,
    gap: 10
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 16,
    fontWeight: '800',
    flexShrink: 1
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  body: {
    padding: 14,
    gap: 12
  },
  manualSection: {
    gap: 6
  },
  fieldLabel: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '600'
  },
  manualRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  manualInput: {
    flex: 1,
    minWidth: 0,
    height: 40,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    color: THEME.textPrimary,
    fontSize: 14,
    fontVariant: ['tabular-nums']
  },
  manualInputError: {
    borderColor: THEME.danger
  },
  applyBtn: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: THEME.primary,
    alignItems: 'center',
    justifyContent: 'center'
  },
  applyBtnText: {
    color: THEME.white,
    fontSize: 13,
    fontWeight: '700'
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 12
  },
  calendarBox: {
    backgroundColor: THEME.bg,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 10,
    gap: 8
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6
  },
  navBtnGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4
  },
  navBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  monthYearText: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '800',
    textAlign: 'center',
    flex: 1
  },
  weekHeaderRow: {
    flexDirection: 'row'
  },
  weekHeaderCell: {
    width: '14.2857%',
    alignItems: 'center',
    paddingVertical: 3
  },
  weekHeaderText: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '700'
  },
  daysGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap'
  },
  dayCellWrap: {
    width: '14.2857%',
    padding: 2
  },
  dayCell: {
    minHeight: 42,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderWidth: 1,
    borderColor: 'transparent',
    paddingVertical: 3
  },
  dayCellHasData: {
    backgroundColor: 'rgba(99, 102, 241, 0.14)',
    borderColor: 'rgba(129, 140, 248, 0.35)'
  },
  dayCellToday: {
    borderColor: THEME.accent
  },
  dayCellSelected: {
    backgroundColor: THEME.primary,
    borderColor: THEME.primary
  },
  dayNumber: {
    color: THEME.textSecondary,
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  dayNumberHasData: {
    color: THEME.textPrimary,
    fontWeight: '800'
  },
  dayNumberSelected: {
    color: THEME.white,
    fontWeight: '800'
  },
  countDot: {
    backgroundColor: 'rgba(56, 189, 248, 0.2)',
    borderRadius: 999,
    paddingHorizontal: 5,
    paddingVertical: 1,
    minWidth: 16,
    alignItems: 'center'
  },
  countDotSelected: {
    backgroundColor: 'rgba(255, 255, 255, 0.25)'
  },
  countDotText: {
    color: '#7DD3FC',
    fontSize: 9,
    fontWeight: '800',
    fontVariant: ['tabular-nums']
  },
  countDotTextSelected: {
    color: THEME.white
  },
  countDotPlaceholder: {
    height: 12
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingTop: 2
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: THEME.accent
  },
  legendText: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '600'
  },
  footerRow: {
    flexDirection: 'row',
    gap: 8
  },
  footerSecondaryBtn: {
    flex: 1,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 10,
    alignItems: 'center'
  },
  footerSecondaryText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700'
  }
});
