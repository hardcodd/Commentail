"""Persist account votes and build public reaction summaries without voter identities."""

from dataclasses import dataclass

from django.contrib.auth import get_user_model
from django.contrib.auth.models import AbstractBaseUser
from django.core.exceptions import PermissionDenied
from django.db import transaction
from django.db.models import Count, Q, QuerySet
from django.http import Http404
from django.urls import reverse
from django.utils.translation import gettext as _

from .limits import consume
from .models import (
    Access,
    Comment,
    CommentReaction,
    Discussion,
    Mode,
    SiteGroupPermission,
)
from .policies import EditorialSettings, editorial_settings
from .services import DomainError, _comment, is_self_reply

VOTES = ("like", "dislike", "remove_like", "remove_dislike")


class ReactionLimitExceeded(Exception):
    """The account or IP budget is exhausted."""


@dataclass(frozen=True)
class ReactionSummary:
    """Only the current viewer's selection is exposed. Dislike totals stay private."""

    url: str
    likes: int
    liked: bool
    disliked: bool
    show_dislike: bool
    approval: str


def _can_vote(
    user: AbstractBaseUser, comment: Comment, options: EditorialSettings
) -> bool:
    return (
        options.reactions_enabled
        and options.mode == Mode.OPEN
        and options.access in (Access.ALL, Access.REGISTERED)
        and user.is_authenticated
        and user.is_active
        and not is_self_reply(comment, user=user)
    )


def _administrators(site_id: int) -> QuerySet:
    """Resolve current Wagtail admin access and Site settings grants in bulk.

    The grant and admin permission can come from different groups. Keep these
    joins inside a subquery so multiple memberships never multiply votes.
    """
    grants = SiteGroupPermission.objects.filter(site_id=site_id, settings=True)
    users = get_user_model()._default_manager
    managers = users.filter(groups__in=grants.values("group_id")).filter(
        Q(
            user_permissions__content_type__app_label="wagtailadmin",
            user_permissions__codename="access_admin",
        )
        | Q(
            groups__permissions__content_type__app_label="wagtailadmin",
            groups__permissions__codename="access_admin",
        )
    )
    return users.filter(Q(is_superuser=True) | Q(pk__in=managers.values("pk")))


def reaction_summaries(
    discussion: Discussion,
    comments: list[Comment],
    user: AbstractBaseUser,
    options: EditorialSettings,
) -> dict[int, ReactionSummary]:
    """Aggregate only the displayed public comments, including expanded replies."""
    if not options.reactions_enabled or options.mode == Mode.HIDDEN:
        return {}
    public = [item for item in comments if item.status == Comment.Status.PUBLISHED]
    if not public:
        return {}

    metrics = {"likes": Count("pk", filter=Q(liked=True))}
    if user.is_authenticated and user.is_active:
        metrics["viewer_liked"] = Count("pk", filter=Q(user_id=user.pk, liked=True))
        if options.dislikes_enabled:
            metrics["disliked"] = Count("pk", filter=Q(user_id=user.pk, liked=False))
    if options.highlight_approval:
        if discussion.page_id and discussion.page.owner_id:
            metrics["owner"] = Count(
                "pk", filter=Q(liked=True, user_id=discussion.page.owner_id)
            )
        metrics["admin"] = Count(
            "pk", filter=Q(liked=True, user_id__in=_administrators(discussion.site_id))
        )

    votes = (
        CommentReaction.objects.filter(
            comment_id__in=[item.pk for item in public], user__is_active=True
        )
        .values("comment_id")
        .annotate(**metrics)
    )
    totals = {row["comment_id"]: row for row in votes}
    summaries = {}
    for item in public:
        counts = totals.get(item.pk, {})
        approval = ""
        if counts.get("owner"):
            approval = _("Liked by the author")
        elif counts.get("admin"):
            approval = _("Liked by an administrator")
        summaries[item.pk] = ReactionSummary(
            url=reverse("commentail:react", args=[item.pk])
            if _can_vote(user, item, options)
            else "",
            likes=counts.get("likes", 0),
            liked=bool(counts.get("viewer_liked")),
            disliked=bool(counts.get("disliked")),
            show_dislike=options.dislikes_enabled,
            approval=approval,
        )
    return summaries


@transaction.atomic
def record_vote(
    discussion: Discussion, identifier: int, user: AbstractBaseUser, vote: str, ip: str
) -> ReactionSummary:
    """Apply a desired state after target authorization, serialized with moderation.

    Replaying the same request is safe. A stale removal only clears the specified
    choice, so it cannot erase a newer opposite vote or a disabled dislike.
    """
    if vote not in VOTES:
        raise ValueError("Invalid reaction")

    # Guest submissions also lock Site before Discussion. A rejected vote
    # rolls back both ledger entries with the rest of this transaction.
    try:
        consume(discussion.site, "reaction", str(user.pk), ip)
    except DomainError as exc:
        raise ReactionLimitExceeded from exc
    comment, current = _comment(identifier)
    if current.pk != discussion.pk or comment.status != Comment.Status.PUBLISHED:
        raise Http404
    options = editorial_settings(current)
    if not _can_vote(user, comment, options):
        raise PermissionDenied
    liked = vote in ("like", "remove_like")
    if not liked and not options.dislikes_enabled:
        raise PermissionDenied

    if vote.startswith("remove_"):
        CommentReaction.objects.filter(comment=comment, user=user, liked=liked).delete()
    else:
        CommentReaction.objects.update_or_create(
            comment=comment, user=user, defaults={"liked": liked}
        )
    return reaction_summaries(current, [comment], user, options)[identifier]
