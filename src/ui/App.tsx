import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LogScreen } from './log/LogScreen';
import { ProgressScreen } from './progress/ProgressScreen';
import { notices, useNotice } from './notices';
import { attachSyncTriggers, createServices, ServicesContext, useAccountState, useSyncStatus, type Services } from './services';
import { gateDecision } from '../account/application/gate';
import { SignInScreen } from './auth/SignInScreen';
import { RestTimerPill } from './rest/RestTimerPill';
import { SettingsScreen } from './settings/SettingsScreen';
import { HistoryScreen } from './history/HistoryScreen';
import { Brand } from './shared/Brand';
import { SyncIndicator } from './shared/SyncIndicator';
import { TabBar, type Tab } from './TabBar';


export function App() {
  const [services, setServices] = useState<Services | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('log');

  useEffect(() => {
    createServices().then(setServices, (e: unknown) => setError(String(e)));
  }, []);

  useEffect(() => (services ? attachSyncTriggers(services.sync) : undefined), [services]);

  // Restores the stored session and follows sign-ins and sign-outs for as long as the app runs.
  useEffect(() => {
    if (!services) return undefined;
    void services.account.start();
    return services.account.stop;
  }, [services]);

  // Safety net: a rejected promise nobody handled is most likely a failed local write.
  useEffect(() => {
    const onRejection = (event: PromiseRejectionEvent) => notices.reportError(event.reason);
    window.addEventListener('unhandledrejection', onRejection);
    return () => window.removeEventListener('unhandledrejection', onRejection);
  }, []);

  if (error) {
    return (
      <>
        <NoticeBanner />
        <p className="muted pad">No se pudo abrir el almacenamiento local: {error}</p>
      </>
    );
  }
  if (!services) {
    return (
      <>
        <NoticeBanner />
        <LoadingScreen />
      </>
    );
  }

  return (
    <ServicesContext.Provider value={services}>
      <Gate tab={tab} onTab={setTab} />
    </ServicesContext.Provider>
  );
}

/** Sign-in comes first: with accounts available, nothing but the sign-in screen shows until there is a session. */
function Gate({ tab, onTab }: { tab: Tab; onTab: (t: Tab) => void }) {
  const decision = gateDecision(useAccountState());
  if (decision === 'open') return <Shell tab={tab} onTab={onTab} />;
  return (
    <>
      <Ambient />
      <NoticeBanner />
      {decision === 'loading' ? <LoadingScreen /> : <SignInScreen />}
    </>
  );
}

/** The loading state is centered like the sign-in card, so the two never jump around. */
function LoadingScreen() {
  return (
    <main className="signin">
      <p className="muted signin-loading" role="status">
        Cargando…
      </p>
    </main>
  );
}

/** Soft accent glow drifting behind everything; cards are tinted glass over it. */
function Ambient() {
  return (
    <div className="ambient" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}

function NoticeBanner() {
  const notice = useNotice();
  if (!notice) return null;
  return (
    <div className="banner" role="alert">
      <span>{notice.text}</span>
      {notice.reload ? (
        <button type="button" onClick={() => window.location.reload()}>
          Recargar
        </button>
      ) : (
        <button type="button" onClick={notices.dismiss}>
          Cerrar
        </button>
      )}
    </div>
  );
}

/**
 * Screens stay mounted once shown and are only hidden while another tab is active, so a set
 * being typed, the open exercise or the chosen day survive both a tab switch and a background
 * sync. Each screen reloads its data when it becomes active or when sync changed local data.
 */
function Shell({ tab, onTab }: { tab: Tab; onTab: (t: Tab) => void }) {
  const status = useSyncStatus();
  const [visited, setVisited] = useState<ReadonlySet<Tab>>(() => new Set([tab]));
  const scroll = useRef<Partial<Record<Tab, number>>>({});
  const shown = useRef(tab);

  const switchTab = (next: Tab) => {
    scroll.current[tab] = window.scrollY;
    if (!visited.has(next)) setVisited(new Set([...visited, next]));
    onTab(next);
  };

  // All screens share the page scroll: restore each tab's own position when it comes back.
  useLayoutEffect(() => {
    if (shown.current === tab) return;
    shown.current = tab;
    window.scrollTo(0, scroll.current[tab] ?? 0);
  }, [tab]);

  const pane = (id: Tab) => ({ hidden: tab !== id, 'data-tab': id });
  const data = (id: Tab) => ({ active: tab === id, dataVersion: status.dataVersion });

  return (
    <>
      <Ambient />
      <NoticeBanner />
      <main>
        <Brand />
        <div {...pane('log')}>
          <LogScreen {...data('log')} />
        </div>
        {visited.has('history') && (
          <div {...pane('history')}>
            <HistoryScreen {...data('history')} />
          </div>
        )}
        {visited.has('progress') && (
          <div {...pane('progress')}>
            <ProgressScreen {...data('progress')} />
          </div>
        )}
        {visited.has('settings') && (
          <div {...pane('settings')}>
            <SettingsScreen />
          </div>
        )}
      </main>
      <RestTimerPill />
      <TabBar active={tab} onChange={switchTab} settingsBadge={<SyncIndicator status={status} />} />
    </>
  );
}
