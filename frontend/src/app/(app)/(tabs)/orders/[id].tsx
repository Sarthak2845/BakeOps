import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { CancelOrderModal } from '@/components/cancel-order-modal';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/error-state';
import { Screen } from '@/components/ui/screen';
import { AppText } from '@/components/ui/text';
import { useToast } from '@/components/ui/toast';
import { Colors, Spacing, themedStyles } from '@/constants/theme';
import { ordersApi } from '@/lib/api';
import { UserFacingError } from '@/lib/errors';
import { useAuth } from '@/lib/auth-context';
import { formatDate, formatMoney } from '@/lib/format';
import { copyToClipboard, openUrl, openWhatsApp } from '@/lib/links';
import { useGenerateInvoice, useOrder, useUpdateOrderStatus } from '@/lib/queries';
import type { OrderStatus } from '@/lib/types';
import { useTheme } from '@/lib/theme-context';

const PIPELINE: OrderStatus[] = ['INQUIRY', 'CONFIRMED', 'IN_PROGRESS', 'READY', 'DELIVERED'];
const PIPELINE_LABEL: Record<OrderStatus, string> = {
  INQUIRY: 'Inquiry',
  CONFIRMED: 'Confirmed',
  IN_PROGRESS: 'Baking',
  READY: 'Ready',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

export default function OrderDetailScreen() {
  useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: order, isError, isFetching, error, refetch } = useOrder(id);
  const updateStatus = useUpdateOrderStatus();
  const generateInvoice = useGenerateInvoice();
  const [busy, setBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const toast = useToast();
  const { business } = useAuth();

  // After Create order this screen replaces the form, so there may be nothing
  // under it in the Orders stack. Fall back to the list rather than a dead end.
  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace('/orders');
  }

  if (!order) {
    // Keep the header and a way back in every state without an order. A spinner
    // alone hung here forever whenever the query wasn't fetching (no id yet, or
    // paused offline): the page looked blank and couldn't be left.
    const reason = !id
      ? new UserFacingError('This order link is incomplete. Go back and open the order again.')
      : isError
        ? error
        : new UserFacingError('The order didn’t load. Check your internet connection and try again.');
    return (
      <Screen>
        <View style={styles.headerRow}>
          <Pressable onPress={goBack} style={styles.backButton} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={20} color={Colors.text} />
          </Pressable>
          <AppText variant="h2">Order</AppText>
        </View>
        {isFetching ? (
          <View style={styles.loading}>
            <ActivityIndicator color={Colors.brand} />
          </View>
        ) : (
          <ErrorState error={reason} title="Couldn’t load this order" onRetry={id ? () => refetch() : undefined} />
        )}
      </Screen>
    );
  }

  const currentIndex = PIPELINE.indexOf(order.status);
  const nextStatus = order.status === 'CANCELLED' ? null : PIPELINE[currentIndex + 1];
  const canCancel = order.status !== 'DELIVERED' && order.status !== 'CANCELLED';
  const canEdit = canCancel;
  const trackingUrl = business ? ordersApi.trackingUrl(business.slug, order.id) : null;

  function sendTrackingLink() {
    if (!trackingUrl) return;
    const first = order!.customer.name.trim().split(/\s+/)[0];
    openWhatsApp(
      order!.customer.phone,
      `Hi ${first}! Track your order from ${business?.name ?? 'us'} here: ${trackingUrl}`
    ).catch((e) => toast.fromError(e));
  }

  function copyTrackingLink() {
    if (!trackingUrl) return;
    copyToClipboard(trackingUrl)
      .then(() => toast.success('Tracking link copied'))
      .catch((e) => toast.fromError(e));
  }

  async function advance(status: OrderStatus) {
    setBusy(true);
    try {
      await updateStatus.mutateAsync({ id: order!.id, status });
    } catch (err) {
      toast.fromError(err, 'Couldn’t update the order');
    } finally {
      setBusy(false);
    }
  }

  async function cancelOrder(reason: string | null) {
    setBusy(true);
    try {
      await updateStatus.mutateAsync({ id: order!.id, status: 'CANCELLED', cancellationReason: reason });
      setCancelOpen(false);
      toast.success('Order cancelled');
    } catch (err) {
      toast.fromError(err, 'Couldn’t cancel the order');
    } finally {
      setBusy(false);
    }
  }

  async function onGenerateInvoice() {
    setBusy(true);
    try {
      const { invoice } = await generateInvoice.mutateAsync(order!.id);
      router.push(`/receipt/${invoice.id}`);
    } catch (err) {
      toast.fromError(err, 'Couldn’t generate the invoice');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <View style={styles.headerRow}>
        <Pressable onPress={goBack} style={styles.backButton} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={20} color={Colors.text} />
        </Pressable>
        <View style={styles.headerTitle}>
          <AppText variant="eyebrow">Order</AppText>
          <AppText variant="h2" numberOfLines={1}>
            {order.customer.name}
          </AppText>
        </View>
        {canEdit ? (
          <Pressable
            onPress={() => router.push(`/orders/${order.id}/edit`)}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel="Edit order">
            <Ionicons name="pencil" size={18} color={Colors.brand} />
          </Pressable>
        ) : null}
      </View>

      <Card style={styles.contactCard}>
        <View>
          <AppText variant="bodyBold">{order.customer.phone}</AppText>
          {order.occasionTag ? (
            <AppText variant="small" color={Colors.textMuted}>
              {order.occasionTag}
            </AppText>
          ) : null}
        </View>
        <View style={styles.contactActions}>
          <Pressable
            style={styles.iconButton}
            onPress={() => router.push(`/customers/${order.customerId}`)}
            accessibilityRole="button"
            accessibilityLabel={`Edit ${order.customer.name}`}>
            <Ionicons name="create-outline" size={18} color={Colors.text} />
          </Pressable>
          <Pressable style={styles.iconButton} onPress={() => openWhatsApp(order.customer.phone, `Hi ${order.customer.name}!`).catch((e) => toast.fromError(e))}>
            <Ionicons name="logo-whatsapp" size={18} color={Colors.success} />
          </Pressable>
          <Pressable style={styles.iconButton} onPress={() => openUrl(`tel:${order.customer.phone}`).catch((e) => toast.fromError(e))}>
            <Ionicons name="call" size={18} color={Colors.brand} />
          </Pressable>
        </View>
      </Card>

      {order.status === 'CANCELLED' ? (
        <Card tone="muted" style={styles.cancelledCard}>
          <AppText variant="bodyBold">This order was cancelled.</AppText>
          {order.cancellationReason ? (
            <AppText variant="body" color={Colors.textMuted}>
              Reason: {order.cancellationReason}
            </AppText>
          ) : null}
        </Card>
      ) : (
        <View style={styles.pipeline}>
          {PIPELINE.map((status, index) => (
            <View key={status} style={styles.pipelineStep}>
              <View style={[styles.pipelineDot, index <= currentIndex && styles.pipelineDotActive]} />
              <AppText variant="small" color={index <= currentIndex ? Colors.brand : Colors.textMuted}>
                {PIPELINE_LABEL[status]}
              </AppText>
            </View>
          ))}
        </View>
      )}

      <Card style={styles.itemsCard}>
        <AppText variant="bodyMedium">Items</AppText>
        {order.items.map((item) => (
          <View key={item.id} style={styles.itemRow}>
            <AppText variant="body" style={{ flex: 1 }}>
              {item.description} ×{item.quantity}
            </AppText>
            <AppText variant="bodyBold">{formatMoney(item.lineTotal)}</AppText>
          </View>
        ))}
        <View style={styles.divider} />
        <View style={styles.itemRow}>
          <AppText variant="small" color={Colors.textMuted}>
            Total
          </AppText>
          <AppText variant="bodyBold">{formatMoney(order.totalAmount)}</AppText>
        </View>
        <View style={styles.itemRow}>
          <AppText variant="small" color={Colors.textMuted}>
            Advance paid
          </AppText>
          <AppText variant="body">{formatMoney(order.advancePaid)}</AppText>
        </View>
        <View style={styles.itemRow}>
          <AppText variant="bodyBold">Balance due</AppText>
          <AppText variant="bodyBold" color={Colors.brand}>
            {formatMoney(order.balanceDue)}
          </AppText>
        </View>
      </Card>

      {order.deliveryDate ? (
        <AppText variant="small" color={Colors.textMuted}>
          Delivery: {formatDate(order.deliveryDate, { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })}
        </AppText>
      ) : null}

      {order.notes ? (
        <Card tone="muted" style={styles.notesCard}>
          <AppText variant="small" color={Colors.textMuted}>
            Notes
          </AppText>
          <AppText variant="body">{order.notes}</AppText>
        </Card>
      ) : null}

      <View style={styles.actions}>
        {nextStatus ? <Button label={`Mark as ${PIPELINE_LABEL[nextStatus]}`} onPress={() => advance(nextStatus)} loading={busy} /> : null}

        {trackingUrl && order.status !== 'CANCELLED' ? (
          <View style={styles.shareRow}>
            <View style={styles.shareButton}>
              <Button label="Send tracking link" variant="success" onPress={sendTrackingLink} />
            </View>
            <Pressable style={styles.copyButton} onPress={copyTrackingLink} accessibilityLabel="Copy tracking link">
              <Ionicons name="copy-outline" size={18} color={Colors.brand} />
            </Pressable>
          </View>
        ) : null}

        {order.invoice ? (
          <Button label="View receipt" variant="outline" onPress={() => router.push(`/receipt/${order.invoice!.id}`)} />
        ) : (
          <Button label="Generate invoice" variant="outline" onPress={onGenerateInvoice} loading={busy} />
        )}

        {canCancel ? (
          <Button label="Cancel order" variant="ghost" onPress={() => setCancelOpen(true)} disabled={busy} />
        ) : null}
      </View>

      <CancelOrderModal visible={cancelOpen} onClose={() => setCancelOpen(false)} onConfirm={cancelOrder} busy={busy} />
    </Screen>
  );
}

const styles = themedStyles(() => ({
  loading: {
    paddingVertical: Spacing.six,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelledCard: {
    gap: 4,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    marginTop: Spacing.two,
  },
  headerTitle: {
    flex: 1,
  },
  notesCard: {
    gap: 2,
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  contactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  contactActions: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.backgroundMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pipeline: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  pipelineStep: {
    alignItems: 'center',
    gap: 4,
    flex: 1,
  },
  pipelineDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: Colors.backgroundMuted,
  },
  pipelineDotActive: {
    backgroundColor: Colors.brand,
  },
  itemsCard: {
    gap: Spacing.one + 2,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: Colors.border,
    marginVertical: 2,
  },
  actions: {
    gap: Spacing.two,
  },
  shareRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  shareButton: {
    flex: 1,
  },
  copyButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: Colors.backgroundMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
