# API VIEWS: browser requests arrive here, permissions are checked, and services/models are called.
import hashlib,secrets,jwt,re
from datetime import timedelta
from django.conf import settings
from django.contrib.auth import authenticate
from django.contrib.auth.models import User
from django.utils import timezone
from decimal import Decimal
from rest_framework import viewsets
from rest_framework.decorators import action,api_view,permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from .models import *
from .serializers import *
from .authentication import access_token
from .permissions import RolePermission, user_can
from .services import create_product,adjust_stock,receive_stock,consume_fifo,stock_health,complete_production,order_availability,consume_order_stock,create_order_workflow
from .notifications import enqueue_order_notifications, create_event_notification
from django.db import transaction
from django.db.models import Q
from rest_framework.exceptions import ValidationError
from decimal import Decimal, InvalidOperation
from io import BytesIO
from openpyxl import load_workbook
from django.utils.dateparse import parse_date

def next_order_group_code():
    """Return the next sequential public order ID: A001 ... Z999.

    A shared group code is generated once per order submission and reused for
    each product line in that submission. Older non-sequential references are
    ignored so existing records remain untouched.
    """
    valid_codes = []
    # Lock existing order rows while calculating the next value. This also
    # protects the sequence on databases that support SELECT FOR UPDATE.
    for code in Order.objects.select_for_update().values_list("order_group_code", flat=True):
        match = re.fullmatch(r"([A-Z])(\d{3})", str(code or "").strip().upper())
        if match:
            letter, number = match.groups()
            valid_codes.append((ord(letter) - ord("A")) * 999 + int(number))

    next_value = max(valid_codes, default=0) + 1
    if next_value > 26 * 999:
        raise ValidationError({"detail": "The order ID sequence has reached Z999."})

    letter = chr(ord("A") + (next_value - 1) // 999)
    number = (next_value - 1) % 999 + 1
    return f"{letter}{number:03d}"


def record_audit(request, action, module, description):
    AuditLog.objects.create(user=request.user, action=action, module=module, description=description)

def user_data(user): return UserSerializer(user).data

@api_view(["POST"])
@permission_classes([AllowAny])
def login(request):
    """Authenticate by username (or legacy email) and issue access/refresh JWTs."""
    identifier = str(request.data.get("username") or request.data.get("email") or request.data.get("identifier") or "").strip()
    password = str(request.data.get("password", ""))
    user = User.objects.filter(username__iexact=identifier).first()
    # Keep compatibility with older accounts that used an email as their username.
    if user is None and "@" in identifier:
        user = User.objects.filter(email__iexact=identifier).first()
    if not user or not user.is_active or not authenticate(username=user.username, password=password):
        return Response({"detail":"Invalid username or password."},status=401)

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
        create_event_notification("user_login", "User logged in", f"{user.get_full_name() or user.username} signed in.", "info")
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
    create_event_notification("user_logout", "User logged out", f"{request.user.get_full_name() or request.user.username} signed out.", "info")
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
    if len(new_password) < 6:
        return Response({"detail": "New password must contain at least 6 characters."}, status=400)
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
        permission_by_action = {
            "list": "products.read", "retrieve": "products.read",
            "create": "inventory.product.create",
            "update": "inventory.product.edit", "partial_update": "inventory.product.edit",
            "destroy": "inventory.product.delete",
        }
        self.required_permission = permission_by_action.get(self.action, "inventory.product.edit")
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
        if raw_quantity is not None and not user_can(request.user, "inventory.adjust"):
            current_quantity = Inventory.objects.filter(product=product).values_list("quantity", flat=True).first()
            try:
                submitted_quantity = Decimal(str(raw_quantity or 0))
            except (InvalidOperation, TypeError, ValueError):
                return Response({"detail": "Enter a valid stock quantity."}, status=400)
            if current_quantity is not None and submitted_quantity != current_quantity:
                return Response({"detail": "You do not have permission to adjust stock."}, status=403)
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
        self.required_permission = "inventory.adjust" if self.action == "stock" else "inventory.view"
        return [RolePermission()]
    @action(detail=False,methods=["get"])
    def low_stock(self,request):
        rows=[x for x in self.get_queryset() if x.quantity<=x.product.minimum_stock]
        return Response(self.get_serializer(rows,many=True).data)
    @action(detail=False,methods=["patch"],url_path=r"(?P<product_id>[^/.]+)/stock")
    def stock(self,request,product_id=None):
        self.required_permission="inventory.adjust"
        try:
            delta=Decimal(str(request.data.get("delta","0")))
            if not delta.is_finite() or delta == 0:
                return Response({"detail":"Enter a valid non-zero stock adjustment."},status=400)
            inv=adjust_stock(product_id,delta,str(request.data.get("note","Manual adjustment")))
            create_event_notification("stock_updated", "Stock adjusted", f"{inv.product.name} stock changed by {delta}. Available quantity: {inv.quantity} {inv.product.unit}.", "info")
            record_audit(request,"stock.adjusted","Inventory",f"Adjusted {inv.product.name} by {delta}")
            return Response(InventorySerializer(inv).data)
        except (InvalidOperation, TypeError, ValueError) as e:
            return Response({"detail":str(e) or "Invalid stock adjustment."},status=400)
        except Exception as e:
            return Response({"detail":str(e)},status=400)

class OrderViewSet(viewsets.ModelViewSet):
    queryset=Order.objects.select_related("product").order_by("-created_at"); serializer_class=OrderSerializer

    def get_permissions(self):
        if self.action == "list":
            self.required_permission = "orders.list"
        elif self.action in ("accept", "reject", "hold", "release"):
            self.required_permission = "received_orders.manage"
        elif self.action == "cancel_rejected":
            self.required_permission = "orders.rejected.cancel"
        elif self.action == "transition":
            self.required_permission = "orders.transition"
        elif self.action in ("retrieve", "availability"):
            self.required_permission = "orders.read"
        elif self.action == "create":
            if self.request.data.get("repost_of"):
                self.required_permission = "orders.rejected.repost"
            else:
                channel = str(self.request.data.get("order_channel") or "post").strip().lower()
                self.required_permission = "orders.create.email" if channel == "email" else "orders.create.post"
        else:
            self.required_permission = "orders.manage"
        return [RolePermission()]

    def get_queryset(self):
        queryset = super().get_queryset()
        role = getattr(getattr(self.request.user, "profile", None), "role", "viewer")
        from .permissions import role_permission_codes
        codes = role_permission_codes(role)
        if "*" in codes:
            return queryset

        if self.action == "list":
            # Build a union of the exact sections granted to this role. A role
            # can be scoped to Received Orders, Live Orders, or both.
            from django.db.models import Q
            visibility = Q(pk__in=[])
            received_codes = {
                "received_orders.view_received", "received_orders.view_accepted",
                "received_orders.view_rejected", "received_orders.manage", "orders.approve",
            }
            has_received_scope = bool(codes & received_codes)
            if "received_orders.manage" in codes or "orders.approve" in codes:
                visibility |= Q(status="pending-acceptance") | (Q(received_status="accepted") & ~Q(status="pending-acceptance")) | Q(received_status="rejected") | Q(status="rejected")
            else:
                if "received_orders.view_received" in codes:
                    visibility |= Q(status="pending-acceptance")
                if "received_orders.view_accepted" in codes:
                    visibility |= Q(received_status="accepted") & ~Q(status="pending-acceptance")
                if "received_orders.view_rejected" in codes:
                    visibility |= Q(received_status="rejected") | Q(status="rejected")

            if "orders.rejected.view" in codes:
                visibility |= Q(received_status="rejected") | Q(status="rejected")
            if "orders.all.view" in codes:
                visibility |= Q()
            live_scope = bool(codes & {"orders.live.view", "orders.view", "orders.manage", "orders.high_priority.manage", "orders.dispatch", "orders.status.update"})
            if live_scope:
                live = ~Q(status="pending-acceptance") & ~Q(status="rejected") & ~Q(received_status="rejected") & ~Q(status="delivered")
                if "orders.manage" not in codes and "orders.view" not in codes and "orders.live.view" not in codes and "orders.high_priority.manage" in codes:
                    live &= Q(priority__iexact="high")
                visibility |= live

            delivered_scope = bool(codes & {"orders.delivered.view", "orders.view", "orders.manage", "orders.dispatch", "orders.status.update"})
            if delivered_scope:
                visibility |= Q(status="delivered")
            return queryset.filter(visibility)

        if self.action in ("transition", "retrieve") and "orders.manage" not in codes and "orders.high_priority.manage" in codes and "orders.view" not in codes:
            return queryset.filter(priority__iexact="high")
        return queryset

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
        # One short public reference is shared by all product lines submitted
        # together. The first request generates it; subsequent requests reuse it.
        group_code = str(data.get("order_group_code") or "").strip().upper()
        if group_code:
            if len(group_code) != 4 or not group_code.isalnum():
                raise ValidationError({"order_group_code": "Order reference must contain exactly four letters or numbers."})
            existing = Order.objects.filter(order_group_code=group_code).first()
            if existing and existing.customer_name != serializer.validated_data.get("customer_name"):
                raise ValidationError({"order_group_code": "This order reference belongs to another customer."})
        else:
            group_code = next_order_group_code()
        repost_id = data.get("repost_of")
        repost_source = Order.objects.filter(pk=repost_id).first() if repost_id else None
        if repost_id and not repost_source:
            raise ValidationError({"repost_of": "The rejected order could not be found."})
        order=serializer.save(order_number=f"ORD-{secrets.token_hex(5).upper()}",
                              order_group_code=group_code, order_type=order_type,
                              order_channel=str(data.get("order_channel") or "post"),
                              repost_of=repost_source, status="pending-acceptance", received_status="pending")
        self._created_order=order
        vendor_emails=list(order.vendor_emails or [])
        if not vendor_emails and order.vendor_email: vendor_emails=[order.vendor_email]
        email_details=(f"CC Emails: {', '.join(vendor_emails) or 'Not Provided'}; "
                       f"Customer Email: {order.customer_email or 'Not Provided'}")
        create_event_notification("order_reposted" if repost_source else "order_created", "Order re-posted" if repost_source else "New order received",
            f"{order.order_group_code or order.order_number} is awaiting acceptance. Customer: {order.customer_name}. {email_details}", "order", priority=getattr(order, "priority", "normal"))
        record_audit(self.request,"order.created","Orders",f"Created {order.order_group_code or order.order_number}; awaiting acceptance; {email_details}")
        if order.customer_email or order.vendor_emails or order.vendor_whatsapp:
            transaction.on_commit(lambda order_id=order.pk: enqueue_order_notifications(order_id))
        self._notification_results={"email":{"status":"queued"},"whatsapp":{"status":"queued"}}

    def create(self,request,*args,**kwargs):
        # Creating a received order is independent of BOM configuration and
        # current stock. Inventory linkage is chosen later during acceptance.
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
        link_inventory = request.data.get("link_inventory", True)
        if isinstance(link_inventory, str):
            link_inventory = link_inventory.strip().lower() in {"1", "true", "yes", "on"}
        else:
            link_inventory = bool(link_inventory)

        if link_inventory:
            try:
                create_order_workflow(order)
            except Exception as exc:
                return Response({"detail":str(exc)},status=400)
        else:
            # Accept the order without reserving/consuming stock, creating
            # stock movements, or creating a production reservation.
            order.status = "new-order"
            order.save(update_fields=["status"])

        order.inventory_linked = link_inventory
        order.received_status = "accepted"
        order.save(update_fields=["inventory_linked", "received_status"])
        order.refresh_from_db()
        acceptance_mode = "with inventory" if link_inventory else "without inventory"
        create_event_notification("order_accepted", "Order accepted", f"{order.order_group_code or order.order_number} was accepted {acceptance_mode} and moved to Orders.", "success", priority=getattr(order, "priority", "normal"))
        record_audit(request,"order.accepted","Orders",f"Accepted {order.order_group_code or order.order_number} {acceptance_mode}")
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
        create_event_notification("order_rejected", "Order rejected", f"{order.order_group_code or order.order_number} was rejected. Reason: {reason}", "warning", priority=getattr(order, "priority", "normal"))
        record_audit(request, "order.rejected", "Received Orders", f"Rejected {order.order_group_code or order.order_number}: {reason}")
        return Response(self.get_serializer(order).data)

    @action(detail=True,methods=["post"])
    @transaction.atomic
    def hold(self, request, pk=None):
        order = self.get_object()
        if order.received_status not in ("pending", "accepted"):
            return Response({"detail": "This order cannot be put on hold in its current state."}, status=400)
        order.received_status = "on-hold"
        order.save(update_fields=["received_status"])
        Notification.objects.create(title="Order put on hold", message=f"{order.order_group_code or order.order_number} was put on hold.", kind="warning")
        record_audit(request, "order.on_hold", "Received Orders", f"Put {order.order_group_code or order.order_number} on hold")
        return Response(self.get_serializer(order).data)

    @action(detail=True,methods=["post"])
    @transaction.atomic
    def release(self, request, pk=None):
        order = self.get_object()
        if order.received_status != "on-hold":
            return Response({"detail": "Only an on-hold order can be released."}, status=400)
        order.received_status = "pending" if order.status == "pending-acceptance" else "accepted"
        order.save(update_fields=["received_status"])
        record_audit(request, "order.hold_released", "Received Orders", f"Released {order.order_group_code or order.order_number} from hold")
        return Response(self.get_serializer(order).data)

    @action(detail=True,methods=["post"], url_path="cancel-rejected")
    @transaction.atomic
    def cancel_rejected(self, request, pk=None):
        order = self.get_object()
        if order.status != "rejected" and order.received_status != "rejected":
            return Response({"detail": "Only rejected orders can be cancelled here."}, status=400)
        if order.is_cancelled:
            return Response({"detail": "This rejected order is already cancelled."}, status=400)
        order.is_cancelled = True
        order.save(update_fields=["is_cancelled"])
        Notification.objects.create(title="Rejected order cancelled", message=f"{order.order_group_code or order.order_number} was cancelled permanently.", kind="warning")
        record_audit(request, "order.rejected_cancelled", "Create Orders", f"Cancelled rejected order {order.order_group_code or order.order_number}")
        return Response(self.get_serializer(order).data)

    @action(detail=True,methods=["patch"])
    @transaction.atomic
    def transition(self,request,pk=None):
        order=self.get_object()
        new_status=str(request.data.get("status", ""))
        # Production can be started or marked packed directly when the work
        # is already complete. Physical dispatch remains handled by Delivery Challan.
        transitions={"new-order":{"in-production","packed"},"in-production":{"packed"},
                     "packed":{"dispatched"},"dispatched":{"delivered"},"delivered":set()}
        if new_status not in {"in-production","new-order","packed","dispatched","delivered"}:
            return Response({"detail":"Invalid order status."},status=400)
        if new_status == "delivered":
            return Response({"detail":"Complete delivery from the Delivery Challan section so the delivery document is recorded."}, status=400)
        if new_status != order.status and new_status not in transitions.get(order.status,set()):
            return Response({"detail":"Invalid order status transition. Follow In Production → Packed → Dispatched → Delivered."},status=400)
        if new_status=="dispatched" and order.status!="dispatched":
            WarehouseTransaction.objects.create(product=order.product,transaction_type="dispatch",
                quantity=order.quantity,reference=order.order_group_code or order.order_number,notes="Order dispatched")
        order.status=new_status
        order.save(update_fields=["status"])
        if new_status == "packed":
            create_event_notification("order_packed", "Order packed", f"{order.order_group_code or order.order_number} status changed to packed and is ready for Delivery Challan.", "order", priority=getattr(order, "priority", "normal"))
        record_audit(request,"order.status_changed","Orders",f"{order.order_group_code or order.order_number} -> {new_status}")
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

@api_view(["GET", "PATCH"])
def notifications(request):
    from .models import NotificationPreference
    preference, _ = NotificationPreference.objects.get_or_create(user=request.user)
    if request.method == "GET":
        role = getattr(getattr(request.user, "profile", None), "role", "viewer")
        rows = Notification.objects.filter(
            Q(expires_at__isnull=True) | Q(expires_at__gt=timezone.now())
        ).order_by("-created_at")[:500]
        visible = []
        for row in rows:
            enabled = getattr(preference, f"{row.priority}_priority_enabled", True)
            if role in (row.recipient_roles or []) and enabled:
                visible.append(row)
        response = NotificationSerializer(visible, many=True).data
        for item in response:
            item["toast_duration_seconds"] = preference.toast_duration_seconds
            item["tone"] = getattr(preference, f"{item['priority']}_priority_tone", item["tone"])
        return Response(response)
    # Keep the existing notification-center actions compatible.
    action_name = request.data.get("action")
    role = getattr(getattr(request.user, "profile", None), "role", "viewer")
    visible_ids = [row.pk for row in Notification.objects.order_by("-created_at")[:500] if role in (row.recipient_roles or [])]
    visible = Notification.objects.filter(pk__in=visible_ids)
    if action_name == "read_all":
        visible.filter(is_read=False).update(is_read=True)
    elif action_name == "clear_all":
        visible.delete()
    elif request.data.get("id"):
        visible.filter(pk=request.data.get("id")).update(is_read=True)
    return Response({"ok": True})

@api_view(["GET", "PATCH"])
def notification_preferences(request):
    from .models import NotificationPreference
    preference, _ = NotificationPreference.objects.get_or_create(user=request.user)
    if request.method == "PATCH":
        for key in ("high_priority_enabled", "normal_priority_enabled", "low_priority_enabled"):
            if key in request.data: setattr(preference, key, bool(request.data[key]))
        if "toast_duration_seconds" in request.data:
            preference.toast_duration_seconds = max(1, min(60, int(request.data["toast_duration_seconds"])))
        preference.save()
    return Response({
        "high_priority_enabled": preference.high_priority_enabled,
        "normal_priority_enabled": preference.normal_priority_enabled,
        "low_priority_enabled": preference.low_priority_enabled,
        "toast_duration_seconds": preference.toast_duration_seconds,
    })

@api_view(["GET", "PATCH"])
def notification_rules(request):
    if getattr(getattr(request.user, "profile", None), "role", "") not in ("admin", "super-admin"):
        return Response({"detail": "Only administrators can manage notification settings."}, status=403)
    from .notifications import ensure_notification_rules
    ensure_notification_rules()
    if request.method == "GET":
        return Response(list(NotificationRule.objects.order_by("id").values()))
    for row in request.data.get("rules", []):
        rule = NotificationRule.objects.filter(event=row.get("event")).first()
        if not rule: continue
        rule.recipient_roles = [str(x) for x in row.get("recipient_roles", []) if str(x)]
        seconds = row.get("duration_seconds")
        if seconds is not None:
            rule.duration_seconds = max(0, min(31536000, int(seconds)))
            rule.duration_minutes = rule.duration_seconds // 60
        rule.tone = str(row.get("tone", rule.tone))[:30]
        rule.preset_sound = str(row.get("preset_sound", rule.preset_sound))[:80]
        rule.high_priority_tone = str(row.get("high_priority_tone", "urgent"))[:30]
        rule.normal_priority_tone = str(row.get("normal_priority_tone", "default"))[:30]
        rule.low_priority_enabled = bool(row.get("low_priority_enabled", True))
        rule.low_priority_tone = str(row.get("low_priority_tone", "soft"))[:30]
        rule.enabled = bool(row.get("enabled", True))
        rule.save()
    return Response(list(NotificationRule.objects.order_by("id").values()))

@api_view(["POST"])
def notification_audio_upload(request):
    if getattr(getattr(request.user, "profile", None), "role", "") not in ("admin", "super-admin"):
        return Response({"detail": "Only administrators can upload notification audio."}, status=403)
    uploaded = request.FILES.get("file")
    event = str(request.data.get("event", ""))
    rule = NotificationRule.objects.filter(event=event).first()
    if not uploaded or not rule:
        return Response({"detail": "Select a valid event and audio file."}, status=400)
    if uploaded.size > 5 * 1024 * 1024:
        return Response({"detail": "Audio file must be 5 MB or smaller."}, status=400)
    import os, uuid
    from pathlib import Path
    extension = Path(uploaded.name).suffix.lower()
    allowed = {".mp3", ".wav", ".ogg", ".m4a"}
    if extension not in allowed:
        return Response({"detail": "Allowed audio formats: MP3, WAV, OGG and M4A."}, status=400)
    try:
        from django.core.files.storage import FileSystemStorage
        media_dir = Path(settings.MEDIA_ROOT) / "notification-audio"
        media_dir.mkdir(parents=True, exist_ok=True)
        storage = FileSystemStorage(location=str(settings.MEDIA_ROOT), base_url=settings.MEDIA_URL)
        safe_name = f"notification-audio/{event}-{uuid.uuid4().hex[:10]}{extension}"
        saved_name = storage.save(safe_name, uploaded)
        rule.audio_file = storage.url(saved_name)
        rule.tone = "custom"
        rule.save(update_fields=["audio_file", "tone", "updated_at"])
        return Response({"event": event, "audio_file": rule.audio_file})
    except Exception as exc:
        return Response({"detail": f"Audio upload failed: {exc.__class__.__name__}. Check MEDIA_ROOT write permissions."}, status=500)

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
            "id","order_number","order_group_code","customer_name","status","quantity","product__name","created_at"),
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

