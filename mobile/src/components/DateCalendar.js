import { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  buildCalendarGrid,
  formatMonthYearHeading,
  getTodayISTKey,
  isValidDateKey,
  shiftMonth,
} from '../utils/recoveryForm';

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function initialYearMonth(selectedDate, todayKey, allowPastDates = false) {
  const base =
    isValidDateKey(selectedDate) && (allowPastDates || selectedDate >= todayKey)
      ? selectedDate
      : todayKey;
  const [y, m] = base.split('-').map((v) => parseInt(v, 10));
  return { year: y, month: m };
}

export default function DateCalendar({
  visible,
  selectedDate,
  onSelect,
  onClose,
  allowPastDates = false,
  title = 'Select Next Visit Date',
}) {
  const todayKey = getTodayISTKey();
  const [ym, setYm] = useState(() => initialYearMonth(selectedDate, todayKey, allowPastDates));

  useEffect(() => {
    if (visible) {
      setYm(initialYearMonth(selectedDate, getTodayISTKey(), allowPastDates));
    }
  }, [visible, selectedDate, allowPastDates]);

  if (!visible) return null;

  const rawWeeks = buildCalendarGrid(ym.year, ym.month, todayKey, selectedDate);
  const weeks = allowPastDates
    ? rawWeeks.map((wk) => wk.map((cell) => (cell ? { ...cell, disabled: false } : null)))
    : rawWeeks;
  const heading = formatMonthYearHeading(ym.year, ym.month);

  return (
    <View style={styles.overlay}>
      <View style={styles.card}>
        <View style={styles.topBar}>
          <Text style={styles.title}>{title}</Text>
          <TouchableOpacity
            onPress={onClose}
            style={styles.closeBtn}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            activeOpacity={0.7}
          >
            <Ionicons name="close" size={20} color="#64748B" />
          </TouchableOpacity>
        </View>

        <View style={styles.navRow}>
          <TouchableOpacity
            style={styles.arrowBtn}
            onPress={() => setYm((prev) => shiftMonth(prev.year, prev.month, -1))}
            activeOpacity={0.7}
            accessibilityLabel="Previous month"
          >
            <Ionicons name="chevron-back" size={20} color="#1E293B" />
          </TouchableOpacity>

          <Text style={styles.monthHeading}>{heading}</Text>

          <TouchableOpacity
            style={styles.arrowBtn}
            onPress={() => setYm((prev) => shiftMonth(prev.year, prev.month, 1))}
            activeOpacity={0.7}
            accessibilityLabel="Next month"
          >
            <Ionicons name="chevron-forward" size={20} color="#1E293B" />
          </TouchableOpacity>
        </View>

        <View style={styles.weekRow}>
          {WEEKDAYS.map((wd) => (
            <View key={wd} style={styles.weekCell}>
              <Text style={styles.weekLabel}>{wd}</Text>
            </View>
          ))}
        </View>

        {weeks.map((week, wIdx) => (
          <View key={wIdx} style={styles.weekRow}>
            {week.map((cell, cIdx) => {
              if (!cell) {
                return <View key={`empty-${cIdx}`} style={styles.dayCell} />;
              }
              return (
                <TouchableOpacity
                  key={cell.dateKey}
                  style={[
                    styles.dayCell,
                    cell.isToday && !cell.isSelected && styles.dayToday,
                    cell.isSelected && styles.daySelected,
                  ]}
                  disabled={cell.disabled}
                  onPress={() => onSelect && onSelect(cell.dateKey)}
                  activeOpacity={0.75}
                >
                  <Text
                    style={[
                      styles.dayText,
                      cell.disabled && styles.dayDisabledText,
                      cell.isToday && !cell.isSelected && styles.dayTodayText,
                      cell.isSelected && styles.daySelectedText,
                    ]}
                  >
                    {cell.day}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    zIndex: 50,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.15,
    shadowRadius: 14,
    elevation: 8,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  title: {
    fontSize: 14,
    fontWeight: '700',
    color: '#475569',
  },
  closeBtn: {
    padding: 4,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  arrowBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthHeading: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  weekRow: {
    flexDirection: 'row',
    marginBottom: 4,
  },
  weekCell: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
  },
  weekLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748B',
  },
  dayCell: {
    flex: 1,
    aspectRatio: 1,
    maxHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    margin: 2,
  },
  dayToday: {
    borderWidth: 1.5,
    borderColor: '#2563EB',
    backgroundColor: '#EFF6FF',
  },
  daySelected: {
    backgroundColor: '#2563EB',
  },
  dayText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
  },
  dayDisabledText: {
    color: '#CBD5E1',
  },
  dayTodayText: {
    color: '#1D4ED8',
    fontWeight: '800',
  },
  daySelectedText: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
});
