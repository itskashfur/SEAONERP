from django.db import migrations, models

def backfill_notification_recipients(apps, schema_editor):
    Notification = apps.get_model("erp", "Notification")
    default_roles = ["admin", "super-admin", "sales", "production", "warehouse", "inventory", "accounts", "customer-support", "office", "factory"]
    Notification.objects.filter(recipient_roles=[]).update(recipient_roles=default_roles)

class Migration(migrations.Migration):
    dependencies = [("erp", "0025_order_repost_and_create_order_permissions")]
    operations = [
        migrations.AddField(model_name="notification", name="section", field=models.CharField(db_index=True, default="notifications", max_length=60)),
        migrations.AddField(model_name="notification", name="event", field=models.CharField(blank=True, db_index=True, max_length=60)),
        migrations.AddField(model_name="notification", name="recipient_roles", field=models.JSONField(blank=True, default=list)),
        migrations.AddField(model_name="notification", name="expires_at", field=models.DateTimeField(blank=True, db_index=True, null=True)),
        migrations.AddField(model_name="notification", name="tone", field=models.CharField(default="default", max_length=30)),
        migrations.AddField(model_name="notification", name="audio_file", field=models.CharField(blank=True, max_length=500)),
        migrations.RunPython(backfill_notification_recipients, migrations.RunPython.noop),
        migrations.CreateModel(name="NotificationRule", fields=[
            ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
            ("event", models.CharField(max_length=60, unique=True)), ("label", models.CharField(max_length=120)),
            ("section", models.CharField(max_length=60)), ("recipient_roles", models.JSONField(blank=True, default=list)),
            ("duration_minutes", models.PositiveIntegerField(default=1440)), ("tone", models.CharField(default="default", max_length=30)),
            ("audio_file", models.CharField(blank=True, max_length=500)), ("enabled", models.BooleanField(default=True)),
            ("updated_at", models.DateTimeField(auto_now=True)),
        ]),
    ]
