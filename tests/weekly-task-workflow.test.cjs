const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('portal/index.html','utf8');
assert.ok(html.indexOf('/portal/weekly-tasks.js')<html.indexOf('/portal/content.js'));
const source=fs.readFileSync('portal/weekly-tasks.js','utf8').replace(/\}\)\(\);\s*$/, 'window._taskTest={renderDetail,renderList,onSubmit,onClick,uploadFiles,loadList,current};})();');
const sql=fs.readFileSync('supabase/migrations/20261228020000_portal_weekly_task_approvals.sql','utf8');
assert.match(sql,/on storage.objects as restrictive for update/);
assert.match(sql,/public.portal_task_can_review\(auth.uid\(\),p_submission\)/);
assert.match(sql,/s\.status='draft' and v\.version=s\.current_version/);
assert.match(sql,/grant select\(id,mentee_id\) on public.weekly_task_submissions to service_role/);
assert.match(sql,/on delete restrict/);
const calls=[],listeners={},root={innerHTML:'',status:{textContent:'',classList:{toggle(){}}},list:{innerHTML:''},
  addEventListener:(name,fn)=>listeners[name]=fn,setAttribute(){},querySelectorAll:()=>[],scrollIntoView(){},
  querySelector(selector){if(selector==='[data-task-message]')return this.status;if(selector==='[data-task-list]')return this.list;
    if(selector==='[data-task-form=draft]')return this.draft;if(selector==='#task-files')return this.fileInput;return null;}};
const v1={id:'version-1',version:1,caption:'Map caption <script>alert(1)</script>',notes:'Notes',work_url:'https://example.com/map',
  files:[{id:'f1',file_name:'map.png',storage_path:'mentee/version-1/f1',size_bytes:1024,uploaded:true}],submitted_at:null};
const base={id:'sub1',lesson_id:'lesson1',title:'GIS Map',week_number:1,weekly_task:'Make a map',mentee_name:'Test Mentee',current_version:1,
  status:'draft',can_edit:true,can_review:false,can_revise:false,can_complete:false,versions:[v1],form_url:null};
let detail={...base},list={entries:[{lesson_id:'lesson1',title:'GIS Map',week_number:1,mentee_name:'Test Mentee',group_name:'Group A',status:'not_submitted',can_start:true}],form_configured:false};
const db={rpc:async(name,args)=>{calls.push([name,args]);
  if(name==='list_weekly_task_workspace')return {data:list,error:null};
  if(name==='get_weekly_task_attention')return {data:2,error:null};
  if(name==='get_weekly_task_detail')return {data:detail,error:null};
  if(name==='start_weekly_task')return {data:'sub1',error:null};
  if(name==='reserve_weekly_task_file')return {data:{id:'file2',storage_path:'mentee/version-1/file2'},error:null};
  return {data:true,error:null};},
  storage:{from(bucket){assert.equal(bucket,'weekly-task-submissions');return {upload:async(path,file,opts)=>{
    calls.push(['upload',{path,opts}]);return {error:null};},remove:async()=>({error:null})};}}};
