import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Video, { ViewType } from 'react-native-video';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GlassAccessibilityProvider } from './src/shared/theme/GlassAccessibility';
import { GlassSurface } from './src/shared/components/GlassSurface';
import { IconButton } from './src/shared/components/IconButton';
import { AppIcon } from './src/shared/components/AppIcon';
import { AdaptiveGlyph } from './src/shared/components/AdaptiveGlyph';

export default function GlyphContrastQA() {
  const [scene, setScene] = useState('split');
  const [paused, setPaused] = useState(false);
  return (
    <SafeAreaProvider>
      <GlassAccessibilityProvider>
        <View style={{ flex: 1, backgroundColor: '#000' }}>
          {scene === 'video' ? (
            <Video source={require('./glyph-contrast-qa.mp4')} repeat muted paused={paused}
              onProgress={event => {
                if (event.currentTime > 2 && event.currentTime < 4) setPaused(true);
              }}
              resizeMode="cover" viewType={ViewType.TEXTURE} style={StyleSheet.absoluteFill} />
          ) : <View style={{ flex: 1, flexDirection: 'row' }}>
            <View style={{ flex: 1, backgroundColor: '#fff' }} />
            <View style={{ flex: 1, backgroundColor: '#000' }} />
          </View>}
          <View style={{ position: 'absolute', left: 30, right: 30, top: '38%', flexDirection: 'row', justifyContent: 'space-between' }}>
            <IconButton name="back" variant="over-media" accessibilityLabel="Sample Back" />
            <IconButton name="heart" variant="over-media" color="#ff3050" filled accessibilityLabel="Liked" />
            <IconButton name="bookmark" variant="over-media-outline" accessibilityLabel="Sample Bookmark" />
          </View>
          <GlassSurface variant="floating" optics pointerEvents="none" style={{ position: 'absolute', left: 25, right: 25, bottom: '22%', flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 18 }}>
            <AdaptiveGlyph fallback="#fff">{color => <AppIcon name="home" size={24} color={color} />}</AdaptiveGlyph>
            <AdaptiveGlyph fallback="#fff">{color => <AppIcon name="messages" size={24} color={color} />}</AdaptiveGlyph>
          </GlassSurface>
          <Pressable onPress={() => setScene(scene === 'split' ? 'video' : 'split')} style={{ position: 'absolute', bottom: 52, alignSelf: 'center', backgroundColor: '#3450af', padding: 18 }}>
            <Text style={{ color: '#fff' }}>{scene === 'split' ? 'Test video' : 'Test split'}</Text>
          </Pressable>
        </View>
      </GlassAccessibilityProvider>
    </SafeAreaProvider>
  );
}
