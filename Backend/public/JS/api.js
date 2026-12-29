/*
 * SEAON ERP API client.
 *
 * All browser requests go through this object so authentication, response
 * parsing and error handling stay in one place.
 */
const API = {
  // Short-lived GET cache + in-flight request deduplication. Mutations clear
  // the cache immediately; the short TTL also bounds cross-user staleness.
  _getCache: new Map(),
  _inFlightGets: new Map(),
  _cacheGeneration: 0,
  _cacheTtl(path) {
    if (path.startsWith("/products/")) return 15000;
    if (path.startsWith("/dashboard/")) return 10000;
    if (path.startsWith("/notifications/unread-count/")) return 0;
    return 7000;
  },
  invalidateCache() {
    this._cacheGeneration += 1;
    this._getCache.clear();
  },
  _broadcastMutation(path, method) {
    this.invalidateCache();
    const detail = { path, method, at: Date.now() };
    window.dispatchEvent(new CustomEvent("seaon:data-changed", { detail }));
    try { this._channel?.postMessage(detail); } catch (_) {}
  },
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
    API._broadcastMutation(path, "POST");
    return data;
  },
  // Central request wrapper: adds JWT auth, parses JSON, refreshes expired
  // access tokens once, and turns API failures into readable Error messages.
  async request(path, options = {}) {
    const method = String(options.method || "GET").toUpperCase();
    const isRead = method === "GET";
    const cacheKey = `${localStorage.getItem("seaon_user") || "user"}:${path}`;
    const ttl = isRead && !options._skipCache ? API._cacheTtl(path) : 0;
    if (ttl > 0) {
      const cached = API._getCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) return cached.data;
      if (API._inFlightGets.has(cacheKey)) return API._inFlightGets.get(cacheKey);
    }
    const generationAtStart = API._cacheGeneration;
    const operation = API._performRequest(path, options, method, cacheKey, ttl, generationAtStart);
    if (ttl > 0) {
      API._inFlightGets.set(cacheKey, operation);
      try { return await operation; }
      finally { if (API._inFlightGets.get(cacheKey) === operation) API._inFlightGets.delete(cacheKey); }
    }
    return operation;
  },

  async _performRequest(path, options, method, cacheKey, ttl, generationAtStart) {
    let token = localStorage.getItem("seaon_access_token");
    const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
    const headers = {
      ...(!isFormData ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    };

    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const fetchOptions = { ...options, method, headers };
    delete fetchOptions._skipCache;
    delete fetchOptions._retried;
    const response = await fetch(`/api${path}`, fetchOptions);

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
          return API._performRequest(path, { ...options, _retried: true }, method, cacheKey, ttl, generationAtStart);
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

    if (method === "GET") {
      if (ttl > 0 && generationAtStart === API._cacheGeneration) {
        API._getCache.set(cacheKey, { data, expiresAt: Date.now() + ttl });
      }
    } else {
      API._broadcastMutation(path, method);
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
    unreadCount: () => API.request("/notifications/unread-count/", { _skipCache: true }),
    action: (action, id) => API.request("/notifications/", { method: "PATCH", body: JSON.stringify({ action, id }) }),
  },
  branding: {
    get: () => API.request("/branding/"),
    save: (data) => API.request("/branding/", { method: "PATCH", body: data instanceof FormData ? data : JSON.stringify(data) }),
  },
};

// Mutations in another tab invalidate local cached reads without polling.
try {
  API._channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("seaon-erp-data") : null;
  API._channel?.addEventListener("message", event => {
    API.invalidateCache();
    window.dispatchEvent(new CustomEvent("seaon:data-changed", { detail: event.data || {} }));
  });
} catch (_) { API._channel = null; }

// Expose a single shared API client. Aliases preserve compatibility with any
// older page scripts that used Api/api casing; new code should use API.
window.API = API;
window.Api = API;
window.api = API;
