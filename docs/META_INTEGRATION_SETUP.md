# Meta integration prerequisites

Instagram and Facebook publishing and analytics are disabled. The official Meta SDK lists relevant Graph objects. The currently applicable Graph version, credential flow, permission grants, review eligibility, upload/poll contract and metrics were not verified on a staged Meta app.

Before implementation and acceptance, record the staging Meta app ID and version and obtain access to a designated test Facebook Page and a supported Instagram professional account. Use a Meta test app and dedicated test accounts, approved exact HTTPS redirects, minimum permissions, and completion of applicable business and app review. Confirm eligible Page task access, account ownership and consent through Meta's current documentation. Record each granted scope and token expiration. Keep app secrets off Vercel's public environment and out of source control.

Verify a provider-supported, bounded media delivery flow that preserves private originals and authorizes only the approved version. Confirm the provider can retrieve the test artifact without requiring a public Supabase bucket. Publishing, status polling, expiration and reconciliation must be independently demonstrated before enabling either integration. Review data deletion and retention obligations. [Contract sources and status](SOCIAL_PLATFORM_INTEGRATIONS.md)
