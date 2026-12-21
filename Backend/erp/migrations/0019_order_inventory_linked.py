from django.db import migrations
import json


NEW_PERMISSIONS = [
    ("inventory.product.create", "Add Product", "Inventory"),
    ("inventory.product.edit", "Edit Product", "Inventory"),
    ("inventory.product.delete", "Delete Product", "Inventory"),
    ("inventory.receive", "Receive Stock", "Inventory"),
    ("inventory.import.products", "Import Products", "Inventory"),
    ("inventory.import.received", "Import Received Stock", "Inventory"),
]


def add_inventory_permissions(apps, schema_editor):
    PermissionRule = apps.get_model("erp", "PermissionRule")
    RoleDefinition = apps.get_model("erp", "RoleDefinition")

    role_names = set(RoleDefinition.objects.values_list("name", flat=True))
    role_names.update(["admin", "inventory", "warehouse", "viewer", "sales",
                       "production", "accounts", "customer-support", "super-admin"])

    for role_name in role_names:
        for code, label, module in NEW_PERMISSIONS:
            enabled = role_name == "admin" or (
                role_name == "inventory" and code.startswith("inventory.")
            ) or (
                role_name == "warehouse" and code in (
                    "inventory.receive", "inventory.import.received"
                )
            )
            PermissionRule.objects.get_or_create(
                role=role_name,
                code=code,
                defaults={"label": label, "module": module, "enabled": enabled},
            )

    # RoleDefinition is the effective permission source when a definition exists.
    # Keep the standard admin/inventory/warehouse roles aligned with their seeded
    # PermissionRule rows while leaving other roles unchanged.
    grants = {
        "admin": [code for code, _, _ in NEW_PERMISSIONS],
        "inventory": [code for code, _, _ in NEW_PERMISSIONS],
        "warehouse": ["inventory.receive", "inventory.import.received"],
    }
    for role_name, codes in grants.items():
        role = RoleDefinition.objects.filter(name=role_name).first()
        if not role:
            continue
        try:
            current = json.loads(role.permissions_json or "[]")
        except (TypeError, ValueError):
            current = []
        if not isinstance(current, list):
            current = []
        role.permissions_json = json.dumps(sorted(set(current).union(codes)))
        role.save(update_fields=["permissions_json"])


def noop_reverse(apps, schema_editor):
    pass


class Migration(migrations.Migration):
    dependencies = [
        ("erp", "0018_delivery_challan_partial_dispatch"),
    ]

    operations = [
        migrations.RunPython(add_inventory_permissions, noop_reverse),
    ]
