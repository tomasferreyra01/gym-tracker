/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Supabase project URL (https://<ref>.supabase.co). Accounts are unavailable without it. */
  readonly VITE_SUPABASE_URL?: string;
  /** Supabase publishable (anon-level) key. Public by design: row level security protects the data. */
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
