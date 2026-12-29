# SERIALIZERS: convert Django database objects to JSON and validate incoming JSON.
from rest_framework import serializers
from .models import *
from .permissions import role_permission_codes, user_can

class NonNegativeFieldsMixin:
    """Reject negative physical quantities, weights, measurements and costs."""
    non_negative_fields = ()
    positive_fields = ()

    def validate(self, attrs):
        attrs = super().validate(attrs)
        for name in self.non_negative_fields:
            value = attrs.get(name)
            if value is not None and value < 0:
                raise serializers.ValidationError({name: "Negative values are not allowed."})
        for name in self.positive_fields:
            value = attrs.get(name)
            if value is not None and value <= 0:
                raise serializers.ValidationError({name: "Value must be greater than zero."})
        return attrs
class UserSerializer(serializers.Serializer):
    id=serializers.IntegerField(source="pk")
    email=serializers.EmailField(allow_blank=True, required=False)
    username=serializers.CharField()
    role=serializers.SerializerMethodField()
    full_name=serializers.SerializerMethodField()
    permissions=serializers.SerializerMethodField()

    def _profile(self, obj):
        profile = getattr(obj, "profile", None)
        if profile is None:
            profile, _ = UserProfile.objects.get_or_create(user=obj)
        return profile

    def get_role(self, obj):
        return self._profile(obj).role or "viewer"

    def get_full_name(self, obj):
        return self._profile(obj).full_name or obj.get_full_name() or obj.username

    def get_permissions(self, obj):
        role = self._profile(obj).role or "viewer"
        return sorted(role_permission_codes(role)) if role != "super-admin" else ["*"]

class ProductSerializer(NonNegativeFieldsMixin, serializers.ModelSerializer):
    non_negative_fields = ("minimum_stock", "thickness")
    liner_type = serializers.CharField(required=False, allow_blank=True, max_length=120)

    quantity=serializers.SerializerMethodField()
    class Meta: model=Product; fields="__all__"
    def get_quantity(self,o): return getattr(getattr(o,"inventory",None),"quantity",0)
class InventorySerializer(NonNegativeFieldsMixin, serializers.ModelSerializer):
    non_negative_fields = ("quantity", "average_cost")
    product_name=serializers.CharField(source="product.name",read_only=True)
    product_type=serializers.CharField(source="product.product_type",read_only=True)
    sku=serializers.CharField(source="product.sku",read_only=True)
    minimum_stock=serializers.DecimalField(source="product.minimum_stock",max_digits=14,decimal_places=2,read_only=True)
    unit=serializers.CharField(source="product.unit",read_only=True)
    location=serializers.CharField(source="product.location",read_only=True)
    color=serializers.CharField(source="product.color",read_only=True)
    size=serializers.CharField(source="product.size",read_only=True)
    thickness=serializers.DecimalField(source="product.thickness",max_digits=10,decimal_places=4,read_only=True,allow_null=True)
    liner_type=serializers.CharField(source="product.liner_type",read_only=True)
    excel_data=serializers.JSONField(source="product.excel_data",read_only=True)
    class Meta:
        model=Inventory
        fields=["id","product","product_name","product_type","sku","quantity","minimum_stock","unit","location","color","size","thickness","liner_type","excel_data","average_cost","updated_at"]
class OrderSerializer(NonNegativeFieldsMixin, serializers.ModelSerializer):
    non_negative_fields = ("quantity",)
    positive_fields = ("quantity",)
    # The UI submits multiple recipient addresses as an array; DRF validates each one.
    vendor_emails = serializers.ListField(
        child=serializers.EmailField(), required=False, allow_empty=True
    )
    product_name=serializers.CharField(source="product.name",read_only=True)
    unit=serializers.CharField(source="product.unit",read_only=True)
    product_sku=serializers.CharField(source="product.sku",read_only=True)
    product_type=serializers.CharField(source="product.product_type",read_only=True)
    liner_type=serializers.CharField(source="product.liner_type",read_only=True)
    thickness=serializers.DecimalField(source="product.thickness",max_digits=10,decimal_places=4,read_only=True,allow_null=True)
    size=serializers.CharField(source="product.size",read_only=True)
    color=serializers.CharField(source="product.color",read_only=True)
    received_status=serializers.CharField(read_only=True)
    order_group_code=serializers.CharField(read_only=True)

    def validate(self, attrs):
        """Normalize multiple recipients and preserve compatibility with vendor_email."""
        attrs = super().validate(attrs)
        recipients = attrs.get("vendor_emails") or []
        legacy_recipient = attrs.get("vendor_email", "").strip()
        if legacy_recipient and legacy_recipient not in recipients:
            recipients.insert(0, legacy_recipient)
        # Remove duplicates without changing the order entered by the user.
        recipients = list(dict.fromkeys(email.strip().lower() for email in recipients if email.strip()))
        attrs["vendor_emails"] = recipients
        attrs["vendor_email"] = recipients[0] if recipients else ""
        return attrs

    def to_representation(self, instance):
        data = super().to_representation(instance)
        request = self.context.get("request")
        user = getattr(request, "user", None)
        # Customer PII is only returned to users explicitly granted this permission.
        if not user_can(user, "orders.customer_details"):
            for field in ("customer_name", "customer_email", "vendor_email", "vendor_emails", "vendor_whatsapp"):
                data.pop(field, None)
        return data

    class Meta:
        model=Order
        fields="__all__"
        read_only_fields=["order_number","created_at","status"]
