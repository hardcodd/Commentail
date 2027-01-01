"""Exercise reactions through the same public routes, settings and cards as a browser."""

from bs4 import BeautifulSoup
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from django.contrib.contenttypes.models import ContentType
from django.db import IntegrityError, connection, transaction
from django.test import Client, TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from django.utils import timezone
from wagtail.models import PageViewRestriction, Site

from commentail.models import (
    Comment,
    Discussion,
    SiteCommentSettings,
    SiteGroupPermission,
)
from commentail.services import hide, moderate, remove, restore, submit
from tests.targets.models import Product
from tests.test_object_adapters import CONFIG


class ReactionTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.site = Site.objects.get(is_default_site=True)
        cls.thread = Discussion.objects.create(site=cls.site, page=cls.site.root_page)
        cls.author = get_user_model().objects.create_user("writer")
        cls.reader = get_user_model().objects.create_user(
            "reader", "reader@example.invalid"
        )
        cls.admin = get_user_model().objects.create_superuser(
            "admin", "admin@example.invalid", "synthetic"
        )
        cls.comment = submit(cls.thread.pk, text="Root", user=cls.author)
        moderate(cls.comment.pk, "approve", actor=cls.admin)
        cls.url = reverse("commentail:discussion", args=[cls.thread.page_id])

    def setUp(self):
        self.client.force_login(self.reader)

    def enable(self):
        return SiteCommentSettings.objects.create(
            site=self.site,
            reactions_enabled=True,
            dislikes_enabled=True,
            highlight_approval=True,
        )

    def card(self, comment=None):
        target = comment or self.comment
        response = self.client.get(self.url, {"target": target.pk})
        self.assertEqual(response.status_code, 200)
        return BeautifulSoup(response.content, "html.parser").select_one(
            f"#commentail-{target.pk}"
        )

    def vote(self, vote="like", *, comment=None, status=200):
        target = comment or self.comment
        response = self.client.post(
            reverse("commentail:react", args=[target.pk]),
            {"vote": vote},
            HTTP_X_REQUESTED_WITH="XMLHttpRequest",
        )
        self.assertEqual(response.status_code, status)
        return BeautifulSoup(response.content, "html.parser")

    def test_site_settings_opt_in_and_dislikes_can_be_hidden_independently(self):
        self.assertIsNone(self.card().select_one(".commentail-reactions"))
        self.vote(status=403)
        self.client.force_login(self.admin)
        settings_url = reverse("commentail_admin:settings", args=[self.site.pk])
        form = self.client.get(settings_url)
        for key in ("reactions_enabled", "dislikes_enabled", "highlight_approval"):
            self.assertContains(form, f'name="{key}"')
        payload = {
            "mode": "open",
            "moderation": "all",
            "access": "all",
            "max_length": 5000,
            "reactions_enabled": "on",
        }
        self.assertEqual(self.client.post(settings_url, payload).status_code, 302)
        self.assertIsNotNone(self.card().select_one('[data-reaction="like"]'))
        self.assertIsNone(self.card().select_one('[data-reaction="dislike"]'))
        self.vote("dislike", status=403)
        self.vote()
        self.assertIsNone(self.card().select_one(".commentail-heart"))

    def test_explicit_intents_are_retry_safe_and_never_publish_dislike_total(self):
        self.enable()
        for intent, likes, active in (
            ("like", "1", "like"),
            ("like", "1", "like"),
            ("dislike", "0", "dislike"),
            ("remove_like", "0", "dislike"),
            ("remove_dislike", "0", None),
            ("like", "1", "like"),
            ("remove_like", "0", None),
        ):
            with self.subTest(intent=intent):
                fragment = self.vote(intent)
                self.assertEqual(
                    fragment.select_one(".commentail-likes").text.strip(), likes
                )
                self.assertEqual(
                    fragment.select_one('[data-reaction="dislike"]').get_text(
                        strip=True
                    ),
                    "",
                )
                self.assertEqual(
                    [
                        b["data-reaction"]
                        for b in fragment.select('[aria-pressed="true"]')
                    ],
                    [active] if active else [],
                )
                self.assertEqual(
                    self.comment.reactions.count(), int(active is not None)
                )
        self.vote("other", status=400)
        self.assertFalse(self.comment.reactions.exists())

    def test_disabling_preserves_votes_but_rejects_all_hidden_actions(self):
        settings = self.enable()
        self.vote("dislike")
        settings.dislikes_enabled = False
        settings.save()
        self.vote("dislike", status=403)
        self.vote("remove_dislike", status=403)
        self.assertIsNone(self.card().select_one('[data-reaction="dislike"]'))
        self.assertFalse(self.comment.reactions.get().liked)
        self.vote()
        settings.reactions_enabled = False
        settings.save()
        self.vote("remove_like", status=403)
        self.assertIsNone(self.card().select_one(".commentail-reactions"))
        settings.reactions_enabled = True
        settings.save()
        self.assertEqual(self.card().select_one(".commentail-likes").text.strip(), "1")

    def test_view_only_for_guest_self_and_closed_discussions(self):
        self.enable()
        self.vote()
        self.client.logout()
        self.assertEqual(self.card().select_one(".commentail-likes").text.strip(), "1")
        self.assertIsNone(self.card().select_one(".commentail-reactions button"))
        self.vote(status=403)
        self.client.force_login(self.author)
        self.assertIsNone(self.card().select_one(".commentail-reactions button"))
        self.vote(status=403)
        self.client.force_login(self.reader)
        for mode, access in (
            ("read_only", "all"),
            ("open", "none"),
            ("open", "guests"),
            ("hidden", "all"),
        ):
            Discussion.objects.filter(pk=self.thread.pk).update(
                mode=mode, access=access
            )
            self.vote("dislike", status=403)
            if mode != "hidden":
                self.assertIsNone(
                    self.card().select_one(".commentail-reactions button")
                )
            else:
                self.assertNotContains(self.client.get(self.url), "commentail-likes")
        self.assertTrue(self.comment.reactions.get().liked)

    def test_current_page_owner_and_site_settings_grants_control_approval(self):
        settings = self.enable()
        self.vote()
        self.assertIsNone(self.card().select_one(".commentail-heart"))
        page = self.thread.page
        page.owner = self.reader
        page.save(update_fields=["owner"])
        heart = self.card().select_one("details.commentail-heart")
        self.assertEqual(heart.summary["aria-label"], "Liked by the author")
        self.assertNotIn("title", heart.summary.attrs)
        self.assertEqual(heart.span.get_text(strip=True), "Liked by the author")
        page.owner = None
        page.save(update_fields=["owner"])
        group = Group.objects.create(name="site editors")
        self.reader.groups.add(group)
        grant = SiteGroupPermission.objects.create(
            group=group, site=self.site, settings=True
        )
        self.assertIsNone(self.card().select_one(".commentail-heart"))
        access_group = Group.objects.create(name="admin access")
        self.reader.groups.add(access_group)
        access_group.permissions.add(Permission.objects.get(codename="access_admin"))
        self.assertContains(self.client.get(self.url), "Liked by an administrator")
        grant.site = Site.objects.create(
            hostname="elsewhere.invalid", root_page=self.thread.page
        )
        grant.save(update_fields=["site"])
        self.assertIsNone(self.card().select_one(".commentail-heart"))
        self.client.force_login(self.admin)
        self.assertIsNotNone(self.vote().select_one(".commentail-heart"))
        self.assertIsNone(self.vote("dislike").select_one(".commentail-heart"))
        settings.highlight_approval = False
        settings.save()
        self.assertIsNone(self.vote().select_one(".commentail-heart"))
        self.reader.delete()
        self.assertEqual(self.comment.reactions.count(), 1)

    def test_hidden_and_deleted_placeholders_pending_replies_and_access_revocation(
        self,
    ):
        self.enable()
        reply = submit(
            self.thread.pk, user=self.admin, text="Reply", reply_to=self.comment.pk
        )
        self.vote(comment=reply, status=404)
        moderate(reply.pk, "approve", actor=self.admin)
        self.vote(comment=reply)
        self.assertEqual(
            self.card(reply).select_one(".commentail-likes").text.strip(), "1"
        )
        self.vote()
        hide(self.comment.pk, actor=self.admin)
        self.vote(status=404)
        self.assertIsNone(self.card().select_one(".commentail-reactions"))
        restore(self.comment.pk, actor=self.admin)
        self.assertEqual(self.card().select_one(".commentail-likes").text.strip(), "1")
        remove(self.comment.pk, actor=self.admin)
        self.vote(status=404)
        self.assertFalse(self.comment.reactions.exists())
        self.assertTrue(reply.reactions.exists())
        PageViewRestriction.objects.create(
            page=self.thread.page, restriction_type="password", password="private"
        )
        self.vote(comment=reply, status=404)

    @override_settings(COMMENTAIL=CONFIG)
    def test_registered_objects_and_cross_site_protection(self):
        self.enable()
        product = Product.objects.create(site=self.site, title="Example")
        thread = Discussion.objects.create(
            site=self.site,
            content_type=ContentType.objects.get_for_model(product),
            object_id=str(product.pk),
        )
        item = submit(thread.pk, text="Product", user=self.author)
        moderate(item.pk, "approve", actor=self.admin)
        self.vote(comment=item)
        product.visible = False
        product.save()
        self.vote("dislike", comment=item, status=404)
        other = Site.objects.create(
            hostname="different.invalid", root_page=self.thread.page
        )
        foreign = Discussion.objects.create(site=other, page=self.thread.page)
        Comment.objects.filter(pk=self.comment.pk).update(discussion=foreign)
        self.vote(status=404)
        self.assertFalse(self.comment.reactions.exists())

    @override_settings(COMMENTAIL={"default": {"REACTION_LIMIT_PER_MINUTE": 1}})
    def test_csrf_post_only_redirect_and_throttling(self):
        self.enable()
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.reader)
        url = reverse("commentail:react", args=[self.comment.pk])
        self.assertEqual(client.get(url).status_code, 405)
        self.assertEqual(client.post(url, {"vote": "like"}).status_code, 403)
        card = BeautifulSoup(client.get(self.url).content, "html.parser")
        form = card.select_one("form.commentail-reactions")
        token = form.select_one('[name="csrfmiddlewaretoken"]')["value"]
        response = client.post(
            form["action"], {"vote": "like", "csrfmiddlewaretoken": token}
        )
        self.assertEqual(response.status_code, 303)
        self.assertTrue(response.url.endswith(f"#commentail-{self.comment.pk}"))
        self.vote("dislike", status=429)
        self.assertTrue(self.comment.reactions.get().liked)

    @override_settings(COMMENTAIL={"default": {"REACTION_IP_LIMIT_PER_HOUR": 1}})
    def test_ip_limit_is_shared_and_rejected_actions_do_not_spend_quota(self):
        self.enable()
        self.client.force_login(self.author)
        self.vote(status=403)
        self.client.force_login(self.reader)
        self.vote()
        self.client.force_login(self.admin)
        self.vote(status=429)
        self.assertEqual(self.comment.reactions.count(), 1)

    def test_inactive_accounts_and_guest_identity_cannot_self_vote(self):
        self.enable()
        Comment.objects.filter(pk=self.comment.pk).update(
            user=None, email=self.reader.email.upper()
        )
        self.vote(status=403)
        self.client.force_login(self.admin)
        self.vote()
        get_user_model().objects.filter(pk=self.admin.pk).update(is_active=False)
        self.vote(status=403)
        card = self.card()
        self.assertIsNone(card.select_one(".commentail-heart"))
        self.assertEqual(card.select_one(".commentail-likes").text.strip(), "0")

    def test_vote_preserves_identity_when_both_roles_like_and_uses_localized_labels(
        self,
    ):
        self.enable()
        page = self.thread.page
        page.owner = self.reader
        page.save(update_fields=["owner"])
        self.vote()
        self.client.force_login(self.admin)
        with override_settings(LANGUAGE_CODE="ru"):
            card = self.vote()
            self.assertEqual(card.select_one(".commentail-likes").text.strip(), "2")
            self.assertEqual(len(card.select(".commentail-heart")), 1)
            self.assertEqual(
                card.select_one(".commentail-heart summary")["aria-label"],
                "Понравилось автору",
            )
            self.assertEqual(
                card.select_one('[data-reaction="dislike"]')["aria-label"],
                "Не нравится",
            )
        self.assertNotIn(self.reader.email, str(card))

    def test_setting_does_not_add_one_query_per_comment_or_leak_voters(self):
        self.enable()
        self.vote()
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.comment.reactions.create(user=self.reader, liked=False)
        self.client.logout()

        def render():
            with CaptureQueriesContext(connection) as queries:
                response = self.client.get(self.url)
            self.assertNotContains(response, "reader@example.invalid")
            return len(queries)

        render()
        few = render()
        for i in range(10):
            row = Comment.objects.create(
                discussion=self.thread,
                text=f"Card {i}",
                user=self.author,
                status="published",
                published_at=timezone.now(),
            )
            row.reactions.create(user=self.admin, liked=True)
        self.assertLessEqual(render(), few + 1)
