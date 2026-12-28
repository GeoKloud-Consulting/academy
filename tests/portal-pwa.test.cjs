const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const manifest = JSON.parse(fs.readFileSync('portal/manifest.webmanifest','utf8'));
const html = fs.readFileSync('portal/index.html','utf8');
const source = fs.readFileSync('portal/pwa.js','utf8');

assert.equal(manifest.id,'/portal/');
assert.equal(manifest.start_url,'/portal/');
assert.equal(manifest.scope,'/portal/');
assert.equal(manifest.display,'standalone');
assert.match(html,/rel="manifest" href="\/portal\/manifest.webmanifest"/);
assert.match(html,/rel="apple-touch-icon"/);
assert.ok(html.indexOf('/portal/pwa.js') < html.indexOf('/portal/app.js'));
for(const icon of manifest.icons){
 const data=fs.readFileSync(icon.src.slice(1));
 assert.equal(data.toString('hex',0,8),'89504e470d0a1a0a');
 assert.equal(data.readUInt32BE(16)+'x'+data.readUInt32BE(20),icon.sizes);
}
assert.ok(manifest.icons.some(icon=>icon.purpose==='maskable'));
const apple=fs.readFileSync('portal/icons/apple-touch-180.png');
assert.equal(apple.readUInt32BE(16),180);

async function workerChecks(){
 const handlers=new Map(),added=[],deleted=[];
 const cache={addAll:async urls=>added.push(...urls),match:async url=>url.endsWith('offline.html')?'offline-page':'public-icon'};
 const caches={open:async()=>cache,keys:async()=>['unrelated-cache','gk-academy-portal-offline-v0','gk-academy-portal-offline-v1'],delete:async key=>deleted.push(key)};
 let claim=false,network=true,fetches=0;
 const self={location:{origin:'https://academy.example'},clients:{claim:async()=>{claim=true;}},addEventListener:(event,fn)=>handlers.set(event,fn)};
 vm.runInNewContext(fs.readFileSync('portal/sw.js','utf8'),{self,caches,URL,Response,fetch:async()=>{fetches++;if(!network)throw Error('offline');return 'network-page';}});
 async function lifecycle(name){let task;handlers.get(name)({waitUntil:p=>task=p});await task;}
 await lifecycle('install');
 assert.deepEqual(added,['/portal/offline.html','/portal/icons/app-192.png']);
 await lifecycle('activate');
 assert.deepEqual(deleted,['gk-academy-portal-offline-v0']);
 assert.equal(claim,true);
 function request(url,mode='navigate',method='GET',destination='document'){let value;handlers.get('fetch')({request:{url,mode,method,destination},respondWith:p=>value=p});return value;}
 assert.equal(await request('https://academy.example/portal/'),'network-page');
 network=false;
 assert.equal(await request('https://academy.example/portal/'),'offline-page');
 assert.equal(request('https://example.supabase.co/rest/v1/chat_messages','cors'),undefined);
 assert.equal(request('https://academy.example/portal/api/private','cors'),undefined);
 assert.equal(request('https://academy.example/portal/chat.js','cors'),undefined);
 assert.equal(request('https://academy.example/portal/','navigate','POST'),undefined);
 assert.equal(request('https://academy.example/'),undefined);
 assert.equal(await request('https://academy.example/portal/icons/app-192.png','no-cors','GET','image'),'public-icon');
 assert.equal(fetches,2);
 assert.deepEqual(added,['/portal/offline.html','/portal/icons/app-192.png'],'no private response may be cached');
}

