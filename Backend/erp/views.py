# API VIEWS: browser requests arrive here, permissions are checked, and services/models are called.
import hashlib,secrets,jwt
from datetime import timedelta
from django.conf import settings
from django.contrib.auth import authenticate
from django.contrib.auth.models import User
from django.utils import timezone
from decimal import Decimal
from rest_framework import viewsets
from rest_framework.decorators import action,api_view,permission_classes,parser_classes
from rest_framework.permissions import AllowAny
from rest_framework.parsers import MultiPartParser, FormParser
from rest_framework.response import Response
from .models import *
from .serializers import *
from .authentication import access_token
from .permissions import RolePermission, user_can
from .services import create_product,adjust_stock,receive_stock,consume_fifo,stock_health,complete_production,order_availability,consume_order_stock,create_order_workflow
from .notifications import enqueue_order_notifications
from django.db import transaction
from rest_framework.exceptions import ValidationError
from decimal import Decimal, InvalidOperation

def record_audit(request, action, module, description):
    AuditLog.objects.create(user=request.user, action=action, module=module, description=description)

def user_data(user): return UserSerializer(user).data

@api_view(["POST"])
@permission_classes([AllowAny])
def login(request):
    """Authenticate by email/password and issue access/refresh JWTs."""
    email=str(request.data.get("email","")).strip()
    password=str(request.data.get("password",""))
    user=User.objects.filter(email__iexact=email).first()
    if not user or not user.is_active or not authenticate(username=user.username,password=password):
        return Response({"detail":"Invalid email or password."},status=401)

    try:
        refresh=jwt.encode(
            {"sub":str(user.pk),"type":"refresh","exp":timezone.now()+timedelta(days=14)},
            settings.SECRET_KEY,
            algorithm="HS256",
        )
        RefreshToken.objects.create(
            user=user,
            token_hash=hashlib.sha256(refresh.encode()).hexdigest(),
            expires_at=timezone.now()+timedelta(days=14),
        )
        return Response({
            "access":access_token(user),
            "refresh":refresh,
            "user":user_data(user),
        })
    except Exception as exc:
        # Keep API failures JSON so the browser never renders Django's
        # full debug HTML inside the login error box.
        return Response({"detail":f"Login service error: {exc}"},status=500)

@api_view(["POST"])
@permission_classes([AllowAny])
def refresh(request):
    """Issue a fresh short-lived access token from a valid refresh token."""
    raw=request.data.get("refresh","")
    try:
        d=jwt.decode(raw,settings.SECRET_KEY,algorithms=["HS256"])
        if d.get("type")!="refresh": raise ValueError()
        h=hashlib.sha256(raw.encode()).hexdigest()
        rt=RefreshToken.objects.get(token_hash=h,revoked=False,expires_at__gt=timezone.now())
        return Response({"access":access_token(rt.user)})
    except Exception: return Response({"detail":"Invalid or expired refresh token."},status=401)

@api_view(["POST"])
def logout(request):
    """Revoke outstanding refresh tokens for the signed-in user."""
    RefreshToken.objects.filter(user=request.user,revoked=False).update(revoked=True)
    return Response({"ok":True})

@api_view(["GET"])
def me(request): return Response(user_data(request.user))

@api_view(["POST"])
def change_password(request):
    """Allow a signed-in user to change their own password securely."""
    current_password = str(request.data.get("current_password", ""))
    new_password = str(request.data.get("new_password", ""))
    if not current_password or not new_password:
        return Response({"detail": "Current and new passwords are required."}, status=400)
    if len(new_password) < 8:
        return Response({"detail": "New password must contain at least 8 characters."}, status=400)
    if not request.user.check_password(current_password):
        return Response({"detail": "Current password is incorrect."}, status=400)
    if current_password == new_password:
        return Response({"detail": "New password must be different from the current password."}, status=400)
    request.user.set_password(new_password)
    request.user.save(update_fields=["password"])
    RefreshToken.objects.filter(user=request.user, revoked=False).update(revoked=True)
    record_audit(request, "user.password_changed", "Account", "User changed their password")
    return Response({"ok": True, "detail": "Password updated. Please sign in again."})

