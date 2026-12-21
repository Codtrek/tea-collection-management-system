import {StyleSheet, View, Pressable} from "react-native";
import {Ionicons} from "@expo/vector-icons";

import AppText from "@/components/ui/AppText";
import {colors, spacing} from "@/theme";

interface GeneralHeaderProps {
    title?: string;
    description?: string;
    eyebrow?: string;
    height?: number;
    notificationCount?: number;
    children?: React.ReactNode;
    onNotificationPress?: () => void;
}

export default function GeneralHeader({
    title,
    description,
    eyebrow,
    height = 150,
    children,
    notificationCount = 0,
    onNotificationPress,
}:GeneralHeaderProps) {
    return (
        <>
        <View style={[styles.container, { height }]}>
            <View style={styles.subContainer}>
                <View style =  {styles.titleContainer}>
                    {eyebrow ? (
                        <>
                            <AppText variant="bodySmall" style={styles.eyebrow}>{eyebrow}</AppText>
                            <AppText variant="heading" style={styles.dashboardTitle}>{title}</AppText>
                            {description ? <AppText variant="bodySmall" style={styles.description}>{description}</AppText> : null}
                        </>
                    ) : (
                        <>
                            <AppText variant="subHeading" style={styles.title}>{title}</AppText>
                            <AppText variant="bodySmall" style={styles.description}>{description}</AppText>
                        </>
                    )}
                </View>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={notificationCount > 0 ? `Notifications, ${notificationCount} unread` : "Notifications"}
                    style={styles.notificationButton}
                    onPress={onNotificationPress}
                    hitSlop={8}
                >
                    <Ionicons
                        name="notifications-outline"
                        size={24}
                        color={colors.brandDark}
                    />
                    {notificationCount > 0 && (
                              <View style={styles.badge}>
                                <AppText variant="caption" style={styles.badgeText}>
                                  {notificationCount > 9 ? "9+" : notificationCount}
                                </AppText>
                              </View>
                            )}
                </Pressable>
            </View>
            <View style={styles.children}>
                {children}
            </View>
        </View> 
        </>
    )
}

const styles = StyleSheet.create({
    container:{
        width: "100%",
        backgroundColor: colors.primary,
        paddingHorizontal: spacing.md,
        paddingTop: 40,
        borderBottomLeftRadius: 34,
        borderBottomRightRadius: 34,
    },
    subContainer: {
        flexDirection: "row",
        justifyContent: "space-between",
    },
    titleContainer: {
        width: "80%",
    },
    title: {
        color: colors.black,
        marginBottom: spacing.xs,
    },
    eyebrow: {
        color: colors.text.primary,
        opacity: 0.72,
        marginBottom: 2,
    },
    dashboardTitle: {
        color: colors.text.primary,
        fontSize: 18,
        lineHeight: 30,
        fontWeight: "500",
    },
    description: {
        color: colors.black,
    },
    notificationButton: {
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: "rgba(255,255,255,0.45)",
        backgroundColor: "rgba(255,255,255,0.22)",
    },
    badge: {
        position: "absolute",
        top: -6,
        right: -8,
        minWidth: 18,
        height: 18,
        paddingHorizontal: 4,
        borderRadius: 999,
        backgroundColor: colors.error,
        alignItems: "center",
        justifyContent: "center",
    },
    badgeText: {
        color: colors.white,
        fontWeight: "700",
        lineHeight: 14,
    },
    children: {
        marginTop: spacing.md,
    }
})
