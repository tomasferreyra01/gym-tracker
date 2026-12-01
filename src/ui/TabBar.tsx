import type { ReactNode } from 'react';
import { HistoryIcon, LogIcon, ProgressIcon, SettingsIcon } from './shared/icons';

export type Tab = 'log' | 'history' | 'progress' | 'settings';

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'log', label: 'Log', icon: <LogIcon /> },
  { id: 'history', label: 'History', icon: <HistoryIcon /> },
  { id: 'progress', label: 'Progress', icon: <ProgressIcon /> },
  { id: 'settings', label: 'Settings', icon: <SettingsIcon /> },
];

/** `settingsBadge` is the slot for the sync indicator, shown on the Settings tab. */
export function TabBar({ active, onChange, settingsBadge }: { active: Tab; onChange: (t: Tab) => void; settingsBadge?: ReactNode }) {
  return (
    <nav className="tab-bar" aria-label="Main">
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
