const light = {
  background: '#F8F7F4',
  card: '#F8F8F6',
  border: '#DFE2DF',
  profile: '#E5F3EB',
  partner: '#F0F8F3',
  pill: '#CCE8D8',
  iconTile: '#DDF0E5',
  accent: '#00684A',
  action: '#007A58',
  avatar: '#368763',
};

const dark: typeof light = {
  background: '#101513',
  card: '#181F1B',
  border: '#35443C',
  profile: '#1A3328',
  partner: '#172A22',
  pill: '#294A39',
  iconTile: '#254537',
  accent: '#A0E9CA',
  action: '#007A58',
  avatar: '#368763',
};

export function settingsColors(isDark: boolean) {
  return isDark ? dark : light;
}
