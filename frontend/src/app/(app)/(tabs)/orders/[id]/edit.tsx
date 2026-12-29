import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { DeliveryPicker, deliveryToDate, type Delivery } from '@/components/delivery-picker';
import { OrderItemsEditor, newItemKey, type OrderItemDraft } from '@/components/order-items-editor';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/error-state';
import { FormError } from '@/components/ui/form-error';
import { Screen } from '@/components/ui/screen';
import { AppText } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { useToast } from '@/components/ui/toast';
import { Colors, Radii, Spacing, themedStyles } from '@/constants/theme';
import { getErrorMessage, getFieldErrors, type FieldErrors } from '@/lib/errors';
import { formatMoney } from '@/lib/format';
import { useOrder, useUpdateOrder } from '@/lib/queries';
import type { Order } from '@/lib/types';
import { MAX_MONEY, hasErrors, validateLength, validateMoney, validateQuantity } from '@/lib/validators';
import { useTheme } from '@/lib/theme-context';

const OCCASIONS = ['Birthday', 'Anniversary', 'Wedding', 'Baby shower', 'Festival'];

/** The stored delivery moment back as the picker's value: midnight means "any time". */
function toDelivery(iso: string | null): Delivery | null {
  if (!iso) return null;
  const d = new Date(iso);
  const anyTime = d.getHours() === 0 && d.getMinutes() === 0;
  return { date: new Date(d.getFullYear(), d.getMonth(), d.getDate()), hour: anyTime ? null : d.getHours() };
}

function numberText(value: string): string {
  return String(Number(value));
}

export default function EditOrderScreen() {
  useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: order, isLoading, isError, error, refetch, isRefetching } = useOrder(id);

  if (isError && !order) {
    return (
      <Screen>
        <Header />
        <ErrorState error={error} title="Couldn’t load this order" onRetry={() => refetch()} retrying={isRefetching} />
      </Screen>
    );
  }

  if (isLoading || !order) {
    return (
      <Screen scroll={false} contentContainerStyle={styles.centerFill}>
        <ActivityIndicator color={Colors.brand} />
      </Screen>
    );
  }

  if (order.status === 'DELIVERED' || order.status === 'CANCELLED') {
    return (
      <Screen>
        <Header />
        <Card tone="muted">
          <AppText variant="bodyBold">This order is {order.status === 'DELIVERED' ? 'delivered' : 'cancelled'} and can’t be edited.</AppText>
        </Card>
      </Screen>
    );
  }

  // Keyed by order so the form starts again from the saved order if it changes underneath.
  return <EditOrderForm key={order.id} order={order} />;
}

function Header() {
  return (
    <View style={styles.headerRow}>
      <Pressable onPress={() => router.back()} style={styles.backButton} accessibilityLabel="Back">
        <Ionicons name="chevron-back" size={20} color={Colors.text} />
      </Pressable>
      <AppText variant="h2">Edit order</AppText>
    </View>
  );
}

