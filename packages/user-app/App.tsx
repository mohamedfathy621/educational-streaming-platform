import { StatusBar } from 'expo-status-bar';
import { type ComponentRef, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  StatusBar as NativeStatusBar,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { login, LoginRejectedError, logout, type VideoSummary } from './src/api';
import { PlayerScreen } from './src/PlayerScreen';
import { clearSession, loadSession, saveSession, type Session } from './src/session';
import { VideoList } from './src/VideoList';

const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

type AppState = { session: Session | null; notice: string | null };

/** What to tell a user whose saved login the server refused. */
const rejectionNotice = (e: LoginRejectedError) =>
  e.status === 401 ? 'Your account is no longer active. Ask for a new code.' : e.message;

/** Reads the saved login and asks the server whether it is still valid. */
async function restoreSession(): Promise<AppState> {
  const session = await loadSession();
  if (session === null) return { session, notice: null };
  try {
    await login(session);
  } catch (e) {
    if (e instanceof LoginRejectedError) {
      await clearSession().catch(() => {}); // If this fails, the next start checks again.
      return { session: null, notice: rejectionNotice(e) };
    }
    // No connection or a server fault says nothing about the account: stay logged in.
  }
  return { session, notice: null };
}

function LoginScreen({
  notice,
  onLogin,
}: {
  notice: string | null;
  onLogin: (session: Session) => void;
}) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(notice);
  const codeInput = useRef<ComponentRef<typeof TextInput>>(null);

  const disabled = busy || email.trim() === '' || code.trim() === '';

  async function submit() {
    if (disabled) return;
    setBusy(true);
    setError(null);
    try {
      const session = { email: email.trim(), code: code.trim() };
      await login(session);
      await saveSession(session);
      onLogin(session);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior="padding">
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading}>Log in</Text>
        <Text style={styles.hint}>
          Enter your email and the code you were given. Your account will be linked to this phone.
        </Text>

        <View>
          <Text style={styles.label}>Email</Text>
          <TextInput
            accessibilityLabel="Email"
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            editable={!busy}
            placeholder="you@example.com"
            placeholderTextColor="#7A8494"
            keyboardType="email-address"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => codeInput.current?.focus()}
          />
        </View>

        <View>
          <Text style={styles.label}>Code</Text>
          <TextInput
            ref={codeInput}
            accessibilityLabel="Code"
            style={[styles.input, styles.codeInput]}
            value={code}
            onChangeText={setCode}
            editable={!busy}
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={submit}
          />
        </View>

        {error && (
          <Text accessibilityLiveRegion="polite" style={styles.error}>
            {error}
          </Text>
        )}

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled, busy }}
          disabled={disabled}
          style={({ pressed }) => [
            styles.button,
            pressed && styles.pressed,
            disabled && styles.buttonDisabled,
          ]}
          onPress={submit}
        >
          {busy ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.buttonText}>Log in</Text>
          )}
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function HomeScreen({
  session,
  onLogout,
  onRejected,
}: {
  session: Session;
  onLogout: () => void;
  onRejected: (e: LoginRejectedError) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<VideoSummary | null>(null);
  const closePlayer = useCallback(() => setPlaying(null), []);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      // Server first: if this fails the account is still linked, so stay logged in.
      await logout(session);
      await clearSession();
      onLogout();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  function confirm() {
    Alert.alert('Log out?', 'You will need your email and code to log in again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log out', style: 'destructive', onPress: submit },
    ]);
  }

  return (
    <View style={[styles.screen, styles.home]}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.heading}>Videos</Text>
          <Text style={styles.hint} numberOfLines={1}>
            {session.email}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: busy, busy }}
          disabled={busy}
          style={({ pressed }) => [styles.textButton, pressed && styles.pressed]}
          onPress={confirm}
        >
          {busy ? (
            <ActivityIndicator color="#1F5FD0" />
          ) : (
            <Text style={styles.textButtonText}>Log out</Text>
          )}
        </Pressable>
      </View>
      {error && (
        <Text accessibilityLiveRegion="polite" style={[styles.error, styles.headerError]}>
          {error}
        </Text>
      )}
      <VideoList session={session} onRejected={onRejected} onView={setPlaying} />
      {/* Drawn over the list, so the list keeps its search and scroll position. */}
      {playing && <PlayerScreen video={playing} session={session} onClose={closePlayer} />}
    </View>
  );
}

export default function App() {
  // null until the saved login has been read and checked.
  const [state, setState] = useState<AppState | null>(null);

  // The server refused the saved login while the app was in use.
  const handleRejected = useCallback((e: LoginRejectedError) => {
    clearSession().catch(() => {});
    setState({ session: null, notice: rejectionNotice(e) });
  }, []);

  useEffect(() => {
    restoreSession().then(setState);
  }, []);

  return (
    <>
      <StatusBar style="dark" />
      {state === null ? (
        <View style={[styles.screen, styles.content]}>
          <ActivityIndicator size="large" color="#1F5FD0" accessibilityLabel="Loading" />
        </View>
      ) : state.session === null ? (
        <LoginScreen
          notice={state.notice}
          onLogin={(session) => setState({ session, notice: null })}
        />
      ) : (
        <HomeScreen
          session={state.session}
          onLogout={() => setState({ session: null, notice: null })}
          onRejected={handleRejected}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F4F6F9' },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 64,
    gap: 16,
  },
  // The app draws edge to edge, so keep the list clear of the status bar.
  home: { paddingTop: (NativeStatusBar.currentHeight ?? 24) + 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20 },
  headerText: { flex: 1 },
  headerError: { marginHorizontal: 20, marginTop: 12 },
  textButton: { minHeight: 44, minWidth: 72, alignItems: 'center', justifyContent: 'center' },
  textButtonText: { color: '#1F5FD0', fontSize: 16, fontWeight: '600' },
  heading: { fontSize: 28, fontWeight: '700', color: '#141B26' },
  hint: { fontSize: 15, lineHeight: 21, color: '#4A5566' },
  label: { marginBottom: 6, fontSize: 14, fontWeight: '600', color: '#141B26' },
  input: {
    minHeight: 52,
    borderWidth: 1,
    borderColor: '#C3CBD7',
    borderRadius: 12,
    paddingHorizontal: 16,
    fontSize: 16,
    color: '#141B26',
    backgroundColor: '#fff',
  },
  codeInput: { fontFamily: 'monospace', letterSpacing: 2 },
  error: {
    borderRadius: 12,
    padding: 16,
    fontSize: 15,
    lineHeight: 21,
    overflow: 'hidden',
    backgroundColor: '#FDE8E6',
    color: '#8A1C12',
  },
  button: {
    minHeight: 52,
    borderRadius: 12,
    backgroundColor: '#1F5FD0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  pressed: { opacity: 0.8 },
});
