from django.db import migrations, models
import django.db.models.deletion
import json

PERMISSIONS = [
    ("orders.new.view", "View New Orders", "New Orders"),
    ("orders.rejected.view", "View Rejected Orders", "Rejected Orders"),
    ("orders.rejected.repost", "Edit and Re-post Orders", "Rejected Orders"),
    ("orders.rejected.cancel", "Cancel Rejected Orders", "Rejected Orders"),
    ("orders.all.view", "View All Orders", "All Orders"),
    ("orders.all.field.order", "View Order Number", "All Orders"),
    ("orders.all.field.date", "View Date", "All Orders"),
    ("orders.all.field.product", "View Product Details", "All Orders"),
    ("orders.all.field.customer", "View Customer Name", "All Orders"),
    ("orders.all.field.quantity", "View Quantity", "All Orders"),
    ("orders.all.field.status", "View Status", "All Orders"),
]

def seed_permissions(apps, schema_editor):
    Rule = apps.get_model("erp", "PermissionRule")
    Role = apps.get_model("erp", "RoleDefinition")
    for code, label, module in PERMISSIONS:
        for role in Role.objects.all():
            try: configured = json.loads(role.permissions_json or "[]")
            except (TypeError, ValueError): configured = []
            if role.name in ("admin", "super-admin"):
                configured = list(set(configured) | {permission[0] for permission in PERMISSIONS})
                role.permissions_json = json.dumps(configured)
                role.save(update_fields=["permissions_json"])
            enabled = code in configured or "*" in configured
            Rule.objects.update_or_create(role=role.name, code=code, defaults={"label": label, "module": module, "enabled": enabled})

class Migration(migrations.Migration):
    dependencies = [("erp", "0024_product_excel_data")]
    operations = [
        migrations.AddField(model_name="order", name="order_channel", field=models.CharField(choices=[("post", "Post Order"), ("email", "Email Order")], default="post", max_length=20)),
        migrations.AddField(model_name="order", name="is_cancelled", field=models.BooleanField(db_index=True, default=False)),
        migrations.AddField(model_name="order", name="repost_of", field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="reposts", to="erp.order")),
        migrations.RunPython(seed_permissions, migrations.RunPython.noop),
    ]
