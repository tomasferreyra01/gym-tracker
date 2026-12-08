import { AccountSettings } from './AccountSettings';
import { RestSettings } from './RestSettings';
import { SyncSettings } from './SyncSettings';
import { RoutineSettings } from './RoutineSettings';

export function SettingsScreen() {
  return (
    <div className="screen">
      <header className="screen-head">
        <h1>Settings</h1>
      </header>
      <RoutineSettings />
      <RestSettings />
      <AccountSettings />
      <SyncSettings />
    </div>
  );
}
