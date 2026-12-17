import json
from django.db import migrations


PERMISSIONS = [
    ("delivery_challan.view", "View Saved Delivery Challans", "Delivery Challan"),
    ("delivery_challan.overview", "Overview Delivery Challans", "Delivery Challan"),
    ("delivery_challan.create", "Create Delivery Challans", "Delivery Challan"),
    ("delivery_challan.manage", "Overall Delivery Challan Access", "Delivery Challan"),
]


def add_delivery_challan_permissions(apps, schema_editor):
    PermissionRule = apps.get_model("erp", "PermissionRule")
    RoleDefinition = apps.get_model("erp", "RoleDefinition")

    # Register each permission for every existing role so the Admin UI can
    # display the new Delivery Challan category. Existing custom roles receive
    # no new access automatically.
    roles = list(RoleDefinition.objects.all())
    for role in roles:
        for code, label, module in PERMISSIONS:
            PermissionRule.objects.update_or_create(
                role=role.name,
                code=code,
                defaults={"label": label, "module": module, "enabled": False},
            )

    # The built-in admin role is the full day-to-day administrator role.
    # Give it the new overall permission while preserving every existing code.
    admin_role = RoleDefinition.objects.filter(name="admin").first()
    if admin_role:
        try:
            current = json.loads(admin_role.permissions_json or "[]")
        except (TypeError, ValueError):
            current = []
        if not isinstance(current, list):
            current = []
        if "delivery_challan.manage" not in current:
            current.append("delivery_challan.manage")
            admin_role.permissions_json = json.dumps(current)
            admin_role.save(update_fields=["permissions_json"])
        PermissionRule.objects.filter(
            role="admin", code="delivery_challan.manage"
        ).update(enabled=True)


def remove_delivery_challan_permissions(apps, schema_editor):
    PermissionRule = apps.get_model("erp", "PermissionRule")
    PermissionRule.objects.filter(code__startswith="delivery_challan.").delete()


class Migration(migrations.Migration):
    dependencies = [("erp", "0019_order_inventory_linked")]

    operations = [
        migrations.RunPython(
            add_delivery_challan_permissions,
            remove_delivery_challan_permissions,
        ),
    ]
