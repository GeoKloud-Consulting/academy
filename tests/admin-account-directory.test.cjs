const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const elements = new Map();
let focused = "";
function element(id) {
  if (!elements.has(id)) {
    elements.set(id, {
      value: "", innerHTML: "", textContent: "", disabled: false,
      classList: {toggle(){}, add(){}, remove(){}},
      listeners: new Map(),
      addEventListener(type, callback) { this.listeners.set(type, callback); },
      querySelector(selector) { return selector === "[data-user-expand]" ? {focus(){focused="first row";}} : null; },
      focus() { focused = id; },
    });
  }
  return elements.get(id);
}
const document = {getElementById: element, addEventListener(){}};
const ctx = {document, window: {addEventListener(){}, dispatchEvent(){}}, console};
const source = fs.readFileSync("portal/admin.js","utf8").replace(/\}\)\(\);\s*$/, `
  globalThis.directoryTest = {
    renderUsers, toggleAccountDetails, changeAccountDirectoryPage, resetAccountDirectoryFilters,
    beginAssignmentEdit, cancelAssignmentEdit, bindEvents,
    load(state) {
      users=state.users; cohorts=state.cohorts; mentorGroups=state.mentorGroups;
      userAssignments=state.assignments; assignmentsLoaded=true; currentAdminId="admin";
      userDirectoryPage=1; expandedUserId=null; assignmentEditing.clear(); assignmentSaving.clear();
    }
  };
})();`);
vm.createContext(ctx);
vm.runInContext(source,ctx);
const t=ctx.directoryTest;
const users=Array.from({length:37},(_,i)=>({
  id:"user-"+i, full_name:i===0?"Test <Mentee>":"Learner "+i, email:"person"+i+"@example.test",
  role:i===2?"mentor":"mentee", account_status:i===4?"inactive":"active", must_change_password:i===0
}));
users.push({id:"admin",full_name:"",email:"admin@example.test",role:"administrator",account_status:"active",must_change_password:false});
t.load({users,cohorts:[{id:"c1",name:"Cohort 3",status:"active"},{id:"c2",name:"Cohort 4",status:"active"}],
  mentorGroups:[{id:"g1",cohort_id:"c1",name:"Group B"},{id:"g2",cohort_id:"c2",name:"Group C"}],
  assignments:{"user-0":[{cohort_id:"c1",group_id:"g1"},{cohort_id:"c2",group_id:null}],"user-2":[{cohort_id:"c1",group_id:null}]}});
const markup=()=>element("user-list").innerHTML;
const rows=()=>[...markup().matchAll(/data-user-row="([^"]+)"/g)].map(x=>x[1]);
const expanded=()=>[...markup().matchAll(/data-user-expand="([^"]+)" aria-expanded="true"/g)].map(x=>x[1]);
const listener=(id,type)=>element(id).listeners.get(type);
t.bindEvents();
t.renderUsers();
assert.equal(rows().length,15);
assert.match(markup(),/Showing 1–15 of 38 accounts/);
assert.match(markup(),/Test &lt;Mentee&gt;/);
assert.doesNotMatch(markup(),/person0@example.test|data-user-edit=|user-assignment-cohort/);
assert.equal(expanded().length,0);

// Open through the same delegated click used by the browser.
listener("user-list","click")({target:{closest(){return {dataset:{userExpand:"user-0"}}}}});
assert.deepEqual(expanded(),["user-0"]);
assert.match(markup(),/person0@example.test/);
assert.match(markup(),/Cohort 3/);
assert.match(markup(),/Group B/);
assert.match(markup(),/Cohort 4/);
assert.match(markup(),/Change required/);
assert.match(markup(),/data-user-edit="user-0"/);
assert.match(markup(),/data-user-delete="user-0"/);
assert.doesNotMatch(markup(),/person1@example.test|user-assignment-cohort/);
assert.equal(focused,"account-toggle-user-0");

// A single expanded account, and real selects only during editing.
t.beginAssignmentEdit("user-0");
assert.match(markup(),/class="user-assignment-cohort"/);
assert.match(markup(),/class="user-assignment-group"/);
assert.match(markup(),/data-assignment-save="user-0"/);
assert.equal(focused,"account-cohort-user-0");
t.toggleAccountDetails("user-1");
assert.deepEqual(expanded(),["user-1"]);
assert.doesNotMatch(markup(),/person0@example.test|user-assignment-cohort/);
assert.match(markup(),/Unsaved assignment/);
t.toggleAccountDetails("user-0");
assert.match(markup(),/data-assignment-save="user-0"/);
t.cancelAssignmentEdit("user-0");
assert.doesNotMatch(markup(),/user-assignment-cohort|Unsaved assignment/);
t.toggleAccountDetails("user-0");
assert.equal(expanded().length,0);

// Pagination covers all filtered accounts and clamps when filters change.
listener("user-list","click")({target:{closest(){return {dataset:{userPage:"next"}}}}});
assert.equal(focused,"first row");
assert.match(markup(),/Showing 16–30 of 38 accounts/);
assert.equal(rows().length,15);
t.changeAccountDirectoryPage("next");
assert.match(markup(),/Showing 31–38 of 38 accounts/);
assert.equal(rows().length,8);
assert.match(markup(),/data-user-page="next" disabled/);
t.changeAccountDirectoryPage("next");
assert.equal(rows().length,8);
element("user-search").value="person20@example.test";
listener("user-search","input")();
assert.deepEqual(rows(),["user-20"]);
assert.match(markup(),/Showing 1–1 of 1 account/);
element("user-search").value="";
element("user-role-filter").value="mentor";
listener("user-role-filter","change")();
assert.deepEqual(rows(),["user-2"]);
t.toggleAccountDetails("user-2");
t.beginAssignmentEdit("user-2");
assert.match(markup(),/user-assignment-cohort/);
assert.doesNotMatch(markup(),/user-assignment-group/);
t.cancelAssignmentEdit("user-2");
element("user-role-filter").value="administrator";
listener("user-role-filter","change")();
assert.deepEqual(rows(),["admin"]);
assert.match(markup(),/Administrator account/);
t.toggleAccountDetails("admin");
assert.match(markup(),/Protected account/);
assert.doesNotMatch(markup(),/data-user-edit=|data-user-delete=|data-user-status=|data-assignment-edit=/);
element("user-role-filter").value="";
element("user-status-filter").value="inactive";
listener("user-status-filter","change")();
assert.deepEqual(rows(),["user-4"]);
t.toggleAccountDetails("user-4");
assert.match(markup(),/data-assignment-edit="user-4" disabled/);
assert.match(markup(),/Reactivate/);
element("user-search").value="nonexistent";
listener("user-search","input")();
assert.match(markup(),/No matching accounts found/);
assert.equal(rows().length,0);
console.log("Account directory checks passed: collapsed rows, single expansion, protected accounts, editing, pagination, search, role/status filters and HTML escaping.");
