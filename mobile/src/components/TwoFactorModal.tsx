import React, { useEffect, useState } from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import {
  TwoFactorMethod,
  TwoFactorSettings,
  UiLanguage
} from '../types/models';

interface TwoFactorModalProps {
  visible: boolean;
  uiLang: UiLanguage;
  userEmail: string;
  settings: TwoFactorSettings;
  onSave: (next: TwoFactorSettings) => void;
  onClose: () => void;
}

const METHOD_ITEMS: {
  key: TwoFactorMethod;
  icon: 'key-outline' | 'finger-print-outline' | 'chatbox-ellipses-outline';
}[] = [
  { key: 'totp', icon: 'key-outline' },
  { key: 'passkey', icon: 'finger-print-outline' },
  { key: 'sms', icon: 'chatbox-ellipses-outline' }
];

export function TwoFactorModal({
  visible,
  uiLang,
  userEmail,
  settings,
  onSave,
  onClose
}: TwoFactorModalProps) {
  const t = getStrings(uiLang);
  const copy = t.settings.twoFactorModal;

  const [enabled, setEnabled] = useState(settings.enabled);
  const [method, setMethod] = useState<TwoFactorMethod>(settings.method);

  useEffect(() => {
    if (visible) {
      setEnabled(settings.enabled);
      setMethod(settings.method);
    }
  }, [visible, settings.enabled, settings.method]);

  const getMethodCopy = (key: TwoFactorMethod) => {
    if (key === 'passkey') {
      return { title: copy.methodPasskeyTitle, desc: copy.methodPasskeyDesc };
    }
    if (key === 'sms') {
      return { title: copy.methodSmsTitle, desc: copy.methodSmsDesc };
    }
    return { title: copy.methodTotpTitle, desc: copy.methodTotpDesc };
  };

  const handleSave = () => {
    onSave({
      enabled,
      method,
      updatedAt: new Date().toISOString()
    });
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={styles.headerTitleWrap}>
              <View style={styles.headerIconBox}>
                <Ionicons
                  name="shield-checkmark"
                  size={18}
                  color={THEME.success}
                />
              </View>
              <Text style={styles.title} numberOfLines={1} adjustsFontSizeToFit>
                {copy.title}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.closeIconBtn}
              onPress={onClose}
              accessibilityLabel={copy.closeBtn}
            >
              <Ionicons name="close" size={20} color={THEME.textSecondary} />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.subtitle}>{copy.subtitle}</Text>

            {/* Account + Live Status Inset Box */}
            <View style={styles.groupedBox}>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>{copy.accountLabel}</Text>
                <Text style={styles.infoValue} numberOfLines={1}>
                  {userEmail}
                </Text>
              </View>
              <View style={styles.divider} />
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>{copy.statusLabel}</Text>
                <View
                  style={[
                    styles.statusPill,
                    enabled ? styles.statusPillOn : styles.statusPillOff
                  ]}
                >
                  <Text
                    style={[
                      styles.statusPillText,
                      enabled
                        ? styles.statusPillTextOn
                        : styles.statusPillTextOff
                    ]}
                  >
                    {enabled
                      ? t.settings.securityStatusEnabled
                      : t.settings.securityStatusOptional}
                  </Text>
                </View>
              </View>
            </View>

            {/* Toggle Row */}
            <View style={styles.groupedBox}>
              <View style={styles.switchRow}>
                <View style={styles.switchTextWrap}>
                  <Text style={styles.switchTitle}>
                    {copy.enableToggleLabel}
                  </Text>
                  <Text style={styles.switchHint}>{copy.enableToggleHint}</Text>
                </View>
                <Switch
                  value={enabled}
                  onValueChange={setEnabled}
                  trackColor={{
                    false: THEME.surfaceElevated,
                    true: 'rgba(16, 185, 129, 0.55)'
                  }}
                  thumbColor={enabled ? THEME.success : THEME.textSecondary}
                />
              </View>
            </View>

            {/* Preferred 2FA Method */}
            <Text style={styles.sectionHeader}>{copy.methodSectionLabel}</Text>
            <View style={styles.groupedBox}>
              {METHOD_ITEMS.map((item, idx) => {
                const selected = method === item.key;
                const text = getMethodCopy(item.key);
                return (
                  <React.Fragment key={item.key}>
                    {idx > 0 ? <View style={styles.dividerInset} /> : null}
                    <TouchableOpacity
                      style={[
                        styles.methodRow,
                        selected && styles.methodRowSelected
                      ]}
                      onPress={() => setMethod(item.key)}
                      activeOpacity={0.75}
                    >
                      <View style={styles.methodIconBox}>
                        <Ionicons
                          name={item.icon}
                          size={18}
                          color={selected ? THEME.accent : THEME.textSecondary}
                        />
                      </View>
                      <View style={styles.methodTextWrap}>
                        <Text style={styles.methodTitle}>{text.title}</Text>
                        <Text style={styles.methodDesc}>{text.desc}</Text>
                      </View>
                      <Ionicons
                        name={
                          selected
                            ? 'checkmark-circle'
                            : 'ellipse-outline'
                        }
                        size={20}
                        color={selected ? THEME.primary : THEME.textMuted}
                      />
                    </TouchableOpacity>
                  </React.Fragment>
                );
              })}
            </View>

            {/* Compatibility Guidance */}
            <View style={styles.noteBox}>
              <Ionicons
                name="information-circle-outline"
                size={17}
                color={THEME.accent}
                style={styles.noteIcon}
              />
              <Text style={styles.noteText}>{copy.compatibilityNote}</Text>
            </View>
          </ScrollView>

          <View style={styles.footer}>
            <TouchableOpacity style={styles.saveBtn} onPress={handleSave}>
              <Ionicons
                name="shield-checkmark-outline"
                size={18}
                color={THEME.white}
              />
              <Text style={styles.saveBtnText}>{copy.saveBtn}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelBtnText}>{copy.closeBtn}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.84)',
    justifyContent: 'flex-end'
  },
  sheet: {
    backgroundColor: THEME.bg,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: THEME.border,
    maxHeight: '88%',
    paddingTop: 16,
    paddingBottom: 22
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: THEME.border
  },
  headerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    paddingRight: 8
  },
  headerIconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 17,
    fontWeight: '700',
    flex: 1
  },
  closeIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: THEME.surface,
    alignItems: 'center',
    justifyContent: 'center'
  },
  scroll: {
    flexGrow: 0
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 16,
    gap: 12
  },
  subtitle: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 19
  },
  sectionHeader: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: 4,
    paddingHorizontal: 4
  },
  groupedBox: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    overflow: 'hidden'
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10
  },
  infoLabel: {
    color: THEME.textSecondary,
    fontSize: 13,
    fontWeight: '500'
  },
  infoValue: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right'
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999
  },
  statusPillOn: {
    backgroundColor: 'rgba(16, 185, 129, 0.18)'
  },
  statusPillOff: {
    backgroundColor: THEME.surfaceElevated
  },
  statusPillText: {
    fontSize: 12,
    fontWeight: '700'
  },
  statusPillTextOn: {
    color: '#6EE7B7'
  },
  statusPillTextOff: {
    color: THEME.textSecondary
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: THEME.border,
    marginLeft: 14
  },
  dividerInset: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: THEME.border,
    marginLeft: 56
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 12
  },
  switchTextWrap: {
    flex: 1,
    gap: 3
  },
  switchTitle: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '600'
  },
  switchHint: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 17
  },
  methodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12
  },
  methodRowSelected: {
    backgroundColor: 'rgba(99, 102, 241, 0.12)'
  },
  methodIconBox: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: THEME.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center'
  },
  methodTextWrap: {
    flex: 1,
    gap: 2
  },
  methodTitle: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '600'
  },
  methodDesc: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 17
  },
  noteBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: 'rgba(34, 211, 238, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(34, 211, 238, 0.25)',
    borderRadius: 12,
    padding: 12
  },
  noteIcon: {
    marginTop: 1
  },
  noteText: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    flex: 1
  },
  footer: {
    paddingHorizontal: 18,
    paddingTop: 10,
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: THEME.border
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.primary,
    borderRadius: 12,
    paddingVertical: 13
  },
  saveBtnText: {
    color: THEME.white,
    fontSize: 15,
    fontWeight: '700'
  },
  cancelBtn: {
    paddingVertical: 8,
    alignItems: 'center'
  },
  cancelBtnText: {
    color: THEME.textSecondary,
    fontSize: 14,
    fontWeight: '600'
  }
});
