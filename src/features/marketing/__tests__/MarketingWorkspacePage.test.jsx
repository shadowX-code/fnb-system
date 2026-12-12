import { describe,it,expect,vi,beforeEach } from 'vitest';
import { render,screen,fireEvent,waitFor,cleanup,within,act } from '@testing-library/react';
import MarketingWorkspacePage from '../MarketingWorkspacePage.jsx';
const {service,auth}=vi.hoisted(()=>({service:{metaConfiguration:vi.fn(),context:vi.fn(),read:vi.fn(),setup:vi.fn(),content:vi.fn(),detail:vi.fn(),teamAccess:vi.fn(),listing:vi.fn(),contentManagement:vi.fn(),integrations:vi.fn(),execute:vi.fn(),socialPublications:vi.fn(),observedGrowth:vi.fn(),socialPerformance:vi.fn()},auth:{user:{id:'user'},hasPermission:vi.fn(()=>true)}}));
vi.mock('../../../auth/AuthContext.jsx',()=>({useAuth:()=>auth}));
vi.mock('../marketingService.js',()=>({marketingService:service}));
vi.mock('../MetaIntegrationPanels.jsx',async importOriginal=>({...await importOriginal(),MetaConnections:()=>null}));
const context={organizations:[{id:'org',name:'Organization'}],brands:[{id:'brand',organization_id:'org',name:'Brand',timezone:'Asia/Kuala_Lumpur',outlet_ids:[]}],actor_employee_id:'actor'};
const read={rows:[],total:0,summary:{review:0,approved:0,scheduled:0,published:0},assets:[],jobs:[],knowledge:[],connections:[],role_scopes:[]};
beforeEach(()=>{cleanup();localStorage.setItem('admin.presentation.marketing.content.user','list');sessionStorage.clear();window.history.replaceState({},'','/');vi.clearAllMocks();service.metaConfiguration.mockResolvedValue({facebook_video_execution_enabled:false,test_execution_configured:true});auth.hasPermission.mockImplementation(()=>true);service.context.mockResolvedValue(context);service.contentManagement.mockResolvedValue({rows:[],total_count:0,day_counts:{}});service.read.mockResolvedValue(read);service.listing.mockResolvedValue({rows:[],total_count:0});service.setup.mockResolvedValue({outlets:[],employees:[],roles:[],members:[]});service.teamAccess.mockResolvedValue({});service.content.mockResolvedValue({});service.integrations.mockResolvedValue({connections:[]});});
describe('native Marketing foundation',()=>{
  it('reports unavailable evidence without invented social metrics',async()=>{
    service.socialPublications.mockResolvedValue({posts:[],connections:[]});service.observedGrowth.mockResolvedValue({rows:[],first_observation_date:null});service.socialPerformance.mockResolvedValue({rows:[],windows:[],first_observation_date:null});
    render(<MarketingWorkspacePage section="analytics"/>);
    await screen.findByText('Rate not supported');
    expect(screen.getByText('Engagement Rate')).toBeTruthy();expect(screen.getByText('Rate not supported')).toBeTruthy();
    expect(screen.queryByText(/Connected successfully|Published successfully/)).toBeNull();
  });
  it('shows Brand access recovery without Organization setup',async()=>{
    service.context.mockResolvedValue({organizations:[],brands:[]});
    auth.hasPermission.mockImplementation(code=>code!=='platform_organizations.manage');
    render(<MarketingWorkspacePage/>);
    await screen.findByText('Ask an administrator to grant Brand access and team permissions.');
    expect(screen.queryByRole('button',{name:'Create organization'})).toBeNull();
  });
  it('creates an unscheduled concept inside Content Management with a retry identity',async()=>{
    render(<MarketingWorkspacePage section="content"/>);
    fireEvent.click(await screen.findByRole('button',{name:'Create Post'}));
    fireEvent.change(screen.getByLabelText(/Creative concept title/),{target:{value:'Lunch creative'}});
    fireEvent.click(screen.getByRole('button',{name:'Save Draft',exact:true}));
    await waitFor(()=>expect(service.content).toHaveBeenCalled());
    expect(service.content.mock.calls[0][0]).toMatchObject({organizationId:'org',brandId:'brand',command:'save',payload:{title:'Lunch creative'}});
    expect(service.content.mock.calls[0][0].requestId).toMatch(/^[\da-f-]{36}$/);
    expect(service.read).not.toHaveBeenCalled();
  });
});

