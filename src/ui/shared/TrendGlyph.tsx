import type { Trend } from '../../workout/domain/dashboard';
import { TrendDownIcon, TrendFlatIcon, TrendUpIcon } from './icons';

const LABEL: Record<Trend, string> = { up: 'Sube', flat: 'Sin cambios', down: 'Baja' };

/** Direction against the previous session: accent when up, muted otherwise (a dip is not an alarm). */
export function TrendGlyph({ trend, size = 16 }: { trend: Trend; size?: number }) {
  const Glyph = trend === 'up' ? TrendUpIcon : trend === 'down' ? TrendDownIcon : TrendFlatIcon;
  return (
    <span className={`trend trend-${trend}`} role="img" aria-label={LABEL[trend]}>
      <Glyph size={size} />
    </span>
  );
}
