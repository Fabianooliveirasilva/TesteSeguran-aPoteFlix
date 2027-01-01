# Security audit and remediation: Flix de Pote

**English** · [Español](INFORME.es.md) · [Português](RELATORIO.pt-BR.md)

**Date:** 1 January 2027 · **Audited commit:** `e1652de` · **Commit with all fixes:** `e3c83e3`

## Summary

Flix de Pote is a streaming service built to be attacked: a local lab with four security flaws that the user switches on one at a time. That raises a question this audit set out to answer: **when every flaw is switched off, is the app actually safe, and do the flaws stay contained?**

- **25 findings:** 12 vulnerabilities, 8 hardening items and 5 functional defects. None was critical or high.
- **All 25 are resolved:** 24 in code, through pull requests, and one by updating Node on the audit machine.
- **The test suite grew from 11 to 63 tests**, and CI runs it on three Node versions for every pull request.
- **The four intentional flaws are still there.** They are the purpose of the lab, and all 16 on/off combinations behaved as expected.

![Flix de Pote catalogue](images/catalog.jpg)

## Authorship

- **The lab** was created by Douglas Lockshield and is published under the [MIT licence](../LICENSE).
- **The audit, fixes, new tests and CI** are by Fabiano Oliveira Silva, working with Claude Code, an AI coding agent. Fabiano set the scope and rules, authorised each stage, approved the business rules and merged every pull request. The AI agents ran the analysis and wrote the code, the tests and this report.

## Scope and rules

The audit covered the 18 API endpoints, the browser interface, the SQLite database, the 68 locked packages and the start-up scripts. It ran on a local copy, on `127.0.0.1`, with fictional data.

Rules agreed beforehand: no external targets, no destructive tests, no brute force against real services, and no code changes until the findings had been reported and the fixes authorised.

## Method

1. **Plan first.** The plan was approved before any test ran.
2. **Ten specialised reviews:** architecture, OWASP, API, frontend, backend, database, supply chain, infrastructure, business logic and quality assurance.
3. **Independent validation.** The last review tried to disprove the others. No finding was fully refuted, but five were narrowed because they overstated the risk.
4. **Tools as support.** Semgrep, Gitleaks, npm audit, Trivy and OSV reported no issues. Every finding came from reading the code and testing the running app.
5. **Fix and retest.** Attacks were repeated against the fixed code, in Chromium and over HTTP.

## Results

| Severity | Localhost | Exposed on a network |
|---|---:|---:|
| CRITICAL | 0 | 0 |
| HIGH | 0 | 0 |
| MEDIUM | 0 | 3 |
| LOW | 7 | 14 |
| INFORMATIONAL | 13 | 3 |

Each finding has two ratings because the risk depends on where the app runs. The table leaves out the five functional defects. Where a rating is lower than its CVSS score suggests, the reason is context: fictional data and a published password.

## Findings in detail

These screenshots come from real runs: the same script against the original code and against the fixed code.

### POTE-007: changing a victim's plan from another port

The session cookie used `SameSite=Strict`, which looks like enough protection against forged requests. It is not: browsers ignore the port when deciding what counts as the same site. Any page served from another port on the same machine could act as the logged-in user.

**Test:** João starts on the paid Pote Família plan, and a page on another port sends a single request.

| Before | After |
|---|---|
| ![Subscription page showing the account moved to the Free plan](images/csrf-before.jpg) | ![Subscription page showing the account still on Pote Família](images/csrf-after.jpg) |

*Before, João loses the paid plan. After, the request gets 403 and the plan is kept.*