class ProductionSerializer(NonNegativeFieldsMixin, serializers.ModelSerializer):
    non_negative_fields = ("quantity", "produced_quantity")
    positive_fields = ("quantity",)
    product_name=serializers.CharField(source="product.name",read_only=True)
    class Meta: model=ProductionOrder; fields="__all__"; read_only_fields=["production_number","started_at","completed_at"]
class BOMSerializer(NonNegativeFieldsMixin, serializers.ModelSerializer):
    non_negative_fields = ("quantity_per_unit",)
    positive_fields = ("quantity_per_unit",)
    product_name=serializers.CharField(source="product.name",read_only=True)
    component_name=serializers.CharField(source="component_product.name",read_only=True)

    def validate(self, attrs):
        attrs = super().validate(attrs)
        quantity=attrs.get("quantity_per_unit", getattr(self.instance, "quantity_per_unit", None))
        if quantity is None or quantity <= 0:
            raise serializers.ValidationError({"quantity_per_unit":"Quantity per unit must be greater than zero."})
        product=attrs.get("product", getattr(self.instance, "product", None))
        component=attrs.get("component_product", getattr(self.instance, "component_product", None))
        if product and component and product.pk == component.pk:
            raise serializers.ValidationError({"component_product":"A product cannot be its own BOM component."})
        return attrs

    class Meta: model=BOMItem; fields="__all__"


class BatchSerializer(NonNegativeFieldsMixin, serializers.ModelSerializer):
    non_negative_fields = ("quantity", "remaining_quantity", "unit_cost")
    positive_fields = ("quantity",)
    product_name=serializers.CharField(source="product.name",read_only=True)
    sku=serializers.CharField(source="product.sku",read_only=True)
    class Meta:
        model=InventoryBatch
        fields="__all__"

class WarehouseSerializer(NonNegativeFieldsMixin, serializers.ModelSerializer):
    non_negative_fields = ("quantity",)
    positive_fields = ("quantity",)
    product_name=serializers.CharField(source="product.name",read_only=True)
    class Meta:
        model=WarehouseTransaction
        fields="__all__"

class ReturnSerializer(NonNegativeFieldsMixin, serializers.ModelSerializer):
    non_negative_fields = ("return_quantity",)
    positive_fields = ("return_quantity",)
    order_number=serializers.CharField(source="order.order_number",read_only=True)
    order_group_code=serializers.CharField(source="order.order_group_code",read_only=True)
    customer_name=serializers.CharField(source="order.customer_name",read_only=True)
    product_name=serializers.CharField(source="order.product.name",read_only=True)
    class Meta:
        model=ReturnRecord
        fields="__all__"
        read_only_fields=["created_at","updated_at"]


class NotificationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Notification
        fields = ["id", "title", "message", "kind", "is_read", "created_at"]

class BrandSettingsSerializer(serializers.ModelSerializer):
    class Meta:
        model = BrandSettings
        fields = ["company_name", "tagline", "logo_text", "logo_color", "logo_style", "logo_image", "gst_number", "factory_address", "office_address", "dc_terms", "copy_labels", "dc_prefix", "dc_start_number", "dc_last_used_number"]


class DeliveryChallanSerializer(serializers.ModelSerializer):
    order_number = serializers.CharField(source="order.order_number", read_only=True)
    order_group_code = serializers.CharField(source="order.order_group_code", read_only=True)
    product_name = serializers.CharField(source="order.product.name", read_only=True)
    ordered_quantity = serializers.DecimalField(source="order.quantity", max_digits=14, decimal_places=4, read_only=True)
    dispatched_quantity = serializers.DecimalField(source="order.dispatched_quantity", max_digits=14, decimal_places=4, read_only=True)
    remaining_quantity = serializers.SerializerMethodField()
    unit = serializers.CharField(source="order.product.unit", read_only=True)
    order_created_at = serializers.DateTimeField(source="order.created_at", read_only=True)
    priority = serializers.CharField(source="order.priority", read_only=True)
    customer_name = serializers.CharField(source="order.customer_name", read_only=True)

    def get_remaining_quantity(self, obj):
        return str(max(obj.order.quantity - obj.order.dispatched_quantity, 0))

    class Meta:
        model = DeliveryChallan
        fields = ["id", "challan_number", "order", "order_number", "order_group_code", "product_name", "customer_name",
                  "quantity", "ordered_quantity", "dispatched_quantity", "remaining_quantity", "unit",
                  "priority", "status", "document_data", "issued_at", "printed_at", "completed_at", "order_created_at"]
        read_only_fields = ["id", "challan_number", "order", "order_number", "order_group_code", "product_name", "customer_name",
                            "ordered_quantity", "dispatched_quantity", "remaining_quantity", "unit", "priority", "status",
                            "issued_at", "printed_at", "completed_at", "order_created_at"]
