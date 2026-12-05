import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url),'utf8'));
const versions = name => Object.entries(lock.packages).filter(([p])=>p==='node_modules/'+name||p.endsWith('/node_modules/'+name)).map(([,v])=>v.version);
test('the six remaining reviewed advisory paths resolve patched versions',()=>{
  for (const [name,allowed] of Object.entries({'@hono/node-server':['2.1.6'],'@humanfs/node':['0.16.8'],minimatch:['3.1.5','11.0.8'],flatted:['3.4.2'],'js-yaml':['4.3.2'],picomatch:['2.3.2','4.0.4']})) {
    const actual=versions(name); assert.ok(actual.length>0,name);
    assert.ok(actual.every(v=>allowed.includes(v)),name+' '+actual.join(','));
  }
});
test('patched parser and tooling dependencies preserve ordinary local fixture behavior',()=>{
  const yaml=require('js-yaml');
  assert.deepEqual(yaml.load('name: fixture\ncount: 2\n'),{name:'fixture',count:2});
  const flatted=require('flatted');
  const object={name:'fixture'}; object.self=object;
  const parsed=flatted.parse(flatted.stringify(object)); assert.equal(parsed.self,parsed);
  const typescriptRequire=createRequire(require.resolve('@typescript-eslint/typescript-estree'));
  assert.equal(typescriptRequire('minimatch').minimatch('src/example.ts','src/*.ts'),true);
  assert.equal(typescriptRequire('minimatch').minimatch('src/example.js','src/*.ts'),false);
  const tinyRequire=createRequire(require.resolve('tinyglobby'));
  assert.equal(tinyRequire('picomatch')('*.ts')('fixture.ts'),true);
  assert.equal(tinyRequire('picomatch')('*.ts')('fixture.js'),false);
});
test('patched Hono Node adapter serves a loopback-only request', {timeout:10000}, async()=>{
  const {serve}=await import('@hono/node-server');
  const {Hono}=await import('hono');
  const app=new Hono(); app.get('/fixture',c=>c.json({ok:true}));
  let server;
  try {
    const port=await new Promise((resolve,reject)=>{
      server=serve({fetch:app.fetch,port:0,hostname:'127.0.0.1'},info=>resolve(info.port));
      server.once('error',reject);
    });
    const response=await fetch('http://127.0.0.1:'+port+'/fixture',{signal:AbortSignal.timeout(3000)});
    assert.equal(response.status,200); assert.deepEqual(await response.json(),{ok:true});
    const missing=await fetch('http://127.0.0.1:'+port+'/missing',{signal:AbortSignal.timeout(3000)});
    assert.equal(missing.status,404);
  } finally { if(server){server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));} }
});
