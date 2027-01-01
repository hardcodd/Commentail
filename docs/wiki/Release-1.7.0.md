# Commentail 1.7.0 — comment reactions and Wagtail 8.1

English · [Русский](Release-1.7.0-ru.md)

Released 1 January 2027. [PyPI](https://pypi.org/project/commentail/1.7.0/) ·
[GitHub release](https://github.com/hardcodd/Commentail/releases/tag/v1.7.0)

## Comment reactions

Signed-in readers can like or dislike someone else's published comment or
reply in an open discussion that accepts account comments. Select the same
button to remove a vote or the other button to change it. Only the like count
is public. Voting also works without JavaScript.

In **Comments → Site settings → Reactions**, enable reactions for each site
that wants them. They start off. Clear **Allow dislikes** for likes only.
Turning either feature off hides the affected votes and preserves them.

The optional heart marks a like from the current Wagtail page owner or a site
administrator. Hover, focus or tap to see the role. Consider whether those users
expect their approval to be public before turning on this setting.
See [reaction settings and permissions](Configuration.md#comment-reactions).

## Upgrade from 1.6.0

Back up the database, settings, templates and installed versions. Rehearse the
upgrade on a copy first. Run these commands in the site's virtual environment
from the directory containing `manage.py`.

```sh
python -m pip install commentail==1.7.0
python -m pip check
python manage.py migrate
python manage.py check
python manage.py collectstatic --noinput
```

Migration `0021` adds the reaction table and Site settings even when reactions
are disabled. If you override `commentail/comment.html`, include the
[reaction controls](Template-contract.md#comment-reactions) before Reply.
Refresh cached assets and restart the app and workers. Test voting and removing
a vote on a comment and a reply, then check the guest view.

**Rollback warning.** Reversing `0021` deletes votes and the new settings.
To hide reactions while keeping the data, disable them in Site settings.
For an earlier starting version or a full rollback, follow the
[upgrade and restore guide](Installation.md#upgrading-and-restoring).

## Compatibility

Use Python 3.12–3.14 with file SQLite or PostgreSQL 16. Wagtail 7.4 from 7.4.3
supports Django 5.2 or 6.0. Wagtail 8.0 and 8.1 from 8.1.1 support Django 5.2,
6.0 or 6.1. Wagtail 8.1.0 is excluded. You can enable reactions on any supported
combination without upgrading Wagtail separately.
