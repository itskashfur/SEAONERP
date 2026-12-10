from django.db import migrations, models
import django.db.models.deletion
from django.db.models import Sum


def backfill_dispatched_quantities(apps, schema_editor):
    Order = apps.get_model("erp", "Order")
    DeliveryChallan = apps.get_model("erp", "DeliveryChallan")
    db = schema_editor.connection.alias
    totals = (
        DeliveryChallan.objects.using(db)
        .filter(printed_at__isnull=False)
        .values("order_id")
        .annotate(total=Sum("quantity"))
    )
    for row in totals.iterator():
        Order.objects.using(db).filter(pk=row["order_id"]).update(
            dispatched_quantity=row["total"] or 0
        )


class Migration(migrations.Migration):
    dependencies = [("erp", "0017_order_rejection_reason")]
    operations = [
        migrations.AlterField(
            model_name="deliverychallan",
            name="order",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.PROTECT,
                related_name="delivery_challans",
                to="erp.order",
            ),
        ),
        migrations.AddField(
            model_name="order",
            name="dispatched_quantity",
            field=models.DecimalField(decimal_places=4, default=0, max_digits=14),
        ),
        migrations.RunPython(backfill_dispatched_quantities, migrations.RunPython.noop),
    ]