it('legacy Content Library renders the same specific-brand Content Management',async()=>{
 render(<MarketingWorkspacePage section="content"/>);
 await waitFor(()=>expect(service.contentManagement).toHaveBeenCalled());
 expect(service.contentManagement.mock.calls[0][0].brandId).toBe('brand');
 fireEvent.click(screen.getByRole('button',{name:'Brand',exact:true}));
 expect(screen.queryByRole('option',{name:'All',exact:true})).toBeNull();
 expect(new URLSearchParams(window.location.search).get('marketing_brand')).toBe('brand');
});

it('switches internal scope by permitted Brand without an Organization selector',async()=>{
 service.context.mockResolvedValue({organizations:[{id:'org'},{id:'other'}],brands:[...context.brands,{id:'second',organization_id:'other',name:'Second Brand',timezone:'Asia/Kuala_Lumpur',outlet_ids:[]}]});
 render(<MarketingWorkspacePage section="calendar"/>);await waitFor(()=>expect(service.contentManagement).toHaveBeenCalled());
 fireEvent.click(screen.getByRole('button',{name:'Brand',exact:true}));fireEvent.click(screen.getByRole('option',{name:'Second Brand'}));
 await waitFor(()=>expect(service.contentManagement.mock.calls.at(-1)[0]).toMatchObject({organizationId:'other',brandId:'second'}));expect(screen.queryByRole('button',{name:'Organization',exact:true})).toBeNull();
});

const scheduledRow={key:'concept',id:'content',brand_id:'brand',brand_name:'Brand',origin:'feedx',title:'Scoped publishing test',status:'scheduled',revision:1,scheduled_at:'2099-01-01T00:00:00Z',payload:{title:'Scoped publishing test',variants:[{channel:'facebook',format:'text',caption:'Approved caption',asset_ids:[]},{channel:'instagram',format:'image',caption:'Approved caption',asset_ids:['image']}]},channels:[{channel:'facebook',format:'text',caption:'Approved caption',status:'awaiting_authorization',job_state:'blocked'},{channel:'instagram',format:'image',caption:'Approved caption',status:'awaiting_authorization',job_state:'blocked'}]};
const savedContent={...scheduledRow,organization_id:'org',approved_revision:1};
const savedDetail=content=>({content,assets:[],events:[]});
function mockScheduledList(){service.contentManagement.mockResolvedValue({rows:[scheduledRow],total_count:1,day_counts:{}});}
async function openScheduled(){render(<MarketingWorkspacePage section="calendar"/>);fireEvent.click((await screen.findAllByRole('button',{name:'View Scoped publishing test',exact:true}))[0]);}

it('waits for canonical detail and resolves both authorized channels with its tenant scope, without execution',async()=>{
 mockScheduledList();let resolve;service.detail.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
 service.integrations.mockResolvedValue({connections:['facebook','instagram'].map(channel=>({id:channel+'-connection',organization_id:'org',brand_id:'brand',channel,account_name:'Authorized '+channel,provider_account_id:channel==='facebook'?'111':'222',credential_generation:2,status:'test_authorized',expires_at:'2099-01-01T00:00:00Z',capabilities:{publishing:true,execution_enabled:true,formats:[channel==='facebook'?'text':'image']}}))});
 await openScheduled();await screen.findByText('Verifying the saved revision before publishing approval.');
 expect(service.integrations).not.toHaveBeenCalled();expect(screen.queryByRole('button',{name:'Authorize external publishing'})).toBeNull();
 resolve(savedDetail(savedContent));await screen.findByText(/Authorized facebook/);await screen.findByText(/Authorized instagram/);
 expect(service.integrations).toHaveBeenCalledExactlyOnceWith('org','brand','content');
 expect(screen.getByRole('checkbox',{name:/I approve sending/}).disabled).toBe(false);expect(screen.getByRole('button',{name:'Authorize external publishing'}).disabled).toBe(true);
 expect(service.execute).not.toHaveBeenCalled();expect(service.content).not.toHaveBeenCalled();
});

