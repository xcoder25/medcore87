import React from 'react';
import { StyleSheet, View } from 'react-native';

export type MedIconName =
  | 'shield'
  | 'stethoscope'
  | 'building'
  | 'user-plus'
  | 'users'
  | 'heart'
  | 'calendar'
  | 'clipboard'
  | 'card'
  | 'bell'
  | 'lock'
  | 'sparkles'
  | 'sync'
  | 'activity'
  | 'pill'
  | 'lab'
  | 'arrow-right'
  | 'chevron-right'
  | 'chevron-down'
  | 'back'
  | 'logout'
  | 'grid'
  | 'check'
  | 'settings'
  | 'search'
  | 'close';

interface MedIconProps {
  name: MedIconName;
  size?: number;
  color?: string;
  glowColor?: string;
  badge?: boolean;
}

/**
 * Crisp pure React Native geometric vector icons constructed from native View primitives.
 * Eliminates OS font/Unicode glyph mismatches (missing tofu boxes on Android).
 */
const VectorGlyph: React.FC<{ name: MedIconName; size: number; color: string }> = ({
  name,
  size,
  color,
}) => {
  const s = size;
  const stroke = Math.max(1.8, Math.round(s * 0.12));

  switch (name) {
    case 'stethoscope':
    case 'activity':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: s * 0.78, height: stroke, backgroundColor: color, borderRadius: stroke }} />
          <View
            style={{
              position: 'absolute',
              width: stroke,
              height: s * 0.78,
              backgroundColor: color,
              borderRadius: stroke,
            }}
          />
        </View>
      );

    case 'shield':
      return (
        <View
          style={{
            width: s * 0.76,
            height: s * 0.84,
            borderWidth: stroke,
            borderColor: color,
            borderTopLeftRadius: s * 0.18,
            borderTopRightRadius: s * 0.18,
            borderBottomLeftRadius: s * 0.44,
            borderBottomRightRadius: s * 0.44,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <View style={{ width: s * 0.24, height: s * 0.24, borderRadius: s, backgroundColor: color }} />
        </View>
      );

    case 'building':
      return (
        <View
          style={{
            width: s * 0.74,
            height: s * 0.82,
            borderWidth: stroke,
            borderColor: color,
            borderRadius: 3,
            padding: Math.max(2, s * 0.1),
            justifyContent: 'space-between',
          }}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <View style={{ width: stroke, height: stroke, backgroundColor: color }} />
            <View style={{ width: stroke, height: stroke, backgroundColor: color }} />
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <View style={{ width: stroke, height: stroke, backgroundColor: color }} />
            <View style={{ width: stroke, height: stroke, backgroundColor: color }} />
          </View>
        </View>
      );

    case 'user-plus':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.36,
              height: s * 0.36,
              borderRadius: s,
              borderWidth: stroke,
              borderColor: color,
              marginBottom: 1,
            }}
          />
          <View
            style={{
              width: s * 0.64,
              height: s * 0.28,
              borderTopLeftRadius: s * 0.25,
              borderTopRightRadius: s * 0.25,
              borderWidth: stroke,
              borderBottomWidth: 0,
              borderColor: color,
            }}
          />
        </View>
      );

    case 'users':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.34,
              height: s * 0.34,
              borderRadius: s,
              borderWidth: stroke,
              borderColor: color,
              marginBottom: 2,
            }}
          />
          <View
            style={{
              width: s * 0.68,
              height: s * 0.28,
              borderTopLeftRadius: s * 0.3,
              borderTopRightRadius: s * 0.3,
              borderWidth: stroke,
              borderColor: color,
            }}
          />
        </View>
      );

    case 'heart':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.56,
              height: s * 0.56,
              backgroundColor: color,
              borderTopLeftRadius: s * 0.14,
              borderTopRightRadius: s * 0.28,
              borderBottomLeftRadius: s * 0.28,
              transform: [{ rotate: '-45deg' }],
            }}
          />
        </View>
      );

    case 'calendar':
      return (
        <View
          style={{
            width: s * 0.78,
            height: s * 0.76,
            borderWidth: stroke,
            borderColor: color,
            borderRadius: 4,
            justifyContent: 'flex-start',
          }}
        >
          <View style={{ height: stroke, backgroundColor: color, marginTop: s * 0.2 }} />
        </View>
      );

    case 'clipboard':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.36,
              height: stroke * 1.4,
              backgroundColor: color,
              borderRadius: 2,
              marginBottom: -1,
            }}
          />
          <View
            style={{
              width: s * 0.68,
              height: s * 0.72,
              borderWidth: stroke,
              borderColor: color,
              borderRadius: 3,
              padding: 3,
              justifyContent: 'space-evenly',
            }}
          >
            <View style={{ height: 1.6, backgroundColor: color, borderRadius: 1 }} />
            <View style={{ height: 1.6, backgroundColor: color, borderRadius: 1, width: '75%' }} />
          </View>
        </View>
      );

    case 'card':
      return (
        <View
          style={{
            width: s * 0.86,
            height: s * 0.62,
            borderWidth: stroke,
            borderColor: color,
            borderRadius: 4,
            justifyContent: 'flex-start',
          }}
        >
          <View style={{ height: stroke * 1.3, backgroundColor: color, marginTop: s * 0.14 }} />
        </View>
      );

    case 'bell':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.6,
              height: s * 0.58,
              borderTopLeftRadius: s * 0.3,
              borderTopRightRadius: s * 0.3,
              borderWidth: stroke,
              borderColor: color,
            }}
          />
          <View style={{ width: s * 0.76, height: stroke, backgroundColor: color, borderRadius: 2 }} />
        </View>
      );

    case 'lock':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.44,
              height: s * 0.3,
              borderTopLeftRadius: s * 0.25,
              borderTopRightRadius: s * 0.25,
              borderWidth: stroke,
              borderBottomWidth: 0,
              borderColor: color,
            }}
          />
          <View
            style={{
              width: s * 0.68,
              height: s * 0.46,
              borderRadius: 3,
              borderWidth: stroke,
              borderColor: color,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <View style={{ width: stroke, height: s * 0.16, backgroundColor: color }} />
          </View>
        </View>
      );

    case 'sparkles':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.54,
              height: s * 0.54,
              borderWidth: stroke,
              borderColor: color,
              transform: [{ rotate: '45deg' }],
              borderRadius: 2,
            }}
          />
        </View>
      );

    case 'sync':
      return (
        <View
          style={{
            width: s * 0.74,
            height: s * 0.74,
            borderRadius: s,
            borderWidth: stroke,
            borderColor: color,
            borderTopColor: 'transparent',
          }}
        />
      );

    case 'pill':
      return (
        <View
          style={{
            width: s * 0.76,
            height: s * 0.38,
            borderRadius: s,
            borderWidth: stroke,
            borderColor: color,
            transform: [{ rotate: '-35deg' }],
            overflow: 'hidden',
            flexDirection: 'row',
          }}
        >
          <View style={{ flex: 1, backgroundColor: color }} />
          <View style={{ flex: 1 }} />
        </View>
      );

    case 'lab':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: s * 0.34, height: stroke, backgroundColor: color }} />
          <View
            style={{
              width: s * 0.26,
              height: s * 0.28,
              borderLeftWidth: stroke,
              borderRightWidth: stroke,
              borderColor: color,
            }}
          />
          <View
            style={{
              width: s * 0.64,
              height: s * 0.36,
              borderBottomLeftRadius: 6,
              borderBottomRightRadius: 6,
              borderWidth: stroke,
              borderTopWidth: 0,
              borderColor: color,
            }}
          />
        </View>
      );

    case 'grid':
      return (
        <View style={{ width: s * 0.74, height: s * 0.74, justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <View style={{ width: s * 0.3, height: s * 0.3, borderWidth: stroke, borderColor: color, borderRadius: 2 }} />
            <View style={{ width: s * 0.3, height: s * 0.3, borderWidth: stroke, borderColor: color, borderRadius: 2 }} />
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <View style={{ width: s * 0.3, height: s * 0.3, borderWidth: stroke, borderColor: color, borderRadius: 2 }} />
            <View style={{ width: s * 0.3, height: s * 0.3, borderWidth: stroke, borderColor: color, borderRadius: 2 }} />
          </View>
        </View>
      );

    case 'check':
      return (
        <View
          style={{
            width: s * 0.66,
            height: s * 0.36,
            borderLeftWidth: stroke * 1.15,
            borderBottomWidth: stroke * 1.15,
            borderColor: color,
            transform: [{ rotate: '-45deg' }, { translateY: -s * 0.06 }],
          }}
        />
      );

    case 'chevron-right':
    case 'arrow-right':
      return (
        <View
          style={{
            width: s * 0.44,
            height: s * 0.44,
            borderTopWidth: stroke * 1.1,
            borderRightWidth: stroke * 1.1,
            borderColor: color,
            transform: [{ rotate: '45deg' }, { translateX: -s * 0.08 }],
          }}
        />
      );

    case 'chevron-down':
      return (
        <View
          style={{
            width: s * 0.44,
            height: s * 0.44,
            borderBottomWidth: stroke * 1.1,
            borderRightWidth: stroke * 1.1,
            borderColor: color,
            transform: [{ rotate: '45deg' }, { translateY: -s * 0.08 }],
          }}
        />
      );

    case 'back':
      return (
        <View
          style={{
            width: s * 0.44,
            height: s * 0.44,
            borderBottomWidth: stroke * 1.1,
            borderLeftWidth: stroke * 1.1,
            borderColor: color,
            transform: [{ rotate: '45deg' }, { translateX: s * 0.08 }],
          }}
        />
      );

    case 'logout':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.72,
              height: s * 0.72,
              borderRadius: s,
              borderWidth: stroke,
              borderColor: color,
              borderTopColor: 'transparent',
            }}
          />
          <View
            style={{
              position: 'absolute',
              top: s * 0.08,
              width: stroke,
              height: s * 0.38,
              backgroundColor: color,
              borderRadius: stroke,
            }}
          />
        </View>
      );

    case 'search':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.56,
              height: s * 0.56,
              borderRadius: s,
              borderWidth: stroke,
              borderColor: color,
              transform: [{ translateX: -s * 0.08 }, { translateY: -s * 0.08 }],
            }}
          />
          <View
            style={{
              position: 'absolute',
              bottom: s * 0.14,
              right: s * 0.14,
              width: s * 0.3,
              height: stroke,
              backgroundColor: color,
              borderRadius: stroke,
              transform: [{ rotate: '45deg' }],
            }}
          />
        </View>
      );

    case 'close':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.72,
              height: stroke,
              backgroundColor: color,
              borderRadius: stroke,
              transform: [{ rotate: '45deg' }],
            }}
          />
          <View
            style={{
              position: 'absolute',
              width: s * 0.72,
              height: stroke,
              backgroundColor: color,
              borderRadius: stroke,
              transform: [{ rotate: '-45deg' }],
            }}
          />
        </View>
      );

    case 'settings':
    default:
      return (
        <View
          style={{
            width: s * 0.72,
            height: s * 0.72,
            borderRadius: s,
            borderWidth: stroke,
            borderColor: color,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <View style={{ width: s * 0.24, height: s * 0.24, borderRadius: s, backgroundColor: color }} />
        </View>
      );
  }
};

export const MedIcon: React.FC<MedIconProps> = ({
  name,
  size = 18,
  color = '#E0F2FE',
  glowColor = '#38BDF8',
  badge = true,
}) => {
  if (!badge) {
    return <VectorGlyph name={name} size={size} color={color} />;
  }

  const box = Math.round(size * 2.05);
  return (
    <View
      style={[
        styles.medallion,
        {
          width: box,
          height: box,
          borderRadius: Math.round(box * 0.34),
          borderColor: `${glowColor}55`,
          backgroundColor: `${glowColor}1E`,
        },
      ]}
    >
      <View style={[styles.specularRim, { borderRadius: Math.round(box * 0.34) }]} />
      <VectorGlyph name={name} size={size} color={color} />
    </View>
  );
};

const styles = StyleSheet.create({
  medallion: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    overflow: 'hidden',
  },
  specularRim: {
    position: 'absolute',
    top: 0,
    left: 2,
    right: 2,
    height: '44%',
    backgroundColor: 'rgba(255,255,255,0.10)',
  },
});

export default MedIcon;
