import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { colors, fonts, spacing, type } from '../../theme';

export default function PageHeader({ eyebrow, title, right, style }) {
  return (
    <View style={[styles.header, style]}>
      <View style={styles.left}>
        {eyebrow ? <Text style={type.eyebrow}>{eyebrow}</Text> : null}
        <Text style={[type.h1, styles.title]}>{title}</Text>
      </View>
      {right ? <View style={styles.right}>{right}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.xl,
    flexWrap: 'wrap',
    gap: spacing.md,
    zIndex: 100,
  },
  left: {
    flex: 1,
    minWidth: 200,
  },
  title: {
    marginTop: 4,
  },
  right: {
    zIndex: 100,
    maxWidth: '100%',
    minWidth: 0,
    flexShrink: 1,
  },
});
