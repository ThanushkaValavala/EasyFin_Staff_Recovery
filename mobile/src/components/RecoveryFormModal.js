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
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import DateCalendar from './DateCalendar';
import {
  formatShortDate,
  getTodayISTKey,
  shouldShowVisitsMetField,
  validateRecoveryForm,
} from '../utils/recoveryForm';
import { useKeyboardInset, scrollInputIntoView } from '../utils/keyboardInset';

export default function RecoveryFormModal({
  visible,
  draft,
  onChangeDraft,
  onSubmit,
  onClose,
}) {
  const [errors, setErrors] = useState({});
  const [calendarOpen, setCalendarOpen] = useState(false);
  const keyboardHeight = useKeyboardInset();
  const scrollViewRef = useRef(null);
  const scrollYRef = useRef(0);
  const focusedInputRef = useRef(null);
  const visitsCountInputRef = useRef(null);
  const visitsMetCountInputRef = useRef(null);
  const amountCollectedInputRef = useRef(null);
  const promisedAmountInputRef = useRef(null);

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
      setCalendarOpen(false);
    } else {
      focusedInputRef.current = null;
      scrollYRef.current = 0;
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
    const next = { ...draft, [field]: value };
    if (field === 'visitsCount' && !shouldShowVisitsMetField(value)) {
      next.visitsMetCount = '';
    }
    onChangeDraft(next);
    if (errors[field] || (field === 'visitsCount' && errors.visitsMetCount)) {
      setErrors((prev) => {
        const copy = { ...prev };
        delete copy[field];
        if (field === 'visitsCount') delete copy.visitsMetCount;
        return copy;
      });
    }
  };

  const handleSubmit = () => {
    const res = validateRecoveryForm(draft, { todayKey: getTodayISTKey() });
    if (!res.valid) {
      setErrors(res.errors);
      return;
    }
    setErrors({});
    onSubmit(res.value);
  };

  const showMetField = shouldShowVisitsMetField(draft.visitsCount);
  const formattedNextDate = draft.nextVisitDate ? formatShortDate(draft.nextVisitDate) : '';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (calendarOpen) {
          setCalendarOpen(false);
        } else {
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
              {/* 1. Number of visits for the customer */}
              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Number of visits for the customer *</Text>
                <TextInput
                  ref={visitsCountInputRef}
                  style={[styles.input, errors.visitsCount && styles.inputError]}
                  value={draft.visitsCount}
                  onChangeText={(t) => updateField('visitsCount', t.replace(/[^0-9]/g, ''))}
                  onFocus={() => handleInputFocus(visitsCountInputRef)}
                  onBlur={() => handleInputBlur(visitsCountInputRef)}
                  placeholder="0 to 99"
                  placeholderTextColor="#94A3B8"
                  keyboardType="number-pad"
                  maxLength={3}
                />
                {errors.visitsCount ? (
                  <Text style={styles.errorText}>{errors.visitsCount}</Text>
                ) : null}
              </View>

              {/* 1a. Number of visits when the customer was met (only if Q1 > 0) */}
              {showMetField ? (
                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Number of visits when the customer was met *</Text>
                  <TextInput
                    ref={visitsMetCountInputRef}
                    style={[styles.input, errors.visitsMetCount && styles.inputError]}
                    value={draft.visitsMetCount}
                    onChangeText={(t) => updateField('visitsMetCount', t.replace(/[^0-9]/g, ''))}
                    onFocus={() => handleInputFocus(visitsMetCountInputRef)}
                    onBlur={() => handleInputBlur(visitsMetCountInputRef)}
                    placeholder={`0 to ${draft.visitsCount}`}
                    placeholderTextColor="#94A3B8"
                    keyboardType="number-pad"
                    maxLength={3}
                  />
                  {errors.visitsMetCount ? (
                    <Text style={styles.errorText}>{errors.visitsMetCount}</Text>
                  ) : null}
                </View>
              ) : null}

              {/* 2. Amount collected (Rs) */}
              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Amount collected (Rs) *</Text>
                <TextInput
                  ref={amountCollectedInputRef}
                  style={[styles.input, errors.amountCollected && styles.inputError]}
                  value={draft.amountCollected}
                  onChangeText={(t) => updateField('amountCollected', t)}
                  onFocus={() => handleInputFocus(amountCollectedInputRef)}
                  onBlur={() => handleInputBlur(amountCollectedInputRef)}
                  placeholder="e.g. 500"
                  placeholderTextColor="#94A3B8"
                  keyboardType="decimal-pad"
                />
                {errors.amountCollected ? (
                  <Text style={styles.errorText}>{errors.amountCollected}</Text>
                ) : null}
              </View>

              {/* 3. Next day to visit */}
              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Next day to visit *</Text>
                <TouchableOpacity
                  style={[styles.dateField, errors.nextVisitDate && styles.inputError]}
                  onPress={() => setCalendarOpen(true)}
                  activeOpacity={0.75}
                >
                  <Ionicons
                    name="calendar-outline"
                    size={18}
                    color={formattedNextDate ? '#2563EB' : '#64748B'}
                    style={{ marginRight: 8 }}
                  />
                  <Text style={formattedNextDate ? styles.dateValueText : styles.datePlaceholder}>
                    {formattedNextDate || 'Tap to pick date'}
                  </Text>
                  <Ionicons name="chevron-down" size={16} color="#94A3B8" />
                </TouchableOpacity>
                {errors.nextVisitDate ? (
                  <Text style={styles.errorText}>{errors.nextVisitDate}</Text>
                ) : null}
              </View>

              {/* 4. Promised amount (Rs) */}
              <View style={styles.fieldGroup}>
                <Text style={styles.label}>How much did the customer promise to pay (Rs)? *</Text>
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
                />
                {errors.promisedAmount ? (
                  <Text style={styles.errorText}>{errors.promisedAmount}</Text>
                ) : null}
              </View>

              {/* 5. Address not found? */}
              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Address not found? *</Text>
                <View style={styles.toggleRow}>
                  <TouchableOpacity
                    style={[
                      styles.toggleBtn,
                      draft.addressNotFound === true && styles.toggleBtnSelected,
                    ]}
                    onPress={() => updateField('addressNotFound', true)}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.toggleText,
                        draft.addressNotFound === true && styles.toggleTextSelected,
                      ]}
                    >
                      Yes
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.toggleBtn,
                      draft.addressNotFound === false && styles.toggleBtnSelected,
                    ]}
                    onPress={() => updateField('addressNotFound', false)}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.toggleText,
                        draft.addressNotFound === false && styles.toggleTextSelected,
                      ]}
                    >
                      No
                    </Text>
                  </TouchableOpacity>
                </View>
                {errors.addressNotFound ? (
                  <Text style={styles.errorText}>{errors.addressNotFound}</Text>
                ) : null}
              </View>

              <TouchableOpacity
                style={styles.submitBtn}
                onPress={handleSubmit}
                activeOpacity={0.85}
              >
                <Ionicons name="checkmark-circle-outline" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
                <Text style={styles.submitBtnText}>Submit form</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>

        {/* Calendar overlay rendered inside the same Modal to avoid nested-Modal issues */}
        <DateCalendar
          visible={calendarOpen}
          selectedDate={draft.nextVisitDate}
          onSelect={(dateKey) => {
            updateField('nextVisitDate', dateKey);
            setCalendarOpen(false);
          }}
          onClose={() => setCalendarOpen(false)}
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
