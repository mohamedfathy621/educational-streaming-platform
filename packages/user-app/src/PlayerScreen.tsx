import { useEvent } from 'expo';
import { StatusBar } from 'expo-status-bar';
import { useVideoPlayer, VideoView } from 'expo-video';
import { type ComponentRef, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  StatusBar as NativeStatusBar,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { streamSource, type VideoSummary } from './api';
import { t } from './i18n';
import type { Session } from './session';

export function PlayerScreen({
  video,
  session,
  onClose,
}: {
  video: VideoSummary;
  session: Session;
  onClose: () => void;
}) {
  // Changing the key starts a fresh player, which is how "Try again" works.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // The Android back button closes the player instead of leaving the app.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [onClose]);

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.backToVideos}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
          onPress={onClose}
        >
          <Text style={styles.backText}>{t.back}</Text>
        </Pressable>
        <Text style={styles.title} numberOfLines={2}>
          {video.name}
        </Text>
      </View>
      <Player
        key={attempt}
        video={video}
        session={session}
        onClose={onClose}
        onRetry={() => setAttempt((n) => n + 1)}
      />
    </View>
  );
}

function Player({
  video,
  session,
  onClose,
  onRetry,
}: {
  video: VideoSummary;
  session: Session;
  onClose: () => void;
  onRetry: () => void;
}) {
  const player = useVideoPlayer(streamSource(session, video.id), (p) => p.play());
  const { status } = useEvent(player, 'statusChange', { status: player.status });
  const view = useRef<ComponentRef<typeof VideoView>>(null);
  const openedFullscreen = useRef(false);

  // Opens fullscreen by itself once the video shows, so the user doesn't have to.
  function enterFullscreenOnce() {
    if (openedFullscreen.current) return;
    openedFullscreen.current = true;
    view.current?.enterFullscreen().catch(() => {}); // If it fails, the video still plays here.
  }

  if (status === 'error') {
    return (
      <View style={styles.center}>
        <Text accessibilityLiveRegion="polite" style={styles.errorText}>
          {t.playError}
        </Text>
        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
          onPress={onRetry}
        >
          <Text style={styles.retryText}>{t.tryAgain}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.center}>
      <VideoView
        ref={view}
        style={styles.video}
        player={player}
        nativeControls
        contentFit="contain"
        fullscreenOptions={{ enable: true }}
        allowsPictureInPicture={false}
        onFirstFrameRender={enterFullscreenOnce}
        // Leaving fullscreen goes straight back to the list.
        onFullscreenExit={onClose}
      />
      {status === 'loading' && (
        <ActivityIndicator
          style={StyleSheet.absoluteFill}
          size="large"
          color="#fff"
          accessibilityLabel={t.loadingVideo}
        />
      )}
    </View>
  );
}

// textAlign: 'left' means "start": React Native turns it to the right in Arabic.
const styles = StyleSheet.create({
  screen: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#000',
    paddingTop: NativeStatusBar.currentHeight ?? 24,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8 },
  back: { minHeight: 48, minWidth: 64, alignItems: 'center', justifyContent: 'center' },
  backText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  title: { textAlign: 'left', flex: 1, color: '#fff', fontSize: 16, lineHeight: 22 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 16 },
  video: { width: '100%', aspectRatio: 16 / 9 },
  errorText: { color: '#fff', fontSize: 15, lineHeight: 21, textAlign: 'center' },
  retry: {
    minHeight: 48,
    paddingHorizontal: 24,
    borderRadius: 10,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryText: { color: '#141B26', fontSize: 15, fontWeight: '600' },
  pressed: { opacity: 0.7 },
});
