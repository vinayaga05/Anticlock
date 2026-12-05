import React, { useState } from 'react';
import {
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Camera,
  useCameraDevice,
  useCameraPermission,
  useMicrophonePermission,
} from 'react-native-vision-camera';
import { GlassIconButton } from '@/features/reels/ui/GlassIconButton';
import { LiveAction, liveColors } from './LiveChrome';
import { useLiveForeground } from './liveApi';
import type { LiveMediaPreferences } from './useLiveMedia';

export function LiveGuestPreview({
  onClose,
  onPublish,
}: {
  onClose: () => void;
  onPublish: (settings: LiveMediaPreferences) => void;
}) {
  const [position, setPosition] = useState<'front' | 'back'>('front');
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState('');
  const foreground = useLiveForeground();
  const permission = useCameraPermission();
  const microphone = useMicrophonePermission();
  const device = useCameraDevice(position);
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={styles.page}>
        {permission.hasPermission && device ? (
          <Camera
            style={StyleSheet.absoluteFill}
            device={device}
            isActive={foreground}
            resizeMode="cover"
            onError={issue => setError(issue.message)}
          />
        ) : null}
        <SafeAreaView style={styles.page}>
          <ScrollView contentContainerStyle={styles.content}>
            <View style={styles.panel}>
              <Text accessibilityRole="header" style={styles.title}>
                Guest camera preview
              </Text>
              <Text style={styles.text}>
                Your camera and microphone are private until you join as a
                guest.
              </Text>
            </View>
            <View style={styles.spacer} />
            <View style={styles.panel}>
              {permission.hasPermission ? (
                <>
                  <View style={styles.row}>
                    <GlassIconButton
                      size={48}
                      icon="switch-camera"
                      accessibilityLabel="Flip camera"
                      onPress={() =>
                        setPosition(value =>
                          value === 'front' ? 'back' : 'front',
                        )
                      }
                    />
                    <GlassIconButton
                      size={48}
                      icon={
                        muted || !microphone.hasPermission ? 'mic-off' : 'mic'
                      }
                      accessibilityLabel={
                        muted ? 'Unmute microphone' : 'Mute microphone'
                      }
                      disabled={!microphone.hasPermission}
                      onPress={() => setMuted(value => !value)}
                    />
                  </View>
                  {!device ? (
                    <Text style={styles.text}>No camera is available.</Text>
                  ) : null}
                </>
              ) : (
                <LiveAction
                  label={
                    permission.canRequestPermission
                      ? 'Allow camera access'
                      : 'Open camera settings'
                  }
                  onPress={() => {
                    if (permission.canRequestPermission)
                      void permission.requestPermission();
                    else void Linking.openSettings();
                  }}
                />
              )}
              {!microphone.hasPermission ? (
                <LiveAction
                  label={
                    microphone.canRequestPermission
                      ? 'Allow microphone access'
                      : 'Open microphone settings'
                  }
                  onPress={() => {
                    if (microphone.canRequestPermission)
                      void microphone.requestPermission();
                    else void Linking.openSettings();
                  }}
                />
              ) : null}
              {error ? (
                <Text accessibilityRole="alert" style={styles.text}>
                  {error}
                </Text>
              ) : null}
              <LiveAction
                emphasis="primary"
                label="Join as guest"
                disabled={!permission.hasPermission || !device}
                onPress={() =>
                  onPublish({
                    position,
                    muted: muted || !microphone.hasPermission,
                    videoOff: false,
                  })
                }
              />
              <LiveAction label="Back to Live" onPress={onClose} />
            </View>
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 580,
    alignSelf: 'center',
    padding: 14,
    gap: 10,
  },
  panel: {
    backgroundColor: liveColors.panel,
    padding: 12,
    borderRadius: 24,
    gap: 8,
  },
  title: { fontSize: 22, color: liveColors.text, fontWeight: '800' },
  text: { fontSize: 15, color: liveColors.muted },
  row: { flexDirection: 'row', gap: 8 },
  spacer: { flex: 1, minHeight: 150 },
});
