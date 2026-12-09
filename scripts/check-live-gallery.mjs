import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true});
try {
  const origin=process.env.TEST_ORIGIN || 'https://minshop.eng4kid.workers.dev';
  for(const viewport of [{width:1366,height:768},{width:390,height:844},{width:768,height:1024}]){
    const page=await browser.newPage({viewport,reducedMotion:'reduce'});
    await page.goto(origin+'/',{waitUntil:'networkidle'});
    const labels=['Bình gốm vuốt đắp nổi','Bình gốm vuốt vẽ tay','Bình gốm khuôn vẽ tay','Bình gốm mộc'];
    assert.deepEqual(await page.locator('[data-category-link]').allTextContents().then(x=>x.map(t=>t.trim())),labels);
    await page.locator('[data-brand-wordmark]').evaluate(img=>img.decode());
    const layout=await page.evaluate(()=>{
      const brand=document.querySelector('[data-store-brand]');
      const h=document.querySelector('main h1');
      const links=[...document.querySelectorAll('[data-category-link]')];
      return {brand:brand.hasAttribute('data-brand-wordmark')?brand.getBoundingClientRect().width*113/840:parseFloat(getComputedStyle(brand).fontSize),heading:parseFloat(getComputedStyle(h).fontSize),
        overflow:document.documentElement.scrollWidth>innerWidth+1,
        links:links.map(a=>({ellipsis:getComputedStyle(a).textOverflow,whiteSpace:getComputedStyle(a).whiteSpace,overflow:a.scrollWidth>a.clientWidth+1,visible:a.getBoundingClientRect().width>0}))};
    });
    assert.ok(layout.brand+0.5>=layout.heading,'Brand smaller than title');
    assert.ok(!layout.overflow,'Page horizontally overflows');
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
