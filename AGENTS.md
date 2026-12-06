<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## PrivyChat development

- Work on `main`. Get approval before committing or pushing.
- Use the existing hosted Supabase project. Use the Dashboard for manual execution of reviewed, version-controlled migrations. Do not connect to or change the project automatically.
- Keep RLS enabled. Get explicit approval for destructive operations. Keep backups, inspection exports, and secrets private. Never put privileged credentials in client code.
- Preserve the existing UI, routes, and working behavior. Keep implementation within the approved phase. Use native platform capabilities where practical and get approval before adding paid infrastructure.
- See [Hosted database workflow](docs/hosted-database.md) for inspection, migration tracking, and recovery.