class ProductViewSet(viewsets.ModelViewSet):
    queryset=Product.objects.filter(is_active=True).order_by("name"); serializer_class=ProductSerializer
    def get_permissions(self):
        self.required_permission = {
            "list": "products.read",
            "retrieve": "products.read",
            "create": "inventory.product.create",
            "update": "inventory.product.edit",
            "partial_update": "inventory.product.edit",
            "destroy": "inventory.product.delete",
        }.get(self.action, "products.read")
        return [RolePermission()]
    def create(self,request,*a,**k):
        data=request.data.copy()
        for key in ("minimum_stock","quantity","thickness"):
            if key in data and data[key]=="": data[key]=0
        try:
            product=create_product(dict(data))
        except Exception as exc:
            return Response({"detail":str(exc)},status=400)
        record_audit(request,"product.created","Products",f"Created {product.name}")
        return Response(ProductSerializer(product).data,status=201)

    @transaction.atomic
    def update(self,request,*a,**k):
        product=self.get_object()
        old_quantity=Inventory.objects.filter(product=product).values_list("quantity",flat=True).first()
        data=dict(request.data)
        raw_quantity=data.pop("quantity", None)
        serializer=self.get_serializer(product,data=data,partial=k.get("partial",False))
        serializer.is_valid(raise_exception=True)
        product=serializer.save()

        if raw_quantity is not None and str(raw_quantity).strip() != "":
            try:
                new_quantity=Decimal(str(raw_quantity))
            except (InvalidOperation, TypeError, ValueError):
                raise ValidationError({"quantity":"Enter a valid stock quantity."})
            if not new_quantity.is_finite() or new_quantity < 0:
                raise ValidationError({"quantity":"Stock quantity must be a valid non-negative number."})

            inv,created=Inventory.objects.get_or_create(product=product,defaults={"quantity":new_quantity})
            previous=Decimal(str(old_quantity or 0))
            if not created and inv.quantity != new_quantity:
                delta=new_quantity-inv.quantity
                inv.quantity=new_quantity
                inv.save(update_fields=["quantity","updated_at"])
                StockMovement.objects.create(
                    product=product,
                    quantity_change=delta,
                    quantity_after=new_quantity,
                    movement_type="adjustment",
                    note="Quantity changed from Edit Product form"
                )

        record_audit(request,"product.updated","Inventory",f"Updated product #{product.pk}")
        return Response(ProductSerializer(product).data)

    def destroy(self,request,*a,**k):
        product=self.get_object()
        if (product.orders.exists() or product.production_orders.exists()
                or product.bom_items.exists() or product.used_in_boms.exists()):
            return Response(
                {"detail":"This product is linked to orders, production, or a BOM. Remove those references before deleting it."},
                status=400
            )
        # Archive instead of hard-deleting: retain stock movement and audit history.
        name=product.name
        product.is_active=False
        product.save(update_fields=["is_active"])
        record_audit(request,"product.deleted","Inventory",f"Archived product {name}")
        return Response(status=204)

class InventoryViewSet(viewsets.ReadOnlyModelViewSet):
    queryset=Inventory.objects.select_related("product").filter(product__is_active=True).order_by("product__name"); serializer_class=InventorySerializer

    def get_permissions(self):
        self.required_permission = "inventory.write" if self.action == "stock" else "inventory.view"
        return [RolePermission()]
    @action(detail=False,methods=["get"])
    def low_stock(self,request):
        rows=[x for x in self.get_queryset() if x.quantity<=x.product.minimum_stock]
        return Response(self.get_serializer(rows,many=True).data)
    @action(detail=False,methods=["patch"],url_path=r"(?P<product_id>[^/.]+)/stock")
    def stock(self,request,product_id=None):
        self.required_permission="inventory.write"
        try:
            delta=Decimal(str(request.data.get("delta","0")))
            if not delta.is_finite() or delta == 0:
                return Response({"detail":"Enter a valid non-zero stock adjustment."},status=400)
            inv=adjust_stock(product_id,delta,str(request.data.get("note","Manual adjustment")))
            record_audit(request,"stock.adjusted","Inventory",f"Adjusted {inv.product.name} by {delta}")
            return Response(InventorySerializer(inv).data)
        except (InvalidOperation, TypeError, ValueError) as e:
            return Response({"detail":str(e) or "Invalid stock adjustment."},status=400)
        except Exception as e:
            return Response({"detail":str(e)},status=400)

