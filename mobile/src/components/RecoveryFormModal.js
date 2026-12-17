import { useEffect, useRef, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import DateCalendar from './DateCalendar';
import {
  formatShortDate,
  getTodayISTKey,
  validateRecoveryForm,
} from '../utils/recoveryForm';
import { useKeyboardInset, scrollInputIntoView } from '../utils/keyboardInset';

export default function RecoveryFormModal({
  visible,
  draft,
  onChangeDraft,
  onSubmit,
  onClose,
  visitStats = null,
  visitStatsLoading = false,
  submitting = false,
}) {
  const [errors, setErrors] = useState({});
  const [activeCalendar, setActiveCalendar] = useState(null); // null | 'promisedPaymentDate' | 'followUpDate'
  const [localSubmitting, setLocalSubmitting] = useState(false);
  const keyboardHeight = useKeyboardInset();
  const scrollViewRef = useRef(null);
  const scrollYRef = useRef(0);
  const focusedInputRef = useRef(null);
  const amountPaidInputRef = useRef(null);
  const promisedAmountInputRef = useRef(null);
  const lastAutoFilledAmountRef = useRef('');

  const isBusy = Boolean(submitting || localSubmitting);

  const scrollFocusedIntoView = (kbHeight, inputRef) => {
    if (!inputRef || kbHeight <= 0) return;
    requestAnimationFrame(() => {
      scrollInputIntoView(scrollViewRef, inputRef, kbHeight, 24, {
        scrollY: scrollYRef.current,
      });
    });
  };

  useEffect(() => {
    if (visible) {
      setErrors({});
      setActiveCalendar(null);
      setLocalSubmitting(false);
    } else {
      focusedInputRef.current = null;
      scrollYRef.current = 0;
      lastAutoFilledAmountRef.current = '';
      setLocalSubmitting(false);
    }
  }, [visible]);

  useEffect(() => {
    if (visible && keyboardHeight > 0 && focusedInputRef.current) {
      scrollFocusedIntoView(keyboardHeight, focusedInputRef.current);
    }
  }, [keyboardHeight, visible]);

  const handleInputFocus = (inputRef) => {
    focusedInputRef.current = inputRef;
    if (keyboardHeight > 0) {
      scrollFocusedIntoView(keyboardHeight, inputRef);
    }
  };

  const handleInputBlur = (inputRef) => {
    if (focusedInputRef.current === inputRef) {
      focusedInputRef.current = null;
    }
  };

  const updateField = (field, value) => {
    if (field === 'amountPaid' && value !== lastAutoFilledAmountRef.current) {
      lastAutoFilledAmountRef.current = '';
    }
    const next = { ...draft, [field]: value };
    onChangeDraft(next);
    if (errors[field]) {
      setErrors((prev) => {
        const copy = { ...prev };
        delete copy[field];
        return copy;
      });
    }
  };

  const handleSelectDidPay = (val) => {
    if (draft.didPay === val) return;
    lastAutoFilledAmountRef.current = '';
    const next = {
      didPay: val,
      paymentType: null,
      amountPaid: '',
      promisedPaymentDate: '',
      promisedAmount: '',
      followUpMentioned: null,
      followUpDate: '',
    };
    onChangeDraft(next);
    setActiveCalendar(null);
    setErrors({});
  };

  const handleSelectPaymentType = (type) => {
    if (draft.paymentType === type) return;
    const rawOutstanding = visitStats?.outstandingAmount;
    const hasPositiveOutstanding =
      typeof rawOutstanding === 'number' &&
      Number.isFinite(rawOutstanding) &&
      rawOutstanding > 0;
    const autoFillValue = hasPositiveOutstanding ? String(rawOutstanding) : '';

    let nextAmountPaid = draft.amountPaid;
    if (type === 'FULL') {
      if (hasPositiveOutstanding) {
        nextAmountPaid = autoFillValue;
        lastAutoFilledAmountRef.current = autoFillValue;
      } else if (
        lastAutoFilledAmountRef.current &&
        draft.amountPaid === lastAutoFilledAmountRef.current
      ) {
        nextAmountPaid = '';
        lastAutoFilledAmountRef.current = '';
      }
    } else if (type === 'PARTIAL') {
      if (
        lastAutoFilledAmountRef.current &&
        draft.amountPaid === lastAutoFilledAmountRef.current
      ) {
        nextAmountPaid = '';
      }
      lastAutoFilledAmountRef.current = '';
    }

    const next = {
      ...draft,
      paymentType: type,
      amountPaid: nextAmountPaid,
      ...(type === 'FULL'
        ? { promisedPaymentDate: '', promisedAmount: '' }
        : {}),
    };
    onChangeDraft(next);
    setActiveCalendar(null);
    setErrors((prev) => {
      const copy = { ...prev };
      delete copy.paymentType;
      if (type === 'FULL') {
        if (hasPositiveOutstanding) {
          delete copy.amountPaid;
        }
        delete copy.promisedPaymentDate;
        delete copy.promisedAmount;
      }
      return copy;
    });
  };

  const handleSelectFollowUpMentioned = (val) => {
    if (draft.followUpMentioned === val) return;
    const next = {
      ...draft,
      followUpMentioned: val,
      ...(val === false ? { followUpDate: '' } : {}),
    };
    onChangeDraft(next);
    setActiveCalendar(null);
    setErrors((prev) => {
      const copy = { ...prev };
      delete copy.followUpMentioned;
      if (val === false) delete copy.followUpDate;
      return copy;
    });
  };

  const handleSubmit = () => {
    if (isBusy) return;
    const res = validateRecoveryForm(draft, { todayKey: getTodayISTKey() });
    if (!res.valid) {
      setErrors(res.errors);
      return;
    }
    setErrors({});
    setLocalSubmitting(true);
    try {
      onSubmit(res.value);
    } finally {
      setLocalSubmitting(false);
    }
  };

  const calendarSelectedDate =
    activeCalendar === 'promisedPaymentDate'
      ? draft.promisedPaymentDate
      : activeCalendar === 'followUpDate'
      ? draft.followUpDate
      : '';

  const formattedPromisedDate = draft.promisedPaymentDate
    ? formatShortDate(draft.promisedPaymentDate)
    : '';
  const formattedFollowUpDate = draft.followUpDate
    ? formatShortDate(draft.followUpDate)
    : '';

  const timesAssignedText =
    visitStats && visitStats.timesAssigned != null ? String(visitStats.timesAssigned) : 'Not available';
  const timesMetText =
    visitStats && visitStats.timesMet != null ? String(visitStats.timesMet) : 'Not available';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (activeCalendar) {
          setActiveCalendar(null);
        } else if (!isBusy) {
          onClose && onClose();
        }
      }}
    >
      <View style={styles.backdrop}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.keyboardAvoid}
        >
          <View style={styles.sheet}>
            {/* Header */}
            <View style={styles.header}>
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>Recovery Form</Text>
                <Text style={styles.subtitle}>All fields marked * are required</Text>
              </View>
              <TouchableOpacity
                onPress={onClose}
                disabled={isBusy}
                style={styles.closeBtn}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                activeOpacity={0.7}
                accessibilityLabel="Close recovery form"
              >
                <Ionicons name="close" size={22} color="#475569" />
              </TouchableOpacity>
            </View>

            <ScrollView
              ref={scrollViewRef}
              style={styles.scroll}
              contentContainerStyle={[
                styles.scrollContent,
                Platform.OS !== 'ios' &&
                  keyboardHeight > 0 && { paddingBottom: Math.max(24, keyboardHeight) },
              ]}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              onScroll={(e) => {
                scrollYRef.current = e?.nativeEvent?.contentOffset?.y || 0;
              }}
              scrollEventThrottle={16}
              onLayout={() => {
                if (visible && keyboardHeight > 0 && focusedInputRef.current) {
                  scrollFocusedIntoView(keyboardHeight, focusedInputRef.current);
                }
              }}
            >
              {/* Read-only customer visit stats */}
              <View style={styles.statsCard}>
                <View style={styles.statsRow}>
                  <Text style={styles.statsLabel}>Number of times assigned</Text>
                  {visitStatsLoading ? (
                    <ActivityIndicator size="small" color="#2563EB" />
                  ) : (
                    <Text style={styles.statsValue}>{timesAssignedText}</Text>
                  )}
                </View>
                <View style={[styles.statsRow, { marginTop: 8 }]}>
                  <Text style={styles.statsLabel}>Number of times customer met</Text>
                  {visitStatsLoading ? (
                    <ActivityIndicator size="small" color="#2563EB" />
                  ) : (
                    <Text style={styles.statsValue}>{timesMetText}</Text>
                  )}
                </View>
              </View>

              {/* Q1. Did the customer pay the amount? */}
              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Did the customer pay the amount? *</Text>
                <View style={styles.toggleRow}>
                  <TouchableOpacity
                    style={[
                      styles.toggleBtn,
                      draft.didPay === true && styles.toggleBtnSelected,
                    ]}
                    onPress={() => handleSelectDidPay(true)}
                    disabled={isBusy}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.toggleText,
                        draft.didPay === true && styles.toggleTextSelected,
                      ]}
                    >
                      Yes
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.toggleBtn,
                      draft.didPay === false && styles.toggleBtnSelected,
                    ]}
                    onPress={() => handleSelectDidPay(false)}
                    disabled={isBusy}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.toggleText,
                        draft.didPay === false && styles.toggleTextSelected,
                      ]}
                    >
                      No
                    </Text>
                  </TouchableOpacity>
                </View>
                {errors.didPay ? (
                  <Text style={styles.errorText}>{errors.didPay}</Text>
                ) : null}
              </View>

              {/* YES branch */}
              {draft.didPay === true ? (
                <>
                  <View style={styles.fieldGroup}>
                    <Text style={styles.label}>How much did the customer pay? *</Text>
                    <View style={styles.toggleRow}>
                      <TouchableOpacity
                        style={[
                          styles.toggleBtn,
                          draft.paymentType === 'FULL' && styles.toggleBtnSelected,
                        ]}
                        onPress={() => handleSelectPaymentType('FULL')}
                        disabled={isBusy}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={[
                            styles.toggleText,
                            draft.paymentType === 'FULL' && styles.toggleTextSelected,
                          ]}
                        >
                          Full Amount
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.toggleBtn,
                          draft.paymentType === 'PARTIAL' && styles.toggleBtnSelected,
                        ]}
                        onPress={() => handleSelectPaymentType('PARTIAL')}
                        disabled={isBusy}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={[
                            styles.toggleText,
                            draft.paymentType === 'PARTIAL' && styles.toggleTextSelected,
                          ]}
                        >
                          Partial Amount
                        </Text>
                      </TouchableOpacity>
                    </View>
                    {errors.paymentType ? (
                      <Text style={styles.errorText}>{errors.paymentType}</Text>
                    ) : null}
                  </View>

                  {draft.paymentType === 'FULL' || draft.paymentType === 'PARTIAL' ? (
                    <View style={styles.fieldGroup}>
                      <Text style={styles.label}>Amount paid (Rs) *</Text>
                      <TextInput
                        ref={amountPaidInputRef}
                        style={[styles.input, errors.amountPaid && styles.inputError]}
                        value={draft.amountPaid}
                        onChangeText={(t) => updateField('amountPaid', t)}
                        onFocus={() => handleInputFocus(amountPaidInputRef)}
                        onBlur={() => handleInputBlur(amountPaidInputRef)}
                        placeholder="e.g. 500"
                        placeholderTextColor="#94A3B8"
                        keyboardType="decimal-pad"
                        editable={!isBusy}
                      />
                      {errors.amountPaid ? (
                        <Text style={styles.errorText}>{errors.amountPaid}</Text>
                      ) : null}
                    </View>
                  ) : null}

                  {draft.paymentType === 'PARTIAL' ? (
                    <>
                      <View style={styles.fieldGroup}>
                        <Text style={styles.label}>Promised payment date *</Text>
                        <TouchableOpacity
                          style={[styles.dateField, errors.promisedPaymentDate && styles.inputError]}
                          onPress={() => setActiveCalendar('promisedPaymentDate')}
                          disabled={isBusy}
                          activeOpacity={0.75}
                        >
                          <Ionicons
                            name="calendar-outline"
                            size={18}
                            color={formattedPromisedDate ? '#2563EB' : '#64748B'}
                            style={{ marginRight: 8 }}
                          />
                          <Text style={formattedPromisedDate ? styles.dateValueText : styles.datePlaceholder}>
                            {formattedPromisedDate || 'Tap to pick date'}
                          </Text>
                          <Ionicons name="chevron-down" size={16} color="#94A3B8" />
                        </TouchableOpacity>
                        {errors.promisedPaymentDate ? (
                          <Text style={styles.errorText}>{errors.promisedPaymentDate}</Text>
                        ) : null}
                      </View>

                      <View style={styles.fieldGroup}>
                        <Text style={styles.label}>Promised amount (Rs) *</Text>
                        <TextInput
                          ref={promisedAmountInputRef}
                          style={[styles.input, errors.promisedAmount && styles.inputError]}
                          value={draft.promisedAmount}
                          onChangeText={(t) => updateField('promisedAmount', t)}
                          onFocus={() => handleInputFocus(promisedAmountInputRef)}
                          onBlur={() => handleInputBlur(promisedAmountInputRef)}
                          placeholder="e.g. 2000"
                          placeholderTextColor="#94A3B8"
                          keyboardType="decimal-pad"
                          editable={!isBusy}
                        />
                        {errors.promisedAmount ? (
                          <Text style={styles.errorText}>{errors.promisedAmount}</Text>
                        ) : null}
                      </View>
                    </>
                  ) : null}
                </>
              ) : null}

              {/* NO branch */}
              {draft.didPay === false ? (
                <>
                  <View style={styles.fieldGroup}>
                    <Text style={styles.label}>Did the customer mention any follow-up date? *</Text>
                    <View style={styles.toggleRow}>
                      <TouchableOpacity
                        style={[
                          styles.toggleBtn,
                          draft.followUpMentioned === true && styles.toggleBtnSelected,
                        ]}
                        onPress={() => handleSelectFollowUpMentioned(true)}
                        disabled={isBusy}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={[
                            styles.toggleText,
                            draft.followUpMentioned === true && styles.toggleTextSelected,
                          ]}
                        >
                          Yes
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.toggleBtn,
                          draft.followUpMentioned === false && styles.toggleBtnSelected,
                        ]}
                        onPress={() => handleSelectFollowUpMentioned(false)}
                        disabled={isBusy}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={[
                            styles.toggleText,
                            draft.followUpMentioned === false && styles.toggleTextSelected,
                          ]}
                        >
                          No
                        </Text>
                      </TouchableOpacity>
                    </View>
                    {errors.followUpMentioned ? (
                      <Text style={styles.errorText}>{errors.followUpMentioned}</Text>
                    ) : null}
                  </View>

                  {draft.followUpMentioned === true ? (
                    <View style={styles.fieldGroup}>
                      <Text style={styles.label}>Follow-up date *</Text>
                      <TouchableOpacity
                        style={[styles.dateField, errors.followUpDate && styles.inputError]}
                        onPress={() => setActiveCalendar('followUpDate')}
                        disabled={isBusy}
                        activeOpacity={0.75}
                      >
                        <Ionicons
                          name="calendar-outline"
                          size={18}
                          color={formattedFollowUpDate ? '#2563EB' : '#64748B'}
                          style={{ marginRight: 8 }}
                        />
                        <Text style={formattedFollowUpDate ? styles.dateValueText : styles.datePlaceholder}>
                          {formattedFollowUpDate || 'Tap to pick date'}
                        </Text>
                        <Ionicons name="chevron-down" size={16} color="#94A3B8" />
                      </TouchableOpacity>
                      {errors.followUpDate ? (
                        <Text style={styles.errorText}>{errors.followUpDate}</Text>
                      ) : null}
                    </View>
                  ) : null}
                </>
              ) : null}

              <TouchableOpacity
                style={[styles.submitBtn, isBusy && { opacity: 0.6 }]}
                onPress={handleSubmit}
                disabled={isBusy}
                activeOpacity={0.85}
              >
                {isBusy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="checkmark-circle-outline" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
                    <Text style={styles.submitBtnText}>Submit form</Text>
                  </>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>

        {/* Calendar overlay rendered inside the same Modal to avoid nested-Modal issues */}
        <DateCalendar
          visible={Boolean(activeCalendar)}
          selectedDate={calendarSelectedDate}
          onSelect={(dateKey) => {
            if (activeCalendar === 'promisedPaymentDate') {
              updateField('promisedPaymentDate', dateKey);
            } else if (activeCalendar === 'followUpDate') {
              updateField('followUpDate', dateKey);
            }
            setActiveCalendar(null);
          }}
          onClose={() => setActiveCalendar(null)}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  keyboardAvoid: {
    width: '100%',
    maxHeight: '92%',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingTop: 18,
    paddingHorizontal: 20,
    paddingBottom: Platform.OS === 'ios' ? 28 : 20,
    maxHeight: '100%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  subtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    fontWeight: '500',
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    marginTop: 14,
  },
  scrollContent: {
    paddingBottom: 24,
  },
  fieldGroup: {
    marginBottom: 16,
  },
  statsCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  statsLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#475569',
    flex: 1,
  },
  statsValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    fontWeight: '600',
    color: '#0F172A',
  },
  inputError: {
    borderColor: '#DC2626',
    backgroundColor: '#FEF2F2',
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#DC2626',
    marginTop: 5,
  },
  dateField: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  dateValueText: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: '#0F172A',
  },
  datePlaceholder: {
    flex: 1,
    fontSize: 15,
    fontWeight: '500',
    color: '#94A3B8',
  },
  toggleRow: {
    flexDirection: 'row',
    gap: 12,
  },
  toggleBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleBtnSelected: {
    borderColor: '#2563EB',
    backgroundColor: '#EFF6FF',
  },
  toggleText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#475569',
  },
  toggleTextSelected: {
    color: '#1D4ED8',
  },
  submitBtn: {
    marginTop: 8,
    backgroundColor: '#1D4ED8',
    height: 50,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
});
