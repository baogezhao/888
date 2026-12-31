const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const yaml = require('js-yaml');

test('editor converts Toronto and Beijing times and rejects spring gaps', () => {
  const html = fs.readFileSync('admin/index.html','utf8');
  const code = html.split('<script>').pop().split('</script>')[0];
  new Function(code);
  const iso = new Function(code.slice(code.indexOf('function localMinute'),code.indexOf('function showMode'))+';return scheduledISO')();
  assert.equal(iso('2027-01-01T08:00','America/Toronto'),'2027-01-01T13:00:00.000Z');
  assert.equal(iso('2027-07-01T08:00','America/Toronto'),'2027-07-01T12:00:00.000Z');
  assert.equal(iso('2027-07-01T08:00','Asia/Shanghai'),'2027-07-01T00:00:00.000Z');
  assert.throws(()=>iso('2027-03-14T02:30','America/Toronto'));
});

test('deployment waits until due and ignores unchanged content', async () => {
  const workflow = yaml.load(fs.readFileSync('.github/workflows/deploy.yml','utf8'));
  const script = workflow.jobs['build-and-deploy'].steps[0].with.script;
  const check = new Function('github','context','core','require','process','return (async()=>{'+script+'})()');
  for (const [nextDue,expected] of [[null,false],[Date.now()+60000,false],[1,true]]) {
    const content = Buffer.from(JSON.stringify({revision:'a',nextDue})).toString('base64');
    const rest = {git:{getRef:()=>({data:{object:{sha:'a'}}})},repos:{getContent:()=>({data:{content}})}};
    const output = {};
    await check({rest},{repo:{}},{setOutput:(k,v)=>output[k]=v},()=>({writeFileSync(){}}),process);
    assert.equal(output.build,expected);
  }
});

test('build hides pending and paused posts then queues each due article once', t => {
  const cwd = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'schedule-'));
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
  for(const dir of ['scripts','posts']) fs.mkdirSync(path.join(cwd,dir));
  for(const file of ['scripts/build.js','scripts/send-push.js','scripts/wait-for-page.js','google342e28363c3bcd20.html'])
    fs.copyFileSync(file,path.join(cwd,file));
  const run = code => execFileSync(process.execPath,['-e',code],{cwd,env:{...process.env,NODE_PATH:path.resolve('node_modules')}});
  const read = name => fs.readFileSync(path.join(cwd,'dist',name),'utf8');
  for(const name of ['pending1','pending2','paused','existing']){
    const mode = name==='paused'?'draft: true':name==='existing'?'':'scheduled: true';
    fs.writeFileSync(path.join(cwd,'posts',name+'.md'),'---\ntitle: '+name+'\ndate: "2030-01-01T00:00:00Z"\n'+mode+'\n---\ntext');
  }
  const due = Date.parse('2030-01-01T00:00:00Z');
  run("Date.now=()=>"+(due-1)+";require('./scripts/build')");
  for(const file of ['index.html','archive.html','sitemap.xml','publication.json'])
    assert.doesNotMatch(read(file),/pending[12]|paused/);
  assert.ok(!fs.existsSync(path.join(cwd,'dist/pending1.html')));
  assert.equal(JSON.parse(read('publication.json')).nextDue,due);
  fs.writeFileSync(path.join(cwd,'before.json'),read('publication.json'));
  run("Date.now=()=>"+due+";require('./scripts/build')");
  assert.match(read('pending1.html'),/pending1/);
  assert.equal(JSON.parse(read('publication.json')).nextDue,null);
  run("Date.now=()=>"+due+";const {deploymentMessages:f}=require('./scripts/send-push'),a=require('./before.json'),b=require('./dist/publication.json');require('assert')(f(a,b).length===2 && f(b,b).length===0)");
});
