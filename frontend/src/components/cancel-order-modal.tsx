import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { Colors, MaxContentWidth, Radii, Spacing, themedStyles } from '@/constants/theme';
import { useTheme } from '@/lib/theme-context';

const REASONS = ['Customer cancelled', 'Duplicate order', 'Payment not received', 'Baker unavailable'];
export const MAX_REASON_LENGTH = 200;

/**
 * Confirmation sheet for cancelling an order, with an optional reason: quick
 * picks fill the text field, which stays editable. Confirming with nothing
 * typed cancels without a reason.
 */
export function CancelOrderModal({
  visible,
  onClose,
  onConfirm,
  busy,
}: {
  visible: boolean;
  onClose: () => void;
  onConfirm: (reason: string | null) => void;
  busy?: boolean;
}) {
  useTheme();
  const insets = useSafeAreaInsets();
  const [reason, setReason] = useState('');

  // Start blank each time the sheet opens.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setReason('');
  }

  const close = () => {
    if (!busy) onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Keep the order" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}>
          <View style={styles.handle} />
          <View style={styles.titleBlock}>
            <AppText variant="h2">Cancel this order?</AppText>
            <AppText variant="small" color={Colors.textMuted}>
              Add a reason so you remember why later (optional).
            </AppText>
          </View>

          <View style={styles.chipRow}>
            {REASONS.map((r) => {
              const active = reason.trim() === r;
              return (
                <Pressable
                  key={r}
                  onPress={() => setReason(active ? '' : r)}
                  style={[styles.chip, active && styles.chipActive]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}>
                  <AppText variant="bodyBold" color={active ? Colors.white : Colors.text}>
                    {r}
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          <TextField
            placeholder="Other reason (optional)"
            value={reason}
            onChangeText={setReason}
            maxLength={MAX_REASON_LENGTH}
            multiline
            style={styles.reasonInput}
          />

          <View style={styles.actions}>
            <Button
              label="Cancel order"
              variant="danger"
              onPress={() => onConfirm(reason.trim() || null)}
              loading={busy}
            />
            <Button label="Keep order" variant="ghost" onPress={close} disabled={busy} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = themedStyles(() => ({
  fill: {
    flex: 1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(23, 17, 35, 0.4)',
  },
  sheet: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    backgroundColor: Colors.background,
    borderTopLeftRadius: Radii.xl,
    borderTopRightRadius: Radii.xl,
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
    gap: Spacing.three,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: Colors.outline,
  },
  titleBlock: {
    gap: 4,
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
  reasonInput: {
    minHeight: 64,
    textAlignVertical: 'top',
  },
  actions: {
    gap: Spacing.one,
  },
}));
