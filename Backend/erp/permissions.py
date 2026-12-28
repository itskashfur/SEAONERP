import json
from rest_framework.permissions import BasePermission
from .models import PermissionRule, RoleDefinition

PERMISSION_ALIASES = {
    # Product lookup data is required by screens that create or manage orders.
    "products.read": (
        "inventory.view", "inventory.manage", "orders.view", "orders.manage", "orders.high_priority.manage",
        "orders.create", "orders.create.post", "orders.create.email", "orders.rejected.repost",
        "received_orders.view_received", "received_orders.view_accepted",
        "received_orders.view_rejected", "received_orders.manage",
        "production.view", "bom.read", "warehouse.receive", "warehouse.pick",
        "warehouse.pack", "warehouse.dispatch",
    ),
    "inventory.write": (
        "inventory.manage", "inventory.product.create", "inventory.import.products",
        "inventory.receive", "inventory.import.received", "inventory.adjust",
        "inventory.product.edit", "inventory.product.delete", "inventory.import",
    ),
    "inventory.manage": ("inventory.write",),
    "inventory.view": ("inventory.manage",),
    "inventory.product.create": ("inventory.manage", "products.write", "inventory.write"),
    "inventory.import.products": ("inventory.manage", "inventory.import", "inventory.write"),
    "inventory.receive": ("inventory.manage", "warehouse.receive", "inventory.write"),
    "inventory.import.received": ("inventory.manage", "inventory.import", "warehouse.receive", "inventory.write"),
    "inventory.adjust": ("inventory.manage", "inventory.write"),
    "inventory.product.edit": ("inventory.manage", "products.write", "inventory.write"),
    "inventory.product.delete": ("inventory.manage", "products.write", "inventory.write"),
    # Legacy broad write permission remains compatible with the new granular permissions.
    "orders.write": (
        "orders.create", "orders.create.post", "orders.create.email", "orders.manage",
        "orders.dispatch", "orders.status.update",
    ),
    "orders.create.post": ("orders.create", "orders.write"),
    "orders.create.email": ("orders.create", "orders.write"),
    "orders.new.view": ("orders.create", "orders.create.post", "orders.create.email", "orders.write"),
    "orders.rejected.view": ("received_orders.view_rejected", "received_orders.manage", "orders.approve"),
    "orders.customer_details": ("orders.all.field.customer", "orders.rejected.view", "orders.rejected.repost", "received_orders.view_rejected", "received_orders.manage"),
    "orders.list": (
        "orders.live.view", "orders.delivered.view", "orders.view", "orders.manage", "orders.high_priority.manage",
        "received_orders.view_received", "received_orders.view_accepted",
        "received_orders.view_rejected", "received_orders.manage", "orders.approve",
        "orders.dispatch", "orders.status.update", "orders.new.view", "orders.rejected.view", "orders.all.view",
        "orders.create", "orders.create.post", "orders.create.email",
    ),
    "orders.read": ("orders.live.view", "orders.delivered.view", "orders.view", "orders.manage", "orders.high_priority.manage", "orders.dispatch", "orders.status.update"),
    "orders.transition": ("orders.manage", "orders.high_priority.manage", "orders.dispatch", "orders.status.update"),
    "orders.live.view": ("orders.view", "orders.manage"),
    "orders.delivered.view": ("orders.view", "orders.manage", "orders.dispatch", "orders.status.update"),
    "orders.view": ("orders.manage",),
    "received_orders.access": (
        "received_orders.view_received", "received_orders.view_accepted",
        "received_orders.view_rejected", "received_orders.manage", "orders.approve",
    ),
    "received_orders.manage": ("orders.approve", "received_orders.actions"),
    # Backward compatibility for roles created before the four-level model.
    "received_orders.actions": ("received_orders.manage", "orders.approve"),
    "received_orders.view_accepted": ("received_orders.manage", "orders.approve"),
    "received_orders.view_rejected": ("received_orders.manage", "orders.approve"),
    "received_orders.view_received": ("received_orders.manage", "orders.approve"),
}

def role_permission_codes(role):
    if role == "super-admin":
        return {"*"}
    definition = RoleDefinition.objects.filter(name=role).first()
    if definition:
        try:
            configured = json.loads(definition.permissions_json or "[]")
            if isinstance(configured, list):
                codes = set(str(code) for code in configured)
                if "received_orders.actions" in codes:
                    codes.discard("received_orders.actions")
                    codes.add("received_orders.manage")
                return codes
        except (TypeError, ValueError):
            pass
    codes = set(PermissionRule.objects.filter(role=role, enabled=True).values_list("code", flat=True))
    if "received_orders.actions" in codes:
        codes.discard("received_orders.actions")
        codes.add("received_orders.manage")
    return codes


def user_can(user, code):
    if not user or not user.is_authenticated:
        return False
    role = getattr(getattr(user, "profile", None), "role", "viewer")
    if role == "super-admin":
        return True
    allowed = role_permission_codes(role)
    if "*" in allowed:
        return True
    codes = (code,) + PERMISSION_ALIASES.get(code, ())
    return any(candidate in allowed for candidate in codes)

class RolePermission(BasePermission):
    def has_permission(self, request, view):
        required = getattr(view, "required_permission", None)
        return bool(request.user and request.user.is_authenticated and
                    (not required or user_can(request.user, required)))
