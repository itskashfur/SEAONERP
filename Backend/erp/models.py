# DATABASE MODELS: every class below becomes a SQLite table. Keep business data here.
from django.contrib.auth.models import User
from django.db import models

class UserProfile(models.Model):
    user=models.OneToOneField(User,on_delete=models.CASCADE,related_name="profile")
    role=models.CharField(max_length=30,default="viewer")
    full_name=models.CharField(max_length=160,blank=True)

class Product(models.Model):
    name=models.CharField(max_length=160)
    sku=models.CharField(max_length=80,unique=True)
    product_type=models.CharField(max_length=30)
    unit=models.CharField(max_length=20,default="pcs")
    minimum_stock=models.DecimalField(max_digits=14,decimal_places=4,default=0)
    location=models.CharField(max_length=120,blank=True)
    thickness=models.DecimalField(max_digits=10,decimal_places=4,null=True,blank=True)
    size=models.CharField(max_length=80,blank=True)
    color=models.CharField(max_length=80,blank=True)
    liner_type=models.CharField(max_length=120, default="General")
    # Preserve additional columns imported from Excel without forcing a schema
    # change for every supplier's workbook format.
    excel_data=models.JSONField(default=dict, blank=True)
    is_active=models.BooleanField(default=True)
    created_at=models.DateTimeField(auto_now_add=True)

class Inventory(models.Model):
    product=models.OneToOneField(Product,on_delete=models.CASCADE,related_name="inventory")
    quantity=models.DecimalField(max_digits=14,decimal_places=4,default=0)
    average_cost=models.DecimalField(max_digits=14,decimal_places=2,default=0)
    updated_at=models.DateTimeField(auto_now=True)

class StockMovement(models.Model):
    product=models.ForeignKey(Product,on_delete=models.CASCADE,related_name="movements")
    quantity_change=models.DecimalField(max_digits=14,decimal_places=4)
    quantity_after=models.DecimalField(max_digits=14,decimal_places=4)
    movement_type=models.CharField(max_length=40,default="adjustment")
    note=models.CharField(max_length=255,blank=True)
    created_at=models.DateTimeField(auto_now_add=True)

class Order(models.Model):
    order_number=models.CharField(max_length=50,unique=True)
    order_group_code=models.CharField(max_length=4,db_index=True,blank=True,default="",help_text="Shared four-character reference for all product lines created in one submission.")
    order_type=models.CharField(max_length=20,default="semi-finished")
    order_channel=models.CharField(max_length=20,default="post",choices=[("post","Post Order"),("email","Email Order")])
    customer_name=models.CharField(max_length=160)
    customer_email=models.EmailField(blank=True)
    vendor_email=models.EmailField(blank=True)  # Legacy primary recipient; retained for older records.
    sender_email=models.EmailField(blank=True, help_text="Reply-to email supplied by the person creating the order")
    vendor_emails=models.JSONField(default=list, blank=True, help_text="Multiple vendor recipient email addresses")
    vendor_whatsapp=models.CharField(max_length=30,blank=True,help_text="Vendor WhatsApp number in international format, e.g. +919876543210")
    product=models.ForeignKey(Product,on_delete=models.PROTECT,related_name="orders")
    quantity=models.DecimalField(max_digits=14,decimal_places=4)
    priority=models.CharField(max_length=10,default="normal",choices=[("high","High"),("normal","Normal"),("low","Low")],db_index=True)
    status=models.CharField(max_length=20,default="pending")
    received_status=models.CharField(max_length=20,default="pending",db_index=True)
    inventory_linked=models.BooleanField(default=True, help_text="Whether accepting this order is allowed to affect inventory.")
    rejection_reason=models.TextField(blank=True)
    is_cancelled=models.BooleanField(default=False, db_index=True)
    repost_of=models.ForeignKey("self",null=True,blank=True,on_delete=models.SET_NULL,related_name="reposts")
    dispatched_quantity=models.DecimalField(max_digits=14,decimal_places=4,default=0)
    notes=models.TextField(blank=True)
    created_at=models.DateTimeField(auto_now_add=True)

