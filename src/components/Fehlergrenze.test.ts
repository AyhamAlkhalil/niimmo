/**
 * Globale Fehlergrenze (Abnahmeprüfung 30.11.2026, Abschnitt 6): verständliche Meldung, „Neu laden“, kein Stacktrace.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { FehlerAnzeige, Fehlergrenze, istLadefehlerNachVeroeffentlichung } from './Fehlergrenze';

describe('Fehlergrenze', () => {
  it('erkennt ein nach der Veröffentlichung fehlendes Teilpaket', () => {
    expect(istLadefehlerNachVeroeffentlichung(new TypeError('Failed to fetch dynamically imported module: https://x/assets/a.js'))).toBe(true);
    expect(istLadefehlerNachVeroeffentlichung(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(istLadefehlerNachVeroeffentlichung({ name: 'ChunkLoadError', message: 'Loading chunk 7 failed.' })).toBe(true);
    expect(istLadefehlerNachVeroeffentlichung(new TypeError("Cannot read properties of undefined (reading 'name')"))).toBe(false);
    expect(istLadefehlerNachVeroeffentlichung(null)).toBe(false);
  });

  it('wechselt bei einem Fehler auf die Ersatzanzeige', () => {
    expect(Fehlergrenze.getDerivedStateFromError(new Error('x'))).toEqual({ fehler: true, neueVersion: false });
    expect(Fehlergrenze.getDerivedStateFromError(new TypeError('Failed to fetch dynamically imported module'))).toEqual({
      fehler: true,
      neueVersion: true,
    });
  });

  it('zeigt Meldung und „Neu laden“, aber weder Fehlertext noch Stacktrace', () => {
    const html = renderToStaticMarkup(createElement(FehlerAnzeige, { neueVersion: false }));
    expect(html).toContain('Hier ist etwas schiefgelaufen');
    expect(html).toContain('Neu laden');
    expect(html).toContain('Zur Startseite');
    expect(html).toContain('role="alert"');
    expect(html).not.toMatch(/at \w+ \(|Error:|stack/i);
    expect(renderToStaticMarkup(createElement(FehlerAnzeige, { neueVersion: true }))).toContain('neue Version');
  });

  it('umschließt die ganze Anwendung', () => {
    const main = readFileSync('src/main.tsx', 'utf-8');
    expect(main).toMatch(/<Fehlergrenze>\s*<App \/>\s*<\/Fehlergrenze>/);
  });
});
