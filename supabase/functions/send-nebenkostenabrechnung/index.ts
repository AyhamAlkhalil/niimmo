import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { Buffer } from "node:buffer";
import nodemailer from "npm:nodemailer@6.9.10";
// Firmendaten aus _shared/firma.ts statt einer eigenen Kopie (Abnahmeprüfung 30.11.2026, Befund 2.4); Mailtext und
// Zustellprüfung in mailText.ts, damit Vitest sie prüft
import { FIRMA } from "../_shared/firma.ts";
import { dienstSchluessel, oeffentlicherSchluessel } from '../_shared/schluessel.ts';
import {
  absenderAdresse,
  generateEmailHtml,
  geforderteNachzahlung,
  zustellung,
  type AbrechnungsMailDaten,
} from "./mailText.ts";

const ALLOWED_ORIGINS = [
  'https://immobilien-blick-dashboard.lovable.app',
  'https://id-preview--8e9e2f9b-7950-413f-adfd-90b0d2663ae1.lovable.app',
  'https://dashboard.niimmo.de',
];

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
  };
}

interface NebenkostenAbrechnungEmailRequest extends AbrechnungsMailDaten {
  /** Alle Vertragspartner. `recipientEmail` bleibt für Altaufrufe unterstützt. */
  recipientEmails?: string[];
  recipientEmail?: string;
  pdfBase64: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function json(body: unknown, status: number, corsHeaders: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// ── Mail-Protokoll (21.09.2026) ───────────────────────────────────────────────
// Betreff und Text entstanden bisher nur hier und waren nach dem Versand weg.
// Jede Mail wird deshalb vor dem Versand gespeichert und danach auf `gesendet`
// oder `fehler` gesetzt. Scheitert das Protokollieren, wird trotzdem versendet:
// ein fehlendes Protokoll ist ärgerlich, eine nicht versendete Mail schlimmer.
async function mailVormerken(
  client: ReturnType<typeof createClient>,
  eintrag: Record<string, unknown>,
): Promise<string | null> {
  try {
    const { data, error } = await client.from('mails').insert(eintrag).select('id').single();
    if (error) {
      console.error('[mails] Vormerken fehlgeschlagen:', error.message);
      return null;
    }
    return (data as { id?: string } | null)?.id ?? null;
  } catch (fehler) {
    console.error('[mails] Vormerken fehlgeschlagen:', fehler instanceof Error ? fehler.message : 'unbekannt');
    return null;
  }
}

async function mailAbschliessen(
  client: ReturnType<typeof createClient>,
  id: string | null,
  status: 'gesendet' | 'fehler',
  fehlertext?: string,
): Promise<void> {
  if (!id) return;
  try {
    await client
      .from('mails')
      .update({
        status,
        gesendet_am: status === 'gesendet' ? new Date().toISOString() : null,
        fehler: fehlertext ?? null,
      })
      .eq('id', id);
  } catch (fehler) {
    console.error('[mails] Abschluss fehlgeschlagen:', fehler instanceof Error ? fehler.message : 'unbekannt');
  }
}

/** Grobe Klartextfassung des HTML-Briefs, damit das Protokoll lesbar ist. */
function htmlZuText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6]|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: { ...corsHeaders, 'Access-Control-Allow-Methods': 'POST, OPTIONS' } });
  }

  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405, corsHeaders);
  }

  // Nur Admins dürfen Post an Mieter auslösen. Ohne diese Prüfung könnte jeder
  // eingeloggte Account (auch Hausmeister) beliebige PDFs an beliebige Adressen senden.
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return json({ error: 'Unauthorized' }, 401, corsHeaders);
  }

  const authClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    oeffentlicherSchluessel(),
    { global: { headers: { Authorization: authHeader } } }
  );
  const { data: userData, error: authError } = await authClient.auth.getUser();
  if (authError || !userData.user) {
    return json({ error: 'Unauthorized' }, 401, corsHeaders);
  }

  const serviceClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    dienstSchluessel()
  );
  const { data: isAdmin, error: roleError } = await serviceClient.rpc('is_admin', {
    _user_id: userData.user.id,
  });
  if (roleError || !isAdmin) {
    return json({ error: 'Nur Administratoren dürfen Abrechnungen versenden.' }, 403, corsHeaders);
  }

  try {
    const data: NebenkostenAbrechnungEmailRequest = await req.json();

    const empfaenger = (data.recipientEmails ?? (data.recipientEmail ? [data.recipientEmail] : []))
      .map((mail) => mail.trim())
      .filter((mail) => EMAIL_PATTERN.test(mail));

    if (empfaenger.length === 0) {
      return json({ error: 'Keine gültige Empfängeradresse übergeben' }, 400, corsHeaders);
    }
    if (!data.pdfBase64) {
      return json({ error: 'pdfBase64 ist erforderlich' }, 400, corsHeaders);
    }

    const smtpHost = Deno.env.get('MAHNUNG_SMTP_HOST');
    const smtpPort = parseInt(Deno.env.get('MAHNUNG_SMTP_PORT') || '587');
    const smtpUser = Deno.env.get('MAHNUNG_SMTP_USER');
    const smtpPass = Deno.env.get('MAHNUNG_SMTP_PASS');

    if (!smtpHost || !smtpUser || !smtpPass) {
      return json({ error: 'SMTP nicht konfiguriert' }, 500, corsHeaders);
    }
    // Eigener Absender, wenn eingerichtet; sonst der des Mahnungs-Postfachs (MAHNUNG_SMTP_FROM_EMAIL wie send-mahnung)
    const smtpFrom = absenderAdresse((name) => Deno.env.get(name), smtpUser);

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: { user: smtpUser, pass: smtpPass },
    });

    const pdfBuffer = Buffer.from(data.pdfBase64, 'base64');
    const safeName = data.recipientName.replace(/[^\wÄÖÜäöüß -]/g, '').replace(/\s+/g, '_');
    const filename = `Betriebskostenabrechnung_${data.abrechnungsjahr}_${safeName}.pdf`;

    const betreff = `Betriebskostenabrechnung ${data.abrechnungsjahr} – ${data.einheitBezeichnung}`;
    const htmlBody = generateEmailHtml(data);

    // Die Abrechnung entsteht im Browser und lag bisher nirgends. Fuer das
    // Protokoll wandert sie in den Dokumenten-Bucket; scheitert das, wird
    // trotzdem versendet und nur der Anhangspfad fehlt.
    let anhangPfad: string | null = `mails/${crypto.randomUUID()}.pdf`;
    const { error: ablageFehler } = await serviceClient.storage
      .from('dokumente')
      .upload(anhangPfad, pdfBuffer, { contentType: 'application/pdf', upsert: false });
    if (ablageFehler) {
      console.error('[mails] Anhang konnte nicht abgelegt werden:', ablageFehler.message);
      anhangPfad = null;
    }

    const mailId = await mailVormerken(serviceClient, {
      typ: 'nebenkostenabrechnung',
      status: 'entwurf',
      betreff,
      text: htmlZuText(htmlBody),
      html: htmlBody,
      empfaenger,
      anhang_pfad: anhangPfad,
      anhang_name: filename,
      erstellt_von: userData.user.id,
      nutzlast: {
        abrechnungsjahr: data.abrechnungsjahr,
        einheit: data.einheitBezeichnung,
        saldo: data.saldo,
        // Seit 30.11.2026: was die Mail tatsächlich fordert (Ausschlussfrist § 556 Abs. 3 BGB)
        gefordert: geforderteNachzahlung(data),
      },
    });

    let ergebnis: { angenommen: string[]; abgelehnt: string[] };
    try {
      const info = await transporter.sendMail({
        from: `"${FIRMA.name}" <${smtpFrom}>`,
        // Einwendungen und Rückfragen der Mieter gehören in das Postfach der Verwaltung, nicht in das Mahnpostfach
        replyTo: FIRMA.email,
        to: empfaenger.join(', '),
        subject: betreff,
        html: htmlBody,
        attachments: [
          {
            filename,
            content: pdfBuffer,
            contentType: 'application/pdf',
          },
        ],
      });
      ergebnis = zustellung(empfaenger, info);
    } catch (versandFehler) {
      await mailAbschliessen(
        serviceClient,
        mailId,
        'fehler',
        versandFehler instanceof Error ? versandFehler.message : 'Unbekannter Fehler',
      );
      throw versandFehler;
    }

    // Abgelehnte Empfänger sind nicht zugestellt (Abnahmeprüfung 30.11.2026, Befund 2.4): bis dahin als gesendet gezählt
    if (ergebnis.angenommen.length === 0) {
      await mailAbschliessen(serviceClient, mailId, 'fehler', `Vom Mailserver abgelehnt: ${ergebnis.abgelehnt.join(', ')}`);
      return json(
        { error: `Der Mailserver hat alle Empfänger abgelehnt: ${ergebnis.abgelehnt.join(', ')}`, rejected: ergebnis.abgelehnt },
        502,
        corsHeaders,
      );
    }
    await mailAbschliessen(
      serviceClient,
      mailId,
      'gesendet',
      ergebnis.abgelehnt.length > 0 ? `Vom Mailserver abgelehnt: ${ergebnis.abgelehnt.join(', ')}` : undefined,
    );

    // recipients: nur, wer die Mail angenommen hat (ältere Frontends melden genau diese als Empfänger)
    return json({ success: true, recipients: ergebnis.angenommen, rejected: ergebnis.abgelehnt }, 200, corsHeaders);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unbekannter Fehler';
    console.error('[send-nebenkostenabrechnung]', message);
    // Die Meldung des Mailservers bleibt im Protokoll und in der Tabelle mails (27.10.2026)
    return json({ error: 'Die Abrechnung konnte nicht versendet werden. Einzelheiten stehen im Protokoll der Function.' }, 500, corsHeaders);
  }
});
