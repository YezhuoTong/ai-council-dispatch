import test from 'node:test';
import assert from 'node:assert/strict';
import { configureAgySession } from '../src/main/runtimes/antigravity.mjs';

const neon='gemini-4-neon',opus='claude-opus-5-5';
const model=currentValue=>({id:'model-picker',category:'model',currentValue,
  options:[{options:[{value:neon},{value:opus}]}]});
const level=currentValue=>({id:'thought_level',currentValue,options:[{value:'low'},{value:'high'}]});
const config=(...configOptions)=>({configOptions});
function fixture(replies=[],initial=config(model(neon),level('low'))) {
  const calls=[];
  const rpc={async request(method,{sessionId,configId,value}) {
    assert.equal(method,'session/set_config_option');
    assert.equal(sessionId,'fixture-session');
    calls.push([configId,value]);
    return replies[calls.length-1];
  }};
  return {calls,select:(options)=>configureAgySession(rpc,'fixture-session',initial,options)};
}

test('已选择的模型无需切换，未列出的模型不发送请求',async()=>{
  const {select,calls}=fixture();
  assert.equal(await select({model:neon}),neon);
  await assert.rejects(select({model:'missing'}),/当前会话没有此选项/);
  assert.deepEqual(calls,[]);
});

test('切换模型需要原生确认，缺失或返回了其他模型时立即停止',async()=>{
  for(const reply of [null,{},config(level('low')),config(model(undefined)),config(model(neon)),{models:{currentModelId:neon}}]){
    const {select,calls}=fixture([reply]);
    await assert.rejects(select({model:opus,effort:'high'}),/未确认所选模型 claude-opus-5-5.*未发送任务/);
    assert.deepEqual(calls,[['model-picker',opus]]);
  }
});

test('调整档位的增量响应缺少模型时保留新确认的模型',async()=>{
  for(const first of [config(model(opus)),{models:{currentModelId:opus}}]){
    const {select,calls}=fixture([first,config(level('high'))]);
    assert.equal(await select({model:opus,effort:'high'}),opus);
    assert.deepEqual(calls,[['model-picker',opus],['thought_level','high']]);
  }
});

test('调整档位导致原生模型回退时阻止派工，包括已处于所选模型的会话',async()=>{
  for(const start of [neon,opus]){
    const replies=start===neon?[config(model(opus))]:[];
    replies.push(config(level('high'),model(neon)));
    const {select}=fixture(replies,config(model(start),level('low')));
    await assert.rejects(select({model:opus,effort:'high'}),/实际返回 gemini-4-neon/);
  }
});

test('未指定模型时继续跟随运行时默认值，不强制要求切换确认',async()=>{
  assert.equal(await fixture().select({}),neon);
  assert.equal(await fixture([],{models:{currentModelId:opus}}).select({}),opus);
  assert.equal(await fixture([],{}).select({}),null);
  assert.equal(await fixture([config(level('high'))]).select({effort:'high'}),neon);
  assert.equal(await fixture([config(level('high'),model(opus))]).select({effort:'high'}),opus);
});