class OrderViewSet(viewsets.ModelViewSet):
    queryset=Order.objects.select_related("product").order_by("-created_at"); serializer_class=OrderSerializer
    def get_permissions(self):
        self.required_permission="orders.received.view" if self.action == "list" else ("orders.view" if self.action in ("retrieve","availability") else "orders.write"); return [RolePermission()]

    @action(detail=False,methods=["get"])
    def availability(self,request):
        try:
            product=Product.objects.get(pk=request.query_params.get("product"))
            quantity=Decimal(str(request.query_params.get("quantity", "0")))
            if not quantity.is_finite() or quantity <= 0:
                return Response({"detail":"Quantity must be greater than zero."},status=400)
            order_type=request.query_params.get("order_type", "semi-finished")
            return Response(order_availability(product,quantity,order_type))
        except Product.DoesNotExist:
            return Response({"detail":"Select a valid product."},status=400)
        except Exception as exc:
            return Response({"detail":str(exc)},status=400)

    @transaction.atomic
    def perform_create(self,serializer):
        data=self.request.data
        order_type=str(data.get("order_type") or ("finished" if serializer.validated_data["product"].product_type in ("finished", "raw-material") else "semi-finished")).strip().lower()
        order_type={"manufactured":"semi-finished","readymade":"finished"}.get(order_type,order_type)
        if order_type not in ("semi-finished", "finished"):
            raise ValidationError({"detail":"Order type must be Semi-Finished or Finished."})
        order=serializer.save(order_number=f"ORD-{secrets.token_hex(5).upper()}",
                              order_type=order_type,status="pending-acceptance")
        self._created_order=order
        vendor_emails=list(order.vendor_emails or [])
        if not vendor_emails and order.vendor_email: vendor_emails=[order.vendor_email]
        email_details=(f"CC Emails: {', '.join(vendor_emails) or 'Not Provided'}; "
                       f"Customer Email: {order.customer_email or 'Not Provided'}")
        Notification.objects.create(title="New order received",
            message=f"{order.order_number} is awaiting acceptance. Customer: {order.customer_name}. {email_details}",kind="order")
        record_audit(self.request,"order.created","Orders",f"Created {order.order_number}; awaiting acceptance; {email_details}")
        if order.customer_email or order.vendor_emails or order.vendor_whatsapp:
            transaction.on_commit(lambda order_id=order.pk: enqueue_order_notifications(order_id))
        self._notification_results={"email":{"status":"queued"},"whatsapp":{"status":"queued"}}

    def create(self,request,*args,**kwargs):
        # Preflight outside the atomic create transaction so a blocked order
        # still leaves a persistent in-app notification.
        try:
            product=Product.objects.get(pk=request.data.get("product"))
            quantity=Decimal(str(request.data.get("quantity", "0")))
            order_type=str(request.data.get("order_type") or ("finished" if product.product_type in ("finished", "raw-material") else "semi-finished"))
            check=order_availability(product,quantity,order_type)
            if not check["available"]:
                Notification.objects.create(title="Order blocked: insufficient stock",message=f"{request.data.get('customer_name','Customer')}: {product.name} x {quantity}. {check['message']}",kind="warning")
                return Response({"detail":check["message"],"availability":check},status=400)
        except Product.DoesNotExist:
            return Response({"detail":"Select a valid product."},status=400)
        except Exception as exc:
            return Response({"detail":str(exc)},status=400)
        response=super().create(request,*args,**kwargs)
        if hasattr(self,"_notification_results"):
            response.data["notifications"]=self._notification_results
        if hasattr(self,"_created_order"):
            response.data["status"]=self._created_order.status
            response.data["production_created"]=False
        return response

    @action(detail=True,methods=["post"])
    @transaction.atomic
    def accept(self,request,pk=None):
        order=self.get_object()
        if order.status != "pending-acceptance":
            return Response({"detail":"Only orders in Received Order can be accepted."},status=400)
        try:
            create_order_workflow(order)
        except Exception as exc:
            return Response({"detail":str(exc)},status=400)
        order.received_status = "accepted"
        order.save(update_fields=["received_status"])
        order.refresh_from_db()
        Notification.objects.create(title="Order accepted",message=f"{order.order_number} was accepted and moved to Orders.",kind="success")
        record_audit(request,"order.accepted","Orders",f"Accepted {order.order_number}")
        return Response(self.get_serializer(order).data)

    @action(detail=True,methods=["post"])
    @transaction.atomic
    def reject(self, request, pk=None):
        order = self.get_object()
        reason = str(request.data.get("reason", "")).strip()
        if order.status != "pending-acceptance":
            return Response({"detail": "Only a received order can be rejected."}, status=400)
        if not reason:
            return Response({"detail": "A rejection reason is required."}, status=400)
        order.status = "rejected"
        order.received_status = "rejected"
        order.rejection_reason = reason
        order.save(update_fields=["status", "received_status", "rejection_reason"])
        Notification.objects.create(title="Order rejected", message=f"{order.order_number} was rejected. Reason: {reason}", kind="warning")
        record_audit(request, "order.rejected", "Received Orders", f"Rejected {order.order_number}: {reason}")
        return Response(self.get_serializer(order).data)

    @action(detail=True,methods=["post"])
    @transaction.atomic
    def hold(self, request, pk=None):
        order = self.get_object()
        if order.received_status not in ("pending", "accepted"):
            return Response({"detail": "This order cannot be put on hold in its current state."}, status=400)
        order.received_status = "on-hold"
        order.save(update_fields=["received_status"])
        Notification.objects.create(title="Order put on hold", message=f"{order.order_number} was put on hold.", kind="warning")
        record_audit(request, "order.on_hold", "Received Orders", f"Put {order.order_number} on hold")
        return Response(self.get_serializer(order).data)

    @action(detail=True,methods=["post"])
    @transaction.atomic
    def release(self, request, pk=None):
        order = self.get_object()
        if order.received_status != "on-hold":
            return Response({"detail": "Only an on-hold order can be released."}, status=400)
        order.received_status = "pending" if order.status == "pending-acceptance" else "accepted"
        order.save(update_fields=["received_status"])
        record_audit(request, "order.hold_released", "Received Orders", f"Released {order.order_number} from hold")
        return Response(self.get_serializer(order).data)

    @action(detail=True,methods=["patch"])
    @transaction.atomic
    def transition(self,request,pk=None):
        order=self.get_object()
        new_status=str(request.data.get("status", ""))
        transitions={"new-order":{"in-production"},"in-production":{"packed"},
                     "packed":{"dispatched"},"dispatched":{"delivered"},"delivered":set()}
        if new_status not in {"in-production","new-order","packed","dispatched","delivered"}:
            return Response({"detail":"Invalid order status."},status=400)
        if new_status == "delivered":
            return Response({"detail":"Complete delivery from the Delivery Challan section so the delivery document is recorded."}, status=400)
        if new_status != order.status and new_status not in transitions.get(order.status,set()):
            return Response({"detail":"Invalid order status transition. Follow In Production → Packed → Dispatched → Delivered."},status=400)
        if new_status=="dispatched" and order.status!="dispatched":
            WarehouseTransaction.objects.create(product=order.product,transaction_type="dispatch",
                quantity=order.quantity,reference=order.order_number,notes="Order dispatched")
        order.status=new_status
        order.save(update_fields=["status"])
        Notification.objects.create(title="Order status updated",message=f"{order.order_number} status changed to {new_status.replace('-', ' ')}.",kind="order")
        record_audit(request,"order.status_changed","Orders",f"{order.order_number} -> {new_status}")
        return Response(self.get_serializer(order).data)

    @action(detail=True,methods=["patch"])
    def complete(self,request,pk=None):
        order=self.get_object()
        if order.order_type.strip().lower() in ("semi-finished", "manufactured"):
            job=order.production_jobs.order_by("-started_at").first()
            if job:
                try: complete_production(job)
                except Exception as exc: return Response({"detail":str(exc)},status=400)
                order.refresh_from_db()
            else:
                order.status="packed"; order.save(update_fields=["status"])
        else:
            order.status="packed"; order.save(update_fields=["status"])
        return Response(self.get_serializer(order).data)

