from django.db import migrations, models


def add_dashboard_permission(apps, schema_editor):
    PermissionRule = apps.get_model("erp", "PermissionRule")
    PermissionRule.objects.get_or_create(
        role="catalog",
        code="dashboard.view",
        defaults={"label": "View Dashboard", "module": "Dashboard", "enabled": True},
    )


def remove_dashboard_permission(apps, schema_editor):
    apps.get_model("erp", "PermissionRule").filter(role="catalog", code="dashboard.view").delete()


class Migration(migrations.Migration):
    dependencies = [("erp", "0010_rename_order_types_to_finished_semi_finished")]
    operations = [
        migrations.AddField(
            model_name="product",
            name="liner_type",
            field=models.CharField(default="General", max_length=120),
        ),
        migrations.RunPython(add_dashboard_permission, remove_dashboard_permission),
    ]
