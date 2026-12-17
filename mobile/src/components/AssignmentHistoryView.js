import { useMemo, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatRs, formatShortDate } from '../utils/recoveryForm';

const FILTERS = ['All', 'Ongoing', 'Completed', 'Not Completed'];

const SECTION_CONFIG = {
  ongoing: {
    key: 'ongoing',
    title: 'Ongoing',
    outerBg: '#EFF6FF',
    outerBorder: '#BFDBFE',
    headerBg: '#DBEAFE',
    headerText: '#1D4ED8',
  },
  completed: {
    key: 'completed',
    title: 'Completed',
    outerBg: '#F0FDF4',
    outerBorder: '#BBF7D0',
    headerBg: '#DCFCE7',
    headerText: '#15803D',
  },
  follow_up: {
    key: 'follow_up',
    title: 'Follow-up',
    outerBg: '#FFF7ED',
    outerBorder: '#FED7AA',
    headerBg: '#FFEDD5',
    headerText: '#C2410C',
  },
  not_yet_recovered: {
    key: 'not_yet_recovered',
    title: 'Not Yet Recovered',
    outerBg: '#F1F5F9',
    outerBorder: '#CBD5E1',
    headerBg: '#E2E8F0',
    headerText: '#475569',
  },
};

function formatDateOnly(value) {
  if (!value) return '-';
  const str = String(value).trim();
  if (!str) return '-';
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return formatShortDate(str) || '-';
  }
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return '-';
  const ist = new Date(d.getTime() + 330 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  return formatShortDate(`${y}-${m}-${day}`) || '-';
}

function formatAgentLabel(item) {
  const name = (item?.staffName || '').trim();
  const empId = (item?.employeeId || '').trim();
  if (name && empId) return `${name} - ${empId}`;
  if (name) return name;
  if (empId) return empId;
  return '-';
}

