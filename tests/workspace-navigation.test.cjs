const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Small DOM and Supabase doubles. Test the shared renderer and actual event
// functions without a live project or a browser dependency.
const nodes = new Map(), handlers = new Map(), calls = [];
let signout;
function node(id) {
  const classes = new Set(), events = new Map();
  return {id,value:'',textContent:'',innerHTML:'',hidden:false,disabled:false,files:[],
    events,classList:{add:v=>classes.add(v),remove:v=>classes.delete(v),contains:v=>classes.has(v),toggle:(v,on)=>on?classes.add(v):classes.delete(v)},
    addEventListener:(event,fn)=>events.set(event,fn),
    appendChild(n){n.parentElement=this;nodes.set(n.id,n);},
    querySelectorAll:()=>[],querySelector:()=>null,
    remove(){nodes.delete(this.id);},
    setAttribute(){},scrollIntoView(){}};
}
const get = id => {if (id==='content-workspace'&&!nodes.has(id)) return null;if(!nodes.has(id))nodes.set(id,node(id));return nodes.get(id)};
const document={getElementById:get,createElement:()=>node(''),querySelectorAll:()=>[]};
const cohort={id:'c1',name:'Cohort 3'}, shared={id:'l0',cohort_id:'c1',group_id:null,title:'Shared lesson',status:'published',week_number:1},
groupLesson={created_by:'mentor1',weekly_task:'Create a GIS map',id:'l1',cohort_id:'c1',group_id:'g1',title:'Group lesson',status:'published',week_number:2};
const group={id:'g1',cohort_id:'c1',name:'Group B',lead_mentor_id:'mentor1'};
const session={created_by:'mentor1',id:'s1',cohort_id:'c1',group_id:'g1',title:'Learning meeting',starts_at:'2027-01-02T10:00:00Z',ends_at:'2027-01-02T11:00:00Z',status:'scheduled'};
let currentRole='mentee',writes=[];
function from(table){
  const ops=[];
  const q={};
  for(const method of ['select','eq','neq','in','or','order','is','lt','gt','limit'])q[method]=(...args)=>{ops.push([method,...args]);return q;};
  q.single=()=>q;q.maybeSingle=()=>q;
  q.insert=payload=>{writes.push({table,payload});return q;};
  q.then=resolve=>{
    calls.push({table,ops:[...ops]});
    let data;
    if(table==='memberships')data=[{cohorts:cohort}];
    else if(table==='mentor_group_memberships')data=[{group_id:'g1',cohort_id:'c1',mentor_groups:{id:'g1',name:'Group B',lead_mentor_id:'mentor1'}}];
    else if(table==='cohorts')data=cohort;
    else if(table==='mentor_groups')data=ops.some(o=>o[0]==='eq'&&o[1]==='id')?group:[{...group,cohorts:cohort}];
    else if(table==='lessons')data=ops.some(o=>o[0]==='or'&&o[1].includes('g1'))?[shared,groupLesson]:[shared];
    else if(table==='learning_resources')data=[{id:'r1',title:'Guide',lesson_id:'l1',links:['https://example.com'],is_published:true}];
    else if(table==='live_sessions')data=[session];
    else if(table==='recordings')data=[{id:'rec1',session_id:'s1',title:'Session recording',recording_type:'link',external_url:'https://example.com',is_published:true}];
    if(table==='cohorts'&&!ops.some(o=>o[0]==='eq'))data=[cohort];
    return Promise.resolve(resolve({data,error:null}));
  };
  return q;
}
const db={from,auth:{onAuthStateChange:cb=>{signout=cb;}}};
const window={GK_PORTAL_DB:db,addEventListener:(e,fn)=>handlers.set(e,fn)};
const code=fs.readFileSync('portal/content.js','utf8').replace(/\}\)\(\);\s*$/, 'window._test={selectSection,renderContent,loadCohortContent};})();');
vm.runInNewContext(code,{window,document,URL,console});
const flush=()=>new Promise(resolve=>setImmediate(resolve));
async function login(role,id){
  currentRole=role;
  await handlers.get('gk:portal-ready')({detail:{role,user:{id}}});
  await flush();await flush();
}
function verifyCards(){
  const html=get('workspace-navigation').innerHTML;
  for(const section of ['lessons','tasks','resources','sessions','recordings']) assert.match(html,new RegExp('data-workspace-section="'+section+'"'));
  assert.match(html,/aria-pressed="true"/);
  const content=get('content-sections').innerHTML;
  assert.equal((content.match(/data-workspace-panel=/g)||[]).length,5);
  assert.match(content,/data-workspace-panel="resources"[^>]+hidden/);
  assert.match(content,/data-workspace-panel="recordings"[^>]+hidden/);
  assert.match(content,/Session recording/);
  return content;
}
(async()=>{
  await login('mentee','mentee1');
  let html=verifyCards();
  assert.equal(get('content-group').value,'g1','mentee group must retain membership cohort id');
  assert.match(html,/Group lesson/);
  assert.match(html,/Submit weekly task/);
  assert.doesNotMatch(html,/data-edit-session|data-delete-session|data-delete-lesson/);
  assert.doesNotMatch(html,/id="lesson-form"|id="resource-form"|id="session-form"|class="recording-form/);
  assert.ok(calls.some(c=>c.table==='lessons'&&c.ops.some(o=>o[0]==='eq'&&o[1]==='status'&&o[2]==='published')));
  assert.ok(calls.some(c=>c.table==='recordings'&&c.ops.some(o=>o[0]==='eq'&&o[1]==='is_published'&&o[2]===true)));
  // Section selection persists across a content re-render.
  window._test.selectSection('recordings');
  window._test.renderContent();
  html=get('content-sections').innerHTML;
  assert.match(html,/data-workspace-panel="lessons"[^>]+hidden/);
  assert.doesNotMatch(html,/data-workspace-panel="recordings"[^>]+hidden/);
  signout('SIGNED_OUT');
  assert.equal(get('content-workspace'),null);
  await login('mentor','mentor1');
  html=verifyCards();
  assert.match(html,/id="lesson-form"/);
  assert.match(html,/id="resource-form"/);
  assert.match(html,/id="session-form"/);
  assert.match(html,/class="recording-form/);
  assert.doesNotMatch(html,/data-edit-lesson="l0"/,'group manager must not edit shared lesson');
  assert.match(html,/data-edit-lesson="l1"/);
  assert.match(html,/data-delete-lesson="l1"/);
  assert.match(html,/data-edit-session="s1"/);
  assert.match(html,/data-delete-session="s1"/);
  groupLesson.created_by='someone-else';session.created_by='someone-else';
  window._test.renderContent();
  assert.doesNotMatch(get('content-sections').innerHTML,/data-edit-lesson="l1"|data-delete-lesson="l1"|data-edit-session|data-delete-session/);
  groupLesson.created_by='mentor1';session.created_by='mentor1';
  window._test.renderContent();
  assert.equal(typeof get('resource-form').events.get('submit'),'function');
  // Resource form is bound even though it no longer has a resource-type field.
  get('resource-file').files=[];
  get('resource-urls').value='https://example.com/guide';
  get('resource-lesson').value='l1';
  get('resource-title').value='New resource';
  await get('resource-form').events.get('submit')({preventDefault(){},currentTarget:get('resource-form')});
  assert.equal(writes.at(-1).table,'learning_resources');
  assert.equal(writes.at(-1).payload.group_id,'g1');
  assert.equal(writes.at(-1).payload.created_by,'mentor1');
  signout('SIGNED_OUT');
  await login('administrator','admin1');
  html=verifyCards();
  assert.match(html,/id="lesson-form"/);
  assert.match(html,/data-edit-lesson="l0"/);
  // Scope selector only offers groups in the chosen cohort, admin starts shared.
  assert.equal(get('content-group').value,'');
  await handlers.get('gk:admin-preview-change')({detail:{active:true, role:'mentee', user:{id:'mentee1'}, cohortId:'c1',groupId:'g1'}});
  await flush();await flush();
  html=verifyCards();
  assert.doesNotMatch(html,/id="lesson-form"|id="resource-form"|id="session-form"|class="recording-form/);
  console.log('Shared workspace tests passed: mentee group visibility, role-scoped forms, navigation, resource save, and read-only preview.');
})().catch(e=>{console.error(e);process.exitCode=1;});
