import { useEffect, useState } from 'react';
import { LogScreen } from './log/LogScreen';
import { createServices, ServicesContext, type Services } from './services';
import { SettingsScreen } from './settings/SettingsScreen';
import { Placeholder } from './shared/Placeholder';
import { TabBar, type Tab } from './TabBar';

export function App() {
  const [services, setServices] = useState<Services | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('log');

  useEffect(() => {
    createServices().then(setServices, (e: unknown) => setError(String(e)));
  }, []);

  if (error) return <p className="muted pad">Could not open local storage: {error}</p>;
  if (!services) return <p className="muted pad">Loading…</p>;

  return (
    <ServicesContext.Provider value={services}>
      <main>
        {tab === 'log' && <LogScreen />}
        {tab === 'history' && <Placeholder title="History" note="Coming soon." />}
        {tab === 'progress' && <Placeholder title="Progress" note="Coming soon." />}
        {tab === 'settings' && <SettingsScreen />}
      </main>
      <TabBar active={tab} onChange={setTab} />
    </ServicesContext.Provider>
  );
}
