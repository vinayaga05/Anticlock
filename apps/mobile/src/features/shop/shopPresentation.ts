import { Alert, Linking, type ImageSourcePropType } from 'react-native';
import { useTheme } from '@/shared/hooks/useTheme';

export const gold = '#FFCA38';
export const ink = '#111627';
export const orange = '#FF5C1A';

export function useShopColors() {
  const { mode, colors } = useTheme();
  return mode === 'dark'
    ? {
        background: colors.background,
        surface: colors.surface,
        text: colors.textPrimary,
        secondary: colors.textSecondary,
        line: colors.border,
        soft: colors.surfaceMuted,
        warm: '#2A201F',
        accent: '#FF905C',
        link: '#FFB27C',
      }
    : {
        background: '#F6F8FC',
        surface: '#FFFFFF',
        text: ink,
        secondary: '#586987',
        line: '#DCE3EF',
        soft: '#EFF3F9',
        warm: '#FFF3E9',
        accent: orange,
        link: '#B33B08',
      };
}

// Decorative category art, separate from attributed shop and merchant photos.
const artwork = new Map<string, ImageSourcePropType>([
  ['Mobile phones', require('./assets/categories/mobile.jpg')],
  ['Grocery', require('./assets/categories/grocery.jpg')],
  ['Clothing', require('./assets/categories/clothing.jpg')],
  ['Bakery', require('./assets/categories/bakery.jpg')],
  ['Beauty', require('./assets/categories/beauty.jpg')],
  ['Supermarket', require('./assets/categories/supermarket.jpg')],
  ['Electronics', require('./assets/categories/electronics.jpg')],
  ['Jewellery', require('./assets/categories/jewellery.jpg')],
  ['Fabrics', require('./assets/categories/fabrics.jpg')],
  ['Shoes', require('./assets/categories/shoes.jpg')],
  ['Books', require('./assets/categories/books.jpg')],
  ['Hardware', require('./assets/categories/hardware.jpg')],
  ['Furniture', require('./assets/categories/furniture.jpg')],
  ['Car', require('./assets/categories/car.jpg')],
  ['Car repair', require('./assets/categories/repair.jpg')],
  ['Ticket', require('./assets/categories/ticket.jpg')],
  ['Tea', require('./assets/categories/tea.jpg')],
  ['Hairdresser', require('./assets/categories/hair.jpg')],
  ['Watches', require('./assets/categories/watches.jpg')],
  ['Optician', require('./assets/categories/glasses.jpg')],
  ['Stationery', require('./assets/categories/stationery.jpg')],
  ['Motorcycle', require('./assets/categories/motorcycle.jpg')],
  ['Convenience', require('./assets/categories/basket.jpg')],
]);

export const popularCategories = [...artwork.keys()];

const variants = new Map<string, ImageSourcePropType[]>([
  [
    'Mobile phones',
    [
      require('./assets/categories/phone.jpg'),
      require('./assets/categories/flip.jpg'),
      require('./assets/categories/phones.jpg'),
    ],
  ],
  [
    'Clothing',
    [
      require('./assets/categories/shirt.jpg'),
      require('./assets/categories/dresses.jpg'),
    ],
  ],
  ['Jewellery', [require('./assets/categories/earrings.jpg')]],
  ['Bakery', [require('./assets/categories/cake.jpg')]],
  ['Supermarket', [require('./assets/categories/basket.jpg')]],
]);

export function categoryArt(category = '', id?: string): ImageSourcePropType {
  const options = variants.get(category);
  if (id && options) {
    // Stable for a given shop across map, listing and detail, regardless of sort order.
    const index = parseInt(id.slice(-2), 16) % (options.length + 1);
    if (index > 0) return options[index - 1]!;
  }
  if (category === 'online') return require('./assets/categories/online.jpg');
  return artwork.get(category) ?? require('./assets/categories/store.jpg');
}

export function categoryLabel(category: string) {
  if (!category) return 'All shops';
  if (category === 'online') return 'Online products';
  return category.replace(/[-_]/g, ' ');
}

export function shopPhone(raw?: string | null) {
  const number = raw?.split(/[;,]/)[0]?.replace(/[\s().-]/g, '');
  return number && /^\+?\d{6,15}$/.test(number) ? number : undefined;
}

export function shopWebsite(raw?: string | null) {
  if (!raw || !/^https?:\/\//i.test(raw)) return;
  try {
    const url = new URL(raw);
    if (url.hostname && !url.username && !url.password) return raw;
  } catch {
    // A malformed merchant URL should never become an actionable link.
  }
}

export function openShopLink(url: string) {
  if (
    !shopWebsite(url) &&
    !/^tel:\+?\d{6,15}$/.test(url) &&
    !/^mailto:[^?\s]+@[^?\s]+$/.test(url)
  )
    return;
  Linking.openURL(url).catch(() => Alert.alert('Could not open this link'));
}
