// The host holds the active turn so cancellation can settle even a late admission.
export async function executeAssistantTurn(a, {call,resumeState,current,progressFor,onThinking}) {
  let turn;
  if (resumeState) turn = {turn_id:a.turn_id,state:resumeState};
  else {
    a.begin = call('begin',{session_id:a.session_id,request_id:a.request_id,text:a.text,...a.sdkText?{text_runtime:'sdk'}:{}});
    turn = await a.begin;
    a.turn_id = turn.turn_id;
  }
  if (!current()) return;
  const read = action=>call(action,{session_id:a.session_id,turn_id:a.turn_id},a.controller.signal);
  if (turn.state==='completed' && !turn.reply) turn = await read('turn_status');
  if (!current()) return;
  const working = () => ['pending','running'].includes(turn.state);
  if (working()) onThinking();
  if (turn.state==='pending') {
    let polling=false, settled=false;
    const timer=setInterval(async()=>{
      if (polling || !current()) return;
      polling=true;
      try {
        const status=await read('turn_status');
        if (current() && !settled) progressFor(status);
      } catch { /* Progress is advisory. The response owns the terminal state. */ }
      finally { polling=false; }
    },700);
    try {turn=await read('respond');}
    finally {settled=true;clearInterval(timer);}
  }
  for (let i=0; current() && working() && i<40; i++) {
    await new Promise(resolve=>{
      const done=()=>{clearTimeout(timer);a.controller.signal.removeEventListener('abort',done);resolve();};
      const timer=setTimeout(done,1000);
      a.controller.signal.addEventListener('abort',done,{once:true});
    });
    if (a.controller.signal.aborted || !current()) return;
    turn = await read('turn_status');
    if (current() && working()) progressFor(turn);
  }
  if (!current()) return;
  progressFor(turn);
  return turn;
}

export function cancelAssistantTurn(a,call) {
  a.controller.abort();
  const cancel=turn=>call('cancel',{session_id:a.session_id,turn_id:turn.turn_id}).catch(()=>{});
  if (a.turn_id) void cancel(a);
  else if (a.begin) void a.begin.then(cancel).catch(()=>{});
}
