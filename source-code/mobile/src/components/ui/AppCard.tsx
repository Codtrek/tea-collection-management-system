import { View, ViewStyle, StyleSheet, Pressable, ViewProps } from 'react-native'
import { useRouter } from 'expo-router'
import { AppText, Screen } from '@/components/ui'
import { typography, colors, spacing } from '@/theme' 



export default function AppCard({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
    return (
        <View style={[styles.cardContainer, style]}>
            {children}
        </View>
    )
}

const styles = StyleSheet.create({
    cardContainer: {
        width: '100%',
        padding: spacing.md,
        borderWidth: 1,
        borderColor: colors.border.default,
        borderRadius: 20,
        marginVertical: spacing.sm,
    },
    cardTitle: {
        ...typography.subHeading,
        color: colors.primary,
        marginBottom: spacing.sm,
    },
    cardDescription: {
        ...typography.body,
        color: colors.text.secondary,
    },  
})