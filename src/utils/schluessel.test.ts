import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { neuerSchluessel, schluesselAus } from '../../supabase/functions/_shared/schluessel.ts';

describe('API-Schlüssel der Edge Functions', () => {
  it('nimmt den neuen Schlüssel vor dem alten', () => {
    const env: Record<string, string> = {
      SUPABASE_SECRET_KEYS: '{"default":"sb_secret_neu"}',
      SUPABASE_SERVICE_ROLE_KEY: 'eyJalt',
      SUPABASE_PUBLISHABLE_KEYS: '{"default":"sb_publishable_neu"}',
      SUPABASE_ANON_KEY: 'eyJanon',
    };
    expect(schluesselAus((n) => env[n])).toEqual({ dienst: 'sb_secret_neu', oeffentlich: 'sb_publishable_neu' });
  });

  it('fällt auf die alten Schlüssel zurück, solange keine neuen angelegt sind', () => {
    const env: Record<string, string> = {
      SUPABASE_SECRET_KEYS: '{}',
      SUPABASE_SERVICE_ROLE_KEY: 'eyJalt',
      SUPABASE_PUBLISHABLE_KEYS: '{}',
      SUPABASE_ANON_KEY: 'eyJanon',
    };
    expect(schluesselAus((n) => env[n])).toEqual({ dienst: 'eyJalt', oeffentlich: 'eyJanon' });
  });

  it('nimmt nach dem Austausch eines Secret Keys den verbleibenden, auch ohne Namen default', () => {
    expect(neuerSchluessel('{"backup2026":"sb_secret_b"}')).toBe('sb_secret_b');
    expect(neuerSchluessel('{"default":"sb_secret_a","zweit":"sb_secret_b"}')).toBe('sb_secret_a');
    expect(neuerSchluessel('kein json')).toBeNull();
    expect(neuerSchluessel('{"default":""}')).toBeNull();
    expect(neuerSchluessel(undefined)).toBeNull();
  });

  it('keine Edge Function liest die alten Schlüssel noch direkt', () => {
    const wurzel = join(__dirname, '../../supabase/functions');
    const treffer: string[] = [];
    for (const name of readdirSync(wurzel)) {
      if (name === '_shared') continue;
      const datei = join(wurzel, name, 'index.ts');
      if (!existsSync(datei)) continue;
      const text = readFileSync(datei, 'utf8');
      if (/Deno\.env\.get\(\s*['"]SUPABASE_(SERVICE_ROLE|ANON)_KEY['"]/.test(text)) treffer.push(name);
    }
    expect(treffer).toEqual([]);
  });

  it('die App nutzt den Publishable Key, nicht den alten anon-JWT', () => {
    const text = readFileSync(join(__dirname, '../integrations/supabase/client.ts'), 'utf8');
    expect(text).toMatch(/const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_/);
  });
});
