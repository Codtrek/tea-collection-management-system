import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '@/theme/colors';
import { fonts } from '@/theme/fonts';
import ConfirmationWarning from '@/components/ui/demo-teacollector-confirmationWarning';
import type { CollectorProfile } from '@/utils/collectorSession';
import {
  getAgentRouteAssignments,
  type AgentRouteAssignments,
} from '@/app/services/api/agent-collection-request.api';
import { getErrorMessages } from '@/app/services/api/client';





interface DemoTeaCollectorProfileProps {
  profile?: CollectorProfile;
  onLogout: () => Promise<void>;
}

export default function DemoTeaCollectorProfile({
  profile,
  onLogout,
}: DemoTeaCollectorProfileProps) {
  const [showLogoutDialog, setShowLogoutDialog] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [routeAssignments, setRouteAssignments] = useState<AgentRouteAssignments>();
  const [routeAssignmentError, setRouteAssignmentError] = useState<string>();
  const [isLoadingAssignments, setIsLoadingAssignments] = useState(true);

  const loadRouteAssignments = async () => {
    setIsLoadingAssignments(true);
    setRouteAssignmentError(undefined);
    try {
      setRouteAssignments(await getAgentRouteAssignments());
    } catch (error) {
      setRouteAssignmentError(
        getErrorMessages(error, 'Could not load your route assignment.')[0],
      );
    } finally {
      setIsLoadingAssignments(false);
    }
  };

  useEffect(() => {
    let active = true;
    getAgentRouteAssignments()
      .then((result) => {
        if (active) setRouteAssignments(result);
      })
      .catch((error: unknown) => {
        if (active) {
          setRouteAssignmentError(
            getErrorMessages(error, 'Could not load your route assignment.')[0],
          );
        }
      })
      .finally(() => {
        if (active) setIsLoadingAssignments(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.profileCard}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>SR</Text>
          <View style={styles.cameraBadge}>
            <Ionicons name="camera" size={13} color={colors.text.inverse} />
          </View>
        </View>
        <Text style={styles.name}>
          {profile?.name || "Collector"}
        </Text>
        <Text style={styles.role}>{profile?.role || "Role unavailable"}</Text>
        <Text style={styles.employeeId}>Tea Collecting Agent</Text>
      </View>

      <Text style={styles.sectionLabel}>ROUTE ASSIGNMENT</Text>
      <View style={styles.detailsCard}>
        {isLoadingAssignments ? (
          <View style={styles.assignmentMessage}>
            <ActivityIndicator color={colors.primary} />
            <Text style={styles.assignmentHint}>Loading route assignment...</Text>
          </View>
        ) : routeAssignmentError ? (
          <View style={styles.assignmentMessage}>
            <Text style={styles.assignmentError}>{routeAssignmentError}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void loadRouteAssignments()}
            >
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        ) : routeAssignments?.assignments.length ? (
          routeAssignments.assignments.map((assignment, index) => (
            <React.Fragment key={assignment.routeId}>
              {index > 0 ? <View style={styles.divider} /> : null}
              <View style={styles.routeAssignment}>
                <View style={styles.detailIcon}>
                  <Ionicons name="git-branch-outline" size={20} color={colors.primary} />
                </View>
                <View style={styles.detailText}>
                  <Text style={styles.detailLabel}>
                    {assignment.type === 'COVER'
                      ? 'Temporary Assignment (Today Only)'
                      : 'Permanent Route'}
                  </Text>
                  <Text style={styles.detailValue}>{assignment.routeName}</Text>
                  <Text style={styles.assignmentHint}>
                    Factory: {assignment.factoryName ?? 'Factory unavailable'}
                  </Text>
                  {assignment.type === 'COVER' ? (
                    <Text style={styles.assignmentHint}>
                      {`Assignment date: ${assignment.assignmentDate} · Valid for today only`}
                    </Text>
                  ) : null}
                </View>
              </View>
            </React.Fragment>
          ))
        ) : (
          <View style={styles.assignmentMessage}>
            <Text style={styles.assignmentHint}>
              No active route assignment for today.
            </Text>
          </View>
        )}
      </View>

      <Text style={styles.sectionLabel}>CONTACT INFORMATION</Text>
      <View style={styles.detailsCard}>
        <View style={styles.detailRow}>
          <View style={styles.detailIcon}>
            <Ionicons name="call-outline" size={20} color={colors.primary} />
          </View>
          <View style={styles.detailText}>
            <Text style={styles.detailLabel}>Mobile number</Text>
            <Text style={styles.detailValue}>
              {profile?.phone || "Mobile number unavailable"}
            </Text>
          </View>
        </View>

        <View style={styles.divider} />

        <View style={styles.detailRow}>
          <View style={styles.detailIcon}>
            <Ionicons name="mail-outline" size={20} color={colors.primary} />
          </View>
          <View style={styles.detailText}>
            <Text style={styles.detailLabel}>Email address</Text>
            <Text style={styles.detailValue}>
              {profile?.email || "Not provided"}
            </Text>
          </View>
        </View>
      </View>

      <Text style={styles.sectionLabel}>ACCOUNT</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Change password"
        onPress={() => Alert.alert('Change password', 'Password change will be available soon.')}
        style={({ pressed }) => [styles.actionButton, pressed && styles.pressed]}
      >
        <View style={styles.actionIcon}>
          <Ionicons name="lock-closed-outline" size={20} color={colors.primary} />
        </View>
        <Text style={styles.actionText}>Change password</Text>
        <Ionicons name="chevron-forward" size={20} color={colors.text.tertiary} />
      </Pressable>



      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Log out"
        onPress={() => setShowLogoutDialog(true)}
        style={({ pressed }) => [
          styles.logoutButton,
          pressed && styles.pressed,
        ]}
      >
        <Ionicons name="log-out-outline" size={20} color={colors.error} />
        <Text style={styles.logoutText}>Log out</Text>
      </Pressable>

      <ConfirmationWarning
        visible={showLogoutDialog}
        title="Log out?"
        message="Are you sure you want to log out of your account?"
        confirmLabel={isLoggingOut ? "Logging out..." : "Log out"}
        onCancel={() => {
          if (!isLoggingOut) setShowLogoutDialog(false);
        }}
        onConfirm={async () => {
          if (isLoggingOut) return;
          try {
            setIsLoggingOut(true);
            await onLogout();
            setShowLogoutDialog(false);
          } catch {
            Alert.alert("Logout failed", "Please try again.");
          } finally {
            setIsLoggingOut(false);
          }
        }}
      />



    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 120,
  },
  profileCard: {
    alignItems: 'center',
    borderRadius: 20,
    paddingHorizontal: 20,
    paddingVertical: 24,
    backgroundColor: colors.success,
  },
  avatar: {
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
    backgroundColor: colors.white,
    borderWidth: 4,
    borderColor: 'rgba(255, 255, 255, 0.45)',
  },
  avatarText: {
    fontFamily:fonts.default,
    fontSize: 28,
    fontWeight: '700',
    color: colors.primary,
  },
  cameraBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.text.primary,
    borderWidth: 2,
    borderColor: colors.white,
  },
  name: {
    fontFamily: fonts.default,
    fontSize: 24,
    fontWeight: '700',
    color: colors.text.inverse,
  },
  role: {
    marginTop: 4,
    fontSize: 14,
    fontWeight: '600',
    color: colors.text.inverse,
  },
  employeeId: {
    marginTop: 8,
    fontFamily: fonts.default,
    fontSize: 11,
    color: colors.text.inverse,
    opacity: 0.85,
  },
  sectionLabel: {
    marginTop: 24,
    marginBottom: 10,
    fontFamily: fonts.default,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
    color: colors.text.tertiary,
  },
  detailsCard: {
    borderWidth: 1,
    borderColor: colors.border.light,
    borderRadius: 16,
    paddingHorizontal: 16,
    backgroundColor: colors.surface,
  },
  routeAssignment: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
  },
  assignmentMessage: {
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
  },
  assignmentHint: {
    marginTop: 4,
    fontSize: 13,
    color: colors.text.secondary,
  },
  assignmentError: {
    fontSize: 13,
    color: colors.error,
    textAlign: 'center',
  },
  retryText: {
    marginTop: 8,
    color: colors.primary,
    fontSize: 14,
    fontWeight: '700',
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
  },
  detailIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    backgroundColor: colors.successBackground,
  },
  detailText: {
    flex: 1,
  },
  detailLabel: {
    marginBottom: 3,
    fontSize: 12,
    color: colors.text.tertiary,
  },
  detailValue: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text.primary,
  },
  divider: {
    height: 1,
    backgroundColor: colors.border.light,
  },
  actionButton: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: 14,
    paddingHorizontal: 14,
    backgroundColor: colors.background,
  },
  actionIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    backgroundColor: colors.successBackground,
  },
  actionText: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: colors.text.primary,
  },
  logoutButton: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.error,
    borderRadius: 14,
    marginTop: 12,
    backgroundColor: colors.errorBackground,
  },
  logoutText: {
    marginLeft: 8,
    fontSize: 15,
    fontWeight: '700',
    color: colors.error,
  },
  pressed: {
    opacity: 0.75,
  },



});
