/* Exercise the public editor entry point using its write-disabled sample. */
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.join(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{
  const file=path.resolve(root,new URL(req.url,'http://localhost').pathname.slice(1));
  if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
  fs.readFile(file,(e,data)=>{res.writeHead(e?404:200,{'Content-Type':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});res.end(e?'missing':data);});
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({headless:true,executablePath:process.env.TEST_CHROME_PATH});
 try{
  const page=await browser.newPage({viewport:{width:1093,height:614}}),errors=[],writes=[];
  page.on('pageerror',e=>errors.push(e.message));
  const base='http://127.0.0.1:'+server.address().port;
  await page.route('**/*',async route=>{
   if(route.request().method()!=='GET'&&route.request().method()!=='HEAD'){writes.push(route.request().url());return route.abort();}
   if(route.request().url().startsWith(base+'/'))return route.continue();
   if(/leaflet\.min\.js/.test(route.request().url()))return route.fulfill({contentType:'text/javascript',body:"const chain=new Proxy({}, {get:(o,k)=>k==='getLatLng'?()=>({lat:39,lng:140}):()=>chain});window.L=new Proxy({}, {get:(o,k)=>k==='DomEvent'?chain:()=>chain});"});
   return route.fulfill({status:404});
  });
  await page.addInitScript(()=>{
   window.audioEvents=[];window.lastFixtureAudio=null;
   window.Audio=class{constructor(url){this.url=url;window.lastFixtureAudio=this;}play(){audioEvents.push(['file',this.url]);return Promise.resolve();}pause(){audioEvents.push(['stop-file',this.url]);}};
   window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
   Object.defineProperty(window,'speechSynthesis',{value:{getVoices:()=>[],speak:u=>audioEvents.push(['draft',u.text]),cancel:()=>audioEvents.push(['stop-draft'])}});
  });
  const sel=key=>page.locator('[data-key="'+key+'"]');
  await page.goto(base+'/editor.html');
  await page.getByRole('button',{name:'サンプルで試す',exact:true}).click();
  await page.locator('.workspace-tab[data-sheet="spots"]').click();
  const roles=page.getByLabel('案内の種類',{exact:true});
  assert.equal(await roles.inputValue(),'arrive');
  assert.equal(await sel('description').isVisible(),true);
  assert.equal(await sel('audio_arrive_txt').isVisible(),true);
  assert.equal(await sel('audio_approach_txt').isVisible(),false);
  assert.equal(await sel('audio_arrive_url').isVisible(),false);
  await page.getByRole('button',{name:'基本情報',exact:true}).click();
  assert.equal(await page.locator('.spot-guide').isVisible(),false);
  assert.equal(await sel('spot_name').isVisible(),true);
  await page.getByRole('button',{name:'説明・音声',exact:true}).click();
  assert.equal(await sel('audio_arrive_txt').isVisible(),true);

  const button=page.getByRole('button',{name:'書いた文章を聞く',exact:true});
  const size=await button.boundingBox();console.log('125% desktop button bounds',size);
  if(process.env.SPOT_GUIDE_SCREENSHOT)await page.screenshot({path:process.env.SPOT_GUIDE_SCREENSHOT});
  assert.ok(size&&size.y+size.height<=615,'draft preview should be visible without initial scrolling');
  await sel('description').fill('画面にだけ出る説明');
  await sel('audio_arrive_txt').fill('到着したときの原稿');
  await button.click();
  assert.deepEqual(await page.evaluate(()=>audioEvents.at(-1)),['draft','到着したときの原稿']);
  await roles.selectOption('approach');
  assert.deepEqual(await page.evaluate(()=>audioEvents.at(-1)),['stop-draft']);
  await sel('audio_approach_txt').fill('近づいたときの別の原稿');
  await page.getByRole('button',{name:/郷土資料館/}).click();
  assert.equal(await roles.inputValue(),'arrive');
  await page.getByRole('button',{name:/まちの広場/}).click();
  assert.equal(await sel('description').inputValue(),'画面にだけ出る説明');
  assert.equal(await sel('audio_arrive_txt').inputValue(),'到着したときの原稿');
  await roles.selectOption('approach');
  assert.equal(await sel('audio_approach_txt').inputValue(),'近づいたときの別の原稿');
  await roles.selectOption('arrive');
  await page.locator('.spot-guide-settings summary').click();
  await sel('audio_arrive_url').fill('https://media.example.test/arrival.mp3');
  assert.match(await page.locator('.spot-guide-settings summary').textContent(),/個別URLあり/);
  await page.getByRole('button',{name:'音声素材を試す',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>audioEvents.at(-1)),['file','https://media.example.test/arrival.mp3']);
  await page.evaluate(()=>{window.oldError=lastFixtureAudio.onerror;});
  await roles.selectOption('next');
  assert.ok(await page.evaluate(()=>audioEvents.some(e=>e[0]==='stop-file')));
  await page.evaluate(()=>oldError());
  assert.equal(await page.evaluate(()=>audioEvents.filter(e=>e[0]==='draft').length),1);
  assert.equal(await sel('audio_arrive_url').isVisible(),false);
  await roles.selectOption('arrive');
  await page.getByRole('button',{name:'音声素材を試す',exact:true}).click();
  await page.evaluate(()=>lastFixtureAudio.onerror());
  await page.waitForFunction(()=>document.querySelector('#notif')?.textContent.includes('音声素材を再生できませんでした'));
  assert.equal(await page.evaluate(()=>audioEvents.filter(e=>e[0]==='draft').length),1);
  assert.equal(await page.evaluate(()=>state.originals.spots[0].audio_arrive_url),undefined);
  await page.evaluate(()=>saveCurrentSheet());
  assert.match(await page.locator('#notif').textContent(),/保存しません/);
  assert.deepEqual(writes,[]);
  for(const width of [1093,390]){
   await page.setViewportSize({width,height:width===390?844:614});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  }
  assert.deepEqual(errors,[]);
  console.log('OK: sample entry; compact layout; role & spot drafts; separate previews; cancellation; save disabled; mobile no horizontal overflow');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});
