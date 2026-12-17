import json
from django.db import migrations


PERMISSIONS = [
    ("received_orders.view_accepted", "View Accepted Order", "Received Orders"),
    ("received_orders.view_rejected", "View Rejected Order", "Received Orders"),
    ("received_orders.view_received", "View Received Order", "Received Orders"),
    ("received_orders.actions", "Actions - Accept / Reject", "Received Orders"),
    ("received_orders.manage", "Overall Received Orders Access", "Received Orders"),
]


def add_received_order_permissions(apps, schema_editor):
    PermissionRule = apps.get_model("erp", "PermissionRule")
    RoleDefinition = apps.get_model("erp", "RoleDefinition")

    for role in RoleDefinition.objects.all():
        for code, label, module in PERMISSIONS:
            PermissionRule.objects.update_or_create(
                role=role.name,
                code=code,
                defaults={"label": label, "module": module, "enabled": False},
            )

    # Preserve the built-in administrator's existing access and grant the
    # new complete Received Orders permission to the day-to-day admin role.
    admin_role = RoleDefinition.objects.filter(name="admin").first()
    if admin_role:
        try:
            current = json.loads(admin_role.permissions_json or "[]")
        except (TypeError, ValueError):
            current = []
        if not isinstance(current, list):
            current = []
        if "received_orders.manage" not in current:
            current.append("received_orders.manage")
            admin_role.permissions_json = json.dumps(current)
            admin_role.save(update_fields=["permissions_json"])
        PermissionRule.objects.filter(
            role="admin", code="received_orders.manage"
        ).update(enabled=True)


def remove_received_order_permissions(apps, schema_editor):
    PermissionRule = apps.get_model("erp", "PermissionRule")
    PermissionRule.objects.filter(code__startswith="received_orders.").delete()


class Migration(migrations.Migration):
    dependencies = [("erp", "0020_delivery_challan_permissions")]
    operations = [migrations.RunPython(add_received_order_permissions, remove_received_order_permissions)]
