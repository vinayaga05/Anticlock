import React, { useRef, useState } from 'react';
import { ActivityIndicator, Alert, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { Button } from '@/shared/components/Button';
import { Card } from '@/shared/components/Card';
import { EmptyState } from '@/shared/components/EmptyState';
import { useTheme } from '@/shared/hooks/useTheme';
import { useCartStore } from '@/shared/store/cartStore';
import { useCreateOrderMutation, isApiEnabled } from '@/shared/api';
import { useAuth } from '@/shared/context/AuthProvider';
import { createAnalyticsEventId } from '@/shared/api/reelAnalytics';
import { checkoutReferralTokens } from '@/features/influencers/referrals';
import { cartPaymentSignature, usePaymentAvailability, useStartPayment } from '@/features/payments/paymentApi';

const FLAT_SHIPPING_RATE = 5;
const FREE_SHIPPING_THRESHOLD = 500;
const TAX_RATE = 0.18;

export function CheckoutScreen() {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const { count, items, clear, getTotal, removeTestItems } = useCartStore();
  const createOrderMutation = useCreateOrderMutation();
  const { user } = useAuth();
  const paymentAvailability = usePaymentAvailability(user?.id);
  const startPayment = useStartPayment(user?.id);
  const payOnline = paymentAvailability.data?.shop ?? true;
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

  if (count === 0) {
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

  const subtotal = isApiEnabled ? Math.round(getTotal() * 100) / 100 : count * 499;
  const shipping = subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : FLAT_SHIPPING_RATE;
  const tax = Math.round(subtotal * 100 * TAX_RATE) / 100;
  const total = Math.round((subtotal + shipping + tax) * 100) / 100;
  const hasTestItems = items.some(item => item.isTestProduct);
  const hasRegularItems = hasTestItems && items.some(item => !item.isTestProduct);

  const handlePlaceOrder = async () => {
    if (checkoutInProgress.current || hasTestItems) return;
    if (!isApiEnabled) {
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
        items: items.map(item => ({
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
      };
      const requestKey = JSON.stringify({ userId: user?.id, request });
      if (attemptedCheckout.current?.request !== requestKey) {
        attemptedCheckout.current = {
          request: requestKey,
          key: createAnalyticsEventId(),
          tokens: checkoutReferralTokens(user?.id, items.map(item => item.productId)),
        };
      }
      const checkout = attemptedCheckout.current;
      if (payOnline) {
        setPreparingPayment(true);
        const payment = await startPayment({
          kind: 'shop', cart: { ...request, referralTokens: checkout.tokens },
        }, checkout.key);
        if (payment.status === 'expired') attemptedCheckout.current = undefined;
        navigation.navigate('PaymentCheckout', {
          checkoutId: payment.checkoutId, reviewedPaise: Math.round(total * 100),
          cartSnapshot: cartPaymentSignature(items),
        });
        return;
      }
      const order = await createOrderMutation.mutateAsync({
        ...request,
        idempotencyKey: checkout.key,
        ...(checkout.tokens.length ? { referralTokens: checkout.tokens } : {}),
      });

      clear();
      const message = order.paymentStatus === 'pending'
        ? `Order ${order.orderNumber} is awaiting payment confirmation. You can track it in My Orders.`
        : `Track order ${order.orderNumber} under My Orders.`;
      Alert.alert('Order created', message, [
        { text: 'My orders', onPress: () => navigation.replace('MyOrders') },
      ]);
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
          Order Summary
        </Text>
        {isApiEnabled ? (
          items.map(item => (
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
              ₹{subtotal}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
              Shipping
            </Text>
            <Text style={[theme.typography.bodySmall, { color: theme.colors.textPrimary }]}>
              {shipping === 0 ? 'FREE' : `₹${shipping}`}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
              Tax (18%)
            </Text>
            <Text style={[theme.typography.bodySmall, { color: theme.colors.textPrimary }]}>
              ₹{tax}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
            <Text style={[theme.typography.body, { color: theme.colors.textPrimary, fontWeight: '700' }]}>
              Total
            </Text>
            <Text style={[theme.typography.title, { color: theme.colors.primary }]}>
              ₹{total}
            </Text>
          </View>
        </View>
      </Card>

      {isApiEnabled && (
        <Card style={{ gap: 8 }}>
          <Text style={[theme.typography.section, { color: theme.colors.textPrimary }]}>
            Shipping Address
          </Text>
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
              onChangeText={setCity}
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
              onChangeText={setState}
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
            onChangeText={setPostalCode}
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
        {isApiEnabled && !hasTestItems && !payOnline ? (
          <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
            Knock Shop saves an unpaid order. Track payment confirmation in My Orders.
          </Text>
        ) : null}
        <Button
          title={payOnline ? 'Review payment' : createOrderMutation.isPending ? 'Creating order…' : 'Create order'}
          icon="shopping-bag"
          disabled={hasTestItems || createOrderMutation.isPending || preparingPayment}
          onPress={handlePlaceOrder}
        />
        {(createOrderMutation.isPending || preparingPayment) && (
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
