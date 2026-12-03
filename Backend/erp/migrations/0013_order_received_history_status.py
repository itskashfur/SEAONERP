from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("erp", "0012_order_customer_details_permission")]

    operations = [
        migrations.AddField(
            model_name="order",
            name="received_status",
            field=models.CharField(db_index=True, default="pending", max_length=20),
        ),
        migrations.RunSQL(
            sql="UPDATE erp_order SET received_status = 'accepted' WHERE status <> 'pending-acceptance'",
            reverse_sql=migrations.RunSQL.noop,
        ),
    ]
