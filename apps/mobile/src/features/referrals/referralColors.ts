import { useTheme } from '@/shared/hooks/useTheme';

export function useReferralColors() {
  const theme = useTheme();
  const dark = theme.mode === 'dark';
  return {
    royal: '#193CCC',
    white: '#FFFFFF',
    offerCopy: '#EFF2FF',
    periwinkle: dark ? '#262A5D' : '#E4E7FF',
    periwinkleText: dark ? '#DEE2FF' : '#111985',
    blueTile: dark ? '#253D68' : '#D9E9FF',
    blueText: dark ? '#BED5FF' : '#164EBF',
    amber: dark ? '#4B3419' : '#FFE4A9',
    amberText: dark ? '#FFDA93' : '#703600',
    green: dark ? '#174738' : '#D9F3E8',
    greenText: dark ? '#A6F1D7' : '#075C46',
    whatsApp: '#137A3C',
    contacts: '#155ED2',
    copyLink: '#A85603',
  };
}