function CustomerCard({ item, sectionKey }) {
  const hasAgent = Boolean((item?.staffName || '').trim() || (item?.employeeId || '').trim());

  if (sectionKey === 'ongoing') {
    return (
      <View style={styles.customerCard}>
        <View style={styles.cardTopRow}>
          <View style={styles.cardLeftCol}>
            <Text style={styles.customerName} numberOfLines={2}>
              {item.customerName || '-'}
            </Text>
            <Text style={styles.loanIdText} numberOfLines={1}>
              Loan ID: {item.memberId || '-'}
            </Text>
            {item.location ? (
              <Text style={styles.locationText} numberOfLines={2}>
                {item.location}
              </Text>
            ) : null}
          </View>
          <View style={styles.ongoingBadge}>
            <Text style={styles.ongoingBadgeText}>In Progress</Text>
          </View>
        </View>
        <View style={styles.agentMetaRow}>
          <Text style={styles.agentText} numberOfLines={1}>
            {formatAgentLabel(item)}
          </Text>
          <View style={styles.thinSeparator} />
          <Text style={styles.dateMetaText} numberOfLines={1}>
            Assigned: {formatDateOnly(item.assignedAt)}
          </Text>
        </View>
      </View>
    );
  }

  if (sectionKey === 'completed') {
    return (
      <View style={styles.customerCard}>
        <View style={styles.cardTopRow}>
          <View style={styles.cardLeftCol}>
            <Text style={styles.customerName} numberOfLines={2}>
              {item.customerName || '-'}
            </Text>
            <Text style={styles.loanIdText} numberOfLines={1}>
              Loan ID: {item.memberId || '-'}
            </Text>
            {item.location ? (
              <Text style={styles.locationText} numberOfLines={2}>
                {item.location}
              </Text>
            ) : null}
          </View>
          <View style={styles.completedBadge}>
            <Text style={styles.completedBadgeText}>Full Amount Paid</Text>
          </View>
        </View>
        <View style={styles.agentMetaRow}>
          <Text style={styles.agentText} numberOfLines={1}>
            {formatAgentLabel(item)}
          </Text>
          <View style={styles.thinSeparator} />
          <Text style={styles.dateMetaText} numberOfLines={1}>
            Completed: {formatDateOnly(item.completedAt)}
          </Text>
        </View>
      </View>
    );
  }

  if (sectionKey === 'follow_up') {
    let outcomeLabel = 'Follow-up Required';
    if (item.paymentStatus === 'PARTIALLY_PAID') {
      outcomeLabel = 'Partial Amount Paid';
    } else if (item.paymentStatus === 'NOT_PAID') {
      outcomeLabel = 'Money Not Paid';
    } else if (item.outcome === 'Not Met') {
      outcomeLabel = 'Customer Not Met';
    }

    const showPaidAmount =
      item.paymentStatus === 'PARTIALLY_PAID' &&
      item.amountPaid !== null &&
      item.amountPaid !== undefined &&
      Number.isFinite(Number(item.amountPaid));

    const followUpFormatted = item.followUpDate ? formatDateOnly(item.followUpDate) : null;

    return (
      <View style={styles.customerCard}>
        <View style={styles.cardTopRow}>
          <View style={styles.cardLeftCol}>
            <Text style={styles.customerName} numberOfLines={2}>
              {item.customerName || '-'}
            </Text>
            <Text style={styles.loanIdText} numberOfLines={1}>
              Loan ID: {item.memberId || '-'}
            </Text>
            {item.location ? (
              <Text style={styles.locationText} numberOfLines={2}>
                {item.location}
              </Text>
            ) : null}
            <Text style={[styles.agentText, { marginTop: 6 }]} numberOfLines={1}>
              {formatAgentLabel(item)}
            </Text>
          </View>

          <View style={styles.followUpRightCol}>
            <View style={styles.followUpBadge}>
              <Text style={styles.followUpBadgeText}>{outcomeLabel}</Text>
            </View>
            {showPaidAmount ? (
              <Text style={styles.paidAmountText}>Paid: {formatRs(Number(item.amountPaid))}</Text>
            ) : null}
            {item.paymentStatus === 'NOT_PAID' ? (
              <Text style={styles.followUpDateText}>
                {item.followUpGiven !== false && followUpFormatted && followUpFormatted !== '-'
                  ? `Follow-up Date: ${followUpFormatted}`
                  : 'Follow-up Date: Not given by the customer.'}
              </Text>
            ) : followUpFormatted && followUpFormatted !== '-' ? (
              <Text style={styles.followUpDateText}>Follow-up: {followUpFormatted}</Text>
            ) : null}
          </View>
        </View>
      </View>
    );
  }

  // not_yet_recovered
  return (
    <View style={styles.customerCard}>
      <View style={styles.cardTopRow}>
        <View style={styles.cardLeftCol}>
          <Text style={styles.customerName} numberOfLines={2}>
            {item.customerName || '-'}
          </Text>
          <Text style={styles.loanIdText} numberOfLines={1}>
            Loan ID: {item.memberId || '-'}
          </Text>
          {item.location ? (
            <Text style={styles.locationText} numberOfLines={2}>
              {item.location}
            </Text>
          ) : null}
          {hasAgent ? (
            <Text style={[styles.agentText, { marginTop: 6 }]} numberOfLines={1}>
              {formatAgentLabel(item)}
            </Text>
          ) : null}
        </View>
        <View style={styles.notRecoveredBadge}>
          <Text style={styles.notRecoveredBadgeText}>Not Yet Recovered</Text>
        </View>
      </View>
    </View>
  );
}

