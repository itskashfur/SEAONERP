/*
  SEAON ERP FRONTEND CONTROLLER
  This is intentionally one readable file.
  Each section is a small screen:
    dashboard -> inventory -> orders -> production -> BOM -> warehouse
    -> returns -> FIFO -> reports -> alerts.

  It uses the API functions in api.js and never talks to SQLite directly.
*/
document.addEventListener("DOMContentLoaded", async()=>{
  document.addEventListener("input", event => {
    const el = event.target;
    if (!(el instanceof HTMLInputElement) || el.type !== "number") return;
    if (el.value !== "" && Number(el.value) < 0) {
      el.value = "0";
      toast("Negative values are not allowed.", "warning");
    }
  });

  if(!Auth.isAuthenticated()){location.replace("/app/login.html");return;}

  // Never rely only on stale localStorage role data. The database is the
  // source of truth for the signed-in user's role and permissions.
  try {
    const currentUser = await API.auth.me();
    localStorage.setItem("seaon_user", JSON.stringify(currentUser));
  } catch (error) {
    Auth.clearSession();
    location.replace("/app/login.html");
    return;
  }

  const state={page:null,products:[],orders:[],inventory:[],production:[],bom:[],returns:[],batches:[],warehouse:[]};
  const role=Auth.user()?.role||"viewer";
  const $=s=>document.querySelector(s);
  const pageEl=$("#page");

  const pageInfo={
    dashboard:["Dashboard","A simple view of today's operations."],
    inventory:["Inventory","Current stock, minimum levels and stock movements."],
    orders:["Orders","Create Semi-Finished and Finished orders."],
    "order-list":["Live Order","View and manage accepted orders."],
    "delivery-challan":["Delivery Challan","Print and complete delivery challans for dispatched orders."],
    production:["Production","Production queue, output and completion."],
    bom:["BOM / Materials","Map raw and semi-finished materials to products."],
    warehouse:["Warehouse","Inward, putaway, pick, pack and dispatch movements."],
    returns:["Return","Track returned products from request to redelivery."],
    fifo:["FIFO Batches","Use the oldest stock batch first."],
    reports:["Reports","Simple management, stock and workflow summaries."],
    notifications:["Alerts","Low stock, dead stock and near-expiry alerts."]
  };

  const currentUser = Auth.user() || {};
  const displayName = currentUser.full_name || currentUser.email || "User";
  const displayRole = (currentUser.role || "user").replaceAll("-"," ").replace(/\b\w/g,c=>c.toUpperCase());
  const profileInitials = $("#profileInitials");
  if (profileInitials) profileInitials.textContent = displayName.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase();

  // Profile popover markup may be absent on older/cached pages. Never let
  // optional profile UI stop the dashboard and navigation from initializing.
  const profileNameEl = $("#profileName");
  const profileRoleEl = $("#profileRole");
  const profileLastLoginEl = $("#profileLastLogin");
  if (profileNameEl) profileNameEl.textContent = displayName;
  if (profileRoleEl) profileRoleEl.textContent = displayRole;
  const lastLogin = currentUser.last_login || currentUser.last_login_at || currentUser.lastLogin;
  if (profileLastLoginEl) profileLastLoginEl.textContent = lastLogin ? new Date(lastLogin).toLocaleString("en-IN") : "N/A";
  API.branding.get().then(applyBranding).catch(()=>{});
  
// Lightweight unread badge polling. The badge endpoint returns only two
// aggregate values; the full notification feed is fetched only when opened.
let knownLatestNotificationId = null;
let notificationPollTimer = null;
let notificationPollStarted = false;
function playDefaultNotificationTone(){
  let preferences={soundEnabled:true,volume:.85};
  try{preferences={...preferences,...JSON.parse(localStorage.getItem("seaon_notification_preferences")||"{}")}}catch{}
  if(!preferences.soundEnabled)return;
  const sound=new Audio("/app/assets/notification-tone.mp3");
  sound.volume=Math.max(0,Math.min(1,Number(preferences.volume??.85)));
  sound.play().catch(()=>{/* Browser audio may wait for the user's first interaction. */});
}
async function refreshNotificationBadge(){
  if(document.visibilityState === "hidden") return;
  try{
    const summary=await API.notifications.unreadCount();
    const btn=document.querySelector('[data-page="notifications"]');
    if(btn){
      const count=Number(summary.unread_count||0);
      let badge=btn.querySelector(".notification-count");
      if(!badge){badge=document.createElement("span");badge.className="notification-count";btn.appendChild(badge)}
      badge.textContent=count?String(count):"";badge.style.display=count?"inline-flex":"none";
    }
    const latestId=summary.latest_id==null?null:String(summary.latest_id);
    if(notificationPollStarted && latestId && knownLatestNotificationId && latestId!==knownLatestNotificationId){
      playDefaultNotificationTone();
    }
    knownLatestNotificationId=latestId;
    notificationPollStarted=true;
  }catch{}
}
function scheduleNotificationBadgePolling(){
  if(notificationPollTimer)clearInterval(notificationPollTimer);
  notificationPollTimer=setInterval(refreshNotificationBadge,60000);
}
refreshNotificationBadge();
scheduleNotificationBadgePolling();
document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState === "visible") refreshNotificationBadge();
});
window.addEventListener("seaon:data-changed",()=>refreshNotificationBadge());

  function applyBranding(b){
    document.querySelectorAll(".brand-mark").forEach(mark=>{mark.style.background=b.logo_color||"#2563eb";mark.style.borderRadius=b.logo_style==="circle"?"50%":b.logo_style==="square"?"4px":"12px";if(b.logo_image){mark.innerHTML=`<img src="${String(b.logo_image).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}" alt="Company logo" style="width:100%;height:100%;object-fit:contain;border-radius:inherit">`;mark.style.padding="2px";}else{mark.textContent=b.logo_text||"S";mark.style.padding="";}});
    document.querySelectorAll(".brand strong, .topbar-brand strong").forEach(title=>title.textContent=b.company_name||"SEAON ERP");
    document.querySelectorAll(".brand small, .topbar-brand small").forEach(tagline=>tagline.textContent=b.tagline||"Manufacturing & Stock");
  }
  const roleBadge = $("#roleBadge");
  if (roleBadge) roleBadge.textContent = role.replaceAll("-"," ").replace(/\b\w/g,c=>c.toUpperCase());
  const adminLink = $("#adminLink");
  if(adminLink && !["super-admin","admin"].includes(role)) adminLink.classList.add("hidden");
  const perms=Auth.user()?.permissions||[];
  const can=(code)=>perms.includes("*")||perms.includes(code);
  const canAny=(...codes)=>codes.some(can);
  const inventoryCan=(code)=>can(code)||can("inventory.manage")||can("inventory.write")||can("products.write");
  const dcCanRead=()=>canAny("delivery_challan.view","delivery_challan.overview","delivery_challan.create","delivery_challan.manage");
  const dcCanSeeLive=()=>canAny("delivery_challan.overview","delivery_challan.create","delivery_challan.manage");
  const dcCanCreate=()=>canAny("delivery_challan.create","delivery_challan.manage");
  const canCreatePostOrder=()=>canAny("orders.create","orders.create.post","orders.write");
  const canCreateEmailOrder=()=>canAny("orders.create","orders.create.email","orders.write");
  const canCreateAnyOrder=()=>canCreatePostOrder()||canCreateEmailOrder();
  const canViewLiveOrders=()=>canAny("orders.view","orders.manage","orders.high_priority.manage","orders.dispatch","orders.status.update");
  const canManageLiveOrders=()=>canAny("orders.manage","orders.high_priority.manage","orders.dispatch","orders.status.update");
  const canManageAllLiveOrders=()=>canAny("orders.manage","orders.dispatch","orders.status.update");
  const receivedCanAccepted=()=>canAny("received_orders.view_accepted","received_orders.manage","orders.approve");
  const receivedCanRejected=()=>canAny("received_orders.view_rejected","received_orders.manage","orders.approve");
  const receivedCanReceived=()=>canAny("received_orders.view_received","received_orders.manage","orders.approve");
  const receivedCanActions=()=>canAny("received_orders.manage","orders.approve");
  const receivedCanAccess=()=>receivedCanAccepted()||receivedCanRejected()||receivedCanReceived();
  const menuPermission={
    dashboard:"dashboard.view",notifications:"notifications.view",
    inventory:"inventory.view",production:null,
    bom:"bom.read",warehouse:"warehouse.receive",returns:"returns.view",fifo:"inventory.fifo",reports:"reports.view"
  };
  // Remove the dashboard navigation entirely for users without dashboard.view.
  // This avoids exposing the feature through labels, active states or navigation.
  document.querySelectorAll(".nav-item[data-page]").forEach(btn=>{
    const need=menuPermission[btn.dataset.page];
    if (btn.dataset.page === "delivery-challan") {
      if (!dcCanRead()) btn.classList.add("hidden");
      return;
    }
    if (btn.dataset.page === "production") {
      if (!receivedCanAccess()) btn.classList.add("hidden");
      return;
    }
    if (btn.dataset.page === "orders") {
      if (!canCreateAnyOrder() && !can("orders.rejected.view") && !can("orders.all.view") && !receivedCanRejected()) btn.classList.add("hidden");
      return;
    }
    if (btn.dataset.page === "order-list") {
      if (!canViewLiveOrders()) btn.classList.add("hidden");
      return;
    }
    if(btn.dataset.page === "inventory" && !inventoryCan("inventory.view")) {
      btn.classList.add("hidden");
      return;
    }
    if(need && !can(need)) {
      if (btn.dataset.page === "dashboard") btn.remove();
      else btn.classList.add("hidden");
    } else if (btn.dataset.page === "dashboard") {
      btn.classList.remove("hidden");
    }
  });

  const availableNavItems = [...document.querySelectorAll(".nav-item[data-page]")]
    .filter(btn => !btn.classList.contains("hidden"));
  const initialPage = availableNavItems[0]?.dataset.page || null;
  if (initialPage) {
    state.page = initialPage;
    availableNavItems.forEach(btn => btn.classList.toggle("active", btn.dataset.page === initialPage));
  } else {
    state.page = null;
    $("#pageTitle").textContent = "No modules assigned";
    $("#pageSubtitle").textContent = "";
    pageEl.innerHTML = '<div class="card"><div class="empty">Your account does not currently have access to any modules. Please contact your administrator.</div></div>';
  }

  const sidebar = $("#sidebar");
  const sidebarOverlay = $("#sidebarOverlay");
  function closeSidebar(){ sidebar.classList.remove("open"); sidebarOverlay?.classList.remove("show"); }
  function toggleSidebar(){ const open=!sidebar.classList.contains("open"); sidebar.classList.toggle("open",open); sidebarOverlay?.classList.toggle("show",open); }
  $("#mobileMenu").onclick=toggleSidebar;
  sidebarOverlay?.addEventListener("click",closeSidebar);
  document.addEventListener("keydown",event=>{if(event.key==="Escape")closeSidebar()});
  $("#logoutBtn").onclick=()=>Auth.logout();
  $("#refreshBtn").onclick=()=>loadPage(state.page);
  const profileToggle = $("#profileToggle");
  const profilePopover = $("#profilePopover");
  function closeProfile() {
    profilePopover?.classList.add("hidden");
    profileToggle?.setAttribute("aria-expanded", "false");
  }
  profileToggle?.addEventListener("click", event => {
    event.stopPropagation();
    const willOpen = profilePopover.classList.contains("hidden");
    profilePopover.classList.toggle("hidden", !willOpen);
    profileToggle.setAttribute("aria-expanded", String(willOpen));
  });
  profilePopover?.addEventListener("click", event => event.stopPropagation());
  document.addEventListener("click", closeProfile);
  document.addEventListener("keydown", event => { if (event.key === "Escape") closeProfile(); });
  $("#profileChangePassword")?.addEventListener("click", () => {
    closeProfile();
    openChangePassword();
  });

  document.querySelectorAll(".nav-item[data-page]").forEach(btn=>{
    btn.onclick=()=>{state.page=btn.dataset.page; document.querySelectorAll(".nav-item[data-page]").forEach(x=>x.classList.remove("active"));btn.classList.add("active");closeSidebar();loadPage(state.page);}
  });

  function esc(v){return String(v??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[m]));}
  function num(v,maxFractionDigits=2){return Number(v||0).toLocaleString("en-IN",{maximumFractionDigits:maxFractionDigits});}
  function date(v){return v?new Date(v).toLocaleDateString("en-IN"):"-";}
  function money(v){return `₹${num(v)}`;}
  function badge(status){
    const s=String(status||"").toLowerCase();
    const type=["completed","closed","delivered"].includes(s)?"success":["cancelled","dead","rejected"].includes(s)?"danger":["pending","requested","inspection","in-progress","repair","replacement"].includes(s)?"warning":"neutral";
    return `<span class="badge ${type}">${esc(String(status||"").replaceAll("-"," "))}</span>`;
  }
  function empty(message="No records found."){return `<div class="empty">${esc(message)}</div>`;}
  function toast(message,type="success"){const x=document.createElement("div");x.className=`toast ${type}`;x.textContent=message;$("#toastArea").appendChild(x);setTimeout(()=>x.remove(),3500);}
  function setHead(page){$("#pageTitle").textContent=pageInfo[page][0];$("#pageSubtitle").textContent=pageInfo[page][1];}
  function modal(title,body){
    document.querySelector(".modal-backdrop")?.remove();
    const wrap=document.createElement("div");wrap.className="modal-backdrop show";wrap.innerHTML=`<div class="modal"><div class="modal-head"><h2>${title}</h2><button class="close" data-close>×</button></div>${body}</div>`;
    document.body.appendChild(wrap);wrap.onclick=e=>{if(e.target===wrap||e.target.closest("[data-close]"))wrap.remove()};return wrap;
  }
  // Numeric business inputs are non-negative. Stock adjustment is the one
  // intentional exception because a negative delta means stock reduction.
  document.addEventListener("focusin",event=>{
    const input=event.target;
    if(input instanceof HTMLInputElement && input.type==="number" && input.id!=="stockAdjustmentAmount"){
      input.min="0";
      if(!input.hasAttribute("step")) input.step="any";
    }
  });
  document.addEventListener("beforeinput",event=>{
    const input=event.target;
    if(input instanceof HTMLInputElement && input.type==="number" && input.id!=="stockAdjustmentAmount" && event.data==="-") event.preventDefault();
  });
  document.addEventListener("keydown",event=>{
    const input=event.target;
    if(input instanceof HTMLInputElement && input.type==="number" && input.id!=="stockAdjustmentAmount" && (event.key==="-" || event.code==="NumpadSubtract")) event.preventDefault();
  });
  document.addEventListener("input",event=>{
    const input=event.target;
    if(input instanceof HTMLInputElement && input.type==="number" && input.id!=="stockAdjustmentAmount"){
      input.min="0";
      if(input.value!=="" && Number(input.value)<0){input.value="";input.setCustomValidity("Please enter a positive value or zero.");}
      else input.setCustomValidity("");
    }
  });
  function bindTableSearch(inputId, bodyId){
    const input=document.getElementById(inputId), body=document.querySelector(bodyId.includes(" ")?bodyId:`#${bodyId}`);
    if(!input||!body)return;
    input.addEventListener("input",()=>{
      const query=input.value.trim().toLowerCase();
      body.querySelectorAll("tr").forEach(row=>{row.style.display=row.textContent.toLowerCase().includes(query)?"":"none";});
    });
  }
  function openChangePassword(){
    const m=modal("Change Password",`<form id="changePasswordForm" class="form-grid">
      ${field("Current password","current_password","password","Enter current password",true)}
      ${field("New password","new_password","password","At least 8 characters",true)}
      ${field("Confirm new password","confirm_password","password","Re-enter new password",true)}
      <div class="field full"><button class="btn primary" type="submit">Update Password</button></div>
    </form>`);
    const form=m.querySelector("#changePasswordForm");
    form.onsubmit=async event=>{event.preventDefault();const data=Object.fromEntries(new FormData(form));
      if(data.new_password.length<8){toast("New password must contain at least 8 characters.","error");return;}
      if(data.new_password!==data.confirm_password){toast("New passwords do not match.","error");return;}
      try{await API.auth.changePassword(data.current_password,data.new_password);Auth.clearSession();location.replace("/app/login.html");}
      catch(error){toast(error.message,"error");}
    };
  }

  // Fetch the server-owned data needed by a screen, then render that screen.
  // Keeping reads here prevents stale cross-screen state after mutations.
  async function loadPage(page){
    const pagePermission = {
      dashboard:"dashboard.view", inventory:"inventory.view",
      production:null, bom:"bom.read", warehouse:"warehouse.receive",
      returns:"returns.view", fifo:"inventory.fifo", reports:"reports.view",
      notifications:"notifications.view"
    };
    const required = pagePermission[page];
    if (page === "orders" && !canCreateAnyOrder() && !can("orders.rejected.view") && !can("orders.all.view") && !receivedCanRejected()) {
      toast("You do not have permission to access order sections.", "error"); return;
    }
    if (page === "order-list" && !canViewLiveOrders()) {
      toast("You do not have permission to view Live Orders.", "error"); return;
    }
    if (page === "production" && !receivedCanAccess()) {
      toast("You do not have permission to access Received Orders.", "error");
      return;
    }
    if (page === "delivery-challan" && !dcCanRead()) {
      toast("You do not have permission to access this section.", "error");
      return;
    }
    if (page === "inventory" && !inventoryCan("inventory.view")) {
      toast("You do not have permission to view Inventory.", "error"); return;
    }
    if (required && !can(required)) {
      toast("You do not have permission to access this section.", "error");
      const firstAllowed = [...document.querySelectorAll(".nav-item[data-page]")]
        .find(btn => !btn.classList.contains("hidden"));
      if (firstAllowed && firstAllowed.dataset.page !== page) return loadPage(firstAllowed.dataset.page);
      return;
    }
    if (page === "dashboard" && !can("dashboard.view")) {
      const firstAllowed = [...document.querySelectorAll(".nav-item[data-page]")]
        .find(btn => !btn.classList.contains("hidden"));
      if (firstAllowed) {
        state.page = firstAllowed.dataset.page;
        return loadPage(state.page);
      }
      state.page = null;
      $("#pageTitle").textContent = "No modules assigned";
      $("#pageSubtitle").textContent = "";
      pageEl.innerHTML = '<div class="card"><div class="empty">Your account does not currently have access to any modules. Please contact your administrator.</div></div>';
      return;
    }
    if (!page || !pageInfo[page]) return;
    state.page = page;
    setHead(page);
    pageEl.innerHTML=`<div class="card"><div class="empty">Loading ${esc(pageInfo[page][0])}...</div></div>`;
    try{
      if(page==="dashboard")return renderDashboard(await API.dashboard());
      if(page==="inventory"){[state.inventory,state.products]=await Promise.all([API.inventory.list(),API.products.list()]);return renderInventory();}
      if(page==="orders"){
        const canLoadProducts=canCreateAnyOrder()||can("orders.rejected.repost");
        const requests=[API.orders.list(),canLoadProducts?API.products.list():Promise.resolve([])];
        [state.orders,state.products]=await Promise.all(requests);
        return renderOrders();
      }
      if(page==="order-list"){state.orders=await API.orders.list();return renderOrderList();}
      if(page==="delivery-challan"){
        const challanRequest=API.deliveryChallans.list();
        const orderRequest=dcCanSeeLive()?API.orders.list():Promise.resolve([]);
        [state.deliveryChallans,state.orders]=await Promise.all([challanRequest,orderRequest]);
        return renderDeliveryChallan();
      }
      if(page==="production"){state.orders=await API.orders.list();return renderReceivedOrders();}
      if(page==="bom"){[state.bom,state.products]=await Promise.all([API.bom.list(),API.products.list()]);return renderBOM();}
      if(page==="warehouse"){[state.warehouse,state.products]=await Promise.all([API.warehouse.list(),API.products.list()]);return renderWarehouse();}
      if(page==="returns"){[state.returns,state.orders]=await Promise.all([API.returns.list(),API.orders.list()]);return renderReturns();}
      if(page==="fifo"){[state.batches,state.products]=await Promise.all([API.inventory.batches(),API.products.list()]);return renderFIFO();}
      if(page==="reports")return renderReports(await API.reports());
      if(page==="notifications")return renderNotifications();
    }catch(e){pageEl.innerHTML=`<div class="card"><div class="error-box">${esc(e.message)}</div></div>`;toast(e.message,"error");}
  }

  function renderDashboard(d){
    const userFirstName = (displayName || "there").trim().split(/\s+/)[0];
    const hour = new Date().getHours();
    const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
    const pending = Number(d.orders_pending || 0);
    const active = Number(d.production_active || 0);
    const completed = Number(d.orders_completed || 0);
    const total = Number(d.orders_total || 0);
    const lowStock = Number(d.low_stock || 0);
    const openReturns = Number(d.returns_open || 0);
    const stock = d.stock_health || {};
    const attention = [];
    if (pending) attention.push({tone:"amber",icon:"◷",title:`${num(pending)} orders need review`,detail:"Pending orders are waiting for the next workflow step.",action:"Review orders",page:"orders"});
    if (lowStock) attention.push({tone:"red",icon:"!",title:`${num(lowStock)} items at or below minimum stock`,detail:"Check inventory levels before accepting more work.",action:"View inventory",page:"inventory"});
    if (openReturns) attention.push({tone:"violet",icon:"↩",title:`${num(openReturns)} return cases are open`,detail:"Review return progress and outstanding decisions.",action:"Review returns",page:"returns"});
    if (!attention.length) attention.push({tone:"green",icon:"✓",title:"You're all caught up",detail:"No outstanding order, stock or return alerts were reported.",action:"View orders",page:"order-list"});

    const stockRows = [
      {label:"Low stock",value:Number(stock.low_stock ?? lowStock),tone:"red",hint:"At or below minimum"},
      {label:"Dead stock",value:Number(stock.dead_stock || 0),tone:"amber",hint:"No movement in 90 days"},
      {label:"Near expiry",value:Number(stock.near_expiry || 0),tone:"violet",hint:"Expiry within 30 days"}
    ];
    const maxStock = Math.max(1,...stockRows.map(x=>x.value));
    const pipelineRows = [
      {label:"Orders received",value:total,tone:"blue"},
      {label:"Awaiting action",value:pending,tone:"amber"},
      {label:"In production",value:active,tone:"teal"},
      {label:"Completed",value:completed,tone:"green"}
    ];
    const maxPipeline = Math.max(1,total,...pipelineRows.map(x=>x.value));
    const recent = Array.isArray(d.recent_orders) ? d.recent_orders : [];
    const updatedAt = new Date().toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"});

    pageEl.innerHTML = `
      <div class="dashboard-experience dashboard-modern">
        <section class="dashboard-welcome-hero dashboard-hero-modern">
          <div class="dashboard-hero-copy">
            <span class="eyebrow"><i class="dashboard-live-dot"></i> SEAON ERP · OPERATIONS OVERVIEW</span>
            <h2>${esc(greeting)}, ${esc(userFirstName)}.</h2>
            <p>Here's the latest picture of your orders, production and stock. Keep every operation moving from one place.</p>
            <div class="dashboard-hero-meta"><span>⌂ ${esc(displayRole)}</span><span>◷ Updated at ${esc(updatedAt)}</span><span class="dashboard-live-label">● Live workspace</span></div>
          </div>
          <div class="dashboard-hero-visual" aria-hidden="true">
            <div class="dashboard-orbit orbit-a"></div><div class="dashboard-orbit orbit-b"></div>
            <div class="dashboard-orbit-core"><b>S</b><small>SEAON</small></div>
            <span class="dashboard-float-chip chip-orders">▤ <b>${num(total)}</b><small>Orders</small></span>
            <span class="dashboard-float-chip chip-stock">◈ <b>${num(d.inventory_items||0)}</b><small>Items</small></span>
          </div>
        </section>

        <section class="dashboard-section-block">
          <div class="dashboard-section-heading"><div><span class="eyebrow">BUSINESS AT A GLANCE</span><h3>Today's operational snapshot</h3><p>Your key numbers, without the noise.</p></div><span class="dashboard-data-note">Live data from SEAON ERP</span></div>
          <div class="dashboard-kpi-grid dashboard-kpi-grid-modern">
            ${dashboardMetric("Total orders",total,"All recorded orders","▤","blue","orders")}
            ${dashboardMetric("Pending orders",pending,"Waiting for action","◷","amber","orders")}
            ${dashboardMetric("In production",active,"Active production jobs","⚙","teal","production")}
            ${dashboardMetric("Completed orders",completed,"Marked completed","✓","green","order-list")}
            ${dashboardMetric("Low stock items",lowStock,"Need inventory attention","!","red","inventory")}
            ${dashboardMetric("Open returns",openReturns,"Cases not yet closed","↩","violet","returns")}
          </div>
        </section>

        <section class="dashboard-main-grid">
          <article class="card dashboard-attention-card">
            <div class="dashboard-card-heading"><div class="dashboard-heading-icon attention-icon">✦</div><div><h3>Needs your attention</h3><p>Priorities that may need a quick follow-up.</p></div><span class="dashboard-count-pill">${attention.length} ${attention.length===1?"item":"items"}</span></div>
            <div class="dashboard-attention-list">${attention.map(item=>`<div class="dashboard-attention-item"><span class="attention-marker ${item.tone}">${item.icon}</span><div class="dashboard-attention-copy"><strong>${esc(item.title)}</strong><small>${esc(item.detail)}</small></div><button class="btn small dashboard-action-btn" type="button" data-go="${item.page}">${esc(item.action)} <span>→</span></button></div>`).join("")}</div>
          </article>
          <article class="card dashboard-pipeline-card">
            <div class="dashboard-card-heading"><div class="dashboard-heading-icon pipeline-icon">⌁</div><div><h3>Order pipeline</h3><p>Current workflow indicators.</p></div></div>
            <div class="dashboard-pipeline-list">${pipelineRows.map(row=>`<div class="dashboard-pipeline-row"><div class="dashboard-pipeline-label"><span>${row.label}</span><b>${num(row.value)}</b></div><div class="dashboard-progress-track"><span class="${row.tone}" style="--progress:${Math.min(100,Math.round(row.value/maxPipeline*100))}%"></span></div></div>`).join("")}</div>
            <div class="dashboard-pipeline-foot"><span>All recorded orders</span><strong>${num(total)}</strong></div>
          </article>
        </section>

        <section class="dashboard-insight-grid">
          <article class="card dashboard-stock-card">
            <div class="dashboard-card-heading"><div class="dashboard-heading-icon stock-icon">◈</div><div><h3>Stock health</h3><p>Inventory signals worth monitoring.</p></div><button class="btn small dashboard-link-btn" type="button" data-go="inventory">Open inventory →</button></div>
            <div class="dashboard-stock-summary"><div class="dashboard-stock-total"><strong>${num(d.inventory_items||0)}</strong><span>Inventory items tracked</span></div><div class="dashboard-stock-bars">${stockRows.map(row=>`<div class="dashboard-stock-row"><div><span class="stock-dot ${row.tone}"></span><strong>${row.label}</strong><b>${num(row.value)}</b></div><div class="dashboard-progress-track"><span class="${row.tone}" style="--progress:${Math.round(row.value/maxStock*100)}%"></span></div><small>${row.hint}</small></div>`).join("")}</div></div>
          </article>
          <article class="card dashboard-capacity-card">
            <div class="dashboard-card-heading"><div class="dashboard-heading-icon capacity-icon">▦</div><div><h3>Inventory & warehouse</h3><p>Available operational capacity indicators.</p></div></div>
            <div class="dashboard-capacity-stats"><div><span>Stock units</span><strong>${num(d.stock_units||0)}</strong><small>Total quantity across inventory</small></div><div><span>FIFO batches</span><strong>${num(d.fifo_batches||0)}</strong><small>Batches with remaining stock</small></div><div><span>Warehouse queue</span><strong>${num(d.warehouse_queue||0)}</strong><small>Pick, pack and dispatch records</small></div></div>
            <div class="dashboard-capacity-footer"><span class="capacity-pulse"></span> Inventory and warehouse indicators</div>
          </article>
        </section>

        <section class="card dashboard-recent-card">
          <div class="dashboard-card-heading"><div class="dashboard-heading-icon recent-icon">↻</div><div><h3>Recent orders</h3><p>The latest orders recorded in the system.</p></div><button class="btn small dashboard-link-btn" type="button" data-go="order-list">View all orders →</button></div>
          ${recent.length?`<div class="dashboard-recent-table-wrap"><table class="data-table dashboard-recent-table"><thead><tr><th>Order</th><th>Customer</th><th>Product</th><th>Quantity</th><th>Status</th></tr></thead><tbody>${recent.map(order=>`<tr><td><strong>${esc(order.order_group_code||order.order_number||"—")}</strong><small>${date(order.created_at)}</small></td><td>${esc(order.customer_name||"—")}</td><td>${esc(order.product__name||"—")}</td><td>${num(order.quantity)}</td><td>${badge(order.status)}</td></tr>`).join("")}</tbody></table></div>`:`<div class="dashboard-empty"><span>▤</span><strong>No recent orders yet</strong><small>New orders will appear here as they are created.</small></div>`}
        </section>
        <div class="dashboard-footer-note"><span>SEAON ERP</span><i></i><span>Manufacturing &amp; Stock Management</span><i></i><span>Dashboard overview</span></div>
      </div>`;

    pageEl.querySelectorAll("[data-go]").forEach(button=>button.addEventListener("click",()=>{
      const target=button.dataset.go;
      const nav=document.querySelector(`[data-page="${target}"]`);
      if(nav) nav.click();
    }));
  }

  function dashboardMetric(label,value,hint,icon,tone,target){
    return `<button class="dashboard-metric-card ${tone}" type="button" data-go="${target}" aria-label="Open ${esc(label)}"><span class="dashboard-metric-top"><span class="dashboard-metric-icon">${icon}</span><span class="dashboard-metric-arrow">↗</span></span><span class="dashboard-metric-label">${esc(label)}</span><strong class="dashboard-metric-value" data-count-to="${Number(value)||0}">${num(value)}</strong><small>${esc(hint)}</small></button>`;
  }
  function kpi(label,value,hint,type="neutral"){return `<div class="kpi"><div class="label">${label}</div><strong class="${type==="danger"?"danger-text":""}">${num(value)}</strong><div class="hint">${hint}</div></div>`}
  function bar(label,value,max){const pct=Math.min(100,Math.round((Number(value)/max)*100));return `<div class="bar-row"><span>${label}</span><div class="bar"><span style="width:${pct}%"></span></div><strong>${num(value)}</strong></div>`}

  function renderInventory(){
    const productTypes = [...new Set((state.products || []).map(p => String(p.product_type || "").trim()).filter(Boolean))].sort();
    const typeOptions = productTypes.map(type => `<option value="type:${esc(type)}">${esc(type.replaceAll("-", " ").replace(/\b\w/g, c => c.toUpperCase()))}</option>`).join("");
    pageEl.innerHTML = `
      <div class="inventory-page">
        <div class="inventory-title">
          <div class="section-head"><div><h2>Inventory Management</h2>
            <p class="muted">Create, edit, receive, adjust and remove products while keeping live stock connected to orders.</p>
          </div>${can("bom.read") ? '<button class="btn" id="openBomSection" type="button">Open BOM / Materials</button>' : ""}</div>
        </div>
        <div class="inventory-summary-cards">
          <div class="inventory-summary-card"><div><span class="summary-label">Total Items</span><strong id="totalInventoryItems">0</strong></div><div class="summary-icon orange">◇</div></div>
          <div class="inventory-summary-card"><div><span class="summary-label">Low Stock Alerts</span><strong id="lowStockItems">0</strong></div><div class="summary-icon red">!</div></div>
          <div class="inventory-summary-card"><div><span class="summary-label">Stock Status OK</span><strong id="healthyStockItems">0</strong></div><div class="summary-icon green">✓</div></div>
        </div>
        <div class="inventory-toolbar">
          <div class="inventory-filters">
            <input id="invSearch" type="text" placeholder="Search item">
            <select id="invFilter">
              <option value="">All stock</option>
              <option value="low">Low stock</option>
              ${typeOptions}
            </select>
          </div>
          <div class="inventory-actions">
            ${inventoryCan("inventory.product.create") ? '<button class="btn primary" data-action="add-product">+ Add Product</button>' : ""}
            ${inventoryCan("inventory.receive") ? '<button class="btn" data-action="receive">Receive Stock</button>' : ""}
          </div>
        </div>
        <div class="card"><div class="table-wrap"><table class="data-table">
          <thead><tr><th>Product</th><th>Qty</th><th>Unit</th><th>Minimum</th><th>Status</th>${inventoryCan("inventory.adjust")||inventoryCan("inventory.product.edit")||inventoryCan("inventory.product.delete")?"<th>Actions</th>":""}</tr></thead>
          <tbody id="inventoryRows"></tbody>
        </table></div></div>
      </div>`;

    const draw=()=>{
      const q=($("#invSearch")?.value||"").trim().toLowerCase();
      const filter=$("#invFilter")?.value||"";
      const rows=state.inventory.filter(i=>{
        const matchesSearch=!q||`${i.product_name} ${i.sku||""}`.toLowerCase().includes(q);
        const matchesFilter=!filter||(filter==="low"?Number(i.quantity)<=Number(i.minimum_stock):filter.startsWith("type:")?String(i.product_type||"")===filter.slice(5):true);
        return matchesSearch&&matchesFilter;
      });
      $("#inventoryRows").innerHTML=rows.length?rows.map(i=>{
        const actions=[];
        if(inventoryCan("inventory.adjust")) actions.push(`<button class="btn small" data-adjust="${i.product}">Adjust</button>`);
        if(inventoryCan("inventory.product.edit")) actions.push(`<button class="btn small" data-edit-product="${i.product}">Edit</button>`);
        if(inventoryCan("inventory.product.delete")) actions.push(`<button class="btn small danger" data-delete-product="${i.product}">Delete</button>`);
        const actionCell=inventoryCan("inventory.adjust")||inventoryCan("inventory.product.edit")||inventoryCan("inventory.product.delete")?`<td>${actions.length?`<div class="actions">${actions.join("")}</div>`:"—"}</td>`:"";
        return `<tr><td>${productDisplay(i)}</td><td>${num(i.quantity)}</td><td>${esc(i.unit)}</td><td>${num(i.minimum_stock)}</td><td>${badge(Number(i.quantity)<=Number(i.minimum_stock)?"Low Stock":"Healthy")}</td>${actionCell}</tr>`;
      }).join(""):`<tr><td colspan="${inventoryCan("inventory.adjust")||inventoryCan("inventory.product.edit")||inventoryCan("inventory.product.delete")?6:5}">${empty()}</td></tr>`;
      $("#inventoryRows").querySelectorAll("[data-adjust]").forEach(b=>b.onclick=()=>adjustStock(b.dataset.adjust));
      $("#inventoryRows").querySelectorAll("[data-edit-product]").forEach(b=>b.onclick=()=>editProduct(b.dataset.editProduct));
      $("#inventoryRows").querySelectorAll("[data-delete-product]").forEach(b=>b.onclick=()=>deleteProduct(b.dataset.deleteProduct));
    };
    $("#invSearch").oninput=draw; $("#invFilter").onchange=draw; draw(); updateInventorySummary();
    pageEl.querySelector('[data-action="add-product"]')?.addEventListener("click",addProduct);
    pageEl.querySelector('[data-action="receive"]')?.addEventListener("click",receiveStock);
    $("#openBomSection")?.addEventListener("click",()=>loadPage("bom"));
  }

  function chooseInventoryFile(kind){
    const input=document.createElement("input");
    input.type="file"; input.accept=".xlsx,.xlsm"; input.multiple=true; input.hidden=true;
    document.body.appendChild(input);
    input.onchange=async()=>{
      const files=[...(input.files||[])]; if(!files.length){input.remove();return;}
      try{
        const result=await API.inventory.previewImport(kind,files);
        const fileName=files.map(file=>file.name).join(", ");
        // Empty/partial sheets are still reviewable; missing values remain blank.
        showInventoryImportPreview(kind,result.rows||[],[],fileName);
      }catch(error){toast(error.message||"Could not read Excel file.","error");}
      finally{input.remove();}
    };
    input.click();
  }

  function inventoryImportDuplicates(rows){
    const existing = state.inventory || [];
    const seen = new Map();
    const duplicates = [];
    rows.forEach((row,index)=>{
      const sku = String(row.sku||"").trim().toLowerCase();
      const name = String(row.name||"").trim().toLowerCase();
      const productType = String(row.product_type||"raw-material").trim().toLowerCase();
      const match = existing.find(item =>
        (sku && String(item.sku||"").trim().toLowerCase()===sku) ||
        (!sku && name && String(item.product_name||item.name||"").trim().toLowerCase()===name && String(item.product_type||"raw-material").toLowerCase()===productType)
      );
      const fileKey = sku ? `sku:${sku}` : `name:${name}|${productType}`;
      const repeated = !match && seen.has(fileKey) ? {fileRow:seen.get(fileKey)} : null;
      if(match || repeated) duplicates.push({index,row,match,repeated});
      else seen.set(fileKey,index);
    });
    return duplicates;
  }

  function showInventoryDuplicateReview(kind, rows, errors, fileName, duplicates){
    const list = duplicates.map(item=>`
      <label class="import-duplicate-row">
        <input type="checkbox" class="import-duplicate-check" value="${item.index}">
        <span><strong>${esc(item.row.name||item.row.sku||`Excel row ${item.index+1}`)}</strong>
          <small>${item.match ? `Already in inventory · ${esc(item.match.product_name||item.match.name||item.match.sku)}` : `Repeated inside this Excel file · row ${(item.repeated.fileRow||0)+1}`}</small>
        </span>
      </label>`).join("");
    const m=modal("Duplicate Products Found",`
      <div class="inventory-duplicate-review">
        <p>Some rows match products already in inventory or repeat another row in this Excel file. Select one or more rows to handle.</p>
        <div class="import-duplicate-list">${list}</div>
        <div class="import-preview-actions">
          <button type="button" class="btn" id="backToImportPreview">← Back</button>
          <div><button type="button" class="btn" id="deleteSelectedDuplicates">Delete Selected</button>
          <button type="button" class="btn primary" id="mergeSelectedDuplicates">Merge Selected</button></div>
        </div>
      </div>`);
    m.querySelector(".modal")?.classList.add("inventory-import-modal");
    const selected=()=>[...m.querySelectorAll(".import-duplicate-check:checked")].map(input=>Number(input.value));
    m.querySelector("#backToImportPreview").onclick=()=>{m.remove();showInventoryImportPreview(kind,rows,errors,fileName);};
    m.querySelector("#deleteSelectedDuplicates").onclick=()=>{
      const indexes=selected();
      if(!indexes.length){toast("Select at least one duplicate product.","error");return;}
      const remove=new Set(indexes);
      const remaining=rows.filter((_,index)=>!remove.has(index));
      m.remove();
      if(!remaining.length){toast("Selected duplicate rows were removed. No rows remain to import.","success");return;}
      showInventoryImportPreview(kind,remaining,errors,fileName);
    };
    m.querySelector("#mergeSelectedDuplicates").onclick=()=>{
      const indexes=selected();
      if(!indexes.length){toast("Select at least one duplicate product.","error");return;}
      indexes.forEach(index=>rows[index]._duplicate_action="merge");
      m.remove();
      showInventoryImportPreview(kind,rows,errors,fileName);
    };
  }

  function showInventoryImportPreview(kind, rows, errors, fileName){
    const columns=kind==="products"
      ? [["name","Product Name"],["product_type","Type"],["quantity","Quantity"],["unit","Unit"],["minimum_stock","Minimum Stock"],["liner_type","Liner Type"],["thickness","Thickness"],["size","Size"],["color","Color"],["location","Location"]]
      : [["name","Product Name"],["quantity","Received Qty"],["vendor","Vendor"],["batch_code","Batch Code"],["unit_cost","Unit Cost"],["received_date","Received Date"],["expiry_date","Expiry Date"],["reference","Reference"]];
    const sourceKeys=[...new Set(rows.flatMap(row=>Object.keys(row.source_data||{})))];
    const sourceColumns=sourceKeys.map(key=>[`source_data.${key}`,key.replace(/_/g," ").replace(/\b\w/g,char=>char.toUpperCase())]);
    const allColumns=[...columns,...sourceColumns.filter(([key])=>!columns.some(([known])=>known===key))];
    const rowsHtml=rows.map((row,index)=>`<tr data-import-row="${index}">${allColumns.map(([key,label])=>{const value=key.startsWith("source_data.")?(row.source_data||{})[key.slice(12)]??"":row[key]??"";return `<td><input class="import-preview-input" data-row="${index}" data-field="${key}" aria-label="${label} row ${index+1}" value="${esc(value)}"></td>`;}).join("")}</tr>`).join("");
    const issueHtml="";
    const m=modal(kind==="products"?"Review Imported Products":"Review Received Stock",`
      <div class="inventory-import-preview">
        <p class="muted">All detected values from ${esc(fileName)} are shown below. Missing fields are left blank. Edit any value before importing.</p>
        ${issueHtml}
        <div class="import-preview-table-wrap"><table class="data-table import-preview-table"><thead><tr>${allColumns.map(([,label])=>`<th>${label}</th>`).join("")}</tr></thead><tbody>${rowsHtml || `<tr><td colspan="${allColumns.length}">No tabular rows were detected in the selected workbook(s). You can go back and choose another Excel file.</td></tr>`}</tbody></table></div>
        <div class="import-preview-actions"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" id="confirmInventoryImport">Import</button></div>
      </div>`);
    m.querySelector(".modal")?.classList.add("inventory-import-modal");
    m.querySelector("#confirmInventoryImport").onclick=async()=>{
      if(!rows.length){toast("There are no extracted rows to import.","error");return;}
      const edited=rows.map((row,index)=>{
        const copy={...row};
        m.querySelectorAll(`[data-row="${index}"]`).forEach(input=>{const field=input.dataset.field;if(field.startsWith("source_data.")){copy.source_data={...(copy.source_data||{}),[field.slice(12)]:input.value.trim()};}else{copy[field]=input.value.trim();}});
        return copy;
      });
      if(kind==="products"){
        const duplicates=inventoryImportDuplicates(edited).filter(item=>edited[item.index]._duplicate_action!=="merge");
        if(duplicates.length){m.remove();showInventoryDuplicateReview(kind,edited,errors,fileName,duplicates);return;}
      }
      const button=m.querySelector("#confirmInventoryImport");button.disabled=true;button.textContent="Importing...";
      try{
        const result=await API.inventory.commitImport(kind,edited);
        const count=result.imported||0;
        toast(`${count} ${kind==="products"?"product":"stock"} row(s) imported.`,"success");
        m.remove();await loadPage("inventory");
      }catch(error){toast(error.message||"Excel import failed.","error");button.disabled=false;button.textContent="Import";}
    };
  }


