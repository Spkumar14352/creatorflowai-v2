# Phase 7A security findings

| Severity | Baseline finding | Phase 7A outcome |
| --- | --- | --- |
| High | Workspace spending preferences did not enforce credit limits | Per-generation, project, UTC day and UTC month caps enforced on existing platform reservations. Independent-session staging races remain an acceptance gate. |
| High | Platform MFA gate existed without an in-app TOTP enrollment workflow | Enrollment, challenge and factor management implemented. Real hosted Auth assurance and recovery remain release gates. |
| High | Team management lacked verified-recipient invitations | Hashed, expiring, revocable links, transactional acceptance and durable issuance limits implemented. Delivery is manual. |
| High | Local tests alone could not attest to deployed isolation and operational configuration | Both install paths tested locally and a read-only hosted preflight supplied. Hosted isolation, worker and payment acceptance remain open. |
| Medium | Several JSON APIs did not bound request streams before parsing | Shared bounded parsing with type and UTF-8 checks added. |
| Medium | Media signing relied on scoped metadata without validating its object namespace | Canonical path checks and denial tests added. Legacy paths require review. Already issued links retain their 60-second lifetime. |
| Medium | Workers accepted more FFmpeg demuxers than used by supported assets | Approved demuxers and local protocols applied. Dedicated worker resource and network limits require hosted evidence. |
| Medium | Hosted header protections and local secret checks were incomplete | Headers configured, CSP report-only, CI scans currently tracked files and browser build output. The scan is pattern-based and does not cover repository history or all formats. |
| Medium | Account deletion lacked a dependency review | Added scoped generation/reservation and sole-owner review. Other dependencies and legal retention still require operator review. |
| Medium | Per-workflow hard caps lack trusted paid workflow attribution | Unavailable. No UI presents a configurable hard cap for it. |
| Low | Readiness labels could be confused with proof of configuration | Administrator panel distinguishes observed database facts from staging evidence. |

No critical finding was confirmed in the scope tested. Release still requires hosted Auth and account recovery, live RLS/Storage revocation, independent transaction races, worker restrictions and checkout verification. Provider capabilities, production activation, global rate limits and automatic privacy deletion remain outside the verified set. See [acceptance instructions](STAGING_ACCEPTANCE.md).