export default function AssignmentHistoryView({
  assignments = [],
  unassignedCustomers = [],
  searchQuery = '',
  loading = false,
  error = '',
  refreshing = false,
  onRefresh,
  onRetry,
}) {
  const [selectedFilter, setSelectedFilter] = useState('All');

  const allRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const combined = [...assignments, ...unassignedCustomers];
    if (!q) return combined;
    return combined.filter((item) => {
      const custName = String(item.customerName || '').toLowerCase();
      const memberId = String(item.memberId || '').toLowerCase();
      const staffName = String(item.staffName || '').toLowerCase();
      const empId = String(item.employeeId || '').toLowerCase();
      const location = String(item.location || '').toLowerCase();
      return (
        custName.includes(q) ||
        memberId.includes(q) ||
        staffName.includes(q) ||
        empId.includes(q) ||
        location.includes(q)
      );
    });
  }, [assignments, unassignedCustomers, searchQuery]);

  const grouped = useMemo(() => {
    const ongoing = [];
    const completed = [];
    const follow_up = [];
    const not_yet_recovered = [];

    for (const item of allRecords) {
      if (item.category === 'ongoing') ongoing.push(item);
      else if (item.category === 'completed') completed.push(item);
      else if (item.category === 'follow_up') follow_up.push(item);
      else not_yet_recovered.push(item);
    }

    return { ongoing, completed, follow_up, not_yet_recovered };
  }, [allRecords]);

  const visibleSectionKeys = useMemo(() => {
    if (selectedFilter === 'Ongoing') return ['ongoing'];
    if (selectedFilter === 'Completed') return ['completed'];
    if (selectedFilter === 'Not Completed') return ['follow_up', 'not_yet_recovered'];
    return ['ongoing', 'follow_up', 'completed', 'not_yet_recovered'];
  }, [selectedFilter]);

  return (
    <View style={styles.container}>
      {/* Four top filters */}
      <View style={styles.filterRow}>
        {FILTERS.map((filter) => {
          const active = selectedFilter === filter;
          return (
            <TouchableOpacity
              key={filter}
              style={[styles.filterPill, active && styles.filterPillActive]}
              onPress={() => setSelectedFilter(filter)}
              activeOpacity={0.8}
              accessibilityLabel={`Filter ${filter}`}
            >
              <Text
                style={[styles.filterPillText, active && styles.filterPillTextActive]}
                numberOfLines={1}
              >
                {filter}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563EB" />
          <Text style={styles.loadingText}>Loading assignment history...</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={44} color="#DC2626" />
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={onRetry} activeOpacity={0.8}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={['#2563EB']}
            />
          }
        >
          {visibleSectionKeys.map((sectionKey) => {
            const cfg = SECTION_CONFIG[sectionKey];
            const items = grouped[sectionKey] || [];
            const countLabel = `${items.length} ${items.length === 1 ? 'Customer' : 'Customers'}`;

            return (
              <View
                key={sectionKey}
                style={[
                  styles.sectionOuter,
                  { backgroundColor: cfg.outerBg, borderColor: cfg.outerBorder },
                ]}
              >
                <View style={[styles.sectionHeader, { backgroundColor: cfg.headerBg }]}>
                  <Text style={[styles.sectionTitle, { color: cfg.headerText }]}>
                    {cfg.title}
                  </Text>
                  <Text style={[styles.sectionCount, { color: cfg.headerText }]}>
                    {countLabel}
                  </Text>
                </View>

                <View style={styles.cardsContainer}>
                  {items.length === 0 ? (
                    <Text style={styles.emptySectionText}>No customers in this category</Text>
                  ) : (
                    items.map((item) => (
                      <CustomerCard
                        key={String(item._id)}
                        item={item}
                        sectionKey={sectionKey}
                      />
                    ))
                  )}
                </View>
              </View>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  filterRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 6,
  },
  filterPill: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterPillActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  filterPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  filterPillTextActive: {
    color: '#FFFFFF',
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    color: '#64748B',
  },
  errorText: {
    marginTop: 12,
    fontSize: 14,
    color: '#DC2626',
    textAlign: 'center',
    lineHeight: 20,
  },
  retryBtn: {
    marginTop: 16,
    backgroundColor: '#2563EB',
    borderRadius: 10,
    paddingHorizontal: 22,
    paddingVertical: 10,
  },
  retryText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 28,
    gap: 14,
  },
  sectionOuter: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '800',
  },
  sectionCount: {
    fontSize: 13,
    fontWeight: '700',
  },
  cardsContainer: {
    padding: 10,
    gap: 10,
  },
  emptySectionText: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    paddingVertical: 10,
  },
  customerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 3,
    elevation: 1,
  },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  cardLeftCol: {
    flex: 1,
    marginRight: 10,
  },
  customerName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  loanIdText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    marginTop: 2,
  },
  locationText: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 3,
  },
  agentMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginTop: 8,
  },
  agentText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
    flexShrink: 1,
  },
  thinSeparator: {
    width: 1,
    height: 12,
    backgroundColor: '#CBD5E1',
    marginHorizontal: 8,
  },
  dateMetaText: {
    fontSize: 12,
    color: '#64748B',
  },
  ongoingBadge: {
    backgroundColor: '#DBEAFE',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  ongoingBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  completedBadge: {
    backgroundColor: '#DCFCE7',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  completedBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  followUpRightCol: {
    alignItems: 'flex-end',
    maxWidth: '48%',
  },
  followUpBadge: {
    backgroundColor: '#FFEDD5',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  followUpBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#C2410C',
    textAlign: 'right',
  },
  paidAmountText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
    marginTop: 5,
    textAlign: 'right',
  },
  followUpDateText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#EA580C',
    marginTop: 3,
    textAlign: 'right',
  },
  notRecoveredBadge: {
    backgroundColor: '#E2E8F0',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  notRecoveredBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
});
