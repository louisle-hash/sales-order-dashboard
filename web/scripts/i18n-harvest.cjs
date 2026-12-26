// Reads the old app's screens in VI and EN (Agent 5's side-by-side harness, audit-harness/lib.js in project files) and writes raw text by DOM position.
// Then: python3 web/scripts/i18n-harvest-gen.py -> web/scripts/i18n-harvest.json (figures/names become placeholders). Output raw.json holds data: never commit it.
const L=require('/mnt/project-files/audit-harness/lib');const fs=require('fs');
const grab=p=>p.evaluate(()=>{const roots=[document.querySelector('main'),...document.querySelectorAll('[role=dialog]')].filter(Boolean);const out={};
 const pathOf=n=>{const a=[];let e=n;while(e&&e!==document.body){const par=e.parentNode;if(!par)break;a.unshift(e.nodeName+Array.prototype.indexOf.call(par.childNodes,e));e=par}return a.join('/')};
 for(const r of roots){const w=document.createTreeWalker(r,NodeFilter.SHOW_TEXT);let t;while(t=w.nextNode()){const v=t.nodeValue.replace(/\s+/g,' ').trim();if(v)out[pathOf(t)]=v}
  r.querySelectorAll('[placeholder],[title],[aria-label]').forEach(z=>['placeholder','title','aria-label'].forEach(a=>{const v=z.getAttribute(a);if(v)out[pathOf(z)+'@'+a]=v.replace(/\s+/g,' ').trim()}))}
 // svg/recharts text too is included via walker
 return out});
const steps=[];
(async()=>{const W={};for(const loc of['vi','en']){const x=await L.open('old',{locale:loc});const p=x.page;await p.locator('aside nav button').first().waitFor({timeout:40000});p.setDefaultTimeout(3000);await p.waitForTimeout(2000);
 const R={};W[loc]=R;let k=0;const S=async(key,f)=>{try{await f();await p.waitForTimeout(1200);R[key]=await grab(p)}catch(e){R[key]={}}};
 const nav=i=>p.locator('aside nav button').nth(i).click();const M=p.locator('main');
 const esc=async()=>{await p.keyboard.press('Escape');await p.waitForTimeout(300);if(await p.locator('[role=dialog]').count())await p.locator('[role=dialog] button').first().click().catch(()=>{})};
 const n=await p.locator('aside nav button').count();
 for(let i=0;i<n;i++){await S('s'+i,()=>nav(i));const tabs=M.locator('[role=tab], .tabs button, .segmented button, .tab-row button');const tc=Math.min(await tabs.count(),12);for(let j=0;j<tc;j++)await S('s'+i+'t'+j,()=>tabs.nth(j).click());
  // first table row / row button opens a dialog in many screens
  await S('s'+i+'row',async()=>{await nav(i);await p.waitForTimeout(800);const b=M.locator('tbody tr button');if(await b.count())await b.first().click();else await M.locator('tbody tr').first().click()});
  if(await p.locator('[role=dialog]').count()){const dt=p.locator('[role=dialog] [role=tab], [role=dialog] .tabs button, [role=dialog] .segmented button');const dc=Math.min(await dt.count(),8);for(let j=0;j<dc;j++)await S('s'+i+'d'+j,()=>dt.nth(j).click())}
  await esc()}
 await S('supdlg',async()=>{await nav(13);await p.waitForTimeout(900);await M.locator('button').filter({hasText:/^\s*Vendor /}).first().click()});
 for(const j of[0,1,2,3])await S('supdlg'+j,()=>p.locator('[role=dialog] button').nth(j+1).click());await esc();
 await S('mx',async()=>{await nav(13);await p.waitForTimeout(900);await M.locator('button',{hasText:/CF-Part Group/}).first().click()});
 await x.b.close();x.s&&x.s.close()}
 fs.writeFileSync('/tmp/hv/raw.json',JSON.stringify(W));console.log('done',Object.keys(W.vi).length)})();
