/* Browser save checks with synthetic data. Every non-local request is intercepted. */
const fs=require('node:fs'), path=require('node:path'), http=require('node:http'), assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'..');
const testSheet='survey_fixture', testKey='fixture_only';
const spotCsv='spot_id,spot_name,lat,lng\nspot_draft,シート上の名前,39,140';
const facilityCsv='facility_id,facility_name,lat,lng';
const courseCsv='course_id,course_name,distance_m,duration_min,course_type,display_order,recommended,is_published';
let courseRows=[],posts=0;
(async()=>{
 const server=http.createServer((req,res)=>{
  const file=path.resolve(root,'.'+new URL(req.url,'http://127.0.0.1').pathname);
  if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
  fs.readFile(file,(error,data)=>{res.writeHead(error?404:200,{'Content-Type':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});res.end(error?'missing':data);});
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.TEST_CHROME_PATH,args:['--no-sandbox']});
  const c=await browser.newContext({viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  c.setDefaultTimeout(12000);
  await c.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url());
   if(u.hostname==='127.0.0.1')return r.continue();
   if(req.method()==='POST'){
    posts++;
    assert.equal(u.href,'https://script.google.com/macros/s/fixture_only/exec');
    const p=req.postDataJSON();
    assert.equal(p.sheet,'courses','spot and facility drafts must never leave the device');
    if(p.token===testKey)courseRows=p.rows;
    return r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:p.token===testKey})});
   }
   if(u.hostname==='docs.google.com'){
    assert.ok(u.pathname.includes('/'+testSheet+'/'));
    const name=u.searchParams.get('sheet');
    const csv=name==='spots'?spotCsv:name==='facilities'?facilityCsv:name==='course_spots'?'course_id,spot_id':[courseCsv,...courseRows.map(row=>courseCsv.split(',').map(k=>row[k]??'').join(','))].join('\n');
    return r.fulfill({contentType:'text/csv',headers:{'access-control-allow-origin':'*'},body:csv});
   }
   return r.fulfill({status:404,body:''});
  });
  await c.addInitScript(()=>{
   localStorage.setItem('sv_sheetId','survey_fixture');
   localStorage.setItem('sv_gasUrl','https://script.google.com/macros/s/fixture_only/exec');
   window.confirm=()=>true;
   const st=window.setTimeout;window.setTimeout=(fn,ms,...args)=>st(fn,[1200,2000,3500].includes(ms)?12:ms,...args);
  });
  const page=await c.newPage(),errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.goto('http://127.0.0.1:'+server.address().port+'/survey.html');
  for(const [prefix,name] of [['s','下書きスポット'],['f','下書き施設']]){
   await page.locator(prefix==='s'?'#tab-spot':'#tab-fac').click();
   await page.locator('#'+prefix+'-name').fill(name);
   await page.locator('#'+prefix+'-id').fill(prefix==='s'?'spot_draft':'facility_draft');
   await page.evaluate(p=>{MK[p]={getLatLng:()=>({lat:39.1,lng:140.1})};},prefix);
   await page.getByRole('button',{name:new RegExp((prefix==='s'?'スポット':'施設')+'を端末に保存')}).click();
   await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('シートは未変更'));
  }
  assert.equal(posts,0);
  await page.locator('#tab-sett').click();
  await page.getByRole('button',{name:'🔄 シートから同期'}).click();
  await page.waitForFunction(()=>document.getElementById('sync-st').textContent.includes('同期完了'));
  await page.locator('#tab-hist').click();
  assert.match(await page.locator('#hist-list').innerText(),/下書きスポット 端末の下書き/);
  assert.match(await page.locator('#hist-list').innerText(),/下書き施設/);
  assert.equal(posts,0);
  await page.reload();
  await page.locator('#tab-hist').click();
  assert.match(await page.locator('#hist-list').innerText(),/下書きスポット/);
  await page.locator('#hist-list .h-item, #hist-list .hist-item').filter({hasText:'下書き施設'}).getByRole('button',{name:'✕'}).click();
  assert.doesNotMatch(await page.locator('#hist-list').innerText(),/下書き施設/);
  assert.equal(posts,0);
  await page.locator('#tab-course').click();
  for(const [id,v] of Object.entries({'course-id':'fixture_course','course-name':'テストコース','course-distance':'200','course-duration':'4'}))await page.locator('#sv-'+id).fill(v);
  await page.locator('#sv-cloud-save').click();
  assert.match(await page.locator('#sv-save-status').innerText(),/送信していません.*トークン/);
  assert.equal(posts,0);
  await page.locator('#sv-write-token').fill('wrong_fixture');
  await page.locator('#sv-cloud-save').click();
  await page.waitForFunction(()=>document.getElementById('sv-save-status').textContent.includes('保存を確認できませんでした'));
  assert.equal(courseRows.length,0);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('sv_course_draft_snapshot')).data.course_id),'fixture_course');
  await page.reload();
  await page.locator('#tab-course').click();
  await page.locator('#sv-draft-restore').click();
  assert.equal(await page.locator('#sv-course-id').inputValue(),'fixture_course');
  assert.equal(await page.locator('#sv-course-distance').inputValue(),'200');
  await page.locator('#sv-write-token').fill(testKey);
  await page.locator('#sv-cloud-save').click();
  await page.waitForFunction(()=>document.getElementById('sv-save-status').textContent.includes('シートに保存済み'));
  assert.equal(courseRows[0].distance_m,'200');assert.equal(courseRows[0].duration_min,'4');assert.equal(courseRows[0].is_published,'FALSE');
  await page.locator('#sv-cloud-save').click();
  await page.waitForFunction(()=>document.getElementById('sv-save-status').textContent.includes('送信はしていません'));
  assert.equal(posts,2);
  assert.deepEqual(errors,[]);
  console.log('PASS: spot/facility local-only, draft survives sync/reload, delete local-only, course missing/wrong/correct key, readback and no-op.');
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