class ProductionViewSet(viewsets.ModelViewSet):
    queryset=ProductionOrder.objects.select_related("product").order_by("-started_at"); serializer_class=ProductionSerializer
    def get_permissions(self):
        self.required_permission="production.view" if self.action in ("list","retrieve") else "production.write"; return [RolePermission()]
    def perform_create(self,serializer):
        job=serializer.save(production_number=f"PROD-{secrets.token_hex(5).upper()}")
        record_audit(self.request,"production.created","Production",f"Created {job.production_number}")
    @action(detail=True,methods=["post"])
    def complete(self,request,pk=None):
        try:
            p, allocations=complete_production(self.get_object())
        except Exception as e:
            return Response({"detail":str(e)},status=400)
        record_audit(request,"production.completed","Production",f"Completed {p.production_number}")
        return Response({"production":self.get_serializer(p).data,"fifo_allocations":allocations})

class BOMViewSet(viewsets.ModelViewSet):
    queryset=BOMItem.objects.select_related("product","component_product").order_by("product__name"); serializer_class=BOMSerializer
    def perform_create(self,serializer):
        item=serializer.save()
        record_audit(self.request,"bom.created","BOM",f"Added {item.component_product.name} to {item.product.name}")
    def perform_destroy(self,instance):
        record_audit(self.request,"bom.deleted","BOM",f"Removed {instance.component_product.name} from {instance.product.name}")
        instance.delete()
    def get_permissions(self):
        self.required_permission="bom.read" if self.action in ("list","retrieve") else "bom.write"; return [RolePermission()]

@api_view(["GET","PATCH"])
def notifications(request):
    if request.method=="GET":
        rows=Notification.objects.all()[:200]
        return Response(NotificationSerializer(rows,many=True).data)
    action_name=request.data.get("action")
    if action_name=="read_all": Notification.objects.filter(is_read=False).update(is_read=True)
    elif action_name=="clear_all": Notification.objects.all().delete()
    elif request.data.get("id"): Notification.objects.filter(pk=request.data.get("id")).update(is_read=True)
    return Response({"ok":True})

@api_view(["GET","PATCH"])
@permission_classes([AllowAny])
def branding(request):
    """Read or update the single shared company/logo branding record."""
    if request.method=="PATCH" and not user_can(request.user,"settings.branding") and getattr(getattr(request.user,"profile",None),"role","") not in ("super-admin","admin"):
        return Response({"detail":"Only an administrator can change branding."},status=403)
    obj=BrandSettings.current()
    if request.method=="PATCH":
        for key in ("company_name","tagline","logo_text","logo_color","logo_style"):
            if key in request.data: setattr(obj,key,str(request.data[key]).strip())
        if not obj.logo_text: obj.logo_text="S"
        if not __import__("re").fullmatch(r"#[0-9A-Fa-f]{6}",obj.logo_color):
            return Response({"detail":"Logo color must be a hex color such as #2563eb."},status=400)
        if obj.logo_style not in ("rounded","circle","square"): return Response({"detail":"Invalid logo style."},status=400)
        obj.save()
        record_audit(request,"branding.updated","Administration",f"Updated logo and company identity for {obj.company_name}")
    return Response(BrandSettingsSerializer(obj).data)

@api_view(["GET"])
def health(request): return Response({"ok":True,"service":"SEAON ERP","database":"sqlite"})


@api_view(["GET"])
def dashboard(request):
    """One small endpoint used by the dashboard cards and charts."""
    if not user_can(request.user, "dashboard.view"):
        return Response({"detail": "Dashboard access is not enabled for your account."}, status=403)
    from django.db.models import Sum
    orders=Order.objects.all()
    production=ProductionOrder.objects.all()
    inventory=Inventory.objects.select_related("product")
    low=[x for x in inventory if x.quantity <= x.product.minimum_stock]
    return Response({
        "orders_total":orders.count(),
        "orders_pending":orders.filter(status__in=["pending","created","approved","new-order","in-production"]).count(),
        "orders_completed":orders.filter(status="completed").count(),
        "production_active":production.filter(status="in-progress").count(),
        "inventory_items":inventory.count(),
        "low_stock":len(low),
        "stock_units":sum((x.quantity for x in inventory), Decimal("0")),
        "returns_open":ReturnRecord.objects.exclude(status="closed").count(),
        "warehouse_queue":WarehouseTransaction.objects.filter(transaction_type__in=["pick","pack","dispatch"]).count(),
        "fifo_batches":InventoryBatch.objects.filter(remaining_quantity__gt=0).count(),
        "stock_health":stock_health(),
        "recent_orders":Order.objects.select_related("product").order_by("-created_at")[:8].values(
            "id","order_number","customer_name","status","quantity","product__name","created_at"),
    })

