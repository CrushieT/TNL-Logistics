import CheckIcon from './CheckIcon';
import React, { useEffect, useRef } from 'react';
import { View, Text, Pressable, StyleSheet, Platform, Animated } from 'react-native';
import { colors, fonts, spacing, radius, type } from '../../theme';

const VARIANT_TOKENS = {
  success: {
    label: 'SUCCESS',
    accent: colors.success,
    badgeBg: colors.successSoft,
  },
  info: {
    label: 'NOTICE',
    accent: colors.info,
    badgeBg: colors.infoSoft,
  },
  warning: {
    label: 'WARNING',
    accent: colors.warning,
    badgeBg: colors.warningSoft,
  },
  danger: {
    label: 'ERROR',
    accent: colors.danger,
    badgeBg: colors.dangerSoft,
  },
};

export default function Toast({
  visible,
  message,
  onDismiss,
  duration = 3500,
  variant = 'success',
  title,
}) {
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(10)).current;

  useEffect(() => {
    if (!visible) {
      opacity.setValue(0);
      translateY.setValue(10);
      return;
    }

    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 180,
        useNativeDriver: Platform.OS !== 'web',
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 180,
        useNativeDriver: Platform.OS !== 'web',
      }),
    ]).start();

    if (duration > 0) {
      const timer = setTimeout(() => {
        onDismiss?.();
      }, duration);
      return () => clearTimeout(timer);
    }
  }, [visible, duration, onDismiss, opacity, translateY]);

  if (!visible) return null;

  const tone = VARIANT_TOKENS[variant] || VARIANT_TOKENS.success;
  const heading = title || tone.label;

  return (
    <View
      style={styles.container}
      pointerEvents="box-none"
      accessibilityRole={Platform.OS === 'web' ? 'status' : undefined}
      accessibilityLiveRegion="polite"
    >
      <Animated.View
        style={[
          styles.toast,
          { opacity, transform: [{ translateY }] },
        ]}
      >
        <View style={[styles.accentBar, { backgroundColor: tone.accent }]} />
        <View style={[styles.iconBadge, { backgroundColor: tone.badgeBg }]}>
          <CheckIcon size={13} color={tone.accent} />
        </View>
        <View style={styles.textWrap}>
          <Text style={[styles.eyebrow, { color: tone.accent }]}>{heading}</Text>
          <Text style={styles.message}>{message}</Text>
        </View>
        {onDismiss ? (
          <Pressable
            onPress={onDismiss}
            style={({ hovered, pressed }) => [
              styles.closeBtn,
              (hovered || pressed) && styles.closeBtnHover,
            ]}
            accessibilityLabel="Dismiss notification"
          >
            <Text style={styles.closeBtnText}>✕</Text>
          </Pressable>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: Platform.OS === 'web' ? 'fixed' : 'absolute',
    bottom: 24,
    right: 24,
    left: 24,
    alignItems: 'flex-end',
    zIndex: 9999,
  },
  toast: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: '#3A3A36',
    borderRadius: radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    width: 'auto',
    minWidth: 280,
    maxWidth: 420,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  accentBar: {
    width: 4,
    alignSelf: 'stretch',
  },
  iconBadge: {
    width: 26,
    height: 26,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: spacing.md,
    marginRight: spacing.sm + 2,
    flexShrink: 0,
  },
  textWrap: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 11,
    paddingRight: spacing.sm,
    gap: 2,
  },
  eyebrow: {
    ...type.label,
    fontFamily: fonts.mono,
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  message: {
    fontFamily: fonts.sans,
    color: colors.ink,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  closeBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    alignSelf: 'stretch',
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeBtnHover: {
    backgroundColor: '#F3F2ED',
  },
  closeBtnText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    fontWeight: '700',
    color: colors.inkFaint,
  },
});
