import { lazy, Suspense, useEffect, useState } from 'react';
import { LogScreen } from './log/LogScreen';
import { attachSyncTriggers, createServices, ServicesContext, useSyncStatus, type Services } from './services';
import { SettingsScreen } from './settings/SettingsScreen';
import { HistoryScreen } from './history/HistoryScreen';
import { SyncIndicator } from './shared/SyncIndicator';
import { TabBar, type Tab } from './TabBar';

const ProgressScreen = lazy(() => import('./progress/ProgressScreen'));

export function App() {
  const [services, setServices] = useState<Services | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('log');

  useEffect(() => {
    createServices().then(setServices, (e: unknown) => setError(String(e)));
  }, []);

  useEffect(() => (services ? attachSyncTriggers(services.sync) : undefined), [services]);

  if (error) return <p className="muted pad">Could not open local storage: {error}</p>;
  if (!services) return <p className="muted pad">Loading…</p>;

  return (
    <ServicesContext.Provider value={services}>
      <Shell tab={tab} onTab={setTab} />
    </ServicesContext.Provider>
  );
}

function Shell({ tab, onTab }: { tab: Tab; onTab: (t: Tab) => void }) {
  const status = useSyncStatus();
  return (
    <>
      {/* Data screens remount when a pull brought in remote changes, so they show fresh data. */}
      <main>
        {tab === 'log' && <LogScreen key={status.dataVersion} />}
        {tab === 'history' && <HistoryScreen key={status.dataVersion} />}
        {tab === 'progress' && (
          <Suspense fallback={<p className="muted pad">Loading…</p>}>
            <ProgressScreen key={status.dataVersion} />
          </Suspense>
        )}
        {tab === 'settings' && <SettingsScreen />}
      </main>
      <TabBar active={tab} onChange={onTab} settingsBadge={<SyncIndicator status={status} />} />
    </>
  );
}
