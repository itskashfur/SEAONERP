from django.db import migrations, models


def populate_company_defaults(apps, schema_editor):
    BrandSettings = apps.get_model("erp", "BrandSettings")
    obj, _ = BrandSettings.objects.get_or_create(pk=1)
    if not obj.company_name or obj.company_name.strip().upper() == "SEAON":
        obj.company_name = "Seaon Adhesive Tapes Pvt. Limited."
    if not obj.tagline or obj.tagline == "Manufacturing & Stock":
        obj.tagline = "The Intelligent Choice"
    obj.save()


class Migration(migrations.Migration):
    dependencies = [("erp", "0025_order_repost_and_create_order_permissions")]

    operations = [
        migrations.AddField(model_name="brandsettings", name="logo_image", field=models.FileField(blank=True, null=True, upload_to="branding/")),
        migrations.AddField(model_name="brandsettings", name="gst_number", field=models.CharField(blank=True, default="36XXXXX0000X1ZX", max_length=32)),
        migrations.AddField(model_name="brandsettings", name="factory_address", field=models.TextField(default="Sy No: 66/2/1, Kothapally Village, Pudur Mandal, Vikarabad Dist, T.S. INDIA")),
        migrations.AddField(model_name="brandsettings", name="office_address", field=models.TextField(default="Plot No. 6-3-142, Behind Bharath Petrol Pump, Narsapur X Road, Balanagar, Hyderabad - 500 037")),
        migrations.AddField(model_name="brandsettings", name="dc_terms", field=models.TextField(default="1. Received the above mentioned goods in good quality & accurate quantity as mentioned above\\n2. Once material is sold & delivered will not be taken back or exchanged\\n3. Please return the copy duly signed & stamped")),
        migrations.AddField(model_name="brandsettings", name="copy_labels", field=models.CharField(default="Original for Recipient, Duplicate for Transporter, Triplicate for Accounts", max_length=255)),
        migrations.AddField(model_name="brandsettings", name="dc_prefix", field=models.CharField(blank=True, default="", max_length=24)),
        migrations.AddField(model_name="brandsettings", name="dc_start_number", field=models.PositiveIntegerField(default=189)),
        migrations.AddField(model_name="brandsettings", name="dc_last_used_number", field=models.PositiveIntegerField(default=204)),
        migrations.RunPython(populate_company_defaults, migrations.RunPython.noop),
    ]