def _normalise_excel_header(value):
    return re.sub(r"[^a-z0-9]+", "_", str(value or "").strip().lower()).strip("_")


def _excel_records(upload):
    """Read Excel tables even when sheets contain multiple titled sections."""
    name = str(getattr(upload, "name", "")).lower()
    if not name.endswith((".xlsx", ".xlsm")):
        raise ValueError("Please upload an Excel .xlsx or .xlsm file.")

    workbook = load_workbook(BytesIO(upload.read()), data_only=True, read_only=True)
    records = []
    known_headers = {
        "item_name", "product_name", "product", "name", "sku", "item_code",
        "product_code", "quantity", "qty", "available_stock", "current_stock",
        "opening_stock", "minimum_stock", "min_stock", "units_of_measure",
        "unit", "uom", "thickness_mm", "width_mm", "length_meters",
        "received_quantity", "received_qty", "vendor", "supplier"
    }

    try:
        for sheet in workbook.worksheets:
            preview = list(sheet.iter_rows(values_only=True))
            if not preview:
                continue
            header_rows = []
            for index, candidate in enumerate(preview):
                keys = [_normalise_excel_header(value) for value in candidate]
                score = len({key for key in keys if key in known_headers})
                # A table is recognizable from its column labels alone. Quantity
                # is optional: many stock sheets contain dimensions/minimums only.
                if score >= 2:
                    header_rows.append(index)

            for section_index, header_index in enumerate(header_rows):
                headers = preview[header_index]
                keys = [_normalise_excel_header(value) for value in headers]
                next_header = header_rows[section_index + 1] if section_index + 1 < len(header_rows) else len(preview)
                # Section titles in real stock workbooks often share their row
                # with a report date in a far-right cell. Treat the first text
                # cell as the section title and ignore date/numeric metadata.
                title = ""
                for title_row in reversed(preview[:header_index]):
                    first_value = next((value for value in title_row if value not in (None, "")), None)
                    if first_value is None:
                        continue
                    if isinstance(first_value, str) and _normalise_excel_header(first_value) not in known_headers:
                        title = first_value.strip()
                        break
                for offset in range(header_index + 1, next_header):
                    values_row = preview[offset]
                    if not any(value not in (None, "") for value in values_row):
                        continue
                    row = {key: value for key, value in zip(keys, values_row) if key and value not in (None, "")}
                    if not row:
                        continue
                    row["_sheet_name"] = sheet.title
                    if title:
                        row["_report_title"] = title
                    records.append((f"{sheet.title}!{offset + 1}", row))
    finally:
        workbook.close()

    # An empty workbook is a valid preview result; callers can show an empty
    # editable preview instead of forcing users to add mandatory columns.
    return records


