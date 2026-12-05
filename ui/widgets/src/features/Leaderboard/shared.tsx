import type { JSX } from '@solidjs/web';
import { Show } from 'solid-js';
import { FlagText } from '@tpg-kit/ui';
import { ImagePreview } from '@tpg-kit/ui';
import { isUrl, isImageUrl } from '@tpg-kit/links';
import type { AccentColor } from './LeaderboardContext';

// ============ Accent Color Utilities ============

export interface AccentClasses {
  selected: string;
  highlighted: string;
  badge: string;
  badgeMuted: string;
  text: string;
}

export function getAccentClasses(color: AccentColor): AccentClasses {
  switch (color) {
    case 'blue':
      return {
        selected: 'bg-accent-blue/20 border border-accent-blue/40',
        highlighted: 'bg-accent-blue/5 hover:bg-accent-blue/10',
        badge: 'bg-accent-blue text-white',
        badgeMuted: 'bg-bg-tertiary text-text-muted',
        text: 'text-accent-blue',
      };
    case 'orange':
      return {
        selected: 'bg-accent-orange/20 border border-accent-orange/40',
        highlighted: 'bg-accent-orange/5 hover:bg-accent-orange/10',
        badge: 'bg-accent-orange text-white',
        badgeMuted: 'bg-bg-tertiary text-text-muted',
        text: 'text-accent-orange',
      };
    case 'green':
    default:
      return {
        selected: 'bg-accent-green/20 border border-accent-green/40',
        highlighted: 'bg-accent-green/5 hover:bg-accent-green/10',
        badge: 'bg-accent-green text-white',
        badgeMuted: 'bg-bg-tertiary text-text-muted',
        text: 'text-accent-green',
      };
  }
}

// ============ Rank Badge ============

export interface RankBadgeProps {
  rank: number;
  /** Entity color (player/team) - overrides accent color */
  entityColor?: string;
  isSelected: boolean;
  isHighlighted: boolean;
  accentColor: AccentColor;
}

export function RankBadge(props: RankBadgeProps) {
  const classes = () => getAccentClasses(props.accentColor);

  // If entity has a color (player/team), use that. Otherwise use accent-based styling.
  return (
    <Show
      when={props.entityColor}
      fallback={
        <span
          class={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold flex-shrink-0 ${
            props.isSelected || props.isHighlighted ? classes().badge : classes().badgeMuted
          }`}
        >
          {props.rank}
        </span>
      }
    >
      <span
        class="w-4 h-4 rounded-full flex items-center justify-center text-[9px] font-bold text-white flex-shrink-0"
        style={{ background: props.entityColor }}
      >
        {props.rank}
      </span>
    </Show>
  );
}

// ============ Item Container ============

export interface ItemContainerProps {
  isSelected: boolean;
  isHighlighted: boolean;
  accentColor: AccentColor;
  /** Entity color for border when selected */
  entityColor?: string;
  onClick: () => void;
  children: JSX.Element;
}

export function ItemContainer(props: ItemContainerProps) {
  const classes = () => getAccentClasses(props.accentColor);

  const containerClass = () => {
    if (props.isSelected) {
      // If entity has color, use white bg with colored border
      if (props.entityColor) {
        return 'bg-white/15 border';
      }
      return classes().selected;
    }
    if (props.isHighlighted) {
      return `${classes().highlighted} border border-transparent`;
    }
    return 'hover:bg-white/5 border border-transparent';
  };

  return (
    <div
      class={`px-2 py-1.5 rounded-lg text-xs cursor-pointer transition-all ${containerClass()}`}
      style={{
        'border-color': props.isSelected && props.entityColor ? props.entityColor : undefined,
      }}
      onClick={() => {
        // Don't trigger selection if user is selecting text
        if (window.getSelection()?.toString()) return;
        props.onClick();
      }}
    >
      {props.children}
    </div>
  );
}

// ============ Expanded Section ============

export interface ExpandedSectionProps {
  children: JSX.Element;
}

export function ExpandedSection(props: ExpandedSectionProps) {
  return <div class="mt-2 pt-2 border-t border-white/10 space-y-1 text-[10px]">{props.children}</div>;
}

// ============ Point Detail Row ============

export interface PointDetailRowProps {
  label?: string;
  description?: string;
  location?: string;
  lat: number;
  lng: number;
  dotColor: string;
}

export function PointDetailRow(props: PointDetailRowProps) {
  return (
    <div class="flex items-start gap-1.5">
      <span style={{ color: props.dotColor }}>●</span>
      <div class="min-w-0 flex-1">
        <Show when={props.label}>
          <div class="text-text-secondary">{props.label}</div>
        </Show>
        <Show when={props.description}>
          <Show when={isImageUrl(props.description!)} fallback={<div class="text-text-primary truncate">{props.description}</div>}>
            <ImagePreview url={props.description!} class="max-h-32" />
          </Show>
        </Show>
        <Show when={props.location}>
          <div class="text-text-muted truncate">
            <FlagText text={props.location} />
          </div>
        </Show>
        <div class="font-mono text-text-muted/70">
          {props.lat.toFixed(6)}, {props.lng.toFixed(6)}
        </div>
      </div>
    </div>
  );
}

// ============ Score Display ============

export interface ScoreDisplayProps {
  value: string;
  isHighlighted: boolean;
  accentColor: AccentColor;
}

export function ScoreDisplay(props: ScoreDisplayProps) {
  const classes = () => getAccentClasses(props.accentColor);

  return <span class={`font-medium flex-shrink-0 ${props.isHighlighted ? classes().text : 'text-text-primary'}`}>{props.value}</span>;
}

// ============ Compact Location Display ============

// Leading regional-indicator flag pair (+ trailing space), e.g. "🇱🇹 ".
const FLAG_EMOJI_REGEX = /^[\u{1F1E6}-\u{1F1FF}]{2}\s*/u;

export function getCompactDisplay(location: string | undefined, description: string | undefined, lat: number, lng: number): string {
  // Prefer the description as the title when present, falling back to the
  // resolved location, then raw coordinates. The visual `truncate` class on the
  // title element keeps long descriptions to a single line. A URL (e.g. an image
  // link) makes a poor human-readable title, so skip it here — it still renders
  // as an image preview in the expanded detail row.
  const title = description && !isUrl(description) ? description : undefined;
  if (title) {
    // The description carries no flag of its own, so borrow the leading flag
    // emoji from the resolved location — FlagText renders it in front of the
    // title just like it did when the location was the label.
    const flag = FLAG_EMOJI_REGEX.test(title) ? '' : (location?.match(FLAG_EMOJI_REGEX)?.[0] ?? '');
    return flag + title;
  }
  return location || `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}
