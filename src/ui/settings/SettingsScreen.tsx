import { SyncSettings } from './SyncSettings';
import { TemplateEditor } from './TemplateEditor';

export function SettingsScreen() {
  return (
    <div className="screen">
      <header className="screen-head">
        <h1>Settings</h1>
      </header>
      <SyncSettings />
      <TemplateEditor />
    </div>
  );
}
