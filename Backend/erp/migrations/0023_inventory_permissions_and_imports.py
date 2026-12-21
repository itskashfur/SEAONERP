import json
from django.db import migrations


PERMISSIONS = [
    ("inventory.view", "View Inventory", "Inventory"),
    ("inventory.manage", "Manage Inventory - Overall Access", "Inventory"),
    ("inventory.product.create", "Add Product", "Inventory"),
    ("inventory.import.products", "Import Products", "Inventory"),
    ("inventory.receive", "Receive Stock", "Inventory"),
    ("inventory.import.received", "Import Received Stock", "Inventory"),
    ("inventory.adjust", "Adjust Inventory", "Inventory"),
    ("inventory.product.edit", "Edit Product", "Inventory"),
    ("inventory.product.delete", "Delete Product", "Inventory"),
]


def register_inventory_permissions(apps, schema_editor):
    PermissionRule = apps.get_model("erp", "PermissionRule")
    RoleDefinition = apps.get_model("erp", "RoleDefinition")

    for role in RoleDefinition.objects.all():
        try:
            configured = json.loads(role.permissions_json or "[]")
        except (TypeError, ValueError):
            configured = []
        if not isinstance(configured, list):
            configured = []
        enabled_codes = set(configured)
        if role.name in ("admin", "inventory"):
            enabled_codes.update(code for code, _label, _module in PERMISSIONS)
            role.permissions_json = json.dumps(sorted(enabled_codes))
            role.save(update_fields=["permissions_json"])
        for code, label, module in PERMISSIONS:
            PermissionRule.objects.update_or_create(
                role=role.name, code=code,
                defaults={"label": label, "module": module, "enabled": code in enabled_codes or "*" in enabled_codes},
            )


def noop_reverse(apps, schema_editor):
    pass


class Migration(migrations.Migration):
    dependencies = [("erp", "0022_register_received_and_delivery_permissions")]
    operations = [migrations.RunPython(register_inventory_permissions, noop_reverse)]