it.each([{id:'another-content'},{organization_id:'another-tenant'},{organization_id:null},{brand_id:'another-brand'},{revision:2}])('rejects mismatched canonical publishing detail %j without an account lookup',async patch=>{
 mockScheduledList();service.detail.mockResolvedValue(savedDetail({...savedContent,...patch}));await openScheduled();
 await screen.findByText('The saved content changed or is unavailable in this Brand. Close and reopen it.');
 expect(service.integrations).not.toHaveBeenCalled();expect(service.execute).not.toHaveBeenCalled();expect(screen.queryByRole('button',{name:'Authorize external publishing'})).toBeNull();
});

it('keeps publishing approval closed when canonical detail fails',async()=>{
 mockScheduledList();service.detail.mockRejectedValue(new Error('Detail access denied'));await openScheduled();await within(screen.getByRole('dialog')).findByText('Detail access denied');
 expect(screen.getAllByText('Detail access denied')).toHaveLength(1);
 expect(service.integrations).not.toHaveBeenCalled();expect(service.execute).not.toHaveBeenCalled();
});

it('discards canonical detail after the review is closed',async()=>{
 mockScheduledList();let resolve;service.detail.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));await openScheduled();await screen.findByText('Verifying the saved revision before publishing approval.');
 fireEvent.click(screen.getByRole('button',{name:'Close',exact:true}));resolve(savedDetail(savedContent));
 await waitFor(()=>expect(screen.queryByRole('dialog',{name:'Content revision'})).toBeNull());expect(service.integrations).not.toHaveBeenCalled();
});

it('uses canonical date/time controls and saves the Malaysia wall clock as a UTC instant',async()=>{
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-10-23T00:00:00Z'));try{
 render(<MarketingWorkspacePage section="calendar"/>);fireEvent.click(await screen.findByRole('button',{name:'Create Post'}));
 expect(document.querySelector('input[type="datetime-local"]')).toBeNull();
 fireEvent.change(screen.getByLabelText(/Creative concept title/),{target:{value:'Timed draft'}});
 fireEvent.click(screen.getByRole('radio',{name:'Schedule'}));
 const date=screen.getByLabelText('Publishing date & time date');fireEvent.change(date,{target:{value:'24 Oct 2026'}});fireEvent.blur(date);
 fireEvent.click(screen.getByRole('button',{name:'Save & Continue',exact:true}));expect(service.content).not.toHaveBeenCalled();await screen.findByText(/Choose a valid/);
 fireEvent.click(screen.getByRole('button',{name:'Publishing date & time time'}));fireEvent.click(screen.getByRole('button',{name:'Done',exact:true}));
 fireEvent.click(screen.getByRole('button',{name:'Save & Continue',exact:true}));await waitFor(()=>expect(service.content).toHaveBeenCalled());
 expect(service.content.mock.calls[0][0]).toMatchObject({command:'save',payload:{planned_at:'2026-10-24T01:00:00.000Z',planned_timezone:'Asia/Kuala_Lumpur'}});expect(service.execute).not.toHaveBeenCalled();
 }finally{vi.useRealTimers();}
});
it('editing an approved revision preserves the expected revision and performs only canonical save',async()=>{
 service.contentManagement.mockResolvedValue({rows:[{...scheduledRow,status:'approved'}],total_count:1});service.detail.mockResolvedValue(savedDetail({...savedContent,status:'approved'}));
 render(<MarketingWorkspacePage section="calendar"/>);fireEvent.click((await screen.findAllByRole('button',{name:'View Scoped publishing test',exact:true}))[0]);
 fireEvent.click(await screen.findByRole('button',{name:'Edit',exact:true}));fireEvent.change(screen.getByLabelText(/Creative concept title/),{target:{value:'Revised title'}});fireEvent.click(screen.getByRole('button',{name:'Save Draft',exact:true}));
 await waitFor(()=>expect(service.content).toHaveBeenCalled());expect(service.content.mock.calls[0][0]).toMatchObject({command:'save',content:{id:'content',revision:1,status:'approved'},payload:{title:'Revised title'}});expect(service.execute).not.toHaveBeenCalled();
});

