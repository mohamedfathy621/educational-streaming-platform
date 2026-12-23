import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { useKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  addVideo,
  deleteVideo,
  listVideos,
  renameVideo,
  uploadVideo,
  type VideoSummary,
} from './api';
import { t } from './i18n';
import {
  confirmDelete,
  errorText,
  OutlineButton,
  type Result,
  ResultMessage,
  SubmitButton,
  styles as ui,
  Tabs,
} from './ui';

const MAX_NAME_LENGTH = 200;
/** Waits for a pause in typing before searching. */
const SEARCH_DELAY_MS = 300;

export function VideosTab({ busy, setBusy }: { busy: boolean; setBusy: (busy: boolean) => void }) {
  const [additions, setAdditions] = useState(0);

  return (
    <>
      <AddVideo busy={busy} setBusy={setBusy} onAdded={() => setAdditions((n) => n + 1)} />
      <VideoLibrary additions={additions} />
    </>
  );
}

type Source = 'file' | 'link';
const SOURCES: Source[] = ['file', 'link'];

interface PickedVideo {
  uri: string;
  fileName: string;
  size: number;
  mimeType?: string;
}

const nameWithoutExtension = (fileName: string) =>
  fileName
    .replace(/\.[^.]+$/, '')
    .trim()
    .slice(0, MAX_NAME_LENGTH);

