import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { planCodexSkills, codexSkillInput } from '../src/main/runtimes/codex-skills.mjs';

test('已发现的技能仅在批准快照仍一致时经原生参数传入',async()=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'dispatch-skill-'));
  const source=path.join(cwd,'SKILL.md');
  const candidate={id:'sk1',name:'title',source,body:'approved instructions'};
  const metadata={name:'provider-name',path:source,enabled:true};
  const server={request:async()=>({data:[{cwd,skills:[metadata]}]})};
  try{
    await fs.writeFile(source,candidate.body);
    const plan=await planCodexSkills(server,[candidate],cwd);
    const native=await codexSkillInput('ask',plan);
    assert.deepEqual(native.input[1],{type:'skill',name:'provider-name',path:source});
    assert.equal(native.notices[0].mode,'native');
    await fs.writeFile(source,'changed during setup');
    const changed=await codexSkillInput('ask',plan);
    assert.equal(changed.input.length,1);
    assert.ok(changed.input[0].text.includes(candidate.body));
    assert.ok(!changed.input[0].text.includes('changed during setup'));
    assert.equal(changed.notices[0].mode,'context');
    assert.equal((await planCodexSkills(server,[candidate],cwd))[0].native,false);
  }finally{await fs.unlink(source);await fs.rmdir(cwd);}
});
