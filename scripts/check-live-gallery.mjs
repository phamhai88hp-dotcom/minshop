import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true});
try {
  const origin=process.env.TEST_ORIGIN || 'https://minshop.eng4kid.workers.dev';
  for(const viewport of [{width:1366,height:768},{width:390,height:844},{width:768,height:1024}]){
    const page=await browser.newPage({viewport,reducedMotion:'reduce'});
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
