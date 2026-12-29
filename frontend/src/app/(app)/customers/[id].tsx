import { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { FormError } from '@/components/ui/form-error';
import { Screen } from '@/components/ui/screen';
import { AppText } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { useToast } from '@/components/ui/toast';
import { Colors, Spacing, themedStyles } from '@/constants/theme';
import { getErrorMessage, getFieldErrors, type FieldErrors } from '@/lib/errors';
import { useCustomer, useUpdateCustomer } from '@/lib/queries';
import type { Customer } from '@/lib/types';
import { hasErrors, validateLength, validatePhone } from '@/lib/validators';
import { useTheme } from '@/lib/theme-context';

/** Edit a customer's name, phone, address and notes. Their orders follow. */
export default function EditCustomerScreen() {
  useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: customer, isLoading, isError, error, refetch, isRefetching } = useCustomer(id);

  if (isError && !customer) {
    return (
      <Screen>
        <Header />
        <ErrorState error={error} title="Couldn’t load this customer" onRetry={() => refetch()} retrying={isRefetching} />
      </Screen>
    );
  }

  if (isLoading || !customer) {
    return (
      <Screen scroll={false} contentContainerStyle={styles.centerFill}>
        <ActivityIndicator color={Colors.brand} />
      </Screen>
    );
  }

  return <EditCustomerForm key={customer.id} customer={customer} />;
}

function Header() {
  return (
    <View style={styles.headerRow}>
      <Pressable onPress={() => router.back()} style={styles.backButton} accessibilityLabel="Back">
        <Ionicons name="chevron-back" size={20} color={Colors.text} />
      </Pressable>
      <AppText variant="h2">Edit customer</AppText>
    </View>
  );
}

function EditCustomerForm({ customer }: { customer: Customer }) {
  const toast = useToast();
  const updateCustomer = useUpdateCustomer();
  const [name, setName] = useState(customer.name);
  const [phone, setPhone] = useState(customer.phone);
  const [address, setAddress] = useState(customer.address ?? '');
  const [notes, setNotes] = useState(customer.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  function clearError(field: string) {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function validate(): FieldErrors {
    const next: FieldErrors = {};
    const set = (key: string, message: string | null) => {
      if (message) next[key] = message;
    };
    set('name', name.trim() ? validateLength(name, 'Name', { max: 120 }) : 'Customer name is required');
    set('phone', validatePhone(phone));
    set('address', validateLength(address, 'Address', { max: 300 }));
    set('notes', validateLength(notes, 'Notes', { max: 1000 }));
    return next;
  }

  async function onSave() {
    const next = validate();
    setErrors(next);
    setFormError(hasErrors(next) ? 'Please fix the highlighted fields.' : null);
    if (hasErrors(next)) return;

    setSaving(true);
    try {
      await updateCustomer.mutateAsync({
        id: customer.id,
        input: { name: name.trim(), phone: phone.trim(), address: address.trim(), notes: notes.trim() },
      });
      toast.success('Customer updated');
      router.back();
    } catch (err) {
      setErrors((prev) => ({ ...prev, ...getFieldErrors(err) }));
      setFormError(getErrorMessage(err, 'Could not save the customer. Please try again.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen edges={['top', 'bottom']} keyboardShouldPersistTaps="handled">
      <Header />

      <TextField
        label="Name"
        value={name}
        onChangeText={(t) => {
          setName(t);
          clearError('name');
        }}
        error={errors.name}
        maxLength={120}
      />
      <TextField
        label="Phone"
        value={phone}
        onChangeText={(t) => {
          setPhone(t);
          clearError('phone');
        }}
        keyboardType="phone-pad"
        error={errors.phone}
      />
      <TextField
        label="Address"
        placeholder="Optional"
        value={address}
        onChangeText={(t) => {
          setAddress(t);
          clearError('address');
        }}
        error={errors.address}
        maxLength={300}
      />
      <TextField
        label="Notes"
        placeholder="Optional"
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

      <FormError message={formError} />
      <Button label="Save changes" onPress={onSave} loading={saving} />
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
  notesInput: {
    minHeight: 80,
    textAlignVertical: 'top',
  },
}));
