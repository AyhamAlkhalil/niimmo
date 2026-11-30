# Welcome to your Lovable project

## Project info

**URL**: https://lovable.dev/projects/8e9e2f9b-7950-413f-adfd-90b0d2663ae1

## How can I edit this code?

There are several ways of editing your application.

**Use Lovable**

Simply visit the [Lovable Project](https://lovable.dev/projects/8e9e2f9b-7950-413f-adfd-90b0d2663ae1) and start prompting.

Changes made via Lovable will be committed automatically to this repo.

**Use your preferred IDE**

If you want to work locally using your own IDE, you can clone this repo and push changes. Pushed changes will also be reflected in Lovable.

The only requirement is having Node.js & npm installed - [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating)

Follow these steps:

```sh
# Step 1: Clone the repository using the project's Git URL.
git clone <YOUR_GIT_URL>

# Step 2: Navigate to the project directory.
cd <YOUR_PROJECT_NAME>

# Step 3: Install the necessary dependencies.
npm i

# Step 4: Start the development server with auto-reloading and an instant preview.
npm run dev
```

**Edit a file directly in GitHub**

- Navigate to the desired file(s).
- Click the "Edit" button (pencil icon) at the top right of the file view.
- Make your changes and commit the changes.

**Use GitHub Codespaces**

- Navigate to the main page of your repository.
- Click on the "Code" button (green button) near the top right.
- Select the "Codespaces" tab.
- Click on "New codespace" to launch a new Codespace environment.
- Edit files directly within the Codespace and commit and push your changes once you're done.

## What technologies are used for this project?

This project is built with:

- Vite
- TypeScript
- React
- shadcn-ui
- Tailwind CSS

## How can I deploy this project?

Simply open [Lovable](https://lovable.dev/projects/8e9e2f9b-7950-413f-adfd-90b0d2663ae1) and click on Share -> Publish.

## Can I connect a custom domain to my Lovable project?

Yes, you can!

To connect a domain, navigate to Project > Settings > Domains and click Connect Domain.

Read more here: [Setting up a custom domain](https://docs.lovable.dev/tips-tricks/custom-domain#step-by-step-guide)

## Backup der Dokumente (Storage)

Die täglichen Datenbank-Backups von Supabase enthalten **nicht** die Dateien im Bucket `dokumente` (unterschriebene
Verträge, Übergabeprotokolle, Mahnungen), nur ihre Metadaten. Eine gelöschte oder überschriebene Datei ist ohne
eigenes Backup endgültig weg. Das Skript `scripts/storage-backup.mjs` sichert den Bucket inkrementell in einen
lokalen Ordner:

```sh
SUPABASE_URL=https://kmtgzrnpitlslivdvlyq.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service-role-key> \
node scripts/storage-backup.mjs /pfad/zum/backup
```

- lädt nur neue oder geänderte Dateien; löscht lokal nie etwas (im Speicher gelöschte Dateien bleiben im Backup)
- legt eine geänderte Datei neben die alte Fassung (`name.bis-JJJJ-MM-TT.pdf`)
- schreibt je Lauf ein Protokoll nach `_protokoll/JJJJ-MM-TT.json` und endet mit Exit-Code 1, wenn etwas fehlt
- der Schlüssel umgeht RLS: nur auf einem vertrauenswürdigen Rechner, nie ins Repository

Empfehlung: täglich per Cron auf einem Rechner des Kunden (oder einem vertraglich abgesicherten Dienst) laufen lassen
und das Ziel zusätzlich extern sichern. Für die Datenbank selbst reichen die Supabase-Backups nur wenige Tage zurück;
für längere Aufbewahrung zusätzlich `supabase db dump --linked` sichern.