class ProductionOrder(models.Model):
    production_number=models.CharField(max_length=50,unique=True)
    product=models.ForeignKey(Product,on_delete=models.PROTECT,related_name="production_orders")
    customer_name=models.CharField(max_length=160,blank=True)
    quantity=models.DecimalField(max_digits=14,decimal_places=4)
    produced_quantity=models.DecimalField(max_digits=14,decimal_places=4,default=0)
    status=models.CharField(max_length=20,default="in-progress")
    assigned_to=models.CharField(max_length=160,blank=True)
    started_at=models.DateTimeField(auto_now_add=True)
    completed_at=models.DateTimeField(null=True,blank=True)
    order=models.ForeignKey("Order",null=True,blank=True,on_delete=models.SET_NULL,related_name="production_jobs")
    materials_reserved=models.BooleanField(default=False)

class BOMItem(models.Model):
    product=models.ForeignKey(Product,on_delete=models.CASCADE,related_name="bom_items")
    component_product=models.ForeignKey(Product,on_delete=models.PROTECT,related_name="used_in_boms")
    quantity_per_unit=models.DecimalField(max_digits=14,decimal_places=4)
    unit=models.CharField(max_length=20,default="pcs")
    class Meta:
        constraints=[models.UniqueConstraint(fields=["product","component_product"],name="unique_bom_component")]

class RefreshToken(models.Model):
    user=models.ForeignKey(User,on_delete=models.CASCADE,related_name="refresh_tokens")
    token_hash=models.CharField(max_length=64,unique=True)
    expires_at=models.DateTimeField()
    revoked=models.BooleanField(default=False)
    created_at=models.DateTimeField(auto_now_add=True)


class PermissionRule(models.Model):
    """Simple module/action permission used by the friendly admin panel."""
    role = models.CharField(max_length=60)
    code = models.CharField(max_length=100)
    label = models.CharField(max_length=160)
    module = models.CharField(max_length=60)
    enabled = models.BooleanField(default=True)

    class Meta:
        unique_together = ("role", "code")

class RoleDefinition(models.Model):
    """Human-friendly role definition. Permissions are stored as JSON text for SQLite simplicity."""
    name = models.CharField(max_length=60, unique=True)
    description = models.CharField(max_length=255, blank=True)
    permissions_json = models.TextField(default="[]")
    is_system = models.BooleanField(default=False)

class AuditLog(models.Model):
    """Records important admin/user actions."""
    user = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL)
    action = models.CharField(max_length=100)
    module = models.CharField(max_length=60, blank=True)
    description = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

class StockRecord(models.Model):
    """Faithful copy of a row imported from the supplied Excel stock sheets."""
    source_file = models.CharField(max_length=255)
    source_sheet = models.CharField(max_length=120)
    source_row = models.PositiveIntegerField()
    stock_date = models.DateField(null=True, blank=True)
    category = models.CharField(max_length=100, blank=True)
    item_name = models.CharField(max_length=255, blank=True)
    size = models.CharField(max_length=255, blank=True)
    color = models.CharField(max_length=120, blank=True)
    thickness = models.CharField(max_length=80, blank=True)
    width = models.CharField(max_length=80, blank=True)
    length = models.CharField(max_length=80, blank=True)
    jumbo_rolls = models.DecimalField(max_digits=14, decimal_places=4, null=True, blank=True)
    minimum_stock = models.DecimalField(max_digits=14, decimal_places=4, null=True, blank=True)
    unit = models.CharField(max_length=60, blank=True)
    available_stock = models.DecimalField(max_digits=14, decimal_places=4, null=True, blank=True)
    required_stock = models.DecimalField(max_digits=14, decimal_places=4, null=True, blank=True)
    remark = models.TextField(blank=True)
    raw_data = models.TextField(default="{}")
    imported_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["source_file", "source_sheet", "source_row"],
                name="unique_imported_stock_row",
            )
        ]
        ordering = ["category", "item_name", "source_file", "source_row"]


class InventoryBatch(models.Model):
    """A physical stock batch. FIFO always consumes the oldest remaining batch first."""
    product = models.ForeignKey(Product, on_delete=models.CASCADE, related_name="batches")
    batch_code = models.CharField(max_length=80, unique=True)
    received_date = models.DateField()
    vendor = models.CharField(max_length=160, blank=True)
    expiry_date = models.DateField(null=True, blank=True)
    quantity = models.DecimalField(max_digits=14, decimal_places=4, default=0)
    remaining_quantity = models.DecimalField(max_digits=14, decimal_places=4, default=0)
    unit_cost = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["received_date", "id"]