// Update Inventory Summary Cards
function updateInventorySummary() {
  const items = state.inventory || [];

  const totalItems = items.length;

  const lowStock = items.filter(item =>
    Number(item.quantity || 0) <=
    Number(item.minimum_stock || 0)
  ).length;

  const healthyStock = totalItems - lowStock;

  const totalEl = document.getElementById("totalInventoryItems");
  const lowEl = document.getElementById("lowStockItems");
  const healthyEl = document.getElementById("healthyStockItems");

  if (totalEl) totalEl.textContent = totalItems;
  if (lowEl) lowEl.textContent = lowStock;
  if (healthyEl) healthyEl.textContent = healthyStock;
}

  async function deleteProduct(id) {
    const product = state.products.find(p => String(p.id) === String(id));
    if (!product) {
      toast("Product not found. Refresh inventory and try again.", "error");
      return;
    }
    const confirmed = window.confirm(
      `Delete "${product.name}"? This cannot be undone.`
    );
    if (!confirmed) return;

    try {
      await API.products.remove(id);
      toast("Product deleted successfully.");
      await loadPage("inventory");
    } catch (error) {
      toast(error.message || "Unable to delete product.", "error");
    }
  }

function productFormMarkup(product = {}) {
  return `
    <form id="productForm" class="form-grid product-modal-form">

      <div class="field">
        <label>Item Name</label>
        <input
          type="text"
          name="name"
          placeholder="Enter item name"
          value="${esc(product.name || "")}"
          required
        >
      </div>

      <input type="hidden" name="sku" value="${esc(product.sku || "")}">

      <div class="field">
        <label>Type</label>
        <input type="text" name="product_type" list="inventoryProductTypes" placeholder="Select or enter product type" value="${esc(product.product_type || "")}" required>
        <datalist id="inventoryProductTypes">
          ${[...new Set(["raw-material","finished","component",...(state.products||[]).map(item=>item.product_type)])].filter(Boolean).map(type=>`<option value="${esc(type)}"></option>`).join("")}
        </datalist>
      </div>

      <div class="field">
        <label>Add Quantity</label>
        <input
          type="number"
          name="quantity"
          min="0"
          step="any"
          placeholder="Enter quantity"
          value="${product.quantity ?? 0}"
          required
        >
      </div>

      <div class="field">
        <label>Unit</label>
        <select name="unit" required>
          <option value="">Select unit</option>
          ${["pcs", "NOS", "kg", "g", "m", "cm", "roll", "boxes"].map(unit => `
            <option value="${unit}"
              ${product.unit === unit ? "selected" : ""}>
              ${unit}
            </option>
          `).join("")}
        </select>
      </div>

      <div class="field">
        <label>Minimum Stock</label>
        <input
          type="number"
          name="minimum_stock"
          min="0"
          step="any"
          placeholder="Enter minimum stock"
          value="${product.minimum_stock ?? 0}"
        >
      </div>

      <div class="field">
        <label>Liner Type <span class="muted">(Optional)</span></label>
        <input type="text" name="liner_type" maxlength="120"
          placeholder="Enter liner Type (optional)"
          value="${esc(product.liner_type || "")}">
      </div>

      <input type="hidden" name="location" value="${esc(product.location || "")}">

      <div class="field">
        <label>Thickness (mm)</label>
        <input
          type="number"
          name="thickness"
          min="0"
          step="any"
          placeholder="Enter thickness"
          value="${product.thickness ?? ""}"
        >
      </div>

      <div class="field">
        <label>Size</label>
        <input
          type="text"
          name="size"
          placeholder="Enter size"
          value="${esc(product.size || "")}"
        >
      </div>

      <div class="field">
        <label>Color</label>
        <input
          type="text"
          name="color"
          placeholder="Enter color"
          value="${esc(product.color || "")}"
        >
      </div>

      <div class="field full product-form-actions">
        ${!product.id && inventoryCan("inventory.import.products") ? '<button type="button" class="btn" id="importProductsFromModal">Import Excel</button>' : ""}
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">${product.id ? "Save Changes" : "Add Product"}</button>
      </div>

    </form>
  `;
}


