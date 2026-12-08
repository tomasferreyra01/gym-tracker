import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseEnv {
  url?: string;
  publishableKey?: string;
}

/**
 * The one Supabase client of the app, or undefined when the build has no project configured (or the
 * URL is unusable): the app then runs without accounts.
 * - The session lives in localStorage (supabase-js default), which is what keeps a PWA signed in.
 * - Sign-in is a typed code, never a link, so nothing is read from the URL.
 * - Only the publishable key is ever used here; it is public and row level security does the protecting.
 */
export function createSupabaseClient(env: SupabaseEnv): SupabaseClient | undefined {
  const url = env.url?.trim();
  const key = env.publishableKey?.trim();
  if (!url || !key) return undefined;
  try {
    return createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  } catch {
    return undefined;
  }
}
