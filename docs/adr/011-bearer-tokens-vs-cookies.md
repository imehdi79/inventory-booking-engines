# ADR-011: Bearer tokens in the demo instead of httpOnly cookies

**Status:** accepted

## Context

The web apps (Cloudflare Pages: `*.pages.dev` and `*.mehdify.com`) call APIs on other origins (`*-api.mehdify.com`). Visitors switch users with one click ("Log in as").

## Decision

- The APIs issue a 1-hour HS256 JWT; the SPA keeps it in memory plus `sessionStorage` and sends `Authorization: Bearer`.
- No refresh tokens; the demo user simply logs in again.
- CORS allowlist from `CORS_ORIGINS`; no credentials mode.

## Why not httpOnly cookies

- Cookies across `pages.dev` and `mehdify.com` are third-party: they need `SameSite=None; Secure` and browsers increasingly block them.
- Bearer tokens make "Log in as" and trying the API in Swagger trivial.

## Consequences

- JavaScript can read the token, so an XSS bug would expose it. Mitigations: strict CSP in `_headers`, React escaping, no third-party scripts, short expiry, fictional data only.
- For a real product: httpOnly `SameSite=Lax` cookies on a shared parent domain, plus CSRF protection.
