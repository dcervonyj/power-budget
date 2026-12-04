# Privacy Policy

**Power Budget**
Effective date: 4 December 2026

Web app: https://app.power-budget.com · API: https://api.power-budget.com · Site: https://power-budget.com

## 1. Who We Are

Power Budget ("we", "us", "our") is a personal finance application that helps households track budgets and bank transactions. This Privacy Policy explains how we collect, use, and protect your personal data in accordance with the General Data Protection Regulation (EU) 2016/679 ("GDPR") and applicable national data protection laws.

**Data Controller:** Power Budget (contact: privacy@power-budget.com)

<!-- TODO: confirm the mailbox privacy@power-budget.com exists and is monitored; confirm the legal name and postal address of the controller. -->

---

## 2. What Data We Collect

### 2.1 Account Data

- Email address (required for account creation and notifications)
- Password hash (Argon2 — we never store raw passwords)
- Google account identifier (only if you sign in with Google)
- TOTP secret (stored encrypted at rest using AES-256-GCM)
- Preferred locale and base currency

### 2.2 Household & Budget Data

- Household name and member relationships
- Budget plans, planned items, and categories
- Category privacy preferences (set per category by each household member)
- Manually entered transactions and notes

### 2.3 Bank Connection Data (if you connect a bank)

- Bank provider name and account identifiers from Enable Banking (PSD2)
- Consent tokens (stored encrypted at rest — we never store your bank login credentials)
- Transaction data imported from your bank: date, amount, currency, description, merchant name

### 2.4 Technical Data

- Hashed IP address (for audit log context — never stored in raw form)
- User-agent class (browser family only, not full string)
- Session tokens (short-lived JWT; refresh tokens stored as hashes in Redis)
- Sentry error reports (anonymised before sending — email and IP stripped)

### 2.5 Audit Log

We maintain an append-only audit log of every data-changing action in your household. This log records: action type, actor (you or a household member), affected entity, and timestamp. The audit log is retained indefinitely in MVP (subject to review at v3).

---

## 3. Legal Basis for Processing

| Data                        | Legal Basis                                                         |
| --------------------------- | ------------------------------------------------------------------- |
| Account data                | Contract performance (Art. 6(1)(b))                                 |
| Bank connection data        | Consent (Art. 6(1)(a)) — you explicitly connect each bank           |
| Budget and transaction data | Contract performance (Art. 6(1)(b))                                 |
| Audit log                   | Legitimate interests — security and fraud prevention (Art. 6(1)(f)) |
| Notification emails         | Contract performance / legitimate interests                         |
| Error reporting (Sentry)    | Legitimate interests — service reliability                          |

---

## 4. How We Use Your Data

- **Core service:** Store and display your budget plans, transactions, and category aggregates
- **Bank sync:** Fetch transactions automatically every 4 hours from connected bank accounts via Enable Banking
- **Notifications:** Send email alerts for over-budget categories, weekly spending digests (opt-out available), and bank-reconnect reminders
- **Security:** Maintain audit logs, detect anomalous access patterns, enforce multi-tenancy (your data is never visible to other households)
- **Reliability:** Anonymised crash reports via Sentry to improve the application

---

## 5. Data Sharing and Processors

We do not sell your personal data. We use the processors below. Each is bound by a data processing agreement or equivalent terms.