def _excel_value(row, *names, default=""):
    for name in names:
        key = _normalise_excel_header(name)
        if key in row and row[key] not in (None, ""):
            return row[key]
    return default


def _excel_decimal(value, label, default="0"):
    try:
        result = Decimal(str(value if value not in (None, "") else default).replace(",", "").strip())
    except (InvalidOperation, TypeError, ValueError):
        raise ValueError(f"{label} must be a valid number.")
    if not result.is_finite() or result < 0:
        raise ValueError(f"{label} cannot be negative.")
    return result


@api_view(["POST"])
def preview_inventory_import(request):
    """Parse an Excel workbook and return editable rows without changing stock."""
    kind = str(request.data.get("kind", "")).strip().lower()
    permission = "inventory.import.products" if kind == "products" else "inventory.import.received" if kind == "received" else None
    if not permission:
        return Response({"detail": "Choose a valid import type."}, status=400)
    if not user_can(request.user, permission):
        return Response({"detail": "Permission denied."}, status=403)
    uploads = request.FILES.getlist("files") or ([request.FILES["file"]] if request.FILES.get("file") else [])
    if not uploads:
        return Response({"detail": "Choose one or more Excel files to import."}, status=400)
    records = []
    for upload in uploads:
        try:
            records.extend(_excel_records(upload))
        except Exception as exc:
            return Response({"detail": f"{upload.name}: {exc}"}, status=400)

    rows, errors = [], []
    for row_number, row in records:
        try:
            if kind == "products":
                section_title = str(row.get("_report_title", "") or _excel_value(row, "report title", "sheet name", default="")).strip()
                sheet_name = str(row.get("_sheet_name", "Sheet") or "Sheet").strip()
                explicit_name = str(_excel_value(row, "item name", "product name", "product", "name", default="")).strip()
                thickness = str(_excel_value(row, "thickness", "thickness mm", default="")).strip()
                width = _excel_value(row, "width", "width mm", default="")
                length = _excel_value(row, "length", "length meters", "length m", default="")
                size = str(_excel_value(row, "size", "dimension", default="")).strip()
                if not size:
                    dimensions = []
                    if width not in (None, ""): dimensions.append(f"{width} mm")
                    if length not in (None, ""): dimensions.append(f"{length} mtr")
                    size = " x ".join(dimensions)
                # A section title (e.g. Black Gasket) plus its dimensions is
                # sufficient product identity. Never ask the user to type a name.
                variant = " x ".join(part for part in [f"{thickness} mm" if thickness else "", size] if part)
                generated_name = section_title
                if generated_name and variant:
                    generated_name = f"{generated_name} - {variant}"
                item = {
                    "name": explicit_name or generated_name,
                    # SKU is intentionally ignored; it is optional and is not
                    # displayed or required by the import workflow.
                    "sku": "",
                    "product_type": str(_excel_value(row, "type", "product type", "category", default="raw-material")).strip() or "raw-material",
                    "quantity": str(_excel_value(row, "quantity", "qty", "opening stock", "available stock", "current stock", "stock", default=0)),
                    "unit": str(_excel_value(row, "unit", "uom", "units of measure", "unit of measure", default="pcs")).strip() or "pcs",
                    "minimum_stock": str(_excel_value(row, "minimum stock", "min stock", "reorder level", default=0)),
                    "liner_type": str(_excel_value(row, "liner type", "liner", default="General")).strip() or "General",
                    "thickness": thickness,
                    "size": size,
                    "color": str(_excel_value(row, "color", "colour", default="")).strip(),
                    "location": str(_excel_value(row, "location", "warehouse", default="")).strip(),
                    "source_data": {key: str(value) for key, value in row.items() if not key.startswith("_") and value not in (None, "")},
                }
                if not item["color"] and section_title:
                    title_lower = section_title.lower()
                    item["color"] = next((shade for shade in ("black", "blue", "white", "red", "green", "yellow", "silver") if shade in title_lower), "")
                # Ignore spacer / subtotal rows that have no product dimensions
                # and no explicit product identity instead of creating a fake item.
                # Keep rows with any extracted business data. Missing columns
                # remain empty/defaulted rather than producing validation errors.
                if not any(str(value).strip() for key, value in item.items() if key not in {"sku"}):
                    continue
                if not item["name"]:
                    item["name"] = f"{section_title or sheet_name} - {variant or f'Row {row_number}'}"
                # Keep source values as-is in preview. Missing or differently
                # formatted values must not block extraction.
            else:
                item = {
                    "sku": str(_excel_value(row, "sku", "item code", "product code")).strip(),
                    "name": str(_excel_value(row, "item name", "product name", "product", "name")).strip(),
                    "quantity": str(_excel_value(row, "quantity", "qty", "received quantity", "received qty", default="")),
                    "vendor": str(_excel_value(row, "vendor", "supplier", default="")).strip(),
                    "batch_code": str(_excel_value(row, "batch code", "batch", default="")).strip(),
                    "unit_cost": str(_excel_value(row, "unit cost", "cost", "rate", default=0)),
                    "received_date": (_excel_value(row, "received date", "date", default="").date().isoformat() if hasattr(_excel_value(row, "received date", "date", default=""), "date") else str(_excel_value(row, "received date", "date", default=""))),
                    "expiry_date": (_excel_value(row, "expiry date", "expiry", default="").date().isoformat() if hasattr(_excel_value(row, "expiry date", "expiry", default=""), "date") else str(_excel_value(row, "expiry date", "expiry", default=""))),
                    "reference": str(_excel_value(row, "reference", "grn", "purchase reference", default="")).strip(),
                }
                # Received-stock preview is permissive too. Blank fields are
                # preserved for editing; incomplete rows are skipped at commit.
                if not item["name"]:
                    item["name"] = f"{row.get('_report_title') or row.get('_sheet_name') or 'Imported item'} - {row_number}"
            rows.append(item)
        except Exception as exc:
            errors.append({"row": row_number, "error": str(exc)})
    return Response({"rows": rows, "errors": errors, "total": len(rows)})


