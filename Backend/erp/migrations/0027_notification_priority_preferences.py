from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion

class Migration(migrations.Migration):
    dependencies = [
        ("erp", "0026_notification_rules_and_routing"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]
    def copy_legacy_duration(apps, schema_editor):
        Rule = apps.get_model("erp", "NotificationRule")
        for rule in Rule.objects.all():
            rule.duration_seconds = rule.duration_minutes * 60
            rule.save(update_fields=["duration_seconds"])

    operations = [
        migrations.AddField(model_name="notification", name="priority", field=models.CharField(db_index=True, default="normal", max_length=10)),
        migrations.AddField(model_name="notificationrule", name="duration_seconds", field=models.PositiveIntegerField(default=86400)),
        migrations.RunPython(copy_legacy_duration, migrations.RunPython.noop),
        migrations.AddField(model_name="notificationrule", name="preset_sound", field=models.CharField(blank=True, max_length=80)),
        migrations.AddField(model_name="notificationrule", name="high_priority_tone", field=models.CharField(default="urgent", max_length=30)),
        migrations.AddField(model_name="notificationrule", name="normal_priority_tone", field=models.CharField(default="default", max_length=30)),
        migrations.AddField(model_name="notificationrule", name="low_priority_enabled", field=models.BooleanField(default=True)),
        migrations.AddField(model_name="notificationrule", name="low_priority_tone", field=models.CharField(default="soft", max_length=30)),
        migrations.CreateModel(name="NotificationPreference", fields=[
            ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
            ("high_priority_enabled", models.BooleanField(default=True)),
            ("normal_priority_enabled", models.BooleanField(default=True)),
            ("low_priority_enabled", models.BooleanField(default=True)),
            ("high_priority_tone", models.CharField(default="urgent", max_length=30)),
            ("normal_priority_tone", models.CharField(default="default", max_length=30)),
            ("low_priority_tone", models.CharField(default="soft", max_length=30)),
            ("toast_duration_seconds", models.PositiveSmallIntegerField(default=5)),
            ("updated_at", models.DateTimeField(auto_now=True)),
            ("user", models.OneToOneField(on_delete=django.db.models.deletion.CASCADE, related_name="notification_preference", to=settings.AUTH_USER_MODEL)),
        ]),
    ]
