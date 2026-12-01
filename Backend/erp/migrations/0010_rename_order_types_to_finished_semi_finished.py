from django.db import migrations

def rename_order_types_forward(apps, schema_editor):
    Order = apps.get_model("erp", "Order")
    Order.objects.filter(order_type="manufactured").update(order_type="semi-finished")
    Order.objects.filter(order_type="readymade").update(order_type="finished")

def rename_order_types_backward(apps, schema_editor):
    Order = apps.get_model("erp", "Order")
    Order.objects.filter(order_type="semi-finished").update(order_type="manufactured")
    Order.objects.filter(order_type="finished").update(order_type="readymade")

class Migration(migrations.Migration):
    dependencies = [("erp", "0009_measurement_precision_return_workflow")]
    operations = [migrations.RunPython(rename_order_types_forward, rename_order_types_backward)]
