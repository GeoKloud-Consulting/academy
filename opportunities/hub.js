(function(){
'use strict';
const $=id=>document.getElementById(id);
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const category=s=>/scholar/i.test(s)?'Scholarships':/\bintern(ship)?s?\b/i.test(s)?'Internships':/fellow/i.test(s)?'Fellowships':/grant/i.test(s)?'Grants':/job|consultancy/i.test(s)?'Jobs & consulting':/mentor/i.test(s)?'Mentorships':/training|programme|accelerator/i.test(s)?'Training & programmes':/competit/i.test(s)?'Competitions':/research/i.test(s)?'Research':/conference|workshop/i.test(s)?'Conferences & workshops':'Other calls';
const key=x=>[x.url,x.title,x.organisation].join('|');
function activeListings(items,day){
 return items.filter(x=>x&&typeof x.title==='string'&&typeof x.organisation==='string'&&typeof x.category==='string'&&typeof x.url==='string'&&/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:[/?#][^\s\\]*)?$/i.test(x.url)&&(!x.deadline||date(x.deadline)&&x.deadline>=day));
}
function filter(items,f,day,saved){
 return activeListings(items,day).filter(x=>{
  if(f.saved&&!saved.has(key(x)))return false;
  if(f.category&&category(x.category)!==f.category)return false;
  if(f.remote&&!/\b(remote|home[ -]?based|work from home)\b/i.test([x.category,x.title,x.location,x.country].join(' ')))return false;
  if(f.window==='rolling'&&!x.rolling||f.window==='unknown'&&(x.rolling||x.deadline))return false;
  if(+f.window&&(!x.deadline||Date.parse(x.deadline)-Date.parse(day)>=Number(f.window)*86400000))return false;
  const words=[x.title,x.organisation,x.country,x.location,x.category,category(x.category),x.description,x.eligibility].join(' ').toLowerCase();
  return f.query.trim().toLowerCase().split(/\s+/).every(w=>words.includes(w));
 }).sort((a,b)=>f.sort==='soon'?(a.deadline||'9999').localeCompare(b.deadline||'9999'):String(b.added).localeCompare(String(a.added)));
}
const el=(name,text)=>{const node=document.createElement(name);node.textContent=text;return node;};
    function parseCSV(text) {
        const rows = [];
        let row = [];
        let field = "";
        let insideQuotes = false;

        text = text.replace(/^\uFEFF/, "");

        for (let i = 0; i < text.length; i++) {
            const char = text[i];
            const next = text[i + 1];

            if (insideQuotes) {
                if (char === '"' && next === '"') {
                    field += '"';
                    i++;
                } else if (char === '"') {
                    insideQuotes = false;
                } else {
                    field += char;
                }
            } else if (char === '"') {
                insideQuotes = true;
            } else if (char === ",") {
                row.push(field);
                field = "";
            } else if (char === "\n") {
                row.push(field);
                rows.push(row);
                row = [];
                field = "";
            } else if (char !== "\r") {
                field += char;
            }
        }

        row.push(field);

        if (row.some(value => value.trim() !== "")) {
            rows.push(row);
        }

        if (rows.length < 2) {
            return [];
        }

        const headers = rows[0].map(header => header.trim());

        return rows.slice(1).map(values => {
            const record = {};

            headers.forEach((header, index) => {
                record[header] = String(values[index] ?? "").trim();
            });

            return record;
        });
    }

const today=()=>new Date(Date.now()+3600000).toISOString().slice(0,10);
const fmt=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const storage='gk-academy-opportunities-v1';
let saved=new Set(),data,page=0;
try{saved=new Set(JSON.parse(localStorage.getItem(storage)||'[]'));}catch{}
function card(item){
 const article=el('article',''),left=el('div',''),right=el('div','');
 left.append(el('small',item.category),el('h3',item.title),el('p',[item.organisation,...new Set([item.location,item.country])].filter(Boolean).join(' · ')));
 const details=el('details',''),apply=el('a',item.sourceOnly?'Visit original source ↗':'View application ↗');
 apply.href=item.url;apply.target='_blank';apply.rel='noopener noreferrer';apply.className='action';
 details.append(el('summary','Details & application'),el('p',item.description||'See the official listing for full requirements.'));
 for(const [label,value] of [['Eligibility',item.eligibility],['Funding',item.funding],['Requirements',item.requirements],['Documents',item.documents]]){
  if(value){const p=el('p','');p.append(el('strong',label+' '),value);details.append(p);}
 }
 details.append(apply);
 if(item.email){
  const email=el('a','Apply by email');email.href=item.email;details.append(email);
 }
 if(item.source && item.source!==item.url){
  const source=el('a','Original source ↗');source.href=item.source;source.target='_blank';source.rel='noopener noreferrer';details.append(source);
 }
 details.append(el('p','Confirm eligibility and closing times with the organiser before applying.'));
 left.append(details);
 const button=el('button',''),id=key(item);
 function state(){button.textContent=saved.has(id)?'Saved ✓':'Save';button.setAttribute('aria-pressed',String(saved.has(id)));button.setAttribute('aria-label',button.textContent+' '+item.title);}
 state();button.onclick=()=>{
   if(saved.has(id))saved.delete(id);else saved.add(id);
   try{localStorage.setItem(storage,JSON.stringify([...saved]));}catch{$('fresh').textContent='Saved for this visit only. Browser storage unavailable.';}
   state();updateSaved();if($('saved').checked)render();
 };
 right.append(el('div',item.deadline===today()?'Due today':item.deadline?'Due '+fmt(item.deadline):item.rolling?'Rolling deadline':'Check deadline'),button);
 article.append(left,right);return article;
}
function updateSaved(){
 $('savedCount').textContent='('+activeListings(data.items,today()).filter(x=>saved.has(key(x))).length+')';
}
function render(){
 if(!data)return;
 updateSaved();
 const fields={};for(const k of ['query','category','window','sort'])fields[k]=$(k).value;
 for(const k of ['saved','remote'])fields[k]=$(k).checked;
 const results=filter(data.items,fields,today(),saved),pages=Math.ceil(results.length/10);
 page=Math.max(0,Math.min(page,pages-1));
 $('count').textContent=results.length+' '+(results.length===1?'opportunity':'opportunities');
 $('list').replaceChildren(...results.slice(page*10,page*10+10).map(card));
 if(!results.length)$('list').append(el('p',fields.saved?'No saved listings match these filters.':'No matches. Try a broader search or clear filters.'));
 $('pagination').hidden=pages<2;$('prev').disabled=!page;$('next').disabled=page+1>=pages;
 $('page').textContent='Page '+(page+1)+' of '+pages;
}
for(const k of ['query','category','window','sort','saved','remote'])$(k).oninput=()=>{page=0;render();};
$('clear').onclick=()=>{for(const k of ['query','category','window'])$(k).value='';$('sort').value='latest';$('saved').checked=$('remote').checked=false;page=0;render();};
for(const k of ['prev','next'])$(k).onclick=()=>{page+=k==='next'?1:-1;render();$('count').focus({preventScroll:true});$('count').scrollIntoView({block:'start'});};
document.addEventListener('visibilitychange',()=>{if(!document.hidden)render();});

function publicURL(value){
 try{
  const url=new URL(value);
  if(url.protocol==='https:'&&!url.username&&!url.password&&!/[?&](token|signature|key|access_token|password)=/i.test(url.href))return url.href;
 }catch{}
 return '';
}
function listings(records){
 const entries=new Map();
 for(const row of records){
  const title=row.Title,organisation=row.Organisation||'';
  if(!title||row.Status?.toLowerCase()!=='published')continue;
  const source=publicURL(row['Original source URL']);
  const application=/^broken/i.test(row['Link check'])?'':publicURL(row['Official application URL']);
  const url=application||source;
  if(!url)continue;
  const raw=row['Application deadline'];
  const email=/^mailto:[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(row['Official application URL'])?row['Official application URL']:'';
  const item={title,organisation,url,source,email,sourceOnly:!application,category:row.Category||'Other',
   country:row.Country,location:row.Location,description:row.Description,eligibility:row.Eligibility,
   funding:row['Funding details'],requirements:row.Requirements,documents:row['Required documents'],
   deadline:date(raw)?raw:'',rolling:/^rolling/i.test(raw),added:row['Date discovered']};
  entries.set(key(item),item);
 }
 return activeListings([...entries.values()],today());
}
async function load(){
 $('list').replaceChildren();
 $('list').setAttribute('aria-busy','true');
 $('count').textContent='Loading listings…';
 try{
  const url=new URL(window.GK_SHEETS.opportunities);
  url.searchParams.set('_',Date.now());
  const response=await fetch(url,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Error();
  const records=parseCSV(await response.text());
  if(!records.length||!['Title','Status','Official application URL','Application deadline'].every(k=>k in records[0]))throw Error();
  data={items:listings(records)};
  const categories=[...new Set(data.items.map(x=>category(x.category)))].sort();
  for(const c of categories)$('category').add(new Option(c,c));
  const latest=data.items.map(x=>x.added).filter(date).sort().pop();
  $('fresh').textContent=latest?'Latest additions · '+fmt(latest):'';
  render();
 }catch{
  $('count').textContent='Could not load opportunities';
  const retry=el('button','Try again');retry.onclick=load;
  $('list').append(el('p','Check your connection and try again.'),retry);
 }finally{$('list').setAttribute('aria-busy','false');}
}
load();
$('campaign').oninput=()=>{$('send').hidden=true;$('send').removeAttribute('href');$('notice').textContent='';};
$('campaign').onsubmit=e=>{
 e.preventDefault();
 const url=new URL($('url').value);
 if(url.protocol!=='https:'||url.username||url.password||!$('company').value.trim()){$('notice').textContent='Enter the organisation and a public HTTPS address.';return;}
 const body=['Please consider this opportunity for the GeoKloud Academy Opportunities Hub.','Organisation: '+$('company').value.trim(),'Official link: '+url.href,$('brief').value.trim(),
  $('promote').checked?'I would also like information about promotion options and pricing.':''].filter(Boolean).join('\n');
 $('send').href='mailto:geokloudconsulting@gmail.com?subject='+encodeURIComponent('Opportunities Hub · '+$('placement').value)+'&body='+encodeURIComponent(body);
 $('send').hidden=false;$('notice').textContent='Your draft is ready. Open it in your email app and send it to GeoKloud for review.';
};

})();
