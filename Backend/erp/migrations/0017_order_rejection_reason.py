from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("erp", "0016_order_priority"),
    ]

    operations = [
        migrations.AddField(
            model_name="order",
            name="rejection_reason",
            field=models.TextField(blank=True),
        ),
    ]
