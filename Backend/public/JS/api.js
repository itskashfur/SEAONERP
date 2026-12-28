/*
 * SEAON ERP API client.
 *
 * All browser requests go through this object so authentication, response
 * parsing and error handling stay in one place.
 */
const API = {
  async upload(path, file, extra = {}) {
    const token = localStorage.getItem("seaon_access_token");
    const body = new FormData();
    if (Array.isArray(file)) file.forEach(item => body.append("files", item));
    else if (file) body.append("file", file);
    Object.entries(extra).forEach(([key, value]) => body.append(key, value));
    const response = await fetch(`/api${path}`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body,
    });
    const raw = await response.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = { detail: `Request failed (${response.status})` }; }
    if (!response.ok) throw new Error(data.detail || data.message || `Upload failed (${response.status})`);
    return data;
  },
  // Central request wrapper: adds JWT auth, parses JSON, refreshes expired
  // access tokens once, and turns API failures into readable Error messages.
  async request(path, options = {}) {
    let token = localStorage.getItem("seaon_access_token");
    const headers = {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    };

    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(`/api${path}`, {
      ...options,
      headers,
    });

    const raw = await response.text();
    let data = {};

    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      // Never put Django's full HTML debug page into the ERP error box.
      const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const title = titleMatch
        ? titleMatch[1].replace(/<[^>]+>/g, "").trim()
        : "";

      data = {
        detail: title || `Request failed (${response.status})`,
      };
    }

    // Refresh an expired access token once.
    if (response.status === 401 && token && !options._retried) {
      const refresh = localStorage.getItem("seaon_refresh_token");

      if (refresh) {
        const refreshResponse = await fetch("/api/auth/refresh/", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refresh }),
        });

        if (refreshResponse.ok) {
          const refreshed = await refreshResponse.json();
          localStorage.setItem("seaon_access_token", refreshed.access);
          return API.request(path, { ...options, _retried: true });
        }
      }

      localStorage.removeItem("seaon_access_token");
      localStorage.removeItem("seaon_refresh_token");
      localStorage.removeItem("seaon_user");
      if (!options._suppressAuthRedirect) {
        location.replace("/app/login.html");
      }
      throw new Error("Your session has expired.");
    }

    if (!response.ok) {
      // DRF validation errors can be objects/lists, not only a detail string.
      const detail = data.detail || data.message || data.error || data;
      const message = typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.join("; ")
          : Object.entries(detail || {}).map(([key, value]) => {
              const text = Array.isArray(value) ? value.join(", ") : String(value);
              return `${key}: ${text}`;
            }).join("; ") || `Request failed (${response.status})`;
      throw new Error(message);
    }

    return data;
  },

  auth: {
    login: (username, password) =>
      API.request("/auth/login/", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      }),

    me: (options = {}) => API.request("/auth/me/", options),

    logout: () =>
      API.request("/auth/logout/", {
        method: "POST",
      }),
    changePassword: (current_password, new_password) =>
      API.request("/auth/change-password/", {
        method: "POST",
        body: JSON.stringify({ current_password, new_password }),
      }),
  },

  dashboard: () => API.request("/dashboard/"),

  products: {
    list: () => API.request("/products/"),
    create: (data) => API.request("/products/", { method: "POST", body: JSON.stringify(data) }),
    update: (id, data) => API.request(`/products/${id}/`, { method: "PATCH", body: JSON.stringify(data) }),
    remove: (id) => API.request(`/products/${id}/`, { method: "DELETE" }),
  },

  inventory: {
    list: () => API.request("/inventory/"),
    low: () => API.request("/inventory/low_stock/"),
    adjust: (id, delta, note) =>
      API.request(`/inventory/${id}/stock/`, {
        method: "PATCH",
        body: JSON.stringify({ delta, note }),
      }),
    batches: () => API.request("/inventory/batches/"),
    receive: (data) =>
      API.request("/inventory/batches/", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    previewImport: (kind, files) => API.upload("/inventory/import/preview/", files, { kind }),
    commitImport: (kind, rows) => API.request("/inventory/import/commit/", { method: "POST", body: JSON.stringify({ kind, rows }) }),
    consume: (data) => API.request("/inventory/fifo/consume/", { method: "POST", body: JSON.stringify(data) }),
  },

  orders: {
    list: () => API.request("/orders/"),
    create: (data) => API.request("/orders/", { method: "POST", body: JSON.stringify(data) }),
    accept: (id, linkInventory = true) => API.request(`/orders/${id}/accept/`, { method: "POST", body: JSON.stringify({ link_inventory: linkInventory }) }),
    // Reject a received order and persist the supplied reason.
    reject: (id, reason) =>
      API.request(`/orders/${id}/reject/`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      }),
    cancelRejected: (id) => API.request(`/orders/${id}/cancel-rejected/`, { method: "POST" }),
    hold: (id) => API.request(`/orders/${id}/hold/`, { method: "POST" }),
    release: (id) => API.request(`/orders/${id}/release/`, { method: "POST" }),
    availability: (product, quantity, orderType) => API.request(`/orders/availability/?product=${encodeURIComponent(product)}&quantity=${encodeURIComponent(quantity)}&order_type=${encodeURIComponent(orderType)}`),
    transition: (id, status) => API.request(`/orders/${id}/transition/`, { method: "PATCH", body: JSON.stringify({ status }) }),
    complete: (id) => API.request(`/orders/${id}/complete/`, { method: "PATCH" }),
  },
  production: {
    list: () => API.request("/production/"),
    create: (data) =>
      API.request("/production/", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    complete: (id) =>
      API.request(`/production/${id}/complete/`, {
        method: "POST",
      }),
  },

  bom: {
    list: () => API.request("/bom/"),
    create: (data) => API.request("/bom/", { method: "POST", body: JSON.stringify(data) }),
    update: (id, data) => API.request(`/bom/${id}/`, { method: "PATCH", body: JSON.stringify(data) }),
    remove: (id) => API.request(`/bom/${id}/`, { method: "DELETE" }),
  },

  deliveryChallans: {
    list: () => API.request("/delivery-challans/"),
    create: (order) => API.request("/delivery-challans/", { method: "POST", body: JSON.stringify({ order }) }),
    save: (id, quantity, document_data, action = "save") => API.request(`/delivery-challans/${id}/`, { method: "PATCH", body: JSON.stringify({ action, quantity, document_data }) }),
    complete: (id) => API.request(`/delivery-challans/${id}/`, { method: "PATCH", body: JSON.stringify({ action: "complete" }) }),
  },
  warehouse: {
    list: () => API.request("/warehouse/"),
    create: (data) =>
      API.request("/warehouse/", {
        method: "POST",
        body: JSON.stringify(data),
      }),
  },

  returns: {
    list: () => API.request("/returns/"),
    create: (data) =>
      API.request("/returns/", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    update: (id, data) =>
      API.request(`/returns/${id}/`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
  },

  reports: () => API.request("/reports/"),
  notifications: {
    list: () => API.request("/notifications/"),
    savePreferences: data => API.request("/notifications/preferences/", { method: "PATCH", body: JSON.stringify(data) }),
    preferences: () => API.request("/notifications/preferences/"),
    action: (action, id) => API.request("/notifications/", { method: "PATCH", body: JSON.stringify({ action, id }) }),
  },
  branding: {
    get: () => API.request("/branding/"),
    save: (data) => API.request("/branding/", { method: "PATCH", body: JSON.stringify(data) }),
  },
};

// Expose a single shared API client. Aliases preserve compatibility with any
// older page scripts that used Api/api casing; new code should use API.
window.API = API;
window.Api = API;
window.api = API;
