// Usage: node scripts/assistantIntelligenceCoverage.mjs policy.json
// Snapshot contains only {as_of, enabled:[operation IDs]}. No identities or tenant data.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {moduleCoverage} from './assistantBusinessMatrix.mjs';
import {operations} from '../supabase/functions/native-assistant/business.js';
import {semanticTopics} from '../supabase/functions/_shared/assistant/semanticDiscovery.js';
import {discoverQueries} from '../supabase/functions/_shared/assistant/queryDiscovery.js';
import rules from '../supabase/functions/_shared/assistant/operationalGuidance.json' with {type:'json'};

const snapshot=JSON.parse(readFileSync(process.argv[2],'utf8'));
assert(Array.isArray(snapshot.enabled)&&Number.isFinite(Date.parse(snapshot.as_of)));
const enabled=new Set(snapshot.enabled);
const modules=moduleCoverage();
const reads=operations.filter(o=>o.kind==='READ');
const active=reads.filter(o=>enabled.has(o.id));
const capabilities=active.map(({id})=>({id,availability:'connected'}));
const ids=rows=>rows.map(o=>o.id.replace(/^read_/,'')).join(', ')||'—';
const count=filter=>modules.filter(filter).length;
const known=new Set(rules.flatMap(rule=>rule.modules));
const paths=new Map();
for(const op of active){
 const discovery=discoverQueries(reads,capabilities,{search:op.id,page:1});
 assert.equal(discovery.operations[0]?.operation,op.id);
 for(const topic of semanticTopics(op))for(const {operation:id} of topic.dependencies){
  const target=active.find(other=>other.id===id);
  if(!target||op.module_id===target.module_id)continue;
  for(const [a,b] of [[op,target],[target,op]]){
   if(!paths.has(a.id))paths.set(a.id,new Set());
   paths.get(a.id).add(b.module_id);
  }
 }
}
const rows=modules.map(row=>{
 const ops=[...row.direct,...row.shared];
 const on=ops.filter(o=>enabled.has(o.id));
 const related=new Set(on.flatMap(o=>[...paths.get(o.id)||[]]));
 const semantics=on.filter(o=>o.moduleInterface.semantics);
 const interpretation=[semantics.length&&semantics.length+' measured',on.some(o=>o.knowledge)&&'published source',
  on.length&&known.has(row.module.id)&&'workflow',on.some(o=>semanticTopics(o).length)&&'analysis'].filter(Boolean);
 const scope=row.coverage==='blocked'?'unavailable':row.coverage==='not_applicable'?'out of scope':row.shared.length&&!row.direct.length?'shared':'owner';
 const permissions=[...new Set(on.flatMap(o=>[o.permission,...o.retainedPermissions||[],...o.knowledge?.additional_permissions||[]]))];
 return {on,related,semantics,values:[row.module.workspace,row.module.id,scope,ids(on),interpretation.join(', ')||'—',
  [...related].sort().join(', ')||'—',permissions.join(', ')||'—',ids(ops.filter(o=>!enabled.has(o.id))),!ops.length?row.boundary:'']};
});
const section=rows=>rows.map(row=>'| '+row.values.map(cell=>String(cell).replaceAll('|','/').replace(/\s+/g,' ')).join(' | ')+' |').join('\n');
console.log(`# FeedX Assistant intelligence coverage

Canonical Staging AI Access snapshot at ${new Date(snapshot.as_of).toISOString()}. The source is the current module registry, existing Assistant READ contracts, reviewed coverage boundaries and policy flags. Regenerate with \`node scripts/assistantIntelligenceCoverage.mjs policy.json\` using only \`as_of\` and an array of enabled READ identifiers in \`enabled\`.

The inventory contains ${modules.length} modules and ${reads.length} READs. ${active.length} READs are enabled and ${reads.length-active.length} are disabled or unset. ${count(r=>r.direct.length)} modules own a read, ${count(r=>!r.direct.length&&r.shared.length)} consume shared reads, ${count(r=>r.coverage==='blocked')} have no applicable read connected to their surface and ${count(r=>r.coverage==='not_applicable')} are out of scope. ${rows.filter(r=>r.on.length).length} modules have an enabled path, ${rows.filter(r=>r.semantics.length).length} have an enabled metric declaration and ${rows.filter(r=>r.related.size).length} participate in an enabled relationship across modules.

Each enabled operation passed exact discovery against the supplied policy with its required human permissions assumed. Operation names omit the \`read_\` prefix. Every route still requires current permission, source authorization, scope and available data. An enabled path is not a live-answer certification. Disabled and unset routes grant no access. Guest AI stays isolated. Measured means at least one owner-defined field with units and meaning. Analysis means a declared analytical relationship or metric with specific prerequisites. The linked-module column shows available paths in either direction. A link permits investigating a relationship subject to its declared join conditions. It cannot establish causation or complete coverage. Workflow indicates release guidance, distinct from a published source or live record.

| Workspace | Module | Binding | Discoverable READs with data path | Semantic coverage | Linked modules | Required permissions by operation | Disabled or unset | Boundary where no READ exists |
|---|---|---|---|---|---|---|---|---|
${section(rows)}`);
