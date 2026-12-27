(() => {
"use strict";
let db, user, role, activeRoom=null, refreshTimer=null;
const $=id=>document.getElementById(id);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function status(text,error=false){$("chat-status").textContent=text;$("chat-status").classList.toggle("error",error);}
function open(){ $("chat-panel").classList.remove("hidden"); loadOptions().catch(e=>status(e.message,true)); }
function close(){ $("chat-panel").classList.add("hidden");if(refreshTimer){clearInterval(refreshTimer);refreshTimer=null;} }
function option(label,kind,args){return {label,kind,args};}
async function loadOptions(){
 const host=$("chat-room-options");host.innerHTML="Loading conversations...";
 const opts=[];
 if(role==="mentee"){
  const [memberships,groupLinks]=await Promise.all([
   db.from("memberships").select("cohort_id").eq("mentee_id",user.id).eq("status","active"),
   db.from("mentor_group_memberships").select("group_id,cohort_id").eq("mentee_id",user.id)
  ]);
  if(memberships.error)throw memberships.error;if(groupLinks.error)throw groupLinks.error;
  const cohortIds=[...new Set((memberships.data||[]).map(x=>x.cohort_id))];
  const cohortRows=cohortIds.length?await db.from("cohorts").select("id,name").in("id",cohortIds):{data:[],error:null};
  if(cohortRows.error)throw cohortRows.error;
  for(const row of memberships.data||[]){
   const c=(cohortRows.data||[]).find(x=>x.id===row.cohort_id);
   opts.push(option("Cohort · "+(c?.name||"Cohort"),"cohort",{p_cohort_id:row.cohort_id}));
  }
  const groupIds=[...new Set((groupLinks.data||[]).map(x=>x.group_id))];
  const groupRows=groupIds.length?await db.from("mentor_groups").select("id,name,lead_mentor_id").in("id",groupIds):{data:[],error:null};
  if(groupRows.error)throw groupRows.error;
  const leadIds=[...new Set((groupRows.data||[]).map(x=>x.lead_mentor_id).filter(Boolean))];
  const leads=leadIds.length?await db.from("profiles").select("id,full_name").in("id",leadIds):{data:[],error:null};
  if(leads.error)throw leads.error;
  for(const row of groupLinks.data||[]){
   const g=(groupRows.data||[]).find(x=>x.id===row.group_id);
   if(!g)continue;
   opts.push(option("Group · "+g.name,"group",{p_group_id:row.group_id}));
   if(g.lead_mentor_id){const lead=(leads.data||[]).find(p=>p.id===g.lead_mentor_id);opts.push(option("My mentor · "+(lead?.full_name||"Private chat"),"mentor",{p_peer_id:g.lead_mentor_id,p_cohort_id:row.cohort_id}));}
  }
  opts.push(option("Administrator support","admin_support",{}));
 }else if(role==="mentor"){
  const [assignments,groups]=await Promise.all([
   db.from("mentor_assignments").select("cohort_id").eq("mentor_id",user.id),
   db.from("mentor_groups").select("id,name,cohort_id").eq("lead_mentor_id",user.id)
  ]);
  if(assignments.error)throw assignments.error;if(groups.error)throw groups.error;
  const assignedCohortIds=[...new Set((assignments.data||[]).map(x=>x.cohort_id))];
  const assignedCohorts=assignedCohortIds.length?await db.from("cohorts").select("id,name").in("id",assignedCohortIds):{data:[],error:null};
  if(assignedCohorts.error)throw assignedCohorts.error;
  for(const c of assignedCohorts.data||[])opts.push(option("Mentors' cohort · "+c.name,"mentors_cohort",{p_cohort_id:c.id}));
  const data=groups.data||[];
  for(const g of data)opts.push(option("Group · "+g.name,"group",{p_group_id:g.id}));
  const mentorGroupIds=(data||[]).map(g=>g.id);
  const {data:members,error:memberError}=mentorGroupIds.length
   ? await db.from("mentor_group_memberships").select("mentee_id,cohort_id").in("group_id",mentorGroupIds)
   : {data:[],error:null};
  if(memberError)throw memberError;
  const menteeIds=[...new Set((members||[]).map(m=>m.mentee_id))];
  const people=menteeIds.length?await db.from("profiles").select("id,full_name").in("id",menteeIds):{data:[],error:null};
  if(people.error)throw people.error;
  for(const m of members||[]){const p=(people.data||[]).find(x=>x.id===m.mentee_id);opts.push(option("Private · "+(p?.full_name||"Mentee"),"mentor",{p_peer_id:m.mentee_id,p_cohort_id:m.cohort_id}));}
 }else if(role==="administrator"){
  const [c,p]=await Promise.all([
   db.from("cohorts").select("id,name").order("created_at",{ascending:false}),
   db.from("profiles").select("id,full_name").eq("role","mentee").eq("account_status","active").order("full_name")
  ]);
  if(c.error)throw c.error;if(p.error)throw p.error;
  for(const x of c.data||[]){
   opts.push(option("General cohort · "+x.name,"cohort",{p_cohort_id:x.id}));
   opts.push(option("Mentors' cohort · "+x.name,"mentors_cohort",{p_cohort_id:x.id}));
  }
  // Admins have no personal support room; each entry opens the mentee's
  // incoming support conversation so the admin can reply.
  for(const mentee of p.data||[]){
   opts.push(option("Support · "+mentee.full_name,"admin_support",{p_peer_id:mentee.id}));
  }
 }
 host.innerHTML=opts.length?opts.map((o,i)=>'<button type="button" data-chat-option="'+i+'">'+esc(o.label)+'</button>').join(""):'<p class="muted">No conversations are available yet.</p>';
 host._options=opts;
 status("Choose a conversation.");
}
async function selectOption(index){
 const opt=$("chat-room-options")._options?.[index];if(!opt)return;
 status("Opening conversation...");
 const {data,error}=await db.rpc("get_or_create_chat_room",{p_cohort_id:opt.args.p_cohort_id||null,p_group_id:opt.args.p_group_id||null,p_peer_id:opt.args.p_peer_id||null,p_room_type:opt.kind});
 if(error)throw error;
 const {data:room,error:roomError}=await db.from("chat_rooms").select("id,room_type,cohort_id,group_id,mentee_id,mentor_id").eq("id",data).single();
 if(roomError)throw roomError;
 activeRoom=room;$("chat-room-title").textContent=opt.label;await loadMessages();if(refreshTimer)clearInterval(refreshTimer);refreshTimer=setInterval(()=>loadMessages().catch(e=>status(e.message,true)),5000);
}
async function loadMessages(){
 if(!activeRoom)return;
 const {data,error}=await db.from("chat_messages").select("id,sender_id,body,created_at").eq("room_id",activeRoom.id).order("created_at",{ascending:true}).limit(150);
 if(error)throw error;
 const host=$("chat-messages");
 host.innerHTML=(data||[]).map(m=>'<article class="chat-message '+(m.sender_id===user.id?'mine':'')+'"><p>'+esc(m.body)+'</p><time>'+new Date(m.created_at).toLocaleString()+'</time></article>').join("")||'<p class="muted">No messages yet. Start the conversation.</p>';
 host.scrollTop=host.scrollHeight;
}
async function sendMessage(e){
 e.preventDefault();if(!activeRoom)return status("Choose a conversation first.",true);
 const input=$("chat-message-input"),body=input.value.trim();if(!body)return;
 const button=$("chat-compose").querySelector("button");button.disabled=true;
 try{
  const {error}=await db.from("chat_messages").insert({room_id:activeRoom.id,sender_id:user.id,body});
  if(error)throw error;input.value="";await loadMessages();status("Message sent.");
 }catch(err){status(err.message,true);}finally{button.disabled=false;}
}
function bind(){
 $("chat-launcher").addEventListener("click",open);$("chat-close").addEventListener("click",close);
 $("chat-room-options").addEventListener("click",e=>{const b=e.target.closest("[data-chat-option]");if(b)selectOption(Number(b.dataset.chatOption)).catch(x=>status(x.message,true));});
 $("chat-compose").addEventListener("submit",sendMessage);
}
window.addEventListener("gk:portal-ready",e=>{
 db=window.GK_PORTAL_DB;role=e.detail?.role;user=e.detail?.user;
 $("chat-widget").classList.remove("hidden");
 if(!window.GK_CHAT_BOUND){bind();window.GK_CHAT_BOUND=true;}
 if(!$("chat-panel").classList.contains("hidden"))loadOptions().catch(x=>status(x.message,true));
});
})();
