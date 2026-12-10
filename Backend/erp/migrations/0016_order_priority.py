from django.db import migrations, models

class Migration(migrations.Migration):
    dependencies = [("erp", "0015_deliverychallan_document_data_and_more")]

    operations = [
        migrations.AddField(
            model_name="order",
            name="priority",
            field=models.CharField(choices=[("high", "High"), ("normal", "Normal"), ("low", "Low")], db_index=True, default="normal", max_length=10),
        ),
    ]
