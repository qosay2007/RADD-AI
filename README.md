# RADD AI | ردّ

Arabic-first subscription service with English public pages and role-specific business, platform and affiliate workspaces. The Node web service runs on Render. PostgreSQL holds platform data in the private radd schema. The WhatsApp pilot uses Baileys. Do not sell an uptime guarantee on Free compute.

## Running

Use Node 22 or later. Install with npm install and run npm start. npm test runs an isolated PostgreSQL-compatible integration suite with PGlite. No live payment or provider account is used in the suite.

Set DATABASE_URL to the application database login on the server. Managed production uses RADD_SCHEMA_MANAGED=true and separate operator-applied migrations. For a new self-managed database, startup can create the schema and the non-login tenant role using a migration-capable connection. Do not expose the radd schema through PostgREST. Store WA_SESSION_KEY as 32 random bytes encoded in base64. Preserve this key across deploys and back it up in a secret manager. The bundled public Supabase Root 2021 CA comes from supabase/instantdb-to-supabase, src/workflow/supabase-ca.ts.

## First owner

In a trusted terminal with this checkout and a private DATABASE_URL, set RADD_SCHEMA_MANAGED=true, RADD_ADMIN_EMAIL and RADD_ADMIN_PASSWORD (at least 14 characters). Run npm run admin once. Use a password manager or hidden input to populate secrets. Unset both bootstrap variables after success. The command refuses to elevate an existing email address. Use a distinct owner login.

## External services

Configure AI_API_KEY for OpenAI or GROQ_API_KEY for Groq. Select the matching model and per-million-token input/output rates in JOD in the admin settings. SMTP_URL and MAIL_FROM enable password-reset email. Supply a real CliQ destination before collecting transfers. Review proof against the receiving account before approval. Positive confirmations update subscription, invoice and referral commission in one transaction. Financial amounts are stored in fils. Initial quotas and a zero affiliate percentage are operational defaults editable by the owner.

## Backup and recovery

Use a trusted machine with PostgreSQL tools matching the server and an operator connection. Export with pg_dump --schema=radd --format=custom --no-owner --file=radd.dump using PGDATABASE or PGSERVICE for connection details. Encrypt the dump immediately and retain it in access-controlled storage separate from Render. Keep the WhatsApp encryption key separately. Restore to a separate private database with the required roles and compare tenant, invoice and message counts before directing production traffic to it. Automated offsite backup and recovery drills require a configured destination.

## Verification boundaries

The public example café uses explicitly labeled fictional information. Real AI replies require provider credentials. Pairing requires a consenting WhatsApp device. Free Render sleep interrupts the socket. An incoming photo caption can be processed as text. Uncaptioned photos and audio are flagged for staff. Media transcription, image recognition, automatic refunds and continuous operation are not advertised as verified features.

For the first owner on mobile, open the RADD AI project SQL Editor as the project owner. Run the following with your own email, open the returned private one-time link within 15 minutes and choose your password. Multiple people should never share that link.

    select radd.issue_owner_invite('your-email@example.com');

This operation is available to the database operator. The application login and tenant roles cannot issue invitations.

The owner can download an encrypted logical backup in Admin > Backups. Use a separate passphrase and keep it offline. For local verification, set RADD_BACKUP_PASSWORD and run node scripts/read-backup.js input.enc new-output.json. For full disaster recovery use pg_dump as described above.