it('requires an exact-channel deletion confirmation, prevents duplicate submits and preserves retry identity',async()=>{
 mockScheduledList();const canonical={...savedContent,updated_at:'2026-10-27T11:00:00Z',lifecycle:{can_delete:true}};service.detail.mockResolvedValue(savedDetail(canonical));
 await openScheduled();fireEvent.click(await screen.findByRole('button',{name:'Delete Scheduled Post',exact:true}));
 expect(screen.getByRole('dialog',{name:'Delete Scheduled Post?'})).toBeTruthy();expect(service.content).not.toHaveBeenCalled();
 expect(screen.getByText(/does not delete any published post on Meta/)).toBeTruthy();expect(within(screen.getByRole('region',{name:'Delete post summary'})).getAllByText(/1 Jan 2099/)).toHaveLength(2);
 fireEvent.click(screen.getByRole('checkbox',{name:/Delete this unpublished/}));
 let reject;service.content.mockImplementationOnce(()=>new Promise((_,r)=>{reject=r}));
 fireEvent.click(screen.getByRole('button',{name:'Delete Post',exact:true}));fireEvent.click(screen.getByRole('button',{name:'Saving…',exact:true}));
 expect(service.content).toHaveBeenCalledTimes(1);const first=service.content.mock.calls[0][0];expect(first).toMatchObject({command:'cancel',content:{revision:1},payload:{confirm:true,expected_updated_at:canonical.updated_at}});
 reject(new Error('Schedule changed. Reopen before continuing.'));await screen.findByText('Schedule changed. Reopen before continuing.');
 expect(screen.getByRole('dialog',{name:'Delete Scheduled Post?'})).toBeTruthy();expect(screen.queryByText(/Post deleted/)).toBeNull();
 service.content.mockResolvedValueOnce({...canonical,status:'cancelled'});fireEvent.click(screen.getByRole('button',{name:'Delete Post',exact:true}));
 await waitFor(()=>expect(screen.queryByRole('dialog',{name:'Delete Scheduled Post?'})).toBeNull());expect(service.content.mock.calls[1][0].requestId).toBe(first.requestId);expect(service.execute).not.toHaveBeenCalled();
});

it('restores deleted content into its new draft revision without publishing or changing variants',async()=>{
 const deleted={...savedContent,status:'cancelled',updated_at:'2026-10-27T11:00:00Z',lifecycle:{can_restore:true},channels:savedContent.channels.map(v=>({...v,status:'cancelled',job_state:'cancelled'}))};
 service.contentManagement.mockResolvedValue({rows:[deleted],total_count:1});service.detail.mockResolvedValue(savedDetail(deleted));
 await openScheduled();fireEvent.click(await screen.findByRole('button',{name:'Restore Post',exact:true}));expect(service.content).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('checkbox',{name:/Restore as draft/}));
 const draft={...deleted,status:'draft',revision:2,approved_revision:null,payload:deleted.payload};service.content.mockResolvedValueOnce(draft);service.detail.mockResolvedValue(savedDetail(draft));
 fireEvent.click(screen.getByRole('button',{name:'Restore as Draft',exact:true}));await screen.findByRole('dialog',{name:'Edit Post'});
 expect(service.content).toHaveBeenCalledTimes(1);expect(service.content.mock.calls[0][0]).toMatchObject({command:'restore',content:{id:'content',revision:1},payload:{confirm:true,expected_updated_at:deleted.updated_at}});
 expect(screen.getByLabelText(/Creative concept title/).value).toBe(deleted.payload.title);expect(service.execute).not.toHaveBeenCalled();
});

it.each(['published','uncertain'])('never offers whole-post deletion or restoration for %s delivery',async status=>{
 const canonical={...savedContent,status,lifecycle:{can_delete:false,can_restore:false},channels:[{...savedContent.channels[0],job_state:status==='published'?'succeeded':'reconciling'}]};
 service.contentManagement.mockResolvedValue({rows:[canonical],total_count:1});service.detail.mockResolvedValue(savedDetail(canonical));await openScheduled();await screen.findByRole('dialog',{name:'Content revision'});
 expect(screen.queryByRole('button',{name:'Delete Post',exact:true})).toBeNull();expect(screen.queryByRole('button',{name:'Restore Post',exact:true})).toBeNull();expect(service.content).not.toHaveBeenCalled();
});

