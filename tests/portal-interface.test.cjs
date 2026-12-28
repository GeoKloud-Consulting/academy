// Browser-based layout regression. Uses local markup and synthetic lessons only.
// Run: node tests/portal-interface.test.cjs (requires Playwright and Chromium).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
const html = fs.readFileSync('portal/index.html', 'utf8')
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  .replace(/<link\b[^>]*rel="stylesheet"[^>]*>/gi, '');
const css = ['styles','content','brand','performance','pwa','interface'].map(name => fs.readFileSync('portal/'+name+'.css','utf8')).join('\n');
const lesson = title => `<article class="content-record"><div class="content-record-header"><div><h4>${title}</h4><span class="content-status">Published</span></div></div><div class="lesson-body">Read the guide and complete the practical exercise.</div><div class="panel-note"><strong>Task for the week</strong><p>Prepare and submit your analysis.</p><button type="button">Submit weekly task</button></div></article>`;
const week = (number, ...lessons) => `<section class="lesson-week" data-workspace-record-group><h4>Week ${number}</h4>${lessons.join('')}</section>`;
const workspace = `<div class="content-workspace"><div class="workspace-heading"><h2>Learning workspace</h2></div><div class="workspace-scope"><div class="content-cohort-selector"><label>Cohort</label><select><option>Cohort 3</option></select></div><div class="content-cohort-selector"><label>Group</label><select><option>Group B</option></select></div></div><nav class="workspace-navigation">${['Lessons','Weekly tasks','Resources','Live sessions','Recordings'].map(label=>`<button class="workspace-nav-card"><span class="workspace-nav-top"><strong>${label}</strong><span class="workspace-count">1</span></span></button>`).join('')}</nav><section class="workspace-section" id="workspace-panel-lessons"><div class="workspace-section-heading"><h3>Lessons</h3><input type="search" class="workspace-search" placeholder="Search lessons…"></div><div class="content-record-list">${week(1,lesson('Introduction to GIS'),lesson('Coordinate reference systems'))}${week(2,lesson('Remote sensing'))}${week(3,lesson('Spatial analysis'))}</div></section></div>`;
(async () => {
  const browser = await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
  try {
    const page = await browser.newPage();
    for (const role of ['admin','mentor','mentee']) {
      for (const width of [320,390,760,1024,1440]) {
        await page.setViewportSize({width,height:900});
        await page.setContent(html);
        await page.addStyleTag({content:css});
        const actual = await page.evaluate(({role,workspace})=>{
          const el=id=>document.getElementById(id);
          el('login-view').classList.add('hidden');
          el('dashboard-view').classList.remove('hidden');
          el(role+'-panel').classList.remove('hidden');
          el('welcome-title').textContent='Welcome, Academy member';
          el('user-summary').textContent=role==='admin'?'Administrator':role;
          el('pwa-mobile-nav').hidden=false;
          if(role==='admin'){
            el('admin-view-dashboard').classList.add('hidden');
            el('admin-view-learning').classList.remove('hidden');
            el('admin-view-learning').innerHTML=workspace;
          }else{
            el(role+'-dashboard').classList.add('hidden');
            el(role+'-learning').classList.remove('hidden');
            el(role+'-learning').innerHTML=workspace;
          }
          const cards=[...document.querySelectorAll('.lesson-week .content-record')].map(n=>n.getBoundingClientRect().toJSON());
          const lessonWidth=el('workspace-panel-lessons').clientWidth;
          const sidebar=document.querySelector('.admin-sidebar').getBoundingClientRect();
          return {cards,lessonWidth,viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,sidebar:sidebar.width,emptyMessage:getComputedStyle(el('dashboard-message')).display};
        },{role,workspace});
        assert.ok(actual.documentWidth<=width+1,role+' page overflow at '+width);
        assert.equal(actual.emptyMessage,'none');
        if(role==='admin')assert.ok(actual.sidebar>0,'administrator navigation must stay visible');
        const [a,b,c,d]=actual.cards;
        if(width>=1024){
          assert.ok(Math.abs(a.y-b.y)<2 && b.x>a.x,role+' same-week lessons must share a row');
          assert.ok(Math.abs(c.y-d.y)<2 && d.x>c.x,role+' single lessons in different weeks must share a row');
        }
        if(width<=390)assert.ok(b.y>a.y && Math.abs(a.x-b.x)<2,role+' mobile lessons must stack');
      }
    }
    console.log('Interface layout passed: role navigation, same-week and cross-week two-column lessons, mobile stacking and page width.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
