import { getColorForId } from '@tpg-kit/base';
import { initials } from '@tpg-kit/board';

interface AvatarProps {
  name: string;
  /** Stable id so the same player keeps the same colour across views. */
  id: string;
  size?: number;
  class?: string;
}

/**
 * Deterministic initials avatar. We never fetch Discord photos — no PII leaves
 * the client (see the `project_no_server_pii` rule).
 */
export function Avatar(props: AvatarProps) {
  const size = () => props.size ?? 36;
  const color = () => getColorForId(props.id);
  return (
    <div
      class={`flex items-center justify-center rounded-full font-semibold text-white/95 shrink-0 ${props.class ?? ''}`}
      style={{
        width: `${size()}px`,
        height: `${size()}px`,
        'font-size': `${Math.round(size() * 0.36)}px`,
        background: `linear-gradient(135deg, ${color()}, ${color()}99)`,
        'box-shadow': `inset 0 0 0 1px rgba(255,255,255,0.12)`,
      }}
      title={props.name}
    >
      {initials(props.name)}
    </div>
  );
}
