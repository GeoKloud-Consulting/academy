(() => {
"use strict";
let db,user,activeRoom=null,activeOption=null,refreshTimer=null,options=[],newChatMode=false,replyTarget=null,pinnedOpen=false;
const $=id=>document.getElementById(id);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const stamp=value=>{if(!value)return "";const d=new Date(value),now=new Date();return d.toDateString()===now.toDateString()?d.toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}):d.toLocaleDateString([], {day:"numeric",month:"short"});};
function status(t,error=false){$("chat-status").textContent=t;$("chat-status").classList.toggle("error",error);}
function stopRefresh(){if(refreshTimer){clearInterval(refreshTimer);refreshTimer=null;}}
function clearConversation(){activeRoom=null;activeOption=null;replyTarget=null;pinnedOpen=false;stopRefresh();$("chat-messages").innerHTML="";$("chat-pinned-list").innerHTML="";$("chat-message-input").value="";renderReplyPreview();}
function open(){
 clearConversation();options=[];newChatMode=false;$("chat-search").value="";$("chat-new-chat").textContent="New chat";renderList();
 $("chat-panel").classList.remove("hidden");$("chat-widget").classList.add("chat-open");$("chat-conversation-view").classList.add("hidden");$("chat-list-view").classList.remove("hidden");
 loadOptions().catch(e=>status(e.message,true));
}
function close(){clearConversation();$("chat-panel").classList.add("hidden");$("chat-widget").classList.remove("chat-open");}
function optionFromDirectory(row){
 return {label:row.label,kind:row.room_type,args:{p_cohort_id:row.cohort_id,p_group_id:row.group_id,p_peer_id:row.peer_id},pinned:row.pinned===true,room:row.room_id?{id:row.room_id}:null,last:row.last_created_at?{body:row.last_body||"",sender_id:row.last_sender_id,created_at:row.last_created_at}:null};
}
function sortOptions(){
 options.sort((a,b)=>a.pinned===b.pinned?((new Date(b.last?.created_at||0)-new Date(a.last?.created_at||0))||((a.kind===b.kind?0:a.kind==="group"?-1:b.kind==="group"?1:0))||a.label.localeCompare(b.label)):(a.pinned?-1:1));
}
async function loadOptions(){
 if(!user)return;
 const callerId=user.id;
 status("Loading conversations...");
 const {data,error}=await db.rpc("list_portal_chat_options");if(error)throw error;
 if(user?.id!==callerId)return;
 options=(data||[]).map(optionFromDirectory);
 sortOptions();renderList();status(options.length?"":"No conversations are available yet.");
}
function renderList(){
 const host=$("chat-room-options");
 const query=$("chat-search").value.trim().toLowerCase();
 const visible=options.map((o,i)=>({o,i})).filter(({o})=>(!newChatMode||!o.last)&&(!query||o.label.toLowerCase().includes(query)));
 host.innerHTML=visible.length?visible.map(({o,i})=>'<button type="button" class="chat-conversation '+(activeOption===o?'active':'')+'" data-chat-option="'+i+'"><span class="chat-avatar">'+esc((o.label||"C").trim().slice(0,1).toUpperCase())+'</span><span class="chat-conversation-copy"><strong>'+esc(o.label)+'</strong><small>'+esc(o.last?(o.last.sender_id===user.id?"You: ":"")+o.last.body:"Start a conversation")+'</small></span><time>'+esc(stamp(o.last?.created_at))+'</time></button>').join("") :'<p class="muted">No matching conversations.</p>';
}
async function selectOption(index){
 const opt=options[index];if(!opt)return;
 const callerId=user.id;activeOption=opt;status("Opening conversation...");
 // Revalidate even a previously opened room: assignments may have changed.
 const {data,error}=await db.rpc("get_or_create_chat_room",{p_cohort_id:opt.args.p_cohort_id||null,p_group_id:opt.args.p_group_id||null,p_peer_id:opt.args.p_peer_id||null,p_room_type:opt.kind});
 if(user?.id!==callerId||activeOption!==opt||$("chat-panel").classList.contains("hidden"))return;
 if(error){activeOption=null;throw error;}
 opt.room={id:data};
 activeRoom=opt.room;newChatMode=false;replyTarget=null;pinnedOpen=false;$("chat-new-chat").textContent="New chat";$("chat-room-title").textContent=opt.label;$("chat-pinned-panel").classList.add("hidden");$("chat-pinned-toggle").textContent="📌 Pinned";renderReplyPreview();
 $("chat-conversation-view").classList.remove("hidden");$("chat-list-view").classList.add("hidden");
 stopRefresh();await loadMessages();if(activeRoom?.id===data&&user?.id===callerId){status("");refreshTimer=setInterval(()=>loadMessages().catch(e=>status(e.message,true)),5000);}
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
 const [nameResult,pinResult,starResult]=await Promise.all([
  db.rpc("get_chat_sender_names",{p_room_id:roomId}),
  db.from("chat_message_pins").select("message_id,pinned_at").eq("room_id",roomId).order("pinned_at",{ascending:false}),
  db.from("chat_message_stars").select("message_id").eq("user_id",callerId)
 ]);
 if(activeRoom?.id!==roomId||user?.id!==callerId)return;
 if(nameResult.error)throw nameResult.error;if(pinResult.error)throw pinResult.error;if(starResult.error)throw starResult.error;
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
  const isPinned=pinned.has(m.id),isStarred=starred.has(m.id),quoted=rows.find(x=>x.id===m.reply_to_message_id);
  html+='<article id="chat-message-'+esc(m.id)+'" class="chat-message '+(m.sender_id===user.id?'mine':'')+(isPinned?' is-pinned':'')+'"><strong class="chat-sender">'+esc(m.sender_id===user.id?"You":names.get(m.sender_id)||"Name unavailable")+'</strong>'+(quoted?'<div class="chat-reply-quote"><strong>'+esc(quoted.sender_id===user.id?"You":names.get(quoted.sender_id)||"Member")+'</strong><span>'+esc(quoted.body.slice(0,220))+'</span></div>':'')+'<p>'+esc(m.body)+'</p><div class="chat-message-footer"><time>'+esc(messageTime(m.created_at))+'</time><div class="chat-message-actions"><button type="button" data-reply-message="'+esc(m.id)+'">↩ Reply</button><button type="button" data-star-message="'+esc(m.id)+'" aria-label="'+(isStarred?'Unstar':'Star')+' message" title="'+(isStarred?'Remove star':'Star message')+'">'+(isStarred?'★ Starred':'☆ Star')+'</button><button type="button" data-pin-message="'+esc(m.id)+'" aria-label="'+(isPinned?'Unpin':'Pin')+' message" title="'+(isPinned?'Unpin message':'Pin message')+'">'+(isPinned?'📌 Unpin':'📌 Pin')+'</button></div></div></article>';
 }
 const host=$("chat-messages");
 host.innerHTML=html||'<p class="chat-empty">No messages yet. Start the conversation.</p>';
 host.scrollTop=host.scrollHeight;
 const current=options.find(o=>o.room?.id===roomId);if(current){current.last=rows[rows.length-1]||null;sortOptions();renderList();}
}
function renderReplyPreview(){const host=$("chat-reply-preview");if(!host)return;host.classList.toggle("hidden",!replyTarget);if(replyTarget)host.innerHTML='<div><strong>Replying to '+esc(replyTarget.senderName)+'</strong><span>'+esc(replyTarget.body.slice(0,180))+'</span></div><button type="button" id="chat-cancel-reply" aria-label="Cancel reply">×</button>';else host.innerHTML="";}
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
 const button=$("chat-compose").querySelector("button");button.disabled=true;
 try{const payload={room_id:activeRoom.id,sender_id:user.id,body,reply_to_message_id:replyTarget?.id||null};const {error}=await db.from("chat_messages").insert(payload);if(error)throw error;input.value="";replyTarget=null;renderReplyPreview();await loadMessages();status("Message sent.");}
 catch(err){status(err.message,true);}finally{button.disabled=false;}
}
function showList(){clearConversation();newChatMode=false;$("chat-new-chat").textContent="New chat";$("chat-conversation-view").classList.add("hidden");$("chat-list-view").classList.remove("hidden");loadOptions().catch(e=>status(e.message,true));}
function bind(){
 $("chat-search").addEventListener("input",renderList);
 $("open-chats").addEventListener("click",open);$("chat-new-chat").addEventListener("click",()=>{newChatMode=!newChatMode;$("chat-new-chat").textContent=newChatMode?"All chats":"New chat";renderList();});$("chat-close").addEventListener("click",close);$("chat-back").addEventListener("click",showList);
 $("chat-room-options").addEventListener("click",e=>{const b=e.target.closest("[data-chat-option]");if(b)selectOption(Number(b.dataset.chatOption)).catch(x=>status(x.message,true));});
 $("chat-compose").addEventListener("submit",sendMessage);
 $("chat-pinned-toggle").addEventListener("click",()=>{pinnedOpen=!pinnedOpen;$("chat-pinned-panel").classList.toggle("hidden",!pinnedOpen);});
 $("chat-pinned-list").addEventListener("click",e=>{const b=e.target.closest("[data-scroll-message]");if(b){$("chat-pinned-panel").classList.add("hidden");pinnedOpen=false;$("chat-message-"+b.dataset.scrollMessage)?.scrollIntoView({behavior:"smooth",block:"center"});}});
 $("chat-reply-preview").addEventListener("click",e=>{if(e.target.closest("#chat-cancel-reply")){replyTarget=null;renderReplyPreview();}});
 $("chat-messages").addEventListener("click",e=>{const star=e.target.closest("[data-star-message]"),pin=e.target.closest("[data-pin-message]"),reply=e.target.closest("[data-reply-message]");const task=star?toggleStar(star.dataset.starMessage):pin?togglePin(pin.dataset.pinMessage):reply?beginReply(reply.dataset.replyMessage):null;if(task?.catch)task.catch(err=>status(err.message,true));});
}
window.addEventListener("gk:portal-ready",e=>{if(user&&user.id!==e.detail?.user?.id){close();options=[];renderList();}db=window.GK_PORTAL_DB;user=e.detail?.user;$("chat-widget").classList.remove("hidden");if(!window.GK_CHAT_BOUND){bind();db.auth.onAuthStateChange(event=>{if(event==="SIGNED_OUT"){close();user=null;options=[];renderList();}});window.GK_CHAT_BOUND=true;}});
})();