@api_view(["POST"])
def commit_inventory_import(request):
    """Commit user-reviewed and edited product or received-stock rows."""
    kind = str(request.data.get("kind", "")).strip().lower()
    permission = "inventory.import.products" if kind == "products" else "inventory.import.received" if kind == "received" else None
    if not permission:
        return Response({"detail": "Choose a valid import type."}, status=400)
    if not user_can(request.user, permission):
        return Response({"detail": "Permission denied."}, status=403)
    rows = request.data.get("rows")
    if not isinstance(rows, list) or not rows:
        return Response({"detail": "There are no rows to import."}, status=400)

    imported, created, updated, errors = 0, 0, 0, []
    for index, row in enumerate(rows, start=1):
        try:
            if not isinstance(row, dict): raise ValueError("Invalid row data.")
            if kind == "products":
                name = str(row.get("name", "")).strip()
                product_type = str(row.get("product_type", "raw-material")).strip().lower().replace(" ", "-")
                sku = str(row.get("sku", "")).strip()
                unit = str(row.get("unit", "pcs")).strip() or "pcs"
                def import_number(value):
                    try: return _excel_decimal(value, "Value")
                    except ValueError: return Decimal("0")
                quantity = import_number(row.get("quantity", 0))
                minimum = import_number(row.get("minimum_stock", 0))
                thickness = import_number(row.get("thickness")) if str(row.get("thickness", "")).strip() else None
                if not name:
                    name = f"Imported item {index}"
                    values_name = name
                else:
                    values_name = name
                if not product_type or len(product_type) > 30: product_type = "raw-material"
                values = {"name":values_name,"product_type":product_type,"unit":unit,"minimum_stock":minimum,"location":str(row.get("location", "")).strip(),"thickness":thickness,"size":str(row.get("size", "")).strip(),"color":str(row.get("color", "")).strip(),"liner_type":str(row.get("liner_type", "")).strip(),"excel_data":row.get("source_data") or {}}
                with transaction.atomic():
                    product = Product.objects.filter(sku=sku).first() if sku else Product.objects.filter(name__iexact=name, product_type=product_type, is_active=True).first()
                    if product:
                        if str(row.get("_duplicate_action", "")).lower() != "merge":
                            raise ValueError("This product already exists. Select it in the duplicate review and choose Merge, or remove it from the import.")
                        for key, value in values.items(): setattr(product, key, value)
                        product.is_active = True; product.save()
                        inv, _ = Inventory.objects.get_or_create(product=product)
                        # Merge means add imported opening stock to the existing balance.
                        new_quantity = inv.quantity + quantity
                        delta = quantity
                        if delta:
                            inv.quantity = new_quantity; inv.save(update_fields=["quantity", "updated_at"])
                            StockMovement.objects.create(product=product, quantity_change=delta, quantity_after=new_quantity, movement_type="import", note="Merged reviewed Excel product import")
                        updated += 1
                    else:
                        sku = sku or f"IMP-{secrets.token_hex(6).upper()}"
                        create_product({**values, "sku":sku, "quantity":quantity}); created += 1
                imported += 1
            else:
                sku = str(row.get("sku", "")).strip(); name = str(row.get("name", "")).strip()
                product = Product.objects.filter(sku=sku, is_active=True).first() if sku else None
                if product is None and name: product = Product.objects.filter(name__iexact=name, is_active=True).first()
                if product is None or row.get("quantity") in (None, ""):
                    # No required fields in the source workbook: leave incomplete
                    # received-stock rows in preview and skip them at commit.
                    continue
                try: quantity = _excel_decimal(row.get("quantity"), "Received Quantity")
                except ValueError: continue
                if quantity <= 0: continue
                try: unit_cost = _excel_decimal(row.get("unit_cost", 0), "Unit Cost")
                except ValueError: unit_cost = Decimal("0")
                received_date = str(row.get("received_date", "")).strip() or None
                expiry_date = str(row.get("expiry_date", "")).strip() or None
                if received_date:
                    received_date = parse_date(received_date)
                    if received_date is None: raise ValueError("Received Date must use YYYY-MM-DD format.")
                if expiry_date:
                    expiry_date = parse_date(expiry_date)
                    if expiry_date is None: raise ValueError("Expiry Date must use YYYY-MM-DD format.")
                with transaction.atomic():
                    receive_stock(product, quantity, vendor=str(row.get("vendor", "")).strip(), batch_code=str(row.get("batch_code", "")).strip(), unit_cost=unit_cost, received_date=received_date, expiry_date=expiry_date, reference=str(row.get("reference", "")).strip() or "Reviewed Excel stock import")
                imported += 1
        except Exception as exc:
            errors.append({"row": index, "error": str(exc)})

    record_audit(request, "inventory.products_imported" if kind == "products" else "inventory.stock_imported", "Inventory", f"Imported {imported} reviewed {kind} rows")
    return Response({"imported": imported, "created": created, "updated": updated, "errors": errors})