// ADD PRODUCT
function addProduct() {
  const m = modal("Add Product", productFormMarkup());
  m.querySelector(".modal")?.classList.add("inventory-product-modal");
  m.querySelector("#importProductsFromModal")?.addEventListener("click",()=>chooseInventoryFile("products"));
  const form = m.querySelector("#productForm");

  form.onsubmit = async e => {
    e.preventDefault();

    const data = Object.fromEntries(new FormData(form));

    data.quantity = Number(data.quantity || 0);
    data.minimum_stock = Number(data.minimum_stock || 0);
    data.product_type = String(data.product_type || "").trim().toLowerCase().replace(/\s+/g, "-");

    // Keep the backend SKU field populated without showing it in Inventory.
    data.sku = data.sku || `SEA-${Date.now()}`;
    data.location = data.location || "";

    data.thickness = data.thickness !== "" ? Number(data.thickness) : null;
    data.size = data.size || "";
    data.color = data.color || "";

    if (!data.product_type) {
      toast("Please select a product type.", "error");
      return;
    }

    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    submit.textContent = "Saving...";

    try {
      await API.products.create(data);

      m.remove();
      toast("Product created successfully.");
      loadPage("inventory");

    } catch (error) {
      toast(error.message, "error");
      submit.disabled = false;
      submit.textContent = "Add Product";
    }
  };

}


