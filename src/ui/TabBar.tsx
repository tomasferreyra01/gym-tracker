import type { CSSProperties, ReactNode } from 'react';
import { HistoryIcon, LogIcon, ProgressIcon, SettingsIcon } from './shared/icons';

export type Tab = 'log' | 'history' | 'progress' | 'settings';

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'log', label: 'Registrar', icon: <LogIcon /> },
  { id: 'history', label: 'Historial', icon: <HistoryIcon /> },
  { id: 'progress', label: 'Progreso', icon: <ProgressIcon /> },
  { id: 'settings', label: 'Ajustes', icon: <SettingsIcon /> },
];

/** Floating tab bar; `settingsBadge` is the slot for the sync indicator, shown on the Settings tab. */
export function TabBar({ active, onChange, settingsBadge }: { active: Tab; onChange: (t: Tab) => void; settingsBadge?: ReactNode }) {
  const position = { '--n': TABS.length, '--i': TABS.findIndex((t) => t.id === active) } as CSSProperties;
  return (
    <nav className="tab-bar" aria-label="Principal" style={position}>
      <span className="tab-indicator" aria-hidden="true" />
      {TABS.map((t) => (
        <button key={t.id} type="button" className={t.id === active ? 'tab active' : 'tab'} aria-current={t.id === active ? 'page' : undefined} onClick={() => onChange(t.id)}>
          <span className="tab-icon">
            {t.icon}
            {t.id === 'settings' && settingsBadge}
          </span>
          {t.label}
        </button>
      ))}
    </nav>
  );
}
