import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { Buffer } from "node:buffer";
import nodemailer from "npm:nodemailer@6.9.10";
// Firmendaten aus _shared/firma.ts statt einer eigenen Kopie (Abnahmeprüfung 30.11.2026, Befund 2.4); Mailtext und
// Zustellprüfung in _shared/nebenkostenabrechnungMail.ts, damit Vitest sie prüft
import { FIRMA } from "../_shared/firma.ts";
import { dienstSchluessel, oeffentlicherSchluessel } from '../_shared/schluessel.ts';
import {
  ABRECHNUNG_MAIL_KATALOG,
  ABRECHNUNG_MAIL_SCHLUESSEL,
  absenderAdresse,
  abrechnungsAnhangName,
  abrechnungsMail,
  fremdeEmpfaenger,
  geforderteNachzahlung,
  zustellung,
  type AbrechnungsMailDaten,
} from "../_shared/nebenkostenabrechnungMail.ts";
import { mailNachVorlage, mailvorlageFuerVersand } from '../_shared/vorlageLaden.ts';
import { kiTokenAusKopf, ohneKiRechtMeldung } from '../_shared/kiRechte.ts';
import { mailadressenDerMieter } from '../_shared/namen.ts';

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
  /**
   * Seit 11.12.2026: Vertrag der Abrechnung. Ist er gesetzt, gehen nur Adressen seiner Mieter durch; Claude muss ihn
   * immer nennen. Ältere Frontends schicken ihn nicht.
   */
  mietvertragId?: string;
  /** Nur Claude (19.12.2026): Version der Mailvorlage aus der freigegebenen Vorschau; weicht sie ab, geht nichts raus */
  mailVorlageVersion?: unknown;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  // Claude (Token aus dem OAuth-Ablauf) nur mit dem Recht schreiben_versenden des Kontos, wie send-mahnung und
  // send-kuendigungsbestaetigung (11.12.2026) — geprüft mit dem Token des Nutzers
  const vonClaude = kiTokenAusKopf(authHeader);
  if (vonClaude) {
    const { data: darf, error: rechtFehler } = await authClient.rpc('hat_ki_recht', { p_recht: 'schreiben_versenden' });
    if (rechtFehler || darf !== true) {
      return json({ error: `${ohneKiRechtMeldung('schreiben_versenden')} Es wurde nichts versendet.` }, 403, corsHeaders);
    }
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

    // Seit 11.12.2026: Mit Vertrag nur an dessen Mieter. Vorher ging die Abrechnung an jede übergebene Adresse.
    const mietvertragId = typeof data.mietvertragId === 'string' ? data.mietvertragId.trim() : '';
    if (mietvertragId && !UUID.test(mietvertragId)) {
      return json({ error: 'mietvertragId ist ungültig.' }, 400, corsHeaders);
    }
    if (vonClaude && !mietvertragId) {
      return json({ error: 'Claude muss den Mietvertrag der Abrechnung nennen. Es wurde nichts versendet.' }, 400, corsHeaders);
    }
    if (mietvertragId) {
      const { data: vertragsMieter, error: mieterFehler } = await serviceClient
        .from('mietvertrag_mieter')
        .select('mieter ( hauptmail, weitere_mails )')
        .eq('mietvertrag_id', mietvertragId);
      if (mieterFehler) {
        console.error('[send-nebenkostenabrechnung] Mieter des Vertrags nicht lesbar:', { mietvertragId });
        return json({ error: 'Empfänger konnten nicht geprüft werden. Es wurde nichts versendet.' }, 500, corsHeaders);
      }
      const hinterlegt = mailadressenDerMieter(
        (vertragsMieter ?? []).map((z) => (z as { mieter?: { hauptmail?: string | null; weitere_mails?: string | null } | null }).mieter ?? {}),
      );
      if (hinterlegt.length === 0) {
        return json({ error: 'Am Mietvertrag ist keine Mailadresse hinterlegt. Es wurde nichts versendet.' }, 404, corsHeaders);
      }
      if (fremdeEmpfaenger(empfaenger, hinterlegt).length > 0) {
        return json({ error: 'Mindestens eine Adresse ist an diesem Mietvertrag nicht hinterlegt. Bitte zuerst in den Mieterdaten eintragen. Es wurde nichts versendet.' }, 403, corsHeaders);
      }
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
    // Betreff und Anhangname seit 11.12.2026 aus _shared (die Versand-Vorschau des MCP-Servers zeigt dieselben)
    const filename = abrechnungsAnhangName(data.abrechnungsjahr, data.recipientName);
    // Wortlaut nach der aktiven Schreibvorlage (19.12.2026); ohne sie wird nichts versendet
    const mailvorlage = await mailvorlageFuerVersand(serviceClient, ABRECHNUNG_MAIL_SCHLUESSEL, ABRECHNUNG_MAIL_KATALOG, data.mailVorlageVersion);
    if ('fehler' in mailvorlage) return json({ error: mailvorlage.fehler }, mailvorlage.status, corsHeaders);
    const mail = mailNachVorlage(() => abrechnungsMail(data, mailvorlage.vorlage));
    if ('fehler' in mail) return json({ error: mail.fehler }, mail.status, corsHeaders);
    const { betreff, html: htmlBody, text: textBody } = mail;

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
      text: textBody,
      html: htmlBody,
      empfaenger,
      anhang_pfad: anhangPfad,
      anhang_name: filename,
      erstellt_von: userData.user.id,
      nutzlast: {
        abrechnungsjahr: data.abrechnungsjahr,
        einheit: data.einheitBezeichnung,
        saldo: data.saldo,
        mietvertrag_id: mietvertragId || null,
        kanal: vonClaude ? 'claude' : 'app',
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
        text: textBody,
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
