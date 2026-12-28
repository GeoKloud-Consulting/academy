const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const code = fs.readFileSync('portal/chat.js','utf8');
const elements = new Map();
const handlers = new Map();
function getElementById(id) {
 if (!elements.has(id)) {
  const classes = new Set();
  elements.set(id,{value:'',innerHTML:'',textContent:'',classList:{
   add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x),
   toggle:(x,on)=>on===undefined?(classes.has(x)?classes.delete(x):classes.add(x)):(on?classes.add(x):classes.delete(x))
  },addEventListener:(event,fn)=>handlers.set(id+':'+event,fn)});
 }
 return elements.get(id);
}
let opts = [
 {label:'Mentors only · Cohort 3',room_type:'mentors_cohort',cohort_id:'c3',pinned:true},
 {label:'Kingsley Group · Cohort 3',room_type:'group',cohort_id:'c3',group_id:'g1',pinned:false},
 {label:'Mentee One · Cohort 3',room_type:'mentor',cohort_id:'c3',peer_id:'m1',room_id:'r1',last_sender_id:'m1',last_body:'Hello',last_created_at:'2026-12-27T09:00:00Z'},
 {label:'Mentee Two · Cohort 3',room_type:'mentor',cohort_id:'c3',peer_id:'m2'},
 {label:'Administrator',room_type:'mentor_support'},
 {label:'General Cohort Chat · Cohort 3',room_type:'cohort',cohort_id:'c3',pinned:true},
 {label:'Alex · Cohort 3',room_type:'mentor_peer',cohort_id:'c3',peer_id:'alex'},
 {label:'Alex · Cohort 4',room_type:'mentor_peer',cohort_id:'c4',peer_id:'alex'}
];
const rpcCalls=[];
let user={id:'mentor1'},signout,emailPreference=true;
const db={auth:{onAuthStateChange:cb=>{signout=cb}},rpc:async (name,args)=>{
 rpcCalls.push({name,args});
 if(name==='get_chat_email_preference')return {data:emailPreference};
 if(name==='set_chat_email_preference'){emailPreference=args.p_enabled;return {data:emailPreference};}
 if(name==='list_portal_chat_options')return {data:opts};
 if(name==='get_or_create_chat_room')return {data:'r1'};
 if(name==='get_chat_sender_names'||name==='list_chat_private_reply_senders')return {data:[]};
 throw new Error(name);
},from:()=>{const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,then:resolve=>resolve({data:[]})};return q}};
const window={GK_PORTAL_DB:db,addEventListener:(name,cb)=>handlers.set(name,cb)};
const ctx={window,document:{getElementById},setInterval:()=>1,clearInterval:()=>{}};
(async ()=>{
 vm.runInNewContext(code,ctx);
 handlers.get('gk:portal-ready')({detail:{user,role:'mentor'}});
 handlers.get('open-chats:click')();
 await new Promise(resolve=>setImmediate(resolve));
 const pref=getElementById('chat-email-notifications');
 assert.equal(pref.checked,true);assert.equal(pref.disabled,false);
 pref.checked=false;
 await handlers.get('chat-email-notifications:change')();
 assert.equal(emailPreference,false);
 assert.equal(pref.checked,false);assert.equal(pref.disabled,false);
 let html=getElementById('chat-room-options').innerHTML;
 assert.ok(html.indexOf('Kingsley Group')<html.indexOf('Mentors only'));
 assert.ok(html.indexOf('Mentors only')<html.indexOf('Mentee One'));
 assert.ok(html.includes('Mentors only · Cohort 3'));
 assert.ok(html.includes('Kingsley Group · Cohort 3'));
 assert.ok(html.includes('<strong>Mentee One</strong>'));
 assert.ok(!html.includes('<strong>Mentee Two</strong>'));
 assert.ok(!html.includes('Mentee One · Cohort 3'));
 assert.ok(!html.includes('Mentee Two · Cohort 3'));
 assert.ok(html.includes('<strong>Administrator</strong>'));
 assert.ok(!html.includes('Alex · Cohort 3'));
 assert.ok(!html.includes('Alex · Cohort 4'));
 assert.ok(getElementById('chat-new-chat').classList.contains('hidden'));
 assert.ok(!html.includes('General Cohort Chat'));
 assert.ok(!html.includes('Cohort 1'));
 getElementById('chat-search').value='mentee two';
 handlers.get('chat-search:input')();
 html=getElementById('chat-room-options').innerHTML;
 assert.ok(!html.includes('Mentee Two'));assert.ok(!html.includes('Mentee One'));
 getElementById('chat-search').value='';
 handlers.get('chat-search:input')();
 handlers.get('chat-new-chat:click')();
 html=getElementById('chat-room-options').innerHTML;
 assert.ok(html.includes('Mentee One'));assert.ok(!html.includes('Mentee Two'));
 handlers.get('chat-new-chat:click')();
 handlers.get('chat-room-options:click')({target:{closest:()=>({dataset:{chatOption:'3'}})}});
 await new Promise(resolve=>setImmediate(resolve));
 const args=rpcCalls.find(x=>x.name==='get_or_create_chat_room').args;
 assert.equal(getElementById('chat-room-title').textContent,'Mentee One');
 assert.equal(args.p_room_type,'mentor');assert.equal(args.p_cohort_id,'c3');assert.equal(args.p_peer_id,'m1');
 signout('SIGNED_OUT');
 assert.equal(getElementById('chat-messages').innerHTML,'');assert.ok(!getElementById('chat-room-options').innerHTML.includes('Mentee One'));assert.ok(getElementById('chat-panel').classList.contains('hidden'));
 // A real mentee session must use the same list and conversation controls.
 user={id:'mentee1'};emailPreference=true;
 opts=[
  {label:'General Cohort Chat · Cohort 3',room_type:'cohort',cohort_id:'c3',pinned:true},
  {label:'Group B · Cohort 3',room_type:'group',cohort_id:'c3',group_id:'g1'},
  {label:'Kingsley · Cohort 3',room_type:'mentor',cohort_id:'c3',peer_id:'mentor1'},
  {label:'Mentee Two · Cohort 3',room_type:'mentee_peer',cohort_id:'c3',peer_id:'mentee2'},
  {label:'Administrator',room_type:'admin_support'},
  {label:'Mentors only · Cohort 3',room_type:'mentors_cohort',cohort_id:'c3',room_id:'forbidden',last_body:'PRIVATE MENTOR CHAT',last_created_at:'2026-12-27T10:00:00Z'}
 ];
 handlers.get('gk:portal-ready')({detail:{user,role:'mentee'}});
 handlers.get('open-chats:click')();
 await new Promise(resolve=>setImmediate(resolve));
 html=getElementById('chat-room-options').innerHTML;
 assert.ok(html.indexOf('General Cohort Chat')<html.indexOf('Group B'));
 assert.ok(html.includes('Group B · Cohort 3'));
 assert.ok(html.includes('<strong>Kingsley</strong>'));
 assert.ok(html.includes('<strong>Mentee Two</strong>'));
 assert.ok(html.includes('<strong>Administrator</strong>'));
 assert.ok(!html.includes('Mentors only'));assert.ok(!html.includes('PRIVATE MENTOR CHAT'));
 assert.ok(!getElementById('chat-new-chat').classList.contains('hidden'));
 assert.equal(pref.checked,true);assert.equal(pref.disabled,false);
 handlers.get('chat-room-options:click')({target:{closest:()=>({dataset:{chatOption:'1'}})}});
 await new Promise(resolve=>setImmediate(resolve));
 const groupArgs=rpcCalls.filter(x=>x.name==='get_or_create_chat_room').at(-1).args;
 assert.equal(groupArgs.p_room_type,'group');assert.equal(groupArgs.p_group_id,'g1');
 assert.equal(getElementById('chat-room-title').textContent,'Group B · Cohort 3');
 assert.equal(getElementById('chat-conversation-view').classList.contains('hidden'),false);
 assert.equal(getElementById('chat-list-view').classList.contains('hidden'),true);
 signout('SIGNED_OUT');
 console.log('Chat directory UI smoke tests passed for mentor and mentee.');
})().catch(e=>{console.error(e);process.exitCode=1});
