import { AccountSection, SignOutSection } from './AccountSettings';
import { ImportSettings } from './ImportSettings';
import { RestSettings } from './RestSettings';
import { RoutineSettings } from './RoutineSettings';

export function SettingsScreen() {
  return (
    <div className="screen">
      <header className="screen-head">
        <h1>Ajustes</h1>
      </header>
      <AccountSection />
      <RoutineSettings />
      <RestSettings />
      <ImportSettings />
      <SignOutSection />
    </div>
  );
}
