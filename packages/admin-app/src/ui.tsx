import {
  ActivityIndicator,
  Alert,
  Pressable,
  StatusBar as NativeStatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import type { User } from './api';
import { t } from './i18n';

export const errorText = (e: unknown) => (e instanceof Error ? e.message : t.somethingWrong);

export type Result =
  { kind: 'user'; title: string; user: User } | { kind: 'message'; text: string; isError: boolean };

export function confirmDelete(title: string, message: string): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: t.cancel, style: 'cancel', onPress: () => resolve(false) },
        { text: t.delete, style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

export function Tabs<K extends string>({
  keys,
  selected,
  labels,
  disabled,
  onSelect,
}: {
  keys: K[];
  selected: K;
  labels: Record<K, string>;
  disabled: boolean;
  onSelect: (key: K) => void;
}) {
  return (
    <View style={styles.tabs} accessibilityRole="tablist">
      {keys.map((key) => (
        <Pressable
          key={key}
          accessibilityRole="tab"
          accessibilityState={{ selected: key === selected, disabled }}
          disabled={disabled}
          style={[styles.tab, key === selected && styles.tabActive]}
          onPress={() => onSelect(key)}
        >
          <Text style={[styles.tabText, key === selected && styles.tabTextActive]}>
            {labels[key]}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export function ResultMessage({ result }: { result: Result | null }) {
  if (result?.kind !== 'message') return null;
  return (
    <Text
      accessibilityLiveRegion="polite"
      style={[styles.message, result.isError ? styles.error : styles.success]}
    >
      {result.text}
    </Text>
  );
}

export function SubmitButton({
  label,
  busy,
  disabled,
  danger = false,
  onPress,
}: {
  label: string;
  busy: boolean;
  disabled: boolean;
  danger?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        danger && styles.buttonDanger,
        pressed && styles.pressed,
        disabled && styles.buttonDisabled,
      ]}
      onPress={onPress}
    >
      {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>{label}</Text>}
    </Pressable>
  );
}

export function OutlineButton({
  label,
  disabled = false,
  onPress,
}: {
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      style={({ pressed }) => [
        styles.outlineButton,
        pressed && styles.pressed,
        disabled && styles.buttonDisabled,
      ]}
      onPress={onPress}
    >
      <Text style={styles.outlineText}>{label}</Text>
    </Pressable>
  );
}

// textAlign: 'left' means "start": React Native turns it to the right in Arabic.
export const styles = StyleSheet.create({
  // The app draws edge to edge, so keep content clear of the system bars.
  screen: { flex: 1, backgroundColor: '#F4F6F9', paddingTop: NativeStatusBar.currentHeight ?? 24 },
  content: { padding: 20, paddingBottom: 64, gap: 16 },
  heading: { textAlign: 'left', fontSize: 28, fontWeight: '700', color: '#141B26' },
  tabs: { flexDirection: 'row', backgroundColor: '#E1E6ED', borderRadius: 12, padding: 4 },
  tab: { flex: 1, minHeight: 44, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  tabActive: { backgroundColor: '#fff' },
  tabText: { fontSize: 15, fontWeight: '500', color: '#4A5566' },
  tabTextActive: { color: '#141B26', fontWeight: '700' },
  hint: { textAlign: 'left', fontSize: 15, color: '#4A5566' },
  fieldLabel: {
    textAlign: 'left',
    marginBottom: 6,
    fontSize: 14,
    fontWeight: '600',
    color: '#141B26',
  },
  input: {
    textAlign: 'left',
    minHeight: 52,
    borderWidth: 1,
    borderColor: '#C3CBD7',
    borderRadius: 12,
    paddingHorizontal: 16,
    fontSize: 16,
    color: '#141B26',
    backgroundColor: '#fff',
  },
  button: {
    minHeight: 52,
    borderRadius: 12,
    backgroundColor: '#1F5FD0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonDanger: { backgroundColor: '#B42318' },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  pressed: { opacity: 0.8 },
  card: { backgroundColor: '#fff', borderRadius: 12, padding: 20 },
  cardTitle: { textAlign: 'left', fontSize: 17, fontWeight: '700', color: '#141B26' },
  label: { textAlign: 'left', marginTop: 14, fontSize: 13, color: '#5B6676' },
  value: { textAlign: 'left', fontSize: 16, color: '#141B26' },
  code: {
    textAlign: 'left',
    fontSize: 28,
    fontFamily: 'monospace',
    letterSpacing: 3,
    color: '#141B26',
  },
  outlineButton: {
    marginTop: 16,
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#1F5FD0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlineText: { color: '#1F5FD0', fontSize: 15, fontWeight: '600' },
  message: {
    textAlign: 'left',
    borderRadius: 12,
    padding: 16,
    fontSize: 15,
    lineHeight: 21,
    overflow: 'hidden',
  },
  error: { backgroundColor: '#FDE8E6', color: '#8A1C12' },
  success: { backgroundColor: '#DFF5E7', color: '#12552D' },
  warning: { backgroundColor: '#FFF1D6', color: '#6B4300' },
});
