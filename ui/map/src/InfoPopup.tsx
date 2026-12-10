import { Show } from 'solid-js';
import type { Coordinate } from '@tpg-kit/geo';
import { formatCoordinate, googleMapsUrl } from '@tpg-kit/geo';
import { copyToClipboard } from '@tpg-kit/browser';
import { useMapSettings } from './settings';

export interface PopupData {
  coordinate: Coordinate;
  title?: string;
  type?: 'point' | 'midpoint' | 'reflection' | 'target';
  distance?: number;
  description?: string;
  additionalInfo?: { label: string; value: string }[];
}

interface InfoPopupProps {
  data: PopupData | null;
  position: { x: number; y: number } | null;
  onClose: () => void;
}

export function InfoPopup(props: InfoPopupProps) {
  const { formatDistance } = useMapSettings();
  const handleCopy = async () => {
    if (props.data) {
      await copyToClipboard(formatCoordinate(props.data.coordinate.lat, props.data.coordinate.lng, 6));
    }
  };

  const getTypeColor = () => {
    switch (props.data?.type) {
      case 'target':
        return 'text-accent-red';
      case 'midpoint':
        return 'text-accent-green';
      case 'reflection':
        return 'text-accent-orange';
      default:
        return 'text-accent-blue';
    }
  };

  const getTypeLabel = () => {
    switch (props.data?.type) {
      case 'target':
        return 'Target';
      case 'midpoint':
        return 'Midpoint';
      case 'reflection':
        return 'Reflection';
      default:
        return 'Point';
    }
  };

  return (
    <Show when={props.data && props.position}>
      <div
        class="fixed z-[9998] bg-bg-secondary border border-white/10 rounded-lg shadow-xl p-3 min-w-56 max-w-72"
        style={{
          left: `${Math.min(props.position!.x, window.innerWidth - 300)}px`,
          top: `${Math.min(props.position!.y, window.innerHeight - 200)}px`,
        }}
      >
        {/* Header */}
        <div class="flex items-center justify-between mb-2">
          <div class="flex items-center gap-2">
            <span class={`text-xs font-medium px-2 py-0.5 rounded ${getTypeColor()} bg-current/10`}>
              {getTypeLabel()}
            </span>
            <Show when={props.data?.title}>
              <span class="text-sm text-text-primary font-medium">{props.data?.title}</span>
            </Show>
          </div>
          <button
            class="text-text-muted hover:text-text-primary transition-colors"
            onClick={() => props.onClose()}
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Coordinates */}
        <div class="bg-bg-tertiary/50 rounded-lg p-2 mb-2">
          <div class="font-mono text-sm text-text-primary">
            {formatCoordinate(props.data!.coordinate.lat, props.data!.coordinate.lng, 6)}
          </div>
        </div>

        {/* Description */}
        <Show when={props.data?.description}>
          <div class="text-sm text-text-secondary mb-2">
            {props.data?.description}
          </div>
        </Show>

        {/* Distance */}
        <Show when={props.data?.distance !== undefined}>
          <div class="text-xs text-text-muted mb-2">
            Distance: <span class="text-text-secondary">{formatDistance(props.data!.distance!)}</span>
          </div>
        </Show>

        {/* Additional Info */}
        <Show when={props.data?.additionalInfo && props.data.additionalInfo.length > 0}>
          <div class="space-y-1 mb-2">
            {props.data?.additionalInfo?.map(info => (
              <div class="text-xs">
                <span class="text-text-muted">{info.label}:</span>{' '}
                <span class="text-text-secondary">{info.value}</span>
              </div>
            ))}
          </div>
        </Show>

        {/* Actions */}
        <div class="flex gap-2 pt-2 border-t border-white/10">
          <button
            class="flex-1 text-xs px-2 py-1.5 rounded bg-bg-tertiary hover:bg-bg-tertiary/80 text-text-secondary hover:text-text-primary transition-colors flex items-center justify-center gap-1"
            onClick={handleCopy}
          >
            <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
            </svg>
            Copy
          </button>
          <a
            href={googleMapsUrl(props.data!.coordinate.lat, props.data!.coordinate.lng)}
            target="_blank"
            rel="noopener noreferrer"
            class="flex-1 text-xs px-2 py-1.5 rounded bg-bg-tertiary hover:bg-bg-tertiary/80 text-text-secondary hover:text-text-primary transition-colors flex items-center justify-center gap-1"
          >
            <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
            </svg>
            Maps
          </a>
        </div>
      </div>
    </Show>
  );
}
