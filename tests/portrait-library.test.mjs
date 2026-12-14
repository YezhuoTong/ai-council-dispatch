import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { athleticPoses, gallery, portraitSets, themeNames, themes, hasCloseUp, localKey, safeTheme, scaledPortrait, getPortrait,
  resolvePortrait, defaultPortrait, tilePosition, menuOwners } from '../src/renderer/portraits.ts';
import { previewOutfit } from '../src/renderer/portrait-outfits.ts';

const manager = {id:'manager',name:'项目经理',runtime:'codex'};
const guest = {id:'claude-opus-guest',name:'临时Claude顾问',runtime:'antigravity'};
test('按 @ 实际小图检查同款，排除本人、保留同名及停用同事，跟随混搭和小图偏好',()=>{
  const team=[manager,{...guest,name:manager.name,riderPortrait:'helmets:faiz'},
    {id:'frontend',name:'前端设计师',enabled:false}];
  const lookup = (id,compact,key) => menuOwners(team,id,'riders',compact)(getPortrait(key)).map(r=>r.id);
  assert.deepEqual(lookup('manager',true,'riders:faiz-blaster'),[]);
  assert.deepEqual(lookup('manager',true,'helmets:faiz'),[guest.id,'frontend']);
  assert.deepEqual(lookup('manager',true,'riders:faiz'),[guest.id,'frontend']);
  assert.deepEqual(lookup('manager',false,'helmets:faiz'),[guest.id]);
  assert.deepEqual(lookup('manager',false,'riders:faiz'),['frontend']);
  assert.deepEqual(lookup('frontend',true,'helmets:faiz'),[guest.id]);
  assert.deepEqual(lookup('manager',true,'animals:cat'),[]);
});
const paired=themes.filter(hasCloseUp);
test('七套图集全部本地可用，精确映射原九宫格与新三格，引用和收藏唯一',()=>{
  assert.deepEqual(paired,['hero','high','athletic']);
  assert.equal(gallery.length,84);
  assert.equal(new Set(gallery.map(p => p.id)).size,gallery.length);
  for (const t of themes) {
    assert.equal(portraitSets[t].length,12);
    assert.equal(new Set(portraitSets[t].map(p=>p.role)).size,12);
  }
  const bank = new Map();
  for (const [sheet, cols, rows] of [['portraits',4,3],['riders',4,3],['helmets',4,3],['crew',3,3],['crew-extra',3,1],
    ...paired.flatMap(theme=>[[theme,4,3],[theme+'-close',4,3]]),['athletic-turn',4,3],['athletic-front',4,3]]) {
    const png=readFileSync(new URL('../src/renderer/assets/'+sheet+'.png',import.meta.url));
    assert.equal(png.readUInt32BE(16)/cols,png.readUInt32BE(20)/rows);
    bank.set(sheet==='portraits'?'animals':sheet, [cols,rows]);
  }
  for(const p of gallery) {
    const {sheet,position} = tilePosition(p);
    const [cols,rows]=bank.get(sheet);
    const [x,y]=position.split(' ').map(parseFloat);
    assert.ok(x>=0 && x<=100 && y>=0 && y<=100);
    assert.equal(Math.round((cols-1)*x/100)+cols*(rows-1)*y/100 + (sheet==='crew-extra'?9:0),p.index);
    assert.equal(getPortrait(p.id),p);
    for(const theme of themes) assert.equal(localKey(p,theme),p.theme===theme?p.key:p.id);
  }
});
test('宽肩全员姿态只替换大图图集，原位置、收藏及 @ 各尺寸特写不变',()=>{
  assert.deepEqual(Object.values(athleticPoses),['微侧','正面','展肩']);
  for(const [pose,sheet] of [['turn','athletic-turn'],['front','athletic-front'],['wide','athletic']]){
    for(const p of gallery) {
      const base=tilePosition(p);
      if(p.theme!=='athletic') {
        assert.deepEqual(tilePosition(p,116,pose),base);
        continue;
      }
      const mixed=resolvePortrait({...manager,portrait:p.id},'animals');
      assert.equal(mixed,p);
      for (const size of [48,57,84,116,148]) assert.deepEqual(tilePosition(mixed,size,pose),{sheet,position:base.position});
      for (const size of [16,26,32,44]) {
        const face=scaledPortrait(mixed,size,false);
        assert.equal(face.id,p.id);
        assert.equal(tilePosition(mixed,size,pose).sheet,'athletic-close');
        assert.deepEqual(tilePosition(face,80,pose),{sheet:'athletic-close',position:base.position});
      }
    }
  }
  assert.equal(getPortrait('athletic-front:faiz'),undefined);
  assert.equal(tilePosition(getPortrait('athletic:faiz'),116,'invalid').sheet,'athletic');
});
for(const theme of paired) test(themeNames[theme]+'大图和特写共用同一身份，菜单、标签和悬停始终对应同一骑士',()=>{
  const close=theme+'-close';
  assert.deepEqual(portraitSets[theme],portraitSets.riders);
  for(const [index,{key,role}] of portraitSets.riders.entries()){
    const full=defaultPortrait({...manager,id:role},theme);
    assert.equal(full.id,theme+':'+key);
    assert.equal(full.index,index);
    assert.equal(tilePosition(full).sheet,theme);
    const mixed=resolvePortrait({...manager,portrait:full.id},'animals');
    assert.equal(mixed,full);
    for (const compact of [false,true]) {
      for (const size of [16,20,26,32,44]) {
        const face=scaledPortrait(mixed,size,compact);
        assert.equal(face.id,full.id);
        assert.equal(localKey(face,theme),key);
        assert.equal(tilePosition(face).sheet,close);
        assert.deepEqual(tilePosition(face,80),tilePosition(full,32));
        assert.equal(tilePosition(face).position,tilePosition(full).position);
      }
      assert.equal(tilePosition(scaledPortrait(full,116,compact)).sheet,theme);
      assert.equal(tilePosition(full,48).sheet,theme);
    }
  }
  assert.equal(getPortrait(close+':faiz'),undefined);
  assert.equal(safeTheme(close),'animals');
  const mixed={...guest,portrait:theme+':faiz'};
  const owners=menuOwners([manager,mixed],manager.id,'animals',true);
  assert.deepEqual(owners(getPortrait(theme+':faiz')),[mixed]);
  for(const other of paired) if(other!==theme) assert.deepEqual(owners(getPortrait(other+':faiz')),[]);
  assert.deepEqual(owners(getPortrait('helmets:faiz')),[]);
  assert.deepEqual(owners(getPortrait('riders:faiz')),[]);
  const view=previewOutfit({settings:{portraitTheme:'animals'},roles:[manager]},
    {theme,picks:{manager:'faiz'},compactRiders:false});
  assert.equal(tilePosition(view.roster[0].after).sheet,theme);
  assert.equal(tilePosition(view.roster[0].small).sheet,close);
});
test('小头像与半身按骑士配对，不被当前套的自选大头照或其他主题覆盖',()=>{
  for (const {key} of portraitSets.riders) {
    const role={...manager,riderPortrait:key,helmetPortrait:'kuuga',crewPortrait:'riders:'+key};
    for (const t of ['riders','crew']) {
      const face=resolvePortrait(role,t);
      assert.equal(scaledPortrait(face,32,true).id, 'helmets:'+key);
      assert.equal(scaledPortrait(face,33,true).id, 'riders:'+key);
      assert.equal(scaledPortrait(face,16,false).id, 'riders:'+key);
    }
    assert.equal(resolvePortrait(role,'helmets').id,'helmets:kuuga');
  }
  assert.equal(resolvePortrait({...manager,riderPortrait:'animals:fox'},'riders').id,'animals:fox');
  assert.equal(resolvePortrait({...manager,riderPortrait:'unknown:face'},'riders').id,'riders:faiz-blaster');
  assert.equal(defaultPortrait(guest,'crew').id,'crew:strategist');
  assert.equal(safeTheme('__proto__'),'animals');
  assert.equal(safeTheme('toString'),'animals');
});
test('搭配按职位 ID 比对，已改名、重排、缺少或新建的同事不互相覆盖',()=>{
  const s={roles:[{...guest,name:'新名称'},manager],settings:{portraitTheme:'riders',compactRiders:true}};
  const outfit={theme:'riders',compactRiders:false,picks:{manager:'animals:fox',absent:'kuuga'}};
  const v=previewOutfit(s,outfit);
  assert.equal(v.hasChanges,true);
  assert.equal(v.changes,2);
  assert.deepEqual(v.roster.map(x=>[x.role.id,x.after.id,x.small.id,x.write]),[
    [guest.id,'riders:orga','riders:orga',false],
    [manager.id,'animals:fox','animals:fox',true],
  ]);
  assert.equal(previewOutfit(s).hasChanges,false);
  assert.equal(previewOutfit(s,{...outfit,compactRiders:true,picks:{}}).hasChanges,false);
  assert.equal(previewOutfit(s,{...outfit,compactRiders:true,picks:{},theme:'crew'}).theme,'crew');
});
