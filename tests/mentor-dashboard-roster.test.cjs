const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('portal/app.js','utf8');
const rosterSource=source.slice(source.indexOf('  async function loadMentorCohorts'),source.indexOf('  async function loadMenteeCohorts'));
const container={innerHTML:'',querySelector:()=>null,querySelectorAll:()=>[]};
const calls=[];
const mockData={
  mentor_groups:[{id:'group-1',name:'Group A',cohort_id:'cohort-1',cohorts:{id:'cohort-1',name:'Cohort 3',status:'active'}}],
  live_sessions:[],
  lessons:[{id:'l1',group_id:'group-1',cohort_id:'cohort-1',status:'published'}]
};
const db={
  from(table){calls.push(table);const q={select(){return q},eq(){return q},in(){return q},gte(){return q},order(){return q},limit(){return q},then(resolve){return Promise.resolve({data:mockData[table]||[],error:null}).then(resolve)}};return q},
  async rpc(name){calls.push(name);return {data:[
    {group_id:'group-1',mentee_id:'m1',full_name:'Mentee <One>'},
    {group_id:'group-1',mentee_id:'m2',full_name:'Mentee Two'},
    {group_id:'group-other',mentee_id:'m3',full_name:'Unassigned Person'}
  ],error:null}}
};
const ctx={db,document:{getElementById:()=>container},activeProfile:{id:'mentor1'},mentorDashboardGeneration:0,console,setMessage(){},dashboardMessage:{},openLearning(){}};
vm.createContext(ctx);vm.runInContext(rosterSource,ctx);
(async()=>{
  await ctx.loadMentorCohorts({id:'mentor1'});
  assert.match(container.innerHTML,/Mentee &lt;One&gt;/);
  assert.match(container.innerHTML,/Mentee Two/);
  assert.doesNotMatch(container.innerHTML,/Unassigned Person|Mentee <One>|Assigned mentee names are currently unavailable/);
  assert.match(container.innerHTML,/Assigned mentees<\/span><strong>2/);
  assert.match(container.innerHTML,/Lessons published<\/span><strong>1/);
  assert.ok(calls.includes('list_portal_mentor_mentees'));
  assert.ok(!calls.includes('profiles')&&!calls.includes('list_portal_chat_options'));
  mockData.lessons.push({id:'l2',group_id:'group-1',cohort_id:'cohort-1',status:'published'});
  await ctx.loadMentorCohorts({id:'mentor1'});
  assert.match(container.innerHTML,/Lessons published<\/span><strong>2/);
  console.log('Mentor dashboard roster checks passed: actual names, escaped content, group scope and refreshed published count.');
})().catch(e=>{console.error(e);process.exitCode=1});
