import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C } from '../../theme';
import { MedIcon, type MedIconName } from './PremiumIcons';

const WEB_GLASS_BLUR: Record<string, unknown> =
  Platform.OS === 'web'
    ? {
        backdropFilter: 'blur(22px) saturate(180%)',
        WebkitBackdropFilter: 'blur(22px) saturate(180%)',
      }
    : {};

/**
 * Refined deep atmospheric aurora backdrop for MedCore's obsidian dark theme.
 * Uses ultra-soft multi-ring atmospheric gradients to eliminate harsh circular edges on Android.
 */
export const AmbientGlowBackdrop: React.FC<{ variant?: 'clinical' | 'care' | 'auth' }> = ({
  variant = 'auth',
}) => {
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 4200,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 4200,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const orbScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] });
  const orbOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.07, 0.12] });

  const c1 = variant === 'care' ? '#10B981' : '#0EA5E9';
  const c2 = variant === 'care' ? '#06B6D4' : '#6366F1';

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: C.canvas, overflow: 'hidden' }]} pointerEvents="none">
      <Animated.View
        style={[
          styles.haloOuterTop,
          { backgroundColor: c1, opacity: orbOpacity, transform: [{ scale: orbScale }] },
        ]}
      />
      <Animated.View
        style={[
          styles.haloInnerTop,
          { backgroundColor: c1, opacity: orbOpacity, transform: [{ scale: orbScale }] },
        ]}
      />
      <Animated.View
        style={[
          styles.haloOuterBottom,
          { backgroundColor: c2, opacity: orbOpacity, transform: [{ scale: orbScale }] },
        ]}
      />
    </View>
  );
};

interface LiquidGlassCardProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  glowColor?: string;
  intensity?: 'soft' | 'strong';
  animateIn?: boolean;
}

/**
 * Clean translucent glass surface — avoids Android elevation dark inner-box artifact.
 */
