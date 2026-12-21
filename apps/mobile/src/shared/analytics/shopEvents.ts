import { track } from '.';
import { opaqueId } from './events';

export function trackShopItems(
  event: 'view_item' | 'add_to_cart' | 'begin_checkout',
  lines: readonly { productId: string; pricePaise: number; quantity: number; isTestProduct?: boolean }[],
) {
  if (!lines.length || lines.some(line => line.isTestProduct || !opaqueId(line.productId) ||
      !Number.isSafeInteger(line.pricePaise) || line.pricePaise < 0 ||
      !Number.isSafeInteger(line.quantity) || line.quantity <= 0)) return;
  const paise = lines.reduce((total, line) => total + line.pricePaise * line.quantity, 0);
  if (!Number.isSafeInteger(paise)) return;
  track(event, {
    currency: 'INR', commerce_type: 'shop', value: paise / 100,
    items: lines.map(line => ({ item_id: line.productId, price: line.pricePaise / 100, quantity: line.quantity })),
  });
}
