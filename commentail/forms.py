"""Editorial forms validate values without exposing author text to moderators."""

from typing import ClassVar

from django import forms
from django.utils.translation import gettext_lazy as _

from .config import technical_settings
from .markdown import FEATURES
from .models import Discussion, ModerationRule, SiteCommentSettings, SiteGroupPermission
from .rules_csv import RuleRow, parse_rules

FEATURE_LABELS = dict(
    zip(
        FEATURES,
        (
            _("Bold"),
            _("Italic"),
            _("Strikethrough"),
            _("Links"),
            _("Quotes"),
            _("Unordered lists"),
            _("Ordered lists"),
            _("Inline code"),
            _("Code blocks"),
        ),
    )
)

EDITORIAL_FIELDS = (
    "mode",
    "moderation",
    "access",
    "max_length",
    "clickable_links",
    "notify_publication",
    "notify_rejection",
)

EDITORIAL_LABELS = {
    "mode": _("Discussion mode"),
    "moderation": _("Moderation policy"),
    "access": _("Who can comment"),
    "max_length": _("Maximum comment length"),
    "clickable_links": _("Clickable links"),
    "notify_publication": _("Publication emails"),
    "notify_rejection": _("Rejection emails"),
}


class SiteSettingsForm(forms.ModelForm):
    editor_features = forms.MultipleChoiceField(
        label=_("Allowed formatting"),
        required=False,
        choices=[(name, FEATURE_LABELS[name]) for name in FEATURES],
        widget=forms.CheckboxSelectMultiple,
    )

    class Meta:
        model = SiteCommentSettings
        fields = (
            "email_enabled",
            "highlight_staff",
            "reactions_enabled",
            "dislikes_enabled",
            "highlight_approval",
            *EDITORIAL_FIELDS,
            "guest_editor",
            "registered_editor",
            "editor_features",
        )
        labels: ClassVar[dict[str, object]] = {
            "email_enabled": _("Send emails"),
            "highlight_staff": _("Highlight staff names"),
            "reactions_enabled": _("Enable reactions"),
            "dislikes_enabled": _("Allow dislikes"),
            "highlight_approval": _("Highlight author and administrator likes"),
            **EDITORIAL_LABELS,
        }

    def __init__(self, *args: object, **kwargs: object) -> None:
        super().__init__(*args, **kwargs)
        if (
            self.is_bound
            and "guest_editor" not in self.data
            and "registered_editor" not in self.data
        ):
            # Preserve editor settings when an older open admin form is submitted.
            data = self.data.copy()
            data["guest_editor"] = self.instance.guest_editor
            data["registered_editor"] = self.instance.registered_editor
            if hasattr(data, "setlist"):
                data.setlist("editor_features", self.instance.editor_features)
            else:
                data["editor_features"] = self.instance.editor_features
            self.data = data
        self.fields["email_enabled"].help_text = _(
            "Disables all comment emails, including guest verification. Guests cannot comment while email is disabled."
        )
        self.fields["highlight_staff"].help_text = _(
            "Adds a colored background to staff names and a golden crown for super administrators."
        )
        self.fields["reactions_enabled"].help_text = _(
            "Signed-in readers can rate other people’s comments. Turning reactions off hides existing votes."
        )
        self.fields["dislikes_enabled"].help_text = _(
            "Show a dislike button without a public count when reactions are enabled."
        )
        self.fields["highlight_approval"].help_text = _(
            "Show a heart when the page owner or a site administrator likes a comment."
        )

    def clean_max_length(self) -> int:
        value = self.cleaned_data["max_length"]
        if value < 1:
            raise forms.ValidationError(_("Length must be positive"))
        return value


class DiscussionSettingsForm(forms.ModelForm):
    """Expose nullable overrides without confusing inheritance with explicit False."""

    class Meta:
        model = Discussion
        fields = EDITORIAL_FIELDS
        labels = EDITORIAL_LABELS

    def __init__(self, *args: object, **kwargs: object) -> None:
        super().__init__(*args, **kwargs)
        for name in ("mode", "moderation", "access"):
            self.fields[name].choices = [
                ("", _("Use site setting")),
                *self.fields[name].choices[1:],
            ]
        for name in ("clickable_links", "notify_publication", "notify_rejection"):
            self.fields[name].widget = forms.Select(
                choices=[
                    ("", _("Use site setting")),
                    (True, _("Yes")),
                    (False, _("No")),
                ]
            )

    def clean_max_length(self) -> int | None:
        value = self.cleaned_data["max_length"]
        if value is not None and value < 1:
            raise forms.ValidationError(_("Length must be positive"))
        return value


class RuleForm(forms.ModelForm):
    class Meta:
        model = ModerationRule
        fields = ("phrase", "action", "enabled", "reason")
        labels: ClassVar[dict[str, object]] = {
            "phrase": _("Word or phrase"),
            "action": _("Action"),
            "enabled": _("Enabled"),
            "reason": _("Rejection reason"),
        }
        help_texts: ClassVar[dict[str, object]] = {
            "reason": _(
                "Shown to guests when a Reject rule blocks submission before email confirmation. Leave blank for the default message."
            ),
        }
        widgets: ClassVar[dict[str, forms.Widget]] = {
            "reason": forms.Textarea(attrs={"rows": 3}),
        }


class SitePermissionForm(forms.ModelForm):
    class Meta:
        model = SiteGroupPermission
        fields = (
            "group",
            "site",
            "view",
            "moderate",
            "hide",
            "delete",
            "settings",
            "rules",
        )
        labels: ClassVar[dict[str, object]] = {
            "group": _("Group"),
            "site": _("Site"),
            "view": _("View comments"),
            "moderate": _("Moderate comments"),
            "hide": _("Hide and restore comments"),
            "delete": _("Erase comment text"),
            "settings": _("Manage settings"),
            "rules": _("Manage project-wide rules"),
        }


class RuleCsvImportForm(forms.Form):
    """Bound and parse uploads before any moderation-rule mutation."""

    file = forms.FileField(
        label=_("CSV file"),
        widget=forms.ClearableFileInput(attrs={"accept": ".csv,text/csv"}),
    )

    def clean_file(self) -> list[RuleRow]:
        upload = self.cleaned_data["file"]
        limits = technical_settings(None)
        max_bytes = limits["RULES_CSV_MAX_BYTES"]
        if upload.size > max_bytes:
            raise forms.ValidationError(
                _("The CSV file exceeds the limit of %(limit)s bytes."),
                params={"limit": max_bytes},
            )
        data = upload.read(max_bytes + 1)
        if len(data) > max_bytes:
            raise forms.ValidationError(
                _("The CSV file exceeds the limit of %(limit)s bytes."),
                params={"limit": max_bytes},
            )
        return parse_rules(data, limits["RULES_CSV_MAX_ROWS"])
