import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { MarketplaceProvider } from '@/shared/data/services';
import type { RootStackParamList } from '@/shared/navigation/types';

export function openProviderVideo(
  navigation: Pick<NativeStackNavigationProp<RootStackParamList>, 'navigate'>,
  providers: readonly MarketplaceProvider[],
  providerId: string,
) {
  const videos = providers.flatMap(({ id, name, imageUrl, introVideoUrl }) =>
    introVideoUrl ? [{ id, name, poster: imageUrl, url: introVideoUrl }] : [],
  );
  const initialIndex = videos.findIndex(video => video.id === providerId);
  if (initialIndex < 0) return;

  navigation.navigate('ProviderVideos', { videos, initialIndex });
}
