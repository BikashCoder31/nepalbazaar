import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

function files(root:string) {
  return readdirSync(root, {recursive:true, encoding:'utf8'}).filter(name=>/\.tsx?$/.test(name)).map(name=>join(root,name));
}

void test('fixed internal links resolve to a page, route or public resource', () => {
  const routes = files('app').filter(path => /\/(?:page|route)\.tsx?$/.test(path))
    .map(path=>path.replace(/^app/,'').replace(/\/(?:page|route)\.tsx?$/, '').replace(/\/\([^)]+\)/g,''))
    .map(path=>new RegExp('^'+path.replace(/\[\[\.\.\.[^\]]+\]\]/g,'.*').replace(/\[\.\.\.[^\]]+\]/g,'.+').replace(/\[[^\]]+\]/g,'[^/]+')+'$'));
  const broken=new Set<string>();
  for (const path of ['app','components','lib'].flatMap(files)) {
    const code=readFileSync(path,'utf8');
    for(const [,href] of code.matchAll(/\b(?:href\s*[:=]\s*\{?|(?:redirect|push|replace|withAdminReturnTo)\(\s*)['"`](\/(?!\/)[^'"`$\s]*)['"`](?!\s*\+)/g)) {
      const url = href.split(/[?#]/)[0].replace(/\/$/,'');
      if(!routes.some(route=>route.test(url)) && !existsSync(join('public',url))) broken.add(path+' → '+url);
    }
  }
  assert.deepEqual([...broken],[]);
});
