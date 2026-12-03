from django.db import migrations

def add_customer_details_permission(apps, schema_editor):
    PermissionRule = apps.get_model("erp", "PermissionRule")
    PermissionRule.objects.get_or_create(
        role="catalog",
        code="orders.customer_details",
        defaults={
            "label": "View Customer Details in Orders",
            "module": "Orders",
            "enabled": True,
        },
    )

def remove_customer_details_permission(apps, schema_editor):
    PermissionRule = apps.get_model("erp", "PermissionRule")
    PermissionRule.objects.filter(role="catalog", code="orders.customer_details").delete()

class Migration(migrations.Migration):
    dependencies = [("erp", "0011_product_liner_type_dashboard_permission")]
    operations = [migrations.RunPython(add_customer_details_permission, remove_customer_details_permission)]