@api_view(["GET","POST"])
def batches(request):
    """List FIFO batches or receive stock into a new dated batch."""
    if request.method=="GET":
        if not user_can(request.user,"inventory.fifo"): return Response({"detail":"Permission denied."},status=403)
        return Response(BatchSerializer(InventoryBatch.objects.select_related("product").all()[:1000],many=True).data)
    if not user_can(request.user,"inventory.receive"): return Response({"detail":"Permission denied."},status=403)
    data=request.data
    try:
        product=Product.objects.get(pk=data.get("product"))
        quantity=Decimal(str(data.get("quantity", "0")))
        unit_cost=Decimal(str(data.get("unit_cost", "0") or "0"))
        if not quantity.is_finite() or quantity <= 0:
            return Response({"detail":"Quantity must be greater than zero."},status=400)
        if not unit_cost.is_finite() or unit_cost < 0:
            return Response({"detail":"Unit cost cannot be negative."},status=400)
        batch=receive_stock(product,quantity,data.get("vendor",""),data.get("batch_code",""),unit_cost,data.get("received_date") or None,data.get("expiry_date") or None,data.get("reference",""))
        record_audit(request,"stock.received","Inventory",f"Received {batch.quantity} {product.unit} of {product.name}")
        return Response(BatchSerializer(batch).data,status=201)
    except Exception as e: return Response({"detail":str(e)},status=400)

@api_view(["POST"])
def fifo_consume(request):
    """Consume a requested quantity from the oldest eligible stock batches."""
    if not user_can(request.user,"inventory.fifo"): return Response({"detail":"Permission denied."},status=403)
    try:
        product=Product.objects.get(pk=request.data.get("product"))
        quantity=Decimal(str(request.data.get("quantity", "0")))
        if not quantity.is_finite() or quantity <= 0:
            return Response({"detail":"Quantity must be greater than zero."},status=400)
        allocations=consume_fifo(product,quantity,request.data.get("reference",""))
        record_audit(request,"fifo.consumed","Inventory",f"FIFO consumed {request.data.get('quantity')} {product.unit} of {product.name}")
        return Response({"ok":True,"allocations":allocations})
    except Exception as e: return Response({"detail":str(e)},status=400)

@api_view(["GET", "POST"])
def warehouse(request):
    """List warehouse movements or record a validated stock movement.

    Inward movements increase stock. Pick, putaway, pack and dispatch are
    recorded as workflow events here: order acceptance already consumes stock,
    so a second deduction during picking would incorrectly double-decrement it.
    Returns are restocked only when the return case reaches "closed".
    """
    if request.method == "GET":
        if not user_can(request.user, "inventory.view"):
            return Response({"detail": "Permission denied."}, status=403)
        rows = WarehouseTransaction.objects.select_related("product").order_by("-created_at")[:1000]
        return Response(WarehouseSerializer(rows, many=True).data)

    if not user_can(request.user, "warehouse.receive"):
        return Response({"detail": "Permission denied."}, status=403)

    try:
        product = Product.objects.get(pk=request.data.get("product"))
        quantity = Decimal(str(request.data.get("quantity", "0")))
        movement_type = str(request.data.get("transaction_type", "inward"))
        allowed_types = {choice[0] for choice in WarehouseTransaction.TYPES}
        if movement_type not in allowed_types:
            return Response({"detail": "Choose a valid warehouse movement type."}, status=400)
        if quantity <= 0:
            return Response({"detail": "Quantity must be greater than zero."}, status=400)

        reference = str(request.data.get("reference", "")).strip()
        notes = str(request.data.get("notes", "")).strip()

        # Keep stock balances, FIFO batches and the movement ledger in sync.
        with transaction.atomic():
            if movement_type in ("inward", "return-receive"):
                receive_stock(product, quantity, reference=reference)
                # receive_stock writes the inward ledger row. Add a second row
                # only when the event is specifically a returned item.
                if movement_type == "return-receive":
                    WarehouseTransaction.objects.filter(
                        product=product, transaction_type="inward", quantity=quantity,
                        reference=reference
                    ).order_by("-created_at").first().delete()
                    WarehouseTransaction.objects.create(
                        product=product, transaction_type=movement_type,
                        quantity=quantity, reference=reference, notes=notes
                    )
            else:
                # Workflow movements are recorded without another stock change.
                # Stock is consumed when an order is accepted or through the
                # dedicated FIFO consumption action, not again during packing.
                WarehouseTransaction.objects.create(
                    product=product, transaction_type=movement_type,
                    quantity=quantity, reference=reference, notes=notes
                )

            record_audit(request, f"warehouse.{movement_type}", "Warehouse",
                         f"{movement_type.title()} {quantity} {product.unit} of {product.name}")

        return Response({"ok": True, "movement_type": movement_type}, status=201)
    except Product.DoesNotExist:
        return Response({"detail": "Select a valid product."}, status=400)
    except Exception as exc:
        return Response({"detail": str(exc)}, status=400)

