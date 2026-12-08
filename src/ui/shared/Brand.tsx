import { LogIcon } from './icons';

export function Brand() {
  return (
    <p className="brand">
      <LogIcon size={18} />
      <span>
        Lif<span className="brand-light">track</span>
      </span>
    </p>
  );
}
