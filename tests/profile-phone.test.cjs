const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('portal/app.js','utf8');
const html = fs.readFileSync('portal/index.html','utf8');
for (const id of ['profile-country-code','profile-phone','profile-phone-locked','profile-phone-display','profile-phone-save']) {
  assert.ok(html.includes('id="'+id+'"'));
}
assert.match(html,/id="profile-phone-display"[^>]*readonly/);
const fields = new Map();
const document = {getElementById(id) {
  if (!fields.has(id)) fields.set(id,{value:'',hidden:false,disabled:false,textContent:''});
  return fields.get(id);
}};
let calls=0, confirm=true, saved='', fail=false;
const db={auth:{
  async updateUser({data}){calls++; if(fail)return {error:{message:'already locked'}};saved=data.phone_number;return {data:{user:{id:'own',user_metadata:{phone_number:saved}}}};},
  async getUser(){return {data:{user:{id:'own',user_metadata:{phone_number:saved}}}};}
}};
const helperSource=source.slice(source.indexOf('  function isLockedProfilePhone'),source.indexOf('  document.getElementById("profile-form").addEventListener'));
const ctx={document,db,window:{confirm:()=>confirm},setMessage:(el,msg,error=false)=>{el.textContent=msg;el.error=error;},activeProfile:{id:'own'},profilePhoneLocked:false,profilePhoneSaving:false};
vm.createContext(ctx);vm.runInContext(helperSource,ctx);
const {isLockedProfilePhone,formatProfilePhone,renderProfilePhone,saveProfilePhone}=ctx;
assert.equal(formatProfilePhone('+234','803 123-4567'),'+2348031234567');
assert.equal(formatProfilePhone('44','7700900123'),'+447700900123');
for (const [code,number] of [['0','123456789'],['+1234','1234567'],['+234',''],['+234','123'],['+234','a123456789'],['+234','+234123456789'],['+234','1234567890123456']]) {
  assert.equal(formatProfilePhone(code,number),null);
}
assert.ok(isLockedProfilePhone('+2348031234567'));
assert.ok(!isLockedProfilePhone('2348031234567'));
assert.ok(!isLockedProfilePhone('+2348031234567\n'));
const get=id=>document.getElementById(id);
const event={preventDefault(){}};
(async()=>{
  renderProfilePhone('23456789');
  assert.equal(get('profile-phone').value,'23456789');
  assert.equal(get('profile-country-code').value,'');
  assert.equal(get('profile-phone-save').hidden,false);
  get('profile-country-code').value='+234';
  confirm=false;await saveProfilePhone(event);assert.equal(calls,0);
  confirm=true;await saveProfilePhone(event);
  assert.equal(calls,1);
  assert.equal(saved,'+23423456789');
  assert.equal(get('profile-phone-entry').hidden,true);
  assert.equal(get('profile-phone-locked').hidden,false);
  assert.equal(get('profile-phone-display').value,saved);
  assert.equal(get('profile-phone-save').hidden,true);
  await saveProfilePhone(event);assert.equal(calls,1,'locked form cannot save again');
  // Reopening with server state retains the lock.
  renderProfilePhone(saved);assert.equal(get('profile-phone-display').value,saved);
  // Stale tab: a concurrent save is resolved to the server's locked value.
  renderProfilePhone(null);get('profile-country-code').value='+44';get('profile-phone').value='7700900123';fail=true;
  await saveProfilePhone(event);assert.equal(get('profile-phone-display').value,saved);
  assert.equal(get('profile-phone-save').hidden,true);
  console.log('Phone checks passed: country code, validation, confirmation, legacy entry, persistent lock and concurrent save.');
})().catch(error=>{console.error(error);process.exitCode=1;});