async function clientChecks(){
 const nodes=new Map(),events=new Map(),clicked=[],registered=[];
 const make=(id,hidden=false)=>{
  const classes=new Set(hidden?['hidden']:[]),listeners=new Map(),attrs=new Map();
  return {id,hidden,textContent:'',open:false,dataset:{},listeners,attrs,
    classList:{contains:k=>classes.has(k),add:k=>classes.add(k),remove:k=>classes.delete(k),toggle:(k,on)=>on?classes.add(k):classes.delete(k)},
    addEventListener:(k,fn)=>listeners.set(k,fn),querySelectorAll:()=>[],
    setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k),
    showModal(){this.open=true;},close(){this.open=false;},focus(){},
    click(){clicked.push(id);if(id==='menu-toggle'){const menu=get('main-menu');if(menu.classList.contains('hidden'))menu.classList.remove('hidden');else menu.classList.add('hidden');}
      if(id==='open-chats')get('chat-panel').classList.remove('hidden');}
  };
 };
 const get=id=>{if(!nodes.has(id))nodes.set(id,make(id,['dashboard-view','main-menu','chat-panel','mentor-learning','mentee-learning','admin-view-learning'].includes(id)));return nodes.get(id);};
 const navButtons=['home','learn','chats','menu'].map(action=>{const n=make(action);n.dataset.pwaNav=action;return n;});
 get('pwa-mobile-nav').querySelectorAll=()=>navButtons;
 const installs=[make('login-install'),make('menu-install')];
 const document={getElementById:get,querySelectorAll:selector=>selector==='[data-install-app]'?installs:[],querySelector:selector=>get(selector)};
 const media={matches:false,addEventListener:()=>{}};
 const navigator={onLine:true,serviceWorker:{register:async(...args)=>registered.push(args)}};
 const window={isSecureContext:true,matchMedia:()=>media,addEventListener:(name,fn)=>events.set(name,fn),scrollTo:()=>{}};
 vm.runInNewContext(source,{window,document,navigator,MutationObserver:class{observe(){}},console});
 assert.deepEqual(registered[0][0],'/portal/sw.js');
 assert.equal(registered[0][1].scope,'/portal/');
 assert.equal(installs[0].hidden,false);
 await installs[0].listeners.get('click')();
 assert.equal(get('pwa-install-dialog').open,true);
 get('pwa-close-install').listeners.get('click')();
 assert.equal(get('pwa-install-dialog').open,false);
 let promptCount=0;
 events.get('beforeinstallprompt')({preventDefault(){},prompt:async()=>promptCount++,userChoice:Promise.resolve({outcome:'accepted'})});
 assert.equal(promptCount,0,'must not prompt automatically');
 await installs[0].listeners.get('click')();
 assert.equal(promptCount,1);
 events.get('appinstalled')();
 assert.equal(installs[0].hidden,true);
 const nav=get('pwa-mobile-nav');
 assert.equal(nav.hidden,true);
 const clickNav=action=>nav.listeners.get('click')({target:{closest:()=>({dataset:{pwaNav:action}})}});
 get('dashboard-view').classList.remove('hidden');
 for(const role of ['mentee','mentor','administrator']){
   events.get('gk:portal-ready')({detail:{role}});
   assert.equal(nav.hidden,false);
   clickNav('learn');
   assert.equal(clicked.at(-1),role==='administrator'?'#admin-menu-links [data-admin-view="learning"]':'#'+role+'-panel [data-learner-view="'+role+'-learning"]');
   clickNav('home');
   assert.equal(clicked.at(-1),role==='administrator'?'#admin-menu-links [data-admin-view="dashboard"]':'#'+role+'-panel [data-learner-view="'+role+'-dashboard"]');
 }
 clickNav('chats');
 assert.equal(clicked.at(-1),'open-chats');
 assert.equal(navButtons.find(b=>b.dataset.pwaNav==='chats').attrs.get('aria-current'),'page');
 navigator.onLine=false;events.get('offline')();assert.equal(get('pwa-offline-notice').hidden,false);
 navigator.onLine=true;events.get('online')();assert.equal(get('pwa-offline-notice').hidden,true);
}
(async()=>{await workerChecks();await clientChecks();console.log('PWA checks passed: manifest icons, install prompt, all three role navigation routes, offline fallback and cache privacy.');})().catch(error=>{console.error(error);process.exitCode=1;});
