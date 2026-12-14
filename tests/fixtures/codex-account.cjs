const {createInterface}=require('node:readline');
const scenario=process.argv[2];
const send=value=>process.stdout.write(JSON.stringify(value)+'\n');
createInterface({input:process.stdin}).on('line',line=>{
  const {id,method,params}=JSON.parse(line);
  if(id===undefined)return;
  const replies={
    initialize:scenario.startsWith('acp-')?{protocolVersion:1,agentInfo:{version:process.argv[3]},agentCapabilities:{loadSession:true}}:{userAgent:'test-fixture'},
    'account/read':{account:scenario==='logged-out'?null:{type:'chatgpt'},requiresOpenaiAuth:true},
    'model/list':{data:[{id:'local-example',model:'local-example',displayName:'Fixture',hidden:false,isDefault:true,supportedReasoningEfforts:[]}],nextCursor:null},
    'account/rateLimits/read':{rateLimits:{}},
    'config/read':{config:{}},
    'thread/start':{thread:{id:'fixture-thread'},model:'fixture-request',cwd:process.cwd(),sandbox:{type:'readOnly'}},
    'session/new':{sessionId:'fixture-acp',configOptions:[{id:'model',category:'model',currentValue:'mock-acp',options:[{name:'Mock',value:'mock-acp'}]}]}
  };
  if(method==='session/new' && scenario==='acp-logged-out')send({id,error:{code:-32000,message:'Authentication required'}});
  else if(method==='turn/start'){
    send({id,result:{turn:{id:'fixture-turn'}}});
    send({method:'turn/started',params:{threadId:'fixture-thread',turn:{id:'fixture-turn'}}});
    send({method:'turn/completed',params:{threadId:'fixture-thread',turn:{id:'fixture-turn',status:'failed',error:{codexErrorInfo:'usageLimitExceeded',message:'Usage limit reached for fixture-request'}}}});
  } else if (method in replies) send({id,result:replies[method]});
  else send({id,error:{code:-32601,message:'fixture 未实现 '+method}});
});
