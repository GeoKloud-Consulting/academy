(() => {
"use strict";
let db,user,role,activeRoom=null,activeOption=null,refreshTimer=null,options=[],newChatMode=false;
const $=id=>document.getElementById(id);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const stamp=value=>{if(!value)return "";const d=new Date(value),now=new Date();return d.toDateString()===now.toDateString()?d.toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}):d.toLocaleDateString([], {day:"numeric",month:"short"});};
function status(t,error=false){$("chat-status").textContent=t;$("chat-status").classList.toggle("error",error);}
function open(){ $("chat-panel").classList.remove("hidden");$("chat-widget").classList.add("chat-open");activeRoom=null;activeOption=null;$("chat-conversation-view").classList.add("hidden");$("chat-list-view").classList.remove("hidden");loadOptions().catch(e=>status(e.message,true));}
function close(){ $("chat-panel").classList.add("hidden");$("chat-widget").classList.remove("chat-open");if(refreshTimer){clearInterval(refreshTimer);refreshTimer=null;}}
function option(label,kind,args,pinned=false){return {label,kind,args,pinned,room:null,last:null};}
async function buildOptions(){
 const opts=[];
 if(role==="mentee"){
  const [mr,gr]=await Promise.all([db.from("memberships").select("cohort_id").eq("mentee_id",user.id).eq("status","active"),db.from("mentor_group_memberships").select("group_id,cohort_id").eq("mentee_id",user.id)]);
  if(mr.error)throw mr.error;if(gr.error)throw gr.error;
  const cids=[...new Set((mr.data||[]).map(x=>x.cohort_id))],gids=[...new Set((gr.data||[]).map(x=>x.group_id))];
  const [cr,gs]=await Promise.all([cids.length?db.from("cohorts").select("id,name").in("id",cids):{data:[],error:null},gids.length?db.from("mentor_groups").select("id,name,lead_mentor_id,cohort_id").in("id",gids):{data:[],error:null}]);
  if(cr.error)throw cr.error;if(gs.error)throw gs.error;
  for(const c of cr.data||[])opts.push(option(c.name,"cohort",{p_cohort_id:c.id},true));
  const leads=[...new Set((gs.data||[]).map(g=>g.lead_mentor_id).filter(Boolean))],pr=leads.length?await db.from("profiles").select("id,full_name").in("id",leads):{data:[],error:null};if(pr.error)throw pr.error;
  for(const g of gs.data||[]){opts.push(option(g.name,"group",{p_group_id:g.id}));if(g.lead_mentor_id){const p=(pr.data||[]).find(x=>x.id===g.lead_mentor_id);opts.push(option(p?.full_name||"My mentor","mentor",{p_peer_id:g.lead_mentor_id,p_cohort_id:g.cohort_id}));}}
  opts.push(option("Administrator Support","admin_support",{}));
 }else if(role==="mentor"){
  const [ar,gr]=await Promise.all([db.from("mentor_assignments").select("cohort_id").eq("mentor_id",user.id),db.from("mentor_groups").select("id,name,cohort_id").eq("lead_mentor_id",user.id)]);
  if(ar.error)throw ar.error;if(gr.error)throw gr.error;
  const cids=[...new Set((ar.data||[]).map(x=>x.cohort_id))],cr=cids.length?await db.from("cohorts").select("id,name").in("id",cids):{data:[],error:null};if(cr.error)throw cr.error;
  for(const c of cr.data||[])opts.push(option(c.name,"mentors_cohort",{p_cohort_id:c.id}));
  for(const g of gr.data||[])opts.push(option(g.name,"group",{p_group_id:g.id}));
  const gids=(gr.data||[]).map(g=>g.id),mr=gids.length?await db.from("mentor_group_memberships").select("mentee_id,cohort_id").in("group_id",gids):{data:[],error:null};if(mr.error)throw mr.error;
  const mids=[...new Set((mr.data||[]).map(x=>x.mentee_id))],pr=mids.length?await db.from("profiles").select("id,full_name").in("id",mids):{data:[],error:null};if(pr.error)throw pr.error;
  for(const m of mr.data||[]){const p=(pr.data||[]).find(x=>x.id===m.mentee_id);opts.push(option(p?.full_name||"Mentee","mentor",{p_peer_id:m.mentee_id,p_cohort_id:m.cohort_id}));}
 }else if(role==="administrator"){
  const [cr,pr]=await Promise.all([db.from("cohorts").select("id,name").order("created_at",{ascending:false}),db.from("profiles").select("id,full_name").eq("role","mentee").eq("account_status","active").order("full_name")]);
  if(cr.error)throw cr.error;if(pr.error)throw pr.error;
  for(const c of cr.data||[]){opts.push(option(c.name,"cohort",{p_cohort_id:c.id},true));opts.push(option("Mentors · "+c.name,"mentors_cohort",{p_cohort_id:c.id}));}
  for(const p of pr.data||[])opts.push(option(p.full_name,"admin_support",{p_peer_id:p.id}));
 }
 return opts;
}
async function loadOptions(){
 status("Loading conversations...");
 options=await buildOptions();
 const {data:rooms,error}=await db.from("chat_rooms").select("id,room_type,cohort_id,group_id,mentee_id,mentor_id");
 if(error)throw error;
 const existing=rooms||[];
 const roomFor=o=>existing.find(r=>r.room_type===o.kind&&
  (o.args.p_cohort_id?r.cohort_id===o.args.p_cohort_id:true)&&
  (o.args.p_group_id?r.group_id===o.args.p_group_id:true)&&
  (o.args.p_peer_id?(r.mentee_id===o.args.p_peer_id||r.mentor_id===o.args.p_peer_id):true));
 options.forEach(o=>o.room=roomFor(o)||null);
 const ids=[...new Set(options.map(o=>o.room?.id).filter(Boolean))];
 if(ids.length){
  const {data:msgs,error:me}=await db.from("chat_messages").select("id,room_id,sender_id,body,created_at").in("room_id",ids).order("created_at",{ascending:false});
  if(me)throw me;
  for(const o of options){o.last=(msgs||[]).find(m=>m.room_id===o.room?.id)||null;}
 }
 options.sort((a,b)=>a.pinned===b.pinned?(new Date(b.last?.created_at||0)-new Date(a.last?.created_at||0)):(a.pinned?-1:1));
 renderList();status(options.length?"Select a conversation.":"No conversations are available yet.");
}
function renderList(){
 const host=$("chat-room-options");
 const visible=options.map((o,i)=>({o,i})).filter(x=>newChatMode||x.o.pinned||x.o.room);
 host.innerHTML=visible.length?visible.map(({o,i})=>'<button type="button" class="chat-conversation '+(activeOption===o?'active':'')+'" data-chat-option="'+i+'"><span class="chat-avatar">'+esc((o.label||"C").trim().slice(0,1).toUpperCase())+'</span><span class="chat-conversation-copy"><strong>'+esc(o.label)+'</strong><small>'+esc(o.last?(o.last.sender_id===user.id?"You: ":"")+o.last.body:"Start a conversation")+'</small></span><time>'+esc(stamp(o.last?.created_at))+'</time></button>').join("") :'<p class="muted">No conversations yet. Start a new chat to begin.</p>';
}
async function selectOption(index){
 const opt=options[index];if(!opt)return;
 activeOption=opt;status("Opening conversation...");
 if(!opt.room){
  const {data,error}=await db.rpc("get_or_create_chat_room",{p_cohort_id:opt.args.p_cohort_id||null,p_group_id:opt.args.p_group_id||null,p_peer_id:opt.args.p_peer_id||null,p_room_type:opt.kind});
  if(error)throw error;
  const {data:room,error:re}=await db.from("chat_rooms").select("id,room_type,cohort_id,group_id,mentee_id,mentor_id").eq("id",data).single();if(re)throw re;opt.room=room;
 }
 activeRoom=opt.room;newChatMode=false;$("chat-new-chat").textContent="New chat";$("chat-room-title").textContent=opt.label;
 $("chat-conversation-view").classList.remove("hidden");$("chat-list-view").classList.add("hidden");
 await loadMessages();if(refreshTimer)clearInterval(refreshTimer);refreshTimer=setInterval(()=>loadMessages().catch(e=>status(e.message,true)),5000);
}
async function loadMessages(){
 if(!activeRoom)return;
 const {data,error}=await db.from("chat_messages").select("id,sender_id,body,created_at").eq("room_id",activeRoom.id).order("created_at",{ascending:true}).limit(150);if(error)throw error;
 const rows=data||[],ids=[...new Set(rows.map(m=>m.sender_id))],profiles=ids.length?await db.from("profiles").select("id,full_name").in("id",ids):{data:[],error:null};if(profiles.error)throw profiles.error;
 const names=new Map((profiles.data||[]).map(p=>[p.id,p.full_name]));
 const host=$("chat-messages");
 host.innerHTML=rows.map(m=>'<article class="chat-message '+(m.sender_id===user.id?'mine':'')+'"><strong class="chat-sender">'+esc(m.sender_id===user.id?"You":names.get(m.sender_id)||"Academy member")+'</strong><p>'+esc(m.body)+'</p><time>'+esc(stamp(m.created_at))+'</time></article>').join("")||'<p class="chat-empty">No messages yet. Start the conversation.</p>';
 host.scrollTop=host.scrollHeight;
 const current=options.find(o=>o.room?.id===activeRoom.id);if(current){current.last=rows[rows.length-1]||null;renderList();}
}
async function sendMessage(e){
 e.preventDefault();if(!activeRoom)return status("Choose a conversation first.",true);
 const input=$("chat-message-input"),body=input.value.trim();if(!body)return;
 const button=$("chat-compose").querySelector("button");button.disabled=true;
 try{const {error}=await db.from("chat_messages").insert({room_id:activeRoom.id,sender_id:user.id,body});if(error)throw error;input.value="";await loadMessages();status("Message sent.");}
 catch(err){status(err.message,true);}finally{button.disabled=false;}
}
function showList(){if(refreshTimer){clearInterval(refreshTimer);refreshTimer=null;}activeRoom=null;activeOption=null;newChatMode=false;$("chat-new-chat").textContent="New chat";$("chat-conversation-view").classList.add("hidden");$("chat-list-view").classList.remove("hidden");loadOptions().catch(e=>status(e.message,true));}
function bind(){
 $("open-chats").addEventListener("click",open);$("chat-new-chat").addEventListener("click",()=>{newChatMode=!newChatMode;$("chat-new-chat").textContent=newChatMode?"Cancel":"New chat";renderList();});$("chat-close").addEventListener("click",close);$("chat-back").addEventListener("click",showList);
 $("chat-room-options").addEventListener("click",e=>{const b=e.target.closest("[data-chat-option]");if(b)selectOption(Number(b.dataset.chatOption)).catch(x=>status(x.message,true));});
 $("chat-compose").addEventListener("submit",sendMessage);
}
window.addEventListener("gk:portal-ready",e=>{db=window.GK_PORTAL_DB;role=e.detail?.role;user=e.detail?.user;$("chat-widget").classList.remove("hidden");if(!window.GK_CHAT_BOUND){bind();window.GK_CHAT_BOUND=true;}});
})();