**Fix ([#1](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/1)):** the server refuses writes from another origin, using headers that page scripts cannot forge. Excerpt from [src/app.js](../src/app.js):

```js
const site = req.headers['sec-fetch-site'];
if (site && site !== 'same-origin' && site !== 'none') return true;
```

When that header is missing, the server compares `Origin` with `Host`.

### POTE-008: the app answers to any name

The server accepted any `Host` header. That is a prerequisite for DNS rebinding, in which a malicious site points its own domain at the victim's machine.

**Test:** the browser opens the app as `http://evil.example` and tries to log in.

| Before | After |
|---|---|
| ![The app, logged in, served under the name evil.example](images/host-before.jpg) | ![JSON error saying the Host is not allowed](images/host-after.jpg) |

*Before, login works under the attacker's name. After, the server answers 403, "Host não permitido" ("Host not allowed").*

**Fix ([#2](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/2)):** an allowlist in [src/network.js](../src/network.js). Only the prerequisite was demonstrated; the full attack, with a real DNS change, was not tested.

### POTE-009: the app inside someone else's page

Another site could display the logged-in app in a frame, which is the basis of clickjacking.

| Before | After |
|---|---|
| ![Another site showing the logged-in app inside a frame](images/iframe-before.jpg) | ![Another site showing an empty frame](images/iframe-after.jpg) |

*The yellow bar belongs to the simulated attacker's page. After the fix, the browser refuses to load the app in the frame.*

**Fix ([#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6)):** `frame-ancestors 'none'` and `X-Frame-Options: DENY`.

### POTE-011: a logout that did not happen

If the logout request failed, the interface still showed the login screen. On a shared computer, the user would walk away with the session open.

| Before | After |
|---|---|
| ![Login screen with no warning](images/logout-before.jpg) | ![Catalogue with a warning that logout failed and the account is still connected](images/logout-after.jpg) |

*The same network failure in both runs. After the fix, the message says that logging out failed and the account is still connected.*

**Fix ([#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3)):** the screen only changes once the server confirms the logout.

### POTE-017: losing paid days without warning

Not a vulnerability, but a business rule that hurt the customer: changing plan discarded the remaining days and said nothing.

| Before | After |
|---|---|
| ![Checkout with no mention of lost days](images/plan-change-before.jpg) | ![Checkout warning that 30 days of Pote Família will be lost](images/plan-change-after.jpg) |

*After the fix, the checkout states that the change discards 30 days of Pote Família, and asks for confirmation.*

**Fix ([#7](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/7)):** a warning and a confirmation in the interface. Calling the API directly still does not ask.

### POTE-005: one login freezes everyone

Password checking ran synchronously, so the whole server stopped during each login. While 10 logins were running, a static page took **410 ms**. With the fix, it took **11 ms**.

**Fix ([#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3)):** asynchronous scrypt, with at most two checks at a time and a bounded queue, in [src/passwords.js](../src/passwords.js). The limit matters: without it, logins would take the threads Node also uses to read files.

### POTE-012: the vulnerable server that would not die

Closing an exercise abruptly could leave the vulnerable server running unnoticed. The first fix relied on signals and failed when `npm` itself was killed, because the intermediate shell does not forward them. The final version watches the parent process and exits when it disappears ([src/parent.js](../src/parent.js), [#4](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/4)).

## All findings

INFO stands for INFORMATIONAL. A dash means that CVSS or a pull request does not apply.

| ID | Finding | Type | OWASP 2021 | Localhost | Network | CVSS 3.1 | Fix | PR |
|---|---|---|---|---|---|---|---|---|
| POTE-001 | Safe mode silently inherits `LAB_*` flaws | Vulnerability | A05 | LOW | MEDIUM | – | `npm start` ignores inherited variables and the terminal states the active mode | [#1](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/1) |
| POTE-002 | Network exposure through `HOST` with no safeguard | Vulnerability | A05 / A02 / A07 | INFO | MEDIUM | 6.3 | External `HOST` requires `--allow-lan`; always refused while a flaw is on | [#2](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/2) |
| POTE-003 | Any user can wipe everyone's data | Vulnerability | A01 | INFO | MEDIUM | 4.6 | Reset only works when the server listens on localhost; otherwise 403 | [#7](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/7) |
| POTE-004 | No limit on login attempts | Vulnerability | A07 | INFO | LOW | 4.3 | Blocked for up to 5 min after 10 failures per account and IP, or 30 per IP | [#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3) |
| POTE-005 | Login blocks the whole server | Vulnerability | A04 | INFO | LOW | 4.3 | Asynchronous scrypt with a bounded queue | [#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3) |
| POTE-006 | Session never expires on the server | Vulnerability | A07 | INFO | LOW | 4.2 | Server-side expiry after 7 days | [#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3) |
| POTE-007 | CSRF from another port on the same host | Vulnerability | A01 | LOW | LOW | 4.2 | Writes from another origin get 403 | [#1](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/1) |
| POTE-008 | Arbitrary `Host` accepted (DNS rebinding prerequisite) | Vulnerability | A05 | LOW | LOW | 5.0 | Only IP addresses, `localhost` and the configured name are accepted | [#2](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/2) |
| POTE-009 | No protection against framing | Hardening | A05 | INFO | LOW | 3.1 | `frame-ancestors 'none'` and `X-Frame-Options: DENY` | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-010 | Client errors become 500 and flood the log | Vulnerability | A05 | INFO | LOW | 0.0 | Malformed input returns 4xx with no stack trace in the log | [#4](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/4) |
| POTE-011 | Failed logout looks successful | Vulnerability | A07 | LOW | LOW | 2.9 | The interface reports the failure and keeps the account visible | [#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3) |
| POTE-012 | Vulnerable server left running as an orphan | Vulnerability | A05 | LOW | LOW | – | The server exits with whoever started it, including through `npm` | [#4](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/4) |
| POTE-013 | Sessions readable in the database file | Hardening | A02 | INFO | LOW | 4.4 | Only the SHA-256 of each token is stored; file mode 0600 | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-014 | Security events are not logged | Hardening | A09 | INFO | LOW | – | Structured JSON log without passwords, tokens or emails | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-015 | Orders and sessions grow without limit | Vulnerability | A04 | INFO | LOW | 3.5 | Pending order reused; 50 orders listed; 20 sessions per account | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-016 | Coupon reactivates an expired expensive plan | Functional defect | A04 | INFO | INFO | – | With an expired plan, the coupon grants the basic paid plan | [#7](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/7) |
| POTE-017 | Changing plan discards the remaining days | Functional defect | A04 | INFO | LOW | – | The interface states the days lost and asks for confirmation | [#7](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/7) |
| POTE-018 | `DB_PATH` can damage another project's database | Hardening | A04 | LOW | LOW | – | A foreign database is refused before any write | [#4](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/4) |
| POTE-019 | Seed and migrations are not atomic | Hardening | A04 / A08 | LOW | LOW | – | Creation and migration run in a single transaction | [#4](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/4) |
| POTE-020 | App does not start on Node 22, despite the README | Functional defect | A05 | MEDIUM | MEDIUM | – | Supported versions corrected: Node 24.12+, or 25.1+ on line 25 | [#1](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/1) |
| POTE-021 | Test accounts share the same salt and hash | Hardening | A02 | INFO | INFO | – | One salt per account | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-022 | Private responses without `no-store` | Hardening | A05 | INFO | INFO | – | The API answers with `Cache-Control: no-store` | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-023 | Two processes on one database cause 500 | Functional defect | A04 | INFO | INFO | – | One database per exercise and a lock wait of up to 2 s | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-024 | End-of-month subscription overflows | Functional defect | A04 | INFO | INFO | – | Expiry clamped to the last day of the month | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-025 | Node runtime missing recent security fixes | Hardening | A06 | INFO | INFO | – | Audit machine updated to Node 26.15.1; no code change | – |

PRs #2, #3 and #4 reached `main` through [#5](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/5).

## What held up

These attacks failed both before and after the fixes:

- accessing another user's orders or data;
- SQL injection, stored XSS and path traversal;
- changing one's own plan through the profile, with the exercise off;
- redeeming a coupon or paying an order twice: 30 simultaneous requests, one success;
- opening Premium content with a Free account.

## Tests and CI

| | Before | After |
|---|---:|---:|
| Automated tests | 11 | 63 |
| CI checks per pull request | 0 | 4 |

The 63 tests pass on Node 24.12.0, 25.1.0, 26.13.1 and 26.15.1. The database was also tested outside the suite: 38 forced shutdowns during creation, and all 38 databases recovered.

The [workflow](../.github/workflows/testes.yml) runs the suite on three Node versions and checks the dependencies for known flaws and valid signatures. It has read-only permission, and its actions are pinned by commit.

![GitHub Actions run with four successful jobs](images/github-actions.jpg)

![List of merged pull requests](images/pull-requests.jpg)

## Lessons learned

- **A test must fail before the fix.** One migration test passed even against the old code. It was rewritten until it caught the defect.
- **Stacked pull requests need care.** PRs #2 to #4 were merged into intermediate branches, so their fixes were missing from `main`. Checking `main` after the merge exposed this, and [#5](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/5) solved it. Every later PR targeted `main` directly.
- **Clean tools do not mean a clean app.** The scanners found nothing, and the audit found 25 items.

## Limits

**An absence of findings does not prove security.** The following were not verified:

- the app exposed on a real network, and the full DNS rebinding attack;
- browsers other than Chromium;
- sustained load;
- the source code of the 68 packages;
- the orphan-process fix on Windows.

Three side effects of the exercises remain open. They only occur with a flaw switched on: one account can redeem the same coupon repeatedly in the race condition mode, a redemption in progress survives a data reset, and the exposed stream tokens are predictable.

The app is still a training lab: the test password is public and there is no TLS. It should not be exposed to a network.

## Reproduce it

Requires Node.js 24.12 or later (25.1 or later on line 25).

```bash
git clone https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix.git
cd TesteSeguran-aPoteFlix
npm ci
npm test
```

To see the original code, use `git checkout e1652de`.

## Skills demonstrated

- **Application security:** OWASP Top 10, CVSS 3.1, CSRF, DNS rebinding, clickjacking, sessions, rate limiting.
- **Backend:** Node.js, Express, SQLite, transactions, concurrency.
- **Quality:** regression tests, real-browser validation, GitHub Actions, dependency auditing.
- **Process:** scoping, risk prioritisation, work through pull requests, and directing AI agents with human approval at each stage.
