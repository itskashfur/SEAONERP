import json
from django.db import migrations


PERMISSIONS = [
    ("delivery_challan.view", "View Saved Delivery Challans", "Delivery Challan"),
    ("delivery_challan.overview", "Overview", "Delivery Challan"),
    ("delivery_challan.create", "Create", "Delivery Challan"),
    ("delivery_challan.manage", "Overall", "Delivery Challan"),
    ("received_orders.view_accepted", "View Accepted Order", "Received Orders"),
    ("received_orders.view_rejected", "View Rejected Order", "Received Orders"),
    ("received_orders.view_received", "View Received Order", "Received Orders"),
    ("received_orders.actions", "Actions - Accept / Reject", "Received Orders"),
    ("received_orders.manage", "Overall", "Received Orders"),
]


def register_permissions(apps, schema_editor):
    PermissionRule = apps.get_model("erp", "PermissionRule")
    RoleDefinition = apps.get_model("erp", "RoleDefinition")

    for role in RoleDefinition.objects.all():
        try:
            configured = json.loads(role.permissions_json or "[]")
        except (TypeError, ValueError):
            configured = []
        if not isinstance(configured, list):
            configured = []

        for code, label, module in PERMISSIONS:
            PermissionRule.objects.update_or_create(
                role=role.name,
                code=code,
                defaults={
                    "label": label,
                    "module": module,
                    "enabled": code in configured or "*" in configured,
                },
            )

    # Keep the built-in day-to-day admin role fully enabled for both modules.
    admin_role = RoleDefinition.objects.filter(name="admin").first()
    if admin_role:
        try:
            configured = json.loads(admin_role.permissions_json or "[]")
        except (TypeError, ValueError):
            configured = []
        if not isinstance(configured, list):
            configured = []
        for code in ("delivery_challan.manage", "received_orders.manage"):
            if code not in configured:
                configured.append(code)
        admin_role.permissions_json = json.dumps(configured)
        admin_role.save(update_fields=["permissions_json"])
        PermissionRule.objects.filter(
            role="admin", code__in=("delivery_challan.manage", "received_orders.manage")
        ).update(enabled=True)


class Migration(migrations.Migration):
    dependencies = [("erp", "0021_received_order_permissions")]
    operations = [migrations.RunPython(register_permissions, migrations.RunPython.noop)]