let attention=0;const window={};const context={window,URL,AbortController,Intl,FormData:class{constructor(form){this.fields=Object.entries(form.fields||{});}*[Symbol.iterator](){yield* this.fields;}},navigator:{},console,setTimeout,document:{}};
vm.runInNewContext(source,context);
const flush=async()=>{for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r));};
function mount(role,previewActive=false){window.GK_WEEKLY_TASKS.mount({root,db,role,user:{id:role},cohortId:'c1',groupId:'g1',previewActive,onAttention:count=>attention=count});window.GK_WEEKLY_TASKS.show();}
const button=(action,id)=>({target:{closest:()=>({dataset:{taskAction:action,id}})}});
const submit=(kind,fields,value)=>({target:{dataset:{taskForm:kind},fields,elements:{files:{files:[]}}},submitter:{value},preventDefault(){}});
(async()=>{
  mount('mentee');await flush();assert.match(root.innerHTML,/My weekly tasks/);assert.match(root.list.innerHTML,/Submit weekly task/);assert.equal(attention,2);
  assert.doesNotMatch(root.innerHTML,/Google Form for this cohort|data-task-form="settings"/);
  assert.match(root.innerHTML,/Open submission form/);
  listeners.submit(submit('start',{lesson:'lesson1'}));await flush();assert.match(root.innerHTML,/Submit for mentor review/);
  assert.match(root.innerHTML,/&lt;script&gt;/);assert.doesNotMatch(root.innerHTML,/<script>/);
  assert.doesNotMatch(root.innerHTML,/Open Google Form|Approve task|Record final submission/);
  root.draft={elements:{caption:{value:'Map draft'},notes:{value:'Notes'},work_url:{value:'https://example.com/map'},files:{files:[]}}};
  root.fileInput={files:[{name:'extra.pdf',size:1000}]};
  listeners.click(button('upload'));await flush();
  assert.ok(calls.some(([name,args])=>name==='reserve_weekly_task_file'&&args.p_version==='version-1'));
  assert.ok(calls.some(([name,args])=>name==='upload'&&args.opts.upsert===false));
  detail={...base,status:'submitted',can_edit:false,versions:[{...v1,submitted_at:'2026-12-28T10:00:00Z'}]};
  listeners.submit(submit('draft',{},'submit'));await flush();
  assert.ok(calls.some(([name,args])=>name==='save_weekly_task_draft'&&args.p_submit===true));
  assert.doesNotMatch(root.innerHTML,/Open Google Form|Approve task|Submit for mentor review/);
  window.GK_WEEKLY_TASKS.reset();list={entries:[{...list.entries[0],status:'submitted',submission_id:'sub1',can_start:false}],form_configured:true};
  detail={...detail,can_review:true};mount('mentor');await flush();
  assert.match(root.list.innerHTML,/Review/);listeners.click(button('open','sub1'));await flush();
  assert.match(root.innerHTML,/Request corrections/);assert.match(root.innerHTML,/Approve task/);
  assert.doesNotMatch(root.innerHTML,/Record final submission|data-task-form="draft"/);
  detail={...detail,can_review:false,status:'changes_requested',versions:[{...v1,submitted_at:'2026-12-28T10:00:00Z',decision:'changes_requested',feedback:'Add legend'}]};
  listeners.submit(submit('review',{feedback:'Add legend'},'changes_requested'));await flush();
  assert.ok(calls.some(([name,args])=>name==='review_weekly_task'&&args.p_version===1&&args.p_decision==='changes_requested'&&args.p_feedback==='Add legend'));
  mount('mentee');await flush();detail={...detail,can_revise:true};listeners.click(button('open','sub1'));await flush();
  assert.match(root.innerHTML,/Start revision/);assert.match(root.innerHTML,/Add legend/);
  detail={...base,current_version:2,can_edit:false,status:'approved',can_complete:true,form_url:'https://forms.gle/example',
    versions:[{...v1,id:'version-2',version:2,submitted_at:'2026-12-28T11:00:00Z',decision:'approved'}]};
  listeners.click(button('open','sub1'));await flush();assert.match(root.innerHTML,/Open Google Form/);assert.match(root.innerHTML,/Record final submission/);
  detail={...detail,status:'completed',can_complete:false,linkedin_url:'https://www.linkedin.com/posts/example',completed_at:'2026-12-28T12:00:00Z'};
  listeners.submit(submit('complete',{linkedin:detail.linkedin_url,confirmed:'on'}));await flush();
  assert.ok(calls.some(([name,args])=>name==='complete_weekly_task'&&args.p_version===2&&args.p_form_confirmed===true));
  assert.match(root.innerHTML,/Final submission recorded/);
  list={entries:[{lesson_id:'lesson1',title:'GIS Map',week_number:1,status:'not_submitted',can_start:true}]};
  detail={...base};
  mount('mentee');await flush();window.GK_WEEKLY_TASKS.openLesson('lesson1');await flush();
  assert.match(root.innerHTML,/Submit for mentor review/,'lesson button must navigate directly to the form');
  list={entries:[{lesson_id:'lesson1',title:'GIS Map',week_number:1,status:'awaiting_mentor',can_start:false}]};
  mount('mentee');await flush();assert.match(root.list.innerHTML,/Contact Academy admin/);assert.doesNotMatch(root.list.innerHTML,/data-task-action="start"/);
  list={entries:[],form_url:'https://forms.gle/example',form_configured:true};
  mount('administrator');await flush();assert.match(root.innerHTML,/Google Form for this cohort/);assert.match(root.innerHTML,/data-task-form="settings"/);
  const count=calls.length;mount('mentee',true);await flush();assert.equal(calls.length,count,'role preview must not fetch private submissions');
  assert.match(root.innerHTML,/private learner work/);
  console.log('Weekly task checks passed: role workspaces, escaped content, private upload, review/revision actions, approval gate, external form confirmation and read-only preview.');
})().catch(error=>{console.error(error);process.exitCode=1;});
