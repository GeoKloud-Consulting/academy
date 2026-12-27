(() => {
"use strict";
let db, cohorts=[], mentors=[], mentees=[], groups=[], memberships=[], enrolments=[];
const $=id=>document.getElementById(id);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function note(t,e=false){const x=$("groups-message");if(x){x.textContent=t;x.classList.toggle("error",e);}}
function fill(id,ph,rows,label){const x=$(id);if(!x)return;const old=x.value;x.innerHTML='<option value="">'+esc(ph)+'</option>'+rows.map(r=>'<option value="'+esc(r.id)+'">'+esc(label(r))+'</option>').join("");if(rows.some(r=>r.id===old))x.value=old;}
async function load(){
 const [c,p,g,m,en]=await Promise.all([
 db.from("cohorts").select("id,name,status").order("created_at",{ascending:false}),
 db.from("profiles").select("id,full_name,role,account_status").in("role",["mentor","mentee"]).eq("account_status","active").order("full_name"),
 db.from("mentor_groups").select("id,cohort_id,name,description,lead_mentor_id").order("created_at",{ascending:false}),
 db.from("mentor_group_memberships").select("id,cohort_id,group_id,mentee_id"),
 db.from("memberships").select("cohort_id,mentee_id,status").eq("status","active")
 ]);
 for(const r of [c,p,g,m,en])if(r.error)throw r.error;
 cohorts=c.data||[];mentors=(p.data||[]).filter(x=>x.role==="mentor");mentees=(p.data||[]).filter(x=>x.role==="mentee");groups=g.data||[];memberships=m.data||[];enrolments=en.data||[];render();
}
function render(){
 fill("group-cohort","Select cohort",cohorts,x=>x.name);fill("group-mentor","Select lead mentor",mentors,x=>x.full_name);
 fill("group-member-cohort","Select cohort",cohorts,x=>x.name);
 const host=$("groups-list");if(!host)return;
 if(!groups.length){host.innerHTML='<p class="empty-state">No groups have been created yet.</p>';return;}
 host.innerHTML=groups.map(g=>{
 const cohort=cohorts.find(x=>x.id===g.cohort_id),mentor=mentors.find(x=>x.id===g.lead_mentor_id),members=memberships.filter(x=>x.group_id===g.id);
 return '<article class="content-record group-card"><h3>'+esc(g.name)+'</h3><p class="muted">'+esc(cohort?.name||"Unknown cohort")+' · Lead: '+esc(mentor?.full_name||"Unknown mentor")+'</p>'+(g.description?'<p>'+esc(g.description)+'</p>':'')+'<p><strong>'+members.length+'</strong> mentee(s)</p><ul>'+members.map(m=>'<li>'+esc(mentees.find(x=>x.id===m.mentee_id)?.full_name||m.mentee_id)+' <button type="button" class="button-secondary" data-remove-member="'+esc(m.id)+'">Remove</button></li>').join("")+'</ul><button type="button" class="button-danger" data-delete-group="'+esc(g.id)+'">Delete group</button></article>';
 }).join("");
}
async function createGroup(e){e.preventDefault();const cohort_id=$("group-cohort").value,lead_mentor_id=$("group-mentor").value,name=$("group-name").value.trim();if(!cohort_id||!lead_mentor_id||!name){note("Select a cohort, lead mentor and group name.",true);return;}const {data,error:userError}=await db.auth.getUser();if(userError||!data.user){note("Could not verify administrator session.",true);return;}const {error}=await db.from("mentor_groups").insert({cohort_id,lead_mentor_id,name,description:$("group-description").value.trim()||null,created_by:data.user.id});if(error){note("Group creation failed: "+error.message,true);return;}$("group-form").reset();await load();note("Group created.");
}
async function addMember(e){e.preventDefault();const cohort_id=$("group-member-cohort").value,group_id=$("group-member-group").value,mentee_id=$("group-member").value;const group=groups.find(x=>x.id===group_id);if(!group||group.cohort_id!==cohort_id||!mentee_id){note("Select a matching cohort, group and enrolled mentee.",true);return;}if(memberships.some(x=>x.cohort_id===cohort_id&&x.mentee_id===mentee_id)){note("This mentee is already assigned to a group in this cohort.",true);return;}const {data,error:userError}=await db.auth.getUser();if(userError||!data.user){note("Could not verify administrator session.",true);return;}const {error}=await db.from("mentor_group_memberships").insert({cohort_id,group_id,mentee_id,assigned_by:data.user.id});if(error){note("Mentee assignment failed: "+error.message,true);return;}await load();note("Mentee assigned to group. Cohort enrolment is unchanged.");
}
async function deleteGroup(id){
 const group=groups.find(x=>x.id===id);if(!group)return;
 try{
  const checks=await Promise.all([
   db.from("mentor_group_memberships").select("id",{count:"exact",head:true}).eq("group_id",id),
   db.from("lessons").select("id",{count:"exact",head:true}).eq("group_id",id),
   db.from("learning_resources").select("id",{count:"exact",head:true}).eq("group_id",id),
   db.from("live_sessions").select("id",{count:"exact",head:true}).eq("group_id",id)
  ]);
  for(const r of checks)if(r.error)throw r.error;
  const labels=["mentee memberships","lessons","learning resources","live sessions"];
  const used=checks.map((r,i)=>r.count? r.count+" "+labels[i]:null).filter(Boolean);
  if(used.length){note("Cannot delete this group while it contains "+used.join(", ")+". Remove or reassign these records first.",true);return;}
  const {count:chatCount,error:chatError}=await db.from("chat_rooms").select("id",{count:"exact",head:true}).eq("group_id",id);
  if(chatError)throw chatError;
  const warning=chatCount?" This will also permanently delete the group's chat conversation and messages.":"";
  if(!confirm("Permanently delete the group "+group.name+"?"+warning))return;
  const {error}=await db.from("mentor_groups").delete().eq("id",id);if(error)throw error;
  await load();note("Group deleted.");
 }catch(e){note("Group deletion failed: "+e.message,true);}
}
async function removeMember(id){if(!confirm("Remove this mentee from the group? Their cohort enrolment will remain unchanged."))return;const {error}=await db.from("mentor_group_memberships").delete().eq("id",id);if(error){note("Removal failed: "+error.message,true);return;}await load();note("Group membership removed; cohort enrolment was preserved.");}
function bind(){
 $("group-form")?.addEventListener("submit",e=>createGroup(e).catch(x=>note(x.message,true)));
 $("group-member-form")?.addEventListener("submit",e=>addMember(e).catch(x=>note(x.message,true)));
 $("group-member-cohort")?.addEventListener("change",()=>{const id=$("group-member-cohort").value;fill("group-member-group","Select group",groups.filter(g=>g.cohort_id===id),g=>g.name);const enrolled=new Set(enrolments.filter(m=>m.cohort_id===id).map(m=>m.mentee_id));const used=new Set(memberships.filter(m=>m.cohort_id===id).map(m=>m.mentee_id));fill("group-member","Select unassigned enrolled mentee",mentees.filter(m=>enrolled.has(m.id)&&!used.has(m.id)),m=>m.full_name);});
 $("groups-refresh")?.addEventListener("click",()=>load().catch(e=>note(e.message,true)));
 window.addEventListener("gk:groups-refresh",()=>load().catch(e=>note(e.message,true)));
 $("groups-list")?.addEventListener("click",e=>{const b=e.target.closest("[data-remove-member]");if(b)removeMember(b.dataset.removeMember);const d=e.target.closest("[data-delete-group]");if(d)deleteGroup(d.dataset.deleteGroup);});
}
window.addEventListener("gk:portal-ready",async e=>{if(e.detail?.role!=="administrator"||window.GK_GROUPS_INITIALISED)return;window.GK_GROUPS_INITIALISED=true;db=window.GK_PORTAL_DB;bind();try{await load();}catch(x){note("Could not load groups: "+x.message,true);}});
})();