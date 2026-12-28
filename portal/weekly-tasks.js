(() => {
  "use strict";
  const BUCKET="weekly-task-submissions", MAX_FILES=5, MAX_BYTES=10*1024*1024;
  const labels={not_submitted:"Not submitted",awaiting_mentor:"Awaiting mentor assignment",draft:"Draft",submitted:"Under review",
    changes_requested:"Corrections requested",revising:"Revision in progress",approved:"Approved",completed:"Final submitted (self-reported)"};
  const escapeHTML=value=>String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]);
  const safeHttps=value=>{
    try {const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password?u.href:"";}
    catch{return "";}
  };
  const anchor=(url,label)=>safeHttps(url)?`<a href="${escapeHTML(safeHttps(url))}" target="_blank" rel="noopener noreferrer">${escapeHTML(label)}</a>`:"";
  const badge=status=>`<span class="task-status task-status-${Object.hasOwn(labels,status)?status:"not_submitted"}">${escapeHTML(labels[status]||"Not submitted")}</span>`;
  const stamp=value=>value?new Intl.DateTimeFormat("en-NG",{dateStyle:"medium",timeStyle:"short",timeZone:"Africa/Lagos"}).format(new Date(value))+" WAT":"";
  const sizeText=bytes=>bytes>=1048576?(bytes/1048576).toFixed(1)+" MB":Math.max(1,Math.ceil(bytes/1024))+" KB";
  const extMime={png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",webp:"image/webp",pdf:"application/pdf",zip:"application/zip",csv:"text/csv"};
  let scope=null;
  const current=s=>scope===s;
  async function rpc(s,name,args={}){
    const {data,error}=await s.db.rpc(name,args);
    if(error)throw new Error(error.message||"The request failed.");
    return data;
  }
  function message(s,text,error=false){
    if(!current(s))return;
    const node=s.root.querySelector("[data-task-message]");
    if(node){node.textContent=text||"";node.classList.toggle("error",error);}
  }
  function setBusy(s,busy){
    s.busy=busy;
    if(!current(s))return;
    s.root.setAttribute("aria-busy",String(busy));
    s.root.querySelectorAll("button,input,textarea,select").forEach(control=>control.disabled=busy);
  }
  async function operation(s,fn){
    if(!current(s)||s.busy)return;
    setBusy(s,true);message(s,"");
    try{await fn();}
    catch(error){if(current(s))message(s,error.message||"Could not complete the request. Try again.",true);}
    finally{
      if(current(s)){
        setBusy(s,false);
        if(s.pendingLesson){const id=s.pendingLesson;s.pendingLesson="";openLesson(id);}
      }
    }
  }
  const statusLine=()=>'<p data-task-message class="task-message message" role="status" aria-live="polite"></p>';
  function empty(text){return `<p class="workspace-empty">${escapeHTML(text)}</p>`;}
  async function refreshAttention(s){
    try {const count=await rpc(s,"get_weekly_task_attention",{p_cohort:s.cohortId,p_group:s.groupId||null});if(current(s))s.onAttention?.(Math.max(0,Number(count)||0));}catch{}
  }
  function showLoading(s){s.root.innerHTML=statusLine()+'<p class="workspace-empty" role="status">Loading weekly tasks…</p>';}
  async function loadList(s){
    const data=await rpc(s,"list_weekly_task_workspace",{p_cohort:s.cohortId,p_group:s.groupId||null});
    if(!current(s))return;
    s.data=data||{entries:[]};s.detail=null;s.loaded=true;
    renderList(s);void refreshAttention(s);
  }
  function renderList(s){
    const entries=s.data?.entries||[];
    const total=entries.length,waiting=entries.filter(e=>e.status==="submitted").length,
      corrected=entries.filter(e=>["changes_requested","revising"].includes(e.status)).length,
      approved=entries.filter(e=>["approved","completed"].includes(e.status)).length,
      completed=entries.filter(e=>e.status==="completed").length;
    const metrics=s.role==="mentee"?[["Tasks",total],["Under review",waiting],["Corrections",corrected],["Approved",approved],["Final submitted",completed]]:
      [["Assigned task records",total],["Needs review",waiting],["Corrections",corrected],["Approved",approved],["Final submitted",completed]];
    const formSettings=s.role==="administrator"?`<details class="task-form-settings" ${s.data?.form_configured?"":"open"}>
      <summary>Google Form for this cohort ${s.data?.form_configured?'<span class="task-status task-status-approved">Configured</span>':'<span class="task-status task-status-changes_requested">Not configured</span>'}</summary>
      <form data-task-form="settings" class="content-form"><label for="task-google-form">Google Forms responder link</label>
        <input id="task-google-form" name="url" type="url" maxlength="2048" placeholder="https://forms.gle/…" value="${escapeHTML(s.data?.form_url||"")}">
        <p class="muted">Only approved mentees can access this link through the task workflow. Leave blank to remove it.</p>
        <button type="submit">Save cohort form</button></form></details>`:"";
    const available = entries.filter(e=>e.can_start);
    const startForm = s.role==="mentee" ? `<section class="task-surface task-start"><h4>Submit your weekly task</h4>
      ${available.length?`<form data-task-form="start" class="content-form"><label for="task-lesson-select">Select a weekly task</label>
      <select id="task-lesson-select" name="lesson" required><option value="">Choose your task</option>
      ${available.map(e=>`<option value="${escapeHTML(e.lesson_id)}">Week ${escapeHTML(e.week_number)} · ${escapeHTML(e.title)} — ${escapeHTML(labels[e.status]||e.status)}</option>`).join("")}</select>
      <button type="submit">Open submission form</button></form>`:empty(entries.some(e=>e.status==="awaiting_mentor")?"Ask Academy admin to assign your mentor before submitting.":"No new tasks are ready for submission. Published tasks and existing submissions are listed below.")}</section>` : "";
    s.root.innerHTML=`<div class="task-heading"><div><h3>${s.role==="mentee"?"My weekly tasks":"Weekly task submissions"}</h3>
      <p class="muted">${s.role==="administrator"?"Monitor assigned work and reviews across your selected cohort or group.":s.role==="mentor"?"Review your group's weekly tasks and give feedback.":"Submit your work privately for mentor approval before publishing on LinkedIn."}</p></div>
      <button type="button" class="button-secondary" data-task-action="refresh">Refresh</button></div>
      ${statusLine()}<div class="task-metrics">${metrics.map(([name,value])=>`<div class="task-metric"><span>${escapeHTML(name)}</span><strong>${value}</strong></div>`).join("")}</div>
      ${startForm}${formSettings}
      <div class="task-filters"><label>Search<input data-task-filter="search" type="search" value="${escapeHTML(s.search)}" placeholder="${s.role==="mentee"?"Search tasks":"Search mentee, group or task"}"></label>
      <label>Status<select data-task-filter="status"><option value="">All statuses</option>${Object.entries(labels).map(([id,label])=>`<option value="${id}" ${s.filter===id?"selected":""}>${escapeHTML(label)}</option>`).join("")}</select></label>
      <label>Week<select data-task-filter="week"><option value="">All weeks</option>${[...new Set(entries.map(e=>Number(e.week_number)))].sort((a,b)=>a-b).map(week=>`<option value="${week}" ${s.week===String(week)?"selected":""}>Week ${week}</option>`).join("")}</select></label></div>
      <div data-task-list class="task-list"></div>`;
    renderRows(s);
  }
  function renderRows(s){
    const root=s.root.querySelector("[data-task-list]");if(!root)return;
    const entries=(s.data?.entries||[]).filter(e=>(!s.filter||e.status===s.filter)&&(!s.week||String(e.week_number)===s.week)
      &&(!s.lessonId||e.lesson_id===s.lessonId)&&(!s.search||[e.title,e.mentee_name,e.group_name].join(" ").toLowerCase().includes(s.search.toLowerCase())));
    root.innerHTML=`${s.lessonId?'<button type="button" class="button-secondary" data-task-action="clear-lesson">Show all tasks</button>':""}${entries.length?entries.map(e=>{
      const title=s.role==="mentee"?e.title:e.mentee_name||"Mentee";
      const subtitle=s.role==="mentee"?e.group_name:`${e.title} · ${e.group_name}`;
      const canOpen=Boolean(e.submission_id),canStart=e.can_start&&!canOpen;
      return `<article class="task-record"><div class="task-record-main"><span class="task-week">Week ${escapeHTML(e.week_number)}</span><h4>${escapeHTML(title)}</h4>
      <p class="muted">${escapeHTML(subtitle)}</p>${s.role==="mentee"&&e.weekly_task?`<p class="task-instructions-preview">${escapeHTML(e.weekly_task)}</p>`:""}</div>
      <div class="task-record-actions">${badge(e.status)}
      ${canOpen?`<button type="button" class="button-secondary" data-task-action="open" data-id="${escapeHTML(e.submission_id)}">${e.status==="draft"&&s.role==="mentee"?"Continue submission":e.status==="submitted"&&s.role==="mentor"?"Review":"View task"}</button>`:canStart?`<button type="button" data-task-action="start" data-id="${escapeHTML(e.lesson_id)}">Submit weekly task</button>`:e.status==="awaiting_mentor"?'<span class="muted">Contact Academy admin to assign your mentor.</span>':""}</div></article>`;
    }).join(""):empty((s.data?.entries||[]).length?"No tasks match your filters.":"No published weekly tasks are available for this scope yet.")}`;
  }
  async function openTaskForLesson(s,id){
    if(s.role!=="mentee")return;
    if(!s.data)await loadList(s);
    if(!current(s))return;
    const entry=(s.data?.entries||[]).find(e=>e.lesson_id===id);
    if(!entry){s.lessonId="";renderList(s);throw new Error("This task is not published for you yet. Ask your mentor to check its publication and group.");}
    if(entry.submission_id){
      await loadDetail(s,entry.submission_id);
    }else if(entry.can_start){
      const submission=await rpc(s,"start_weekly_task",{p_lesson:id});
      if(current(s))await loadDetail(s,submission);
    }else{
      s.lessonId=id;renderList(s);
      throw new Error("You need an assigned mentor before you can submit this task. Contact Academy admin.");
    }
    if(current(s))s.root.scrollIntoView({block:"start"});
  }
  async function loadDetail(s,id){
    const detail=await rpc(s,"get_weekly_task_detail",{p_submission:id});
    if(!current(s))return;
    s.detail=detail;renderDetail(s);void refreshAttention(s);
  }
  function renderFiles(v,editable){
    const files=v.files||[];
    return files.length?`<ul class="task-files">${files.map(f=>`<li><span class="task-file-icon" aria-hidden="true">▤</span>
      <div class="task-file-name"><strong>${escapeHTML(f.file_name)}</strong><small>${sizeText(Number(f.size_bytes)||0)}${f.uploaded?"":" · Upload incomplete"}</small></div>
      ${f.uploaded?`<button type="button" class="button-secondary" data-task-action="download" data-id="${escapeHTML(f.id)}">Download</button>`:""}
      ${editable?`<button type="button" class="button-secondary" data-task-action="remove-file" data-id="${escapeHTML(f.id)}">Remove</button>`:""}</li>`).join("")}</ul>`:empty("No attachments.");
  }
  function historyVersion(v,open){
    return `<details class="task-history-item" ${open?"open":""}><summary>Version ${escapeHTML(v.version)} · ${v.submitted_at?escapeHTML(stamp(v.submitted_at)):"Draft"} ${v.decision?badge(v.decision):''}</summary>
      <div class="task-version-body">${v.task_snapshot?`<details><summary>Instructions at submission</summary><p class="task-text">${escapeHTML(v.task_snapshot)}</p></details>`:""}
      ${v.caption?`<h4>Proposed LinkedIn caption</h4><p class="task-text">${escapeHTML(v.caption)}</p>`:""}
      ${v.notes?`<h4>Work notes</h4><p class="task-text">${escapeHTML(v.notes)}</p>`:""}
      ${v.work_url?`<p>${anchor(v.work_url,"Open shared work link")}</p>`:""}
      <h4>Attachments</h4>${renderFiles(v,false)}
      ${v.reviewed_at?`<div class="task-feedback"><strong>${v.decision==="approved"?"Mentor approved":"Mentor requested corrections"}</strong>
      <p class="task-text">${escapeHTML(v.feedback||"No additional feedback.")}</p><small>${escapeHTML(v.reviewer_name||"Mentor")} · ${escapeHTML(stamp(v.reviewed_at))}</small></div>`:""}
      </div></details>`;
  }
  function renderDetail(s){
    const d=s.detail,versions=d.versions||[],v=versions.find(v=>v.version===d.current_version),latestSubmitted=versions.find(v=>v.submitted_at);
    const draft=d.can_edit&&v?`<div class="task-surface"><h4>Version ${v.version} · Draft</h4>
      <form data-task-form="draft" class="content-form">
        <label for="task-caption">Proposed LinkedIn caption</label>
        <textarea name="caption" id="task-caption" rows="6" maxlength="5000" placeholder="Write the caption you intend to publish, including your mentor and GeoKloud Consulting.">${escapeHTML(v.caption)}</textarea>
        <label for="task-notes">Work notes (optional)</label>
        <textarea name="notes" id="task-notes" rows="3" maxlength="5000" placeholder="Add context or questions for your mentor.">${escapeHTML(v.notes)}</textarea>
        <label for="task-work-url">Shared work link (optional if uploading files)</label>
        <input id="task-work-url" name="work_url" type="url" maxlength="2048" placeholder="https://…" value="${escapeHTML(v.work_url||"")}">
        <p class="muted">Link to an appropriately shared file, map or project. Ensure your mentor can open it.</p>
        <label for="task-files">Attachments (optional if sharing a link)</label>
        ${renderFiles(v,true)}
        <input id="task-files" type="file" name="files" multiple accept=".png,.jpg,.jpeg,.webp,.pdf,.zip,.csv">
        <p class="muted">Up to 5 attachments per version, 10 MB each. For larger GIS projects, use a shared link.</p>
        <div class="task-buttons"><button type="button" class="button-secondary" data-task-action="upload">Upload selected files</button></div>
        <div class="task-buttons"><button type="submit" name="intent" value="save" class="button-secondary">Save draft</button>
        <button type="submit" name="intent" value="submit">Submit for mentor review</button></div>
      </form></div>`:"";
    const review=d.can_review?`<section class="task-surface"><h4>Review version ${d.current_version}</h4><form data-task-form="review" class="content-form">
      <label for="task-feedback">Feedback (required for corrections)</label>
      <textarea id="task-feedback" name="feedback" rows="4" maxlength="5000" placeholder="Tell the mentee what is good or what must change."></textarea>
      <div class="task-buttons"><button type="submit" name="decision" value="changes_requested" class="button-secondary task-correction">Request corrections</button>
      <button type="submit" name="decision" value="approved" class="task-approve">Approve task</button></div></form></section>`:"";
    const corrections=d.can_revise?`<section class="task-surface task-feedback"><h4>Corrections requested</h4>
      <p class="task-text">${escapeHTML(latestSubmitted?.feedback||"Review your mentor’s feedback below.")}</p>
      <p class="muted">Start a new version with your previous text. Upload the revised work or provide a new link; past submissions remain in history.</p>
      <button type="button" data-task-action="revise">Start revision</button></section>`:"";
    const completion=d.can_complete?`<section class="task-surface task-approved"><h4>Approved — ready to publish</h4>
      <p>Publish the approved work on LinkedIn, tag your mentor and GeoKloud Consulting, then submit the post link to the cohort Google Form.</p>
      <div class="task-buttons">${anchor("https://www.linkedin.com/feed/","Open LinkedIn")}
      ${latestSubmitted?.caption?'<button type="button" class="button-secondary" data-task-action="copy-caption">Copy approved caption</button>':""}
      ${d.form_url?anchor(d.form_url,"Open Google Form"):'<span class="task-status task-status-changes_requested">Google Form not configured</span>'}</div>
      ${d.form_url?`<form data-task-form="complete" class="content-form"><label for="task-linkedin">Published LinkedIn post URL</label>
      <input id="task-linkedin" name="linkedin" type="url" required maxlength="2048" placeholder="https://www.linkedin.com/posts/…">
      <label class="task-check"><input name="confirmed" type="checkbox" required> I have already submitted the post to the Google Form.</label>
      <p class="muted">This records your confirmation. It does not verify the Google Form response automatically.</p><button type="submit">Record final submission</button></form>`:"<p class='muted'>Ask your administrator to configure the cohort form.</p>"}</section>`:"";
    const completed=d.status==="completed"?`<div class="task-approved task-surface"><h4>Final submission recorded</h4><p class="muted">Mentee-confirmed Google Form submission · ${escapeHTML(stamp(d.completed_at))}</p>${anchor(d.linkedin_url,"View submitted LinkedIn post")}</div>`:"";
    s.root.innerHTML=`<div class="task-heading"><button type="button" data-task-action="back" class="button-secondary">← All tasks</button><div>${badge(d.status)}</div></div>
      ${statusLine()}<section class="task-surface"><span class="task-week">Week ${escapeHTML(d.week_number)}</span>
      <h3>${escapeHTML(d.title)}</h3>${s.role!=="mentee"?`<p class="muted">${escapeHTML(d.mentee_name)}</p>`:""}
      ${d.weekly_task?`<h4>Task instructions</h4><p class="task-text">${escapeHTML(d.weekly_task)}</p>`:""}</section>
      ${s.role==="mentee"&&d.status==="draft"&&!d.can_edit?empty("This draft is not currently editable. Ask Academy admin to check your mentor assignment and the lesson’s publication status."):""}
      ${draft}${corrections}${completion}${completed}
      ${versions.filter(x=>!(d.can_edit&&x.id===v?.id)).length?`<section class="task-history"><h4>Submission history</h4>${versions.filter(x=>!(d.can_edit&&x.id===v?.id)).map((item,i)=>historyVersion(item,i===0)).join("")}</section>`:""}
      ${review}`;
  }
  function draftValues(s){
    const form=s.root.querySelector("[data-task-form=draft]");
    const v=s.detail.versions.find(x=>x.version===s.detail.current_version);
    if(!form||!v)throw new Error("Open your draft first.");
    return {p_version:v.id,p_caption:form.elements.caption.value,p_notes:form.elements.notes.value,p_work_url:form.elements.work_url.value};
  }
  async function saveDraft(s,submit=false){
    const args=draftValues(s);
    await rpc(s,"save_weekly_task_draft",{...args,p_submit:submit});
    return args.p_version;
  }
  function findFile(s,id){return (s.detail?.versions||[]).flatMap(v=>v.files||[]).find(f=>f.id===id);}
  async function uploadFiles(s){
    const input=s.root.querySelector("#task-files"),files=Array.from(input?.files||[]);
    if(!files.length)throw new Error("Select at least one file to upload.");
    const v=s.detail.versions.find(x=>x.version===s.detail.current_version);
    if(files.length+(v.files||[]).length>MAX_FILES)throw new Error("Maximum five attachments per version.");
    for(const file of files){
      const mime=extMime[file.name.split(".").pop().toLowerCase()];
      if(!mime||file.size<1||file.size>MAX_BYTES)throw new Error("Use PNG, JPEG, WebP, PDF, CSV or ZIP files up to 10 MB.");
    }
    const version=await saveDraft(s,false);
    for(const file of files){
      if(!current(s))return;
      const mime=extMime[file.name.split(".").pop().toLowerCase()];
      message(s,"Uploading "+file.name+"…");
      const slot=await rpc(s,"reserve_weekly_task_file",{p_version:version,p_name:file.name,p_mime:mime,p_size:file.size});
      if(!current(s))return;
      const {error}=await s.db.storage.from(BUCKET).upload(slot.storage_path,file,{contentType:mime,upsert:false});
      if(error){
        try{await rpc(s,"discard_weekly_task_file",{p_file:slot.id});}catch{}
        if(current(s))await loadDetail(s,s.detail.id);
        throw new Error("Could not upload "+file.name+". Check your connection or remove the incomplete attachment.");
      }
    }
    if(current(s)){await loadDetail(s,s.detail.id);message(s,"Attachments uploaded. Submit for review when ready.");}
  }
  async function download(s,file){
    if(!file?.uploaded)throw new Error("This attachment is unavailable.");
    const {data,error}=await s.db.storage.from(BUCKET).download(file.storage_path);
    if(error||!data)throw new Error("Could not download the private attachment.");
    if(!current(s))return;
    const url=URL.createObjectURL(data),a=document.createElement("a");
    a.href=url;a.download=file.file_name;a.rel="noopener";document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function onClick(s,event){
    const button=event.target.closest("[data-task-action]");if(!button||!current(s))return;
    const action=button.dataset.taskAction,id=button.dataset.id;
    if(action==="clear-lesson"){s.lessonId="";renderRows(s);return;}
    void operation(s,async()=>{
      switch(action){
        case "refresh":case "back":await loadList(s);if(current(s))s.root.scrollIntoView({block:"start"});break;
        case "open":await loadDetail(s,id);if(current(s))s.root.scrollIntoView({block:"start"});break;
        case "start":await openTaskForLesson(s,id);break;
        case "revise":{
          const submission=await rpc(s,"start_weekly_task",{p_lesson:s.detail.lesson_id});
          if(current(s)){await loadDetail(s,submission);s.root.scrollIntoView({block:"start"});}break;
        }
        case "upload":await uploadFiles(s);break;
        case "remove-file":{
          const file=findFile(s,id);if(!file)throw new Error("Attachment not found.");
          await saveDraft(s,false);
          if(file.uploaded){
            const {error}=await s.db.storage.from(BUCKET).remove([file.storage_path]);if(error)throw new Error("Could not remove attachment.");
          }
          await rpc(s,"discard_weekly_task_file",{p_file:id});
          if(current(s)){await loadDetail(s,s.detail.id);message(s,"Attachment removed.");}break;
        }
        case "download":await download(s,findFile(s,id));break;
        case "copy-caption":{
          const caption=s.detail.versions.find(x=>x.submitted_at&&x.decision==="approved")?.caption||"";
          if(!caption||!navigator.clipboard)throw new Error("Copy the caption from submission history instead.");
          await navigator.clipboard.writeText(caption);message(s,"Approved caption copied.");break;
        }
      }
    });
  }
  function onSubmit(s,event){
    const form=event.target;if(!form.dataset.taskForm)return;
    event.preventDefault();const kind=form.dataset.taskForm,submitter=event.submitter?.value;
    const fields=Object.fromEntries(new FormData(form));
    void operation(s,async()=>{
      if(kind==="start"){
        await openTaskForLesson(s,fields.lesson);
      }else if(kind==="settings"){
        await rpc(s,"set_weekly_task_form",{p_cohort:s.cohortId,p_url:fields.url||""});
        if(current(s)){await loadList(s);message(s,"Cohort Google Form settings saved.");}
      }else if(kind==="draft"){
        // An unuploaded file selection must not be silently left behind.
        if(submitter==="submit"&&form.elements.files.files.length)throw new Error("Upload selected attachments first, or clear the file selection.");
        await saveDraft(s,submitter==="submit");
        if(current(s)){await loadDetail(s,s.detail.id);message(s,submitter==="submit"?"Submitted for mentor review.":"Draft saved.");}
      }else if(kind==="review"){
        if(!["approved","changes_requested"].includes(submitter))throw new Error("Choose a review decision.");
        await rpc(s,"review_weekly_task",{p_submission:s.detail.id,p_version:s.detail.current_version,p_decision:submitter,p_feedback:fields.feedback||""});
        if(current(s)){await loadDetail(s,s.detail.id);message(s,submitter==="approved"?"Task approved.":"Corrections requested.");}
      }else if(kind==="complete"){
        await rpc(s,"complete_weekly_task",{p_submission:s.detail.id,p_version:s.detail.current_version,p_linkedin_url:fields.linkedin||"",p_form_confirmed:fields.confirmed==="on"});
        if(current(s)){await loadDetail(s,s.detail.id);message(s,"Final submission recorded.");}
      }
    });
  }
  function mount(context){
    reset();
    const s=scope={...context,data:null,detail:null,busy:false,loaded:false,search:"",filter:"",week:"",lessonId:"",pendingLesson:""};
    if(!s.root)return;
    if(s.previewActive){s.root.innerHTML=empty("Weekly task submissions contain private learner work and are available from the administrator’s own workspace, not a role preview.");return;}
    s.root.addEventListener("click",e=>onClick(s,e),{signal:(s.controller=new AbortController()).signal});
    s.root.addEventListener("submit",e=>onSubmit(s,e),{signal:s.controller.signal});
    const filter=e=>{
      const key=e.target.dataset.taskFilter;if(!key||!current(s))return;
      if(key==="search")s.search=e.target.value;else if(key==="status")s.filter=e.target.value;else if(key==="week")s.week=e.target.value;
      renderRows(s);
    };
    s.root.addEventListener("input",filter,{signal:s.controller.signal});
    s.root.addEventListener("change",filter,{signal:s.controller.signal});
    s.root.innerHTML='<p class="workspace-empty">Open Weekly Tasks to view submissions.</p>';
    void refreshAttention(s);
  }
  function show(){
    const s=scope;if(!s||s.previewActive||s.loaded||s.busy)return;
    showLoading(s);
    void operation(s,async()=>{
      try{await loadList(s);if(current(s))s.loaded=true;}
      catch(error){if(current(s))s.root.innerHTML=statusLine()+'<button type="button" class="button-secondary" data-task-action="refresh">Try again</button>';throw error;}
    });
  }
  function openLesson(id){
    const s=scope;
    if(!s||s.previewActive||s.role!=="mentee")return;
    if(s.busy){s.pendingLesson=id;return;}
    if(!s.data)showLoading(s);
    void operation(s,async()=>{await loadList(s);if(current(s))await openTaskForLesson(s,id);});
  }
  function focusLesson(id){
    if(!scope||scope.previewActive)return;
    scope.lessonId=id;
    if(scope.data){scope.detail=null;renderList(scope);}else show();
  }
  function reset(){if(scope){scope.controller?.abort();scope=null;}}
  window.addEventListener?.("focus",()=>{if(scope&&!scope.previewActive)void refreshAttention(scope);});
  window.GK_WEEKLY_TASKS={mount,show,focusLesson,openLesson,reset};
})();
