import React, { useState } from 'react';
import {
  Alert,
  FlatList,
  RefreshControl,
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

interface HistoryScreenProps {
  items: GeneratedScriptItem[];
  uiLang: UiLanguage;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenItem: (item: GeneratedScriptItem) => void;
  onDeleteItem: (id: string) => void;
}

export function HistoryScreen({
  items,
  uiLang,
  refreshing,
  onRefresh,
  onOpenItem,
  onDeleteItem
}: HistoryScreenProps) {
  const t = getStrings(uiLang);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleQuickCopy = async (key: string, text: string) => {
    await Clipboard.setStringAsync(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const confirmDelete = (id: string) => {
    Alert.alert(t.history.deleteConfirmTitle, t.history.deleteConfirmBody, [
      { text: t.history.cancel, style: 'cancel' },
      {
        text: t.history.delete,
        style: 'destructive',
        onPress: () => onDeleteItem(id)
      }
    ]);
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{t.history.title}</Text>

      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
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
        renderItem={({ item }) => {
          const scriptKey = `${item.id}:script`;
          const postKey = `${item.id}:post`;
          const dateStr = new Date(item.createdAt).toLocaleString();

          return (
            <TouchableOpacity
              style={styles.card}
              onPress={() => onOpenItem(item)}
              activeOpacity={0.85}
            >
              <View style={styles.cardTop}>
                <View style={styles.badges}>
                  <Text style={styles.langBadge}>
                    {item.outputLanguage.toUpperCase()}
                  </Text>
                  <Text style={styles.dateText}>
                    {dateStr} • {formatSeconds(item.durationSeconds)}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => confirmDelete(item.id)}
                  hitSlop={8}
                >
                  <Ionicons
                    name="trash-outline"
                    size={18}
                    color={THEME.textMuted}
                  />
                </TouchableOpacity>
              </View>

              <Text style={styles.previewText} numberOfLines={3}>
                {item.videoScript60s}
              </Text>

              <View style={styles.copyRow}>
                <TouchableOpacity
                  style={styles.copyChip}
                  onPress={() => handleQuickCopy(scriptKey, item.videoScript60s)}
                >
                  <Ionicons
                    name={copiedKey === scriptKey ? 'checkmark' : 'copy-outline'}
                    size={14}
                    color={THEME.accent}
                  />
                  <Text style={styles.copyChipText} numberOfLines={1}>
                    {copiedKey === scriptKey
                      ? t.history.copied
                      : t.history.copyScript}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.copyChip}
                  onPress={() => handleQuickCopy(postKey, item.socialPost)}
                >
                  <Ionicons
                    name={copiedKey === postKey ? 'checkmark' : 'copy-outline'}
                    size={14}
                    color={THEME.accent}
                  />
                  <Text style={styles.copyChipText} numberOfLines={1}>
                    {copiedKey === postKey
                      ? t.history.copied
                      : t.history.copyPost}
                  </Text>
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.bg,
    paddingHorizontal: 18,
    paddingTop: 12
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 22,
    fontWeight: '800',
    marginBottom: 12
  },
  listContent: {
    gap: 12,
    paddingBottom: 24
  },
  emptyList: {
    flexGrow: 1,
    justifyContent: 'center'
  },
  emptyBox: {
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 24
  },
  emptyTitle: {
    color: THEME.textPrimary,
    fontSize: 17,
    fontWeight: '700'
  },
  emptySubtitle: {
    color: THEME.textSecondary,
    fontSize: 13,
    textAlign: 'center'
  },
  card: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 14,
    gap: 10
  },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8
  },
  badges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1
  },
  langBadge: {
    backgroundColor: THEME.surfaceElevated,
    color: THEME.accent,
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6
  },
  dateText: {
    color: THEME.textMuted,
    fontSize: 11,
    flexShrink: 1
  },
  previewText: {
    color: THEME.textPrimary,
    fontSize: 14,
    lineHeight: 20
  },
  copyRow: {
    flexDirection: 'row',
    gap: 8
  },
  copyChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 8
  },
  copyChipText: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1
  }
});
