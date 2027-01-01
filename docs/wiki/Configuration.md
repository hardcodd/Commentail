# Configure sites, pages and technical options

## Editorial settings in Wagtail

Version 1.5.0 includes per-Site guest/registered editor
modes and formatting switches. See [Comment editor](Comment-editor.md)
([на русском](Comment-editor-ru.md)).

| Setting | Initial value | Page override |
| --- | --- | --- |
| Mode | Open | Yes |
| Moderation | Review all | Yes |
| Who can comment | Guests and registered users | Yes |
| Maximum text length | 5000 visible characters | Yes |
| Clickable links | Off | Yes |
| Publication emails | Off | Yes |
| Rejection emails | Off | Yes |
| Send emails | On | No, Site only |
| Highlight staff names | On | No, Site only |
| Enable reactions (1.7.0) | Off | No, Site only |
| Allow dislikes | On when reactions are enabled | No, Site only |
| Highlight author and administrator likes | Off | No, Site only |

The Page editor groups Comments controls by discussion behavior, content and
notifications. Page settings still save with the standard Page action and apply
immediately, independently of publication. Each Page/object field can
**Use site setting**. Select the correct Site before editing defaults. Policy changes do not automatically decide existing queue items.

**Publication emails** notify authors after a pending comment or revision is
approved by a moderator. Immediate publication does not send this notification.
Guest confirmation/editing-link emails and reply notifications are separate.

| Mode | Existing public discussion | New comments / edits |
| --- | --- | --- |
| Open | Visible | Subject to access and policy |
| Read only | Visible | Disabled |
| Hidden | Hidden, retained | Disabled |

Moderation remains available in closed modes. Hiding defers eligible mail and does
not erase data. Target access still governs visibility; each Site has its own discussion.

## Comment reactions

Version 1.7.0 adds three switches under **Comments → Site settings
→ Reactions**. Apply migration `0021` and refresh static assets first. Existing
sites keep their current appearance until you enable reactions.

Signed-in readers can like or dislike a published comment or reply in an open
discussion that allows account comments. Each account gets one vote per comment.
Press the selected button to remove the vote or the other button to change it.
The same authorship check as for replies prevents self-votes. Guests, the comment
author and readers of closed discussions can see the like count. Dislike totals
and voter lists are private. Hidden discussions and placeholders show no reactions.

Turn off **Allow dislikes** for a like-only site. Existing dislikes stay hidden
until re-enabled, unless the voter replaces one with a like. Turning off all
reactions hides them and preserves votes. Both switches also apply to direct
requests. Deleting a comment permanently removes its votes. Deleting an account
removes the votes it cast, and inactive accounts do not count.

With **Highlight author and administrator likes**, a heart marks a like from
the current Wagtail Page owner or a site administrator. Hover over the heart,
focus it with the keyboard or tap it to see the role. The tooltip leaves the
comment thread in place. Without JavaScript, select the heart to toggle the
label. Page ownership takes precedence if both apply. Administrators
are superusers or users with Wagtail admin access and the Commentail settings
grant for this Site. Registered objects have no Page owner, so only administrator
likes qualify. This setting is independent of staff name highlighting.

