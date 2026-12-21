from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("erp", "0018_delivery_challan_partial_dispatch")]

    operations = [
        migrations.AddField(
            model_name="order",
            name="inventory_linked",
            field=models.BooleanField(default=True, help_text="Whether accepting this order is allowed to affect inventory."),
        ),
    ]
