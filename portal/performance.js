(() => {
  "use strict";
  const $=id=>document.getElementById(id);
  const escapeHTML=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const text=escapeHTML;
  const count=value=>Number.isFinite(Number(value))?Number(value):0;
  const labels={attended:"Attended",awaiting_task:"Task not yet assigned",awaiting_review:"Awaiting mentor review",assignment_or_account_pending:"Assignment / account pending",overdue:"Overdue — action needed",pending:"Pending",monitoring:"Monitoring",contacted:"Contacted",resolved:"Resolved",recommend_disengagement:"Recommend disengagement",assigned:"Assigned",in_progress:"In progress",completed:"Completed",exempted:"Exempted"};
  const status=value=>labels[value]||String(value||"Not reviewed").replace(/_/g," ");
  const badge=value=>`<span class="perf-badge ${["attended","completed","resolved"].includes(value)?"good":value==="overdue"||value==="recommend_disengagement"?"bad":value==="awaiting_review"||value==="awaiting_task"||value==="assignment_or_account_pending"?"warn":""}">${text(status(value))}</span>`;
  const stamp=value=>value?new Date(value).toLocaleString("en-NG",{timeZone:"Africa/Lagos",dateStyle:"medium",timeStyle:"short"})+" WAT":"Not set";
  const day=value=>value?new Date(new Date(value).getTime()-1000).toLocaleDateString("en-NG",{timeZone:"Africa/Lagos",dateStyle:"medium"}):"Not set";
  const empty=value=>`<p class="perf-empty">${text(value)}</p>`;
  const options=(items,selected,placeholder="Select")=>`<option value="">${text(placeholder)}</option>`+items.map(x=>`<option value="${text(x.id)}" ${x.id===selected?"selected":""}>${text(x.name)}</option>`).join("");
  let state=null, generation=0;
  const current=s=>state===s;
  const rootFor=role=>$(role==="administrator"?"admin-view-performance":role+"-performance");
  const rpc=async(s,name,args={})=>{const r=await s.db.rpc(name,args);if(r.error)throw new Error(r.error.message||"Request failed");return r.data;};
  function msg(s,message,error=false){if(!current(s))return;const node=s.root.querySelector("[data-perf-message]");if(node){node.textContent=message;node.classList.toggle("error",error);}}
  function setBusy(s,busy){s.busy=busy;if(!current(s))return;s.root.setAttribute("aria-busy",String(busy));s.root.querySelectorAll("button,input,textarea,select").forEach(x=>{x.disabled=busy;});}
  async function operation(s,fn){
    if(!current(s)||s.busy)return;
    setBusy(s,true);msg(s,"");
    try{await fn();}catch(e){if(current(s))msg(s,e.message||"Unable to complete the request.",true);}
    finally{if(current(s))setBusy(s,false);}
  }
  const metric=(label,value,note="")=>`<article class="perf-metric"><span>${text(label)}</span><strong>${text(value)}</strong>${note?`<small>${text(note)}</small>`:""}</article>`;
  const section=(heading,html)=>`<section class="perf-card"><h3>${text(heading)}</h3>${html}</section>`;
  const table=(headers,rows)=>rows.length?`<div class="perf-table-scroll"><table class="perf-table"><thead><tr>${headers.map(h=>`<th scope="col">${text(h)}</th>`).join("")}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(v=>`<td>${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`:empty("No records in this scope yet.");
  const activeLearners=s=>(s.report?.learners||[]).filter(l=>l.enrolment_status==="active"&&l.account_status==="active");
  const sums=(rows,key)=>rows.reduce((a,l)=>a+count(l[key]),0);
  const publishedCount=l=>count(l.published_lessons);
  const attendedCount=l=>count(l.attended_lessons);
  const pendingCount=l=>count(l.pending_lesson_reviews??l.pending_reviews);
  const lessonPercent=l=>l.lesson_attendance_percent;
  const percentLabel=percentage=>percentage==null?"—":count(percentage)+"%";
  const progress=l=>l.published_lessons===undefined?"—":
    `${attendedCount(l)}/${publishedCount(l)} · ${percentLabel(lessonPercent(l))}`;
  const attendanceTotals=rows=>{
    const published=rows.reduce((total,l)=>total+publishedCount(l),0);
    const attended=rows.reduce((total,l)=>total+attendedCount(l),0);
    return {published,attended,percentage:published?Math.round(1000*attended/published)/10+"%":"—"};
  };
  function overview(s){
    const all=s.report.learners||[],rows=s.role==="mentee"?all:activeLearners(s);
    if(all.some(l=>l.published_lessons===undefined))return empty("The published-lesson attendance update has not been applied to the database yet.");
    const {published,attended,percentage}=attendanceTotals(rows);
    const stats=s.role==="mentee"?[
      ["Task-based attendance",`${attended}/${published}`,`${percentage} of published lessons`],
      ["Published lessons",published,"One class per published lesson"],
      ["Awaiting review",rows.reduce((n,l)=>n+pendingCount(l),0),"Submitted tasks"],
      ["Overdue weeks",sums(rows,"overdue_weeks"),"Your action required"]
    ]:[
      ["Active mentees",rows.length,"Current enrolments / accounts"],
      ["Task-based attendance",`${attended}/${published}`,`${percentage} of applicable learner-lessons`],
      ["Awaiting reviews",rows.reduce((n,l)=>n+pendingCount(l),0),"Submitted tasks"],
      ["Needs attention",rows.filter(l=>l.at_risk).length,`${s.report.risk_weeks}+ overdue weeks`]
    ];
    const upcoming=table(["Session","Starts","Ends"],(s.report.upcoming_sessions||[]).map(x=>[text(x.title),text(stamp(x.starts_at)),text(stamp(x.ends_at))]));
    const explain='<p class="muted perf-explain">Each published lesson counts as one class. A class is attended when its task is approved or final-submitted. Drafts, deleted lessons and lessons outside the learner’s group do not count. Pending reviews and lessons without tasks are not overdue; disengagement review still uses numbered weeks past deadline that need mentee action.</p>';
    return `<div class="perf-grid">${stats.map(x=>metric(...x)).join("")}</div>${explain}${s.role!=="administrator"?'<button type="button" data-perf-action="learning">Open learning workspace</button>':""}
      ${section(s.role==="mentee"?"Lesson attendance":"Mentee performance",s.role==="mentee"?weekTable(all[0]):learnerTable(s,all))}
      ${section("Upcoming live sessions",upcoming)}`;
  }
  function weekTable(l){
    if(!l)return empty("No enrolment or published lesson yet.");
    if(Array.isArray(l.lessons)){
      if(!l.lessons.length)return empty("No published lessons in this learning scope yet.");
      return table(["Class","Lesson","Week","Deadline (WAT)","Attendance"],l.lessons.map((lesson,index)=>[
        text(index+1),text(lesson.lesson_title),text("Week "+lesson.week_number),
        text(lesson.has_task?day(lesson.due_at):"Not applicable"),badge(lesson.attendance)
      ]));
    }
    return empty("The published-lesson attendance update has not been applied to the database yet.");
  }
  function learnerTable(s,rows){
    return `<div class="perf-filter"><label for="perf-search">Search mentees</label><input id="perf-search" type="search" placeholder="Name or group" value="${text(s.search)}"></div><div data-perf-learner-table>${learnerTableRows(s,rows)}</div>`;
  }
  function learnerTableRows(s,rows){
    const q=s.search.toLowerCase().trim();
    return table(["Mentee","Group","Attendance (approved / published)","Awaiting review","Overdue weeks","Status",""],rows.filter(l=>!q||[l.mentee_name,l.group_name,l.mentor_name].join(" ").toLowerCase().includes(q)).map(l=>[
      text(l.mentee_name),text(l.group_name||"Unassigned"),text(progress(l)),text(pendingCount(l)),text(l.overdue_weeks),
      l.enrolment_status!=="active"||l.account_status!=="active"?badge("inactive"):l.at_risk?'<span class="perf-badge bad">Needs review</span>':!l.mentor_available?badge("assignment_or_account_pending"):'<span class="perf-badge good">Active</span>',
      `<button class="button-secondary" type="button" data-perf-action="weeks" data-id="${text(l.mentee_id)}">View lessons</button>`
    ]));
  }
  function mentors(s){
    return section("Mentor performance",`<p class="muted">Completed sessions are explicitly marked by their author. Past scheduled sessions are not counted as conducted until confirmed. Review time is the average elapsed time between submission and a review decision.</p>`+
      table(["Mentor","Groups","Mentees","Completed sessions","Past unconfirmed","Reviews completed","Pending reviews","Avg. review time"],s.report.mentors.map(m=>[
        text(m.name),text(m.groups),text(m.mentees),text(m.sessions_completed),text(m.past_unconfirmed_sessions),text(m.reviews_completed),text(m.pending_reviews),m.avg_review_hours==null?"—":text(m.avg_review_hours)+" h"
      ])));
  }
  function review(s){
    const rows=s.report.learners||[], flagged=rows.filter(l=>l.at_risk),chosen=rows.find(l=>l.mentee_id===s.reviewId);
    return section("Disengagement monitoring",`<p class="muted">A flag means at least ${text(s.report.risk_weeks)} weeks past deadline need mentee action. Flags never deactivate accounts automatically; use this register to record outreach and recommendations.</p>`+
      table(["Mentee","Group","Overdue weeks","Review status",""],flagged.map(l=>[text(l.mentee_name),text(l.group_name||"Unassigned"),text(l.overdue_weeks),badge(l.review_status),`<button class="button-secondary" type="button" data-perf-action="review" data-id="${text(l.mentee_id)}">Review</button>`]))+
      `<form class="content-form perf-form" data-perf-form="review"><label for="perf-review-user">Mentee</label><select required id="perf-review-user" name="mentee">${options(rows.map(l=>({id:l.mentee_id,name:l.mentee_name})),s.reviewId)}</select>
      <label for="perf-review-status">Review status</label><select id="perf-review-status" name="status">${["monitoring","contacted","resolved","recommend_disengagement"].map(x=>`<option value="${x}" ${chosen?.review_status===x?"selected":""}>${text(status(x))}</option>`).join("")}</select>
      <label for="perf-review-notes">Private administrative notes</label><textarea id="perf-review-notes" name="notes" maxlength="2000" rows="4">${text(chosen?.review_notes)}</textarea><button type="submit">Save review</button></form>`);
  }
  function payback(s){
    const records=s.report.payback||[],isAdmin=s.role==="administrator";
    const list=table(["Graduate","Source cohort","Payback cohort","Mentor account","Status","Payback period"],records.map(b=>[text(b.graduate_name),text(b.source_cohort_name),text(b.target_cohort_name||"Not assigned"),text(b.mentor_name||"Not assigned"),badge(b.status),text(b.target_start_date&&b.target_end_date?b.target_start_date+" – "+b.target_end_date:"Not set")]));
    if(!isAdmin)return section("Mentorship payback",'<p class="muted">Your administrator confirms graduation and the next mentorship assignment. This does not automatically change your portal role.</p>'+list);
    const roster=s.report.learners||[], selected=roster.find(l=>l.mentee_id===s.paybackId), record=records.find(b=>b.graduate_id===selected?.mentee_id&&b.source_cohort_id===s.cohortId);
    const linked=(s.report.payback_assignments||[]).map(a=>({id:a.cohort_id+"|"+a.mentor_id,name:a.cohort_name+" · "+a.mentor_name}));
    const selectedLink=record?.target_cohort_id&&record?.mentor_id?record.target_cohort_id+"|"+record.mentor_id:"";
    if(selectedLink&&!linked.some(x=>x.id===selectedLink))linked.push({id:selectedLink,name:(record.target_cohort_name||"Previous cohort")+" · "+(record.mentor_name||"Previous mentor")});
    return section("Mentorship payback register",list+`<p class="muted">Confirm graduates manually. First assign an appropriate mentor account to a later cohort through User management; then link it here. This register does not create or promote accounts.</p>
      <form class="content-form perf-form" data-perf-form="payback">
      <label for="perf-graduate">Graduate from this cohort</label><select id="perf-graduate" name="graduate" required>${options(roster.map(l=>({id:l.mentee_id,name:l.mentee_name})),s.paybackId)}</select>
      <label for="perf-payback-target">Target cohort and assigned mentor account</label><select id="perf-payback-target" name="target">${options(linked,selectedLink,"Not yet assigned")}</select>
      <label for="perf-payback-status">Commitment status</label><select id="perf-payback-status" name="status">${["pending","assigned","in_progress","completed","exempted"].map(x=>`<option value="${x}" ${record?.status===x?"selected":""}>${text(x==="pending"?"Confirmed graduate — pending payback":status(x))}</option>`).join("")}</select>
      <label for="perf-payback-notes">Administrative notes</label><textarea id="perf-payback-notes" name="notes" rows="3" maxlength="2000">${text(record?.notes)}</textarea>
      <label class="perf-check"><input name="confirmed" type="checkbox" required> I confirm this graduate's payback record.</label>
      <button type="submit">Save commitment</button></form>`);
  }
  function feedback(s){
    const entries=s.report.feedback||[];
    if(s.role==="administrator")return section("Private programme feedback",`<p class="muted">Only administrators and the author can see an evaluation. Individual responses are never shown to the person being evaluated.</p>`+
      table(["Author","Evaluated member","Rating","Strengths","Improvements","Updated"],entries.map(f=>[text(f.author_name+" ("+f.author_role+")"),text(f.subject_name),text(f.rating)+"/5",text(f.strengths),text(f.improvements),text(stamp(f.updated_at))])));
    const targets=s.report.feedback_targets||[], selected=entries.find(f=>f.subject_id===s.feedbackId);
    return section(s.role==="mentee"?"Evaluate your mentor":"Evaluate your mentees",
      '<p class="muted">Your feedback is private to you and Academy administrators. You can update it during the cohort.</p>'+
      (!targets.length?empty("No eligible assigned mentor or mentee."): `<form class="content-form perf-form" data-perf-form="feedback">
      <label for="perf-feedback-target">Evaluate</label><select id="perf-feedback-target" name="subject" required>${options(targets,s.feedbackId)}</select>
      <label for="perf-rating">Overall rating</label><select id="perf-rating" name="rating" required><option value="">Choose rating</option>${[5,4,3,2,1].map(n=>`<option value="${n}" ${selected?.rating===n?"selected":""}>${n} / 5 — ${["","Needs major improvement","Needs improvement","Satisfactory","Very good","Excellent"][n]}</option>`).join("")}</select>
      <label for="perf-strengths">What went well?</label><textarea name="strengths" id="perf-strengths" rows="4" maxlength="2000">${text(selected?.strengths)}</textarea>
      <label for="perf-improvements">What could improve?</label><textarea name="improvements" id="perf-improvements" rows="4" maxlength="2000">${text(selected?.improvements)}</textarea>
      <button type="submit">Save private evaluation</button></form>`)+table(["Evaluated member","Rating","Last updated"],entries.map(f=>[text(f.subject_name),text(f.rating)+"/5",text(stamp(f.updated_at))])));
  }
  function settings(s){
    const d=s.report.deadlines||[];
    return section("Cohort performance settings",`<p class="muted">Default deadline: the end of each numbered week, calculated from the cohort start date. Set an override when your timetable differs. If neither is present, the week cannot be marked overdue. All dates are WAT.</p>
      <form data-perf-form="settings" class="content-form perf-form"><label for="perf-risk">Overdue weeks before admin review</label><input id="perf-risk" name="risk" type="number" min="1" max="12" required value="${text(s.report.risk_weeks)}"><button type="submit">Save threshold</button></form>
      <form data-perf-form="deadline" class="content-form perf-form"><label for="perf-week">Week number</label><input id="perf-week" name="week" type="number" required min="1" max="104"><label for="perf-due">Deadline date (leave blank to restore default)</label><input id="perf-due" name="due" type="date"><button type="submit">Save deadline</button></form>`+table(["Week","Custom due date"],d.map(w=>["Week "+text(w.week_number),text(w.due_date)])));
  }
  const tabsFor=role=>role==="administrator"?[["overview","Overview"],["mentors","Mentor performance"],["review","At-risk review"],["payback","Mentorship payback"],["feedback","Feedback"],["settings","Settings"]]:role==="mentor"?[["overview","My group performance"],["mentors","My mentor performance"],["payback","Payback"],["feedback","Feedback"]]:[["overview","My progress"],["payback","Payback"],["feedback","Feedback"]];
  const base=s=>`<div class="perf-heading"><div><h2>${s.role==="mentee"?"My progress":"Performance & accountability"}</h2><p class="muted">Attendance is based on approved tasks for published lessons.</p></div><button type="button" class="button-secondary" data-perf-action="refresh">Refresh</button></div><p data-perf-message class="message" role="status" aria-live="polite"></p>`;
  function allCohorts(s){
    const rows=s.report.all_cohorts||[], active=rows.filter(c=>c.status==="active"||c.status==="upcoming");
    if(rows.some(c=>c.published_lessons===undefined))return empty("The published-lesson attendance update has not been applied to the database yet.");
    const {published,attended,percentage}=attendanceTotals(active);
    return '<div class="perf-grid">'+[
      metric("Active enrolments",sums(active,"active_mentees"),"Active and upcoming cohorts"),
      metric("Task-based attendance",`${attended}/${published}`,`${percentage} of applicable learner-lessons`),
      metric("Awaiting reviews",sums(active,"pending_reviews")),metric("Needs attention",sums(active,"at_risk"))
    ].join("")+'</div>'+section("All cohorts",table(["Cohort","Status","Active mentees","Attendance (approved / published)","Pending reviews","Needs attention",""],rows.map(c=>[
      text(c.name),badge(c.status),text(c.active_mentees),text(progress(c)),text(c.pending_reviews),text(c.at_risk),
      `<button class="button-secondary" type="button" data-perf-action="open-cohort" data-id="${text(c.id)}">Open cohort</button>`
    ])));
  }
  function render(s){
    if(!current(s))return;
    if(!s.cohorts?.length){s.root.innerHTML=base(s)+empty("No assigned cohorts are available.");return;}
    const header=base(s)+`<div class="perf-controls"><label for="perf-cohort">Cohort<select id="perf-cohort">${options(s.role==="administrator"?[{id:"all",name:"All cohorts"},...s.cohorts]:s.cohorts,s.cohortId,"Select cohort")}</select></label>
      ${s.report&&s.role!=="mentee"?'<button class="button-secondary" type="button" data-perf-action="export">Export performance CSV</button>':""}
      ${s.report&&s.role!=="administrator"?`<label class="perf-check"><input type="checkbox" id="perf-reminders" ${s.report.reminders_enabled?"checked":""}> Learning reminders and class calendar invitations</label>`:""}
      </div>`;
    if(!s.report){s.root.innerHTML=header+empty("Choose a cohort to load performance.");return;}
    if(s.cohortId==="all"){s.root.innerHTML=header+allCohorts(s);return;}
    const allowed=tabsFor(s.role);
    if(!allowed.some(([id])=>id===s.tab))s.tab="overview";
    const selected=s.report.learners?.find(l=>l.mentee_id===s.learnerId);
    const content=({overview,mentors,review,payback,feedback,settings})[s.tab](s);
    s.root.innerHTML=header+`<nav class="perf-tabs" aria-label="Performance sections">${allowed.map(([id,label])=>`<button type="button" class="button-secondary ${s.tab===id?"is-active":""}" data-perf-action="tab" data-id="${id}" aria-pressed="${s.tab===id}">${text(label)}</button>`).join("")}</nav>`+
      (s.tab==="overview"&&selected&&s.role!=="mentee"?section(selected.mentee_name+' · Lesson attendance',weekTable(selected)+'<button class="button-secondary" type="button" data-perf-action="close-weeks">Close lesson detail</button>'):"")+content;
  }
  async function loadReport(s){
    if(!s.cohortId){s.report=null;render(s);return;}
    const data=s.cohortId==="all"&&s.role==="administrator"?{all_cohorts:await rpc(s,"get_portal_performance_overview")}:await rpc(s,"get_portal_performance",{p_cohort:s.cohortId});
    if(!current(s))return;
    s.report=data;render(s);
  }
  async function loadCohorts(s){
    const cohorts=await rpc(s,"list_portal_performance_cohorts");
    if(!current(s))return;
    s.cohorts=Array.isArray(cohorts)?cohorts:[];
    if(!s.cohorts.some(c=>c.id===s.cohortId))s.cohortId=s.role==="administrator"?"all":s.cohorts[0]?.id||"";
    await loadReport(s);
  }
  // Guard CSV formula injection, including leading whitespace/control chars.
  const csvCell=v=>{let x=String(v??"");if(/^[\s\x00-\x1f]*[=+\-@]/.test(x)||/^[\t\r\n]/.test(x))x="'"+x;return '"'+x.replace(/"/g,'""')+'"';};
  function exportCsv(s){
    const report=s.report;if(!report||s.role==="mentee")return;
    if([...(report.learners||[]),...(report.all_cohorts||[])].some(row=>row.published_lessons===undefined))return msg(s,"Apply the published-lesson attendance migration before exporting.",true);
    let rows=[["Cohort","Record","Name","Group","Lesson","Week","Published lessons","Attended lessons","Attendance","Attendance %","Overdue weeks","Pending reviews","Completed sessions","Reviews completed","Average review hours"]];
    if(s.cohortId==="all"){
      rows=[["Cohort","Status","Active mentees","Attended learner-lessons","Published learner-lessons","Attendance %","Pending reviews","Needs attention"],
        ...(report.all_cohorts||[]).map(c=>[c.name,c.status,c.active_mentees,attendedCount(c),publishedCount(c),lessonPercent(c),c.pending_reviews,c.at_risk])];
    }
    for(const l of report.learners||[]){
      rows.push([report.cohort.name,"Mentee summary",l.mentee_name,l.group_name,"","",publishedCount(l),attendedCount(l),attendedCount(l)+"/"+publishedCount(l),lessonPercent(l),l.overdue_weeks,pendingCount(l),"","",""]);
      if(Array.isArray(l.lessons)){
        for(const lesson of l.lessons)rows.push([report.cohort.name,"Lesson",l.mentee_name,l.group_name,lesson.lesson_title,lesson.week_number,1,lesson.approved?1:0,status(lesson.attendance),"","","","","",""]);
      }
    }
    for(const m of report.mentors||[])rows.push([report.cohort.name,"Mentor",m.name,"","","","","","","","",m.pending_reviews,m.sessions_completed,m.reviews_completed,m.avg_review_hours]);
    const blob=new Blob(["\uFEFF"+rows.map(row=>row.map(csvCell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"});
    const url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download="academy-performance-"+s.cohortId.slice(0,8)+".csv";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function open(){
    const s=state;if(!s||s.busy)return;
    if(!s.cohorts){s.root.innerHTML=base(s)+empty("Loading performance…");void operation(s,async()=>loadCohorts(s));}
    else void operation(s,async()=>loadReport(s));
  }
  function reset(){generation++;if(state){state.controller.abort();state.root.innerHTML="";}state=null;}
  function mount(event){
    const role=event.detail?.role;
    if(!["administrator","mentor","mentee"].includes(role))return;reset();
    const root=rootFor(role),db=window.GK_PORTAL_DB;if(!root||!db)return;
    const controller=new AbortController();
    state={role,root,db,controller,generation,cohorts:null,report:null,cohortId:"",tab:"overview",search:"",learnerId:"",reviewId:"",paybackId:"",feedbackId:"",busy:false};
    const s=state;
    root.addEventListener("click",event=>{
      const b=event.target.closest("[data-perf-action]");if(!b||s.busy||!current(s))return;
      const action=b.dataset.perfAction,id=b.dataset.id;
      if(action==="refresh"){open();return;}
      if(action==="export"){exportCsv(s);return;}
      if(action==="open-cohort"){if(s.cohorts.some(c=>c.id===id)){s.cohortId=id;s.report=null;s.tab="overview";s.search="";s.learnerId="";s.reviewId="";s.paybackId="";s.feedbackId="";render(s);void operation(s,async()=>loadReport(s));}return;}
      if(action==="learning"&&s.role!=="administrator"){
        document.querySelector('[data-learner-view="'+s.role+'-learning"]')?.click();
        window.dispatchEvent(new CustomEvent("gk:open-learning",{detail:{cohortId:s.cohortId,groupId:s.report.learners?.[0]?.group_id||""}}));return;
      }
      if(action==="tab"){s.tab=id;s.learnerId="";render(s);}
      if(action==="weeks"){s.learnerId=id;render(s);s.root.scrollIntoView({block:"start"});}
      if(action==="close-weeks"){s.learnerId="";render(s);}
      if(action==="review"){s.reviewId=id;render(s);}
    },{signal:controller.signal});
    root.addEventListener("change",event=>{
      const el=event.target;if(s.busy||!current(s))return;
      if(el.id==="perf-cohort"){
        s.cohortId=el.value;s.report=null;s.search="";s.learnerId="";s.reviewId="";s.paybackId="";s.feedbackId="";
        render(s);void operation(s,async()=>loadReport(s));
      }else if(el.id==="perf-review-user"){s.reviewId=el.value;render(s);}
      else if(el.id==="perf-graduate"){s.paybackId=el.value;render(s);}
      else if(el.id==="perf-feedback-target"){s.feedbackId=el.value;render(s);}
      else if(el.id==="perf-reminders"){const enabled=el.checked;void operation(s,async()=>{try{await rpc(s,"set_portal_learning_reminders",{p_enabled:enabled});s.report.reminders_enabled=enabled;msg(s,"Learning email preference saved.");}catch(error){el.checked=!enabled;throw error;}});}
    },{signal:controller.signal});
    root.addEventListener("input",event=>{if(event.target.id==="perf-search"&&s.report){s.search=event.target.value;const node=root.querySelector("[data-perf-learner-table]");if(node)node.innerHTML=learnerTableRows(s,s.report.learners||[]);}},{signal:controller.signal});
    root.addEventListener("submit",event=>{
      const form=event.target,kind=form.dataset.perfForm;if(!kind)return;event.preventDefault();
      const f=Object.fromEntries(new FormData(form)),cohortId=s.cohortId;
      void operation(s,async()=>{
        if(kind==="settings")await rpc(s,"save_portal_performance_settings",{p_cohort:cohortId,p_risk_weeks:Number(f.risk)});
        else if(kind==="deadline")await rpc(s,"save_portal_week_deadline",{p_cohort:cohortId,p_week:Number(f.week),p_due_date:f.due||null});
        else if(kind==="review"){await rpc(s,"save_portal_progress_review",{p_cohort:cohortId,p_mentee:f.mentee,p_status:f.status,p_notes:f.notes});s.reviewId=f.mentee;}
        else if(kind==="payback"){if(f.confirmed!=="on")throw new Error("Confirm graduation first.");const [target,mentor]=String(f.target||"").split("|");await rpc(s,"save_portal_payback",{p_source:cohortId,p_graduate:f.graduate,p_target:target||null,p_mentor:mentor||null,p_status:f.status,p_notes:f.notes});s.paybackId=f.graduate;}
        else if(kind==="feedback"){await rpc(s,"save_portal_learning_feedback",{p_cohort:cohortId,p_subject:f.subject,p_rating:Number(f.rating),p_strengths:f.strengths,p_improvements:f.improvements});s.feedbackId=f.subject;}
        if(current(s)){await loadReport(s);msg(s,"Saved successfully.");}
      });
    },{signal:controller.signal});
  }
  document.addEventListener("click",event=>{
    const b=event.target.closest("[data-admin-view],[data-open-admin-view],[data-learner-view]");if(!b||!state)return;
    const adminView=b.dataset.adminView||b.dataset.openAdminView;
    if((state.role==="administrator"&&adminView==="performance")||(b.dataset.learnerView===state.role+"-performance"))open();
  });
  window.addEventListener("gk:portal-ready",mount);
  window.addEventListener("gk:portal-signed-out",reset);
})();
