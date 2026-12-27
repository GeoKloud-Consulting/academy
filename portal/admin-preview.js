(() => {
"use strict";
let db,profiles=[],cohorts=[],groups=[],memberships=[];
const $=id=>document.getElementById(id);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function note(t,e=false){const x=$("preview-message");if(x){x.textContent=t;x.classList.toggle("error",e);}}
function fill(id,ph,rows,label){const x=$(id);if(!x)return;const old=x.value;x.innerHTML='<option value="">'+esc(ph)+'</option>'+rows.map(r=>'<option value="'+esc(r.id)+'">'+esc(label(r))+'</option>').join("");if(rows.some(r=>r.id===old))x.value=old;}
async function load(){
 const [p,c,g,m]=await Promise.all([
 db.from("profiles").select("id,full_name,email,role,account_status").in("role",["mentor","mentee"]).eq("account_status","active").order("full_name"),
 db.from("cohorts").select("id,name,status").order("created_at",{ascending:false}),
 db.from("mentor_groups").select("id,cohort_id,name,lead_mentor_id"),
 db.from("mentor_group_memberships").select("cohort_id,group_id,mentee_id")
 ]);
 for(const r of [p,c,g,m])if(r.error)throw r.error;
 profiles=p.data||[];cohorts=c.data||[];groups=g.data||[];memberships=m.data||[];
 fill("preview-target","Select account",profiles.filter(p=>p.role==="mentor"),p=>p.full_name);
}
function updateTargets(){
 const role=$("preview-role").value,target=$("preview-target").value;
 const p=profiles.find(x=>x.id===target);
 const allowed=role==="mentor"?groups.filter(g=>g.lead_mentor_id===target).map(g=>g.cohort_id):memberships.filter(m=>m.mentee_id===target).map(m=>m.cohort_id);
 const cs=cohorts.filter(c=>allowed.includes(c.id));
 fill("preview-cohort","Select assigned cohort",cs,c=>c.name);
 updateGroups();
 if(p&&!cs.length)note("This account has no group assignment for preview.",true);else note("");
}
function updateGroups(){
 const role=$("preview-role").value,target=$("preview-target").value,cohort=$("preview-cohort").value;
 const gs=groups.filter(g=>g.cohort_id===cohort&&(role!=="mentor"||g.lead_mentor_id===target)&&(role!=="mentee"||memberships.some(m=>m.mentee_id===target&&m.group_id===g.id)));
 fill("preview-group","Select group",gs,g=>g.name);
}
function start(){
 const role=$("preview-role").value,id=$("preview-target").value,person=profiles.find(p=>p.id===id),cohortId=$("preview-cohort").value,groupId=$("preview-group").value;
 if(!person||!cohortId||!groupId){note("Select an account, cohort and group.",true);return;}
 const valid=role==="mentor"?groups.some(g=>g.id===groupId&&g.cohort_id===cohortId&&g.lead_mentor_id===id):memberships.some(m=>m.mentee_id===id&&m.cohort_id===cohortId&&m.group_id===groupId);
 if(!valid){note("The selected group is not assigned to this account.",true);return;}
 window.dispatchEvent(new CustomEvent("gk:admin-preview-change",{detail:{active:true,role,user:{id:person.id,email:person.email},cohortId,groupId,displayName:person.full_name}}));
 $("preview-banner").classList.remove("hidden");$("preview-banner-text").textContent="Previewing "+person.full_name+" · "+role+" · "+(cohorts.find(c=>c.id===cohortId)?.name||"");
 note("Read-only preview. Your administrator session and database permissions remain unchanged; this does not test the selected user's RLS.");
}
function stop(){window.dispatchEvent(new CustomEvent("gk:admin-preview-change",{detail:{active:false}}));$("preview-banner").classList.add("hidden");note("Preview ended.");}
function bind(){
 $("preview-role")?.addEventListener("change",()=>{const role=$("preview-role").value;fill("preview-target","Select account",profiles.filter(p=>p.role===role),p=>p.full_name);updateTargets();});
 $("preview-target")?.addEventListener("change",updateTargets);
 $("preview-cohort")?.addEventListener("change",updateGroups);
 $("preview-start")?.addEventListener("click",start);
 $("preview-exit")?.addEventListener("click",stop);
}
window.addEventListener("gk:portal-ready",async e=>{if(e.detail?.role!=="administrator"||window.GK_PREVIEW_INITIALISED)return;window.GK_PREVIEW_INITIALISED=true;db=window.GK_PORTAL_DB;bind();try{await load();}catch(x){note("Could not load preview accounts: "+x.message,true);}});
})();