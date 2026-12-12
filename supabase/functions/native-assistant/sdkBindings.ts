import {Agent, Runner, tool, setTracingDisabled} from 'npm:@openai/agents-core@0.23.2';
import {OpenAIResponsesModel} from 'npm:@openai/agents-openai@0.23.2';
import OpenAI from 'npm:openai@7.74.0';

// Loaded only for a server-admitted pilot turn. Business data stays out of SDK tracing.
export async function runSdk({key,tools,invoke,signal,fetch,model,input,instructions}) {
  setTracingDisabled(true);
  const client=new OpenAI({apiKey:key,maxRetries:0,fetch});
  const agent=new Agent({name:'FeedX Assistant',instructions,
    model:new OpenAIResponsesModel(client,model),
    modelSettings:{store:false,reasoning:{effort:'low'},maxTokens:1100,parallelToolCalls:false,
      providerData:{include:['reasoning.encrypted_content']}},
    tools:tools.map(({name,description,parameters})=>tool({name,description,parameters,strict:true,
      errorFunction:null,execute:async args=>JSON.stringify(await invoke(name,args))}))});
  return (await new Runner({tracingDisabled:true}).run(agent,input,{signal,maxTurns:8})).finalOutput;
}
