import CheckIcon from '../components/common/CheckIcon';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Platform,
} from 'react-native';
import AppShell from '../components/layout/AppShell';
import PageHeader from '../components/layout/PageHeader';
import Card from '../components/common/Card';
import Button from '../components/common/Button';
import StatusBadge from '../components/common/StatusBadge';
import TablePaginationFooter from '../features/reports/components/TablePaginationFooter';
import { useSavedPageState } from '../services/navigation/useSavedPageState';
import {
  listUsers,
  createUser,
  updateUser,
  deleteUser,
  resetPassword,
  resetPin,
  CreateUserModal,
  EditUserModal,
  ViewUserModal,
  DeleteUserModal,
  ResetPasswordModal,
  ResetPinModal,
  ConfirmActionModal,
} from '../features/users';
import {
  getRoleLabel,
  PLATFORM_ACCESS,
  ROLE_CHIP_COLORS,
  ROLE_FILTERS,
} from '../features/users/userRoles.mjs';
import { colors, fonts, spacing, radius, type } from '../theme';

const STATUS_FILTERS = ['ALL', 'Active', 'Inactive'];

function RoleChip({ role }) {
  const roleColors = ROLE_CHIP_COLORS[role] || { bg: '#F3F4F6', text: '#6B7280' };
  return (
    <View style={[chipStyles.base, { backgroundColor: roleColors.bg }]}>
      <Text style={[chipStyles.text, { color: roleColors.text }]}>{getRoleLabel(role)}</Text>
    </View>
  );
}

const chipStyles = StyleSheet.create({
  base: {
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    alignSelf: 'flex-start',
  },
  text: {
    fontFamily: fonts.sans,
    fontSize: 11,
    fontWeight: '700',
  },
});