| Processor                          | Purpose                                                               | Data categories                                                     | Location                                      |
| ---------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------- |
| Render (Render Services, Inc.)     | Hosting of the API and background worker (`api.power-budget.com`)     | All data in transit and in memory                                   | Frankfurt, Germany (EU)                       |
| Neon (Neon, Inc.)                  | Managed PostgreSQL database                                           | All household, account and budget data (sensitive fields encrypted) | TODO: confirm Neon region (expected EU)       |
| Cloudflare (Cloudflare, Inc.)      | Web hosting (Cloudflare Pages, `app.power-budget.com`), DNS and proxy | IP address and request metadata of web visitors; the static web app | Global edge network                           |
| Resend (Resend, Inc.)              | Transactional email: sign-in links, verification, invites, alerts     | Email address, notification content                                 | USA (SCCs)                                    |
| Sentry (Functional Software, Inc.) | Error monitoring for API, web and mobile                              | Anonymised crash data (email and IP stripped)                       | EU (Germany)                                  |
| Enable Banking (EU)                | PSD2 bank data aggregation                                            | Bank consent, account identifiers, transactions                     | EU                                            |
| National Bank of Poland (NBP)      | Public exchange rates                                                 | None of your data; we only download public rates                    | Poland                                        |
| Google (Google LLC)                | Optional "Sign in with Google"                                        | Google ID token, email address                                      | TODO: confirm location and transfer mechanism |
| Redis (Render Key Value)           | Job queue, refresh-token and cache store                              | Hashed refresh tokens, job metadata                                 | Frankfurt, Germany (EU)                       |
| Better Stack                       | Uptime monitoring of public URLs                                      | None of your data (probes `/health` and the web URL)                | TODO: confirm location                        |

<!-- TODO: Redis provider conflict: render.yaml declares a Render Key Value instance, docs/mvp/BACKLOG.md (INF-010) says Upstash via Render env. Confirm which is live and fix the row above. -->
<!-- TODO: ANTHROPIC_API_KEY is set on Render but no code calls Anthropic yet. If AI categorisation sends transaction text to Anthropic before launch, add it here with purpose, data and location. -->
<!-- TODO: WiseBankConnector still exists in packages/backend; confirm Wise is not offered to users at launch, otherwise add Wise Payments Ltd. -->

US transfers rely on Standard Contractual Clauses (SCCs).

---

## 6. Data Retention

| Category                | Retention Period                                       |
| ----------------------- | ------------------------------------------------------ |
| Active account data     | For the lifetime of the account                        |
| Deleted household data  | 30-day soft-hold, then hard-deleted (see §8)           |
| Audit log               | Indefinite in MVP; anonymised if actor account deleted |
| Bank connection tokens  | Deleted immediately on disconnection                   |
| Exported data artifacts | 24 hours (signed URL TTL)                              |

---

## 7. Your Rights

Under GDPR you have the right to:

- **Access** your data — `GET /me/data-export` generates a full JSON export of all household data within 72 hours
- **Rectification** — update your profile via Settings
- **Erasure** — `DELETE /households/:id` triggers the deletion process described in §8
- **Restriction** — contact privacy@power-budget.com
- **Portability** — your data export is in machine-readable JSON format
- **Withdraw consent** — disconnect any bank account at any time; this revokes consent and deletes the consent token
- **Complain** — to your national supervisory authority (e.g., UODO in Poland, ICO in the UK)

To exercise rights not available via in-app self-service, email privacy@power-budget.com with subject "GDPR Request — [right]".

---

## 8. Security

- **Encryption at rest:** Sensitive fields (bank tokens, TOTP secrets) use AES-256-GCM. They are encrypted with a master key (KEK) held as a secret in the hosting environment; there is no per-user key.
- **Encryption in transit:** TLS 1.2+ everywhere; Cloudflare in front of the web app.
- **Access control:** Postgres Row-Level Security enforces per-household data isolation as defence-in-depth, in addition to application-level household scoping.
- **TOTP step-up:** Sensitive actions (connect/disconnect bank, change email, request data export) require re-verification of TOTP within the last 5 minutes.

---

## 9. Cookies and Local Storage

We do not use tracking cookies. We use `localStorage` in the web application for:

- JWT access token (cleared on logout)
- Locale preference (`pb_locale`)
- Theme preference

---

## 10. Children

Power Budget is not directed at children under 18. We do not knowingly collect data from children.

---

## 11. Changes to This Policy

We will notify you by email at least 30 days before any material change to this policy. Continued use after the effective date constitutes acceptance.

---

## 12. Contact

**Data Controller:** Power Budget
**Email:** privacy@power-budget.com
**DPO:** Not required at current scale — contact general privacy address above.
