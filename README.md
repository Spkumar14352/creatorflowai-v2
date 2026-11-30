# CreatorFlowAI V2 by ProdXStore

From idea to ready-to-publish content.

This checkout is the Phase 0 foundation. The root page exposes the adaptive appearance picker and local Supabase configuration status.

## Develop locally

Use Node 24.22.3 from `.nvmrc` and npm. Run from the repository root.

```sh
npm ci
npm run dev
npm run check
```

Open the local address printed by Vite. `npm run check` runs ESLint, Vitest, TypeScript, and the Vite production build. `npm run preview` serves the generated `dist/` locally. GitHub Actions runs the same checks on pushes and pull requests.

## Connect a new Supabase staging project

1. Create a dedicated V2 project in Supabase. In the project's **Connect** dialog or API settings, copy its project URL and its **publishable** key.
2. Copy `.env.example` to `.env.local` and populate `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Use the HTTPS project origin and the `sb_publishable_` key. Keep secret keys, service-role credentials, and database passwords in trusted server environments. Vite embeds browser variables in the build.
3. Restart Vite, or rebuild the app if serving a production build. The home page reports **Configured locally** after initializing the client. Live verification requires the new project and a separate request to it.
4. Read the [Phase 1 SQL review](docs/PHASE_0.md#phase-1-migration-review) before using SQL Editor. Wait for Phase 0 approval and use the dedicated staging project.

## References

- [Phase 0 architecture and SQL review](docs/PHASE_0.md)
- [Phased roadmap](docs/PHASES.md)
- [Design index](docs/DESIGN_INDEX.md) and [approved tokens](design/design-tokens.json)
- [Database handoff](docs/DATABASE.md)
- [Original package README](docs/handoff/README.md)

The original handoff describes the complete design package. This Part 01 delivery supplies Dashboard, Create Project and Projects Workspace prototypes, 13 screenshots, the standalone Phase 1 migration, the combined six-phase SQL reference and the post-install catalog checks. Treat references for later modules and standalone migrations as awaiting future deliveries. Build and deploy from `dist/`.
