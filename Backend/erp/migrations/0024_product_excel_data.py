from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("erp", "0023_inventory_permissions_and_imports")]

    operations = [
        migrations.AddField(
            model_name="product",
            name="excel_data",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