@api_view(["GET", "POST", "PATCH"])
def delivery_challans(request, pk=None):
    """Create independent partial-dispatch challans and retain immutable print snapshots."""
    if request.method == "GET":
        if not user_can(request.user, "orders.view"):
            return Response({"detail": "Permission denied."}, status=403)
        rows = DeliveryChallan.objects.filter(printed_at__isnull=False).select_related("order", "order__product").order_by("-issued_at")
        return Response(DeliveryChallanSerializer(rows, many=True).data)

    if request.method == "POST":
        if not user_can(request.user, "orders.dispatch"):
            return Response({"detail": "Permission denied."}, status=403)
        try:
            with transaction.atomic():
                order = Order.objects.select_for_update().select_related("product").get(pk=request.data.get("order"))
                remaining = order.quantity - order.dispatched_quantity
                if order.status not in ("packed", "dispatched"):
                    return Response({"detail": "A challan is available after an order is packed."}, status=400)
                if remaining <= 0:
                    return Response({"detail": "This order has no remaining quantity to dispatch."}, status=400)
                challan = DeliveryChallan.objects.create(
                    order=order,
                    challan_number=f"DC-{timezone.now():%Y%m%d}-{secrets.token_hex(3).upper()}",
                    quantity=remaining,
                    created_by=request.user,
                    document_data={
                        "recipient": order.customer_name,
                        "particulars": order.product.name,
                        "order_number": order.order_number,
                        "product_name": order.product.name,
                        "unit": order.product.unit,
                        "priority": order.priority,
                        "notes": order.notes,
                    },
                )
                record_audit(request, "delivery_challan.created", "Delivery Challan",
                             f"Created {challan.challan_number} for {order.order_number}")
                return Response(DeliveryChallanSerializer(challan).data, status=201)
        except Order.DoesNotExist:
            return Response({"detail": "Order not found."}, status=404)

    if not user_can(request.user, "orders.dispatch"):
        return Response({"detail": "Permission denied."}, status=403)
    if not pk:
        return Response({"detail": "Challan ID is required."}, status=400)
    try:
        with transaction.atomic():
            challan = DeliveryChallan.objects.select_for_update().select_related("order", "order__product").get(pk=pk)
            order = Order.objects.select_for_update().get(pk=challan.order_id)
            action_name = request.data.get("action", "save")
            if action_name in ("save", "print"):
                if challan.printed_at:
                    return Response({"detail": "This challan has already been printed. Create a new challan for another dispatch."}, status=400)
                payload = request.data.get("document_data", {})
                if not isinstance(payload, dict):
                    return Response({"detail": "Invalid challan details."}, status=400)
                try:
                    quantity = Decimal(str(request.data.get("quantity", challan.quantity)))
                except Exception:
                    return Response({"detail": "Enter a valid quantity."}, status=400)
                remaining = order.quantity - order.dispatched_quantity
                if quantity < 1 or quantity > remaining:
                    return Response({"detail": f"Quantity must be between 1 and the remaining ordered quantity ({remaining})."}, status=400)
                # Merge a server-side snapshot of product/order facts with editable challan fields.
                snapshot = {
                    "order_number": order.order_number,
                    "order_date": order.created_at.isoformat(),
                    "customer_name": order.customer_name,
                    "product_name": order.product.name,
                    "unit": order.product.unit,
                    "priority": order.priority,
                    "ordered_quantity": str(order.quantity),
                    "dispatched_before": str(order.dispatched_quantity),
                    **payload,
                    "quantity": str(quantity),
                }
                challan.quantity = quantity
                challan.document_data = snapshot
                fields = ["quantity", "document_data"]
                if action_name == "print":
                    challan.printed_at = timezone.now()
                    challan.status = "completed"
                    fields += ["printed_at", "status"]
                    order.dispatched_quantity = order.dispatched_quantity + quantity
                    order.status = "delivered" if order.dispatched_quantity >= order.quantity else "dispatched"
                    order.save(update_fields=["dispatched_quantity", "status"])
                    Notification.objects.create(
                        title="Delivery challan printed",
                        message=f"{quantity} {order.product.unit} of {order.order_number} dispatched on {challan.challan_number}.",
                        kind="success",
                    )
                challan.save(update_fields=fields)
                record_audit(request, f"delivery_challan.{action_name}", "Delivery Challan",
                             f"{action_name.title()} {challan.challan_number} for {order.order_number}: {quantity}")
                return Response(DeliveryChallanSerializer(challan).data)
            if action_name == "complete":
                if not challan.printed_at:
                    return Response({"detail": "Print the challan before completing it."}, status=400)
                return Response(DeliveryChallanSerializer(challan).data)
            return Response({"detail": "Unsupported request."}, status=405)
    except DeliveryChallan.DoesNotExist:
        return Response({"detail": "Delivery challan not found."}, status=404)

