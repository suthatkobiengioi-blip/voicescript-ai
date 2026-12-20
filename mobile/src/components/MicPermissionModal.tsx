import React from 'react';
import {
  Linking,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { UiLanguage } from '../types/models';

interface MicPermissionModalProps {
  visible: boolean;
  deniedPermanently: boolean;
  uiLang: UiLanguage;
  onAllow: () => void;
  onClose: () => void;
}

export function MicPermissionModal({
  visible,
  deniedPermanently,
  uiLang,
  onAllow,
  onClose
}: MicPermissionModalProps) {
  const t = getStrings(uiLang);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <Ionicons name="mic" size={32} color={THEME.accent} />
          </View>

          <Text style={styles.title}>
            {deniedPermanently ? t.micPermission.deniedTitle : t.micPermission.title}
          </Text>
          <Text style={styles.body}>
            {deniedPermanently ? t.micPermission.deniedBody : t.micPermission.body}
          </Text>

          {deniedPermanently ? (
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => {
                Linking.openSettings();
                onClose();
              }}
            >
              <Text style={styles.primaryBtnText}>
                {t.micPermission.openSettingsBtn}
              </Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={styles.primaryBtn} onPress={onAllow}>
              <Text style={styles.primaryBtnText}>{t.micPermission.allowBtn}</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
            <Text style={styles.cancelBtnText}>{t.micPermission.cancelBtn}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.8)',
    justifyContent: 'center',
    padding: 24
  },
  card: {
    backgroundColor: THEME.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 22,
    alignItems: 'center',
    gap: 12
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: THEME.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center'
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 19,
    fontWeight: '700',
    textAlign: 'center'
  },
  body: {
    color: THEME.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center'
  },
  primaryBtn: {
    width: '100%',
    backgroundColor: THEME.primary,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 6
  },
  primaryBtnText: {
    color: THEME.white,
    fontSize: 15,
    fontWeight: '700'
  },
  cancelBtn: {
    paddingVertical: 8
  },
  cancelBtnText: {
    color: THEME.textSecondary,
    fontSize: 14
  }
});
