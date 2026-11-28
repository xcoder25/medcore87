/** Shared Modern Dark Obsidian + Glass design tokens — MedCore Mobile */
export const C = {
  // Deep Obsidian Surfaces
  canvas: '#050A15',
  canvasAlt: '#091224',
  surface: '#0C162B',
  surfaceElevated: '#12203B',
  glass: 'rgba(13, 22, 42, 0.90)',
  glassStrong: 'rgba(16, 27, 50, 0.96)',
  glassSoft: 'rgba(255, 255, 255, 0.05)',
  glassBorder: 'rgba(148, 163, 184, 0.16)',
  glassRim: 'rgba(255, 255, 255, 0.14)',

  // Semantic Clinical Tokens
  primary: '#2563EB',
  primarySoft: 'rgba(37, 99, 235, 0.16)',
  teal: '#14B8A6',
  tealSoft: 'rgba(20, 184, 166, 0.16)',
  bg: '#050A15',
  card: '#0D172C',
  text: '#F8FAFC',
  textDark: '#0F172A',
  muted: '#94A3B8',
  subtle: '#64748B',
  border: 'rgba(148, 163, 184, 0.18)',

  // Luminous Accents
  glowCyan: '#22D3EE',
  glowBlue: '#38BDF8',
  glowEmerald: '#10B981',
  glowViolet: '#8B5CF6',
  glowAmber: '#F59E0B',
  glowRose: '#F43F5E',

  // Status
  danger: '#FB7185',
  dangerSoft: 'rgba(244, 63, 94, 0.14)',
  success: '#34D399',
  successSoft: 'rgba(16, 185, 129, 0.14)',
  warning: '#FBBF24',
  warningSoft: 'rgba(245, 158, 11, 0.14)',
  purple: '#A78BFA',
  purpleSoft: 'rgba(139, 92, 246, 0.16)',
  orange: '#FB923C',
  orangeSoft: 'rgba(251, 146, 60, 0.14)',
};

export type PropsWithBack = { onBack?: () => void };