Sites overriding `commentail/comment.html` can add the
[reaction controls](Template-contract.md#comment-reactions) before Reply.

## Staff name highlighting

From 1.1.0, staff names have a colored background, without a role caption.
Super administrators also have a small golden crown on the upper-right edge of
their avatar and a golden name badge with dark amber text.
**Highlight staff names** in
Comments → Site settings disables both decorations for that Site. It is enabled
by default, including existing Sites after migration `0015`.

Highlighting uses the author's current active account: `is_staff` or
`is_superuser`; only `is_superuser` adds the crown. It applies to root comments,
replies and the visitor's own pending cards. Guests and deleted/inactive accounts
are not highlighted. Revoking the flags removes decorations on the next render;
this is a visual indicator and grants no commenting or moderation permissions.
Names and structured author metadata retain their original text.

## Languages

English (`en`), Russian (`ru`), German (`de`), French (`fr`), Spanish (`es`)
and Brazilian Portuguese (`pt-br`) are available for the public UI,
moderation/admin screens and all notification emails.
The compiled catalogs are included in the package; no runtime translation service
is required. Guides are in English, with English and Russian README entry points.

Commentail follows the active Django language selected by your host project.
Include the desired codes in your project's `LANGUAGES` and use its existing
language-selection mechanism (for example Django's `LocaleMiddleware`). If you
restrict `WAGTAILADMIN_PERMITTED_LANGUAGES`, also allow the desired moderator
languages there. Use `pt-br` in Django settings; its gettext directory is `pt_BR`.
See [Django translation](https://docs.djangoproject.com/en/5.2/topics/i18n/translation/).

Comments and moderator-entered rejection reasons retain their original text.
The outbox saves the recipient's comment language and uses it for subjects and
bodies even when the worker runs under a different language. A reply notification
uses the original recipient's language, not the responder's. Host template
replacements need their own translated strings.

## Technical settings in Python

```python
COMMENTAIL = {
    "default": {
        "AUTHOR_LIMIT_PER_HOUR": 20,
        "GET_AVATAR": "myproject.comments.get_avatar",
    },
    "www.example.org": {"AUTHOR_LIMIT_PER_HOUR": 40},
}
```

Resolution: library defaults → `default` → server-selected Wagtail `Site.hostname`.
Use the exact stored hostname, without scheme, port or path. Omitted values inherit.
Editorial fields such as `mode` do not belong in this dictionary. `OBJECT_ADAPTERS`
and `RULES_CSV_*` are project-wide and must be in `default`.

Run `python manage.py check` after changes. Unknown keys, invalid types, nonpositive
integer limits and unimportable handlers fail with `commentail.E001`. Durations
are integer seconds; callbacks are import-path strings. Existing tokens retain
their issued deadlines when a configured duration changes.

## Complete reference

Email transport uses Django's `EMAIL_BACKEND`/`EMAIL_*` and the chosen backend's
own settings by default. Version 1.4.0 adds the separate,
project-wide `COMMENTAIL_EMAIL` dictionary with `BACKEND`, `OPTIONS` and
`FROM_EMAIL`; these are not keys in `COMMENTAIL` and have no hostname overrides.
See the complete [email configuration reference](Email-configuration.md)
([на русском](Email-configuration-ru.md)) and [worker setup](Email-and-worker.md).

| Key | Default | Meaning |
| --- | --- | --- |
| `STRUCTURED_DATA` | `"both"` | Schema.org output: `both`, `json_ld`, `microdata` or `off`; per-host overrides supported. See [Structured data](Structured-data.md). |
| `OBJECT_ADAPTERS` | `{}` | Model label → adapter class import path (project-wide). |
| `RULES_CSV_MAX_BYTES` | `5242880` | Maximum CSV upload bytes (project-wide). |
| `RULES_CSV_MAX_ROWS` | `20000` | Maximum imported rule rows (project-wide). |
| `FORM_TICKET_SECONDS` | `3600` | Private form/recovery ticket lifetime; also the local binding lifetime for bundled Google/Yandex widgets. |
| `FORM_IP_LIMIT_PER_MINUTE` | `120` | New form/recovery tickets per IP/Site/minute, including registered users and navigation. |
| `FORM_IP_LIMIT_PER_HOUR` | `1200` | New form/recovery tickets per IP/Site/hour. Existing valid forms remain usable. |
| `REACTION_LIMIT_PER_MINUTE` | `30` | Reaction requests per account and Site per minute, including changes and removals. |
| `REACTION_IP_LIMIT_PER_HOUR` | `1200` | Reaction requests per IP and Site per hour, independent of comment submission limits. |
| `EDIT_WINDOW_SECONDS` | `900` | Edit window from publication; accepted replies lock earlier. |
| `EMAIL_CONFIRM_SECONDS` | `86400` | Confirmation deadline from initial acceptance. |
| `GUEST_GRANT_SECONDS` | `2592000` | Browser proof lifetime from confirmation; never sliding. |
| `CAPTCHA_SECONDS` | `300` | Arithmetic/custom CAPTCHA expiry. Bundled Google/Yandex bindings use `FORM_TICKET_SECONDS`; provider token expiry remains enforced remotely. |
| `CAPTCHA_ATTEMPTS` | `5` | Attempts per challenge. |
| `AUTHOR_MIN_INTERVAL` | `30` | Minimum seconds between author submissions. |
| `AUTHOR_LIMIT_PER_HOUR` | `20` | Accepted submissions per account/email per Site/hour. |
| `IP_LIMIT_PER_HOUR` | `100` | Accepted submissions per IP per Site/hour. |
| `RESEND_MIN_INTERVAL` | `60` | Minimum seconds between confirmation resends. |
| `RESEND_LIMIT_PER_HOUR` | `5` | Resends per author/Site/hour. |
| `RESEND_IP_LIMIT_PER_HOUR` | `20` | Resends per IP/Site/hour. |
| `CAPTCHA_IP_LIMIT_PER_MINUTE` | `10` | Challenge creations per IP/Site/minute. |
| `CAPTCHA_IP_LIMIT_PER_HOUR` | `100` | Challenge creations per IP/Site/hour. |
| `TRUSTED_PROXIES` | `[]` | Trusted proxy networks; [] uses the direct peer and ignores forwarded IPs. Configure explicitly behind nginx; see the [example and trust boundaries](Deployment.md#client-ip-behind-nginx). |
| `GUEST_REQUEST_CHECKS` | `['missing_user_agent', 'cross_site']` | Supplemental guest header signals; [] disables these signals only. |
| `MAIL_RETENTION_SECONDS` | `604800` | Queued notification lifetime. |
| `MAIL_LEASE_SECONDS` | `300` | Outbox worker claim lease. |
| `MAIL_RETRY_SECONDS` | `[60, 300, 900]` | Automatic retry delay sequence in seconds. |
| `ACTION_LINK_SECONDS` | `2592000` | General action-link lifetime, not an extension of edit eligibility. |
| `CAN_SEND_GUEST_EMAIL` | `None` | Offline guest recipient access-check callback import path. |
| `GET_COMMENT_TEMPLATES` | `None` | Dynamic Page template dependency callback import path. |
| `GET_AVATAR` | `None` | Avatar callback import path. |
| `CAPTCHA_BACKEND` | `None` | Backend class import path; None selects arithmetic. |
| `CAPTCHA_OPTIONS` | `{}` | External adapter site_key, secret_key and optional timeout (1–10 seconds, default 3). Replaced as a whole per Site. |
| `GUEST_CAPTCHA_MODE` | `'adaptive'` | Remembered guests skip CAPTCHA unless enabled header signals apply; `'always'` checks every guest. |
| `GUEST_FORM_MIN_SECONDS` | `2` | Fast-form review threshold, not a submission delay; 0 disables timing. |
| `GUEST_ATTEMPTS_PER_MINUTE` | `10` | Guest attempts per session/Site, including failed proofs. |
| `GUEST_IP_ATTEMPTS_PER_MINUTE` | `30` | Guest attempts per IP/Site/minute. |
| `GUEST_IP_ATTEMPTS_PER_HOUR` | `300` | Guest attempts per IP/Site/hour. |
| `GUEST_DUPLICATE_WINDOW_SECONDS` | `3600` | Review repeated guest text within this Site/window; 0 disables comparison and new fingerprint storage. |
| `GUEST_DUPLICATE_MIN_LENGTH` | `80` | Minimum normalized text length for duplicate checks. |
| `GUEST_LINK_REVIEW_THRESHOLD` | `3` | Review guest text with at least this many explicit HTTP(S)/www link occurrences; 0 disables. |
| `GET_AUTHOR_NAME` | `None` | Current account name callback import path. |

Author/email and IP quotas apply across all Pages of a Site, with separate Site counters.
Read [Callbacks](Callbacks.md), [Email](Email-and-worker.md) and [Security](Security-and-privacy.md) before overriding their related options.

---

[← Installation](Installation.md) · [Documentation home](Home.md) · [Moderation →](Moderation.md)