export const LiquidGlassCard: React.FC<LiquidGlassCardProps> = ({
  children,
  style,
  glowColor = C.glowBlue,
  intensity = 'soft',
  animateIn = false,
}) => {
  const anim = useRef(new Animated.Value(animateIn ? 0 : 1)).current;

  useEffect(() => {
    if (!animateIn) return;
    Animated.timing(anim, {
      toValue: 1,
      duration: 360,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [animateIn, anim]);

  return (
    <Animated.View
      style={[
        styles.glassCard,
        {
          backgroundColor: intensity === 'strong' ? C.glassStrong : C.glass,
          borderColor: `${glowColor}38`,
          opacity: anim,
          transform: [
            {
              translateY: anim.interpolate({
                inputRange: [0, 1],
                outputRange: [8, 0],
              }),
            },
          ],
        },
        Platform.OS === 'ios' ? { shadowColor: glowColor } : undefined,
        WEB_GLASS_BLUR as ViewStyle,
        style,
      ]}
    >
      <View style={styles.glassTopHighlight} pointerEvents="none" />
      {children}
    </Animated.View>
  );
};

interface GlowButtonProps {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'emerald' | 'violet' | 'danger' | 'glass';
  icon?: MedIconName;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}

export const GlowButton: React.FC<GlowButtonProps> = ({
  label,
  onPress,
  variant = 'primary',
  icon,
  disabled = false,
  loading = false,
  style,
}) => {
  const scale = useRef(new Animated.Value(1)).current;

  const palette = {
    primary: { bg: '#0284C7', border: '#38BDF8', text: '#FFFFFF' },
    emerald: { bg: '#059669', border: '#34D399', text: '#FFFFFF' },
    violet: { bg: '#6D28D9', border: '#A78BFA', text: '#FFFFFF' },
    danger: { bg: '#BE123C', border: '#FB7185', text: '#FFFFFF' },
    glass: { bg: 'rgba(255,255,255,0.08)', border: 'rgba(255,255,255,0.22)', text: '#E2E8F0' },
  }[variant];

  const handlePressIn = () => {
    Animated.spring(scale, {
      toValue: 0.97,
      useNativeDriver: true,
      speed: 35,
      bounciness: 6,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(scale, {
      toValue: 1,
      useNativeDriver: true,
      speed: 24,
      bounciness: 8,
    }).start();
  };

  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Pressable
        onPress={disabled || loading ? undefined : onPress}
        onPressIn={disabled || loading ? undefined : handlePressIn}
        onPressOut={handlePressOut}
        style={[
          styles.glowBtn,
          {
            backgroundColor: palette.bg,
            borderColor: palette.border,
            opacity: disabled ? 0.55 : 1,
          },
          WEB_GLASS_BLUR as ViewStyle,
          style,
        ]}
      >
        <View style={styles.btnSpecular} pointerEvents="none" />
        {icon && <MedIcon name={icon} size={15} color={palette.text} badge={false} />}
        <Text style={[styles.glowBtnText, { color: palette.text }]} numberOfLines={1}>
          {loading ? 'Please wait…' : label}
        </Text>
      </Pressable>
    </Animated.View>
  );
};

export type SyncState = 'live' | 'syncing' | 'offline';

export const LiveSyncPill: React.FC<{
  state: SyncState;
  label?: string;
  onPress?: () => void;
}> = ({ state, label, onPress }) => {
  const pulse = useRef(new Animated.Value(0.5)).current;

  useEffect(() => {
    if (state === 'offline') {
      pulse.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 950, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.45, duration: 950, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [state, pulse]);

  const color = state === 'live' ? '#34D399' : state === 'syncing' ? '#38BDF8' : '#FBBF24';
  const text = label || (state === 'live' ? 'LIVE' : state === 'syncing' ? 'SYNC' : 'OFFLINE');

  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.syncPill,
        {
          borderColor: `${color}55`,
          backgroundColor: `${color}18`,
        },
      ]}
    >
      <Animated.View style={[styles.syncDot, { backgroundColor: color, opacity: pulse }]} />
      <Text style={[styles.syncPillText, { color }]}>{text}</Text>
    </Pressable>
  );
};

export interface LiquidTabItem<K extends string> {
  key: K;
  label: string;
  icon: MedIconName;
}

export function LiquidTabBar<K extends string>({
  items,
  activeKey,
  onSelect,
  accentColor = C.glowCyan,
}: {
  items: LiquidTabItem<K>[];
  activeKey: K;
  onSelect: (k: K) => void;
  accentColor?: string;
}) {
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(10, insets.bottom + 4);

  return (
    <View style={[styles.dockOuter, { paddingBottom: bottomPad }]}>
      <View style={[styles.dockGlass, WEB_GLASS_BLUR as ViewStyle]}>
        {items.map((item) => {
          const active = item.key === activeKey;
          return (
            <Pressable
              key={item.key}
              onPress={() => onSelect(item.key)}
              style={[
                styles.dockItem,
                active && {
                  backgroundColor: `${accentColor}20`,
                  borderColor: `${accentColor}55`,
                },
              ]}
            >
              <MedIcon
                name={item.icon}
                size={16}
                color={active ? '#FFFFFF' : '#94A3B8'}
                badge={false}
              />
              <Text style={[styles.dockLabel, active && { color: '#FFFFFF', fontWeight: '800' }]} numberOfLines={1}>
                {item.label}
              </Text>
              {active && <View style={[styles.dockIndicator, { backgroundColor: accentColor }]} />}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  haloOuterTop: {
    position: 'absolute',
    top: -160,
    right: -140,
    width: 420,
    height: 420,
    borderRadius: 210,
  },
  haloInnerTop: {
    position: 'absolute',
    top: -110,
    right: -90,
    width: 280,
    height: 280,
    borderRadius: 140,
  },
  haloOuterBottom: {
    position: 'absolute',
    bottom: -180,
    left: -140,
    width: 440,
    height: 440,
    borderRadius: 220,
  },
  glassCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    overflow: 'hidden',
  },
  glassTopHighlight: {
    position: 'absolute',
    top: 0,
    left: 16,
    right: 16,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  glowBtn: {
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 13,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    overflow: 'hidden',
  },
  btnSpecular: {
    position: 'absolute',
    top: 0,
    left: 8,
    right: 8,
    height: '44%',
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderTopLeftRadius: 13,
    borderTopRightRadius: 13,
  },
  glowBtnText: {
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  syncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  syncDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  syncPillText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  dockOuter: {
    paddingHorizontal: 12,
    paddingTop: 6,
    backgroundColor: 'transparent',
  },
  dockGlass: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: 'rgba(8, 15, 30, 0.95)',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.18)',
    paddingVertical: 6,
    paddingHorizontal: 6,
  },
  dockItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'transparent',
    gap: 3,
  },
  dockLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#94A3B8',
  },
  dockIndicator: {
    width: 14,
    height: 2.5,
    borderRadius: 2,
    marginTop: 1,
  },
});
