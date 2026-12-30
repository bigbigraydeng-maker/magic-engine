// @vitest-environment node
import { test } from 'vitest';
import assert from 'node:assert/strict';
import {mergeCatalog} from './catalog-sync.mjs';
const record={relative_path:'inbox/a.mp4',sha256:'hash',scope:'enterprise',company:'cts',rights_status:'approved',review_status:'approved',source_group_id:'real-parent',used_in:['existing'],tags:null};
test('tag enrichment preserves ownership, rights, source grouping and usage',()=>{
 const result=mergeCatalog({assets:[record]},[{...record,rights_status:'pending',source_group_id:'different',used_in:[],tags:{subject:['river']},tagging_status:'tagged_pending_review'}]);
 assert.equal(result.catalog.assets[0].rights_status,'approved');assert.equal(result.catalog.assets[0].source_group_id,'real-parent');assert.deepEqual(result.catalog.assets[0].used_in,['existing']);
 assert.equal(result.added,0);
});
test('changed content or scope never overwrites an existing record',()=>{
 for(const diff of [{sha256:'different'},{scope:'industry'},{company:'other'}])assert.throws(()=>mergeCatalog({assets:[record]},[{...record,...diff}]));
});
test('repeated merging never duplicates a file',()=>{
 const first=mergeCatalog({assets:[]},[record]);const second=mergeCatalog(first.catalog,[record]);assert.equal(second.added,0);assert.equal(second.catalog.assets.length,1);
});
test('a provisional bare-file receipt never blocks or downgrades a classified record',()=>{
 const bare={...record,scope:'unclassified',company:null,source:'unknown',tags:{subject:['unclassified']}};
 const result=mergeCatalog({assets:[record]},[bare]);
 assert.equal(result.skipped,1);assert.equal(result.catalog.assets[0].scope,'enterprise');assert.equal(result.catalog.assets[0].company,'cts');
 const legacy={...record};delete legacy.scope;delete legacy.company;
 assert.equal(mergeCatalog({assets:[legacy]},[bare]).skipped,1);
});
test('a new file seen both bare and classified is added once with its classification',()=>{
 const bare={...record,scope:'unclassified',company:null,source:'unknown'};
 const result=mergeCatalog({assets:[]},[bare,record]);
 assert.equal(result.catalog.assets.length,1);assert.equal(result.catalog.assets[0].scope,'enterprise');
});
test('a provisional receipt with different content still fails closed',()=>{
 assert.throws(()=>mergeCatalog({assets:[record]},[{...record,scope:'unclassified',company:null,source:'unknown',sha256:'other'}]));
});