@api_view(["POST"])
def import_inventory_products(request):
    """Bulk create/update product master rows from an Excel workbook."""
    if not user_can(request.user, "inventory.import.products"):
        return Response({"detail": "Permission denied."}, status=403)
    upload = request.FILES.get("file")
    if not upload:
        return Response({"detail": "Choose an Excel file to import."}, status=400)
    try:
        records = _excel_records(upload)
    except Exception as exc:
        return Response({"detail": str(exc)}, status=400)

    imported, created, updated, errors = 0, 0, 0, []
    for row_number, row in records:
        try:
            name = str(_excel_value(row, "item name", "product name", "product", "name")).strip()
            product_type = str(_excel_value(row, "type", "product type", "category", default="raw-material")).strip().lower().replace(" ", "-")
            if not name:
                raise ValueError("Product / Item Name is required.")
            if not product_type:
                raise ValueError("Product Type is required.")
            if len(product_type) > 30:
                raise ValueError("Product Type must be 30 characters or fewer.")
            sku = str(_excel_value(row, "sku", "item code", "product code")).strip()
            unit = str(_excel_value(row, "unit", "uom", default="pcs")).strip() or "pcs"
            quantity = _excel_decimal(_excel_value(row, "quantity", "qty", "opening stock", "available stock", default=0), "Quantity")
            minimum = _excel_decimal(_excel_value(row, "minimum stock", "min stock", "reorder level", default=0), "Minimum Stock")
            thickness_raw = _excel_value(row, "thickness", "thickness mm", default=None)
            thickness = None if thickness_raw in (None, "") else _excel_decimal(thickness_raw, "Thickness")
            values = {
                "name": name, "product_type": product_type, "unit": unit,
                "minimum_stock": minimum,
                "location": str(_excel_value(row, "location", "warehouse", default="")).strip(),
                "thickness": thickness,
                "size": str(_excel_value(row, "size", "dimension", default="")).strip(),
                "color": str(_excel_value(row, "color", "colour", default="")).strip(),
                "liner_type": str(_excel_value(row, "liner type", "liner", default="General")).strip() or "General",
            }
            with transaction.atomic():
                product = Product.objects.filter(sku=sku).first() if sku else None
                if product is None and not sku:
                    product = Product.objects.filter(name__iexact=name, product_type=product_type, is_active=True).first()
                if product:
                    for key, value in values.items():
                        setattr(product, key, value)
                    product.is_active = True
                    product.save()
                    inv, _ = Inventory.objects.get_or_create(product=product)
                    delta = quantity - inv.quantity
                    if delta:
                        inv.quantity = quantity
                        inv.save(update_fields=["quantity", "updated_at"])
                        StockMovement.objects.create(product=product, quantity_change=delta, quantity_after=quantity, movement_type="import", note=f"Product import: {upload.name}")
                    updated += 1
                else:
                    if not sku:
                        sku = f"IMP-{secrets.token_hex(6).upper()}"
                    product = create_product({**values, "sku": sku, "quantity": quantity})
                    created += 1
                imported += 1
        except Exception as exc:
            errors.append({"row": row_number, "error": str(exc)})

    record_audit(request, "inventory.products_imported", "Inventory", f"Imported {imported} product rows from {upload.name}")
    return Response({"imported": imported, "created": created, "updated": updated, "errors": errors}, status=200)


