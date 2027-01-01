import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { Button } from '@/shared/components/Button';
import { Card } from '@/shared/components/Card';
import { EmptyState } from '@/shared/components/EmptyState';
import { useTheme } from '@/shared/hooks/useTheme';
import { useCartStore } from '@/shared/store/cartStore';
import { isApiEnabled } from '@/shared/api';
import { useAuth } from '@/shared/context/AuthProvider';
import { createAnalyticsEventId } from '@/shared/api/reelAnalytics';
import { checkoutReferralTokens } from '@/features/influencers/referrals';
import { cartPaymentSignature, usePaymentAvailability, useStartPayment } from '@/features/payments/paymentApi';
import type { RootStackParamList } from '@/shared/navigation/types';
import { trackShopItems } from '@/shared/analytics/shopEvents';
import { LocationPickerButton } from '@/shared/location/LocationPickerButton';
import type { LocationSelection } from '@/shared/location/locationData';

const FLAT_SHIPPING_PAISE = 500;
const FREE_SHIPPING_THRESHOLD_PAISE = 50_000;
const TAX_RATE = 0.18;

export function CheckoutScreen({ route }: { route?: { params?: RootStackParamList['Checkout'] } } = {}) {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const { count, items, clear, getTotal, removeTestItems } = useCartStore();
  const { user } = useAuth();
  const paymentAvailability = usePaymentAvailability(user?.id);
  const startPayment = useStartPayment(user?.id);
  const quote = route?.params?.quote;
  const paymentUnavailable = (paymentAvailability.data?.shopEnabled ?? paymentAvailability.data?.shop) === false;
  const orderItems = quote ? [{
    productId: quote.productId, quantity: 1, name: quote.name, price: quote.pricePaise / 100, isTestProduct: false,
  }] : items;
  const [preparingPayment, setPreparingPayment] = useState(false);
  const checkoutInProgress = useRef(false);
  const attemptedCheckout = useRef<{ request: string; key: string; tokens: string[] } | undefined>(undefined);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [addressLine1, setAddressLine1] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [shippingArea, setShippingArea] = useState<LocationSelection | null>(null);
  const checkoutViewed = useRef(false);
  useEffect(() => {
    if (checkoutViewed.current || !isApiEnabled || paymentUnavailable || !orderItems.length ||
        orderItems.some(item => item.isTestProduct)) return;
    checkoutViewed.current = true;
    trackShopItems('begin_checkout', orderItems.map(item => ({
      productId: item.productId, quantity: item.quantity, pricePaise: Math.round(item.price * 100),
    })));
  }, [orderItems, paymentUnavailable]);

  if (count === 0 && !quote) {
    return (
      <ScreenContainer tabAware={false}>
        <EmptyState
          icon="cart"
          title="Cart is empty"
          description="Add products from Shop to checkout."
          actionLabel="Browse shop"
          onAction={() => navigation.navigate('Main', { screen: 'Shop' })}
        />
      </ScreenContainer>
    );
  }

  const subtotalPaise = quote?.pricePaise ?? (isApiEnabled ? Math.round(getTotal() * 100) : count * 49_900);
  const shippingPaise = subtotalPaise >= FREE_SHIPPING_THRESHOLD_PAISE ? 0 : FLAT_SHIPPING_PAISE;
  const taxPaise = Math.round(subtotalPaise * TAX_RATE);
  const totalPaise = subtotalPaise + shippingPaise + taxPaise;
  const hasTestItems = orderItems.some(item => item.isTestProduct);
  const hasRegularItems = hasTestItems && orderItems.some(item => !item.isTestProduct);

  const handlePlaceOrder = async () => {
    if (checkoutInProgress.current || hasTestItems || paymentUnavailable) return;
    if (!isApiEnabled) {
      if (quote) return;
      clear();
      Alert.alert('Order placed', 'Track it under My Orders.', [
        { text: 'My orders', onPress: () => navigation.replace('MyOrders') },
      ]);
      return;
    }

    if (
      !fullName ||
      !phone ||
      !addressLine1 ||
      !city ||
      !state ||
      !postalCode
    ) {
      Alert.alert('Missing information', 'Please fill in all required fields.');
      return;
    }

    checkoutInProgress.current = true;
    try {
      const request = {
        items: orderItems.map(item => ({
          productId: item.productId,
          quantity: item.quantity,
        })),
        shippingAddress: {
          fullName,
          phone,
          addressLine1,
          addressLine2,
          city,
          state,
          postalCode,
          country: 'India',
        },
        ...(quote ? { quoteRecipientId: quote.recipientId, quotePricePaise: quote.pricePaise } : {}),
      };
      const requestKey = JSON.stringify({ userId: user?.id, request });
      if (attemptedCheckout.current?.request !== requestKey) {
        attemptedCheckout.current = {
          request: requestKey,
          key: createAnalyticsEventId(),
          tokens: quote ? [] : checkoutReferralTokens(user?.id, items.map(item => item.productId)),
        };
      }
      const checkout = attemptedCheckout.current;
      setPreparingPayment(true);
      const payment = await startPayment({
        kind: 'shop', cart: { ...request, referralTokens: checkout.tokens },
      }, checkout.key);
      if (payment.status === 'expired') attemptedCheckout.current = undefined;
      navigation.navigate('PaymentCheckout', {
        checkoutId: payment.checkoutId, reviewedPaise: totalPaise,
        ...(quote ? {} : { cartSnapshot: cartPaymentSignature(items) }),
      });
    } catch (error) {
      Alert.alert('Could not create order', (error as Error).message);
    } finally {
      checkoutInProgress.current = false;
      setPreparingPayment(false);
    }
  };

  return (
    <ScreenContainer scrollable tabAware={false}>
      {hasTestItems ? (
        <Card style={{ gap: 8 }}>
          <Text accessibilityRole="header" style={[theme.typography.section, { color: theme.colors.textPrimary }]}>
            Checkout preview
          </Text>
          <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
            {hasRegularItems
              ? 'Demo items have no fulfillment. Remove them to order the other items in your cart.'
              : 'Demo items have no fulfillment. You can preview checkout here.'}
          </Text>
          <Button title="Remove demo items" variant="secondary" onPress={removeTestItems} />
        </Card>
      ) : null}
      <Card style={{ gap: 8 }}>
        <Text style={[theme.typography.section, { color: theme.colors.textPrimary }]}>
          {quote ? 'Quote purchase' : 'Order Summary'}
        </Text>
        {isApiEnabled ? (
          orderItems.map(item => (
            <View key={item.productId} style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={[theme.typography.bodySmall, { color: theme.colors.textPrimary }]}>
                  {item.name} × {item.quantity}
                </Text>
                {item.isTestProduct ? (
                  <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                    Demo item
                  </Text>
                ) : null}
              </View>
              <Text
                style={[
                  theme.typography.bodySmall,
                  { color: theme.colors.textPrimary },
                ]}
              >
                ₹{Math.round(item.price * item.quantity * 100) / 100}
              </Text>
            </View>
          ))
        ) : (
          <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
            {count} item{count === 1 ? '' : 's'} in cart
          </Text>
        )}
        <View style={{ borderTopWidth: 1, borderColor: theme.colors.borderSoft, paddingTop: 8, marginTop: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
              Subtotal
            </Text>
            <Text style={[theme.typography.bodySmall, { color: theme.colors.textPrimary }]}>
              ₹{subtotalPaise / 100}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
              Shipping
            </Text>
            <Text style={[theme.typography.bodySmall, { color: theme.colors.textPrimary }]}>
              {shippingPaise === 0 ? 'FREE' : `₹${shippingPaise / 100}`}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
              Tax (18%)
            </Text>
            <Text style={[theme.typography.bodySmall, { color: theme.colors.textPrimary }]}>
              ₹{taxPaise / 100}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
            <Text style={[theme.typography.body, { color: theme.colors.textPrimary, fontWeight: '700' }]}>
              Total
            </Text>
            <Text style={[theme.typography.title, { color: theme.colors.primary }]}>
              ₹{totalPaise / 100}
            </Text>
          </View>
        </View>
      </Card>

      {isApiEnabled && (
        <Card style={{ gap: 8 }}>
          <Text style={[theme.typography.section, { color: theme.colors.textPrimary }]}>
            Shipping Address
          </Text>
          <LocationPickerButton
            label="Choose delivery area"
            title="Delivery area"
            current={shippingArea}
            currentLabel={city}
            disabled={preparingPayment}
            onSelect={area => {
              setShippingArea(area);
              setCity(area.city || area.name);
              if (area.state) setState(area.state);
              setPostalCode(area.pincode ?? '');
            }}
          />
          <TextInput
            placeholder="Full Name *"
            value={fullName}
            onChangeText={setFullName}
            style={[
              theme.typography.body,
              {
                borderWidth: 1,
                borderColor: theme.colors.borderSoft,
                borderRadius: theme.radius.md,
                padding: 12,
                color: theme.colors.textPrimary,
              },
            ]}
            placeholderTextColor={theme.colors.textTertiary}
          />
          <TextInput
            placeholder="Phone *"
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            style={[
              theme.typography.body,
              {
                borderWidth: 1,
                borderColor: theme.colors.borderSoft,
                borderRadius: theme.radius.md,
                padding: 12,
                color: theme.colors.textPrimary,
              },
            ]}
            placeholderTextColor={theme.colors.textTertiary}
          />
          <TextInput
            placeholder="Address Line 1 *"
            value={addressLine1}
            onChangeText={setAddressLine1}
            style={[
              theme.typography.body,
              {
                borderWidth: 1,
                borderColor: theme.colors.borderSoft,
                borderRadius: theme.radius.md,
                padding: 12,
                color: theme.colors.textPrimary,
              },
            ]}
            placeholderTextColor={theme.colors.textTertiary}
          />
          <TextInput
            placeholder="Address Line 2"
            value={addressLine2}
            onChangeText={setAddressLine2}
            style={[
              theme.typography.body,
              {
                borderWidth: 1,
                borderColor: theme.colors.borderSoft,
                borderRadius: theme.radius.md,
                padding: 12,
                color: theme.colors.textPrimary,
              },
            ]}
            placeholderTextColor={theme.colors.textTertiary}
          />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput
              placeholder="City *"
              value={city}
              onChangeText={value => { setCity(value); setShippingArea(null); }}
              style={[
                theme.typography.body,
                {
                  flex: 1,
                  borderWidth: 1,
                  borderColor: theme.colors.borderSoft,
                  borderRadius: theme.radius.md,
                  padding: 12,
                  color: theme.colors.textPrimary,
                },
              ]}
              placeholderTextColor={theme.colors.textTertiary}
            />
            <TextInput
              placeholder="State *"
              value={state}
              onChangeText={value => { setState(value); setShippingArea(null); }}
              style={[
                theme.typography.body,
                {
                  flex: 1,
                  borderWidth: 1,
                  borderColor: theme.colors.borderSoft,
                  borderRadius: theme.radius.md,
                  padding: 12,
                  color: theme.colors.textPrimary,
                },
              ]}
              placeholderTextColor={theme.colors.textTertiary}
            />
          </View>
          <TextInput
            placeholder="Postal Code *"
            value={postalCode}
            onChangeText={value => { setPostalCode(value); setShippingArea(null); }}
            keyboardType="number-pad"
            style={[
              theme.typography.body,
              {
                borderWidth: 1,
                borderColor: theme.colors.borderSoft,
                borderRadius: theme.radius.md,
                padding: 12,
                color: theme.colors.textPrimary,
              },
            ]}
            placeholderTextColor={theme.colors.textTertiary}
          />
        </Card>
      )}

      <View style={{ gap: 10, marginTop: 8 }}>
        {isApiEnabled && !hasTestItems && paymentUnavailable ? (
          <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
            Shop payments are currently unavailable. Try again later.
          </Text>
        ) : null}
        <Button
          title="Review payment"
          icon="shopping-bag"
          disabled={hasTestItems || paymentUnavailable || preparingPayment || Boolean(quote && !isApiEnabled)}
          onPress={handlePlaceOrder}
        />
        {preparingPayment && (
          <ActivityIndicator size="small" color={theme.colors.primary} />
        )}
        <Button
          title="Continue shopping"
          variant="secondary"
          onPress={() => navigation.navigate('Main', { screen: 'Shop' })}
        />
      </View>
    </ScreenContainer>
  );
}
