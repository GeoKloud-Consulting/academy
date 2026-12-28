// Optional real-browser regression: requires Playwright and Chromium.
// Run from the repository root: node tests/chat-responsive-layout.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
const html = fs.readFileSync('portal/index.html', 'utf8')
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  .replace(/<link\b[^>]*rel="stylesheet"[^>]*>/gi, '');
const css = ['styles.css','content.css','brand.css','performance.css','pwa.css','interface.css'].map(name => fs.readFileSync('portal/'+name,'utf8')).join('\n');
(async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH}:{}), args:['--no-sandbox'] });
  try {
    const page=await browser.newPage();
    for (const role of ['admin','mentor','mentee']) {
      for (const width of [320,390,576,768,1280]) {
        await page.setViewportSize({width,height:800});
        await page.setContent(html);
        await page.addStyleTag({content:css});
        const actual=await page.evaluate(role => {
          const el=id=>document.getElementById(id);
          el('login-view').classList.add('hidden');
          el('dashboard-view').classList.remove('hidden');
          el(role+'-panel').classList.remove('hidden');
          el('chat-widget').classList.remove('hidden');
          el('chat-widget').classList.add('chat-open');
          el('chat-panel').classList.remove('hidden');
          el('chat-list-view').classList.remove('hidden');
          const rect=id=>el(id).getBoundingClientRect();
          const list=rect('chat-list-view').width, panel=el('chat-panel').clientWidth;
          el('chat-list-view').classList.add('hidden');
          el('chat-conversation-view').classList.remove('hidden');
          el('chat-room-title').textContent='Group B · Cohort 3';
          el('chat-messages').innerHTML='<article class="chat-message mine"><strong class="chat-sender">You</strong><p>Hi</p><div class="chat-message-footer"><time>11:12 AM</time><div class="chat-message-actions"><button>↩ Reply</button><button>Reply privately</button><button>☆ Star</button><button>📌 Pin</button></div></div></article>';
          const article=el('chat-messages').querySelector('article');
          const time=article.querySelector('time');
          const range=document.createRange();range.selectNodeContents(time);
          const composer=rect('chat-compose');
          const body=rect('chat-messages');
          return {list,panel,room:rect('chat-conversation-view').width,messages:body.width,composer:composer.width,timeLineCount:range.getClientRects().length,overflow:article.scrollWidth>article.clientWidth+1,roomOverflow:el('chat-conversation-view').scrollWidth>el('chat-conversation-view').clientWidth+1};
        },role);
        for (const size of ['list','room','messages','composer']) assert.ok(Math.abs(actual[size]-actual.panel)<=1,role+' '+width+' '+size+' '+JSON.stringify(actual));
        assert.equal(actual.timeLineCount,1,role+' '+width+' timestamp wrap');
        assert.equal(actual.overflow,false,role+' '+width+' message overflow');
        assert.equal(actual.roomOverflow,false,role+' '+width+' room overflow');
      }
    }
    console.log('Chat responsive layout passed for admin, mentor and mentee at 320, 390, 576, 768 and 1280 pixels.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
