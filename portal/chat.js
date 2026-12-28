(() => {
"use strict";
let db,user,role,activeRoom=null,activeOption=null,refreshTimer=null,options=[],newChatMode=false,replyTarget=null,pinnedOpen=false,navigationToken=0;
const drafts=new Map();
const groupKinds=new Set(["cohort","mentors_cohort","group"]);
const cohortDirectKinds=new Set(["mentor","mentee_peer"]);
const roleKinds={mentee:new Set(["cohort","group","mentor","mentee_peer","admin_support"]),mentor:new Set(["group","mentors_cohort","mentor_support","mentor"]),administrator:new Set(["cohort","mentors_cohort","group","admin_support","mentor_support"])};
function allowedDirectoryRow(row,privateOpening=false){
 return Boolean(roleKinds[role]?.has(row?.room_type) && (role!=="mentor" || row.room_type!=="mentor" || (row.room_id && (row.last_created_at || privateOpening))));
}
function syncNewChatButton(){const button=$("chat-new-chat");button.classList.toggle("hidden",role==="mentor");button.textContent="New chat";}
const $=id=>document.getElementById(id);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const stamp=value=>{if(!value)return "";const d=new Date(value),now=new Date();return d.toDateString()===now.toDateString()?d.toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}):d.toLocaleDateString([], {day:"numeric",month:"short"});};
function status(t,error=false){$("chat-status").textContent=t;$("chat-status").classList.toggle("error",error);}
function stopRefresh(){if(refreshTimer){clearInterval(refreshTimer);refreshTimer=null;}}
function rememberDraft(){if(activeRoom){const body=$("chat-message-input").value;if(body)drafts.set(activeRoom.id,body);else drafts.delete(activeRoom.id);}}
function clearConversation(){navigationToken++;activeRoom=null;activeOption=null;replyTarget=null;pinnedOpen=false;stopRefresh();$("chat-messages").innerHTML="";$("chat-pinned-list").innerHTML="";$("chat-message-input").value="";renderReplyPreview();}
function open(){
 clearConversation();options=[];newChatMode=false;$("chat-search").value="";$("chat-new-chat").textContent="New chat";syncNewChatButton();renderList();
 $("chat-panel").classList.remove("hidden");$("chat-widget").classList.add("chat-open");$("chat-conversation-view").classList.add("hidden");$("chat-list-view").classList.remove("hidden");
 loadOptions().catch(e=>status(e.message,true));loadEmailPreference();
}
function close(){rememberDraft();clearConversation();$("chat-panel").classList.add("hidden");$("chat-widget").classList.remove("chat-open");}
let savedEmailPreference=null,preferenceRequest=0;
function resetEmailPreference(){
 preferenceRequest++;savedEmailPreference=null;
 const input=$("chat-email-notifications"),hint=$("chat-email-preference-status");
 if(input){input.checked=false;input.disabled=true;}
 if(hint)hint.textContent="";
}
async function loadEmailPreference(){
 if(!user)return;
 const input=$("chat-email-notifications"),hint=$("chat-email-preference-status");
 if(!input||!hint)return;
 const callerId=user.id,token=++preferenceRequest;
 input.disabled=true;hint.textContent="";
 try{
  const {data,error}=await db.rpc("get_chat_email_preference");if(error)throw error;
  if(user?.id!==callerId||token!==preferenceRequest)return;
  if(typeof data!=="boolean")throw new Error("Notification preference unavailable");
  savedEmailPreference=data;input.checked=data;input.disabled=false;
 }catch(_){
  if(user?.id===callerId&&token===preferenceRequest){savedEmailPreference=null;input.checked=false;input.disabled=true;hint.textContent="Email preferences are currently unavailable.";}
 }
}
async function saveEmailPreference(){
 const input=$("chat-email-notifications"),hint=$("chat-email-preference-status");
 if(!user||savedEmailPreference===null||input.disabled)return;
 const callerId=user.id,token=++preferenceRequest,previous=savedEmailPreference,requested=input.checked;
 input.disabled=true;hint.textContent="";
 try{
  const {data,error}=await db.rpc("set_chat_email_preference",{p_enabled:requested});if(error)throw error;
  if(user?.id!==callerId||token!==preferenceRequest)return;
  if(typeof data!=="boolean")throw new Error("Notification preference unavailable");
  savedEmailPreference=data;input.checked=data;hint.textContent=data?"Email notifications enabled.":"Email notifications disabled.";
 }catch(_){
  if(user?.id===callerId&&token===preferenceRequest){savedEmailPreference=previous;input.checked=previous;hint.textContent="Could not save the preference. Please try again.";}
 }finally{if(user?.id===callerId&&token===preferenceRequest)input.disabled=false;}
}