const draftContent={...savedContent,status:'draft',approved_revision:null,scheduled_at:null,updated_at:'2026-10-28T02:00:00Z',lifecycle:{can_delete:true},channels:savedContent.channels.map(c=>({...c,status:'draft',job_state:null})),payload:{...savedContent.payload,publishing_plan:'draft'}};
async function openDraftEditor(content=draftContent){
 service.contentManagement.mockResolvedValue({rows:[content],total_count:1,day_counts:{},draft_count:1});service.detail.mockResolvedValue(savedDetail(content));
 await openScheduled();if(content.status!=='draft')fireEvent.click(await screen.findByRole('button',{name:'Edit',exact:true}));await screen.findByRole('dialog',{name:'Edit Post'});
 if(content.status==='draft'&&auth.hasPermission('marketing_content.cancel')&&content.lifecycle?.can_delete&&content.channels.every(c=>!c.job_state||c.job_state==='cancelled'))await screen.findByRole('button',{name:'Delete Draft',exact:true});
}
it('deletes the saved multi-channel Draft through canonical cancellation and refreshes active results',async()=>{
 await openDraftEditor();const editor=screen.getByRole('dialog',{name:'Edit Post'});const button=within(editor).getByRole('button',{name:'Delete Draft',exact:true});expect(button.className).toContain('mr-auto');expect(within(editor).getByRole('button',{name:'Close',exact:true})).toBeTruthy();
 fireEvent.click(button);const confirmation=screen.getByRole('dialog',{name:'Delete Draft?'});expect(within(confirmation).getByText('Scoped publishing test')).toBeTruthy();expect(within(confirmation).getByText('Facebook · Text')).toBeTruthy();expect(within(confirmation).getByText('Instagram · Image')).toBeTruthy();expect(within(confirmation).getAllByText('Draft · no active publishing schedule')).toHaveLength(2);expect(service.content).not.toHaveBeenCalled();
 expect(within(confirmation).getByRole('button',{name:'Delete Draft',exact:true}).disabled).toBe(true);fireEvent.click(screen.getByRole('checkbox',{name:'Delete this draft and all listed channel variants.'}));
 let complete;service.content.mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve}));fireEvent.click(screen.getByRole('button',{name:'Delete Draft',exact:true}));fireEvent.click(screen.getByRole('button',{name:'Saving…',exact:true}));expect(service.content).toHaveBeenCalledTimes(1);expect(service.content.mock.calls[0][0]).toMatchObject({command:'cancel',content:{id:'content',revision:1,status:'draft'},payload:{confirm:true,expected_updated_at:draftContent.updated_at}});
 service.contentManagement.mockResolvedValue({rows:[],total_count:0,draft_count:0,day_counts:{}});complete({...draftContent,status:'cancelled'});await screen.findByText('Draft deleted. History retained.');await waitFor(()=>expect(screen.queryByRole('button',{name:'View Scoped publishing test',exact:true})).toBeNull());expect(service.execute).not.toHaveBeenCalled();
});
it.each(['Back to Edit','Close modal','Escape'])('preserves unsaved editor text and publishing intent when backing out with %s',async action=>{
 await openDraftEditor();fireEvent.change(screen.getByLabelText(/Creative concept title/),{target:{value:'Unsaved draft title'}});fireEvent.click(screen.getByRole('radio',{name:'Publish Now'}));
 fireEvent.click(screen.getByRole('button',{name:'Delete Draft',exact:true}));expect(screen.getByText(/discards any unsaved edits/)).toBeTruthy();
 if(action==='Escape')fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'});else fireEvent.click(screen.getByRole('button',{name:action,exact:true}));
 await screen.findByRole('dialog',{name:'Edit Post'});expect(screen.getByLabelText(/Creative concept title/).value).toBe('Unsaved draft title');expect(screen.getByRole('radio',{name:'Publish Now'}).checked).toBe(true);expect(screen.getByRole('button',{name:'Save & Continue',exact:true})).toBeTruthy();expect(service.content).not.toHaveBeenCalled();
});
it('preserves unsaved selections on deletion failure and retries with the original request identity',async()=>{
 await openDraftEditor();fireEvent.change(screen.getByLabelText(/Creative concept title/),{target:{value:'Keep my changes'}});fireEvent.click(screen.getByRole('button',{name:'Delete Draft',exact:true}));fireEvent.click(screen.getByRole('checkbox',{name:'Delete this draft and all listed channel variants.'}));service.content.mockRejectedValueOnce(new Error('Content or schedule changed. Close and reopen before continuing.'));
 fireEvent.click(screen.getByRole('button',{name:'Delete Draft',exact:true}));await screen.findByText('Content or schedule changed. Close and reopen before continuing.');const first=service.content.mock.calls[0][0];expect(screen.queryByText('Draft deleted. History retained.')).toBeNull();
 service.content.mockRejectedValueOnce(new Error('Retry unavailable.'));fireEvent.click(screen.getByRole('button',{name:'Delete Draft',exact:true}));await screen.findByText('Retry unavailable.');expect(service.content.mock.calls[1][0].requestId).toBe(first.requestId);fireEvent.click(screen.getByRole('button',{name:'Back to Edit'}));expect(screen.getByLabelText(/Creative concept title/).value).toBe('Keep my changes');
});
it('does not offer Draft deletion without Cancel authority or for unsaved new content',async()=>{
 auth.hasPermission.mockImplementation(code=>code!=='marketing_content.cancel');await openDraftEditor();expect(screen.queryByRole('button',{name:'Delete Draft',exact:true})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'Close',exact:true}));fireEvent.click(screen.getByRole('button',{name:'Create Post'}));expect(screen.queryByRole('button',{name:'Delete Draft',exact:true})).toBeNull();expect(service.content).not.toHaveBeenCalled();
});
it.each(['scheduled','approved','review','failed'])('never exposes the editor Draft action for saved %s content',async status=>{
 await openDraftEditor({...draftContent,status});expect(screen.queryByRole('button',{name:'Delete Draft',exact:true})).toBeNull();
});
it.each(['queued','blocked','retry','leased','reconciling','succeeded'])('never offers Draft deletion when a channel has %s work',async state=>{
 await openDraftEditor({...draftContent,channels:[{...draftContent.channels[0],job_state:state}]});expect(screen.queryByRole('button',{name:'Delete Draft',exact:true})).toBeNull();expect(service.content).not.toHaveBeenCalled();
});
it('fails closed while canonical Draft eligibility is loading or unavailable',async()=>{
 service.contentManagement.mockResolvedValue({rows:[draftContent],total_count:1,day_counts:{}});let resolve;service.detail.mockImplementationOnce(()=>new Promise(r=>{resolve=r}));await openScheduled();await screen.findByRole('dialog',{name:'Edit Post'});expect(screen.queryByRole('button',{name:'Delete Draft',exact:true})).toBeNull();resolve(savedDetail({...draftContent,lifecycle:{can_delete:false}}));await waitFor(()=>expect(service.detail).toHaveBeenCalled());expect(screen.queryByRole('button',{name:'Delete Draft',exact:true})).toBeNull();
});