@api_view(["GET", "POST", "PATCH"])
def returns(request, pk=None):
    """List returns, create a return case, or advance/edit a return case."""
    if request.method == "GET":
        if not user_can(request.user, "returns.view"):
            return Response({"detail": "Permission denied."}, status=403)
        rows = ReturnRecord.objects.select_related("order", "order__product").order_by("-created_at")
        return Response(ReturnSerializer(rows, many=True).data)

    if not user_can(request.user, "returns.manage"):
        return Response({"detail": "Permission denied."}, status=403)

    if request.method == "POST":
        try:
            order = Order.objects.get(pk=request.data.get("order"))
            return_quantity = Decimal(str(request.data.get("return_quantity") or order.quantity))
            if not return_quantity.is_finite() or return_quantity <= 0 or return_quantity > order.quantity:
                return Response({"detail": f"Return quantity must be between 0 and {order.quantity}."}, status=400)
            item = ReturnRecord.objects.create(
                order=order,
                return_quantity=return_quantity,
                reason=request.data.get("reason", ""),
                damage_notes=request.data.get("damage_notes", ""),
                photos=request.data.get("photos", ""),
                replacement_mode=request.data.get("replacement_mode", "replacement"),
            )
            Notification.objects.create(
                title="Return requested",
                message=f"Return #{item.id} was opened for {order.order_number} ({return_quantity} {order.product.unit}).",
                kind="warning",
            )
            record_audit(request, "return.created", "Returns", f"Created return for {order.order_number}")
            return Response(ReturnSerializer(item).data, status=201)
        except Order.DoesNotExist:
            return Response({"detail": "Select a valid order."}, status=400)
        except Exception as exc:
            return Response({"detail": str(exc)}, status=400)

    try:
        item = ReturnRecord.objects.select_related("order", "order__product").get(pk=pk)
    except ReturnRecord.DoesNotExist:
        return Response({"detail": "Return not found."}, status=404)

    allowed_fields = ("status", "damage_notes", "replacement_mode", "redelivery_status")
    previous_status = item.status
    for key in allowed_fields:
        if key in request.data:
            setattr(item, key, request.data[key])

    valid_statuses = {choice[0] for choice in ReturnRecord.STATUS}
    if item.status not in valid_statuses:
        return Response({"detail": "Invalid return status."}, status=400)

    # Restock returned goods once, when the case is marked Return Completed. The flag
    # prevents repeated PATCH requests from adding the same quantity twice.
    with transaction.atomic():
        if item.status == "closed" and not item.return_stock_added:
            inv, _ = Inventory.objects.select_for_update().get_or_create(
                product=item.order.product, defaults={"quantity": Decimal("0")}
            )
            inv.quantity += item.return_quantity
            inv.save(update_fields=["quantity", "updated_at"])
            StockMovement.objects.create(
                product=item.order.product,
                quantity_change=item.return_quantity,
                quantity_after=inv.quantity,
                movement_type="return-receive",
                note=f"Return #{item.id} / {item.order.order_number}",
            )
            WarehouseTransaction.objects.create(
                product=item.order.product,
                transaction_type="return-receive",
                quantity=item.return_quantity,
                reference=item.order.order_number,
                notes=f"Returned goods received for return #{item.id}",
            )
            item.return_stock_added = True
        item.save()

    if previous_status != item.status:
        Notification.objects.create(
            title="Return status updated",
            message=f"Return #{item.id} for {item.order.order_number} is now {item.get_status_display()}.",
            kind="info",
        )
    record_audit(request, "return.updated", "Returns", f"Updated return #{item.id} to {item.status}")
    return Response(ReturnSerializer(item).data)

@api_view(["GET"])
def reports(request):
    """Return aggregate stock, order, production and returns counts for reports."""
    if not user_can(request.user,"reports.view"): return Response({"detail":"Permission denied."},status=403)
    return Response({
        "stock":stock_health(),
        "orders_by_status":{status:Order.objects.filter(status=status).count() for status in ["new-order","in-production","packed","dispatched","pending","cancelled"]},
        "production_by_status":{status:ProductionOrder.objects.filter(status=status).count() for status in ["in-progress","completed","cancelled"]},
        "returns_by_status":{status:ReturnRecord.objects.filter(status=status).count() for status in ["requested","received","inspection","repair","replacement","redelivery","closed"]},
    })


# Excel import helpers. Column names are normalized so common spreadsheet
# headings (Item Name, Product, Qty, Minimum Stock, etc.) are accepted.
def _excel_rows(upload):
    from openpyxl import load_workbook
    from io import BytesIO
    workbook = load_workbook(filename=BytesIO(upload.read()), read_only=True, data_only=True)
    sheet = workbook.active
    values = sheet.iter_rows(values_only=True)
    headers = next(values, None)
    if not headers:
        raise ValueError("The Excel file is empty.")
    def key(value):
        return "".join(ch for ch in str(value or "").strip().lower() if ch.isalnum())
    header_keys = [key(value) for value in headers]
    rows = []
    for row_number, values_row in enumerate(values, start=2):
        if not any(value not in (None, "") for value in values_row):
            continue
        rows.append((row_number, {header_keys[i]: values_row[i] for i in range(min(len(header_keys), len(values_row))) if header_keys[i]}))
    return rows

def _excel_value(row, *names, default=""):
    for name in names:
        key = "".join(ch for ch in name.lower() if ch.isalnum())
        if row.get(key) not in (None, ""):
            return row[key]
    return default

