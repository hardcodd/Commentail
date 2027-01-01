# Access, spam prevention and privacy

## Host access is authoritative

Every request rechecks target existence, Site and visitor permission. Direct URLs
do not bypass restricted Page/object access. Discussion identity includes the Site.
Page targets must remain inside their saved Site's root tree, including capability
access and queued email. When `WAGTAIL_I18N_ENABLED` is true, this also includes
the trees rooted at translations of that Site's homepage, following Wagtail's
multilingual routing. Live-page checks and restrictions apply to the actual target
in its own language tree. A translation of an individual article outside these
home trees does not grant access. Moving a Page outside all allowed trees revokes
access. The same boundaries apply to recent-comment selection.
Protect your object's own view with the same policy as its adapter. Trusted Python
services are not an HTTP admission API; use built-in views for untrusted forms.

## Reaction privacy

Each vote records the account, comment and current choice. The widget exposes
the number of likes and the viewer's own choice. A site can also show that a
page owner or administrator liked a comment. A role can identify a person on a
small site. Enable [approval hearts](Configuration.md#comment-reactions) only
if those users expect their approval to be public.

Voting requires an active account, CSRF-protected POST and current access to the
discussion. Per-Site account and IP budgets use the same fingerprint ledger
and proxy rules as submissions. Turning off voting does not erase existing
votes. Account deletion and comment erasure remove the corresponding votes.

## Spam layers and proxies

Guests use email proof, replaceable CAPTCHA, account/email + IP quotas and optional
request signals. Defaults are missing/blank User-Agent and explicit
`Sec-Fetch-Site: cross-site`; missing Fetch Metadata alone is not suspicious.
Signals send guests to moderation after proof; rule rejection wins in Apply rules.
In adaptive mode, enabled header signals also require CAPTCHA from a guest with
remembered email. `GUEST_CAPTCHA_MODE="always"` checks every guest submission;
registered authors keep their existing behavior.

When an external CAPTCHA is required, JavaScript is required too. The form
explains how to proceed; no arithmetic, email-only or additional moderation-queue
fallback is offered. Lack of JavaScript does not grant a CAPTCHA exemption.
See [provider configuration](Callbacks.md#ready-to-use-providers).

Headers are forgeable, never identity or a replacement for CSRF. Signed-in authors
are unaffected by these guest-only signals. An empty signal list disables them only.

Rate limits use the direct peer by default. Add only actual immediate proxy networks
to `TRUSTED_PROXIES`; never trust every internet address. Forwarded headers influence
client IP only through trusted peers. Quotas are Site-wide with independent counters.
For nginx installations and upgrades, follow the
[configuration example and forwarded-header checks](Deployment.md#client-ip-behind-nginx).

New form/recovery tickets are also limited for guests and signed-in readers:
120 per IP/Site/minute and 1200 per hour by default. Navigation and recovery count
as issuance. Refused requests create neither tickets nor CAPTCHA records; reading
remains available and submitted values remain editable in the error response.
Existing valid forms still submit. Configure `FORM_IP_LIMIT_PER_MINUTE` and
`FORM_IP_LIMIT_PER_HOUR` for shared networks. No new recovery ticket is stored at
the limit: use Retry check after waiting to restore a usable form without
reloading. Keep the displayed draft before leaving the page. Schedule cleanup
to remove expired tickets/challenges. These bounds do not replace proxy/server
request limits, connection limits and protection against distributed traffic.

## Low-friction guest checks

A hidden `commentail_contact` field is excluded from keyboard navigation and the
accessibility tree. Filling it or submitting within `GUEST_FORM_MIN_SECONDS`
(default 2, 0 disables timing) flags the comment for review; it never discards it
or enforces a waiting countdown. Server-owned form issuance time cannot be chosen
by the browser. Refresh, validation recovery and enhanced reading navigation
retain the age of a live form belonging to the same browser/discussion. A new
composer starts a new window; accepted or expired forms cannot age it. Public
ticket IDs used for reading navigation convey no submission or viewing authority. Custom forms may
omit the honeypot for compatibility, but then cannot benefit from that signal.

Before CAPTCHA verification or mail creation, guest attempts have separate
Site/session and IP budgets: 10 per session/minute, 30 per IP/minute and 300 per
IP/hour. Failed proofs/validation spend this budget too. Accepted idempotent
retries bypass it after access/ticket checks. Unverified email is deliberately
not an attempt-budget identity, to avoid letting strangers exhaust another
person's quota. Existing accepted-comment, resend and CAPTCHA-issuance quotas
still apply. Background cleanup retains events for the longest configured
author/resend interval or duplicate-text window across Site overrides (at least
one hour). Configure shared-network limits for your site's actual traffic.

Moderators see translated reasons in the private comment detail view. The stored
codes are `honeypot`, `fast_form`, `missing_user_agent`, `cross_site`,
`duplicate_text` and `many_links`. They are
hints, not proof that a person is a bot; moderator approval remains available.
The `commentail.antispam` INFO logger emits Site ID and signal codes for review,
proof refusal and attempt limits; `commentail.captcha` reports provider error
class names at ERROR. A host can count these events in its existing logging
system. No comment text, email, IP, credentials or tokens are included in these
application events. These controls have not measured real-world spam reduction.

## Guest content checks

By default, guest text of at least 80 normalized characters is sent to review
when the same text was accepted on this Site during the previous hour. Comparison
uses Unicode NFKC, case folding, whitespace collapsing and removal of invisible
format characters; punctuation remains significant. The stored/displayed body
is unchanged. Short common replies are exempt. Comparison spans discussions and
guest emails on the same Site; registered authors are unaffected.

Three or more explicit HTTP(S)/www link occurrences also trigger review, even
when clickable links are disabled. Repeated links count separately. Bare domains,
email addresses and obfuscated URLs are not matched by this check. One or two
links do not trigger the default threshold. No URLs are fetched or reputation
services contacted. These are review signals, not automatic rejection/deletion;
explicit rejection rules still win under Apply rules.

Both checks also apply to changed guest author revisions. A flagged revision
waits for moderation while the published body stays unchanged; its reasons appear
in the private revision detail. Unchanged normalized text does not create another
fingerprint; it is checked for links again if the explicit link count changes.
Email proof, CAPTCHA and ordinary quotas retain their existing rules, with no
additional mail or guest steps. Idempotent retries do not create fingerprints.

Configure `GUEST_DUPLICATE_WINDOW_SECONDS`, `GUEST_DUPLICATE_MIN_LENGTH` and
`GUEST_LINK_REVIEW_THRESHOLD` per Site. A zero window/threshold disables its check.
The indexed rate ledger stores only a keyed text fingerprint, never another copy
of the body; cleanup retains it for the configured window. History starts with
newly accepted guest submissions/proposals: old comment bodies are not scanned
or backfilled. Rotating Django's `SECRET_KEY` starts a new comparison history.
The ledger expires independently of comment deletion; no comment text is retained
there. Similarity matching and domain blocklists are not provided.

## Protected forms and links

CSRF and session-bound submission keys protect mutations. A retry of an accepted
submission does not create a duplicate. Network failures preserve the key/draft
for explicit retry; JS does not automatically replay POSTs. GET never confirms,
unsubscribes or decides moderation. Guest edit links exchange a capability for
browser proof and redirect to the article without the secret in its URL/form.

Token secrets are hashed in storage. Regeneration of queued links needs SECRET_KEY;
key rotation affects pending links. Use HTTPS and redact tokens from proxy logs,
analytics and error reporting. Widget responses use private/no-store; do not serve
personalized HTML from shared caches. Preserve action documents' strict-origin policy.

## Stored information and deletion

Predictable quota identities (email/account/session/IP) and submission actor/body
fingerprints use purpose-scoped HMAC under Django's `SECRET_KEY`. Quota scope
includes Site and event kind; submission scope includes the discussion. A database
copy alone cannot test guesses against these fingerprints without the key. This
does not encrypt comment bodies or private email fields. Random capability,
form and browser-proof secrets retain SHA-256 storage.

Migration `0018` wraps legacy SHA-256 fingerprints without recovering plaintext,
preserving current quotas and accepted submission retries. It is irreversible:
stop web/background writers, back up the database and key, retain the same key
during migration and restore the matching backup for downgrade. Old backups and
exports still contain their original hashes. See the [upgrade procedure](Deployment.md#private-fingerprint-migration-0018).

For later key rotation, identity quotas and submission retries also match
`SECRET_KEY_FALLBACKS`. Keep previous keys while matching retained records is
required; submission records currently live with their comments. Removing the
old key ends those matches. Duplicate-text signals use their existing separate
HMAC and start a new history on rotation. Follow [Django's key rotation guidance](https://docs.djangoproject.com/en/5.2/ref/settings/#secret-key-fallbacks).

Email is admin-only, not public and not supplied to avatar callbacks. Pending text
and rejection reasons are author/admin-only. Reply mail contains no comment text.
Action logs contain no old text copies. Hide is reversible; erase is permanent but
replies retain a placeholder. Account deletion retains messages as Deleted user,
removes stored email and cancels subscriptions/mail. Runtime ORM deletion of a
Page/registered target cascades discussions; raw SQL and historical-model migrations
must explicitly clean up related records.

The scheduled background pass erases expired unconfirmed comments/proofs.
Published comments have no automatic retention policy. Backups, CSV exports,
mail-provider logs and host analytics
have separate retention. These controls do not establish legal compliance for a site.

## Text and links

Plain comments remain escaped text. From 1.5.0, explicitly stored Markdown uses
the bounded [editor dialect](Comment-editor.md), with server-enforced formatting
permissions and parser-owned HTML. User HTML is never trusted. Automatic plain-text
links accept HTTP(S); explicit Markdown links also accept mailto. Unsafe schemes,
credentials and control characters are rejected. Web links use nofollow, ugc,
noopener and noreferrer. Preserve escaping in custom templates.
No third-party CAPTCHA, external avatar service, CDN or analytics is required.

---

[← Object adapters](Object-adapters.md) · [Documentation home](Home.md) · [Deployment →](Deployment.md)
