import * as Clipboard from 'expo-clipboard';
import { StatusBar } from 'expo-status-bar';
import { type ComponentRef, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StatusBar as NativeStatusBar,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { addVideo, deleteUser, findUser, isConfigured, registerUser, type User } from './src/api';
import { t } from './src/i18n';

type Mode = 'register' | 'search' | 'delete' | 'video';

// The tabs, in order. Their text is in src/i18n.ts.
const MODES: Mode[] = ['register', 'search', 'delete', 'video'];

const errorText = (e: unknown) => (e instanceof Error ? e.message : t.somethingWrong);

type Result =
  { kind: 'user'; title: string; user: User } | { kind: 'message'; text: string; isError: boolean };

function confirmDelete(email: string): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      t.deleteTitle,
      t.deleteMessage(email),
      [
        { text: t.cancel, style: 'cancel', onPress: () => resolve(false) },
        { text: t.delete, style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

function UserCard({ title, user }: { title: string; user: User }) {
  const [copied, setCopied] = useState(false);

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{title}</Text>
      <Text style={styles.label}>{t.email}</Text>
      <Text style={styles.value} selectable>
        {user.email}
      </Text>
      <Text style={styles.label}>{t.code}</Text>
      <Text style={styles.code} selectable>
        {user.code}
      </Text>
      <Pressable
        accessibilityRole="button"
        style={({ pressed }) => [styles.copyButton, pressed && styles.pressed]}
        onPress={async () => setCopied(await Clipboard.setStringAsync(user.code))}
      >
        <Text style={styles.copyText}>{copied ? t.copied : t.copyCode}</Text>
      </Pressable>
    </View>
  );
}

function ResultMessage({ result }: { result: Result | null }) {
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

function SubmitButton({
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

function VideoForm({ busy, setBusy }: { busy: boolean; setBusy: (busy: boolean) => void }) {
  const [name, setName] = useState('');
  const [link, setLink] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const linkInput = useRef<ComponentRef<typeof TextInput>>(null);

  const disabled = busy || name.trim() === '' || link.trim() === '';

  async function submit() {
    if (disabled) return;
    setBusy(true);
    setResult(null);
    try {
      const video = await addVideo(name.trim(), link.trim());
      setName('');
      setLink('');
      setResult({ kind: 'message', text: t.videoAdded(video.name), isError: false });
    } catch (error) {
      setResult({ kind: 'message', text: errorText(error), isError: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <View>
        <Text style={styles.fieldLabel}>{t.videoName}</Text>
        <TextInput
          accessibilityLabel={t.videoName}
          style={styles.input}
          value={name}
          onChangeText={setName}
          editable={!busy}
          maxLength={200}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => linkInput.current?.focus()}
        />
      </View>
      <View>
        <Text style={styles.fieldLabel}>{t.videoLink}</Text>
        <TextInput
          ref={linkInput}
          accessibilityLabel={t.videoLink}
          style={styles.input}
          value={link}
          onChangeText={setLink}
          editable={!busy}
          placeholder="https://"
          placeholderTextColor="#7A8494"
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={submit}
        />
      </View>
      <SubmitButton label={t.buttons.video} busy={busy} disabled={disabled} onPress={submit} />
      <ResultMessage result={result} />
    </>
  );
}

function UserForm({
  mode,
  email,
  setEmail,
  busy,
  setBusy,
}: {
  mode: Exclude<Mode, 'video'>;
  email: string;
  setEmail: (email: string) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const [result, setResult] = useState<Result | null>(null);

  const target = email.trim().toLowerCase();
  const disabled = busy || target === '';

  async function submit() {
    if (disabled) return;
    setBusy(true);
    setResult(null);
    try {
      if (mode === 'register') {
        setResult({ kind: 'user', title: t.userRegistered, user: await registerUser(target) });
      } else if (mode === 'search') {
        setResult({ kind: 'user', title: t.userFound, user: await findUser(target) });
      } else if (await confirmDelete(target)) {
        const deleted = await deleteUser(target);
        setEmail('');
        setResult({ kind: 'message', text: t.deleted(deleted), isError: false });
      }
    } catch (error) {
      setResult({ kind: 'message', text: errorText(error), isError: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <TextInput
        accessibilityLabel={t.userEmail}
        style={styles.input}
        value={email}
        onChangeText={setEmail}
        editable={!busy}
        placeholder="user@example.com"
        placeholderTextColor="#7A8494"
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="done"
        onSubmitEditing={submit}
      />
      <SubmitButton
        label={t.buttons[mode]}
        busy={busy}
        disabled={disabled}
        danger={mode === 'delete'}
        onPress={submit}
      />
      {result?.kind === 'user' && <UserCard title={result.title} user={result.user} />}
      <ResultMessage result={result} />
    </>
  );
}

export default function App() {
  const [mode, setMode] = useState<Mode>('register');
  const [busy, setBusy] = useState(false);
  // Kept when switching user tabs, so a user can be searched and then deleted.
  const [email, setEmail] = useState('');

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading}>{t.heading}</Text>

        {!isConfigured && <Text style={[styles.message, styles.warning]}>{t.notConfigured}</Text>}

        <View style={styles.tabs} accessibilityRole="tablist">
          {MODES.map((key) => (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected: key === mode, disabled: busy }}
              disabled={busy}
              style={[styles.tab, key === mode && styles.tabActive]}
              onPress={() => setMode(key)}
            >
              <Text style={[styles.tabText, key === mode && styles.tabTextActive]}>
                {t.tabs[key]}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={styles.hint}>{t.hints[mode]}</Text>
        {mode === 'video' ? (
          <VideoForm busy={busy} setBusy={setBusy} />
        ) : (
          // key: each tab starts without the previous tab's result.
          <UserForm
            key={mode}
            mode={mode}
            email={email}
            setEmail={setEmail}
            busy={busy}
            setBusy={setBusy}
          />
        )}
      </ScrollView>
    </View>
  );
}

// textAlign: 'left' means "start": React Native turns it to the right in Arabic.
const styles = StyleSheet.create({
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
  copyButton: {
    marginTop: 16,
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#1F5FD0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyText: { color: '#1F5FD0', fontSize: 15, fontWeight: '600' },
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
