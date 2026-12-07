import {it,expect,vi,afterEach} from 'vitest';
import {render,screen,cleanup,waitFor} from '@testing-library/react';
import {salesPurchaseRoutes} from '../../app/routes.jsx';
import {businessCapabilities,operations} from '../../../supabase/functions/native-assistant/business.js';
import {assistantCall} from './nativeAssistantService.js';
import AnalyzeWithAI from './AnalyzeWithAI.jsx';
vi.mock('./assistantEnvironment.js',()=>({ASSISTANT_STAGING_ALLOWED:true}));
vi.mock('./nativeAssistantService.js',()=>({assistantCall:vi.fn()}));
afterEach(cleanup);

it('resolves all opted-in overview routes against the current READ registry and fails closed',async()=>{
 const routes=salesPurchaseRoutes.filter(r=>r.analysisOverview);
 expect(routes).toHaveLength(68);
 const enabled={capability_connections:Object.fromEntries(operations.map(op=>[op.id,true]))};
 const all={permissions:new Proxy({},{get:()=>true}),factory:true};
 const auth={session:{},user:{id:'actor'}};
 const entries=routes.map(r=><AnalyzeWithAI key={r.id} auth={auth} moduleId={r.id} label={r.id} context={{Source:r.label}}/>);
 for(const [config,access,expected] of [[enabled,all,68],[{},all,0],[enabled,{permissions:{}},0]]){
  assistantCall.mockClear();
  const capabilities=businessCapabilities(config,access);
  assistantCall.mockResolvedValue({runtime:{ready:true,capabilities}});
  const view=render(<>{entries}</>);
  await waitFor(()=>expect(assistantCall).toHaveBeenCalledTimes(routes.length));
  await waitFor(()=>expect(screen.queryAllByRole('button')).toHaveLength(expected));
  expect(assistantCall.mock.calls.every(([name])=>name==='status')).toBe(true);
  view.unmount();
 }
});
