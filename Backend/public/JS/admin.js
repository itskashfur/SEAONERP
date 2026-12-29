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
    if(mark){mark.style.background=b.logo_color||"#2563eb";mark.style.borderRadius=b.logo_style==="circle"?"50%":b.logo_style==="square"?"4px":"12px";if(b.logo_image){mark.innerHTML=`<img src="${esc(b.logo_image)}" alt="Company logo" style="width:100%;height:100%;object-fit:contain;border-radius:inherit">`;mark.style.padding="2px";}else{mark.textContent=b.logo_text||"S";mark.style.padding="";}}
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
      if(section==="stock")return stock(await adminAPI.stock());
      if(section==="audit")return audit(await adminAPI.audit());
      if(section==="notifications")return notificationSettings();
    }catch(e){page.innerHTML=`<div class="card"><div class="error-box">${esc(e.message)}</div></div>`}
  }

  async function overview(){
    const d=await adminAPI.summary();
    page.innerHTML=`<div class="admin-overview-experience">
      <section class="admin-welcome-hero"><div class="admin-welcome-copy"><span class="eyebrow">SEAON ERP · CONTROL CENTRE</span><h2>Good to see you. <em>Everything is in order.</em></h2><p>Your administration workspace gives you a clear view of access, people and system activity.</p><div class="admin-welcome-pills"><span>● System overview</span><span>Secure administration</span></div></div><div class="admin-welcome-art" aria-hidden="true"><span class="welcome-orbit orbit-one"></span><span class="welcome-orbit orbit-two"></span><span class="welcome-art-core">S</span><span class="welcome-art-chip chip-users">♙ Users</span><span class="welcome-art-chip chip-access">⌑ Access</span></div></section>
      <div class="admin-overview-kpis">${k("Users",d.users)}${k("Active Users",d.active_users)}${k("Roles",d.roles)}${k("Audit Events",d.audit_events)}</div>
      <div class="admin-overview-panels"><section class="card admin-workflow-card"><div class="admin-panel-heading"><div><span class="eyebrow">GETTING STARTED</span><h3>Simple admin workflow</h3><p class="muted">A clear path to keeping your ERP organised.</p></div><span class="admin-panel-icon">✦</span></div><div class="admin-workflow-steps"><div><b>01</b><span class="workflow-step-icon">♙</span><strong>Create users</strong><small>Set up team accounts</small></div><i>→</i><div><b>02</b><span class="workflow-step-icon">⌑</span><strong>Assign roles</strong><small>Choose responsibilities</small></div><i>→</i><div><b>03</b><span class="workflow-step-icon">✓</span><strong>Set permissions</strong><small>Control access safely</small></div><i>→</i><div><b>04</b><span class="workflow-step-icon">◷</span><strong>Review activity</strong><small>Track system changes</small></div></div></section>
      <section class="card admin-stock-overview-card"><span class="eyebrow">DATA FOUNDATION</span><h3>Imported stock</h3><strong class="admin-stock-overview-number">${Number(d.stock_rows||0).toLocaleString("en-IN")}</strong><p class="muted">Rows imported from the supplied Excel sheets.</p><div class="admin-stock-overview-foot"><span>Spreadsheet records</span><span class="stock-overview-check">✓ Traceable source data</span></div></section></div></div>`;
  }
  function k(label,v){return `<div class="kpi"><div class="label">${label}</div><strong>${Number(v||0).toLocaleString("en-IN")}</strong></div>`}


  async function branding(b){
    const nextNumber = Math.max(Number(b.dc_start_number || 1), Number(b.dc_last_used_number || 0) + 1);
    const logoMarkup = b.logo_image
      ? `<img src="${esc(b.logo_image)}" alt="Company logo" class="company-logo-preview-image">`
      : `<span id="logoPreviewMark" class="company-logo-fallback">${esc(b.logo_text||"S")}</span>`;
    page.innerHTML = `
      <div class="branding-hero">
        <div><span class="branding-eyebrow">COMPANY IDENTITY & DOCUMENT CONTROL</span><h2>Make every document unmistakably SEAON.</h2><p>Manage your company details, logo and delivery challan settings from one place.</p></div>
        <div class="branding-hero-mark">${logoMarkup}<span class="branding-live-dot"></span></div>
      </div>
      <form id="brandingForm" class="branding-settings-form">
        <section class="card branding-card">
          <div class="branding-card-head"><span class="branding-icon">✦</span><div><h3>Company identity</h3><p>Your official company details and visual identity.</p></div><span class="branding-step">01 / IDENTITY</span></div>
          <div class="branding-grid">
            <div class="field"><label>Company name</label><input name="company_name" maxlength="100" required></div>
            <div class="field"><label>GST No.</label><input name="gst_number" maxlength="32" placeholder="Enter GST registration number"></div>
            <div class="field full"><label>Company logo</label><label class="branding-upload" for="companyLogoInput"><input id="companyLogoInput" name="logo_image" type="file" accept=".png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml"><span class="branding-upload-icon">↥</span><strong>Choose a logo or drop it here</strong><small>PNG, JPG, WEBP or SVG · Maximum 5 MB</small><span id="brandingFileName" class="branding-file-name">${b.logo_image?"Current logo is uploaded":"No new file selected"}</span></label></div>
            <div class="field"><label>Logo initials / fallback text</label><input name="logo_text" maxlength="5" placeholder="S"></div>
            <div class="field"><label>Logo background colour</label><input name="logo_color" type="color"></div>
            <div class="field"><label>Logo shape</label><select name="logo_style"><option value="rounded">Rounded square</option><option value="circle">Circle</option><option value="square">Square</option></select></div>
            <div class="field"><label>Tagline</label><input name="tagline" maxlength="160" placeholder="The Intelligent Choice"></div>
          </div>
          <div class="branding-preview"><div id="brandingLiveLogo" class="branding-preview-logo">${logoMarkup}</div><div><small>LIVE BRAND PREVIEW</small><strong id="brandingLiveName">${esc(b.company_name||"SEAON")}</strong><span id="brandingLiveTagline">${esc(b.tagline||"The Intelligent Choice")}</span></div><span class="branding-preview-badge">Preview</span></div>
        </section>

        <section class="card branding-card">
          <div class="branding-card-head"><span class="branding-icon">⌖</span><div><h3>Company locations</h3><p>These addresses are printed on your delivery challans.</p></div><span class="branding-step">02 / LOCATIONS</span></div>
          <div class="branding-grid"><div class="field"><label>Factory address</label><textarea name="factory_address" rows="4" required></textarea></div><div class="field"><label>Office and warehouse address</label><textarea name="office_address" rows="4" required></textarea></div></div>
        </section>

        <section class="card branding-card">
          <div class="branding-card-head"><span class="branding-icon">▤</span><div><h3>Delivery challan settings</h3><p>Control the terms, copy labels and numbering used on new challans.</p></div><span class="branding-step">03 / DOCUMENTS</span></div>
          <div class="branding-grid"><div class="field full"><label>DC terms <span class="muted">(printed on every challan)</span></label><textarea name="dc_terms" rows="5" required></textarea></div><div class="field"><label>Copy labels</label><input name="copy_labels" maxlength="255"></div><div class="field"><label>DC prefix <span class="muted">(optional)</span></label><input name="dc_prefix" maxlength="24" placeholder="e.g. SEAON/DC/"></div><div class="field"><label>Start number</label><input name="dc_start_number" type="number" min="1" step="1" required></div><div class="field"><label>Last used number</label><input name="dc_last_used_number" type="number" min="0" step="1" required></div></div>
          <div class="dc-number-preview"><span class="dc-number-preview-icon">#</span><div><small>NEXT DELIVERY CHALLAN NUMBER</small><strong id="nextDcNumber">${esc((b.dc_prefix||"")+String(nextNumber).padStart(3,"0"))}</strong><span>Calculated from your start number and last used number.</span></div></div>
        </section>
        <div class="branding-savebar"><div><strong>Ready to update company settings?</strong><span>Changes apply to newly generated delivery challans.</span></div><button class="btn primary" type="submit">Save company settings</button></div>
      </form>`;

    const form=page.querySelector("#brandingForm");
    for(const key of ["company_name","gst_number","logo_text","logo_color","logo_style","tagline","factory_address","office_address","dc_terms","copy_labels","dc_prefix","dc_start_number","dc_last_used_number"]) if(form.elements[key]) form.elements[key].value=b[key] ?? ({logo_text:"S",logo_color:"#2563eb",logo_style:"rounded",tagline:"The Intelligent Choice",dc_start_number:189,dc_last_used_number:204}[key] ?? "");
    const updatePreview=()=>{
      page.querySelector("#brandingLiveName").textContent=form.elements.company_name.value||"SEAON";
      page.querySelector("#brandingLiveTagline").textContent=form.elements.tagline.value||"";
      const n=Math.max(Number(form.elements.dc_start_number.value||1),Number(form.elements.dc_last_used_number.value||0)+1);
      page.querySelector("#nextDcNumber").textContent=(form.elements.dc_prefix.value||"")+String(n).padStart(3,"0");
      const fallback=page.querySelector("#logoPreviewMark");if(fallback){fallback.textContent=form.elements.logo_text.value.trim().slice(0,5)||"S";fallback.style.background=form.elements.logo_color.value;}
    };
    form.addEventListener("input",updatePreview);form.addEventListener("change",updatePreview);
    form.elements.logo_image.addEventListener("change",()=>{const file=form.elements.logo_image.files[0];page.querySelector("#brandingFileName").textContent=file?`${file.name} · ${(file.size/1024/1024).toFixed(2)} MB`:"No new file selected";if(file&&file.size>5*1024*1024){toast("Logo must be 5 MB or smaller.","error");form.elements.logo_image.value="";page.querySelector("#brandingFileName").textContent="No new file selected";return;}if(file&&file.type.startsWith("image/")){const url=URL.createObjectURL(file);const box=page.querySelector("#brandingLiveLogo");box.innerHTML=`<img src="${url}" alt="New company logo preview" class="company-logo-preview-image">`;}});
    form.onsubmit=async e=>{
      e.preventDefault();const submit=form.querySelector('[type="submit"]');submit.disabled=true;submit.textContent="Saving settings…";
      try{const data=new FormData(form);data.set("logo_text",String(data.get("logo_text")||"S").trim().slice(0,5)||"S");await adminAPI.saveBranding(data);const fresh=await adminAPI.branding();applyAdminBranding(fresh);toast("Company identity and document settings saved successfully.");await branding(fresh);}
      catch(ex){toast(ex.message,"error");submit.disabled=false;submit.textContent="Save company settings";}
    };
  }

  function users(){
    const roleOptions = user => state.roles.map(role => `
      <option value="${esc(role.name)}" ${role.name===user.role?"selected":""}>
        ${esc(role.name)}
      </option>
    `).join("");

    page.innerHTML=`
      <div class="admin-users-experience">
      <section class="admin-section-intro"><div><span class="eyebrow">PEOPLE & ACCESS</span><h2>Users</h2><p class="muted">Create team accounts, assign responsibilities and manage access from one place.</p></div><span class="admin-section-symbol">♙</span></section>
      <div class="card admin-user-create-card">
        <div class="admin-card-heading"><div><span class="eyebrow">NEW TEAM MEMBER</span><h3>Create user account</h3><p class="muted">Add a person to SEAON ERP and assign the right role.</p></div><span class="admin-card-step">01 · ACCOUNT</span></div>
        <form id="userForm" class="form-grid">
          ${f("Full name","full_name","text","e.g. Rahul Sharma",true)}
          ${f("Username","username","text","e.g. kashfur123",true)}
          ${f("Temporary password","password","password","Minimum 6 characters",true)}
          <div class="field"><label for="newUserRole">Role</label>
            <select id="newUserRole" name="role" required>
              ${state.roles.filter(r=>me.role==="super-admin" || r.name!=="super-admin").map(r=>`<option value="${esc(r.name)}">${esc(r.name)}</option>`).join("")}
            </select>
          </div>
          <div class="field full"><button class="btn primary" type="submit">Create User</button></div>
        </form>
      </div>
      <div class="card admin-table-card admin-user-directory-card" style="margin-top:16px">
        <div class="admin-card-heading"><div><span class="eyebrow">TEAM DIRECTORY</span><h3>People & account access</h3><p class="muted">Review assigned roles and account status.</p></div><span class="admin-directory-count">${state.users.length} accounts</span></div>
        <div class="table-wrap">
          <table class="data-table admin-users-table">
            <thead><tr><th>Name</th><th>Username</th><th>Assigned Role</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${state.users.map(user=>`
                <tr>
                  <td>${esc(user.full_name||"-")}</td>
                  <td>${esc(user.username||user.email||"-")}</td>
                  <td>
                    <select class="admin-role-select" data-role-user="${user.id}" ${user.role==="super-admin" && me.role!=="super-admin"?"disabled":""}>
                      ${roleOptions(user)}
                    </select>
                  </td>
                  <td>${user.is_active?'<span class="badge success">Active</span>':'<span class="badge danger">Inactive</span>'}</td>
                  <td class="admin-user-actions">
                    <button class="btn small primary" data-save-role="${user.id}" ${user.role==="super-admin" && me.role!=="super-admin"?"disabled":""}>Save Role</button>
                    ${user.id===me.id?"":`<button class="btn small" data-user="${user.id}" data-active="${user.is_active}">${user.is_active?"Deactivate":"Activate"}</button><button class="btn small danger" data-delete-user="${user.id}">Delete</button>`}
                  </td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </div></div>`;

    page.querySelector("#userForm").onsubmit=async event=>{
      event.preventDefault();
      const data=Object.fromEntries(new FormData(event.target));
      try { await adminAPI.createUser(data); toast("User created and role assigned."); await load("users"); }
      catch(error){ toast(error.message,"error"); }
    };

    page.querySelectorAll("[data-save-role]").forEach(button=>button.onclick=async()=>{
      const userId=button.dataset.saveRole;
      const select=page.querySelector(`[data-role-user="${userId}"]`);
      if(!select) return;
      button.disabled=true;
      try {
        await adminAPI.updateUser(userId,{role:select.value});
        toast("User role updated. New permissions will be loaded from the database on the user's next request/login.");
        await load("users");
      } catch(error){ toast(error.message,"error"); button.disabled=false; }
    });

    page.querySelectorAll("[data-user]").forEach(button=>button.onclick=async()=>{
      try {
        await adminAPI.updateUser(button.dataset.user,{is_active:button.dataset.active!=="true"});
        toast("User status updated.");
        await load("users");
      } catch(error){ toast(error.message,"error"); }
    });
    page.querySelectorAll("[data-delete-user]").forEach(button=>button.onclick=async()=>{
      if(!confirm("Permanently delete this user account? This cannot be undone.")) return;
      try { await adminAPI.deleteUser(button.dataset.deleteUser); toast("User permanently deleted."); await load("users"); }
      catch(error){ toast(error.message,"error"); }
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
    page.innerHTML = `
      <div class="admin-roles-experience">
      <section class="admin-section-intro"><div><span class="eyebrow">SECURITY & GOVERNANCE</span><h2>Roles & Permissions</h2><p class="muted">Build clear responsibilities and control exactly what each team can access.</p></div><span class="admin-section-symbol">⌑</span></section>
      <div class="section-head roles-original-head">
        <div>
          <h2>Roles & Permissions</h2>
          <p class="muted">Create roles and choose the exact actions each role can access.</p>
        </div>
      </div>

      <div class="card role-create-card">
        <div class="role-form-heading">
          <h3>Create New Role</h3>
          <p class="muted">Choose a role name, describe its responsibility, then expand permission categories.</p>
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
                <label>Permissions</label>
                <small class="muted">Expand a category to select individual permissions.</small>
              </div>
              <span class="role-total-selected" id="newRolePermissionTotal">0 selected</span>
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
          <span class="muted">${state.roles.length} roles</span>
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
                  <tr>
                    <td><strong>${esc(role.name)}</strong></td>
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
        </div>
      </div>
      </div>
    `;

    const roleForm = page.querySelector("#roleForm");
    bindPermissionDropdowns(roleForm);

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
    const total=rows.length;
    const categories=new Set(rows.map(x=>x.category).filter(Boolean)).size;
    const low=rows.filter(x=>Number(x.available_stock||0)<=Number(x.minimum_stock||0)).length;
    const sources=new Set(rows.map(x=>x.source_file).filter(Boolean)).size;
    page.innerHTML=`
      <section class="admin-hero stock-hero"><div><span class="eyebrow">DATA IMPORT CENTRE</span><h2>Imported Stock</h2><p>Explore the original spreadsheet records, trace every row to its source, and quickly find the material you need.</p></div><button class="btn primary" id="reimport">↻ Re-import Excel</button></section>
      <div class="admin-metric-grid">
        <article class="admin-metric"><span class="metric-icon">▦</span><span>Total imported rows</span><strong>${total.toLocaleString("en-IN")}</strong><small>Spreadsheet records</small></article>
        <article class="admin-metric"><span class="metric-icon">◇</span><span>Categories</span><strong>${categories.toLocaleString("en-IN")}</strong><small>Distinct stock groups</small></article>
        <article class="admin-metric warning"><span class="metric-icon">!</span><span>At / below minimum</span><strong>${low.toLocaleString("en-IN")}</strong><small>Review against live inventory</small></article>
        <article class="admin-metric"><span class="metric-icon">▤</span><span>Source files</span><strong>${sources.toLocaleString("en-IN")}</strong><small>Imported workbooks</small></article>
      </div>
      <section class="card admin-data-card"><div class="admin-toolbar"><div><h3>Stock records</h3><p class="muted">Imported values are preserved for traceability.</p></div><div class="admin-tools"><input id="stockSearch" class="admin-search" placeholder="⌕  Search item, category or source…"><select id="stockCategory" class="admin-select"><option value="">All categories</option>${[...new Set(rows.map(x=>x.category).filter(Boolean))].sort().map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join("")}</select><button class="btn" id="stockExport">Export CSV</button></div></div>
      <div class="admin-table-wrap"><table class="data-table admin-modern-table"><thead><tr><th>Material</th><th>Category</th><th>Size / Variant</th><th>Available stock</th><th>Minimum</th><th>Source trace</th></tr></thead><tbody id="stockRows"></tbody></table></div><div class="admin-table-foot"><span id="stockCount"></span><span>Original imported data · read-only</span></div></section>`;
    const draw=()=>{
      const q=(document.querySelector("#stockSearch").value||"").toLowerCase();
      const cat=document.querySelector("#stockCategory").value;
      const filtered=rows.filter(x=>(!cat||x.category===cat)&&`${x.item_name} ${x.category} ${x.size} ${x.color} ${x.source_file} ${x.source_sheet}`.toLowerCase().includes(q));
      document.querySelector("#stockRows").innerHTML=filtered.map(x=>{
        const isLow=Number(x.available_stock||0)<=Number(x.minimum_stock||0);
        return `<tr><td><strong>${esc(x.item_name||"Unnamed item")}</strong><small class="table-sub">${esc(x.color||"")}</small></td><td><span class="soft-tag">${esc(x.category||"Uncategorised")}</span></td><td>${esc(x.size||"—")}</td><td><strong>${x.available_stock??"—"}</strong> ${esc(x.unit||"")}</td><td>${x.minimum_stock??"—"}</td><td><span class="source-name">${esc(x.source_file||"—")}</span><small class="table-sub">${esc(x.source_sheet||"")} · Row ${x.source_row||"—"}</small></td></tr>`;
      }).join("")||`<tr><td colspan="6">${empty()}</td></tr>`;
      document.querySelector("#stockCount").textContent=`Showing ${filtered.length.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")} records`;
    };
    document.querySelector("#stockSearch").oninput=draw;document.querySelector("#stockCategory").onchange=draw;draw();
    document.querySelector("#stockExport").onclick=()=>{
      const headers=["Category","Item","Size","Colour","Available","Unit","Minimum","Source file","Source sheet","Source row"];
      const lines=[headers,...rows.map(x=>[x.category,x.item_name,x.size,x.color,x.available_stock,x.unit,x.minimum_stock,x.source_file,x.source_sheet,x.source_row])];
      const csv=lines.map(row=>row.map(v=>`"${String(v??"").replace(/"/g,'""')}"`).join(",")).join("\r\n");
      const link=document.createElement("a");link.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));link.download="seaon-imported-stock.csv";link.click();URL.revokeObjectURL(link.href);
    };
    document.querySelector("#reimport").onclick=async e=>{const b=e.currentTarget;b.disabled=true;b.textContent="Importing…";try{await adminAPI.reimport();toast("Excel data imported successfully.");load("stock")}catch(err){toast(err.message,"error");b.disabled=false;b.textContent="↻ Re-import Excel"}};
  }

  function audit(rows){
    const modules=new Set(rows.map(x=>x.module).filter(Boolean)).size;
    const users=new Set(rows.map(x=>x.user).filter(Boolean)).size;
    page.innerHTML=`
      <section class="admin-hero audit-hero"><div><span class="eyebrow">SECURITY & ACCOUNTABILITY</span><h2>Audit Log</h2><p>A clear timeline of activity across SEAON ERP. Track who did what, where it happened, and when.</p></div><div class="audit-live"><i></i> Activity history</div></section>
      <div class="admin-metric-grid audit-metrics">
        <article class="admin-metric"><span class="metric-icon">◷</span><span>Total events</span><strong>${rows.length.toLocaleString("en-IN")}</strong><small>Recorded activities</small></article>
        <article class="admin-metric"><span class="metric-icon">♙</span><span>Users involved</span><strong>${users.toLocaleString("en-IN")}</strong><small>Unique accounts</small></article>
        <article class="admin-metric"><span class="metric-icon">▤</span><span>Modules touched</span><strong>${modules.toLocaleString("en-IN")}</strong><small>ERP areas</small></article>
        <article class="admin-metric"><span class="metric-icon">✓</span><span>Latest activity</span><strong class="metric-date">${rows.length?esc(new Date(rows[0].created_at).toLocaleDateString("en-IN",{day:"2-digit",month:"short"})):"—"}</strong><small>Most recent event</small></article>
      </div>
      <section class="card admin-data-card"><div class="admin-toolbar"><div><h3>Activity timeline</h3><p class="muted">Use filters to narrow down the event history.</p></div><div class="admin-tools"><input id="auditSearch" class="admin-search" placeholder="⌕  Search user, action or details…"><select id="auditModule" class="admin-select"><option value="">All modules</option>${[...new Set(rows.map(x=>x.module).filter(Boolean))].sort().map(m=>`<option value="${esc(m)}">${esc(m)}</option>`).join("")}</select><button class="btn" id="auditExport">Export CSV</button></div></div>
      <div class="audit-timeline" id="auditRows"></div><div class="admin-table-foot"><span id="auditCount"></span><span>Audit entries are read-only and retained for accountability.</span></div></section>`;
    const draw=()=>{
      const q=(document.querySelector("#auditSearch").value||"").toLowerCase(),module=document.querySelector("#auditModule").value;
      const filtered=rows.filter(x=>(!module||x.module===module)&&`${x.user} ${x.module} ${x.action} ${x.description}`.toLowerCase().includes(q));
      document.querySelector("#auditRows").innerHTML=filtered.map((x,i)=>`<article class="audit-entry"><div class="audit-marker">${i+1}</div><div class="audit-entry-main"><div class="audit-entry-top"><strong>${esc(x.action||"Activity")}</strong><span class="audit-module">${esc(x.module||"System")}</span></div><p>${esc(x.description||"No additional details")}</p><div class="audit-meta"><span>♙ ${esc(x.user||"System")}</span><span>◷ ${esc(new Date(x.created_at).toLocaleString("en-IN"))}</span></div></div></article>`).join("")||`<div class="empty">No audit events match these filters.</div>`;
      document.querySelector("#auditCount").textContent=`Showing ${filtered.length.toLocaleString("en-IN")} of ${rows.length.toLocaleString("en-IN")} events`;
    };
    document.querySelector("#auditSearch").oninput=draw;document.querySelector("#auditModule").onchange=draw;draw();
    document.querySelector("#auditExport").onclick=()=>{
      const lines=[["Date","User","Module","Action","Description"],...rows.map(x=>[x.created_at,x.user,x.module,x.action,x.description])];
      const csv=lines.map(r=>r.map(v=>`"${String(v??"").replace(/"/g,'""')}"`).join(",")).join("\r\n");
      const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));a.download="seaon-audit-log.csv";a.click();URL.revokeObjectURL(a.href);
    };
  }

  function notificationSettings(){
    const key="seaon_notification_preferences";
    const defaults={soundEnabled:true,volume:0.85};
    let prefs={...defaults};try{prefs={...defaults,...JSON.parse(localStorage.getItem(key)||"{}")}}catch{}
    page.innerHTML=`<section class="admin-hero notification-hero"><div><span class="eyebrow">WORKFLOW ALERTS</span><h2>Notification Settings</h2><p>Choose how SEAON ERP alerts you. Your selected notification tone is used as the default sound on this browser.</p></div><span class="notification-orb">♬</span></section>
      <section class="card notification-settings-card"><div class="notification-setting-row"><div class="notification-setting-icon">♫</div><div class="notification-setting-copy"><h3>Default notification tone</h3><p>One consistent sound for new ERP notifications. The uploaded tone replaces other notification tones in this build.</p><span class="tone-file">extreme_loud_ringer · Default tone</span></div><button class="btn primary" id="testNotificationTone">▶ Preview tone</button></div>
      <div class="notification-setting-row"><div class="notification-setting-icon">◉</div><div class="notification-setting-copy"><h3>Sound alerts</h3><p>Play the default tone when a new notification arrives while the ERP is open.</p></div><label class="admin-switch"><input type="checkbox" id="notificationSoundEnabled" ${prefs.soundEnabled?"checked":""}><span></span></label></div>
      <div class="notification-volume"><label for="notificationVolume">Notification volume <strong id="notificationVolumeValue">${Math.round(prefs.volume*100)}%</strong></label><input id="notificationVolume" type="range" min="0" max="100" value="${Math.round(prefs.volume*100)}"></div>
      <div class="notification-tip">Tip: Your browser may require one click on the page before it allows notification audio to play.</div><div class="notification-actions"><button class="btn primary" id="saveNotificationSettings">Save preferences</button></div></section>`;
    const volume=document.querySelector("#notificationVolume"),enabled=document.querySelector("#notificationSoundEnabled");
    volume.oninput=()=>document.querySelector("#notificationVolumeValue").textContent=`${volume.value}%`;
    const save=()=>{prefs={soundEnabled:enabled.checked,volume:Number(volume.value)/100};localStorage.setItem(key,JSON.stringify(prefs));return prefs};
    document.querySelector("#saveNotificationSettings").onclick=()=>{save();toast("Notification preferences saved.")};
    document.querySelector("#testNotificationTone").onclick=()=>{const p=save();const audio=new Audio("/app/assets/notification-tone.mp3");audio.volume=p.volume;audio.play().catch(()=>toast("Click the page once, then try previewing the tone again.","error"))};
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
    branding:()=>API.branding.get(),
    saveBranding:d=>API.branding.save(d)
  };
  document.querySelector("#adminLogout").onclick=()=>Auth.logout();
  load("overview");
});
