import { describe, expect, it } from 'vitest';
import { alteFassungName, authHeader, entscheide, istOrdner, sichererPfad } from './storageBackupLogik.mjs';

describe('Storage-Backup', () => {
  it('schickt neue Schlüssel nur im apikey-Header, alte zusätzlich als Bearer', () => {
    expect(authHeader('sb_secret_abc')).toEqual({ apikey: 'sb_secret_abc' });
    expect(authHeader('eyJhbGciOi.x.y')).toEqual({ apikey: 'eyJhbGciOi.x.y', Authorization: 'Bearer eyJhbGciOi.x.y' });
  });

  it('lässt keinen Pfad aus dem Zielordner heraus', () => {
    expect(sichererPfad('mietvertraege/abc/vertrag.pdf')).toBe('mietvertraege/abc/vertrag.pdf');
    expect(sichererPfad('../etc/passwd')).toBeNull();
    expect(sichererPfad('a/../../b')).toBeNull();
    expect(sichererPfad('/absolut')).toBeNull();
    expect(sichererPfad('a//b')).toBeNull();
    expect(sichererPfad('a\\b')).toBeNull();
    expect(sichererPfad('')).toBeNull();
  });

  it('lädt neue Dateien, überspringt gleiche, legt geänderte als neue Fassung ab', () => {
    expect(entscheide({ groesse: 10 }, null)).toBe('laden');
    expect(entscheide({ groesse: 10 }, { groesse: 10 })).toBe('ueberspringen');
    expect(entscheide({ groesse: 11 }, { groesse: 10 })).toBe('neue-fassung');
    expect(entscheide({ groesse: null }, { groesse: 10 })).toBe('ueberspringen');
  });

  it('benennt die alte Fassung mit Datum vor der Endung', () => {
    expect(alteFassungName('a/b/bericht.pdf', '2026-11-30')).toBe('a/b/bericht.bis-2026-11-30.pdf');
    expect(alteFassungName('ohneendung', '2026-11-30')).toBe('ohneendung.bis-2026-11-30');
    expect(alteFassungName('.versteckt', '2026-11-30')).toBe('.versteckt.bis-2026-11-30');
  });

  it('erkennt Ordner an fehlender id', () => {
    expect(istOrdner({ name: 'x', id: null })).toBe(true);
    expect(istOrdner({ name: 'x', id: 'uuid' })).toBe(false);
  });
});
