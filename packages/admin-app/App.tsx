import * as Clipboard from 'expo-clipboard';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';

import { deleteUser, findUser, isConfigured, registerUser, type User } from './src/api';
import { t } from './src/i18n';
import {
  confirmDelete,
  errorText,
  OutlineButton,
  type Result,
  ResultMessage,
  SubmitButton,
  styles,
  Tabs,
} from './src/ui';
import { VideosTab } from './src/VideosTab';

type Mode = 'register' | 'search' | 'delete' | 'video';

// The tabs, in order. Their text is in src/i18n.ts.
const MODES: Mode[] = ['register', 'search', 'delete', 'video'];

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
      <OutlineButton
        label={copied ? t.copied : t.copyCode}
        onPress={async () => setCopied(await Clipboard.setStringAsync(user.code))}
      />
    </View>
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
      } else if (await confirmDelete(t.deleteTitle, t.deleteMessage(target))) {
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

        <Tabs keys={MODES} selected={mode} labels={t.tabs} disabled={busy} onSelect={setMode} />

        <Text style={styles.hint}>{t.hints[mode]}</Text>
        {mode === 'video' ? (
          <VideosTab busy={busy} setBusy={setBusy} />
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