function EditOrderForm({ order }: { order: Order }) {
  const toast = useToast();
  const updateOrder = useUpdateOrder();

  const [items, setItems] = useState<OrderItemDraft[]>(() =>
    order.items.map((i) => ({
      key: newItemKey(),
      description: i.description,
      quantity: numberText(i.quantity),
      unitPrice: numberText(i.unitPrice),
    }))
  );
  const [delivery, setDelivery] = useState<Delivery | null>(() => toDelivery(order.deliveryDate));
  const [occasionTag, setOccasionTag] = useState(order.occasionTag ?? '');
  const [advancePaid, setAdvancePaid] = useState(Number(order.advancePaid) > 0 ? numberText(order.advancePaid) : '');
  const [notes, setNotes] = useState(order.notes ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  const total = useMemo(
    () => items.reduce((sum, i) => sum + (parseFloat(i.quantity) || 0) * (parseFloat(i.unitPrice) || 0), 0),
    [items]
  );

  function clearError(...fields: string[]) {
    setErrors((prev) => {
      if (!fields.some((f) => prev[f])) return prev;
      const next = { ...prev };
      for (const f of fields) delete next[f];
      return next;
    });
  }

  function clearItemErrors(fields?: string[]) {
    if (fields) clearError(...fields);
    else setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !k.startsWith('items'))));
  }

  function validate(): FieldErrors {
    const next: FieldErrors = {};
    const set = (key: string, message: string | null) => {
      if (message) next[key] = message;
    };

    if (items.length === 0) next.items = 'Add at least one item to the order.';
    items.forEach((item, index) => {
      set(`items.${index}.description`, item.description.trim() ? validateLength(item.description, 'Name', { max: 200 }) : 'Item name is required');
      set(`items.${index}.quantity`, validateQuantity(item.quantity));
      set(`items.${index}.unitPrice`, validateMoney(item.unitPrice, 'Price', { required: true }));
    });
    if (!next.items && total > MAX_MONEY) next.items = 'Order total is too large.';

    set('occasionTag', validateLength(occasionTag, 'Occasion tag', { max: 60 }));
    set('notes', validateLength(notes, 'Notes', { max: 1000 }));
    set('advancePaid', validateMoney(advancePaid, 'Advance'));
    if (!next.advancePaid && parseFloat(advancePaid) > total && items.length > 0) {
      next.advancePaid = 'Advance is more than the order total';
    }
    return next;
  }

  async function onSave() {
    const next = validate();
    setErrors(next);
    setFormError(hasErrors(next) ? 'Please fix the highlighted fields.' : null);
    if (hasErrors(next)) return;

    setSubmitting(true);
    try {
      await updateOrder.mutateAsync({
        id: order.id,
        input: {
          items: items.map((i) => ({
            description: i.description.trim(),
            quantity: parseFloat(i.quantity),
            unitPrice: parseFloat(i.unitPrice),
          })),
          deliveryDate: delivery ? deliveryToDate(delivery).toISOString() : null,
          occasionTag: occasionTag.trim() || null,
          advancePaid: advancePaid.trim() ? parseFloat(advancePaid.trim()) : 0,
          notes: notes.trim() || null,
        },
      });
      toast.success('Order updated');
      router.back();
    } catch (err) {
      setErrors((prev) => ({ ...prev, ...getFieldErrors(err) }));
      setFormError(getErrorMessage(err, 'Could not save the order. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Screen edges={['top', 'bottom']} keyboardShouldPersistTaps="handled">
      <Header />

      <Card style={styles.customerCard}>
        <AppText variant="eyebrow">Customer</AppText>
        <AppText variant="bodyBold">{order.customer.name}</AppText>
        <AppText variant="small" color={Colors.textMuted}>
          The customer can’t be changed on an existing order.
        </AppText>
      </Card>

      {order.invoice ? (
        <Card tone="muted" style={styles.invoiceNote}>
          <Ionicons name="information-circle-outline" size={18} color={Colors.brand} />
          <AppText variant="small" style={styles.flex}>
            This order has invoice {order.invoice.invoiceNumber}. The receipt and its PDF will show your changes, and payments already
            recorded still count towards the balance.
          </AppText>
        </Card>
      ) : null}

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <AppText variant="bodyMedium">Items</AppText>
          {items.length > 0 ? (
            <AppText variant="small" color={Colors.textMuted}>
              {items.length} item{items.length === 1 ? '' : 's'}
            </AppText>
          ) : null}
        </View>
        <OrderItemsEditor
          items={items}
          onChange={setItems}
          errors={errors}
          onClearErrors={clearItemErrors}
          onFieldError={(field, message) => setErrors((prev) => ({ ...prev, [field]: message }))}
        />
      </View>

      <View style={styles.section}>
        <AppText variant="bodyMedium">Delivery</AppText>
        <DeliveryPicker value={delivery} onChange={setDelivery} />
      </View>

      <View style={styles.section}>
        <AppText variant="bodyMedium">Occasion</AppText>
        <View style={styles.chipRow}>
          {OCCASIONS.map((o) => {
            const active = occasionTag.trim().toLowerCase() === o.toLowerCase();
            return (
              <Pressable
                key={o}
                onPress={() => {
                  setOccasionTag(active ? '' : o);
                  clearError('occasionTag');
                }}
                style={[styles.chip, active && styles.chipActive]}>
                <AppText variant="bodyBold" color={active ? Colors.white : Colors.text}>
                  {o}
                </AppText>
              </Pressable>
            );
          })}
        </View>
        <TextField
          placeholder="Or type your own (optional)"
          value={occasionTag}
          onChangeText={(t) => {
            setOccasionTag(t);
            clearError('occasionTag');
          }}
          error={errors.occasionTag}
        />
      </View>

      <View style={styles.section}>
        <AppText variant="bodyMedium">Notes</AppText>
        <TextField
          placeholder="Message on the cake, allergies… (optional)"
          value={notes}
          onChangeText={(t) => {
            setNotes(t);
            clearError('notes');
          }}
          multiline
          maxLength={1000}
          error={errors.notes}
          style={styles.notesInput}
        />
      </View>

      <Card style={styles.summary}>
        <View style={styles.summaryRow}>
          <AppText variant="body" color={Colors.textMuted}>
            Total
          </AppText>
          <AppText variant="h2">{formatMoney(total)}</AppText>
        </View>
        <View style={styles.summaryRow}>
          <AppText variant="body" color={Colors.textMuted}>
            Advance received
          </AppText>
          <View style={styles.advanceField}>
            <TextField
              placeholder="₹0"
              value={advancePaid}
              onChangeText={(t) => {
                setAdvancePaid(t);
                clearError('advancePaid');
              }}
              keyboardType="numeric"
              error={errors.advancePaid}
              style={styles.advanceInput}
            />
          </View>
        </View>
        {/* With an invoice, later payments also count; the server works out that balance. */}
        {order.invoice ? null : (
          <>
            <View style={styles.divider} />
            <View style={styles.summaryRow}>
              <AppText variant="bodyBold">Balance due</AppText>
              <AppText variant="h2" color={Colors.brand}>
                {formatMoney(Math.max(0, total - (parseFloat(advancePaid) || 0)))}
              </AppText>
            </View>
          </>
        )}
      </Card>

      <FormError message={formError} />
      <Button label="Save changes" onPress={onSave} loading={submitting} />
    </Screen>
  );
}

const styles = themedStyles(() => ({
  centerFill: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    marginTop: Spacing.two,
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  customerCard: {
    gap: 2,
  },
  invoiceNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.two,
  },
  flex: {
    flex: 1,
  },
  section: {
    gap: Spacing.two,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.one + 2,
  },
  chip: {
    paddingVertical: Spacing.two - 2,
    paddingHorizontal: Spacing.three,
    borderRadius: Radii.pill,
    borderWidth: 1.5,
    borderColor: Colors.border,
    backgroundColor: Colors.card,
  },
  chipActive: {
    backgroundColor: Colors.brand,
    borderColor: Colors.brand,
  },
  notesInput: {
    minHeight: 80,
    textAlignVertical: 'top',
  },
  summary: {
    gap: Spacing.two + 2,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.three,
  },
  advanceField: {
    width: 140,
  },
  advanceInput: {
    textAlign: 'right',
    backgroundColor: Colors.backgroundMuted,
    paddingVertical: Spacing.two,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: Colors.border,
  },
}));
