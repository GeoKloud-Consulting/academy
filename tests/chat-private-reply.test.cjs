const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const els=new Map(),handlers=new Map();
function el(id){
 if(!els.has(id)){
  const classes=new Set();
  const node={innerHTML:'',value:'',textContent:'',focus(){},classList:{
   add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x),
   toggle:(x,on)=>on===undefined?(classes.has(x)?classes.delete(x):classes.add(x)):(on?classes.add(x):classes.delete(x))
  },addEventListener:(event,fn)=>handlers.set(id+':'+event,fn),querySelector:selector=>{
   if(id==='chat-message-original')return {textContent:selector==='.chat-sender'?'Samson':'Group question'};
   if(id==='chat-compose')return node.sendButton||(node.sendButton={disabled:false});
   return null;
  }};
  els.set(id,node);
 }
 return els.get(id);
}
const group={label:'Group A · Cohort 3',room_type:'group',cohort_id:'c3',group_id:'g1',peer_id:null,pinned:true,room_id:'group'};
const direct={label:'Samson · Cohort 3',room_type:'mentor',cohort_id:'c3',group_id:null,peer_id:'samson',pinned:false,room_id:'direct'};
const original={id:'original',sender_id:'samson',body:'Group question',created_at:'2026-12-27T09:00:00Z',reply_to_message_id:null};
const own={id:'own',sender_id:'kingsley',body:'My own message',created_at:'2026-12-27T09:01:00Z',reply_to_message_id:null};
const received=[original,own];
const privateMessages=[],inserts=[],calls=[];
let signout;
const db={
 auth:{onAuthStateChange:cb=>{signout=cb}},
 async rpc(name,args){
  calls.push({name,args});
  if(name==='get_chat_email_preference')return {data:true};
  if(name==='list_portal_chat_options')return {data:[group,{...direct,...(privateMessages.length?{last_created_at:privateMessages.at(-1).created_at,last_body:privateMessages.at(-1).body,last_sender_id:privateMessages.at(-1).sender_id}:{})}]};
  if(name==='get_or_create_chat_room')return {data:args.p_room_type==='group'?'group':'direct'};
  if(name==='get_chat_sender_names')return {data:[{sender_id:'samson',full_name:'Samson'},{sender_id:'kingsley',full_name:'Kingsley'}]};
  if(name==='list_chat_private_reply_senders')return {data:[{sender_id:'samson'}]};
  if(name==='get_or_create_private_reply_room')return {data:[direct]};
  if(name==='get_chat_reply_quotes')return {data:privateMessages.map(m=>({message_id:m.id,source_message_id:'original',sender_id:'samson',sender_name:'Samson',body:'Group question',is_private_reply:true}))};
  throw Error(name);
 },
 from(table){
  let room;
  const q={select:()=>q,eq:(key,val)=>{if(key==='room_id')room=val;return q;},order:()=>q,limit:()=>q,
   then:resolve=>resolve({data:table==='chat_messages'?(room==='group'?received:privateMessages):[]}),
   insert:async payload=>{inserts.push(payload);privateMessages.push({...payload,id:'reply',created_at:'2026-12-27T09:02:00Z'});return {error:null};}};
  return q;
 }
};
const window={GK_PORTAL_DB:db,addEventListener:(event,fn)=>handlers.set(event,fn)};
const click=(id,selector,data)=>handlers.get(id+':click')({target:{closest:s=>s===selector?{dataset:data}:null}});
const flush=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
 vm.runInNewContext(fs.readFileSync('portal/chat.js','utf8'),{window,document:{getElementById:el},setInterval:()=>1,clearInterval:()=>{}});
 handlers.get('gk:portal-ready')({detail:{user:{id:'kingsley'},role:'mentor'}});
 handlers.get('open-chats:click')();
 await flush();
 assert.doesNotMatch(el('chat-room-options').innerHTML,/Samson/,'No inactive contact in mentor inbox');
 click('chat-room-options','[data-chat-option]',{chatOption:'0'});
 await flush();
 assert.match(el('chat-messages').innerHTML,/data-private-reply-message="original"/);
 assert.doesNotMatch(el('chat-messages').innerHTML,/data-private-reply-message="own"/);
 el('chat-message-input').value='Unsent group draft';
 click('chat-messages','[data-private-reply-message]',{privateReplyMessage:'original'});
 await flush();
 assert.equal(el('chat-room-title').textContent,'Samson');
 assert.match(el('chat-reply-preview').innerHTML,/Replying privately to Samson/);
 assert.match(el('chat-reply-preview').innerHTML,/Group question/);
 assert.equal(el('chat-message-input').value,'');
 assert.equal(calls.find(c=>c.name==='get_or_create_private_reply_room').args.p_message_id,'original');
 assert.equal(inserts.length,0,'Opening a private reply must not send a message');
 el('chat-message-input').value='Private answer';
 await handlers.get('chat-compose:submit')({preventDefault(){}});
 assert.equal(inserts.length,1);
 assert.equal(inserts[0].room_id,'direct');
 assert.equal(inserts[0].reply_to_message_id,'original');
 assert.equal(inserts[0].body,'Private answer');
 assert.match(el('chat-messages').innerHTML,/Private reply/);
 assert.match(el('chat-messages').innerHTML,/Group question/);
 assert.doesNotMatch(el('chat-messages').innerHTML,/data-private-reply-message=/);
 handlers.get('chat-back:click')();
 await flush();
 assert.match(el('chat-room-options').innerHTML,/Samson/,'Established private conversation remains accessible');
 click('chat-room-options','[data-chat-option]',{chatOption:'0'});
 await flush();
 assert.equal(el('chat-message-input').value,'Unsent group draft');
 signout('SIGNED_OUT');
 assert.equal(el('chat-message-input').value,'');
 assert.ok(el('chat-panel').classList.contains('hidden'));
 console.log('Private reply navigation, quoting, destination and draft checks passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
