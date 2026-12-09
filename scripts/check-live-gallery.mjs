import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
await mkdir('visual-review',{recursive:true});
const browser=await chromium.launch({headless:true});
try {
  const origin=process.env.TEST_ORIGIN || 'https://minshop.eng4kid.workers.dev';
  for(const viewport of [{width:1366,height:768},{width:390,height:844},{width:768,height:1024}]){
    const page=await browser.newPage({viewport,reducedMotion:'reduce'});
    await page.goto(origin+'/',{waitUntil:'networkidle'});
    const labels=['Bình gốm vuốt đắp nổi','Bình gốm vuốt vẽ tay','Bình gốm khuôn vẽ tay','Bình gốm mộc'];
    assert.deepEqual(await page.locator('[data-category-link]').allTextContents().then(x=>x.map(t=>t.trim())),labels);
    await page.evaluate(()=>document.fonts.ready);
    assert.equal(await page.locator('[data-store-brand]').innerText(),'Nguyệt Thư');
    assert.equal(await page.locator('[data-brand-subtitle]').textContent(),'Gốm & Decor');
    assert.equal(await page.locator('[data-brand-wordmark] img, [data-brand-wordmark] svg').count(),0);
    const utility=page.locator('[data-header-utility]');
    const controls=await utility.evaluate(root=>{
      const nodes=[root.querySelector('form'),...root.querySelectorAll('nav a'),root.querySelector('[data-cart-open]')].filter(n=>n&&n.getClientRects().length&&n.getBoundingClientRect().width>0);
      return nodes.map(n=>{const r=n.getBoundingClientRect();return {x:r.x,right:r.right,y:r.y+r.height/2,text:n.textContent.trim()};});
    });
    assert.equal(controls.length,5,'Expected search, products, about, articles and cart');
    assert.ok(controls.every(x=>Math.abs(x.y-controls[0].y)<=2),'Utility controls not aligned on one row');
    assert.ok(controls.every((x,i)=>i===0||x.x>=controls[i-1].right-1),'Utility controls overlap');
    assert.ok(controls[0].x>=0&&controls.at(-1).right<=viewport.width+1,'Utility row overflows');
    const layout=await page.evaluate(()=>{
      const brand=document.querySelector('[data-store-brand]');
      const h=document.querySelector('main h1');
      const links=[...document.querySelectorAll('[data-category-link]')];
      return {brand:parseFloat(getComputedStyle(brand).fontSize), brandFits:brand.scrollWidth<=brand.clientWidth+1, brandInside:brand.getBoundingClientRect().left>=0&&brand.getBoundingClientRect().right<=innerWidth+1, brandNoWrap:getComputedStyle(brand).whiteSpace==='nowrap',heading:parseFloat(getComputedStyle(h).fontSize),
        overflow:document.documentElement.scrollWidth>innerWidth+1,
        links:links.map(a=>({ellipsis:getComputedStyle(a).textOverflow,whiteSpace:getComputedStyle(a).whiteSpace,overflow:a.scrollWidth>a.clientWidth+1,visible:a.getBoundingClientRect().width>0}))};
    });
    assert.ok(layout.brand+0.5>=layout.heading,'Brand smaller than title');
    assert.ok(!layout.overflow,'Page horizontally overflows');
    assert.ok(layout.brandFits&&layout.brandInside&&layout.brandNoWrap,'Brand text clipped or wraps');
    await page.locator('[data-store-header]').screenshot({path:'visual-review/header-'+viewport.width+'.png'});
    await page.screenshot({path:'visual-review/storefront-'+viewport.width+'.png'});
    for(const l of layout.links) assert.ok(l.ellipsis!=='ellipsis'&&l.whiteSpace!=='nowrap'&&!l.overflow&&l.visible,'Category clipped or hidden');
    console.log('Header PASS:',viewport.width,viewport.height,'brand',layout.brand,'heading',layout.heading);
    for(const slug of ['d01','d02','d03','h21','h18']){
      await page.goto(origin+'/products/'+slug,{waitUntil:'networkidle'});
      const track=page.locator('[data-hero-track]');
      assert.equal(await track.count(),1);
      const thumbs=page.locator('[data-gallery-thumb]');
      assert.equal(await thumbs.count(),3);
      await thumbs.nth(1).scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      const y=await page.evaluate(()=>scrollY);
      const hash=new URL(page.url()).hash;
      for(const i of [1,2,0]){
        await thumbs.nth(i).click();
        await page.waitForTimeout(250);
        assert.ok(Math.abs(await page.evaluate(()=>scrollY)-y)<=2,'Page jumped: '+slug);
        assert.equal(new URL(page.url()).hash,hash);
        assert.equal(await thumbs.nth(i).getAttribute('aria-current'),'true');
        const frame=track.locator('img').nth(i);
        await frame.evaluate(img=>img.decode());
        const metrics=await frame.evaluate(img=>({fit:getComputedStyle(img).objectFit,width:img.naturalWidth,height:img.naturalHeight,left:img.offsetLeft,scroll:img.parentElement.scrollLeft}));
        assert.equal(metrics.fit,'contain');
        assert.ok(metrics.width>0&&metrics.height>0&&Math.abs(metrics.left-metrics.scroll)<3);
      }
    }
    for(const [slug,name] of [['hoa-noi','Bình gốm vuốt đắp nổi'],['vuot-ve-tay','Bình gốm vuốt vẽ tay'],['khuon-ve-tay','Bình gốm khuôn vẽ tay'],['men-dom','Bình gốm mộc']]){
      await page.goto(origin+'/categories/'+slug,{waitUntil:'domcontentloaded'});
      assert.equal((await page.locator('h1').innerText()).trim(),name);
    }
    console.log('Browser round PASS:',viewport.width,viewport.height,'5 galleries, 15 selections, 4 category pages');
    await page.close();
  }
} finally {await browser.close();}