@api_view(["POST"])
def import_received_stock(request):
    """Receive multiple stock rows from Excel and preserve batch/movement history."""
    if not user_can(request.user, "inventory.import.received"):
        return Response({"detail": "Permission denied."}, status=403)
    upload = request.FILES.get("file")
    if not upload:
        return Response({"detail": "Choose an Excel file to import."}, status=400)
    try:
        records = _excel_records(upload)
    except Exception as exc:
        return Response({"detail": str(exc)}, status=400)

    imported, errors = 0, []
    for row_number, row in records:
        try:
            sku = str(_excel_value(row, "sku", "item code", "product code")).strip()
            name = str(_excel_value(row, "item name", "product name", "product", "name")).strip()
            product = Product.objects.filter(sku=sku, is_active=True).first() if sku else None
            if product is None and name:
                product = Product.objects.filter(name__iexact=name, is_active=True).first()
            if product is None:
                raise ValueError("Product was not found. Provide a matching SKU or product name.")
            quantity = _excel_decimal(_excel_value(row, "quantity", "qty", "received quantity", "received qty"), "Received Quantity")
            if quantity <= 0:
                raise ValueError("Received Quantity must be greater than zero.")
            unit_cost = _excel_decimal(_excel_value(row, "unit cost", "cost", "rate", default=0), "Unit Cost")
            received_date = _excel_value(row, "received date", "date", default=None)
            if hasattr(received_date, "date"):
                received_date = received_date.date()
            elif isinstance(received_date, str) and received_date.strip():
                received_date = parse_date(received_date.strip())
                if received_date is None:
                    raise ValueError("Received Date must use YYYY-MM-DD format.")
            expiry_date = _excel_value(row, "expiry date", "expiry", default=None)
            if hasattr(expiry_date, "date"):
                expiry_date = expiry_date.date()
            elif isinstance(expiry_date, str) and expiry_date.strip():
                expiry_date = parse_date(expiry_date.strip())
                if expiry_date is None:
                    raise ValueError("Expiry Date must use YYYY-MM-DD format.")
            with transaction.atomic():
                receive_stock(
                    product, quantity,
                    vendor=str(_excel_value(row, "vendor", "supplier", default="")).strip(),
                    batch_code=str(_excel_value(row, "batch code", "batch", default="")).strip(),
                    unit_cost=unit_cost,
                    received_date=received_date,
                    expiry_date=expiry_date,
                    reference=str(_excel_value(row, "reference", "grn", "purchase reference", default=f"Excel import: {upload.name}")).strip(),
                )
            imported += 1
        except Exception as exc:
            errors.append({"row": row_number, "error": str(exc)})

    record_audit(request, "inventory.stock_imported", "Inventory", f"Received {imported} stock rows from {upload.name}")
    return Response({"imported": imported, "errors": errors}, status=200)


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
        if not any(user_can(request.user, code) for code in (
            "delivery_challan.view", "delivery_challan.overview",
            "delivery_challan.create", "delivery_challan.manage",
        )):
            return Response({"detail": "Permission denied."}, status=403)
        rows = DeliveryChallan.objects.filter(printed_at__isnull=False).select_related("order", "order__product").order_by("-issued_at")
        return Response(DeliveryChallanSerializer(rows, many=True).data)

    if request.method == "POST":
        if not (user_can(request.user, "delivery_challan.create") or user_can(request.user, "delivery_challan.manage")):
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
                        "order_number": order.order_group_code or order.order_number,
                        "order_group_code": order.order_group_code,
                        "product_name": order.product.name,
                        "unit": order.product.unit,
                        "priority": order.priority,
                        "notes": order.notes,
                    },
                )
                record_audit(request, "delivery_challan.created", "Delivery Challan",
                             f"Created {challan.challan_number} for {order.order_group_code or order.order_number}")
                return Response(DeliveryChallanSerializer(challan).data, status=201)
        except Order.DoesNotExist:
            return Response({"detail": "Order not found."}, status=404)

    if not (user_can(request.user, "delivery_challan.create") or user_can(request.user, "delivery_challan.manage")):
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
                    "order_number": order.order_group_code or order.order_number,
                    "order_group_code": order.order_group_code,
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
                        message=f"{quantity} {order.product.unit} of {order.order_group_code or order.order_number} dispatched on {challan.challan_number}.",
                        kind="success",
                    )
                challan.save(update_fields=fields)
                record_audit(request, f"delivery_challan.{action_name}", "Delivery Challan",
                             f"{action_name.title()} {challan.challan_number} for {order.order_group_code or order.order_number}: {quantity}")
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
            create_event_notification("return_created", "Return requested", f"Return #{item.id} was opened for {order.order_group_code or order.order_number} ({return_quantity} {order.product.unit}).", "warning")
            record_audit(request, "return.created", "Returns", f"Created return for {order.order_group_code or order.order_number}")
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
                note=f"Return #{item.id} / {item.order.order_group_code or item.order.order_number}",
            )
            WarehouseTransaction.objects.create(
                product=item.order.product,
                transaction_type="return-receive",
                quantity=item.return_quantity,
                reference=item.order.order_group_code or item.order.order_number,
                notes=f"Returned goods received for return #{item.id}",
            )
            item.return_stock_added = True
        item.save()

    if previous_status != item.status:
        create_event_notification("return_updated", "Return status updated", f"Return #{item.id} for {item.order.order_group_code or item.order.order_number} is now {item.get_status_display()}.", "info")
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