// EDIT PRODUCT
function editProduct(id) {
  const item = state.products.find(
    p => String(p.id) === String(id)
  );

  if (!item) {
    toast("Product not found.", "error");
    return;
  }

  const m = modal("Edit Product", productFormMarkup(item));
  const form = m.querySelector("#productForm");

  // Product edit permission does not silently grant stock-adjustment access.
  if (form.elements.quantity && !inventoryCan("inventory.adjust")) {
    form.elements.quantity.disabled = true;
    form.elements.quantity.title = "Stock quantity requires Adjust Inventory permission.";
  }
  // Populate existing product data.
  for (const key of [
    "name",
    "sku",
    "product_type",
    "unit",
    "quantity",
    "minimum_stock",
    "location",
    "thickness",
    "size",
    "color",
    "liner_type"
  ]) {
    if (form.elements[key]) {
      form.elements[key].value = item[key] ?? "";
    }
  }

  form.onsubmit = async e => {
    e.preventDefault();

    const data = Object.fromEntries(new FormData(form));

    data.quantity = Number(data.quantity || 0);
    data.minimum_stock = Number(data.minimum_stock || 0);
    data.product_type = String(data.product_type || "").trim().toLowerCase().replace(/\s+/g, "-");

    data.thickness = data.thickness !== "" ? Number(data.thickness) : null;
    data.size = data.size || "";
    data.color = data.color || "";

    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    submit.textContent = "Saving...";

    try {
      await API.products.update(id, data);

      m.remove();
      toast("Product updated successfully.");
      loadPage("inventory");

    } catch (error) {
      toast(error.message, "error");
      submit.disabled = false;
      submit.textContent = "Save Changes";
    }
  };

}

  async function adjustStock(id) {
    const item = (state.inventory || []).find(
      row => String(row.product) === String(id)
    );

    if (!item) {
      toast("Inventory record not found. Refresh and try again.", "error");
      return;
    }

    document.getElementById("stockAdjustmentModal")?.remove();

    const current = Number(item.quantity || 0);
    const unit = item.unit || "";
    const overlay = document.createElement("div");
    overlay.id = "stockAdjustmentModal";
    overlay.className = "stock-adjustment-overlay";
    overlay.innerHTML = `
      <section class="stock-adjustment-modal" role="dialog" aria-modal="true">
        <header class="stock-adjustment-header">
          <div><h2>Adjust Stock</h2><p>Update the available inventory quantity.</p></div>
          <button type="button" class="stock-adjustment-close" aria-label="Close">&times;</button>
        </header>
        <div class="stock-adjustment-product">
          <span>Product</span>
          <strong>${esc(item.product_name || "Inventory item")}</strong>
          <small>Current Stock: <b>${num(current)} ${esc(unit)}</b></small>
        </div>
        <form id="stockAdjustmentForm">
          <label for="stockAdjustmentAmount">Stock Change</label>
          <input id="stockAdjustmentAmount" type="number" step="any" required placeholder="Example: 10 or -5">
          <small>Use a positive number to add stock or a negative number to remove stock.</small>
          <div class="stock-adjustment-preview">New Quantity <strong id="stockAdjustmentPreview">${num(current)} ${esc(unit)}</strong></div>
          <div id="stockAdjustmentError" class="stock-adjustment-error" hidden></div>
          <footer class="stock-adjustment-actions">
            <button type="button" class="btn" data-cancel>Cancel</button>
            <button type="submit" class="btn primary" disabled>Save Adjustment</button>
          </footer>
        </form>
      </section>`;
    document.body.appendChild(overlay);

    const form = overlay.querySelector("#stockAdjustmentForm");
    const input = overlay.querySelector("#stockAdjustmentAmount");
    const preview = overlay.querySelector("#stockAdjustmentPreview");
    const error = overlay.querySelector("#stockAdjustmentError");
    const save = form.querySelector('[type="submit"]');

    const close = () => overlay.remove();
    overlay.querySelector(".stock-adjustment-close").onclick = close;
    overlay.querySelector("[data-cancel]").onclick = close;
    overlay.addEventListener("click", event => {
      if (event.target === overlay) close();
    });

    input.addEventListener("input", () => {
      const raw = input.value.trim();
      const amount = Number(raw);
      const next = current + amount;
      const valid = raw !== "" && Number.isFinite(amount) && amount !== 0 && next >= 0;
      preview.textContent = `${num(next)} ${unit}`;
      save.disabled = !valid;
      error.hidden = true;
    });

    form.onsubmit = async event => {
      event.preventDefault();
      const raw = input.value.trim();
      const amount = Number(raw);
      if (!raw || !Number.isFinite(amount) || amount === 0 || current + amount < 0) {
        error.textContent = "Enter a valid adjustment. Stock cannot become negative.";
        error.hidden = false;
        return;
      }
      save.disabled = true;
      save.textContent = "Saving...";
      try {
        await API.inventory.adjust(id, amount, "Manual adjustment");
        close();
        await loadPage("inventory");
        toast("Stock adjusted successfully.");
      } catch (err) {
        error.textContent = err.message || "Unable to adjust stock.";
        error.hidden = false;
        save.disabled = false;
        save.textContent = "Save Adjustment";
      }
    };
    input.focus();
  }


  function receiveStock(){
    const options=state.products.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join("");
    const m=modal("Receive Stock",`<form id="receiveForm" class="form-grid"><div class="field full"><label>Product</label><select name="product">${options}</select></div>${field("Quantity","quantity","number","0",true)}${field("Vendor","vendor","text","Supplier name")}${field("Batch code","batch_code","text","Optional")}${field("Unit cost","unit_cost","number","0")}${field("Received date","received_date","date","")}${field("Expiry date","expiry_date","date","")}${field("Reference","reference","text","Purchase / GRN number")}<div class="field full receive-stock-actions">${inventoryCan("inventory.import.received")?'<button class="btn" type="button" id="importReceivedFromModal">Import Excel</button>':""}<button class="btn primary" type="submit">Receive Stock</button></div></form>`);
    m.querySelector(".modal")?.classList.add("inventory-product-modal");
    m.querySelector("#importReceivedFromModal")?.addEventListener("click",()=>chooseInventoryFile("received"));
    m.querySelector("#receiveForm").onsubmit=async e=>{e.preventDefault();const data=Object.fromEntries(new FormData(e.target));data.product=Number(data.product);data.quantity=Number(data.quantity);try{await API.inventory.receive(data);m.remove();toast("Stock received.");loadPage("inventory")}catch(ex){toast(ex.message,"error")}};
  }

  // Keep successfully re-posted or cancelled orders out of the rejected tab
  // immediately, even if the refreshed API response is briefly stale.
  const locallyRemovedRejectedOrderIds = new Set();

  function renderOrders(activeTab = "new") {
    const canNew = canAny("orders.new.view", "orders.create", "orders.create.post", "orders.create.email", "orders.write");
    const canRejected = can("orders.rejected.view") || receivedCanRejected();
    const canAll = can("orders.all.view");
    const tabs = [
      ...(canNew ? [{key:"new",label:"New Orders"}] : []),
      ...(canRejected ? [{key:"rejected",label:"Rejected Orders"}] : []),
      ...(canAll ? [{key:"all",label:"All Orders"}] : [])
    ];
    if (!tabs.length) {
      pageEl.innerHTML = `<section class="card">${empty("You do not have permission to view order sections.")}</section>`;
      return;
    }
    if (!tabs.some(tab => tab.key === activeTab)) activeTab = tabs[0].key;
    pageEl.innerHTML = `
      <section class="card order-create-section">
        <div class="order-section-tabs" role="tablist" aria-label="Order sections">
          ${tabs.map(tab=>`<button type="button" class="tab ${activeTab===tab.key?"active":""}" data-create-orders-tab="${tab.key}">${esc(tab.label)}${tab.key==="rejected"?` <span class="badge danger">${state.orders.filter(o=>o.received_status==="rejected"||o.status==="rejected").length}</span>`:""}</button>`).join("")}
        </div>
        <div id="createOrdersTabContent"></div>
      </section>`;
    pageEl.querySelectorAll("[data-create-orders-tab]").forEach(button=>button.onclick=()=>renderOrders(button.dataset.createOrdersTab));
    const content = $("#createOrdersTabContent");
    if (activeTab === "new") {
      if (!canCreateAnyOrder()) {
        content.innerHTML = `<div class="section-head"><h2>New Orders</h2></div>${empty("You have access to this section, but no Post Order or Email Order creation permission.")}`;
      } else {
        content.innerHTML = `<div class="section-head"><h2>New Orders</h2></div><div id="orderFormHost"></div>`;
        renderOrderForm();
      }
      return;
    }
    if (activeTab === "rejected") {
      // Keep a rejected order out of this tab once it has been successfully
      // re-posted. The original record remains available in All Orders.
      const rows = state.orders.filter(o =>
        (o.received_status === "rejected" || o.status === "rejected") &&
        !o.is_cancelled &&
        !locallyRemovedRejectedOrderIds.has(String(o.id)) &&
        !state.orders.some(reposted => String(reposted.repost_of || "") === String(o.id))
      ).sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
      content.innerHTML = `<div class="section-head"><div><h2>Rejected Orders</h2><p class="muted">Rejected orders with the factory's reason. Edit and re-post or cancel permanently.</p></div></div>
        <div class="rejected-order-list">${rows.length ? rows.map(o=>`<article class="rejected-order-card">
          <div class="rejected-order-top"><div><strong>${esc(o.product_name||"Product")}</strong><div class="product-tags">${productDisplay(o,{compact:true,hideName:true,quantityWithUnit:false,hideThickness:true})}</div>
          <small class="muted">${esc(o.order_group_code||o.order_number)} · ${esc(o.customer_name||"—")} · ${date(o.created_at)} · ${esc(o.quantity)} ${esc(o.unit||"")}</small></div><span class="badge">${esc(String(o.priority||"normal").toUpperCase())}</span></div>
          <div class="alert danger rejected-reason"><strong>Rejected by Factory</strong><br>${esc(o.rejection_reason||"No reason was provided.")}</div>
          <div class="rejected-order-actions">${can("orders.rejected.repost")?`<button class="btn primary" type="button" data-repost-order="${o.id}">✎ Edit and Re-post</button>`:""}${can("orders.rejected.cancel")?`<button class="btn" type="button" data-cancel-rejected="${o.id}">Cancel</button>`:""}</div>
        </article>`).join("") : empty("No rejected orders." )}</div>`;
      content.querySelectorAll("[data-repost-order]").forEach(button=>button.onclick=()=>openRejectedRepost(state.orders.find(o=>String(o.id)===button.dataset.repostOrder)));
      content.querySelectorAll("[data-cancel-rejected]").forEach(button=>button.onclick=async()=>{
        const order=state.orders.find(o=>String(o.id)===button.dataset.cancelRejected);
        if(!order||!confirm(`Permanently cancel rejected order ${order.order_group_code||order.order_number}?`))return;
        button.disabled=true;
        try{await API.orders.cancelRejected(order.id);locallyRemovedRejectedOrderIds.add(String(order.id));toast("Rejected order cancelled permanently.");await loadPage("orders");renderOrders("rejected");}
        catch(error){toast(error.message||"Could not cancel order.","error");button.disabled=false;}
      });
      return;
    }
    const fields = {
      order:can("orders.all.field.order"), date:can("orders.all.field.date"), product:can("orders.all.field.product"),
      customer:can("orders.all.field.customer"), quantity:can("orders.all.field.quantity"), status:can("orders.all.field.status")
    };
    const columns = Object.entries(fields).filter(([,enabled])=>enabled);
    const orders = [...state.orders].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
    content.innerHTML = `<div class="section-head"><div><h2>All Orders</h2><p class="muted">Every order, including reposted and cancelled rejected orders.</p></div><input id="allOrdersSearch" class="compact-search" placeholder="Search orders"></div>
      <div class="table-wrap"><table class="data-table"><thead><tr>${columns.map(([key])=>`<th>${({order:"ORDER",date:"DATE",product:"PRODUCT",customer:"CUSTOMER",quantity:"QTY",status:"STATUS"})[key]}</th>`).join("")||"<th>Orders</th>"}</tr></thead><tbody id="allOrdersRows"></tbody></table></div>`;
    const draw=()=>{
      const query=(content.querySelector("#allOrdersSearch")?.value||"").trim().toLowerCase();
      const filtered=orders.filter(o=>!query||`${o.order_group_code||o.order_number} ${o.product_name||""} ${o.customer_name||""}`.toLowerCase().includes(query));
      content.querySelector("#allOrdersRows").innerHTML=filtered.length?filtered.map(o=>`<tr>${columns.map(([key])=>{
        if(key==="order")return `<td>${esc(o.order_group_code||o.order_number)}${o.repost_of?` <span class="badge">Re-post</span>`:""}</td>`;
        if(key==="date")return `<td>${date(o.created_at)}</td>`;
        if(key==="product")return `<td><strong>${esc(o.product_name||"—")}</strong><div class="product-tags">${productDisplay(o,{compact:true,hideName:true,quantityWithUnit:false,hideThickness:true})}</div></td>`;
        if(key==="customer")return `<td>${esc(o.customer_name||"—")}</td>`;
        if(key==="quantity")return `<td>${esc(o.quantity)} ${esc(o.unit||"")}</td>`;
        const currentStatus=String(o.status||"—").replaceAll("-"," ").replace(/\b\w/g,c=>c.toUpperCase());
        const status=o.is_cancelled?"Rejected":o.repost_of?`Re-posted · ${currentStatus}`:currentStatus;
        return `<td>${badge(status)}</td>`;
      }).join("")}</tr>`).join(""):`<tr><td colspan="${Math.max(columns.length,1)}">${empty()}</td></tr>`;
    };
    content.querySelector("#allOrdersSearch").oninput=draw;draw();
  }

  function openRejectedRepost(order) {
    if (!order) return;
    const wrap = modal("Edit and Re-post Order", `<p class="muted">Update the rejected order details, then submit it as a new order for review.</p><div id="repostOrderHost"></div>`);
    const host = wrap.querySelector("#repostOrderHost");
    renderOrderForm(host, order, () => {
      locallyRemovedRejectedOrderIds.add(String(order.id));
      wrap.remove();
      toast("Order re-posted successfully.");
      loadPage("orders").then(() => renderOrders("rejected"));
    });
  }


  function renderOrderList() {
    const canManageRows = canManageLiveOrders();
    const highPriorityOnly = can("orders.high_priority.manage") && !canManageAllLiveOrders() && !can("orders.view");
    const statuses = [
        ["", "All Orders"],
        ["new-order", "New Order"],
        ["in-production", "In Production"],
        ["packed", "Packed"],
        ["dispatched", "Dispatched"],
        ["delivered", "Successful"],
        ["rejected", "Rejected"]
    ];
    pageEl.innerHTML = `
      <section class="card order-list-section">
        <div class="section-head"><h2>Live Order</h2></div>
        <div class="filters">
            <input id="orderSearch" placeholder="Search order or product">
            <select id="orderStatus">
                ${statuses.map(x => `<option value="${x[0]}">${x[1]}</option>`).join("")}
            </select>
        </div>
        <div class="table-wrap">
            <table class="data-table live-orders-table">
                <thead><tr><th>DATE</th><th>ORDER</th><th>PRODUCT</th><th>STATUS</th><th>PRIORITY</th>${canManageRows ? "<th>ACTIONS</th>" : ""}</tr></thead>
                <tbody id="ordersRows"></tbody>
            </table>
        </div>
      </section>`;
    const draw = () => {
        const q = $("#orderSearch").value.toLowerCase();
        const status = $("#orderStatus").value;

        const rows = state.orders.filter(o => o.status !== "pending-acceptance" &&
            (!highPriorityOnly || String(o.priority || "").toLowerCase() === "high") &&
            (!status || o.status === status) &&
            (!q || `${o.order_group_code || o.order_number} ${o.product_name}`.toLowerCase().includes(q))
        ).sort((a,b) => ({high:0,normal:1,low:2}[String(a.priority || "normal").toLowerCase()] - {high:0,normal:1,low:2}[String(b.priority || "normal").toLowerCase()]));

        $("#ordersRows").innerHTML = rows.length
            ? rows.map(o => {
                const next =
                    o.status === "new-order" ? "in-production" :
                    o.status === "in-production" ? "packed" :
                    o.status === "packed" ? "dispatched" : "";
                const displayStatus =
                    ["new-order", "in-production"].includes(o.status) ? "In Production" :
                    o.status.replaceAll("-", " ").replace(/\b\w/g, c => c.toUpperCase());

                // Direct order type display mapping
                const rawType = String(o.order_type || "")
                    .trim()
                    .toLowerCase();

                const displayType =
                    rawType === "manufactured" ? "Semi-Finished" :
                    rawType === "readymade" ? "Finished" :
                    o.order_type || "—";

                const productDetails = productDisplay(o, { compact: true, hideName: true, quantityWithUnit: true });

                return `
                    <tr>
                        <td class="live-order-date">${date(o.created_at)}</td>
                        <td class="live-order-number"><span class="order-number-text">${esc((o.order_group_code || String(o.order_number || "").slice(-4)))}</span></td>
                        <td class="live-order-product-cell">
                            <div class="live-order-product">
                                <strong class="live-order-product-name">${esc(o.product_name)}</strong>
                                ${productDetails}
                            </div>
                        </td>
                        <td>${badge(displayStatus)}</td>
                        <td>${badge(String(o.priority || "normal").toUpperCase())}</td>
                        ${canManageRows ? `<td>
                            ${canManageAllLiveOrders() || (can("orders.high_priority.manage") && String(o.priority || "").toLowerCase() === "high") ? (next
                                    ? `<select class="form-control order-action-select"
                                        data-transition="${o.id}"
                                        aria-label="Order action">
                                        <option value="">Select action</option>
                                        <option value="${next}">
                                            ${
                                                next === "in-production"
                                                    ? "Start In Production"
                                                    : next === "packed"
                                                    ? "Mark Packed"
                                                    : next === "dispatched"
                                                    ? "Mark Dispatched"
                                                    : "Mark Delivered"
                                            }
                                        </option>
                                    </select>`
                                    : "—") : "—"}
                        </td>` : ""}
                    </tr>
                `;
            }).join("")
            : `<tr><td colspan="${canManageRows ? 6 : 5}">${empty()}</td></tr>`;

        $("#ordersRows")
            .querySelectorAll("select[data-transition]")
            .forEach(sel => {
                sel.onchange = async () => {
                    const status = sel.value;
                    if (!status) return;

                    sel.disabled = true;

                    try {
                        await API.orders.transition(
                            sel.dataset.transition,
                            status
                        );

                        toast(status === "delivered" ? "Order delivered successfully." : `Order status updated to ${status.replaceAll("-", " ")}.`);
                        loadPage("order-list");
                    } catch (e) {
                        toast(e.message, "error");
                        sel.disabled = false;
                        sel.value = "";
                    }
                };
            });
    };

    $("#orderSearch").oninput = draw;
    $("#orderStatus").onchange = draw;

    draw();
  }

  function renderOrderForm(hostOverride = null, initialOrder = null, onCreated = null) {
    const host = hostOverride || $("#orderFormHost");
    const products = (state.products || [])
      .filter(p => p.is_active !== false)
      .sort((a, b) => a.name.localeCompare(b.name) || String(a.sku || "").localeCompare(String(b.sku || "")));
    const groups = [...products.reduce((map, product) => {
      const key = String(product.name || "").trim().toLowerCase();
      if (!map.has(key)) map.set(key, { key, name: product.name, variants: [] });
      map.get(key).variants.push(product);
      return map;
    }, new Map()).values()];

    let activeMode = initialOrder ? (initialOrder.order_channel === "email" ? "outer" : "local") : (canCreatePostOrder() ? "local" : "outer");
    let nextLineId = 2;
    const initialProduct = initialOrder ? products.find(product => String(product.id) === String(initialOrder.product)) : null;
    const initialGroup = initialProduct ? groups.find(group => group.variants.some(product => String(product.id) === String(initialProduct.id))) : null;
    const lines = [{ id: 1, groupKey: initialGroup?.key || "", productId: initialProduct ? String(initialProduct.id) : "", quantity: String(initialOrder?.quantity ?? "1"), priority: initialOrder?.priority || "normal", variantSelections: initialProduct ? {color:initialProduct.color||"",liner_type:initialProduct.liner_type||"",size:initialProduct.size||"",unit:initialProduct.unit||""} : {} }];
    let lastCreated = "";

    const escValue = value => esc(value == null || value === "" ? "—" : String(value));
    const distinct = values => [...new Set(values.map(v => String(v == null ? "" : v).trim()).filter(Boolean))];
    const groupFor = key => groups.find(group => group.key === key) || null;
    const productFor = line => {
      const group = groupFor(line.groupKey);
      return group && group.variants.find(product => String(product.id) === String(line.productId)) || null;
    };
    const variantFields = [
      { key: "color", label: "Color" },
      { key: "liner_type", label: "Liner Type" },
      { key: "size", label: "Size" },
      { key: "unit", label: "Unit" }
    ];
    const fieldValue = (product, key) => String(product?.[key] ?? "").trim();
    function syncVariantProduct(line, changedKey = "") {
      const group = groupFor(line.groupKey);
      if (!group) { line.productId = ""; return; }
      const candidates = group.variants.filter(item => !changedKey || fieldValue(item, changedKey) === String(line.variantSelections?.[changedKey] ?? ""));
      const ranked = candidates.map(item => ({item, score:variantFields.reduce((score, field)=>score+(field.key!==changedKey && fieldValue(item,field.key)===String(line.variantSelections?.[field.key]??"")?1:0),0)})).sort((a,b)=>b.score-a.score);
      const match = ranked[0]?.item || group.variants[0];
      line.productId = String(match.id);
      line.variantSelections = Object.fromEntries(variantFields.map(field=>[field.key,fieldValue(match,field.key)]));
    }

    function renderLineItems() {
      const area = host.querySelector("#orderLineItems");
      if (!area) return;

      area.innerHTML = lines.map((line, index) => {
        const group = groupFor(line.groupKey);
        const product = productFor(line);
        const variants = group ? group.variants : [];
        const selectionFields = group ? variantFields.map(field => {
          const values = [...new Set(variants.map(item => fieldValue(item, field.key)))];
          const selected = String(line.variantSelections?.[field.key] ?? "");
          return `<div class="field">
            <label>${field.label}</label>
            <select data-line-attribute="${line.id}" data-attribute-key="${field.key}" ${values.length ? "" : "disabled"}>
              ${values.map(value => `<option value="${esc(value)}" ${value === selected ? "selected" : ""}>${esc(value || "Not specified")}</option>`).join("")}
            </select>
          </div>`;
        }).join("") : `<div class="field full"><small class="muted">Choose a product to load its available details.</small></div>`;

        return `<section class="card order-line-card" data-order-line-id="${line.id}" style="margin-top:12px;padding:14px">
          <div class="section-head order-line-heading">
            <strong>Product ${index + 1}</strong>
            ${lines.length > 1 ? `<button type="button" class="btn small danger" data-remove-order-line="${line.id}" aria-label="Remove product ${index + 1}">Remove</button>` : ""}
          </div>
          <div class="form-grid">
            <div class="field full">
              <label>Product <span class="required-mark">*</span></label>
              <div class="order-product-picker" data-product-picker="${line.id}">
                <input type="text" data-line-product="${line.id}" value="${esc(group?.name || "")}" placeholder="Type to search or select a product..." autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" required>
                <button type="button" class="order-product-picker-toggle" data-product-toggle="${line.id}" aria-label="Show products" aria-expanded="false">▾</button>
                <div class="order-product-picker-menu" data-product-menu="${line.id}" role="listbox" hidden>
                  ${groups.map(item => `<button type="button" class="order-product-option" data-product-option="${line.id}" data-group-key="${esc(item.key)}" role="option">${esc(item.name)}</button>`).join("")}
                </div>
              </div>
            </div>
            ${group ? selectionFields : ""}
            ${group ? `
              <div class="field">
                <label>Quantity</label>
                <input type="number" min="0.0001" step="any" data-line-quantity="${line.id}" value="${esc(line.quantity)}" required>
              </div>
              <div class="field">
                <label>Priority</label>
                <select data-line-priority="${line.id}">
                  <option value="high" ${line.priority === "high" ? "selected" : ""}>High</option>
                  <option value="normal" ${line.priority === "normal" ? "selected" : ""}>Normal</option>
                  <option value="low" ${line.priority === "low" ? "selected" : ""}>Low</option>
                </select>
              </div>
              <div class="field full order-line-product-preview">${product ? productDisplay(product,{hideThickness:true}) : `<small class="muted">Choose a matching combination of product details to continue.</small>`}</div>
            ` : ""}
          </div>
        </section>`;
      }).join("");

      const closeProductMenus = exceptId => {
        area.querySelectorAll(".order-product-picker").forEach(picker => {
          if (String(picker.dataset.productPicker) === String(exceptId)) return;
          picker.classList.remove("is-open");
          picker.closest(".order-line-card")?.classList.remove("has-open-product-picker");
          const menu = picker.querySelector(".order-product-picker-menu");
          const input = picker.querySelector("[data-line-product]");
          const toggle = picker.querySelector("[data-product-toggle]");
          if (menu) menu.hidden = true;
          if (input) input.setAttribute("aria-expanded", "false");
          if (toggle) toggle.setAttribute("aria-expanded", "false");
        });
      };

      const openProductMenu = (picker, filterText = "") => {
        closeProductMenus(picker.dataset.productPicker);
        const menu = picker.querySelector(".order-product-picker-menu");
        const input = picker.querySelector("[data-line-product]");
        const toggle = picker.querySelector("[data-product-toggle]");
        const query = filterText.trim().toLowerCase();
        let visibleCount = 0;
        menu.querySelectorAll("[data-product-option]").forEach(option => {
          const visible = option.textContent.trim().toLowerCase().includes(query);
          option.hidden = !visible;
          if (visible) visibleCount++;
        });
        menu.hidden = false;
        picker.classList.add("is-open");
        picker.closest(".order-line-card")?.classList.add("has-open-product-picker");
        input.setAttribute("aria-expanded", "true");
        toggle.setAttribute("aria-expanded", "true");
        menu.dataset.empty = visibleCount ? "false" : "true";
      };

      area.querySelectorAll("[data-line-product]").forEach(input => {
        const picker = input.closest(".order-product-picker");
        const selectGroup = groupKey => {
          const line = lines.find(item => String(item.id) === input.dataset.lineProduct);
          const group = groupFor(groupKey);
          if (!line || !group) return;
          line.groupKey = group.key;
          const first = group.variants[0];
          line.variantSelections = Object.fromEntries(variantFields.map(field => [field.key, fieldValue(first, field.key)]));
          syncVariantProduct(line);
          renderLineItems();
          updateSubmitState();
        };

        input.addEventListener("focus", () => openProductMenu(picker, input.value === groupFor(lines.find(item => String(item.id) === input.dataset.lineProduct)?.groupKey)?.name ? "" : input.value));
        input.addEventListener("click", () => {
          const line = lines.find(item => String(item.id) === input.dataset.lineProduct);
          const selectedName = groupFor(line?.groupKey)?.name || "";
          openProductMenu(picker, input.value.trim() === selectedName.trim() ? "" : input.value);
        });
        input.addEventListener("input", () => {
          const line = lines.find(item => String(item.id) === input.dataset.lineProduct);
          const typed = input.value.trim().toLowerCase();
          const exactGroup = groups.find(item => item.name.trim().toLowerCase() === typed);
          if (line && exactGroup) {
            selectGroup(exactGroup.key);
            return;
          }
          if (line && line.groupKey) {
            line.groupKey = "";
            line.productId = "";
            line.variantSelections = {};
            updateSubmitState();
          }
          openProductMenu(picker, input.value);
        });
        input.addEventListener("keydown", event => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            openProductMenu(picker, input.value);
            const firstOption = [...picker.querySelectorAll("[data-product-option]")].find(option => !option.hidden);
            firstOption?.focus();
          } else if (event.key === "Escape") {
            closeProductMenus();
          } else if (event.key === "Enter") {
            const firstOption = [...picker.querySelectorAll("[data-product-option]")].find(option => !option.hidden);
            if (firstOption) { event.preventDefault(); selectGroup(firstOption.dataset.groupKey); }
          }
        });

        picker.querySelector("[data-product-toggle]").onclick = () => {
          const isOpen = !picker.querySelector(".order-product-picker-menu").hidden;
          if (isOpen) closeProductMenus();
          else { input.focus(); openProductMenu(picker, ""); }
        };
        picker.querySelectorAll("[data-product-option]").forEach(option => {
          option.onclick = () => selectGroup(option.dataset.groupKey);
        });
      });

      if (!area.dataset.productMenuListener) {
        document.addEventListener("click", event => {
          if (!area.contains(event.target)) closeProductMenus();
        });
        area.dataset.productMenuListener = "true";
      }

      area.querySelectorAll("[data-line-attribute]").forEach(select => {
        select.onchange = () => {
          const line = lines.find(item => String(item.id) === select.dataset.lineAttribute);
          if (!line) return;
          line.variantSelections = line.variantSelections || {};
          line.variantSelections[select.dataset.attributeKey] = select.value;
          syncVariantProduct(line, select.dataset.attributeKey);
          renderLineItems();
          updateSubmitState();
        };
      });

      area.querySelectorAll("[data-line-quantity]").forEach(input => {
        input.oninput = () => {
          const line = lines.find(item => String(item.id) === input.dataset.lineQuantity);
          if (line) line.quantity = input.value;
          updateSubmitState();
        };
      });

      area.querySelectorAll("[data-line-priority]").forEach(select => {
        select.onchange = () => {
          const line = lines.find(item => String(item.id) === select.dataset.linePriority);
          if (line) line.priority = select.value;
        };
      });

      area.querySelectorAll("[data-remove-order-line]").forEach(button => {
        button.onclick = () => {
          const index = lines.findIndex(item => String(item.id) === button.dataset.removeOrderLine);
          if (index !== -1) lines.splice(index, 1);
          if (!lines.length) lines.push({ id: nextLineId++, groupKey: "", productId: "", quantity: "1", priority: "normal", variantSelections: {} });
          renderLineItems();
          updateSubmitState();
        };
      });
    }

    function updateSubmitState() {
      const button = host.querySelector("#createOrderButton");
      const addProductButton = host.querySelector("#addOrderProductButton");

      // Show Add Product only after at least one product has been selected.
      // A selected product remains enough to keep the button visible while
      // the user adds and configures additional product sections.
      if (addProductButton) {
        addProductButton.hidden = !lines.some(line => Boolean(groupFor(line.groupKey)));
      }

      if (!button) return;
      const validLines = lines.length > 0 && lines.every(line => {
        const quantity = Number(line.quantity);
        return productFor(line) && Number.isFinite(quantity) && quantity > 0;
      });
      button.disabled = !validLines;
    }

    function render() {
      const emailMode = activeMode === "outer";
      host.innerHTML = `
        <div class="order-mode-tabs" role="tablist" aria-label="Order mode">
          ${canCreatePostOrder() ? `<button type="button" class="order-mode-tab ${!emailMode ? "active" : ""}" data-order-mode="local">Post Order</button>` : ""}
          ${canCreateEmailOrder() ? `<button type="button" class="order-mode-tab ${emailMode ? "active" : ""}" data-order-mode="outer">Email Order</button>` : ""}
        </div>
        ${lastCreated ? `<div class="alert success">${esc(lastCreated)}</div>` : ""}
        <form id="orderForm">
          <div class="form-grid">
            <div class="field"><label>Customer Name</label><input name="customer_name" required placeholder="Customer name" value="${esc(initialOrder?.customer_name||"")}"></div>
            ${emailMode ? `<div class="field"><label>Customer Email</label><input type="email" name="customer_email" placeholder="customer@example.com" value="${esc(initialOrder?.customer_email||"")}"></div>
              <div class="field full"><label>CC Emails</label><textarea name="vendor_emails" rows="3" placeholder="accounts@example.com, manager@example.com">${esc((initialOrder?.vendor_emails||[]).join(", "))}</textarea><small class="muted">Separate multiple addresses with commas, semicolons or new lines.</small></div>
              <div class="field"><label>Vendor WhatsApp</label><input name="vendor_whatsapp" type="tel" placeholder="+919876543210" value="${esc(initialOrder?.vendor_whatsapp||"")}"></div>` : ""}
          </div>
          <div id="orderLineItems"></div>
          <div class="field" style="margin-top:14px"><label>Notes</label><textarea name="notes" rows="3" placeholder="Add order notes">${esc(initialOrder?.notes||"")}</textarea></div>
          <div class="order-form-actions">
            <button type="button" class="btn" id="addOrderProductButton" hidden><span aria-hidden="true">＋</span> Add Product</button>
            <button class="btn primary" type="submit" id="createOrderButton" disabled>${initialOrder ? "Re-post Order" : "Create Order"}</button>
          </div>
        </form>`;

      host.querySelectorAll("[data-order-mode]").forEach(button => button.onclick = () => {
        activeMode = button.dataset.orderMode;
        render();
      });

      host.querySelector("#addOrderProductButton").onclick = () => {
        lines.push({ id: nextLineId++, groupKey: "", productId: "", quantity: "1", priority: "normal", variantSelections: {} });
        renderLineItems();
        updateSubmitState();
        const newSelect = host.querySelector(`[data-line-product="${lines[lines.length - 1].id}"]`);
        if (newSelect) newSelect.focus();
      };

      renderLineItems();
      updateSubmitState();

      host.querySelector("#orderForm").onsubmit = async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const fd = new FormData(form);
        const customer = String(fd.get("customer_name") || "").trim();
        const lineItems = lines.map(line => ({
          product: productFor(line),
          quantity: Number(line.quantity),
          priority: line.priority || "normal"
        }));

        if (!customer || !lineItems.length || lineItems.some(item =>
          !item.product || !Number.isFinite(item.quantity) || item.quantity <= 0
        )) {
          toast("Enter customer name, select a product and provide a valid quantity for every product section.", "error");
          return;
        }

        const submit = form.querySelector("#createOrderButton");
        submit.disabled = true;
        submit.textContent = "Creating Orders…";
        const shared = {
          customer_name: customer,
          customer_email: emailMode ? String(fd.get("customer_email") || "").trim() : "",
          vendor_emails: emailMode ? String(fd.get("vendor_emails") || "").split(/[\s,;]+/).map(value => value.trim()).filter(Boolean) : [],
          vendor_whatsapp: emailMode ? String(fd.get("vendor_whatsapp") || "").trim() : "",
          notes: String(fd.get("notes") || "")
        };
        shared.vendor_email = shared.vendor_emails[0] || "";

        const created = [];
        let sharedOrderCode = "";
        try {
          for (const line of lineItems) {
            const orderType = line.product.product_type === "finished" ? "finished" : "semi-finished";
            const createdResponse = await API.orders.create({
              ...shared,
              ...(initialOrder ? { repost_of: initialOrder.id } : {}),
              product: Number(line.product.id),
              quantity: line.quantity,
              order_type: orderType,
              order_channel: emailMode ? "email" : "post",
              priority: line.priority,
              ...(sharedOrderCode ? { order_group_code: sharedOrderCode } : {})
            });
            // The backend creates the reference once; reuse it for every
            // additional product line in this same Create Order submission.
            sharedOrderCode = createdResponse.order_group_code || sharedOrderCode;
            created.push(`${line.product.name} (${line.product.sku || line.product.id})`);
          }
          lastCreated = `${created.length} product order(s) created successfully: ${created.join(", ")}.`;
          lines.splice(0, lines.length, { id: nextLineId++, groupKey: "", productId: "", quantity: "1", priority: "normal", variantSelections: {} });
          render();
          toast("Order(s) created successfully.");
          if (onCreated) { onCreated(); }
          else if (emailMode) await loadPage("orders");
        } catch (error) {
          toast(error.message || "Could not create order.", "error");
          submit.disabled = false;
          submit.textContent = "Create Order";
        }
      };
    }

    render();
  }

  function renderReceivedOrders(){
    const canManage = receivedCanActions();
    const showReceived = receivedCanReceived();
    const showAccepted = receivedCanAccepted();
    const showRejected = receivedCanRejected();
    const allOrders = state.orders || [];
    const pending = allOrders.filter(o => o.status === "pending-acceptance");
    const accepted = allOrders.filter(o => o.received_status === "accepted" && o.status !== "pending-acceptance");
    const rejected = allOrders.filter(o => o.received_status === "rejected" || o.status === "rejected");
    const productCell = o => productDisplay(o);
    const rows = (items, mode) => items.length ? items.map(o => `<tr>
      <td>${date(o.created_at)}</td>
      <td><span class="received-order-number-text">${esc((o.order_group_code || String(o.order_number || "").slice(-4)))}</span></td>
      <td class="received-product-cell">${productCell(o)}</td>
      <td>${num(o.quantity,4)} ${esc(o.unit || "")}</td>
      <td>${badge(String(o.priority || "normal").toUpperCase())}</td>
      <td>${badge(mode === "rejected" ? "Rejected" : mode === "accepted" ? "Accepted" : "Pending")}</td>
      ${mode === "rejected" ? `<td>${esc(o.rejection_reason || "—")}</td>` : ""}
      ${canManage && mode === "pending" ? `<td><div class="action-buttons"><button class="btn primary small" data-accept-order="${o.id}">Accept</button><button class="btn danger small" data-reject-order="${o.id}">Reject</button></div></td>` : ""}
      </tr>`).join("") : `<tr><td colspan="${mode === "rejected" ? 7 + (canManage ? 0 : 0) : 6 + (canManage && mode === "pending" ? 1 : 0)}">${empty(mode === "pending" ? "No new received orders." : `No ${mode} orders yet.`)}</td></tr>`;

    const tabs = [
      ...(showReceived ? [`<button class="tab" data-received-tab="pending">Received Orders (${pending.length})</button>`] : []),
      ...(showAccepted ? [`<button class="tab" data-received-tab="accepted">Accepted Orders (${accepted.length})</button>`] : []),
      ...(showRejected ? [`<button class="tab" data-received-tab="rejected">Rejected History (${rejected.length})</button>`] : [])
    ];
    const initialMode = showReceived ? "pending" : showAccepted ? "accepted" : "rejected";
    const drawTable = mode => {
      const headings = `<th>Date</th><th>Order</th><th>Product</th><th>Qty</th><th>Priority</th><th>Status</th>${mode === "rejected" ? "<th>Rejection Reason</th>" : ""}${canManage && mode === "pending" ? "<th>Action</th>" : ""}`;
      return `<div class="table-wrap"><table class="data-table"><thead><tr>${headings}</tr></thead><tbody id="receivedRows">${rows(mode === "accepted" ? accepted : mode === "rejected" ? rejected : pending,mode)}</tbody></table></div>`;
    };
    pageEl.innerHTML = `<section class="card"><div class="section-head"><div><h2>Received Orders</h2><p class="muted">Review incoming orders and their acceptance history.</p></div></div>
      <div class="tabs received-tabs">${tabs.join("")}</div>
      <div id="receivedTableHost">${drawTable(initialMode)}</div></section>`;

    const bindRows = () => {
      pageEl.querySelectorAll("[data-accept-order]").forEach(b=>b.onclick=()=>{
        const order = pending.find(item => String(item.id) === String(b.dataset.acceptOrder));
        if (!order) return;
        const productDetails = productDisplay(order);
        const dialog = modal("Accept Received Order", `
          <div class="received-accept-summary">
            <div class="muted">Order ${esc(order.order_group_code || order.order_number || "")}</div>
            <div class="received-accept-product">${productDetails}</div>
            <div class="received-accept-meta"><span><strong>Quantity:</strong> ${num(order.quantity,4)} ${esc(order.unit || "")}</span><span><strong>Priority:</strong> ${esc(String(order.priority || "normal").toUpperCase())}</span></div>
          </div>
          <form id="receivedAcceptForm">
            <label class="received-inventory-choice"><input type="checkbox" id="receivedLinkInventory" checked><span class="received-inventory-switch" aria-hidden="true"></span><span><strong>Link inventory</strong><small>When enabled, the normal stock/BOM workflow will run during acceptance.</small></span></label>
            <p class="muted received-inventory-hint">Turn this off to accept the order without changing inventory quantities, batches, or stock movements.</p>
            <div class="form-actions received-accept-actions"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary" id="confirmReceivedAccept">Accept Order</button></div>
          </form>`);
        const form = dialog.querySelector("#receivedAcceptForm");
        form.onsubmit = async event => {
          event.preventDefault();
          const confirm = dialog.querySelector("#confirmReceivedAccept");
          const linkInventory = dialog.querySelector("#receivedLinkInventory").checked;
          confirm.disabled = true; confirm.textContent = "Accepting…";
          try { await API.orders.accept(order.id, linkInventory); dialog.remove(); toast(linkInventory ? "Order accepted with inventory linked." : "Order accepted without changing inventory."); await loadPage("production"); }
          catch (error) { toast(error.message || "Could not accept order.", "error"); confirm.disabled = false; confirm.textContent = "Accept Order"; }
        };
      });
      pageEl.querySelectorAll("[data-reject-order]").forEach(b=>b.onclick=async()=>{const reason=prompt("Enter the reason for rejecting this order:");if(reason===null)return;if(!reason.trim()){toast("Rejection reason is required.","error");return;}b.disabled=true;try{await API.orders.reject(b.dataset.rejectOrder,reason.trim());toast("Order rejected and saved in history.");await loadPage("production");}catch(e){toast(e.message,"error");b.disabled=false;}});
    };
    const renderTab = mode => {
      pageEl.querySelector("#receivedTableHost").innerHTML = drawTable(mode);
      pageEl.querySelectorAll("[data-received-tab]").forEach(b=>b.classList.toggle("active",b.dataset.receivedTab===mode));
      bindRows();
    };
    pageEl.querySelectorAll("[data-received-tab]").forEach(b=>b.onclick=()=>renderTab(b.dataset.receivedTab));
    pageEl.querySelector(`[data-received-tab="${initialMode}"]`)?.classList.add("active");
    bindRows();
  }

  async function renderDeliveryChallan(){
    const brandSettings = await API.branding.get().catch(()=>({}));
    const challans = state.deliveryChallans || [];
    const orders = state.orders || [];
    const liveOrders = orders.filter(o => ["packed", "dispatched"].includes(o.status) && Number(o.quantity || 0) - Number(o.dispatched_quantity || 0) > 0)
      .sort((a,b) => ({high:0,normal:1,low:2}[String(a.priority||"normal").toLowerCase()] - {high:0,normal:1,low:2}[String(b.priority||"normal").toLowerCase()]) || new Date(b.created_at)-new Date(a.created_at));
    const selected = new Map();
    const selectedOrders = new Set();
    const qtyByOrder = new Map();
    let activeTab = dcCanSeeLive() ? "live" : "saved";
    const fmt = n => Number(n || 0).toLocaleString(undefined,{maximumFractionDigits:4});
    const remaining = o => Math.max(0, Number(o.quantity||0)-Number(o.dispatched_quantity||0));
    const priorityBadge = p => `<span class="dc-priority ${esc(String(p||"normal").toLowerCase())}">${esc(String(p||"normal").toUpperCase())}</span>`;
    const detailLine = o => o.notes ? `<div class="dc-details"><span>Note: ${esc(o.notes)}</span></div>` : "";
    pageEl.innerHTML = `
      <section class="card dc-shell">
        <div class="dc-tabs">${dcCanSeeLive()?`<button class="dc-tab ${activeTab==="live"?"active":""}" data-dc-tab="live">Pending DC</button>`:""}<button class="dc-tab ${activeTab==="saved"?"active":""}" data-dc-tab="saved">Dispatched DC</button></div>
        <div id="dc-live-panel" ${dcCanSeeLive()&&activeTab==="live"?"":"hidden"}>
          <div class="table-wrap"><table class="data-table dc-table"><thead><tr>${dcCanCreate()?'<th><input type="checkbox" id="dc-select-all" aria-label="Select all orders"></th>':""}<th>DATE</th><th>ORD</th><th>PRODUCT</th><th>STATUS</th><th>PRIORITY</th><th>QTY</th></tr></thead><tbody id="dc-live-rows"></tbody></table></div>
          ${dcCanCreate()?`<div class="dc-footer"><span class="muted" id="dc-selection-hint">Select an order first, then select its product.</span><div><button class="btn" id="dc-show" disabled>SHOW DC</button> <button class="btn primary" id="dc-print" disabled>PRINT DC</button></div></div>`:""}
        </div>
        <div id="dc-saved-panel" ${activeTab==="saved"?"":"hidden"}><div class="table-wrap"><table class="data-table dc-table"><thead><tr><th>Order Date</th><th>Created Date</th><th>Product</th><th>Qty Sent</th><th>Status</th><th>Priority</th>${dcCanCreate()?"<th>Actions</th>":""}</tr></thead><tbody id="dc-saved-rows"></tbody></table></div></div>
      </section>`;

    const renderLive = () => {
      const body = $("#dc-live-rows");
      body.innerHTML = liveOrders.length ? liveOrders.map(o => {
        const id=String(o.id), orderChecked=selectedOrders.has(id), checked=selected.has(id), qty=qtyByOrder.get(id)||Math.max(1,remaining(o));
        const max=remaining(o);
        return `<tr class="dc-order-row">${dcCanCreate()?`<td><input type="checkbox" data-dc-order="${id}" ${orderChecked?"checked":""}></td>`:""}<td>${date(o.created_at)}</td><td><b>${esc(o.order_group_code || o.order_number || "—")}</b></td><td>${dcCanCreate()?`<label class="dc-product-choice"><input type="checkbox" data-dc-product="${id}" ${checked?"checked":""} ${orderChecked?"":"disabled"}> ${productDisplay(o)}</label>`:productDisplay(o)}${detailLine(o)}</td><td>${badge(o.status||"Packed")}</td><td>${priorityBadge(o.priority)}</td><td>${dcCanCreate()?`<div class="dc-qty"><button type="button" aria-label="Decrease quantity" data-dc-minus="${id}" ${!checked||qty<=1?"disabled":""}>−</button><input aria-label="Quantity" type="number" inputmode="decimal" min="0.0001" step="0.0001" max="${max}" value="${qty}" data-dc-qty="${id}" ${!checked?"disabled":""}><button type="button" aria-label="Increase quantity" data-dc-plus="${id}" ${!checked||qty>=max?"disabled":""}>+</button></div><small class="muted">Remaining: ${fmt(max)} ${esc(o.unit||"")}</small>`:`${fmt(max)} ${esc(o.unit||"")}`}</td></tr>`;
      }).join("") : `<tr><td colspan="7">${empty("No packed orders are currently available for dispatch.")}</td></tr>`;
      body.querySelectorAll("[data-dc-order]").forEach(el=>el.onchange=()=>{const id=el.dataset.dcOrder;if(el.checked){selectedOrders.add(id);}else{selectedOrders.delete(id);selected.delete(id);}renderLive();});
      body.querySelectorAll("[data-dc-product]").forEach(el=>el.onchange=()=>{const id=el.dataset.dcProduct;if(el.checked){selected.set(id,true);qtyByOrder.set(id,Math.max(1,remaining(liveOrders.find(o=>String(o.id)===id))));}else selected.delete(id);renderLive();});
      body.querySelectorAll("[data-dc-minus]").forEach(el=>el.onclick=()=>{const id=el.dataset.dcMinus;qtyByOrder.set(id,Math.max(1,(qtyByOrder.get(id)||1)-1));renderLive();});
      body.querySelectorAll("[data-dc-plus]").forEach(el=>el.onclick=()=>{const id=el.dataset.dcPlus,o=liveOrders.find(x=>String(x.id)===id);qtyByOrder.set(id,Math.min(remaining(o),(qtyByOrder.get(id)||1)+1));renderLive();});
      body.querySelectorAll("[data-dc-qty]").forEach(el=>el.onchange=()=>{const id=el.dataset.dcQty,o=liveOrders.find(x=>String(x.id)===id);const value=Number(el.value);if(!Number.isFinite(value)||value<=0){el.value=qtyByOrder.get(id)||1;return;}qtyByOrder.set(id,Math.min(remaining(o),value));renderLive();});
      const count=selected.size;
      if (dcCanCreate()) {
        $("#dc-show").disabled=!count;$("#dc-print").disabled=!count;
        $("#dc-selection-hint").textContent=count?`${count} order/product selection(s) ready. Quantities cannot exceed remaining ordered quantity.`:"Select an order first, then select its product.";
      }
      if ($("#dc-select-all")) $("#dc-select-all").checked=liveOrders.length>0&&selectedOrders.size===liveOrders.length;
    };
    const challanHtml = (data, rows, dcNumber) => {
      const h=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
      const cfg={...brandSettings,...data};
      const companyName=cfg.company_name||"Seaon Adhesive Tapes Pvt. Limited.";
      const factoryAddress=cfg.factory_address||"Sy No: 66/2/1, Kothapally Village, Pudur Mandal, Vikarabad Dist, T.S. India.";
      const officeAddress=cfg.office_address||"Plot No. 6-3-142, Behind Bharath Petrol Pump, Narsapur 'X' Road, Balanagar, Hyderabad - 500 037, T.S. India.";
      const terms=String(cfg.dc_terms||"1. Received the above mentioned goods in good quality & accurate quantity as mentioned above\n2. Once material is sold & delivered will not be taken back or exchanged\n3. Please return the copy duly signed & stamped").split(/\r?\n/).map(x=>h(x)).join("<br>");
      const logo=cfg.logo_image?`<img src="${h(cfg.logo_image)}" alt="Company logo" style="max-width:150px;max-height:62px;object-fit:contain;margin-bottom:5px">`:`<div class="brand">${h(cfg.logo_text||"SEAON")}</div>`;
      const productRows=rows.map((r,i)=>`<tr><td>${i+1}</td><td><b>${h(r.product_name||r.order?.product_name||"—")}</b><div class="details">${h(r.details||[r.order?.color||r.order?.colour,r.order?.size,r.order?.thickness,r.order?.liner_type||r.order?.liner].filter(Boolean).join(" · "))}</div></td><td>${h(fmt(r.quantity))} ${h(r.unit||r.order?.unit||"")}</td></tr>`).join("");
      return `<!doctype html><html><head><meta charset="utf-8"><title>Delivery Challan ${h(dcNumber)}</title><style>@page{size:A4;margin:10mm}*{box-sizing:border-box}body{font:12px Arial;color:#111;margin:0}.sheet{min-height:277mm;border:1px solid #222;padding:12px;display:flex;flex-direction:column}.top{text-align:center;border-bottom:2px solid #222;padding-bottom:10px}.brand{display:inline-block;background:${h(cfg.logo_color||"#111111")};color:#fff;font-weight:800;font-size:25px;padding:5px 14px;margin-bottom:5px}.top h2{font-size:18px;margin:5px}.top p{margin:3px;font-size:10px}.title{font-size:20px;font-weight:800;text-decoration:underline;margin:7px}.meta{display:grid;grid-template-columns:1fr 1fr;gap:12px 22px;padding:12px 4px;border-bottom:1px solid #333}.meta div{min-height:18px;white-space:pre-wrap}.meta b{display:inline-block;min-width:85px}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #333;padding:9px;text-align:left}th{background:#f0f0f0}.details{font-size:10px;color:#444;margin-top:4px}.note{padding:12px 4px;white-space:pre-wrap}.spacer{flex:1;min-height:45mm}.footer{border-top:1px solid #333;padding-top:10px;font-weight:600}.gst{margin:4px 0 18px}.sign{display:flex;justify-content:space-between;margin-top:45px}.sign div{width:38%;border-top:1px solid #333;padding-top:6px;text-align:center}.small{font-size:10px;font-weight:normal}</style></head><body><div class="sheet"><header class="top">${logo}<div class="small">${h(cfg.tagline||"The Intelligent Choice")}</div><div class="title">DELIVERY CHALLAN</div><h2>${h(companyName)}</h2><p>(Manufacturer &amp; Exporter of Tapes &amp; Insulations)</p><p><b>Factory:</b> ${h(factoryAddress)}</p><p><b>Office &amp; Warehouse:</b> ${h(officeAddress)}</p></header><section class="meta"><div><b>To:</b> ${h(data.recipient||"")}</div><div><b>D.C. No.:</b> ${h(dcNumber||data.dc_number||"")}</div><div><b>Date:</b> ${h(data.challan_date||"")}</div><div><b>GST No.:</b> ${h(data.gst_number||cfg.gst_number||"")}</div><div><b>Vehicle No.:</b> ${h(data.vehicle_number||"")}</div></section><table><thead><tr><th style="width:9%">Sl. No.</th><th>Particulars</th><th style="width:24%">Quantity</th></tr></thead><tbody>${productRows}</tbody></table><div class="note"><b>Note:</b> ${h(data.notes||"")}</div><div class="spacer"></div><footer class="footer">${h(data.transfer_details||"Stock Transfer From Factory to Warehouse")}<div class="gst">Our GST No.: ${h(cfg.gst_number||"")}</div><div class="small">${terms}</div><div class="small" style="margin-top:6px">${h(cfg.copy_labels||"")}</div><div class="sign"><div>Receiver's Signature<br><span class="small">(Rubber Stamp Requested)</span></div><div>Authorised Signature<br><span class="small">(Store Manager / Stamp)</span></div></div></footer></div></body></html>`;
    };
    const openChallan=(data,rows,no,doPrint=false)=>{rows=addChallanAmounts(rows);const w=window.open("","_blank","width=1000,height=900");if(!w){toast("Allow pop-ups to show or print the challan.","warning");return;}w.document.open();w.document.write(challanHtml(data,rows,no));w.document.close();if(doPrint)w.onload=()=>w.print();};
    const printSnapshot=c=>{const d=c.document_data||{};const savedAmount=Number(d.amount);const row={product_name:d.product_name||c.product_name,quantity:c.quantity,unit:d.unit||c.unit,details:[d.product_details?.colour,d.product_details?.size,d.product_details?.thickness,d.product_details?.liner_type].filter(Boolean).join(" · ")};if(Number.isFinite(savedAmount)&&savedAmount>0)row.amount=savedAmount;openChallan(d,[row],d.dc_number||c.challan_number,true);};
    const renderSaved = () => {
      const body=$("#dc-saved-rows");
      body.innerHTML=challans.length?challans.map(c=>`<tr><td>${date(c.order_created_at)}</td><td>${date(c.printed_at||c.issued_at)}</td><td><b>${esc(c.product_name||"—")}</b><div class="muted small">${esc(c.order_group_code || c.order_number || "")} · ${esc(c.challan_number||"")}</div>${c.document_data?.notes?`<small>${esc(c.document_data.notes)}</small>`:""}</td><td>${fmt(c.quantity)} ${esc(c.unit||"")}</td><td>${badge(c.status==="completed"?"Delivered":"Saved")}</td><td>${priorityBadge(c.priority)}</td>${dcCanCreate()?`<td><button class="btn small primary" data-dc-show-saved="${c.id}">SHOW / PRINT</button></td>`:""}</tr>`).join(""):`<tr><td colspan="${dcCanCreate()?7:6}">${empty("No completed delivery challans yet.")}</td></tr>`;
      body.querySelectorAll("[data-dc-show-saved]").forEach(b=>b.onclick=()=>{const c=challans.find(x=>String(x.id)===b.dataset.dcShowSaved);if(c)printSnapshot(c);});
    };
    if (dcCanSeeLive()) $("#dc-select-all").onchange=e=>{selectedOrders.clear();selected.clear();if(e.target.checked)liveOrders.forEach(o=>selectedOrders.add(String(o.id)));renderLive();};
    if (dcCanCreate()) {
    $("#dc-show").onclick=()=>{const rows=[...selected.keys()].map(id=>{const o=liveOrders.find(x=>String(x.id)===id);return {order:o,product_name:o?.product_name,quantity:qtyByOrder.get(id),unit:o?.unit};}).filter(x=>x.order);if(!rows.length)return;const seq=Math.max(Number(brandSettings.dc_start_number||1),Number(brandSettings.dc_last_used_number||0)+1);const dcNo=(brandSettings.dc_prefix||"")+String(seq).padStart(3,"0");const data={recipient:brandSettings.office_address||"",challan_date:new Date().toISOString().slice(0,10),vehicle_number:"",gst_number:brandSettings.gst_number||"",notes:"",transfer_details:"Stock Transfer From Factory to Warehouse"};openChallan(data,rows,dcNo,false);};
    $("#dc-print").onclick=()=>{
      const ids=[...selected.keys()]; if(!ids.length)return;
      const chosen=ids.map(id=>({id,order:liveOrders.find(o=>String(o.id)===id),quantity:qtyByOrder.get(id)})).filter(x=>x.order);
      const first=chosen[0]?.order||{};
      const dcSequence=Math.max(Number(brandSettings.dc_start_number||1),Number(brandSettings.dc_last_used_number||0)+1);const dcNo=(brandSettings.dc_prefix||"")+String(dcSequence).padStart(3,"0");
      const m=modal("Delivery Challan Details",`<form id="dc-document-form" class="form-grid">
        <div class="field"><label>To / Address</label><textarea name="recipient" rows="2">${esc(brandSettings.office_address||"")}</textarea></div>
        <div class="field"><label>D.C. No.</label><input name="dc_number" value="${esc(dcNo)}" required></div>
        <div class="field"><label>Date</label><input type="date" name="challan_date" value="${new Date().toISOString().slice(0,10)}" required></div>
        <div class="field"><label>GST No.</label><input name="gst_number" value="${esc(brandSettings.gst_number||"")}"></div>
        <div class="field"><label>Vehicle No.</label><input name="vehicle_number" placeholder="Enter vehicle number"></div>
        <div class="field full"><label>Selected Products & Quantity</label><div class="table-wrap"><table class="data-table"><thead><tr><th>Product</th><th>Details</th><th>Quantity</th></tr></thead><tbody>${chosen.map(x=>`<tr><td>${esc(x.order.product_name||"—")}</td><td>${esc([x.order.color||x.order.colour,x.order.size,x.order.thickness,x.order.liner_type||x.order.liner].filter(Boolean).join(" · ")||"—")}</td><td><input type="number" min="0.0001" max="${remaining(x.order)}" step="0.0001" name="dc_qty_${esc(x.id)}" value="${fmt(x.quantity)}" style="width:100px"> ${esc(x.order.unit||"")}</td></tr>`).join("")}</tbody></table></div></div>
        <div class="field full"><label>Addition Product</label><textarea name="notes" rows="3" placeholder="Enter additional product details"></textarea></div>
        <div class="field full"><label>Stock Transfer</label><input name="transfer_details" value="Stock Transfer From Factory to Warehouse"></div>
        <div class="field full"><button class="btn primary" type="submit">Save & Print Challan (${chosen.length} products)</button></div>
      </form>`);
      m.querySelector("#dc-document-form").onsubmit=async e=>{
        e.preventDefault();const form=e.currentTarget;const submit=form.querySelector('[type="submit"]');submit.disabled=true;
        const fields=Object.fromEntries(new FormData(form));chosen.forEach(item=>{const qtyInput=form.elements[`dc_qty_${item.id}`];if(qtyInput){const typed=Number(qtyInput.value);if(Number.isFinite(typed)&&typed>0&&typed<=remaining(item.order))item.quantity=typed;}});const printWindow=window.open("","_blank","width=1000,height=900");
        if(!printWindow){submit.disabled=false;toast("Allow pop-ups to print the challan.","warning");return;}
        try{
          const amountRows=addChallanAmounts(chosen.map(item=>({quantity:item.quantity,unit:item.order.unit})));
          const savedRows=[];
          for(const [index,item] of chosen.entries()){
            const draft=await API.deliveryChallans.create(Number(item.id));
            const documentData={...fields,amount:amountRows[index].amount,company_name:brandSettings.company_name||"Seaon Adhesive Tapes Pvt. Limited.",tagline:brandSettings.tagline||"The Intelligent Choice",logo_image:brandSettings.logo_image||"",logo_text:brandSettings.logo_text||"S",logo_color:brandSettings.logo_color||"#2563eb",factory_address:brandSettings.factory_address||"",office_address:brandSettings.office_address||"",gst_number:fields.gst_number||brandSettings.gst_number||"",dc_terms:brandSettings.dc_terms||"",copy_labels:brandSettings.copy_labels||"",product_name:item.order.product_name||"",unit:item.order.unit||"",product_details:{colour:item.order.color||item.order.colour||"",size:item.order.size||"",thickness:item.order.thickness||"",liner_type:item.order.liner_type||item.order.liner||""}};
            const saved=await API.deliveryChallans.save(draft.id,item.quantity,documentData,"print");
            savedRows.push({order:item.order,quantity:item.quantity,saved,amount:amountRows[index].amount});
          }
          const escHtml=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
          const printableRows=savedRows.map(x=>({order:x.order,product_name:x.order.product_name,quantity:x.quantity,unit:x.order.unit,amount:x.amount}));
          const usedNumber=Number(String(fields.dc_number||"").replace(String(brandSettings.dc_prefix||""),"").replace(/[^0-9]/g,""));
          if(usedNumber>0) await API.branding.save({dc_last_used_number:usedNumber});
          printWindow.document.open();printWindow.document.write(challanHtml(fields,printableRows,fields.dc_number));printWindow.document.close();m.remove();toast("Delivery challan saved and prepared for printing.");await loadPage("delivery-challan");
        }catch(err){printWindow.close();submit.disabled=false;toast(err.message||"Could not save delivery challan.","error");}
      };
    };
    }
    document.querySelectorAll("[data-dc-tab]").forEach(b=>b.onclick=()=>{activeTab=b.dataset.dcTab;document.querySelectorAll("[data-dc-tab]").forEach(x=>x.classList.toggle("active",x===b));$("#dc-live-panel").hidden=activeTab!=="live";$("#dc-saved-panel").hidden=activeTab!=="saved";});
    if (dcCanSeeLive()) renderLive();
    renderSaved();
  }

  function renderProduction(){
    pageEl.innerHTML=`<div class="section-head"><div><h2>Production Queue</h2><p class="muted">Work orders, output and completion.</p></div><button class="btn primary" data-action="add">+ Start Production</button></div>
      <div class="search-toolbar"><input id="productionSearch" type="search" placeholder="Search job, product or operator..."></div>
      <div class="card"><div class="table-wrap"><table class="data-table"><thead><tr><th>Job</th><th>Product</th><th>Qty</th><th>Produced</th><th>Operator</th><th>Status</th><th>Action</th></tr></thead><tbody id="productionRows">${state.production.length?state.production.map(p=>`<tr><td>${esc(p.production_number)}</td><td>${productDisplay(p)}</td><td>${num(p.quantity)}</td><td>${num(p.produced_quantity)}</td><td>${esc(p.assigned_to||"-")}</td><td>${badge(p.status)}</td><td>${p.status!=="completed"?`<button class="btn small" data-complete="${p.id}">Complete</button>`:"—"}</td></tr>`).join(""):`<tr><td colspan="6">${empty()}</td></tr>`}</tbody></table></div></div>`;
    bindTableSearch("productionSearch","productionRows");
    pageEl.querySelector('[data-action="add"]').onclick=addProduction;
    pageEl.querySelectorAll("[data-complete]").forEach(b=>b.onclick=async()=>{try{await API.production.complete(b.dataset.complete);toast("Production completed.");loadPage("production")}catch(e){toast(e.message,"error")}});
  }
  function addProduction(){
    const options=state.products.filter(p=>p.product_type==="finished").map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join("");
    const m=modal("Start Production",`<form id="productionForm" class="form-grid">
      <div class="field"><label>Finished product</label><select name="product">${options}</select></div>
      ${field("Customer","customer_name","text","Optional")}${field("Quantity","quantity","number","1",true)}${field("Assigned operator","assigned_to","text","Operator name")}
      <div class="field full"><button class="btn primary" type="submit">Start Production</button></div></form>`);
    m.querySelector("#productionForm").onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));d.product=Number(d.product);d.quantity=Number(d.quantity);try{await API.production.create(d);m.remove();toast("Production job started.");loadPage("production")}catch(ex){toast(ex.message,"error")}};
  }

  function renderBOM(){
    const options=state.products.filter(p=>p.product_type!=="raw-material").map(p=>`<option value="${p.id}">${esc(p.name)} (${esc(p.sku)})</option>`).join("");
    pageEl.innerHTML=`<div class="section-head"><div><h2>Bill of Materials</h2><p class="muted">Choose a finished or semi-finished product to view and manage only its materials.</p></div></div>
      <div class="card"><div class="card-body"><div class="field" style="max-width:520px;margin-top:10px"><label>Product</label><select id="bomProduct"><option value="">Select a product to view/edit BOM</option>${options}</select></div></div></div>
      <div id="bomContent" class="card" style="margin-top:16px">${empty("Select a product above to view or edit its bill of materials.")}</div>
      <div class="alert info" style="margin-top:16px">BOM materials are checked and reserved only when a received order is accepted with Link Inventory enabled. Orders can also be accepted without changing inventory.</div>`;
    const selectProduct=$("#bomProduct");selectProduct.onchange=draw;
    function draw(){const id=selectProduct.value;if(!id){$("#bomContent").innerHTML=empty("Select a product above to view or edit its bill of materials.");return;}const rows=state.bom.filter(x=>String(x.product)===String(id));
      $("#bomContent").innerHTML=`<div class="section-head"><div><h2>Material Requirements — ${esc(state.products.find(p=>String(p.id)===String(id))?.name||"")}</h2><p class="muted">Set the quantity of each component needed for one finished unit.</p></div><button class="btn primary" data-add-bom>+ Add Material</button></div><div class="table-wrap"><table class="data-table"><thead><tr><th>#</th><th>Raw Material</th><th>Quantity per Unit</th><th>Unit</th><th>Actions</th></tr></thead><tbody>${rows.length?rows.map((x,i)=>`<tr><td>${i+1}</td><td>${productDisplay(x)}</td><td>${num(x.quantity_per_unit,4)}</td><td>${esc(x.unit)}</td><td><div class="actions"><button class="btn small" data-edit-bom="${x.id}">Edit</button><button class="btn small danger" data-delete-bom="${x.id}">Delete</button></div></td></tr>`).join(""):`<tr><td colspan="5">${empty("No BOM materials defined for this product yet.")}</td></tr>`}</tbody></table></div>`;
      $("#bomContent [data-add-bom]").onclick=()=>addBOM(id);
      pageEl.querySelectorAll("#bomContent [data-delete-bom]").forEach(b=>b.onclick=async()=>{if(!confirm("Delete this BOM item?"))return;try{await API.bom.remove(b.dataset.deleteBom);state.bom=await API.bom.list();draw();toast("BOM item deleted.")}catch(e){toast(e.message,"error")}});
      pageEl.querySelectorAll("#bomContent [data-edit-bom]").forEach(b=>b.onclick=()=>editBOM(b.dataset.editBom));
    }
    async function addBOM(productId){
      const components=state.products.filter(p=>String(p.id)!==String(productId)&&p.product_type!=="finished"&&p.is_active!==false);
      const componentOptions=components.map(p=>`<option value="${p.id}">${esc(p.name)} (${esc(p.sku)})</option>`).join("");
      const m=modal("Add BOM Material",`<form id="bomForm" class="form-grid"><div class="field full"><label>Raw material / component</label><select name="component_product" required>${componentOptions}</select></div>${field("Quantity per Unit","quantity_per_unit","number","1",true)}${select("Unit","unit",["pcs","kg","g","m","roll","boxes"])}<div class="field full"><button class="btn primary" type="submit">Save Material</button></div></form>`);
      m.querySelector("#bomForm").onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));d.product=Number(productId);d.component_product=Number(d.component_product);d.quantity_per_unit=Number(d.quantity_per_unit);try{await API.bom.create(d);state.bom=await API.bom.list();m.remove();draw();toast("BOM material saved.")}catch(ex){toast(ex.message,"error")}};
    }
    function editBOM(id){const item=state.bom.find(x=>String(x.id)===String(id));if(!item)return;const components=state.products.filter(p=>(String(p.id)!==String(item.product)||String(p.id)===String(item.component_product))&&p.product_type!=="finished"&&p.is_active!==false);const opts=components.map(p=>`<option value="${p.id}">${esc(p.name)} (${esc(p.sku)})</option>`).join("");const m=modal("Edit BOM Material",`<form id="bomEditForm" class="form-grid"><div class="field full"><label>Raw material / component</label><select name="component_product" required>${opts}</select></div>${field("Quantity per Unit","quantity_per_unit","number","1",true)}${select("Unit","unit",["pcs","kg","g","m","roll","boxes"])}<div class="field full"><button class="btn primary" type="submit">Save Changes</button></div></form>`);const f=m.querySelector("#bomEditForm");f.elements.component_product.value=item.component_product;f.elements.quantity_per_unit.value=item.quantity_per_unit;f.elements.unit.value=item.unit;f.onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(f));d.component_product=Number(d.component_product);d.quantity_per_unit=Number(d.quantity_per_unit);try{await API.bom.update(id,d);state.bom=await API.bom.list();m.remove();draw();toast("BOM material updated.")}catch(ex){toast(ex.message,"error")}}}
  }

  // Show the warehouse movement ledger returned by the backend.
  function renderWarehouse(){
    pageEl.innerHTML=`<div class="section-head"><div><h2>Warehouse</h2><p class="muted">Track inward, putaway, picking, packing and dispatch.</p></div><button class="btn primary" data-action="add">+ Record Movement</button></div>
    <div class="search-toolbar"><input id="warehouseSearch" type="search" placeholder="Search product, movement, reference or notes..."></div>
    <div class="card"><div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Product</th><th>Movement</th><th>Qty</th><th>Reference</th><th>Notes</th></tr></thead><tbody id="warehouseRows">${state.warehouse.length?state.warehouse.map(x=>`<tr><td>${date(x.created_at)}</td><td>${productDisplay(x)}</td><td>${badge(x.transaction_type)}</td><td>${num(x.quantity)}</td><td>${esc(x.reference)}</td><td>${esc(x.notes)}</td></tr>`).join(""):`<tr><td colspan="6">${empty()}</td></tr>`}</tbody></table></div></div>`;
    bindTableSearch("warehouseSearch","warehouseRows");
    pageEl.querySelector('[data-action="add"]').onclick=addWarehouse;
  }
  // Collect a warehouse movement and submit it through the authenticated API.
  function addWarehouse(){
    const options=state.products.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join("");
    const m=modal("Warehouse Movement",`<form id="warehouseForm" class="form-grid">
      <div class="field"><label>Product</label><select name="product">${options}</select></div>
      ${select("Movement","transaction_type",["inward","putaway","pick","pack","dispatch","return-receive"])}
      ${field("Quantity","quantity","number","1",true)}${field("Reference","reference","text","Order / GRN / Dispatch number")}
      ${field("Notes","notes","text","Optional")}
      <div class="field full"><button class="btn primary" type="submit">Save Movement</button></div></form>`);
    m.querySelector("#warehouseForm").onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));d.product=Number(d.product);d.quantity=Number(d.quantity);try{await API.warehouse.create(d);m.remove();toast("Warehouse movement saved.");loadPage("warehouse")}catch(ex){toast(ex.message,"error")}};
  }

  // Render return cases and expose the next workflow action for each case.
  function renderReturns(){
    const labels={requested:"Return Created",received:"Return Accepted",inspection:"Mark Packed",repair:"Dispatched",replacement:"Delivered",redelivery:"Return Completed",closed:"Return Completed"};
    pageEl.innerHTML=`<div class="section-head"><div><h2>Returns</h2><p class="muted">Return Created → Return Accepted → Mark Packed → Dispatched → Delivered → Return Completed.</p></div><button class="btn primary" data-action="add">+ New Return</button></div>
    <div class="search-toolbar"><input id="returnsSearch" type="search" placeholder="Search order, product, reason or status..."></div>
    <div class="card"><div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Product</th><th>Reason</th><th>Status</th><th>Mode</th><th>Action</th></tr></thead><tbody id="returnsRows">${state.returns.length?state.returns.map(x=>{const next=["requested","received","inspection","repair","replacement","redelivery","closed"][Math.min(["requested","received","inspection","repair","replacement","redelivery","closed"].indexOf(x.status)+1,6)];return `<tr><td>${esc(x.order_group_code || x.order_number)}</td><td>${productDisplay(x)}</td><td>${esc(x.reason)}</td><td>${badge(labels[x.status]||x.status)}</td><td>${esc(x.replacement_mode)}</td><td>${x.status!=="closed"?`<select class="form-control return-action-select" data-return-action="${x.id}"><option value="">Select action</option><option value="${next}">${labels[next]||next}</option></select>`:"Completed"}</td></tr>`}).join(""):`<tr><td colspan="7">${empty()}</td></tr>`}</tbody></table></div></div>`;
    bindTableSearch("returnsSearch","returnsRows");
    pageEl.querySelector('[data-action="add"]').onclick=addReturn;
    pageEl.querySelectorAll("[data-return-action]").forEach(sel=>sel.onchange=async()=>{const status=sel.value;if(!status)return;sel.disabled=true;try{await API.returns.update(sel.dataset.returnAction,{status});toast("Return status updated.");loadPage("returns")}catch(e){toast(e.message,"error");sel.disabled=false;sel.value=""}});
  }
  function addReturn(){
    const options=state.orders.map(o=>`<option value="${o.id}">${esc(o.order_group_code || o.order_number)}</option>`).join("");
    const m=modal("Create Return",`<form id="returnForm" class="form-grid">
      <div class="field full"><label>Order</label><select name="order">${options}</select></div>
      ${field("Returned quantity", "return_quantity", "number", "Defaults to full order quantity", true)}
      <div class="field full"><label>Return reason</label><textarea name="reason" required></textarea></div>
      <div class="field full"><label>Damage notes</label><textarea name="damage_notes"></textarea></div>
      ${select("Resolution","replacement_mode",["repair","replacement","refund"])}
      <div class="field full"><button class="btn primary" type="submit">Create Return</button></div></form>`);
    m.querySelector("#returnForm").onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));d.order=Number(d.order);try{if(!d.return_quantity)d.return_quantity=state.orders.find(o=>String(o.id)===String(d.order))?.quantity||1;d.return_quantity=Number(d.return_quantity);await API.returns.create(d);m.remove();toast("Return created.");loadPage("returns")}catch(ex){toast(ex.message,"error")}};
  }
  async function nextReturn(id){
    const steps=["requested","received","inspection","repair","replacement","redelivery","closed"];
    const item=state.returns.find(x=>String(x.id)===String(id));if(!item)return;
    const next=steps[Math.min(steps.indexOf(item.status)+1,steps.length-1)];
    try{await API.returns.update(id,{status:next});toast("Return updated.");loadPage("returns")}catch(e){toast(e.message,"error")}
  }

  // Display stock batches in oldest-received-first order as supplied by Django.
  function renderFIFO(){
    pageEl.innerHTML=`<div class="section-head"><div><h2>FIFO Batches</h2><p class="muted">Oldest stock is consumed before newer stock.</p></div><button class="btn primary" data-action="consume">Consume FIFO</button></div>
    <div class="search-toolbar"><input id="fifoSearch" type="search" placeholder="Search batch, product, vendor or date..."></div>
    <div class="card"><div class="table-wrap"><table class="data-table"><thead><tr><th>Batch</th><th>Product</th><th>Received</th><th>Vendor</th><th>Original Qty</th><th>Remaining</th><th>Expiry</th></tr></thead><tbody id="fifoRows">${state.batches.length?state.batches.map(b=>`<tr><td>${esc(b.batch_code)}</td><td>${productDisplay(b)}</td><td>${date(b.received_date)}</td><td>${esc(b.vendor||"-")}</td><td>${num(b.quantity)}</td><td>${num(b.remaining_quantity)}</td><td>${date(b.expiry_date)}</td></tr>`).join(""):`<tr><td colspan="7">${empty("No batch records yet. Receive stock to create batches.")}</td></tr>`}</tbody></table></div></div>`;
    bindTableSearch("fifoSearch","fifoRows");
    pageEl.querySelector('[data-action="consume"]').onclick=consumeFIFO;
  }
  function consumeFIFO(){
    const options=state.products.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join("");
    const m=modal("FIFO Stock Consumption",`<form id="fifoForm" class="form-grid"><div class="field full"><label>Product</label><select name="product">${options}</select></div>${field("Quantity","quantity","number","1",true)}${field("Reference","reference","text","Production / Pick number")}<div class="field full"><button class="btn primary">Consume Oldest Stock</button></div></form>`);
    m.querySelector("#fifoForm").onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));d.product=Number(d.product);d.quantity=Number(d.quantity);try{const r=await API.inventory.consume(d);toast(`FIFO consumed: ${r.allocations.map(x=>x.batch+" ("+x.quantity+")").join(", ")}`);m.remove();loadPage("fifo")}catch(ex){toast(ex.message,"error")}};
  }

  // Reports: interactive category reports, date filtering, charts, tables and export tools.
  async function renderReports(data){
    pageEl.innerHTML=`<div id="reportCards" class="reports-experience">
      <section class="reports-welcome-hero"><div><span class="eyebrow">INSIGHTS & PERFORMANCE</span><h2>Reports that make decisions clearer.</h2><p>Explore operational trends, review key indicators and export the information your team needs.</p></div><span class="reports-hero-mark">▥</span></section>
      <div class="section-head report-actions"><div><h2>Reports Overview</h2><p class="muted">Explore operational data, filter it by date, and export a detailed report.</p></div><div class="actions"><button class="btn" id="reportExportBtn">Export</button><button class="btn primary" id="viewReportBtn">View Report</button></div></div>
      <div class="grid grid-3">${kpi("Low Stock",data.stock.low_stock,"At/below minimum",data.stock.low_stock?"danger":"success")}${kpi("Dead Stock",data.stock.dead_stock,"No movement in 90 days")}${kpi("Near Expiry",data.stock.near_expiry,"Within 30 days","warning")}</div>
      <div class="grid grid-3 report-summary-charts">${simpleReport("Orders",data.orders_by_status)}${simpleReport("Production",data.production_by_status)}${simpleReport("Returns",data.returns_by_status)}</div>
      <div id="reportViewerHost"></div></div>`;
    pageEl.querySelector("#viewReportBtn").onclick=openViewReportModal;
    pageEl.querySelector("#reportExportBtn").onclick=openReportExportModal;
  }
  function simpleReport(title,obj){return `<div class="card"><h2>${esc(title)}</h2><div class="chart-bars">${Object.entries(obj).map(([k,v])=>bar(esc(k),v,Math.max(1,...Object.values(obj)))).join("")}</div></div>`}

  const reportCategories=[
    {key:"orders",label:"Orders",description:"Customer orders, quantities, statuses and order types."},
    {key:"inventory",label:"Inventory",description:"Current stock, minimum levels, locations and costs."},
    {key:"production",label:"Production",description:"Production plans, output, completion and assignments."},
    {key:"bom",label:"BOM",description:"Finished products and their raw-material/component requirements."},
    {key:"warehouse",label:"Warehouse",description:"Inward, putaway, pick, pack, dispatch and return movements."},
    {key:"returns",label:"Returns",description:"Returned quantities, reasons, resolution modes and status."}
  ];
  const reportGroups=["Daily","Weekly","Monthly","Quarterly","Yearly"];
  const reportConfig={
    orders:{title:"Orders Report",dateKey:"created_at",columns:[
      ["Order ID","order_group_code"],["Date","created_at"],["Product","product_name"],["Type","order_type"],["Quantity","quantity"],["Status","status"]]},
    inventory:{title:"Inventory Report",dateKey:"updated_at",columns:[
      ["Product","product_name"],["SKU","sku"],["Stock","quantity"],["Minimum Stock","minimum_stock"],["Unit","unit"],["Location","location"],["Average Cost","average_cost"],["Last Updated","updated_at"]]},
    production:{title:"Production Report",dateKey:"started_at",columns:[
      ["Production Number","production_number"],["Start Date","started_at"],["Completed Date","completed_at"],["Product","product_name"],["Planned Qty","quantity"],["Produced Qty","produced_quantity"],["Status","status"],["Assigned To","assigned_to"]]},
    bom:{title:"BOM Report",dateKey:null,columns:[
      ["Finished Product","product_name"],["Component","component_name"],["Quantity Per Unit","quantity_per_unit"],["Unit","unit"]]},
    warehouse:{title:"Warehouse Report",dateKey:"created_at",columns:[
      ["Date","created_at"],["Product","product_name"],["Movement","transaction_type"],["Quantity","quantity"],["Reference","reference"],["Notes","notes"]]},
    returns:{title:"Returns Report",dateKey:"created_at",columns:[
      ["Order ID","order_group_code"],["Date","created_at"],["Product","product_name"],["Returned Qty","return_quantity"],["Reason","reason"],["Status","status"],["Resolution","replacement_mode"]]}
  };
  async function fetchReportData(category){
    if(category==="orders")return API.orders.list();
    if(category==="inventory")return API.inventory.list();
    if(category==="production")return API.production.list();
    if(category==="bom")return API.bom.list();
    if(category==="warehouse")return API.warehouse.list();
    if(category==="returns")return API.returns.list();
    throw new Error("Please select a valid report category.");
  }
  function reportDateValue(row,category){
    const key=reportConfig[category].dateKey;
    return key?row[key]||null:null;
  }
  function reportDateOnly(value){
    if(!value)return "";
    const d=new Date(value);
    if(Number.isNaN(d.getTime()))return "";
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  }
  function filterReportRows(rows,category,fromDate,toDate){
    if(category==="bom"||(!fromDate&&!toDate))return rows.slice();
    return rows.filter(row=>{
      const day=reportDateOnly(reportDateValue(row,category));
      if(!day)return false;
      return (!fromDate||day>=fromDate)&&(!toDate||day<=toDate);
    });
  }
  function reportPeriodLabel(value,group){
    const d=new Date(value);
    if(Number.isNaN(d.getTime()))return "Unknown date";
    const y=d.getFullYear(),m=d.getMonth()+1,day=d.getDate();
    if(group==="Daily")return `${y}-${String(m).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
    if(group==="Weekly"){
      const monday=new Date(y,m-1,day);monday.setDate(monday.getDate()-((monday.getDay()+6)%7));
      return `Week of ${monday.getFullYear()}-${String(monday.getMonth()+1).padStart(2,"0")}-${String(monday.getDate()).padStart(2,"0")}`;
    }
    if(group==="Monthly")return `${y}-${String(m).padStart(2,"0")}`;
    if(group==="Quarterly")return `${y} · Q${Math.ceil(m/3)}`;
    return String(y);
  }
  function reportTimeBuckets(rows,category,group){
    const counts={};
    rows.forEach(row=>{const value=reportDateValue(row,category);if(!value)return;const label=reportPeriodLabel(value,group);counts[label]=(counts[label]||0)+1;});
    return Object.entries(counts).sort(([a],[b])=>a.localeCompare(b));
  }
  function reportStatusBuckets(rows,category){
    const key=category==="warehouse"?"transaction_type":category==="inventory"?"product_name":category==="bom"?"product_name":"status";
    const counts={};
    rows.forEach(row=>{const label=String(row[key]||"Unspecified");counts[label]=(counts[label]||0)+(category==="inventory"?Number(row.quantity||0):1);});
    return Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,12);
  }
  function reportMetrics(rows,category){
    if(category==="orders")return [ ["Orders",rows.length],["Total Quantity",rows.reduce((s,r)=>s+Number(r.quantity||0),0)],["Active Orders",rows.filter(r=>!(["completed","cancelled","dispatched"].includes(String(r.status).toLowerCase()))).length] ];
    if(category==="inventory")return [ ["Products",rows.length],["Total Stock",rows.reduce((s,r)=>s+Number(r.quantity||0),0)],["Low Stock",rows.filter(r=>Number(r.quantity||0)<=Number(r.minimum_stock||0)).length] ];
    if(category==="production")return [ ["Production Jobs",rows.length],["Planned Qty",rows.reduce((s,r)=>s+Number(r.quantity||0),0)],["Produced Qty",rows.reduce((s,r)=>s+Number(r.produced_quantity||0),0)] ];
    if(category==="bom")return [ ["BOM Lines",rows.length],["Products Covered",new Set(rows.map(r=>r.product)).size],["Components Used",new Set(rows.map(r=>r.component_product)).size] ];
    if(category==="warehouse")return [ ["Movements",rows.length],["Moved Quantity",rows.reduce((s,r)=>s+Number(r.quantity||0),0)],["Inward / Return In",rows.filter(r=>["inward","return-receive"].includes(r.transaction_type)).length] ];
    return [ ["Return Cases",rows.length],["Returned Quantity",rows.reduce((s,r)=>s+Number(r.return_quantity||0),0)],["Open Cases",rows.filter(r=>String(r.status).toLowerCase()!=="closed").length] ];
  }
  function reportInsights(rows,category,fromDate,toDate){
    const metrics=reportMetrics(rows,category);
    const notes=[`${metrics[0][1]} ${metrics[0][0].toLowerCase()} in the selected range.`];
    if(category==="orders"){
      const top=rows.reduce((best,r)=>Number(r.quantity||0)>Number(best?.quantity||0)?r:best,null);
      const status=reportStatusBuckets(rows,category)[0];
      if(top)notes.push(`Largest order quantity: ${num(top.quantity)} for ${top.order_group_code||top.order_number||top.product_name||"the selected item"}.`);
      if(status)notes.push(`Most common order status: ${status[0]} (${status[1]} orders).`);
    }else if(category==="inventory"){
      const low=rows.filter(r=>Number(r.quantity||0)<=Number(r.minimum_stock||0));
      const total=rows.reduce((s,r)=>s+Number(r.quantity||0),0);
      notes.push(`${low.length} item(s) are at or below minimum stock.`);
      if(rows.length)notes.push(`Combined current stock: ${num(total)} units across the listed products.`);
    }else if(category==="production"){
      const active=rows.filter(r=>String(r.status).toLowerCase()==="in-progress").length;
      notes.push(`${active} production job(s) are currently marked in progress.`);
      notes.push(`Output progress: ${num(rows.reduce((s,r)=>s+Number(r.produced_quantity||0),0))} produced against ${num(rows.reduce((s,r)=>s+Number(r.quantity||0),0))} planned.`);
    }else if(category==="bom"){
      const productCount=new Set(rows.map(r=>r.product)).size;
      notes.push(`${productCount} finished product(s) have BOM lines in this dataset.`);
      if(rows.length){const largest=rows.reduce((best,r)=>Number(r.quantity_per_unit||0)>Number(best?.quantity_per_unit||0)?r:best,null);notes.push(`Highest per-unit component requirement: ${num(largest.quantity_per_unit)} ${largest.unit||"units"} (${largest.component_name||"component"}).`);}
    }else if(category==="warehouse"){
      const inbound=rows.filter(r=>["inward","return-receive"].includes(r.transaction_type)).reduce((s,r)=>s+Number(r.quantity||0),0);
      const outbound=rows.filter(r=>r.transaction_type==="dispatch").reduce((s,r)=>s+Number(r.quantity||0),0);
      notes.push(`Recorded inbound quantity: ${num(inbound)}; dispatch quantity: ${num(outbound)}.`);
    }else{
      const closed=rows.filter(r=>String(r.status).toLowerCase()==="closed").length;
      const open=rows.length-closed;
      notes.push(`${closed} return(s) completed and ${open} still open.`);
      const reason=rows.reduce((counts,r)=>{const k=String(r.reason||"Not specified");counts[k]=(counts[k]||0)+1;return counts;},{});
      const topReason=Object.entries(reason).sort((a,b)=>b[1]-a[1])[0];if(topReason)notes.push(`Most common return reason: ${topReason[0]} (${topReason[1]} case(s)).`);
    }
    if(category==="bom")notes.push("BOM records do not have transaction dates, so date filters are not applied to this report.");
    else if(fromDate||toDate)notes.push(`Filtered by date: ${fromDate||"beginning"} to ${toDate||"today"}.`);
    return notes;
  }
  function reportTableMarkup(rows,category){
    const columns=reportConfig[category].columns;
    const tableRows=rows.map(row=>`<tr>${columns.map(([label,key])=>{let value=row[key];if(key.endsWith("_at")||key==="created_at"||key==="updated_at"||key==="started_at"||key==="completed_at")value=value?new Date(value).toLocaleString("en-IN"):"-";return `<td>${esc(value??"-")}</td>`;}).join("")}</tr>`).join("");
    return `<div class="card report-data-table"><div class="table-wrap"><table class="data-table"><thead><tr>${columns.map(([label])=>`<th>${esc(label)}</th>`).join("")}</tr></thead><tbody>${tableRows||`<tr><td colspan="${columns.length}">${empty("No records match these filters.")}</td></tr>`}</tbody></table></div></div>`;
  }
  function renderDetailedReport(category,rows,fromDate,toDate,group){
    const config=reportConfig[category],metrics=reportMetrics(rows,category),status=reportStatusBuckets(rows,category),timeline=reportTimeBuckets(rows,category,group),insights=reportInsights(rows,category,fromDate,toDate);
    const host=pageEl.querySelector("#reportViewerHost");if(!host)return;
    host.innerHTML=`<div class="report-viewer">
      <div class="section-head"><div><h2>${esc(config.title)}</h2><p class="muted">${rows.length} record(s) · ${group} grouping</p></div><button class="btn" id="reportBackBtn">Back to Overview</button></div>
      <div class="grid grid-3 report-kpis">${metrics.map(([label,value])=>kpi(label,value,"Selected report data")).join("")}</div>
      <div class="grid grid-2 report-charts"><div class="card"><h3>${category==="inventory"?"Stock by Product":category==="bom"?"BOM Lines by Product":category==="warehouse"?"Movements by Type":"Records by Status"}</h3><div class="chart-bars">${status.map(([label,value])=>bar(esc(label),value,Math.max(1,...status.map(x=>x[1])))).join("")||empty("No chart data to show.")}</div></div><div class="card"><h3>Activity by ${esc(group)}</h3><div class="chart-bars">${timeline.map(([label,value])=>bar(esc(label),value,Math.max(1,...timeline.map(x=>x[1])))).join("")||empty(category==="bom"?"BOM has no dates to group.":"No dated activity in this range.")}</div></div></div>
      <div class="card report-insights"><h3>Insights</h3><ul>${insights.map(x=>`<li>${esc(x)}</li>`).join("")}</ul></div>
      <div class="section-head report-table-heading"><h3>Detailed Records</h3><span class="muted">${rows.length} row(s)</span></div>${reportTableMarkup(rows,category)}</div>`;
    host.querySelector("#reportBackBtn").onclick=()=>host.innerHTML="";
  }
  function reportFilterFormMarkup(prefix,showSearch=false){
    return `${showSearch?`<div class="field full"><label>Search report categories</label><input id="${prefix}CategorySearch" type="search" placeholder="Search Orders, Inventory, Production..." autocomplete="off"></div>`:""}
      <div class="field full"><label>Category</label><select name="category" required>${reportCategories.map(c=>`<option value="${c.key}">${esc(c.label)}</option>`).join("")}</select></div>
      <div class="field"><label>From date</label><input name="fromDate" type="date"></div><div class="field"><label>To date</label><input name="toDate" type="date"></div>
      <div class="field full"><label>Group data by</label><select name="group">${reportGroups.map(g=>`<option>${g}</option>`).join("")}</select></div>`;
  }
  function openViewReportModal(){
    const m=modal("View Report",`<form id="viewReportForm" class="form-grid report-modal-form">${reportFilterFormMarkup("view",true)}<div class="field full report-category-list">${reportCategories.map(c=>`<button type="button" class="report-category-chip" data-report-category="${c.key}"><strong>${esc(c.label)}</strong><small>${esc(c.description)}</small></button>`).join("")}</div><div class="field full"><button class="btn primary wide" type="submit">Generate Report</button></div></form>`);
    const form=m.querySelector("#viewReportForm"),search=form.querySelector("#viewCategorySearch"),categorySelect=form.elements.category;
    form.querySelectorAll("[data-report-category]").forEach(btn=>{btn.classList.toggle("selected",btn.dataset.reportCategory===categorySelect.value);btn.onclick=()=>{categorySelect.value=btn.dataset.reportCategory;form.querySelectorAll("[data-report-category]").forEach(x=>x.classList.toggle("selected",x===btn));};});
    search.oninput=()=>{const q=search.value.trim().toLowerCase();form.querySelectorAll("[data-report-category]").forEach(btn=>{btn.style.display=btn.textContent.toLowerCase().includes(q)?"":"none";});};
    form.onsubmit=async e=>{e.preventDefault();const category=categorySelect.value,fromDate=form.elements.fromDate.value,toDate=form.elements.toDate.value,group=form.elements.group.value;if(fromDate&&toDate&&fromDate>toDate){toast("From date must be before To date.","warning");return;}const submit=form.querySelector("button[type=submit]");submit.disabled=true;submit.textContent="Generating...";try{const data=await fetchReportData(category);const filtered=filterReportRows(data,category,fromDate,toDate);m.remove();renderDetailedReport(category,filtered,fromDate,toDate,group);}catch(error){toast(error.message,"error");submit.disabled=false;submit.textContent="Generate Report";}};
  }
  function openReportExportModal(){
    const m=modal("Export Report",`<form id="reportExportForm" class="form-grid report-modal-form">${reportFilterFormMarkup("export")}
      <div class="field full"><label>Send summary by Email to</label><input name="email" type="email" placeholder="recipient@example.com"></div>
      <div class="field full"><label>Send summary by WhatsApp to</label><input name="whatsapp" type="tel" placeholder="+91 9876543210"></div>
      <div class="field full report-export-actions"><button class="btn primary" type="submit">Download CSV</button><button class="btn" type="button" id="reportEmailBtn">Email Summary</button><button class="btn" type="button" id="reportWhatsAppBtn">WhatsApp Summary</button></div></form>`);
    const form=m.querySelector("#reportExportForm");
    function values(){return {category:form.elements.category.value,fromDate:form.elements.fromDate.value,toDate:form.elements.toDate.value,group:form.elements.group.value,email:form.elements.email.value.trim(),whatsapp:form.elements.whatsapp.value.trim()};}
    async function loadRows(){const v=values();if(v.fromDate&&v.toDate&&v.fromDate>v.toDate)throw new Error("From date must be before To date.");const raw=await fetchReportData(v.category);return {v,rows:filterReportRows(raw,v.category,v.fromDate,v.toDate)};}
    form.onsubmit=async e=>{e.preventDefault();const button=form.querySelector("button[type=submit]");button.disabled=true;button.textContent="Preparing CSV...";try{const {v,rows}=await loadRows();downloadReportCsv(v.category,rows,v);m.remove();toast("CSV report downloaded.");}catch(error){toast(error.message,"error");button.disabled=false;button.textContent="Download CSV";}};
    form.querySelector("#reportEmailBtn").onclick=async()=>{try{const {v,rows}=await loadRows();if(!v.email){toast("Enter a recipient email address first.","warning");return;}const message=reportSummaryText(v.category,rows,v);const subject=encodeURIComponent(`${reportConfig[v.category].title} — SEAON ERP`);location.href=`mailto:${encodeURIComponent(v.email)}?subject=${subject}&body=${encodeURIComponent(message)}`;toast("Email summary draft opened.");}catch(error){toast(error.message,"error");}};
    form.querySelector("#reportWhatsAppBtn").onclick=async()=>{try{const {v,rows}=await loadRows();if(!v.whatsapp){toast("Enter a WhatsApp number first.","warning");return;}const number=v.whatsapp.replace(/[^0-9]/g,"");if(number.length<8){toast("Please enter a valid WhatsApp number with country code.","warning");return;}const message=encodeURIComponent(reportSummaryText(v.category,rows,v));window.open(`https://wa.me/${number}?text=${message}`,"_blank","noopener");toast("WhatsApp summary draft opened.");}catch(error){toast(error.message,"error");}};
  }
  function reportSummaryText(category,rows,filters){
    const config=reportConfig[category],metrics=reportMetrics(rows,category),insights=reportInsights(rows,category,filters.fromDate,filters.toDate);
    const range=category==="bom"?"Not applicable (BOM is not date-based)":`${filters.fromDate||"All time"} to ${filters.toDate||"Today"}`;
    return `${config.title}\nSEAON ERP\n\n${metrics.map(([label,value])=>`${label}: ${value}`).join("\n")}\n\nInsights:\n- ${insights.join("\n- ")}\n\nDate range: ${range}\nGrouping: ${filters.group}`;
  }
  function downloadReportCsv(category,rows,filters){
    const config=reportConfig[category],columns=config.columns;
    const csvEscape=value=>`"${String(value??"").replace(/"/g,'""')}"`;
    const output=[
      [csvEscape(config.title)],
      [csvEscape("SEAON ERP")],
      [csvEscape("Date range"),csvEscape(category==="bom"?"Not applicable":`${filters.fromDate||"All time"} to ${filters.toDate||"Today"}`)],
      [csvEscape("Grouping"),csvEscape(filters.group)],
      [],
      [csvEscape("Report Summary")],
      ...reportMetrics(rows,category).map(([label,value])=>[csvEscape(label),csvEscape(value)]),
      [],
      [csvEscape(`Activity grouped by ${filters.group}`)],
      [csvEscape("Period"),csvEscape("Record Count")],
      ...reportTimeBuckets(rows,category,filters.group).map(([label,value])=>[csvEscape(label),csvEscape(value)]),
      [],
      [csvEscape("Detailed Records")],
      columns.map(([label])=>csvEscape(label))
    ].map(row=>row.join(","));
    rows.forEach(row=>output.push(columns.map(([label,key])=>csvEscape(row[key]??"")).join(",")));
    const blob=new Blob(["\uFEFF",output.join("\r\n")],{type:"text/csv;charset=utf-8"});
    const url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download=`seaon-${category}-report-${filters.fromDate||"all"}-${filters.toDate||"all"}.csv`;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }


async function renderNotifications(
    fromDate = "",
    toDate = "",
    notificationType = "all",
    searchTerm = ""
) {
    try {
        const rows = await API.notifications.list();
        const allRows = Array.isArray(rows) ? rows : [];

        function getLocalDate(value) {
            const date = new Date(value);
            if (Number.isNaN(date.getTime())) return "";
            const year = date.getFullYear();
            const month = String(date.getMonth() + 1).padStart(2, "0");
            const day = String(date.getDate()).padStart(2, "0");
            return `${year}-${month}-${day}`;
        }

        function notificationIcon(kind, title) {
            const value = `${kind || ""} ${title || ""}`.toLowerCase();
            if (value.includes("reject") || value.includes("error") || value.includes("warning")) return "!";
            if (value.includes("return")) return "↶";
            if (value.includes("production")) return "⚙";
            if (value.includes("stock")) return "▦";
            if (value.includes("login") || value.includes("logout")) return "⇄";
            if (value.includes("order")) return "▤";
            return "•";
        }

        function notificationTone(kind) {
            const value = String(kind || "info").toLowerCase();
            if (value.includes("warning") || value.includes("error") || value.includes("danger")) return "warning";
            if (value.includes("success")) return "success";
            if (value.includes("order")) return "order";
            return "info";
        }

        function formatNotificationTime(value) {
            const date = new Date(value);
            if (Number.isNaN(date.getTime())) return "—";
            return `<span class="notification-time-date">${esc(date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }))}</span><span class="notification-time-clock">${esc(date.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }))}</span>`;
        }

        const unreadCount = allRows.filter(item => !item.is_read).length;
        const todayKey = getLocalDate(new Date());
        const todayCount = allRows.filter(item => getLocalDate(item.created_at) === todayKey).length;
        const readCount = allRows.length - unreadCount;

        const filteredRows = allRows.filter(n => {
            const notificationDate = getLocalDate(n.created_at);
            if (!notificationDate) return false;
            if (fromDate && notificationDate < fromDate) return false;
            if (toDate && notificationDate > toDate) return false;
            if (notificationType !== "all" && String(n.title || "").trim().toLowerCase() !== notificationType.toLowerCase()) return false;
            const searchText = [n.title, n.message, n.kind, n.id].join(" ").toLowerCase();
            return !searchTerm || searchText.includes(searchTerm.trim().toLowerCase());
        });

        const uniqueTypes = [...new Set(allRows.map(item => String(item.title || "").trim()).filter(Boolean))]
            .sort((a, b) => a.localeCompare(b));

        pageEl.innerHTML = `
            <div class="notifications-experience">
            <div class="section-head notification-page-head">
                <div>
                    <div class="notification-title-line">
                        <span class="notification-title-icon">♢</span>
                        <div><h2>Notifications</h2><p class="muted">Stay on top of order updates, returns, production and system activity.</p></div>
                    </div>
                </div>
                <div class="actions notification-page-actions">
                    <button class="btn" data-read-all ${unreadCount ? "" : "disabled"}>✓ &nbsp; Mark all as read</button>
                    <button class="btn danger" data-clear-all ${allRows.length ? "" : "disabled"}>Clear all</button>
                </div>
            </div>

            <section class="notification-overview" aria-label="Notification summary">
                <article class="notification-stat-card notification-stat-unread">
                    <span class="notification-stat-icon">●</span><div><span class="notification-stat-label">Unread alerts</span><strong>${unreadCount}</strong><small>Need your attention</small></div>
                </article>
                <article class="notification-stat-card">
                    <span class="notification-stat-icon">▤</span><div><span class="notification-stat-label">All notifications</span><strong>${allRows.length}</strong><small>Stored activity records</small></div>
                </article>
                <article class="notification-stat-card">
                    <span class="notification-stat-icon">◷</span><div><span class="notification-stat-label">Today</span><strong>${todayCount}</strong><small>Updates received today</small></div>
                </article>
                <article class="notification-stat-card notification-stat-read">
                    <span class="notification-stat-icon">✓</span><div><span class="notification-stat-label">Read</span><strong>${readCount}</strong><small>Already reviewed</small></div>
                </article>
            </section>

            <section class="card notification-control-card">
                <div class="notification-control-heading">
                    <div><h3>Find a notification</h3><p class="muted">Filter activity by date, event type or a keyword.</p></div>
                    <span class="notification-results-pill" data-notification-count>${filteredRows.length} ${filteredRows.length === 1 ? "result" : "results"}</span>
                </div>
                <div class="notification-filter-grid">
                    <div class="field"><label for="notificationFrom">From date</label><input type="date" id="notificationFrom" value="${esc(fromDate)}"></div>
                    <div class="field"><label for="notificationTo">To date</label><input type="date" id="notificationTo" value="${esc(toDate)}"></div>
                    <div class="field notification-type-field"><label for="notificationTypeFilter">Event type</label>
                        <select id="notificationTypeFilter"><option value="all">All event types</option>
                            ${uniqueTypes.map(type => `<option value="${esc(type)}" ${notificationType === type ? "selected" : ""}>${esc(type)}</option>`).join("")}
                        </select>
                    </div>
                    <div class="field notification-keyword-field"><label for="notificationSearch">Search</label><div class="notification-search"><input type="search" id="notificationSearch" placeholder="Search order ID, user or details..." value="${esc(searchTerm)}"><span aria-hidden="true">⌕</span></div></div>
                </div>
                <div class="notification-filter-actions"><button class="btn primary" id="applyNotificationFilter">Apply filters</button><button class="btn" id="resetNotificationFilter">Reset</button></div>
            </section>

            <section class="card notification-list-card">
                <div class="notification-list-heading"><div><h3>Activity feed</h3><p class="muted">Latest system events appear first.</p></div><span class="notification-live-indicator"><i></i> Activity history</span></div>
                <div class="table-wrap notification-table-wrap">
                    <table class="data-table notification-table">
                        <thead><tr><th>Event</th><th>Notification</th><th>Details</th><th>Time</th><th>Status</th><th></th></tr></thead>
                        <tbody>
                            ${filteredRows.length ? filteredRows.map(n => {
                                const tone = notificationTone(n.kind);
                                return `<tr class="notification-row ${n.is_read ? "is-read" : "is-unread"}">
                                    <td><span class="notification-kind-icon tone-${tone}">${esc(notificationIcon(n.kind, n.title))}</span><span class="notification-kind-label">${esc(n.kind || "info")}</span></td>
                                    <td><div class="notification-event-title">${esc(n.title || "Notification")}</div>${!n.is_read ? '<span class="notification-new-label">New</span>' : ""}</td>
                                    <td><div class="notification-detail-text">${esc(n.message || "No additional details provided.")}</div></td>
                                    <td><div class="notification-time">${formatNotificationTime(n.created_at)}</div></td>
                                    <td><span class="notification-status ${n.is_read ? "read" : "unread"}"><i></i>${n.is_read ? "Read" : "Unread"}</span></td>
                                    <td>${n.is_read ? '<span class="notification-done-mark" title="Already read">✓</span>' : `<button class="btn small notification-read-button" data-read="${esc(n.id)}">Mark read</button>`}</td>
                                </tr>`;
                            }).join("") : `<tr><td colspan="6"><div class="notification-empty-state"><span>♢</span><strong>No notifications found</strong><p>Try changing your filters or search for another keyword.</p><button class="btn" id="resetEmptyNotificationFilter">Clear filters</button></div></td></tr>`}
                        </tbody>
                    </table>
                </div>
                <div class="notification-list-footer"><span>Showing <strong>${filteredRows.length}</strong> of <strong>${allRows.length}</strong> notifications</span><span>SEAON ERP · Activity centre</span></div>
            </section></div>
        `;

        const applyFilters = () => {
            const from = $("#notificationFrom").value;
            const to = $("#notificationTo").value;
            if (from && to && from > to) {
                toast("From date cannot be later than To date.", "error");
                return;
            }
            renderNotifications(from, to, $("#notificationTypeFilter").value, $("#notificationSearch").value);
        };

        $("#applyNotificationFilter").onclick = applyFilters;
        $("#resetNotificationFilter").onclick = () => renderNotifications("", "", "all", "");
        $("#notificationTypeFilter").onchange = applyFilters;
        $("#notificationSearch").onkeydown = event => { if (event.key === "Enter") applyFilters(); };
        $("#resetEmptyNotificationFilter")?.addEventListener("click", () => renderNotifications("", "", "all", ""));

        pageEl.querySelector("[data-read-all]").onclick = async () => {
            try {
                await API.notifications.action("read_all");
                await renderNotifications(fromDate, toDate, notificationType, searchTerm);
                toast("All notifications marked as read.", "success");
            } catch (error) { toast(error.message, "error"); }
        };

        pageEl.querySelector("[data-clear-all]").onclick = async () => {
            if (!confirm("Clear all notifications? This cannot be undone.")) return;
            try {
                await API.notifications.action("clear_all");
                await renderNotifications("", "", "all", "");
                toast("Notifications cleared.", "success");
            } catch (error) { toast(error.message, "error"); }
        };

        pageEl.querySelectorAll("[data-read]").forEach(button => {
            button.onclick = async () => {
                try {
                    await API.notifications.action("read", button.dataset.read);
                    await renderNotifications(fromDate, toDate, notificationType, searchTerm);
                } catch (error) { toast(error.message, "error"); }
            };
        });
    } catch (error) {
        toast(error.message, "error");
        console.error("Notification error:", error);
    }
}

// Shared helper: Format order type for display
function formatOrderType(type) {
    const labels = {
        readymade: "Finished",
        manufactured: "Semi-Finished"
    };

    const normalizedType = String(type || "").toLowerCase().trim();
    return labels[normalizedType] || type || "—";
}

// Shared helper: Order table
// Shared product presentation used across ERP modules.
function productDisplay(item, options = {}) {
    const name = item?.product_name || item?.product__name || item?.component_name || item?.name || "—";
    const attributes = [
        item?.color || item?.colour,
        item?.liner_type || item?.liner || item?.type,
        item?.size,
        options.hideThickness ? null : item?.thickness
    ].filter(value => value !== null && value !== undefined && String(value).trim() !== "");
    const quantity = item?.quantity;
    const unit = String(item?.unit || "").trim();
    if (options.quantityWithUnit && unit) {
        const quantityText = quantity !== null && quantity !== undefined && String(quantity).trim() !== ""
            ? `${quantity} ${unit}`
            : unit;
        attributes.push(quantityText);
    } else if (unit) {
        attributes.push(unit);
    }
    const tags = attributes.map(value => `<span class="erp-product-tag">${esc(value)}</span>`).join("");
    return `<div class="erp-product-card${options.compact ? " compact" : ""}">
        ${options.hideName ? "" : `<strong class="erp-product-name">${esc(name)}</strong>`}
        ${tags ? `<div class="erp-product-tags">${tags}</div>` : ""}
    </div>`;
}