export default function UsersScreen() {
  const [users, setUsers] = useState([]);
  const [totalItems, setTotalItems] = useState(0);
  const [loading, setLoading] = useState(true);

  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [userToEdit, setUserToEdit] = useState(null);
  const [userToView, setUserToView] = useState(null);
  const [userToDelete, setUserToDelete] = useState(null);
  const [userToResetPassword, setUserToResetPassword] = useState(null);
  const [userToResetPin, setUserToResetPin] = useState(null);
  const [actionConfirmationConfig, setActionConfirmationConfig] = useState(null);
  const [activeActionMenuUserId, setActiveActionMenuUserId] = useState(null);
  const actionMenuContainerRef = useRef(null);

  // Close more action popover on outside click in web
  useEffect(() => {
    if (!activeActionMenuUserId || typeof document === 'undefined') return;

    const handleClickOutside = (event) => {
      if (actionMenuContainerRef.current) {
        const domNode = actionMenuContainerRef.current;
        if (domNode.contains && !domNode.contains(event.target)) {
          setActiveActionMenuUserId(null);
        }
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [activeActionMenuUserId]);

  const [filterState, updateFilterState] = useSavedPageState('users_directory', {
    searchQuery: '',
    roleFilter: 'ALL',
    statusFilter: 'Active',
    currentPage: 0,
    pageSize: 20,
  });
  const { searchQuery, roleFilter, statusFilter, currentPage, pageSize } = filterState;
  const [feedback, setFeedback] = useState(null);
  const feedbackTimer = useRef(null);

  const showFeedback = (message) => {
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    setFeedback(message);
    feedbackTimer.current = setTimeout(() => setFeedback(null), 4500);
  };

  const loadUsers = useCallback(async (showSpinner = true) => {
    try {
      if (showSpinner) setLoading(true);
      const apiRole = roleFilter === 'ALL' ? 'all' : roleFilter;
      const apiStatus = statusFilter === 'ALL' ? 'all' : statusFilter.toLowerCase();
      const result = await listUsers({ role: apiRole, status: apiStatus, page: currentPage, size: pageSize });
      setUsers(result?.content || []);
      setTotalItems(result?.page?.totalElements ?? result?.totalElements ?? 0);
    } catch (err) {
      console.warn('Failed to load users:', err?.message);
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, [roleFilter, statusFilter, currentPage, pageSize]);

  useEffect(() => {
    loadUsers(true);
  }, [loadUsers]);

  const isFirstMount = useRef(true);
  useEffect(() => {
    if (isFirstMount.current) {
      isFirstMount.current = false;
      return;
    }
    updateFilterState({ currentPage: 0 });
  }, [roleFilter, statusFilter, pageSize, searchQuery, updateFilterState]);

  const filteredUsers = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return users;
    return users.filter((u) =>
      (u.fullName || '').toLowerCase().includes(query) ||
      (u.username || '').toLowerCase().includes(query) ||
      (u.userId || '').toLowerCase().includes(query)
    );
  }, [users, searchQuery]);

  const handleCreateUser = async (payload) => {
    const created = await createUser(payload);
    showFeedback(`Account ${created?.userId} (${created?.username}) created successfully. Temporary password assigned.`);
    await loadUsers(false);
  };

  const handleUpdateUser = async (payload, userId) => {
    await updateUser(userId, payload);
    showFeedback(`Account ${userId} updated successfully.`);
    await loadUsers(false);
  };

  const handleDeleteUser = async (userId) => {
    await deleteUser(userId);
    showFeedback(`Account ${userId} removed or deactivated successfully.`);
    await loadUsers(false);
  };

  const handleResetPassword = async (userId, newPasswordValue) => {
    await resetPassword(userId, newPasswordValue);
    showFeedback(`Password reset for ${userId}. Active sessions revoked; temporary password assigned.`);
    await loadUsers(false);
  };

  const handleResetPin = async (userId, pinValue, clearPin = false) => {
    await resetPin(userId, pinValue, clearPin);
    const feedbackMessage = clearPin
      ? `Mobile PIN cleared for ${userId}. Active sessions revoked; courier must configure PIN on next mobile login.`
      : `Mobile PIN updated for ${userId}. Active sessions revoked.`;
    showFeedback(feedbackMessage);
    await loadUsers(false);
  };

  return (
    <AppShell>
      {/* Header Row */}
      <PageHeader
        eyebrow="ADMINISTRATION"
        title="Users / Staff"
        right={
          <Button
            label="Create User"
            variant="primary"
            onPress={() => setCreateModalVisible(true)}
          />
        }
      />

      {/* Feedback Banner */}
      {feedback ? (
        <View style={styles.feedbackAlert}>
          <View style={styles.feedbackContent}>
            <CheckIcon size={14} color="#15803D" style={{ marginRight: 8, marginTop: 1 }} />
            <Text style={styles.feedbackText}>{feedback}</Text>
          </View>
          <Pressable onPress={() => setFeedback(null)} style={styles.feedbackCloseBtn}>
            <Text style={styles.feedbackCloseText}>✕</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Toolbar */}
      <Card style={styles.toolbarCard}>
        <View style={styles.toolbar}>
          <TextInput
            style={styles.searchInput}
            placeholder="Search by name, username, or ID..."
            placeholderTextColor={colors.inkFaint}
            value={searchQuery}
            onChangeText={(text) => updateFilterState({ searchQuery: text })}
          />
          <View style={styles.filtersRow}>
            <View style={styles.filterGroup}>
              <Text style={styles.filterGroupLabel}>ROLE</Text>
              <View style={styles.pillRow}>
                {ROLE_FILTERS.map((r) => (
                  <Pressable
                    key={r}
                    style={[styles.filterPill, roleFilter === r && styles.filterPillActive]}
                    onPress={() => updateFilterState({ roleFilter: r })}
                  >
                    <Text style={[styles.filterPillText, roleFilter === r && styles.filterPillTextActive]}>
                      {r === 'ALL' ? 'All' : getRoleLabel(r)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
            <View style={styles.filterGroup}>
              <Text style={styles.filterGroupLabel}>STATUS</Text>
              <View style={styles.pillRow}>
                {STATUS_FILTERS.map((s) => (
                  <Pressable
                    key={s}
                    style={[styles.filterPill, statusFilter === s && styles.filterPillActive]}
                    onPress={() => updateFilterState({ statusFilter: s })}
                  >
                    <Text style={[styles.filterPillText, statusFilter === s && styles.filterPillTextActive]}>
                      {s === 'ALL' ? 'All' : s}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          </View>
        </View>
      </Card>

      {/* Users Table */}
      <Card
        style={[
          styles.tableCard,
          activeActionMenuUserId && styles.tableCardActive,
        ]}
        bodyStyle={styles.tableCardBody}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator
          contentContainerStyle={styles.tableScrollContent}
        >
          <View style={styles.tableInner}>
            {/* Table Header */}
            <View style={styles.tableHeader}>
          <Text style={[styles.col, styles.colId, styles.headerText]}>ID</Text>
          <Text style={[styles.col, styles.colName, styles.headerText]}>NAME</Text>
          <Text style={[styles.col, styles.colRole, styles.headerText]}>ROLE</Text>
          <Text style={[styles.col, styles.colAccess, styles.headerText]}>PLATFORM ACCESS</Text>
          <Text style={[styles.col, styles.colStatus, styles.headerText]}>STATUS</Text>
          <Text style={[styles.col, styles.colActions, styles.headerText]}>ACTIONS</Text>
        </View>

        {loading ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color={colors.inkSoft} />
          </View>
        ) : filteredUsers.length === 0 ? (
          <View style={styles.emptyRow}>
            <Text style={styles.emptyText}>No staff accounts found.</Text>
          </View>
        ) : (
          filteredUsers.map((user, idx) => (
            <View
              key={user.userId}
              style={[
                styles.tableRow,
                idx % 2 === 1 && styles.tableRowAlt,
                activeActionMenuUserId === user.userId && { zIndex: 100 },
              ]}
            >
              <Text style={[styles.col, styles.colId, styles.monoText]}>{user.userId}</Text>
              <Text style={[styles.col, styles.colName, styles.cellText]}>{user.fullName}</Text>
              <View style={[styles.col, styles.colRole]}>
                <RoleChip role={user.role} />
              </View>
              <Text style={[styles.col, styles.colAccess, styles.accessText]} numberOfLines={2}>
                {PLATFORM_ACCESS[user.role] || '-'}
              </Text>
              <View style={[styles.col, styles.colStatus]}>
                <StatusBadge status={user.active ? 'Active' : 'Inactive'} />
              </View>
              <View style={[styles.col, styles.colActions, styles.actionsRow]}>
                <Pressable style={styles.actionBtn} onPress={() => setUserToView(user)}>
                  <Text style={styles.actionBtnText}>View</Text>
                </Pressable>
                <Pressable style={styles.actionBtn} onPress={() => setUserToEdit(user)}>
                  <Text style={styles.actionBtnText}>Edit</Text>
                </Pressable>
                {user.role !== 'ADMIN' && (
                  <View
                    style={[
                      styles.moreActionWrapper,
                      activeActionMenuUserId === user.userId && styles.moreActionWrapperActive,
                    ]}
                    ref={activeActionMenuUserId === user.userId ? actionMenuContainerRef : undefined}
                  >
                    <Pressable
                      style={[
                        styles.actionBtn,
                        activeActionMenuUserId === user.userId && styles.actionBtnActive,
                      ]}
                      onPress={() =>
                        setActiveActionMenuUserId(
                          activeActionMenuUserId === user.userId ? null : user.userId
                        )
                      }
                    >
                      <Text style={styles.actionBtnText}>More ▾</Text>
                    </Pressable>
                    {activeActionMenuUserId === user.userId && (
                      <View
                        style={[
                          styles.actionPopover,
                          idx === filteredUsers.length - 1 && filteredUsers.length >= 3
                            ? styles.actionPopoverUpward
                            : styles.actionPopoverDownward,
                        ]}
                      >
                        <Pressable
                          style={({ hovered }) => [
                            styles.popoverItem,
                            hovered && styles.popoverItemHovered,
                          ]}
                          onPress={() => {
                            setActiveActionMenuUserId(null);
                            setUserToResetPassword(user);
                          }}
                        >
                          <Text style={styles.popoverItemText}>Reset Password</Text>
                        </Pressable>
                        <Pressable
                          style={({ hovered }) => [
                            styles.popoverItem,
                            hovered && styles.popoverItemHovered,
                          ]}
                          onPress={() => {
                            setActiveActionMenuUserId(null);
                            setUserToResetPin(user);
                          }}
                        >
                          <Text style={styles.popoverItemText}>Reset Mobile PIN</Text>
                        </Pressable>
                        <View style={styles.popoverDivider} />
                        <Pressable
                          style={({ hovered }) => [
                            styles.popoverItem,
                            hovered && styles.popoverItemDangerHovered,
                          ]}
                          onPress={() => {
                            setActiveActionMenuUserId(null);
                            setUserToDelete(user);
                          }}
                        >
                          <Text style={[styles.popoverItemText, styles.popoverItemTextDanger]}>
                            Delete Account
                          </Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                )}
              </View>
            </View>
          ))
        )}
          </View>
        </ScrollView>

        <TablePaginationFooter
          totalItems={totalItems}
          currentCount={filteredUsers.length}
          page={currentPage}
          pageSize={pageSize}
          onPageChange={(page) => updateFilterState({ currentPage: page })}
          onPageSizeChange={(sz) => updateFilterState({ pageSize: sz, currentPage: 0 })}
          pageSizeOptions={[10, 20, 50]}
          itemLabel="users"
          loading={loading}
        />
      </Card>

      {/* Role Capability Reference Cards */}
      <View style={styles.capabilityRow}>
        <View style={[styles.capabilityCard, { flex: 1 }]}>
          <Text style={styles.capabilityTitle}>ADMINISTRATOR</Text>
          {[
            'Register clients, shipments & parcels',
            'Generate QR + manage QR / label printing',
            'Register & manage vehicles (trucks)',
            'Record payments, weekly collections & SOA (deductions, Collected By)',
            'Generate & manage waybills',
            'Tracking monitoring & financial/operational reports',
            'User & staff account administration',
            'System configuration & settings',
          ].map((item) => (
            <View key={item} style={styles.capabilityItem}>
              <Text style={styles.capabilityText}>{item}</Text>
            </View>
          ))}
          <View style={styles.capabilityDivider} />
          <Text style={styles.capabilityNote}>
            System Owner: single administrator account with full administrative and operational access across desktop and mobile.
          </Text>
        </View>

        <View style={[styles.capabilityCard, { flex: 1 }]}>
          <Text style={styles.capabilityTitle}>RECEIVING STAFF</Text>
          {[
            'Moves cargo: Registered -> QR Generated',
            'Client, shipment & heterogeneous parcel intake',
            'Volumetric (cm³) & weight shipping calculations',
            'Initial payment recording (Paid, Partial, Unpaid)',
            'Bluetooth thermal label printing & reprint management',
            'Past shipments directory & parcel unit lookup',
          ].map((item) => (
            <View key={item} style={styles.capabilityItem}>
              <Text style={styles.capabilityText}>{item}</Text>
            </View>
          ))}
          <View style={styles.capabilityDivider} />
          <Text style={styles.capabilityNote}>
            Mobile app only (intake, pricing & label printing). Blocked from driver transit scans, hauler waybills, SOA, reports, and administration.
          </Text>
        </View>

        <View style={[styles.capabilityCard, { flex: 1 }]}>
          <Text style={styles.capabilityTitle}>COURIER STAFF</Text>
          {[
            'Moves cargo: QR Generated -> Loaded on Truck -> Arrived in Daet',
            'Dedicated Scan QR transit camera & Rapid Batch',
            'Active vehicle selection with debounced fleet search',
            'Hub arrival check-in for incoming pickup cargo',
            'Personal shift scan history & real-time metrics',
          ].map((item) => (
            <View key={item} style={styles.capabilityItem}>
              <Text style={styles.capabilityText}>{item}</Text>
            </View>
          ))}
          <View style={styles.capabilityDivider} />
          <Text style={styles.capabilityRestriction}>
            Mobile app only (truck pickup & hub check-in). Blocked from waybill manifests, shipment registration, billing, and administration.
          </Text>
        </View>

        <View style={[styles.capabilityCard, { flex: 1 }]}>
          <Text style={styles.capabilityTitle}>DISPATCH STAFF</Text>
          {[
            'Moves cargo: Arrived in Daet -> Loaded to Hauler -> Sent to Hauler -> Completed',
            'Dedicated Waybills management console & hub queueing',
            'Split waybill generation with shipment discovery rails',
            '2-copy A4 manifest printing with carrier signature blocks',
            'Driver return scan verification to mark cargo Completed',
          ].map((item) => (
            <View key={item} style={styles.capabilityItem}>
              <Text style={styles.capabilityText}>{item}</Text>
            </View>
          ))}
          <View style={styles.capabilityDivider} />
          <Text style={styles.capabilityRestriction}>
            Mobile app only (hauler dispatch & manifest handover). Blocked from parcel intake registration, billing, and administration.
          </Text>
        </View>
      </View>

      {/* Modals */}
      <CreateUserModal
        visible={createModalVisible}
        onClose={() => setCreateModalVisible(false)}
        onSaved={handleCreateUser}
      />

      <EditUserModal
        visible={Boolean(userToEdit)}
        userToEdit={userToEdit}
        onClose={() => setUserToEdit(null)}
        onSaved={handleUpdateUser}
        onRequestResetPassword={(u) => setUserToResetPassword(u)}
        onRequestResetPin={(u) => setUserToResetPin(u)}
      />

      <ResetPasswordModal
        visible={Boolean(userToResetPassword)}
        user={userToResetPassword}
        onClose={() => setUserToResetPassword(null)}
        onRequestConfirm={(u, newPass) => {
          setUserToResetPassword(null);
          setActionConfirmationConfig({
            title: 'CONFIRM PASSWORD RESET',
            warningTitle: 'SECURITY ACTION: CREDENTIAL RESET',
            user: u,
            description: `You are about to reset the password for ${u.fullName} (@${u.username}).`,
            bulletPoints: [
              `A temporary password (${newPass}) will be assigned to this account.`,
              'All existing active sessions across all devices will be immediately revoked.',
              'The staff member will be required to choose a new password upon their next login.',
            ],
            confirmLabel: 'Confirm Password Reset',
            confirmVariant: 'primary',
            onConfirm: async () => {
              await handleResetPassword(u.userId, newPass);
            },
          });
        }}
        onConfirm={handleResetPassword}
      />

      <ResetPinModal
        visible={Boolean(userToResetPin)}
        user={userToResetPin}
        onClose={() => setUserToResetPin(null)}
        onRequestConfirm={(u, { clearPin, pin }) => {
          setUserToResetPin(null);
          if (clearPin) {
            setActionConfirmationConfig({
              title: 'CONFIRM PIN CLEAR',
              warningTitle: 'SECURITY ACTION: CLEAR MOBILE PIN',
              user: u,
              description: `You are about to clear the mobile PIN for ${u.fullName} (@${u.username}).`,
              bulletPoints: [
                'The enrolled 4-digit PIN will be removed from this account.',
                'All active mobile sessions for this user will be revoked immediately.',
                'The staff member must configure a new secret PIN upon their next mobile login.',
              ],
              confirmLabel: 'Clear PIN & Revoke Sessions',
              confirmVariant: 'danger',
              onConfirm: async () => {
                await handleResetPin(u.userId, null, true);
              },
            });
          } else {
            setActionConfirmationConfig({
              title: 'CONFIRM PIN ASSIGNMENT',
              warningTitle: 'SECURITY ACTION: MANUAL PIN ASSIGNMENT',
              user: u,
              description: `You are about to manually assign a new 4-digit PIN for ${u.fullName} (@${u.username}).`,
              bulletPoints: [
                'The previous PIN will be overwritten with the manually assigned 4-digit PIN.',
                'All active mobile sessions for this user will be revoked immediately.',
                'Only use this manual override if the courier cannot complete initial setup on their terminal.',
              ],
              confirmLabel: 'Assign PIN & Revoke Sessions',
              confirmVariant: 'primary',
              onConfirm: async () => {
                await handleResetPin(u.userId, pin, false);
              },
            });
          }
        }}
        onConfirm={handleResetPin}
      />

      {actionConfirmationConfig && (
        <ConfirmActionModal
          visible={Boolean(actionConfirmationConfig)}
          user={actionConfirmationConfig.user}
          title={actionConfirmationConfig.title}
          warningTitle={actionConfirmationConfig.warningTitle}
          description={actionConfirmationConfig.description}
          bulletPoints={actionConfirmationConfig.bulletPoints}
          confirmLabel={actionConfirmationConfig.confirmLabel}
          confirmVariant={actionConfirmationConfig.confirmVariant}
          onClose={() => setActionConfirmationConfig(null)}
          onConfirm={actionConfirmationConfig.onConfirm}
        />
      )}

      <ViewUserModal
        visible={Boolean(userToView)}
        user={userToView}
        onClose={() => setUserToView(null)}
        onEdit={(u) => { setUserToView(null); setUserToEdit(u); }}
      />

      <DeleteUserModal
        visible={Boolean(userToDelete)}
        user={userToDelete}
        onClose={() => setUserToDelete(null)}
        onConfirm={handleDeleteUser}
      />
    </AppShell>
  );
}

const styles = StyleSheet.create({
  feedbackAlert: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: radius.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    marginBottom: spacing.md,
  },
  feedbackContent: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 },
  feedbackCheckmark: { fontFamily: fonts.sans, fontSize: 14, color: '#15803D', fontWeight: '800' },
  feedbackText: { fontFamily: fonts.sans, fontSize: 12.5, color: '#166534', fontWeight: '600', flex: 1 },
  feedbackCloseBtn: { paddingLeft: spacing.sm },
  feedbackCloseText: { fontFamily: fonts.sans, fontSize: 13, color: '#166534', fontWeight: '700' },
  toolbarCard: { marginBottom: spacing.md, padding: 0 },
  toolbar: { padding: spacing.lg, gap: spacing.md },
  searchInput: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.ink,
    backgroundColor: '#FAF9F5',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  filtersRow: { flexDirection: 'row', gap: spacing.xl, flexWrap: 'wrap' },
  filterGroup: { gap: 4 },
  filterGroupLabel: {
    fontFamily: fonts.sans,
    fontSize: 11,
    fontWeight: '700',
    color: colors.inkFaint,
    letterSpacing: 0.7,
  },
  pillRow: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  filterPill: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingVertical: 5,
    paddingHorizontal: 10,
    backgroundColor: '#FFFFFF',
  },
  filterPillActive: { backgroundColor: colors.black, borderColor: colors.black },
  filterPillText: { fontFamily: fonts.sans, fontSize: 12.5, fontWeight: '600', color: colors.ink },
  filterPillTextActive: { color: '#FFFFFF' },
  tableCard: {
    marginBottom: spacing.lg,
    padding: 0,
    overflow: 'visible',
    position: 'relative',
    zIndex: 10,
  },
  tableCardActive: {
    zIndex: 50,
  },
  tableCardBody: {
    padding: 0,
    overflow: 'visible',
  },
  tableScrollContent: {
    flexGrow: 1,
  },
  tableInner: {
    flex: 1,
    minWidth: 820,
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: '#FAF9F5',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  headerText: {
    fontFamily: fonts.mono,
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.inkFaint,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  tableRow: {
    flexDirection: 'row',
    paddingHorizontal: spacing.lg,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    alignItems: 'center',
    overflow: 'visible',
  },
  tableRowAlt: { backgroundColor: '#FAFAF8' },
  col: { paddingHorizontal: 4 },
  colId: { width: 80 },
  colName: { flex: 1.2, minWidth: 0 },
  colRole: { width: 120 },
  colAccess: { flex: 2, minWidth: 0 },
  colStatus: { width: 80 },
  colActions: { width: 180 },
  monoText: { fontFamily: fonts.mono, fontSize: 14, fontWeight: '700', color: colors.ink },
  cellText: { fontFamily: fonts.sans, fontSize: 14, color: colors.ink, fontWeight: '600' },
  accessText: { fontFamily: fonts.mono, fontSize: 12, color: colors.inkFaint },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  actionBtn: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 3,
    paddingVertical: 4,
    paddingHorizontal: 8,
    backgroundColor: '#FFFFFF',
  },
  actionBtnActive: {
    backgroundColor: '#FAF9F5',
    borderColor: colors.ink,
  },
  actionBtnDanger: { borderColor: '#FCA5A5', backgroundColor: '#FFF5F5' },
  actionBtnText: { fontFamily: fonts.sans, fontSize: 13, fontWeight: '600', color: colors.ink },
  actionBtnTextDanger: { color: colors.danger },
  moreActionWrapper: {
    position: 'relative',
    zIndex: 1,
  },
  moreActionWrapperActive: {
    zIndex: 1002,
  },
  actionPopover: {
    position: 'absolute',
    right: 0,
    minWidth: 165,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    shadowColor: '#000000',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    elevation: 10,
    zIndex: 1003,
    paddingVertical: 4,
  },
  actionPopoverDownward: {
    top: 26,
    shadowOffset: { width: 0, height: 4 },
  },
  actionPopoverUpward: {
    bottom: 26,
    shadowOffset: { width: 0, height: -4 },
  },
  popoverItem: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  popoverItemHovered: {
    backgroundColor: '#F3F2EB',
  },
  popoverItemDangerHovered: {
    backgroundColor: colors.dangerSoft,
  },
  popoverItemText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  popoverItemTextDanger: {
    color: colors.danger,
  },
  popoverDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: 4,
  },
  loadingRow: { paddingVertical: 40, alignItems: 'center' },
  emptyRow: { paddingVertical: 40, alignItems: 'center' },
  emptyText: { fontFamily: fonts.sans, fontSize: 13, color: colors.inkSoft },
  capabilityRow: {
    flexDirection: 'row',
    gap: spacing.lg,
    marginBottom: spacing.xl,
    flexWrap: 'wrap',
    position: 'relative',
    zIndex: 1,
  },
  capabilityCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    padding: spacing.xl,
    gap: spacing.sm,
    minWidth: 240,
    maxWidth: '100%',
  },
  capabilityTitle: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  capabilityItem: { paddingVertical: 2 },
  capabilityText: { fontFamily: fonts.sans, fontSize: 13.5, color: colors.ink, lineHeight: 18 },
  capabilityDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginTop: 'auto',
    marginBottom: spacing.xs,
  },
  capabilityNote: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.inkSoft,
    fontStyle: 'italic',
    lineHeight: 16,
  },
  capabilityRestriction: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.danger,
    lineHeight: 16,
  },
});
