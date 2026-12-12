import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
await mkdir('visual-review',{recursive:true});
const browser=await chromium.launch({headless:true});
try {
 for (const viewport of [{width:1366,height:768},{width:390,height:844},{width:768,height:1024}]){
  const page=await browser.newPage({viewport,reducedMotion:'reduce'});
  for(const path of ['/','/products']){
   const r=await page.goto('https://minshop.eng4kid.workers.dev'+path,{waitUntil:'domcontentloaded'});
   assert.equal(r.status(),200);
   await page.evaluate(()=>document.fonts.ready);
   const m=await page.evaluate(()=>{
    const h=document.querySelector('[data-store-header]'), title=document.querySelector('main h1'), brand=document.querySelector('[data-store-brand]');
    const categories=[...h.querySelectorAll('[data-category-link]')];
    const duplicates=[...document.querySelectorAll('main [data-catalog-category-links] a')].filter(a=>categories.some(c=>c.href===a.href));
    const utility=[...h.querySelectorAll('[data-header-utility] form,[data-header-utility] nav a,[data-header-utility] [data-cart-open]')].filter(a=>a.getBoundingClientRect().width>0&&a.getBoundingClientRect().height>0&&a.getClientRects().length);
    const boxes=utility.map(a=>a.getBoundingClientRect());
    return {height:h.getBoundingClientRect().height,brand:parseFloat(getComputedStyle(brand).fontSize),title:parseFloat(getComputedStyle(title).fontSize),categoryCount:categories.length,duplicates:duplicates.length,overflow:document.documentElement.scrollWidth>innerWidth+1,aligned:boxes.every(b=>Math.abs(b.y+b.height/2-boxes[0].y-boxes[0].height/2)<=2),controls:boxes.length,linksFit:categories.every(a=>a.scrollWidth<=a.clientWidth+1&&getComputedStyle(a).textOverflow!=='ellipsis'),productTop:document.querySelector('main ul li')?.getBoundingClientRect().top};
   });
   await page.screenshot({path:'visual-review/catalog-'+viewport.width+(path==='/'?'':'-products')+'.png'});
   console.log('Compact metrics',viewport.width,path,JSON.stringify(m));
   assert.equal(m.categoryCount,4);assert.equal(m.duplicates,0);assert.ok(!m.overflow&&m.linksFit);assert.ok(m.brand>=m.title);assert.ok(m.controls>=4&&m.aligned);assert.ok(m.height<=(viewport.width>=1024?150:235),'Header exceeds height budget: '+m.height+'px');assert.ok(Number.isFinite(m.productTop)&&m.productTop<(viewport.width>=1024?350:470));
  }
  console.log('Compact layout PASS',viewport.width);
  await page.close();
 }
}finally{await browser.close();}