it('reconciles the JYMT Facebook-first publication in the list and open drawer',async()=>{
 const facebook={channel:'facebook',status:'published',job_state:'succeeded',provider_post_id:'fb1',receipt_confirmed_at:'2026-12-12T01:00:00Z'};
 const instagram={channel:'instagram',status:'publishing',job_state:'leased'};
 const partial={...savedContent,status:'publishing',channels:[facebook,instagram]};
 const complete={...partial,status:'published',channels:[facebook,{...instagram,status:'published',job_state:'succeeded',actual_at:'2026-12-12T01:01:00Z'}]};
 let latest=partial;
 service.contentManagement.mockResolvedValueOnce({rows:[{...partial,status:'scheduled'}],total_count:1})
   .mockImplementation(async()=>({rows:[latest],total_count:1}));
 service.detail.mockImplementation(async()=>savedDetail(latest));
 vi.useFakeTimers();
 try {
   await act(async()=>{render(<MarketingWorkspacePage section="calendar"/>)});
   await act(async()=>{fireEvent.click(screen.getAllByRole('button',{name:'View Scoped publishing test'})[0])});
   const drawer=within(screen.getByRole('dialog'));
   expect(drawer.getByText('Facebook · Published / Instagram · Publishing')).toBeTruthy();
   expect(drawer.getByText('Receipt confirmed',{selector:'dt'})).toBeTruthy();
   expect(screen.getAllByText(/^Receipt confirmed · /).length).toBeGreaterThan(0);
   expect(screen.getAllByText('Facebook · Published / Instagram · Publishing').length).toBeGreaterThan(1);
   const readsBeforeUnchangedTick = service.contentManagement.mock.calls.length;
   const detailReadsBeforeUnchangedTick = service.detail.mock.calls.length;
   await act(async()=>{await vi.advanceTimersByTimeAsync(5000)});
   expect(service.contentManagement).toHaveBeenCalledTimes(readsBeforeUnchangedTick);
   expect(service.detail).toHaveBeenCalledTimes(detailReadsBeforeUnchangedTick + 1);
   fireEvent.click(drawer.getByRole('tab',{name:'Instagram'}));
   latest=complete;
   await act(async()=>{await vi.advanceTimersByTimeAsync(5000)});
   expect(service.contentManagement).toHaveBeenCalledTimes(readsBeforeUnchangedTick + 1);
   expect(drawer.getByText('Published At').nextElementSibling.textContent).toMatch(/9:01 am/i);
   expect(screen.getAllByText('Published · historical').length).toBeGreaterThan(0);
   expect(screen.getAllByText(/^0?9:01 am$/i).length).toBeGreaterThan(0);
   expect(screen.queryByText(/^Receipt confirmed · /)).toBeNull();
   expect(screen.queryByText('Facebook · Published / Instagram · Publishing')).toBeNull();
   expect(screen.queryByRole('alert')).toBeNull();
   const calls=[service.detail.mock.calls.length,service.contentManagement.mock.calls.length];
   await act(async()=>{await vi.advanceTimersByTimeAsync(30000)});
   expect([service.detail.mock.calls.length,service.contentManagement.mock.calls.length]).toEqual(calls);
   expect(service.execute).not.toHaveBeenCalled();expect(service.content).not.toHaveBeenCalled();
 } finally {cleanup();vi.useRealTimers()}
});