function optionFromDirectory(row){
 const fullLabel=String(row.label||"Conversation"),separator=fullLabel.lastIndexOf(" · ");
 const shortLabel=cohortDirectKinds.has(row.room_type)&&separator>0?fullLabel.slice(0,separator):fullLabel;
 return {label:shortLabel,shortLabel,fullLabel,kind:row.room_type,args:{p_cohort_id:row.cohort_id,p_group_id:row.group_id,p_peer_id:row.peer_id},pinned:row.pinned===true,room:row.room_id?{id:row.room_id}:null,last:row.last_created_at?{body:row.last_body||"",sender_id:row.last_sender_id,created_at:row.last_created_at}:null};
}
// Direct contacts use their names alone unless two entries would become
// indistinguishable. Groups and administrator role labels stay unchanged.
function updateOptionLabels(){
 const counts=new Map();
 for(const o of options){const key=o.shortLabel.toLowerCase();counts.set(key,(counts.get(key)||0)+1);}
 for(const o of options)o.label=counts.get(o.shortLabel.toLowerCase())>1?o.fullLabel:o.shortLabel;
}
function sortOptions(){
 const rank={group:0,mentors_cohort:1,mentor_support:2,mentor:3};
 options.sort((a,b)=>(role==="mentor"?(rank[a.kind]??99)-(rank[b.kind]??99):0)|| (a.pinned===b.pinned?((new Date(b.last?.created_at||0)-new Date(a.last?.created_at||0))||((a.kind===b.kind?0:a.kind==="group"?-1:b.kind==="group"?1:0))||a.label.localeCompare(b.label)):(a.pinned?-1:1)));
}
async function loadOptions(){
 if(!user)return;
 const callerId=user.id;
 status("Loading conversations...");
 const {data,error}=await db.rpc("list_portal_chat_options");if(error)throw error;
 if(user?.id!==callerId)return;
 options=(data||[]).filter(row=>allowedDirectoryRow(row)).map(optionFromDirectory);
 updateOptionLabels();sortOptions();renderList();status(options.length?"":"No conversations are available yet.");
}
function renderList(){
 const host=$("chat-room-options");
 const query=$("chat-search").value.trim().toLowerCase();
 const visible=options.map((o,i)=>({o,i})).filter(({o})=>(role!=="mentor"||o.kind!=="mentor"||Boolean(o.last))&&(!newChatMode||!o.last)&&(!query||o.fullLabel.toLowerCase().includes(query)));
 host.innerHTML=visible.length?visible.map(({o,i})=>'<button type="button" class="chat-conversation '+(activeOption===o?'active':'')+'" data-chat-option="'+i+'"><span class="chat-avatar">'+esc((o.label||"C").trim().slice(0,1).toUpperCase())+'</span><span class="chat-conversation-copy"><strong>'+esc(o.label)+'</strong><small>'+esc(o.last?(o.last.sender_id===user.id?"You: ":"")+o.last.body:"Start a conversation")+'</small></span><time>'+esc(stamp(o.last?.created_at))+'</time></button>').join("") :'<p class="muted">No matching conversations.</p>';
}
async function activateConversation(opt,roomId,pendingReply=null){
 const callerId=user.id;
 if(activeRoom?.id!==roomId)rememberDraft();
 stopRefresh();opt.room={id:roomId};activeOption=opt;activeRoom=opt.room;
 newChatMode=false;replyTarget=pendingReply;pinnedOpen=false;
 $("chat-new-chat").textContent="New chat";$("chat-room-title").textContent=opt.label;
 $("chat-pinned-panel").classList.add("hidden");$("chat-pinned-toggle").textContent="📌 Pinned";
 $("chat-messages").innerHTML="";$("chat-pinned-list").innerHTML="";
 $("chat-message-input").value=drafts.get(roomId)||"";renderReplyPreview();
 $("chat-conversation-view").classList.remove("hidden");$("chat-list-view").classList.add("hidden");
 if(pendingReply)$("chat-message-input").focus();
 await loadMessages();
 if(activeRoom?.id===roomId&&user?.id===callerId){status("");refreshTimer=setInterval(()=>loadMessages().catch(e=>status(e.message,true)),5000);}
}
async function selectOption(index){
 const opt=options[index];if(!opt||!user)return;
 const callerId=user.id,token=++navigationToken;status("Opening conversation...");
 // Revalidate even a previously opened room: assignments may have changed.
 const {data,error}=await db.rpc("get_or_create_chat_room",{p_cohort_id:opt.args.p_cohort_id||null,p_group_id:opt.args.p_group_id||null,p_peer_id:opt.args.p_peer_id||null,p_room_type:opt.kind});
 if(user?.id!==callerId||token!==navigationToken||$("chat-panel").classList.contains("hidden"))return;
 if(error)throw error;
 await activateConversation(opt,data);
}
async function beginPrivateReply(messageId){
 if(!activeRoom||!user||!groupKinds.has(activeOption?.kind))return;
 const message=$("chat-message-"+messageId);if(!message)return;
 const pending={id:messageId,senderName:message.querySelector(".chat-sender")?.textContent||"Member",body:message.querySelector(":scope > p")?.textContent||"",private:true};
 const sourceRoom=activeRoom.id,callerId=user.id,token=++navigationToken;
 status("Opening private conversation...");
 const {data,error}=await db.rpc("get_or_create_private_reply_room",{p_message_id:messageId});
 if(user?.id!==callerId||activeRoom?.id!==sourceRoom||token!==navigationToken||$("chat-panel").classList.contains("hidden"))return;
 if(error)throw error;
 const row=Array.isArray(data)?data[0]:data;if(!row?.room_id||!allowedDirectoryRow(row,true)||(role==="mentor"&&row.room_type==="mentor"&&activeOption?.kind!=="group"))throw new Error("A private reply is not available.");
 const next=optionFromDirectory(row);
 let opt=options.find(o=>o.room?.id===row.room_id||o.kind===next.kind&&o.args.p_cohort_id===next.args.p_cohort_id&&o.args.p_peer_id===next.args.p_peer_id&&o.args.p_group_id===next.args.p_group_id);
 if(!opt){opt=next;options.push(opt);}else Object.assign(opt,next);
 updateOptionLabels();
 pending.adminTeam=next.kind==="admin_support"||next.kind==="mentor_support";
 await activateConversation(opt,row.room_id,pending);
}
function dateKey(value){const d=new Date(value);return [d.getFullYear(),d.getMonth(),d.getDate()].join("-");}
function dateHeading(value){const d=new Date(value),today=new Date(),yesterday=new Date();yesterday.setDate(today.getDate()-1);if(dateKey(d)===dateKey(today))return "Today";if(dateKey(d)===dateKey(yesterday))return "Yesterday";return d.toLocaleDateString([],{weekday:"long",day:"numeric",month:"long",year:"numeric"});}
function messageTime(value){return new Date(value).toLocaleTimeString([],{hour:"numeric",minute:"2-digit"});}
async function loadMessages(){
 if(!activeRoom||!user)return;
 const roomId=activeRoom.id,callerId=user.id;
 const {data,error}=await db.from("chat_messages").select("id,sender_id,body,created_at,reply_to_message_id").eq("room_id",roomId).order("created_at",{ascending:true}).limit(300);if(error)throw error;
 if(activeRoom?.id!==roomId||user?.id!==callerId)return;
 const rows=data||[];
 const replyIds=rows.filter(m=>m.reply_to_message_id).map(m=>m.id);
 const [nameResult,pinResult,starResult,privateResult,quoteResult]=await Promise.all([
  db.rpc("get_chat_sender_names",{p_room_id:roomId}),
  db.from("chat_message_pins").select("message_id,pinned_at").eq("room_id",roomId).order("pinned_at",{ascending:false}),
  db.from("chat_message_stars").select("message_id").eq("user_id",callerId),
  groupKinds.has(activeOption?.kind)?db.rpc("list_chat_private_reply_senders",{p_room_id:roomId}):{data:[]},
  replyIds.length?db.rpc("get_chat_reply_quotes",{p_room_id:roomId,p_message_ids:replyIds}):{data:[]}
 ]);
 if(activeRoom?.id!==roomId||user?.id!==callerId)return;
 if(nameResult.error)throw nameResult.error;if(pinResult.error)throw pinResult.error;if(starResult.error)throw starResult.error;if(privateResult.error)throw privateResult.error;if(quoteResult.error)throw quoteResult.error;
 const privateSenders=new Set((privateResult.data||[]).map(p=>p.sender_id));
 const quotes=new Map((quoteResult.data||[]).map(q=>[q.message_id,q]));
 const names=new Map((nameResult.data||[]).map(p=>[p.sender_id,p.full_name]));
 const pinned=new Set((pinResult.data||[]).map(p=>p.message_id)),starred=new Set((starResult.data||[]).map(p=>p.message_id));
 const pinnedRows=rows.filter(m=>pinned.has(m.id));
 const pinnedPanel=$("chat-pinned-list");
 pinnedPanel.innerHTML=pinnedRows.length? pinnedRows.map(m=>'<button type="button" data-scroll-message="'+esc(m.id)+'"><strong>'+esc(names.get(m.sender_id)||"Member")+':</strong> '+esc(m.body.slice(0,140))+'</button>').join(""):'<p class="muted">No pinned messages in this conversation.</p>';
 $("chat-pinned-toggle").textContent="📌 Pinned ("+pinnedRows.length+")";
 let lastDate="",html="";
 for(const m of rows){
  const key=dateKey(m.created_at);
  if(key!==lastDate){html+='<div class="chat-date-separator"><span>'+esc(dateHeading(m.created_at))+'</span></div>';lastDate=key;}
  const isPinned=pinned.has(m.id),isStarred=starred.has(m.id),quoted=quotes.get(m.id);
  const quoteHtml=quoted?'<div class="chat-reply-quote">'+(quoted.is_private_reply?'<small>Private reply</small>':'')+'<strong>'+esc(quoted.sender_id===callerId?"You":quoted.sender_name||"Member")+'</strong><span>'+esc(quoted.body)+'</span></div>':m.reply_to_message_id?'<div class="chat-reply-quote"><span>Original message unavailable</span></div>':'';
  const privateButton=privateSenders.has(m.sender_id)&&m.sender_id!==callerId?'<button type="button" data-private-reply-message="'+esc(m.id)+'">Reply privately</button>':'';
  html+='<article id="chat-message-'+esc(m.id)+'" class="chat-message '+(m.sender_id===user.id?'mine':'')+(isPinned?' is-pinned':'')+'"><strong class="chat-sender">'+esc(m.sender_id===user.id?"You":names.get(m.sender_id)||"Name unavailable")+'</strong>'+quoteHtml+'<p>'+esc(m.body)+'</p><div class="chat-message-footer"><time>'+esc(messageTime(m.created_at))+'</time><div class="chat-message-actions"><button type="button" data-reply-message="'+esc(m.id)+'">↩ Reply</button>'+privateButton+'<button type="button" data-star-message="'+esc(m.id)+'" aria-label="'+(isStarred?'Unstar':'Star')+' message" title="'+(isStarred?'Remove star':'Star message')+'">'+(isStarred?'★ Starred':'☆ Star')+'</button><button type="button" data-pin-message="'+esc(m.id)+'" aria-label="'+(isPinned?'Unpin':'Pin')+' message" title="'+(isPinned?'Unpin message':'Pin message')+'">'+(isPinned?'📌 Unpin':'📌 Pin')+'</button></div></div></article>';
 }
 const host=$("chat-messages");
 host.innerHTML=html||'<p class="chat-empty">No messages yet. Start the conversation.</p>';
 host.scrollTop=host.scrollHeight;
 const current=options.find(o=>o.room?.id===roomId);if(current){current.last=rows[rows.length-1]||null;sortOptions();renderList();}
}
function renderReplyPreview(){const host=$("chat-reply-preview");if(!host)return;host.classList.toggle("hidden",!replyTarget);if(replyTarget)host.innerHTML='<div><strong>'+(replyTarget.private?"Replying privately to ":"Replying to ")+esc(replyTarget.senderName)+'</strong><span>'+esc(replyTarget.body.slice(0,180))+'</span>'+(replyTarget.adminTeam?'<small>Visible to the participant and administrator team.</small>':'')+'</div><button type="button" id="chat-cancel-reply" aria-label="Cancel reply">×</button>';else host.innerHTML="";}
function beginReply(messageId){const el=$("chat-message-"+messageId);if(!el)return;const sender=el.querySelector(".chat-sender")?.textContent||"Member",body=el.querySelector(":scope > p")?.textContent||"";replyTarget={id:messageId,senderName:sender,body};renderReplyPreview();$("chat-message-input").focus();}
async function toggleStar(messageId){
 const {data,error}=await db.from("chat_message_stars").select("message_id").eq("message_id",messageId).eq("user_id",user.id).maybeSingle();if(error)throw error;
 if(data){const r=await db.from("chat_message_stars").delete().eq("message_id",messageId).eq("user_id",user.id);if(r.error)throw r.error;}
 else{const r=await db.from("chat_message_stars").insert({message_id:messageId,user_id:user.id});if(r.error)throw r.error;}
 await loadMessages();
}
async function togglePin(messageId){
 const {data,error}=await db.from("chat_message_pins").select("message_id").eq("message_id",messageId).maybeSingle();if(error)throw error;
 if(data){const r=await db.from("chat_message_pins").delete().eq("message_id",messageId);if(r.error)throw r.error;}
 else{
  const {count,error:countError}=await db.from("chat_message_pins").select("message_id",{count:"exact",head:true}).eq("room_id",activeRoom.id);
  if(countError)throw countError;
  if((count||0)>=3){status("This conversation already has three pinned messages. Unpin one before adding another.",true);return;}
  const r=await db.from("chat_message_pins").insert({message_id:messageId,room_id:activeRoom.id,pinned_by:user.id});if(r.error)throw r.error;
 }
 await loadMessages();
}
async function sendMessage(e){
 e.preventDefault();if(!activeRoom)return status("Choose a conversation first.",true);
 const input=$("chat-message-input"),body=input.value.trim();if(!body)return;
 if(role==="mentor"&&activeOption?.kind==="mentor"&&!activeOption.last&&!replyTarget?.private)return status("Use Reply privately on your mentee’s group message first.",true);
 const button=$("chat-compose").querySelector("button"),roomId=activeRoom.id,callerId=user.id,target=replyTarget;button.disabled=true;
 try{const payload={room_id:roomId,sender_id:callerId,body,reply_to_message_id:target?.id||null};const {error}=await db.from("chat_messages").insert(payload);if(error)throw error;if(user?.id!==callerId)return;if(activeRoom?.id!==roomId){if(drafts.get(roomId)?.trim()===body)drafts.delete(roomId);return;}if(input.value.trim()===body)input.value="";if(replyTarget===target)replyTarget=null;renderReplyPreview();await loadMessages();if(activeRoom?.id===roomId)status("Message sent.");}
 catch(err){status(err.message,true);}finally{button.disabled=false;}
}
function showList(){rememberDraft();clearConversation();newChatMode=false;$("chat-new-chat").textContent="New chat";$("chat-conversation-view").classList.add("hidden");$("chat-list-view").classList.remove("hidden");loadOptions().catch(e=>status(e.message,true));}
function bind(){
 $("chat-email-notifications")?.addEventListener("change",saveEmailPreference);
 $("chat-search").addEventListener("input",renderList);
 $("open-chats").addEventListener("click",open);$("chat-new-chat").addEventListener("click",()=>{if(role==="mentor")return;newChatMode=!newChatMode;$("chat-new-chat").textContent=newChatMode?"All chats":"New chat";renderList();});$("chat-close").addEventListener("click",close);$("chat-back").addEventListener("click",showList);
 $("chat-room-options").addEventListener("click",e=>{const b=e.target.closest("[data-chat-option]");if(b)selectOption(Number(b.dataset.chatOption)).catch(x=>status(x.message,true));});
 $("chat-compose").addEventListener("submit",sendMessage);
 $("chat-pinned-toggle").addEventListener("click",()=>{pinnedOpen=!pinnedOpen;$("chat-pinned-panel").classList.toggle("hidden",!pinnedOpen);});
 $("chat-pinned-list").addEventListener("click",e=>{const b=e.target.closest("[data-scroll-message]");if(b){$("chat-pinned-panel").classList.add("hidden");pinnedOpen=false;$("chat-message-"+b.dataset.scrollMessage)?.scrollIntoView({behavior:"smooth",block:"center"});}});
 $("chat-reply-preview").addEventListener("click",e=>{if(e.target.closest("#chat-cancel-reply")){if(role==="mentor"&&activeOption?.kind==="mentor"&&!activeOption.last&&replyTarget?.private){showList();return;}replyTarget=null;renderReplyPreview();}});
 $("chat-messages").addEventListener("click",e=>{const star=e.target.closest("[data-star-message]"),pin=e.target.closest("[data-pin-message]"),reply=e.target.closest("[data-reply-message]"),privateReply=e.target.closest("[data-private-reply-message]");const task=privateReply?beginPrivateReply(privateReply.dataset.privateReplyMessage):star?toggleStar(star.dataset.starMessage):pin?togglePin(pin.dataset.pinMessage):reply?beginReply(reply.dataset.replyMessage):null;if(task?.catch)task.catch(err=>status(err.message,true));});
}
window.addEventListener("gk:portal-ready",e=>{if(user&&(user.id!==e.detail?.user?.id||role!==e.detail?.role)){close();resetEmailPreference();drafts.clear();options=[];renderList();}db=window.GK_PORTAL_DB;user=e.detail?.user;role=e.detail?.role;syncNewChatButton();$("chat-widget").classList.remove("hidden");if(!window.GK_CHAT_BOUND){bind();db.auth.onAuthStateChange(event=>{if(event==="SIGNED_OUT"){close();resetEmailPreference();drafts.clear();user=null;role=null;options=[];renderList();}});window.GK_CHAT_BOUND=true;}});
})();