function AddVideo({
  busy,
  setBusy,
  onAdded,
}: {
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onAdded: () => void;
}) {
  const [source, setSource] = useState<Source>('file');
  const [name, setName] = useState('');
  const [link, setLink] = useState('');
  const [picked, setPicked] = useState<PickedVideo | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const upload = useRef<AbortController | null>(null);
  // Set once the picked file is in the bucket, so if only saving the video fails,
  // trying again does not upload the whole file again.
  const uploadedLink = useRef<string | null>(null);

  const disabled =
    busy || name.trim() === '' || (source === 'file' ? picked === null : link.trim() === '');

  async function choose() {
    setResult(null);
    try {
      const choice = await DocumentPicker.getDocumentAsync({
        type: 'video/*',
        // Uploaded from where it is: a copy would need the video's size in free space.
        copyToCacheDirectory: false,
      });
      if (choice.canceled) return;
      const [{ uri, name: fileName, size, mimeType }] = choice.assets;
      // Keeps a name the admin typed, but replaces one filled in from the previous file.
      const isTyped = name.trim() !== '' && name !== nameWithoutExtension(picked?.fileName ?? '');
      if (!isTyped) setName(nameWithoutExtension(fileName));
      setPicked({ uri, fileName, size: size ?? new File(uri).size, mimeType });
      uploadedLink.current = null;
    } catch (error) {
      setResult({ kind: 'message', text: errorText(error), isError: true });
    }
  }

  async function uploadPicked(video: PickedVideo): Promise<string> {
    const controller = new AbortController();
    upload.current = controller;
    setPercent(0);
    try {
      return await uploadVideo(video, setPercent, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) throw new Error(t.uploadCanceled);
      throw error;
    } finally {
      upload.current = null;
      setPercent(null);
    }
  }

  async function submit() {
    if (disabled) return;
    setBusy(true);
    setResult(null);
    try {
      let videoLink = link.trim();
      if (source === 'file' && picked) {
        uploadedLink.current ??= await uploadPicked(picked);
        videoLink = uploadedLink.current;
      }
      const video = await addVideo(name.trim(), videoLink);
      setName('');
      if (source === 'file') {
        setPicked(null);
        uploadedLink.current = null;
      } else {
        setLink('');
      }
      setResult({ kind: 'message', text: t.videoAdded(video.name), isError: false });
      onAdded();
    } catch (error) {
      setResult({ kind: 'message', text: errorText(error), isError: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Tabs
        keys={SOURCES}
        selected={source}
        labels={t.videoSources}
        disabled={busy}
        onSelect={(next) => {
          setSource(next);
          setResult(null);
        }}
      />
      {source === 'file' ? (
        <View style={styles.file}>
          {picked && (
            <Text style={ui.value}>
              {picked.fileName} ({t.megabytes(Math.max(1, Math.round(picked.size / 1_000_000)))})
            </Text>
          )}
          <OutlineButton
            label={picked ? t.chooseAnother : t.chooseVideo}
            disabled={busy}
            onPress={choose}
          />
        </View>
      ) : (
        <View>
          <Text style={ui.fieldLabel}>{t.videoLink}</Text>
          <TextInput
            accessibilityLabel={t.videoLink}
            style={ui.input}
            value={link}
            onChangeText={setLink}
            editable={!busy}
            placeholder="https://"
            placeholderTextColor="#7A8494"
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
          />
        </View>
      )}
      <View>
        <Text style={ui.fieldLabel}>{t.videoName}</Text>
        <TextInput
          accessibilityLabel={t.videoName}
          style={ui.input}
          value={name}
          onChangeText={setName}
          editable={!busy}
          maxLength={MAX_NAME_LENGTH}
          returnKeyType="done"
          onSubmitEditing={submit}
        />
      </View>
      {percent === null ? (
        <SubmitButton
          label={source === 'file' ? t.uploadVideo : t.addVideo}
          busy={busy}
          disabled={disabled}
          onPress={submit}
        />
      ) : (
        <UploadProgress percent={percent} onCancel={() => upload.current?.abort()} />
      )}
      <ResultMessage result={result} />
    </>
  );
}

function UploadProgress({ percent, onCancel }: { percent: number; onCancel: () => void }) {
  // Android may cut the connection of an app that is not on the screen.
  useKeepAwake();

  return (
    <View style={ui.card}>
      <Text style={ui.cardTitle}>{t.uploading(percent)}</Text>
      <View
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: 100, now: percent }}
        style={styles.track}
      >
        <View style={[styles.bar, { width: `${percent}%` }]} />
      </View>
      <Text style={ui.hint}>{t.keepOpen}</Text>
      <OutlineButton label={t.cancelUpload} onPress={onCancel} />
    </View>
  );
}

/** Every video, newest first, with search. It reloads whenever `additions` changes. */
function VideoLibrary({ additions }: { additions: number }) {
  const [query, setQuery] = useState('');
  const [videos, setVideos] = useState<VideoSummary[]>([]);
  // The search the shown list belongs to, so the next page continues the same search.
  const [listQuery, setListQuery] = useState('');
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latestRequest = useRef(0);

  const term = query.trim();
  const waiting = term !== listQuery; // Typing, before the new results arrive.

  async function load(search: string, cursor: number | null) {
    const request = ++latestRequest.current;
    setLoading(true);
    setError(null);
    try {
      const page = await listVideos(search, cursor);
      if (request !== latestRequest.current) return; // A newer search replaced this one.
      setVideos((shown) => (cursor === null ? page.videos : [...shown, ...page.videos]));
      setListQuery(search);
      setNextCursor(page.nextCursor);
    } catch (e) {
      if (request === latestRequest.current) setError(errorText(e));
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => load(term, null), term === '' ? 0 : SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [term, additions]);

  return (
    <>
      <Text style={[ui.cardTitle, styles.libraryTitle]}>{t.allVideos}</Text>
      <TextInput
        accessibilityLabel={t.searchVideos}
        style={ui.input}
        value={query}
        onChangeText={setQuery}
        placeholder={t.searchVideos}
        placeholderTextColor="#7A8494"
        autoCorrect={false}
        returnKeyType="search"
        maxLength={100}
      />
      {videos.map((video) => (
        <VideoRow
          key={video.id}
          video={video}
          onRenamed={(renamed) =>
            setVideos((shown) => shown.map((v) => (v.id === renamed.id ? renamed : v)))
          }
          onDeleted={() => setVideos((shown) => shown.filter((v) => v.id !== video.id))}
        />
      ))}
      {error ? (
        <>
          <ResultMessage result={{ kind: 'message', text: error, isError: true }} />
          <OutlineButton
            label={t.tryAgain}
            onPress={() =>
              waiting || nextCursor === null ? load(term, null) : load(listQuery, nextCursor)
            }
          />
        </>
      ) : loading || waiting ? (
        <ActivityIndicator color="#1F5FD0" />
      ) : nextCursor !== null ? (
        <OutlineButton label={t.loadMore} onPress={() => load(listQuery, nextCursor)} />
      ) : (
        videos.length === 0 && (
          <Text style={ui.hint}>{term === '' ? t.noVideos : t.noMatch(term)}</Text>
        )
      )}
    </>
  );
}

function VideoRow({
  video,
  onRenamed,
  onDeleted,
}: {
  video: VideoSummary;
  onRenamed: (video: VideoSummary) => void;
  onDeleted: () => void;
}) {
  // The name being typed, or null when not editing.
  const [draft, setDraft] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setWorking(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setWorking(false);
    }
  }

  function save() {
    const name = draft?.trim();
    if (!name || working) return;
    if (name === video.name) return setDraft(null);
    run(async () => {
      onRenamed(await renameVideo(video.id, name));
      setDraft(null);
    });
  }

  async function remove() {
    if (!(await confirmDelete(t.deleteVideoTitle, t.deleteVideoMessage(video.name)))) return;
    run(async () => {
      await deleteVideo(video.id);
      onDeleted();
    });
  }

  return (
    <View style={[ui.card, styles.row]}>
      {draft === null ? (
        <Text style={ui.value}>{video.name}</Text>
      ) : (
        <TextInput
          accessibilityLabel={t.videoName}
          style={ui.input}
          value={draft}
          onChangeText={setDraft}
          editable={!working}
          autoFocus
          maxLength={MAX_NAME_LENGTH}
          returnKeyType="done"
          onSubmitEditing={save}
        />
      )}
      {error && <ResultMessage result={{ kind: 'message', text: error, isError: true }} />}
      {working ? (
        <ActivityIndicator style={styles.working} color="#1F5FD0" />
      ) : draft === null ? (
        <View style={styles.actions}>
          <RowButton
            label={t.editName}
            accessibilityLabel={t.editNameOf(video.name)}
            onPress={() => {
              setError(null);
              setDraft(video.name);
            }}
          />
          <RowButton
            label={t.delete}
            accessibilityLabel={t.deleteNamed(video.name)}
            danger
            onPress={remove}
          />
        </View>
      ) : (
        <View style={styles.actions}>
          <RowButton label={t.save} disabled={draft.trim() === ''} onPress={save} />
          <RowButton
            label={t.cancel}
            onPress={() => {
              setError(null);
              setDraft(null);
            }}
          />
        </View>
      )}
    </View>
  );
}

function RowButton({
  label,
  accessibilityLabel = label,
  danger = false,
  disabled = false,
  onPress,
}: {
  label: string;
  accessibilityLabel?: string;
  danger?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      style={({ pressed }) => [
        styles.rowButton,
        pressed && ui.pressed,
        disabled && ui.buttonDisabled,
      ]}
      onPress={onPress}
    >
      <Text style={[ui.outlineText, danger && styles.dangerText]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  file: { gap: 10 },
  track: {
    marginVertical: 14,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#E1E6ED',
    overflow: 'hidden',
    flexDirection: 'row',
  },
  bar: { height: 8, borderRadius: 4, backgroundColor: '#1F5FD0' },
  libraryTitle: { marginTop: 16 },
  row: { padding: 16, paddingBottom: 6, gap: 6 },
  actions: { flexDirection: 'row', gap: 24 },
  working: { height: 44, alignSelf: 'flex-start' },
  rowButton: { minHeight: 44, minWidth: 48, justifyContent: 'center' },
  dangerText: { color: '#B42318' },
});