it('bounds list refresh while a delivery remains queued without an open drawer',async()=>{
 const queued={...scheduledRow,channels:[{channel:'facebook',status:'scheduled',job_state:'queued'}]};
 service.contentManagement.mockResolvedValue({rows:[queued],total_count:1});
 vi.useFakeTimers();
 try {
   await act(async()=>{render(<MarketingWorkspacePage section="calendar"/>)});
   const initial=service.contentManagement.mock.calls.length;
   await act(async()=>{await vi.advanceTimersByTimeAsync(180000)});
   expect(service.contentManagement.mock.calls.length-initial).toBe(24);
   expect(service.detail).not.toHaveBeenCalled();
   expect(service.execute).not.toHaveBeenCalled();
 } finally {cleanup();vi.useRealTimers()}
});

it('defers future scheduled jobs to their channel schedule and pauses background reads', async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-12-12T02:00:00Z'));
    const row = {...scheduledRow, channels: [{
      channel:'facebook',status:'scheduled',job_state:'queued',scheduled_at:'2026-12-12T02:10:00Z',
    }]};
    service.contentManagement.mockResolvedValue({rows:[row],total_count:1});
    await act(async()=>{render(<MarketingWorkspacePage section="calendar"/>);});
    const before = service.contentManagement.mock.calls.length;
    await act(async()=>{await vi.advanceTimersByTimeAsync(599999);});
    expect(service.contentManagement).toHaveBeenCalledTimes(before);
    await act(async()=>{await vi.advanceTimersByTimeAsync(1);});
    expect(service.contentManagement).toHaveBeenCalledTimes(before + 1);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    try {
      await act(async()=>{
        document.dispatchEvent(new Event('visibilitychange'));
        await vi.advanceTimersByTimeAsync(30000);
      });
      expect(service.contentManagement).toHaveBeenCalledTimes(before + 1);
      hidden.mockReturnValue(false);
      await act(async()=>{
        document.dispatchEvent(new Event('visibilitychange'));
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(service.contentManagement).toHaveBeenCalledTimes(before + 2);
      expect(service.content).not.toHaveBeenCalled();
      expect(service.execute).not.toHaveBeenCalled();
    } finally { hidden.mockRestore(); }
  } finally { cleanup(); vi.useRealTimers(); }
});