class WarehouseTransaction(models.Model):
    """Simple warehouse movement ledger."""
    TYPES = [
        ("inward", "Inward"),
        ("putaway", "Putaway"),
        ("pick", "Pick"),
        ("pack", "Pack"),
        ("dispatch", "Dispatch"),
        ("return-receive", "Return Receive"),
    ]
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="warehouse_transactions")
    transaction_type = models.CharField(max_length=30, choices=TYPES)
    quantity = models.DecimalField(max_digits=14, decimal_places=4)
    reference = models.CharField(max_length=100, blank=True)
    notes = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)




class DeliveryChallan(models.Model):
    """Auditable delivery document linked to an order; multiple partial dispatches are supported."""
    STATUS_CHOICES = [("issued", "Issued"), ("completed", "Completed")]
    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="delivery_challans")
    challan_number = models.CharField(max_length=40, unique=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="issued", db_index=True)
    quantity = models.DecimalField(max_digits=14, decimal_places=4, default=0)
    document_data = models.JSONField(default=dict, blank=True)
    issued_at = models.DateTimeField(auto_now_add=True)
    printed_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL)


class ReturnRecord(models.Model):
    """Returned-product workflow requested by the ERP requirements."""
    STATUS = [
        ("requested", "Return Created"),
        ("received", "Return Accepted"),
        ("inspection", "Mark Packed"),
        ("repair", "Dispatched"),
        ("replacement", "Delivered"),
        ("closed", "Return Completed"),
    ]
    MODE = [
        ("repair", "Repair"),
        ("replacement", "Replacement"),
        ("refund", "Refund"),
    ]
    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="returns")
    reason = models.TextField()
    # Quantity physically returned; defaults to the full order quantity in the API.
    return_quantity = models.DecimalField(max_digits=14, decimal_places=4, default=0)
    damage_notes = models.TextField(blank=True)
    photos = models.TextField(blank=True, help_text="Optional comma-separated photo paths/URLs.")
    status = models.CharField(max_length=30, choices=STATUS, default="requested")
    # Guards against adding the same returned quantity to inventory more than once.
    return_stock_added = models.BooleanField(default=False)
    replacement_mode = models.CharField(max_length=30, choices=MODE, default="replacement")
    redelivery_status = models.CharField(max_length=40, default="Not scheduled")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class Notification(models.Model):
    """Persistent in-app notification for order and stock events."""
    title = models.CharField(max_length=180)
    message = models.TextField()
    kind = models.CharField(max_length=30, default="info")
    is_read = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class BrandSettings(models.Model):
    """Single configurable identity for the ERP's fixed logo component."""
    company_name = models.CharField(max_length=100, default="Seaon Adhesive Tapes Pvt. Limited.")
    tagline = models.CharField(max_length=160, default="The Intelligent Choice")
    logo_text = models.CharField(max_length=5, default="S")
    logo_color = models.CharField(max_length=7, default="#2563eb")
    logo_style = models.CharField(max_length=20, default="rounded", choices=[("rounded", "Rounded square"), ("circle", "Circle"), ("square", "Square")])
    logo_image = models.FileField(upload_to="branding/", blank=True, null=True)
    gst_number = models.CharField(max_length=32, blank=True, default="36XXXXX0000X1ZX")
    factory_address = models.TextField(default="Sy No: 66/2/1, Kothapally Village, Pudur Mandal, Vikarabad Dist, T.S. INDIA")
    office_address = models.TextField(default="Plot No. 6-3-142, Behind Bharath Petrol Pump, Narsapur X Road, Balanagar, Hyderabad - 500 037")
    dc_terms = models.TextField(default="1. Received the above mentioned goods in good quality & accurate quantity as mentioned above\n2. Once material is sold & delivered will not be taken back or exchanged\n3. Please return the copy duly signed & stamped")
    copy_labels = models.CharField(max_length=255, default="Original for Recipient, Duplicate for Transporter, Triplicate for Accounts")
    dc_prefix = models.CharField(max_length=24, blank=True, default="")
    dc_start_number = models.PositiveIntegerField(default=189)
    dc_last_used_number = models.PositiveIntegerField(default=204)
    updated_at = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        self.pk = 1
        super().save(*args, **kwargs)

    @classmethod
    def current(cls):
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj
