document.addEventListener("DOMContentLoaded", async()=>{
  if(!Auth.isAuthenticated()){location.replace("/app/login.html");return;}
  let me;
  try {
    me = await API.auth.me();
    localStorage.setItem("seaon_user", JSON.stringify(me));
  } catch (error) {
    Auth.clearSession();
    location.replace("/app/login.html");
    return;
  }
  if(!["super-admin","admin"].includes(me?.role)){location.replace("/app/index.html");return;}
  const page=document.querySelector("#adminPage");
  const toast=(m,type="success")=>{const x=document.createElement("div");x.className=`toast ${type}`;x.textContent=m;document.querySelector("#adminToast").appendChild(x);setTimeout(()=>x.remove(),3500)};
  const esc=v=>String(v??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[m]));
  const state={roles:[],permissions:[],users:[]};

  document.querySelector("#adminUser").textContent=me.full_name||me.username||me.email;
  if(me.role!=="super-admin") document.querySelector('#adminNav [data-section="users"]')?.classList.add("hidden");
  // Apply saved branding on the admin page too, not only the main ERP screen.
  API.branding.get().then(applyAdminBranding).catch(()=>{});
  function applyAdminBranding(b){
    const mark=document.querySelector(".brand-mark");
    if(mark){mark.textContent=b.logo_text||"S";mark.style.background=b.logo_color||"#2563eb";mark.style.borderRadius=b.logo_style==="circle"?"50%":b.logo_style==="square"?"4px":"12px";}
    const title=document.querySelector(".brand strong");if(title)title.textContent=b.company_name||"SEAON ERP";
    const tagline=document.querySelector(".brand small");if(tagline)tagline.textContent=b.tagline||"Manufacturing & Stock";
  }
  document.querySelectorAll("#adminNav [data-section]").forEach(b=>b.onclick=()=>{document.querySelectorAll("#adminNav .nav-item").forEach(x=>x.classList.remove("active"));b.classList.add("active");load(b.dataset.section)});

  async function load(section){
    page.innerHTML=`<div class="card"><div class="empty">Loading...</div></div>`;
    try{
      if(section==="overview")return overview();
      if(section==="users"){state.users=await adminAPI.users();state.roles=await adminAPI.roles();return users();}
      if(section==="roles"){[state.roles,state.permissions]=await Promise.all([adminAPI.roles(),adminAPI.permissions()]);return roles();}
      if(section==="branding")return branding(await adminAPI.branding());
      if(section==="notifications"){[state.roles, state.permissions] = await Promise.all([adminAPI.roles(), adminAPI.permissions()]);return notificationSettings(await adminAPI.notificationRules());}
      if(section==="stock")return stock(await adminAPI.stock());
      if(section==="audit")return audit(await adminAPI.audit());
    }catch(e){page.innerHTML=`<div class="card"><div class="error-box">${esc(e.message)}</div></div>`}
  }

  async function overview(){
    const [d, auditRows, stockRows] = await Promise.all([
      adminAPI.summary(),
      adminAPI.audit().catch(() => []),
      adminAPI.stock().catch(() => [])
    ]);
    const audit = Array.isArray(auditRows) ? auditRows : (auditRows.results || []);
    const stock = Array.isArray(stockRows) ? stockRows : (stockRows.results || []);
    const active = Number(d.active_users || 0);
    const totalUsers = Number(d.users || 0);
    const activeRate = totalUsers ? Math.round(active / totalUsers * 100) : 0;
    const recent = audit.slice(0, 5);
    const recentMarkup = recent.length ? recent.map((item, index) => `
      <div class="admin-activity-item">
        <span class="admin-activity-dot ${index===0?'is-new':''}"></span>
        <div class="admin-activity-copy"><strong>${esc(item.action || item.module || 'System activity')}</strong><span>${esc(item.description || `${item.module || 'Administration'} activity`)}</span><small>${item.created_at ? new Date(item.created_at).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}) : 'Date unavailable'} · ${esc(item.user || 'System')}</small></div>
      </div>`).join('') : '<div class="admin-empty-state"><span>✓</span><strong>All quiet for now</strong><small>New administrative activity will appear here.</small></div>';
    const stockCount = Number(d.stock_rows ?? stock.length ?? 0);
    page.innerHTML = `
      <section class="admin-overview-hero">
        <div class="admin-hero-copy"><div class="admin-eyebrow"><span class="admin-live-dot"></span> CONTROL CENTRE <span class="admin-eyebrow-line"></span> ${new Date().toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</div>
          <h2>Good to see you, ${esc((me.full_name || me.username || 'Administrator').split(' ')[0])}<span class="admin-wave">✦</span></h2>
          <p>Your SEAON workspace at a glance. Manage people, protect access and keep the system running smoothly.</p>
          <div class="admin-hero-actions"><button class="btn primary" data-go="users">＋ Manage users</button><button class="btn admin-ghost-btn" data-go="roles">Review permissions&nbsp; ↗</button></div>
        </div>
        <div class="admin-hero-art" aria-hidden="true"><div class="admin-orbit orbit-one"></div><div class="admin-orbit orbit-two"></div><div class="admin-orbit orbit-three"></div><div class="admin-shield">S<span>✓</span></div><i class="admin-art-spark spark-one">✦</i><i class="admin-art-spark spark-two">✧</i><i class="admin-art-spark spark-three">·</i></div>
        <div class="admin-hero-foot"><span>● SYSTEM OVERVIEW</span><span>Administration · Secure workspace</span></div>
      </section>

      <div class="admin-overview-section-head"><div><span class="admin-section-kicker">YOUR WORKSPACE</span><h2>Administration at a glance</h2><p>Key numbers to help you understand and manage your team.</p></div><span class="admin-updated-pill"><i></i> Live summary</span></div>
      <section class="admin-overview-kpis">
        ${adminMetric('users','♙','Team members',d.users,'Accounts registered in SEAON','users','blue')}
        ${adminMetric('active','●','Active users',d.active_users,`${activeRate}% of registered accounts active`,'users','green')}
        ${adminMetric('roles','⚿','Access roles',d.roles,'Role-based access groups','roles','violet')}
        ${adminMetric('audit','◷','Audit events',d.audit_events,'Recorded system activities','audit','amber')}
      </section>

      <section class="admin-overview-lower">
        <article class="admin-overview-panel admin-workflow-panel"><div class="admin-panel-heading"><div><span class="admin-section-kicker">GETTING STARTED</span><h3>A simple admin workflow</h3><p>Four steps to keep your workspace organised and secure.</p></div><span class="admin-panel-icon">✧</span></div>
          <div class="admin-workflow-steps">
            <button class="admin-workflow-step" data-go="users"><span class="admin-step-number">01</span><span class="admin-step-icon">♙</span><span class="admin-step-text"><strong>Create users</strong><small>Add your team to SEAON</small></span><b>↗</b></button>
            <div class="admin-step-connector"></div>
            <button class="admin-workflow-step" data-go="roles"><span class="admin-step-number">02</span><span class="admin-step-icon">⚿</span><span class="admin-step-text"><strong>Assign roles</strong><small>Give each person a role</small></span><b>↗</b></button>
            <div class="admin-step-connector"></div>
            <button class="admin-workflow-step" data-go="roles"><span class="admin-step-number">03</span><span class="admin-step-icon">◇</span><span class="admin-step-text"><strong>Set permissions</strong><small>Control what users can access</small></span><b>↗</b></button>
            <div class="admin-step-connector"></div>
            <button class="admin-workflow-step" data-go="audit"><span class="admin-step-number">04</span><span class="admin-step-icon">☷</span><span class="admin-step-text"><strong>Review activity</strong><small>Track important system changes</small></span><b>↗</b></button>
          </div>
        </article>
        <article class="admin-overview-panel admin-security-panel"><div class="admin-panel-heading"><div><span class="admin-section-kicker">ACCESS HEALTH</span><h3>Your team, protected</h3><p>A quick view of account activity and access structure.</p></div><span class="admin-panel-icon security-icon">♧</span></div>
          <div class="admin-security-score"><div class="admin-score-ring" style="--score:${activeRate}%"><div><strong>${activeRate}%</strong><small>ACTIVE</small></div></div><div><strong>${active} of ${totalUsers} accounts active</strong><p>Active account ratio across your workspace.</p><button class="admin-inline-link" data-go="users">View team members <span>→</span></button></div></div>
          <div class="admin-security-stats"><div><span>Defined roles</span><strong>${Number(d.roles||0).toLocaleString('en-IN')}</strong></div><div><span>Audit records</span><strong>${Number(d.audit_events||0).toLocaleString('en-IN')}</strong></div></div>
        </article>
      </section>

      <section class="admin-overview-bottom">
        <article class="admin-overview-panel admin-activity-panel"><div class="admin-panel-heading"><div><span class="admin-section-kicker">RECENT CHANGES</span><h3>Latest admin activity</h3><p>A quick audit trail of recent actions in your workspace.</p></div><button class="admin-text-button" data-go="audit">View audit log&nbsp; →</button></div><div class="admin-activity-list">${recentMarkup}</div></article>
        <article class="admin-overview-panel admin-stock-panel"><div class="admin-panel-heading"><div><span class="admin-section-kicker">DATA MANAGEMENT</span><h3>Imported stock records</h3><p>Spreadsheet records available for traceability.</p></div><span class="admin-stock-icon">▦</span></div><div class="admin-stock-total"><strong>${stockCount.toLocaleString('en-IN')}</strong><span>rows imported</span></div><div class="admin-stock-progress"><span></span></div><div class="admin-stock-note"><span>✓</span> Import history is available in your admin workspace.</div><button class="admin-stock-button" data-go="stock">Explore imported stock <b>↗</b></button></article>
      </section>
      <div class="admin-overview-footer"><span>SEAON ADMINISTRATION</span><span>People · Permissions · Accountability</span></div>`;

    page.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => {
      const target = button.dataset.go;
      document.querySelectorAll('#adminNav .nav-item').forEach(item => item.classList.toggle('active', item.dataset.section === target));
      load(target);
    }));
    page.querySelectorAll('[data-count]').forEach(node => {
      const target = Number(node.dataset.count || 0);
      const start = performance.now();
      const duration = 850;
      const tick = now => {
        const progress = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - progress, 3);
        node.textContent = Math.round(target * eased).toLocaleString('en-IN');
        if (progress < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }
  function adminMetric(icon, symbol, label, value, note, section, tone){
    return `<button class="admin-metric-card metric-${tone}" data-go="${section}"><span class="admin-metric-top"><span class="admin-metric-icon">${symbol}</span><span class="admin-metric-arrow">↗</span></span><span class="admin-metric-label">${label}</span><strong data-count="${Number(value||0)}">0</strong><small>${note}</small><span class="admin-metric-bottom"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span></button>`;
  }
  function k(label,v){return `<div class="kpi"><div class="label">${label}</div><strong>${Number(v||0).toLocaleString("en-IN")}</strong></div>`}


  async function branding(b){
    page.innerHTML=`<div class="section-head"><div><h2>Logo & Company Branding</h2><p class="muted">Use the fixed SEAON logo component and customize its initials, color and shape.</p></div></div>
      <div class="card"><form id="brandingForm" class="form-grid">
        ${f("Company name","company_name","text","SEAON",true)}${f("Tagline","tagline","text","Manufacturing & Stock")}
        ${f("Logo text (up to 5 characters)","logo_text","text","S",true)}
        <div class="field"><label>Logo background color</label><input name="logo_color" type="color" value="${esc(b.logo_color||"#2563eb")}" required></div>
        <div class="field"><label>Logo shape</label><select name="logo_style"><option value="rounded">Rounded square</option><option value="circle">Circle</option><option value="square">Square</option></select></div>
        <div class="field full"><div style="display:flex;align-items:center;gap:12px"><div id="logoPreview" class="brand-mark" style="background:${esc(b.logo_color||"#2563eb")};border-radius:${b.logo_style==="circle"?"50%":b.logo_style==="square"?"4px":"12px"}">${esc(b.logo_text||"S")}</div><div><strong id="brandPreviewName">${esc(b.company_name||"SEAON")}</strong><div id="brandPreviewTagline" class="muted">${esc(b.tagline||"")}</div></div></div></div>
        <div class="field full"><button class="btn primary" type="submit">Save Branding</button></div>
      </form></div>`;
    const form=page.querySelector("#brandingForm");form.elements.company_name.value=b.company_name||"SEAON";form.elements.tagline.value=b.tagline||"Manufacturing & Stock";form.elements.logo_text.value=b.logo_text||"S";form.elements.logo_style.value=b.logo_style||"rounded";
    const updatePreview=()=>{const text=form.elements.logo_text.value.trim().slice(0,5)||"S",color=form.elements.logo_color.value,shape=form.elements.logo_style.value;const mark=page.querySelector("#logoPreview");mark.textContent=text;mark.style.background=color;mark.style.borderRadius=shape==="circle"?"50%":shape==="square"?"4px":"12px";page.querySelector("#brandPreviewName").textContent=form.elements.company_name.value||"SEAON";page.querySelector("#brandPreviewTagline").textContent=form.elements.tagline.value||""};
    form.addEventListener("input",updatePreview);form.addEventListener("change",updatePreview);
    form.onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(form));d.logo_text=d.logo_text.trim().slice(0,5)||"S";try{await adminAPI.saveBranding(d);toast("Branding saved. The logo and company identity are now updated.");applyAdminBranding(await adminAPI.branding());load("branding")}catch(ex){toast(ex.message,"error")}};
  }


  async function notificationSettings(rules){
    const roleChoices=[...new Set(["office","factory", ...state.roles.map(role=>role.name)])];
    const sounds=[
      ["", "Use tone only"],
      ["/app/assets/notification-sounds/mixkit-guitar-notification-alert-2320.mp3", "Guitar alert"],
      ["/app/assets/notification-sounds/mixkit-doorbell-single-press-333.mp3", "Doorbell"],
      ["/app/assets/notification-sounds/mixkit-bell-notification-933.mp3", "Bell notification"],
      ["/app/assets/notification-sounds/universfield-system-notification-02-352442.mp3", "System notification"],
      ["/app/assets/notification-sounds/mixkit-correct-answer-tone-2870.mp3", "Correct answer"],
      ["/app/assets/notification-sounds/mixkit-positive-notification-951.mp3", "Positive notification"],
      ["/app/assets/notification-sounds/mixkit-atm-cash-machine-key-press-2841.mp3", "Key press"]
    ];
    const toneOptions=[ ["silent","Silent"],["soft","Soft"],["default","Normal"],["alert","Loud alert"],["urgent","Emergency / very loud"],["custom","Custom / preset audio"] ];
    page.innerHTML=`<div class="section-head"><div><h2>Notification settings</h2><p class="muted">Choose recipients, expiry time in seconds, sounds and priority behaviour for every event.</p></div></div>
      <div class="notification-settings-grid">${rules.map(r=>`<section class="card notification-rule-card" data-rule="${esc(r.event)}">
        <div class="notification-rule-heading"><div><span class="notification-event-icon">●</span><div><h3>${esc(r.label)}</h3><small>${esc(r.section)}</small></div></div><label class="notification-toggle"><input type="checkbox" data-enabled ${r.enabled?"checked":""}><span>Enabled</span></label></div>
        <div class="notification-rule-fields"><div class="notification-field"><label>Who receives it?</label><div class="notification-recipient-list">${roleChoices.map(role=>`<label><input type="checkbox" data-role="${esc(role)}" ${r.recipient_roles.includes(role)?"checked":""}> ${esc(role)}</label>`).join("")}</div></div>
        <div class="notification-field"><label>Notification lifetime</label><div class="notification-inline"><input type="number" min="0" max="31536000" data-duration value="${Number(r.duration_seconds ?? (r.duration_minutes||0)*60)}"><span>seconds · 0 = no expiry</span></div></div>
        <div class="notification-field"><label>Default tone</label><select data-tone>${toneOptions.map(([v,l])=>`<option value="${v}" ${(r.tone||"default")===v?"selected":""}>${l}</option>`).join("")}</select></div>
        <div class="notification-field"><label>Pre-stored sound</label><select data-preset>${sounds.map(([v,l])=>`<option value="${v}" ${(r.preset_sound||"")===v?"selected":""}>${l}</option>`).join("")}</select><button type="button" class="btn small" data-preview>Preview sound</button></div>
        <div class="notification-field"><label>Upload custom audio (max 5 MB)</label><input type="file" accept=".mp3,.wav,.ogg,.m4a,audio/*" data-audio><small class="muted" data-audio-status>${r.audio_file?"Custom audio is uploaded":"MP3, WAV, OGG or M4A"}</small></div>
        <div class="notification-priority-grid"><div><label>High priority</label><select data-high>${toneOptions.map(([v,l])=>`<option value="${v}" ${(r.high_priority_tone||"urgent")===v?"selected":""}>${l}</option>`).join("")}</select></div><div><label>Normal priority</label><select data-normal>${toneOptions.map(([v,l])=>`<option value="${v}" ${(r.normal_priority_tone||"default")===v?"selected":""}>${l}</option>`).join("")}</select></div><div><label>Low priority</label><label class="notification-low-toggle"><input type="checkbox" data-low-enabled ${r.low_priority_enabled!==false?"checked":""}> Send low-priority alerts</label><select data-low>${toneOptions.map(([v,l])=>`<option value="${v}" ${(r.low_priority_tone||"soft")===v?"selected":""}>${l}</option>`).join("")}</select></div></div>
      </div></section>`).join("")}</div><div class="notification-save-bar"><button class="btn primary" id="saveNotificationRules">Save Notification Settings</button></div>`;
    page.querySelectorAll("[data-preview]").forEach(button=>button.onclick=()=>{const url=button.closest("[data-rule]").querySelector("[data-preset]").value;if(!url){toast("Choose a pre-stored sound first.","error");return;}const audio=new Audio(url);audio.play().catch(()=>toast("Browser blocked audio preview. Click the button again.","error"));});
    page.querySelectorAll("[data-audio]").forEach(input=>input.onchange=async()=>{const file=input.files?.[0];if(!file)return;if(file.size>5*1024*1024){toast("Choose an audio file smaller than 5 MB.","error");input.value="";return;}const row=input.closest("[data-rule]");try{const result=await adminAPI.uploadNotificationAudio(row.dataset.rule,file);row.querySelector("[data-audio-status]").textContent="Custom audio uploaded successfully";toast("Notification audio uploaded.");}catch(e){toast(e.message,"error");input.value="";}});
    page.querySelector("#saveNotificationRules").onclick=async()=>{const data=[...page.querySelectorAll("[data-rule]")].map(row=>({event:row.dataset.rule,recipient_roles:[...row.querySelectorAll("[data-role]:checked")].map(x=>x.dataset.role),duration_seconds:Number(row.querySelector("[data-duration]").value||0),tone:row.querySelector("[data-tone]").value,preset_sound:row.querySelector("[data-preset]").value,high_priority_tone:row.querySelector("[data-high]").value,normal_priority_tone:row.querySelector("[data-normal]").value,low_priority_tone:row.querySelector("[data-low]").value,low_priority_enabled:row.querySelector("[data-low-enabled]").checked,enabled:row.querySelector("[data-enabled]").checked}));try{await adminAPI.saveNotificationRules(data);toast("Notification settings saved.");load("notifications");}catch(e){toast(e.message,"error")}};
  }

  function users(){
    const roleOptions = user => state.roles.map(role => `
      <option value="${esc(role.name)}" ${role.name===user.role?"selected":""}>
        ${esc(role.name)}
      </option>
    `).join("");

    const totalUsers = state.users.length;
    const activeUsers = state.users.filter(user => user.is_active).length;
    const inactiveUsers = totalUsers - activeUsers;
    const roleCount = new Set(state.users.map(user => user.role).filter(Boolean)).size;
    const initials = value => String(value || "U").trim().split(/\s+/).slice(0,2).map(part=>part[0]||"").join("").toUpperCase() || "U";
    const roleFilterOptions = [...new Set(state.users.map(user=>user.role).filter(Boolean))].sort((a,b)=>a.localeCompare(b));

    page.innerHTML=`
      <section class="admin-users-hero">
        <div class="admin-users-hero-copy">
          <span class="admin-users-eyebrow"><i></i> TEAM & ACCESS MANAGEMENT</span>
          <h2>People make <span>SEAON</span> work.</h2>
          <p>Create team accounts, assign the right role and keep access organised from one place.</p>
          <div class="admin-users-hero-meta"><span>♙ ${totalUsers} team ${totalUsers===1?"member":"members"}</span><span>⌁ Role-based access</span><span>◉ Secure workspace</span></div>
        </div>
        <div class="admin-users-hero-art" aria-hidden="true"><div class="admin-users-orbit orbit-a"></div><div class="admin-users-orbit orbit-b"></div><div class="admin-users-art-core">S</div><span class="admin-users-art-chip chip-one">ACCESS</span><span class="admin-users-art-chip chip-two">TEAM</span><span class="admin-users-art-chip chip-three">✓</span></div>
      </section>

      <section class="admin-users-stats" aria-label="User summary">
        <article class="admin-user-stat stat-total"><span class="admin-user-stat-icon">♙</span><div><small>Total members</small><strong>${totalUsers}</strong><em>Accounts in your workspace</em></div></article>
        <article class="admin-user-stat stat-active"><span class="admin-user-stat-icon">✓</span><div><small>Active accounts</small><strong>${activeUsers}</strong><em>${totalUsers?Math.round(activeUsers/totalUsers*100):0}% of all members</em></div><span class="admin-stat-glow"></span></article>
        <article class="admin-user-stat stat-inactive"><span class="admin-user-stat-icon">Ⅱ</span><div><small>Inactive accounts</small><strong>${inactiveUsers}</strong><em>Currently deactivated</em></div></article>
        <article class="admin-user-stat stat-roles"><span class="admin-user-stat-icon">◇</span><div><small>Roles in use</small><strong>${roleCount}</strong><em>Distinct assigned roles</em></div></article>
      </section>

      <section class="admin-user-create-card">
        <div class="admin-user-card-heading"><div class="admin-user-heading-icon">＋</div><div><span class="admin-section-kicker">GROW YOUR TEAM</span><h3>Create a team member</h3><p>Add an account and choose the access level it needs.</p></div><span class="admin-secure-label">⌑ Secure account setup</span></div>
        <form id="userForm" class="admin-user-create-form">
          <div class="field"><label for="adminUserFullName">Full name</label><input id="adminUserFullName" name="full_name" type="text" placeholder="e.g. Rahul Sharma" autocomplete="name" required></div>
          <div class="field"><label for="adminUserUsername">Username</label><input id="adminUserUsername" name="username" type="text" placeholder="Choose a username" autocomplete="username" required></div>
          <div class="field admin-password-field"><label for="adminUserPassword">Temporary password</label><div class="admin-password-wrap"><input id="adminUserPassword" name="password" type="password" placeholder="At least 6 characters" minlength="6" autocomplete="new-password" required><button type="button" class="admin-password-toggle" aria-label="Show password" aria-pressed="false">Show</button></div><small>Share the temporary password securely with the new team member.</small></div>
          <div class="field"><label for="newUserRole">Assign role</label><select id="newUserRole" name="role" required>${state.roles.filter(r=>me.role==="super-admin" || r.name!=="super-admin").map(r=>`<option value="${esc(r.name)}">${esc(r.name)}</option>`).join("")}</select><small>Role determines which areas they can access.</small></div>
          <div class="admin-user-form-footer"><span><i></i> Account changes are saved to SEAON securely.</span><button class="btn primary admin-create-user-btn" type="submit"><span>＋</span> Create user <b>→</b></button></div>
        </form>
      </section>

      <section class="admin-user-directory-card">
        <div class="admin-user-directory-head"><div><span class="admin-section-kicker">WORKSPACE DIRECTORY</span><h3>Your team</h3><p>Manage roles and account status. Changes take effect according to the user's next request or login.</p></div><span class="admin-user-directory-count">${totalUsers} ${totalUsers===1?"member":"members"}</span></div>
        <div class="admin-user-toolbar"><label class="admin-user-search"><span>⌕</span><input id="adminUserSearch" type="search" placeholder="Search by name or username..." aria-label="Search users"><kbd>⌘ K</kbd></label><label class="admin-user-filter"><span>Role</span><select id="adminUserRoleFilter"><option value="">All roles</option>${roleFilterOptions.map(role=>`<option value="${esc(role)}">${esc(role)}</option>`).join("")}</select></label><label class="admin-user-filter"><span>Status</span><select id="adminUserStatusFilter"><option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label><button type="button" class="admin-user-reset" id="adminUserReset">Reset</button></div>
        <div class="admin-user-table-wrap"><table class="data-table admin-users-table admin-users-modern-table"><thead><tr><th>TEAM MEMBER</th><th>USERNAME</th><th>ASSIGNED ROLE</th><th>ACCOUNT STATUS</th><th>MANAGE</th></tr></thead><tbody id="adminUsersBody">
          ${state.users.map(user=>`
            <tr data-user-row data-name="${esc((user.full_name||"").toLowerCase())}" data-username="${esc((user.username||user.email||"").toLowerCase())}" data-role="${esc(user.role||"")}" data-status="${user.is_active?"active":"inactive"}">
              <td><div class="admin-user-identity"><span class="admin-user-avatar">${esc(initials(user.full_name||user.username))}</span><span><strong>${esc(user.full_name||"Unnamed user")}</strong><small>${String(user.id)===String(me.id)?"You · Signed in account":"SEAON team member"}</small></span></div></td>
              <td><span class="admin-user-username">${esc(user.username||user.email||"—")}</span></td>
              <td><select class="admin-role-select admin-user-role-select" data-role-user="${esc(user.id)}" aria-label="Role for ${esc(user.full_name||user.username)}" ${user.role==="super-admin" && me.role!=="super-admin"?"disabled":""}>${roleOptions(user)}</select></td>
              <td>${user.is_active?'<span class="admin-user-status is-active"><i></i> Active</span>':'<span class="admin-user-status is-inactive"><i></i> Inactive</span>'}</td>
              <td><div class="admin-user-row-actions"><button class="btn small primary" data-save-role="${esc(user.id)}" ${user.role==="super-admin" && me.role!=="super-admin"?"disabled":""}>Save role</button>${String(user.id)===String(me.id)?'<span class="admin-you-label">Your account</span>':`<button class="btn small admin-user-state-btn" data-user="${esc(user.id)}" data-active="${user.is_active}">${user.is_active?"Deactivate":"Activate"}</button><button class="btn small danger" data-delete-user="${esc(user.id)}">Delete</button>`}</div></td>
            </tr>`).join("")}
        </tbody></table><div class="admin-user-no-results" id="adminUserNoResults" hidden><span>⌕</span><strong>No matching team members</strong><small>Try another name, role or account status.</small></div></div>
        <div class="admin-user-table-foot"><span id="adminUserResultCount">Showing ${totalUsers} of ${totalUsers} members</span><span>🔒 Role changes are protected by your admin permissions.</span></div>
      </section>`;

    const form=page.querySelector("#userForm");
    form.onsubmit=async event=>{
      event.preventDefault();
      const submit=form.querySelector("[type=submit]");
      const data=Object.fromEntries(new FormData(form));
      submit.disabled=true;submit.classList.add("is-loading");
      try { await adminAPI.createUser(data); toast("User created and role assigned."); await load("users"); }
      catch(error){ toast(error.message,"error");submit.disabled=false;submit.classList.remove("is-loading"); }
    };

    const passwordInput=page.querySelector("#adminUserPassword");
    page.querySelector(".admin-password-toggle").onclick=event=>{const button=event.currentTarget;const visible=passwordInput.type==="password";passwordInput.type=visible?"text":"password";button.textContent=visible?"Hide":"Show";button.setAttribute("aria-label",visible?"Hide password":"Show password");button.setAttribute("aria-pressed",String(visible));};

    const search=page.querySelector("#adminUserSearch"),roleFilter=page.querySelector("#adminUserRoleFilter"),statusFilter=page.querySelector("#adminUserStatusFilter");
    const applyUserFilters=()=>{
      const term=search.value.trim().toLowerCase();let visible=0;
      page.querySelectorAll("[data-user-row]").forEach(row=>{const matchesText=!term||row.dataset.name.includes(term)||row.dataset.username.includes(term);const matchesRole=!roleFilter.value||row.dataset.role===roleFilter.value;const matchesStatus=!statusFilter.value||row.dataset.status===statusFilter.value;const show=matchesText&&matchesRole&&matchesStatus;row.hidden=!show;if(show)visible++;});
      page.querySelector("#adminUserResultCount").textContent=`Showing ${visible} of ${totalUsers} ${totalUsers===1?"member":"members"}`;
      page.querySelector("#adminUserNoResults").hidden=visible!==0;
    };
    [search,roleFilter,statusFilter].forEach(control=>control.addEventListener("input",applyUserFilters));
    page.querySelector("#adminUserReset").onclick=()=>{search.value="";roleFilter.value="";statusFilter.value="";applyUserFilters();search.focus();};

    page.querySelectorAll("[data-save-role]").forEach(button=>button.onclick=async()=>{
      const userId=button.dataset.saveRole;const select=page.querySelector(`[data-role-user="${CSS.escape(userId)}"]`);if(!select)return;
      button.disabled=true;button.textContent="Saving…";
      try {await adminAPI.updateUser(userId,{role:select.value});toast("User role updated. New permissions will be loaded from the database on the user's next request/login.");await load("users");}
      catch(error){toast(error.message,"error");button.disabled=false;button.textContent="Save role";}
    });
    page.querySelectorAll("[data-user]").forEach(button=>button.onclick=async()=>{
      const deactivate=button.dataset.active==="true";
      if(deactivate&&!confirm("Deactivate this account? The user will no longer be able to access SEAON."))return;
      button.disabled=true;
      try {await adminAPI.updateUser(button.dataset.user,{is_active:!deactivate});toast(deactivate?"User account deactivated.":"User account activated.");await load("users");}
      catch(error){toast(error.message,"error");button.disabled=false;}
    });
    page.querySelectorAll("[data-delete-user]").forEach(button=>button.onclick=async()=>{
      if(!confirm("Permanently delete this user account? This cannot be undone."))return;
      button.disabled=true;
      try {await adminAPI.deleteUser(button.dataset.deleteUser);toast("User permanently deleted.");await load("users");}
      catch(error){toast(error.message,"error");button.disabled=false;}
    });
  }

  function groupPermissions() {
    const groups = new Map();

    (state.permissions || []).forEach(permission => {
      const rawModule = String(
        permission.module || String(permission.code || "").split(".")[0] || "Other"
      ).trim();
      // Merge legacy labels such as "Delivery_Challan" with their modern
      // labels ("Delivery Challan") so permissions appear under one heading.
      const moduleName = rawModule.replace(/_/g, " ").replace(/\s+/g, " ").trim();

      if (!groups.has(moduleName)) groups.set(moduleName, []);
      groups.get(moduleName).push(permission);
    });

    return [...groups.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([moduleName, permissions]) => ({
        moduleName,
        permissions: permissions.sort((a, b) =>
          String(a.label).localeCompare(String(b.label))
        )
      }));
  }

  function permissionDropdowns(selected = [], readOnly = false) {
    const selectedSet = new Set(selected || []);
    const groups = groupPermissions();

    if (!groups.length) {
      return `<div class="role-permission-empty">No permissions are available from the backend catalogue.</div>`;
    }

    return `
      <div class="role-permission-dropdowns ${readOnly ? "is-readonly" : ""}">
        ${groups.map((group, index) => {
          const selectedCount = group.permissions.filter(item =>
            selectedSet.has(item.code)
          ).length;

          return `
            <details class="role-permission-dropdown">
              <summary>
                <span class="role-permission-module">${esc(group.moduleName)}</span>
                <span class="role-permission-count" data-permission-count>
                  ${selectedCount} selected
                </span>
                <span class="role-permission-chevron" aria-hidden="true">⌄</span>
              </summary>

              <div class="role-permission-options">
                ${group.permissions.map(permission => `
                  <label class="role-permission-option">
                    <input
                      type="checkbox"
                      name="permission"
                      value="${esc(permission.code)}"
                      ${selectedSet.has(permission.code) ? "checked" : ""}
                      ${readOnly ? "disabled" : ""}
                    >
                    <span>
                      <strong>${esc(permission.label)}</strong>
                      <small>${esc(permission.code)}</small>
                    </span>
                  </label>
                `).join("")}
              </div>
            </details>
          `;
        }).join("")}
      </div>
    `;
  }

  function bindPermissionDropdowns(container) {
    container.querySelectorAll(".role-permission-dropdown").forEach(details => {
      const updateCount = () => {
        const count = details.querySelectorAll(
          'input[name="permission"]:checked'
        ).length;
        const badge = details.querySelector("[data-permission-count]");
        if (badge) badge.textContent = `${count} selected`;
      };

      details.querySelectorAll('input[name="permission"]').forEach(input => {
        input.addEventListener("change", updateCount);
      });

      updateCount();
    });
  }

  function checkedPermissionCodes(form) {
    return [...form.querySelectorAll(
      'input[name="permission"]:checked'
    )].map(input => input.value);
  }

  function roles() {
    const systemRoleCount = state.roles.filter(role => role.is_system).length;
    const customRoleCount = state.roles.length - systemRoleCount;
    const permissionCount = state.permissions.length;
    page.innerHTML = `
      <section class="admin-roles-hero">
        <div class="admin-roles-hero-copy">
          <span class="admin-roles-eyebrow">ACCESS CONTROL CENTER</span>
          <h2>Roles &amp; Permissions</h2>
          <p>Build clear access boundaries for every team. Give people the tools they need — and nothing they don't.</p>
          <div class="admin-roles-hero-actions">
            <a href="#roleForm" class="admin-roles-hero-link">＋ Create a role</a>
            <span><i></i> Permission changes are managed centrally</span>
          </div>
        </div>
        <div class="admin-roles-hero-art" aria-hidden="true">
          <div class="admin-roles-orbit orbit-one"></div><div class="admin-roles-orbit orbit-two"></div>
          <div class="admin-roles-shield">◇<small>ACCESS</small></div>
          <span class="admin-roles-float float-one">✓ Secure</span><span class="admin-roles-float float-two">Role based</span>
        </div>
      </section>

      <section class="admin-roles-overview" aria-label="Role overview">
        <article class="admin-roles-stat"><span class="admin-roles-stat-icon blue">◇</span><div><small>Total roles</small><strong>${state.roles.length}</strong><em>Available access profiles</em></div></article>
        <article class="admin-roles-stat"><span class="admin-roles-stat-icon violet">▦</span><div><small>System roles</small><strong>${systemRoleCount}</strong><em>Built-in access profiles</em></div></article>
        <article class="admin-roles-stat"><span class="admin-roles-stat-icon teal">✦</span><div><small>Custom roles</small><strong>${customRoleCount}</strong><em>Created for your workflow</em></div></article>
        <article class="admin-roles-stat"><span class="admin-roles-stat-icon amber">☷</span><div><small>Available permissions</small><strong>${permissionCount}</strong><em>Individual access controls</em></div></article>
      </section>

      <div class="section-head admin-roles-section-head">
        <div>
          <h2>Design a role</h2>
          <p class="muted">Start with a clear name, then select the exact permissions this role should have.</p>
        </div>
      </div>

      <div class="card role-create-card">
        <div class="role-form-heading">
          <div><span class="admin-roles-section-kicker">ROLE BUILDER</span><h3>Create a new role</h3><p class="muted">Choose a name and responsibility, then open a category to select permissions.</p></div>
          <span class="admin-roles-step-chip">01&nbsp; / &nbsp;BUILD ACCESS</span>
        </div>

        <form id="roleForm">
          <div class="role-create-fields">
            <div class="field">
              <label for="newRoleName">Role name</label>
              <input id="newRoleName" name="name" maxlength="30"
                     placeholder="e.g. Quality Manager" required>
              <small class="muted">Maximum 30 characters.</small>
            </div>

            <div class="field">
              <label for="newRoleDescription">Description</label>
              <input id="newRoleDescription" name="description"
                     maxlength="255" placeholder="What this role does">
            </div>
          </div>

          <div class="field role-permissions-field">
            <div class="role-permissions-heading">
              <div>
                <label>Choose permissions</label>
                <small class="muted">Open a module and tick only the actions this role should be allowed to perform.</small>
              </div>
              <div class="admin-roles-permission-tools"><button type="button" class="admin-roles-text-btn" data-expand-permissions="create">Expand all</button><button type="button" class="admin-roles-text-btn" data-collapse-permissions="create">Collapse all</button><span class="role-total-selected" id="newRolePermissionTotal">0 selected</span></div>
            </div>
            ${permissionDropdowns([])}
          </div>

          <div class="role-create-footer">
            <button class="btn primary" type="submit">Create Role</button>
          </div>
        </form>
      </div>

      <div class="card admin-table-card role-list-card">
        <div class="role-list-heading">
          <div>
            <h3>Existing Roles</h3>
            <p class="muted">Review permissions and edit custom or system roles.</p>
          </div>
          <span class="admin-roles-list-total">${state.roles.length} <small>roles configured</small></span>
        </div>
        <div class="admin-roles-list-toolbar">
          <label class="admin-roles-search"><span>⌕</span><input id="adminRoleSearch" type="search" placeholder="Search role or description..." aria-label="Search roles"></label>
          <label class="admin-roles-filter"><span>Role type</span><select id="adminRoleTypeFilter"><option value="">All roles</option><option value="system">System roles</option><option value="custom">Custom roles</option></select></label>
          <button type="button" class="admin-roles-reset" id="adminRoleReset">Reset filters</button>
        </div>

        <div class="table-wrap">
          <table class="data-table admin-roles-table">
            <thead>
              <tr>
                <th>Role</th>
                <th>Description</th>
                <th>Permission dropdown</th>
                <th>Type</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${state.roles.map(role => {
                const rolePermissions = role.permissions || [];
                const permissionNames = rolePermissions.map(code => {
                  const match = state.permissions.find(item => item.code === code);
                  return match ? match.label : code;
                });

                return `
                  <tr data-admin-role-row data-role-name="${esc(String(role.name||"").toLowerCase())}" data-role-description="${esc(String(role.description||"").toLowerCase())}" data-role-type="${role.is_system ? "system" : "custom"}">
                    <td><div class="admin-role-name-cell"><span class="admin-role-avatar">${esc(String(role.name||"R").slice(0,1).toUpperCase())}</span><strong>${esc(role.name)}</strong></div></td>
                    <td>${esc(role.description || "—")}</td>
                    <td>
                      <details class="role-row-permissions">
                        <summary>
                          <span>${rolePermissions.length} permissions</span>
                          <span aria-hidden="true">⌄</span>
                        </summary>
                        <div class="role-row-permission-list">
                          ${permissionNames.length
                            ? permissionNames.map(name => `<span>${esc(name)}</span>`).join("")
                            : `<span class="muted">No permissions assigned</span>`
                          }
                        </div>
                      </details>
                    </td>
                    <td>
                      ${role.is_system
                        ? '<span class="badge neutral">System</span>'
                        : '<span class="badge blue">Custom</span>'
                      }
                    </td>
                    <td>
                      ${role.name === "super-admin"
                        ? "—"
                        : `<button class="btn small" data-edit-role="${role.id}">Edit</button>`
                      }
                    </td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
          <div class="admin-roles-empty" id="adminRolesEmpty" hidden><span>⌕</span><strong>No roles found</strong><small>Try a different search or reset the role filter.</small></div>
        </div>
      </div>
    `;

    const roleForm = page.querySelector("#roleForm");
    bindPermissionDropdowns(roleForm);

    page.querySelector('[data-expand-permissions="create"]')?.addEventListener("click", () => roleForm.querySelectorAll(".role-permission-dropdown").forEach(item => item.open = true));
    page.querySelector('[data-collapse-permissions="create"]')?.addEventListener("click", () => roleForm.querySelectorAll(".role-permission-dropdown").forEach(item => item.open = false));

    const roleSearch = page.querySelector("#adminRoleSearch");
    const roleTypeFilter = page.querySelector("#adminRoleTypeFilter");
    const applyRoleFilters = () => {
      const term = String(roleSearch?.value || "").trim().toLowerCase();
      const type = roleTypeFilter?.value || "";
      let visible = 0;
      page.querySelectorAll("[data-admin-role-row]").forEach(row => {
        const matchesText = !term || row.dataset.roleName.includes(term) || row.dataset.roleDescription.includes(term);
        const matchesType = !type || row.dataset.roleType === type;
        row.hidden = !(matchesText && matchesType);
        if (!row.hidden) visible++;
      });
      const empty = page.querySelector("#adminRolesEmpty");
      if (empty) empty.hidden = visible !== 0;
    };
    roleSearch?.addEventListener("input", applyRoleFilters);
    roleTypeFilter?.addEventListener("change", applyRoleFilters);
    page.querySelector("#adminRoleReset")?.addEventListener("click", () => { roleSearch.value = ""; roleTypeFilter.value = ""; applyRoleFilters(); roleSearch.focus(); });

    const updateCreateTotal = () => {
      const total = checkedPermissionCodes(roleForm).length;
      const target = roleForm.querySelector("#newRolePermissionTotal");
      if (target) target.textContent = `${total} selected`;
    };

    roleForm.addEventListener("change", event => {
      if (event.target.matches('input[name="permission"]')) {
        updateCreateTotal();
      }
    });

    roleForm.onsubmit = async event => {
      event.preventDefault();

      const data = Object.fromEntries(new FormData(event.target));
      data.name = String(data.name || "").trim();
      data.description = String(data.description || "").trim();
      data.permissions = checkedPermissionCodes(event.target);

      if (!data.name) {
        toast("Enter a role name.", "error");
        return;
      }

      if (data.name.length > 30) {
        toast("Role name must be 30 characters or fewer.", "error");
        return;
      }

      const submitButton = roleForm.querySelector('button[type="submit"]');
      submitButton.disabled = true;
      submitButton.textContent = "Creating...";

      try {
        await adminAPI.createRole(data);
        toast("Role created and permissions saved.");
        await load("roles");
      } catch (error) {
        toast(error.message, "error");
        submitButton.disabled = false;
        submitButton.textContent = "Create Role";
      }
    };

    page.querySelectorAll("[data-edit-role]").forEach(button => {
      button.onclick = () => {
        const role = state.roles.find(
          item => String(item.id) === button.dataset.editRole
        );
        if (!role) return;

        const backdrop = document.createElement("div");
        backdrop.className = "modal-backdrop show";

        backdrop.innerHTML = `
          <div class="modal role-edit-modal role-edit-dropdown-modal">
            <div class="modal-head">
              <div>
                <h2>Edit Role: ${esc(role.name)}</h2>
                <p class="muted">Changes are saved to the backend and apply to users assigned this role.</p>
              </div>
              <button class="close" type="button" data-close aria-label="Close">×</button>
            </div>

            <form id="editRoleForm">
              <div class="field">
                <label for="editRoleDescription">Description</label>
                <input id="editRoleDescription" name="description"
                       maxlength="255" value="${esc(role.description || "")}">
              </div>

              <div class="field role-permissions-field">
                <div class="role-permissions-heading">
                  <div>
                    <label>Permissions</label>
                    <small class="muted">Expand categories to add or remove permissions.</small>
                  </div>
                  <span class="role-total-selected" id="editRolePermissionTotal">
                    ${(role.permissions || []).length} selected
                  </span>
                </div>
                ${permissionDropdowns(role.permissions || [])}
              </div>

              <div class="role-edit-actions">
                <button type="button" class="btn" data-close>Cancel</button>
                <button class="btn primary" type="submit">Save Changes</button>
              </div>
            </form>
          </div>
        `;

        document.body.appendChild(backdrop);

        const editForm = backdrop.querySelector("#editRoleForm");
        bindPermissionDropdowns(editForm);

        const updateEditTotal = () => {
          const target = editForm.querySelector("#editRolePermissionTotal");
          if (target) {
            target.textContent = `${checkedPermissionCodes(editForm).length} selected`;
          }
        };

        editForm.addEventListener("change", event => {
          if (event.target.matches('input[name="permission"]')) {
            updateEditTotal();
          }
        });

        const closeEdit = () => backdrop.remove();

        backdrop.addEventListener("click", event => {
          if (
            event.target === backdrop ||
            event.target.closest("[data-close]")
          ) {
            closeEdit();
          }
        });

        editForm.onsubmit = async event => {
          event.preventDefault();

          const data = Object.fromEntries(new FormData(editForm));
          data.description = String(data.description || "").trim();
          data.permissions = checkedPermissionCodes(editForm);

          const saveButton = editForm.querySelector('button[type="submit"]');
          saveButton.disabled = true;
          saveButton.textContent = "Saving...";

          try {
            await adminAPI.updateRole(role.id, data);
            closeEdit();
            toast("Role and permissions updated successfully.");
            await load("roles");
          } catch (error) {
            toast(error.message, "error");
            saveButton.disabled = false;
            saveButton.textContent = "Save Changes";
          }
        };
      };
    });
  }

  function stock(rows){
    page.innerHTML=`<div class="section-head"><div><h2>Imported Stock</h2><p class="muted">This is the raw spreadsheet data kept for traceability.</p></div><button class="btn primary" id="reimport">Re-import Excel</button></div>
    <div class="filters"><input id="stockSearch" placeholder="Search item"></div>
    <div class="card"><div class="table-wrap"><table class="data-table"><thead><tr><th>Category</th><th>Item</th><th>Size</th><th>Colour</th><th>Available</th><th>Minimum</th><th>Source</th></tr></thead><tbody id="stockRows"></tbody></table></div></div>`;
    const draw=()=>{const q=(document.querySelector("#stockSearch").value||"").toLowerCase();const r=rows.filter(x=>`${x.item_name} ${x.category} ${x.source_file}`.toLowerCase().includes(q));document.querySelector("#stockRows").innerHTML=r.map(x=>`<tr><td>${esc(x.category)}</td><td>${esc(x.item_name)}</td><td>${esc(x.size)}</td><td>${esc(x.color)}</td><td>${x.available_stock??"-"} ${esc(x.unit)}</td><td>${x.minimum_stock??"-"}</td><td>${esc(x.source_file)} / ${esc(x.source_sheet)} / row ${x.source_row||"-"}</td></tr>`).join("")||`<tr><td colspan="7">${empty()}</td></tr>`};
    document.querySelector("#stockSearch").oninput=draw;draw();
    document.querySelector("#reimport").onclick=async()=>{try{await adminAPI.reimport();toast("Excel data imported.");load("stock")}catch(e){toast(e.message,"error")}};
  }

  function audit(rows){
    page.innerHTML=`<div class="section-head"><div><h2>Audit Log</h2><p class="muted">Who changed what and when.</p></div></div><div class="card"><div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>User</th><th>Module</th><th>Action</th><th>Description</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${new Date(x.created_at).toLocaleString("en-IN")}</td><td>${esc(x.user)}</td><td>${esc(x.module)}</td><td>${esc(x.action)}</td><td>${esc(x.description)}</td></tr>`).join("")||`<tr><td colspan="5">${empty()}</td></tr>`}</tbody></table></div></div>`;
  }

  const f=(label,name,type,placeholder,required=false)=>`<div class="field"><label>${label}</label><input name="${name}" type="${type}" placeholder="${placeholder}" ${required?"required":""}></div>`;
  const empty=()=>`<div class="empty">No records.</div>`;
  const adminAPI={
    summary:()=>API.request("/admin/summary/"),users:()=>API.request("/admin/users/"),
    createUser:d=>API.request("/admin/users/",{method:"POST",body:JSON.stringify(d)}),
    updateUser:(id,d)=>API.request(`/admin/users/${id}/`,{method:"PATCH",body:JSON.stringify(d)}),
    deleteUser:id=>API.request(`/admin/users/${id}/`,{method:"DELETE"}),
    roles:()=>API.request("/admin/roles/"),permissions:()=>API.request("/admin/permissions/"),
    createRole:d=>API.request("/admin/roles/",{method:"POST",body:JSON.stringify(d)}),
    updateRole:(id,d)=>API.request(`/admin/roles/${id}/`,{method:"PATCH",body:JSON.stringify(d)}),
    stock:()=>API.request("/admin/stock/"),audit:()=>API.request("/admin/audit/"),
    reimport:()=>API.request("/admin/reimport/",{method:"POST"}),
    notificationRules:()=>API.request("/admin/notification-rules/"),
    saveNotificationRules:rules=>API.request("/admin/notification-rules/",{method:"PATCH",body:JSON.stringify({rules})}),
    uploadNotificationAudio:(event,file)=>API.upload("/admin/notification-audio/",file,{event}),
    branding:()=>API.branding.get(),
    saveBranding:d=>API.branding.save(d)
  };
  document.querySelector("#adminLogout").onclick=()=>Auth.logout();
  load("overview");
});
