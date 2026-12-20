import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { UiLanguage } from '../types/models';

interface DeleteAccountModalProps {
  visible: boolean;
  uiLang: UiLanguage;
  loading: boolean;
  onConfirmDelete: () => void;
  onClose: () => void;
}

export function DeleteAccountModal({
  visible,
  uiLang,
  loading,
  onConfirmDelete,
  onClose
}: DeleteAccountModalProps) {
  const t = getStrings(uiLang);
  const [typed, setTyped] = useState('');
  const isConfirmed =
    typed.trim().toUpperCase() === t.deleteAccount.confirmWord;

  const handleClose = () => {
    setTyped('');
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.card}>
          <Text style={styles.title}>{t.deleteAccount.title}</Text>
          <Text style={styles.warning}>{t.deleteAccount.warning}</Text>
          <Text style={styles.hint}>{t.deleteAccount.inputHint}</Text>

          <TextInput
            value={typed}
            onChangeText={setTyped}
            placeholder={t.deleteAccount.confirmWord}
            placeholderTextColor={THEME.textMuted}
            autoCapitalize="characters"
            style={styles.input}
          />

          <TouchableOpacity
            style={[
              styles.dangerBtn,
              (!isConfirmed || loading) && styles.disabledBtn
            ]}
            disabled={!isConfirmed || loading}
            onPress={() => {
              setTyped('');
              onConfirmDelete();
            }}
          >
            {loading ? (
              <ActivityIndicator color={THEME.white} />
            ) : (
              <Text style={styles.dangerBtnText}>
                {t.deleteAccount.confirmBtn}
              </Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity style={styles.cancelBtn} onPress={handleClose}>
            <Text style={styles.cancelBtnText}>{t.deleteAccount.cancelBtn}</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.85)',
    justifyContent: 'center',
    padding: 24
  },
  card: {
    backgroundColor: THEME.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: THEME.danger,
    padding: 20,
    gap: 12
  },
  title: {
    color: THEME.danger,
    fontSize: 19,
    fontWeight: '800'
  },
  warning: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 19
  },
  hint: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '600'
  },
  input: {
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '700'
  },
  dangerBtn: {
    backgroundColor: THEME.danger,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center'
  },
  disabledBtn: {
    opacity: 0.45
  },
  dangerBtnText: {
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
    fontSize: 14
  }
});
