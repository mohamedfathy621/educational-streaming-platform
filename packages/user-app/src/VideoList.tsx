import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { LoginRejectedError, searchVideos, type VideoSummary } from './api';
import { t } from './i18n';
import type { Session } from './session';

/** Waits for a pause in typing before searching. */
const SEARCH_DELAY_MS = 300;

type Loading = 'first' | 'refresh' | 'more' | null;

export function VideoList({
  session,
  onRejected,
  onView,
}: {
  session: Session;
  onRejected: (e: LoginRejectedError) => void;
  onView: (video: VideoSummary) => void;
}) {
  const [query, setQuery] = useState('');
  const [videos, setVideos] = useState<VideoSummary[]>([]);
  // The search the shown list belongs to, so the next page continues the same search.
  const [listQuery, setListQuery] = useState('');
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState<Loading>('first');
  const [error, setError] = useState<string | null>(null);
  const latestRequest = useRef(0);

  const term = query.trim();

  async function load(search: string, cursor: number | null, kind: Exclude<Loading, null>) {
    const request = ++latestRequest.current;
    setLoading(kind);
    setError(null);
    try {
      const page = await searchVideos(session, search, cursor);
      if (request !== latestRequest.current) return; // A newer search replaced this one.
      setVideos((shown) => (cursor === null ? page.videos : [...shown, ...page.videos]));
      setListQuery(search);
      setNextCursor(page.nextCursor);
    } catch (e) {
      if (request !== latestRequest.current) return;
      if (e instanceof LoginRejectedError) return onRejected(e);
      setError(e instanceof Error ? e.message : t.somethingWrong);
    } finally {
      if (request === latestRequest.current) setLoading(null);
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => load(term, null, 'first'), term === '' ? 0 : SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
    // Runs only when the search changes; load reads the latest session and callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term]);

  const waiting = term !== listQuery; // Typing, before the new results arrive.

  function loadMore() {
    if (loading === null && !waiting && error === null && nextCursor !== null) {
      load(listQuery, nextCursor, 'more');
    }
  }

  function emptyState() {
    // The error comes first: after a failed search the list never catches up with the box.
    if (error && loading === null) {
      return <ErrorRow message={error} onRetry={() => load(term, null, 'first')} />;
    }
    if (loading === 'first' || waiting) {
      return <ActivityIndicator style={styles.spinner} size="large" color="#1F5FD0" />;
    }
    return <Text style={styles.empty}>{term === '' ? t.noVideos : t.noMatch(term)}</Text>;
  }

  return (
    <View style={styles.container}>
      <TextInput
        accessibilityLabel={t.searchPlaceholder}
        style={styles.search}
        value={query}
        onChangeText={setQuery}
        placeholder={t.searchPlaceholder}
        placeholderTextColor="#7A8494"
        autoCorrect={false}
        returnKeyType="search"
        maxLength={100}
        clearButtonMode="while-editing"
      />
      {videos.length > 0 && (loading === 'first' || (waiting && error === null)) && (
        <ActivityIndicator
          style={styles.updating}
          color="#1F5FD0"
          accessibilityLabel={t.searching}
        />
      )}
      <FlatList
        data={videos}
        keyExtractor={(video) => String(video.id)}
        renderItem={({ item }) => <VideoRow video={item} onView={() => onView(item)} />}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        refreshing={loading === 'refresh'}
        onRefresh={() => load(term, null, 'refresh')}
        ListEmptyComponent={emptyState()}
        ListFooterComponent={
          videos.length === 0 ? undefined : loading === 'more' ? (
            <ActivityIndicator style={styles.spinner} color="#1F5FD0" />
          ) : error ? (
            <ErrorRow
              message={error}
              onRetry={() =>
                nextCursor === null || waiting
                  ? load(term, null, 'first')
                  : load(listQuery, nextCursor, 'more')
              }
            />
          ) : undefined
        }
      />
    </View>
  );
}

function VideoRow({ video, onView }: { video: VideoSummary; onView: () => void }) {
  return (
    <View style={styles.row}>
      <Text style={styles.name}>{video.name}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t.viewVideo(video.name)}
        style={({ pressed }) => [styles.viewButton, pressed && styles.pressed]}
        onPress={onView}
      >
        <Text style={styles.viewText}>{t.view}</Text>
      </Pressable>
    </View>
  );
}

function ErrorRow({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <View style={styles.error}>
      <Text accessibilityLiveRegion="polite" style={styles.errorText}>
        {message}
      </Text>
      <Pressable
        accessibilityRole="button"
        style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
        onPress={onRetry}
      >
        <Text style={styles.viewText}>{t.tryAgain}</Text>
      </Pressable>
    </View>
  );
}

// textAlign: 'left' means "start": React Native turns it to the right in Arabic.
const styles = StyleSheet.create({
  container: { flex: 1 },
  search: {
    textAlign: 'left',
    minHeight: 52,
    marginHorizontal: 20,
    marginTop: 16,
    borderWidth: 1,
    borderColor: '#C3CBD7',
    borderRadius: 12,
    paddingHorizontal: 16,
    fontSize: 16,
    color: '#141B26',
    backgroundColor: '#fff',
  },
  list: { flexGrow: 1, padding: 20, paddingBottom: 64, gap: 10 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 64,
    paddingVertical: 10,
    paddingLeft: 16,
    paddingRight: 10,
    borderRadius: 12,
    backgroundColor: '#fff',
  },
  name: { textAlign: 'left', flex: 1, fontSize: 16, lineHeight: 22, color: '#141B26' },
  viewButton: {
    minHeight: 44,
    minWidth: 72,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#1F5FD0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewText: { color: '#1F5FD0', fontSize: 15, fontWeight: '600' },
  pressed: { opacity: 0.7 },
  spinner: { marginVertical: 24 },
  updating: { marginTop: 12 },
  empty: { marginTop: 32, textAlign: 'center', fontSize: 15, lineHeight: 21, color: '#4A5566' },
  error: { gap: 12, borderRadius: 12, padding: 16, backgroundColor: '#FDE8E6' },
  errorText: { textAlign: 'left', fontSize: 15, lineHeight: 21, color: '#8A1C12' },
  retry: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: '#fff',
  },
});
