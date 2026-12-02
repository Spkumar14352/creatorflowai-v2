# Local development setup

Use Node 24, npm, FFmpeg and FFprobe on PATH. Install trusted Telugu and other approved fonts separately and set the corresponding `CFA_RENDER_FONT_*` paths for render tests. Ollama is optional. The doctor checks the local inventory without downloading models.

```powershell
npm ci
npm run doctor
npm run dev
npm run db:check
npm run test:workers
npm run workers -- config
powershell -ExecutionPolicy RemoteSigned -File scripts/start-workers.ps1
```

Keep the worker foreground session open. Use Ctrl+C to stop scheduling and drain active work. Run `scripts/worker-status.ps1` in a second shell with the same trusted staging environment. `db:check` uses a Node runner and runs on Windows and Linux.

Keep only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in the Vite setup. Configure server credentials separately for trusted Edge Functions and workers. Browser automation uses a synthetic origin, and Docker integration uses an isolated disposable instance. See [deployment configuration](DEPLOYMENT_RUNBOOK.md).