@api_view(["POST"])
@parser_classes([MultiPartParser, FormParser])
def import_inventory_products(request):
    if not user_can(request.user, "inventory.import.products"):
        return Response({"detail":"Permission denied."}, status=403)
    upload = request.FILES.get("file")
    if not upload or not upload.name.lower().endswith((".xlsx", ".xlsm")):
        return Response({"detail":"Upload an .xlsx Excel file."}, status=400)
    from django.db import transaction
    from .services import create_product
    created = updated = 0
    try:
        rows = _excel_rows(upload)
        with transaction.atomic():
            for row_number, row in rows:
                name = str(_excel_value(row, "item name", "product name", "product", "name")).strip()
                if not name:
                    raise ValueError(f"Row {row_number}: Item Name is required.")
                product_type = str(_excel_value(row, "type", "product type", default="raw-material")).strip().lower().replace(" ", "-")
                unit = str(_excel_value(row, "unit", default="pcs")).strip()
                supplied_sku = str(_excel_value(row, "sku", "item code", "product code")).strip()
                sku = supplied_sku or f"SEA-IMP-{timezone.now():%y%m%d%H%M%S}-{row_number}"
                quantity = Decimal(str(_excel_value(row, "quantity", "qty", "opening stock", default=0)))
                minimum = Decimal(str(_excel_value(row, "minimum stock", "min stock", "reorder level", default=0)))
                if not quantity.is_finite() or quantity < 0 or not minimum.is_finite() or minimum < 0:
                    raise ValueError(f"Row {row_number}: Quantity and Minimum Stock must be non-negative numbers.")
                data = {"name":name,"sku":sku,"product_type":product_type,"unit":unit,"minimum_stock":minimum,
                        "color":str(_excel_value(row,"color",default="")),"liner_type":str(_excel_value(row,"liner type",default="General")),
                        "size":str(_excel_value(row,"size",default="")),"location":str(_excel_value(row,"location",default="")),
                        "thickness":_excel_value(row,"thickness",default=None)}
                if supplied_sku:
                    product = Product.objects.filter(sku=sku).first()
                else:
                    # Match the full variant identity, not just the name. Many
                    # SEAON items share a name but differ by colour, size or liner.
                    product = Product.objects.filter(
                        name__iexact=name, is_active=True, product_type=product_type,
                        color=data["color"], liner_type=data["liner_type"],
                        size=data["size"], thickness=data["thickness"],
                    ).first()
                    if product:
                        sku = product.sku
                        data["sku"] = sku
                if product:
                    for key, value in data.items(): setattr(product, key, value)
                    product.save()
                    inv, _ = Inventory.objects.get_or_create(product=product)
                    delta = quantity - inv.quantity
                    inv.quantity = quantity; inv.save(update_fields=["quantity", "updated_at"])
                    if delta: StockMovement.objects.create(product=product, quantity_change=delta, quantity_after=quantity, movement_type="import", note="Excel product import")
                    updated += 1
                else:
                    data["quantity"] = quantity
                    product = create_product(data)
                    created += 1
        record_audit(request,"inventory.products_imported","Inventory",f"Imported {created} new and updated {updated} products from Excel.")
        return Response({"ok":True,"created":created,"updated":updated,"total":created+updated})
    except Exception as exc:
        return Response({"detail":str(exc)}, status=400)

@api_view(["POST"])
@parser_classes([MultiPartParser, FormParser])
def import_received_stock(request):
    if not user_can(request.user, "inventory.import.received"):
        return Response({"detail":"Permission denied."}, status=403)
    upload = request.FILES.get("file")
    if not upload or not upload.name.lower().endswith((".xlsx", ".xlsm")):
        return Response({"detail":"Upload an .xlsx Excel file."}, status=400)
    from django.db import transaction
    from .services import receive_stock
    imported = 0
    try:
        rows = _excel_rows(upload)
        with transaction.atomic():
            for row_number, row in rows:
                sku = str(_excel_value(row,"sku","item code","product code")).strip()
                name = str(_excel_value(row,"item name","product name","product","name")).strip()
                product = Product.objects.filter(sku=sku).first() if sku else None
                if not product and name:
                    product = Product.objects.filter(name__iexact=name, is_active=True).first()
                if not product:
                    raise ValueError(f"Row {row_number}: Product not found. Include a valid SKU or exact product name.")
                quantity = Decimal(str(_excel_value(row,"quantity","qty","received quantity",default=0)))
                if not quantity.is_finite() or quantity <= 0:
                    raise ValueError(f"Row {row_number}: Quantity must be greater than zero.")
                receive_stock(product, quantity,
                    str(_excel_value(row,"vendor","supplier")),
                    str(_excel_value(row,"batch code","batch")),
                    Decimal(str(_excel_value(row,"unit cost","cost",default=0) or 0)),
                    _excel_value(row,"received date",default=None) or None,
                    _excel_value(row,"expiry date",default=None) or None,
                    str(_excel_value(row,"reference","grn","purchase order")))
                imported += 1
        record_audit(request,"inventory.received_stock_imported","Inventory",f"Imported {imported} received stock rows from Excel.")
        return Response({"ok":True,"imported":imported})
    except Exception as exc:
        return Response({"detail":str(exc)}, status=400)
