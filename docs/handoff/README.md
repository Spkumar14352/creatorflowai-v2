# CreatorFlowAI V2 — repository-ready design and database handoff

CreatorFlowAI by ProdXStore — From Idea to Ready-to-Publish Content.

This is a greenfield handoff package for a proposed private repository `spkumar14352/creatorflowai-v2`, not a deployed or production-ready application. It contains 25 HTML design prototypes, 242 screen images, design tokens, phased implementation guidance and proposed SQL. No old repository/database was modified. Remote repository creation is not performed.

## Start here
1. Sign into GitHub with `spkumar14352`, create a **private empty** repository `creatorflowai-v2` (do not initialize README, license or gitignore if pushing this folder).
2. Extract the ZIP. Open terminal in the extracted `creatorflowai-v2-handoff` folder; configure Git identity if requested. Run:
   ```
   git init -b main
   git add .
   git commit -m "Add approved CreatorFlowAI V2 design and database handoff"
   git remote add origin https://github.com/spkumar14352/creatorflowai-v2.git
   git push -u origin main
   ```
   Authenticate through GitHub's supported Git credential flow. Do not paste tokens into chat or commit them. If using GitHub CLI instead, authenticate then create/push a private repo using `gh repo create spkumar14352/creatorflowai-v2 --private --source=. --push` after the commit (instead of creating the remote manually).
3. Create a separate new Supabase project; read [database setup](../DATABASE.md). Apply Phase 1 SQL only after review; later phases in order. Never run on legacy.
4. Open a coding workspace with new repo write access, paste [master prompt](../MASTER_IMPLEMENTATION_PROMPT.md). Start Phase 0 and approve each phase.
5. Build the actual React app in the repo. The prototypes are UI references; do not turn them into public production pages.

## Files
- `design/prototypes/`: 25 standalone HTML reference screens
- `design/screens/`: available PNG screenshots
- `design/design-tokens.json`: approved adaptive theme
- `docs/PHASES.md`: eight gated phases, including setup and release
- `docs/DESIGN_INDEX.md`: module reference mapping
- `docs/MASTER_IMPLEMENTATION_PROMPT.md`: instructions for coding assistant
- `docs/DATABASE.md`: migration and security guide
- `supabase/migrations/`: six ordered SQL files
- `supabase/ALL_PHASES.sql`: alternative combined SQL (do not run alongside individual files)
- `supabase/tests/catalog_checks.sql`: read-only checks after full install
- `.env.example`: public frontend configuration placeholders only

## Verification and limitations
Archive completeness and SQL text checks performed; no PostgreSQL execution, live Supabase connectivity, GitHub push, React build, or end-to-end tests performed. The schema and designs are proposed baselines. Full accessibility, security, provider integration, and business logic tests are required before release.
