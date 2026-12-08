import React, { useEffect, useRef } from 'react';
import { View, Text, Pressable, StyleSheet, Platform, Animated } from 'react-native';
import { colors, fonts, spacing, radius } from '../../theme';

const VARIANT_TOKENS = {
  success: {
    accent: colors.success,
    surface: colors.successSoft,
    border: '#9CCBA9',
  },
  info: {
    accent: colors.info,
    surface: colors.infoSoft,
    border: '#A7B8ED',
  },
  warning: {
    accent: colors.warning,
    surface: colors.warningSoft,
    border: '#E2C98A',
  },
  danger: {
    accent: colors.danger,
    surface: colors.dangerSoft,
    border: '#E8A8A1',
  },
};

export default function Toast({
  visible,
  message,
  onDismiss,
  duration = 4000,
  variant = 'success',
}) {
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(-8)).current;

  useEffect(() => {
    if (!visible) {
      opacity.setValue(0);
      translateY.setValue(-8);
      return;
    }

    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 160,
        useNativeDriver: Platform.OS !== 'web',
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 160,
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
          {
            backgroundColor: tone.surface,
            borderColor: tone.border,
            opacity,
            transform: [{ translateY }],
          },
        ]}
      >
        <View style={[styles.accentBar, { backgroundColor: tone.accent }]} />
        <Text style={styles.message}>{message}</Text>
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
    top: 24,
    right: 24,
    left: 24,
    alignItems: 'flex-end',
    zIndex: 9999,
  },
  toast: {
    borderWidth: 1,
    borderRadius: radius.sm,
    flexDirection: 'row',
    alignItems: 'center',
    width: 'auto',
    minWidth: 260,
    maxWidth: 420,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  accentBar: {
    width: 4,
    alignSelf: 'stretch',
  },
  message: {
    flex: 1,
    minWidth: 0,
    fontFamily: fonts.sans,
    color: colors.ink,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
    paddingVertical: 11,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
  },
  closeBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    alignSelf: 'stretch',
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeBtnHover: {
    backgroundColor: 'rgba(17, 17, 17, 0.06)',
  },
  closeBtnText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    fontWeight: '700',
    color: colors.inkSoft,
  },
});