function orderTable(rows = []) {
    return rows.length
        ? `<div class="table-wrap">
            <table class="data-table">
                <thead>
                    <tr>
                        <th>Order</th>
                        <th>Product</th>
                        <th>Qty</th>
                        <th>Status</th>
                    </tr>
                </thead>
                <tbody>
                    ${rows.map(o => `
                        <tr>
                            <td>${esc(o.order_group_code || o.order_number)}</td>
                            <td>${productDisplay(o)}</td>
                            <td>${num(o.quantity)}</td>
                            <td>${badge(o.status)}</td>
                        </tr>
                    `).join("")}
                </tbody>
            </table>
        </div>`
        : empty();
}

// Shared helper: Input field
function field(label, name, type = "text", placeholder = "", required = false) {
    const numericAttributes = type === "number" ? 'min="0" step="any" inputmode="decimal"' : "";
    return `
        <div class="field">
            <label>${esc(label)}</label>
            <input
                name="${esc(name)}"
                type="${esc(type)}"
                placeholder="${esc(placeholder)}"
                ${numericAttributes}
                ${required ? "required" : ""}
            >
        </div>
    `;
}

// Shared helper: Select dropdown
function select(label, name, values = []) {
    return `
        <div class="field">
            <label>${esc(label)}</label>
            <select name="${esc(name)}">
                ${values.map(v => `
                    <option value="${esc(v)}">
                        ${esc(v.replaceAll("-", " "))}
                    </option>
                `).join("")}
            </select>
        </div>
    `;
}

  // Open the first module this user is allowed to access.
  if (state.page) loadPage(state.page);
});






