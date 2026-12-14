import React, { useEffect, useState } from 'react';
import { Icon, Modal } from './elements';
import { type Role, api, displayRuntime } from './model';
import { serializeMaterials, useMaterialDraft } from './materials';
import { sameMaterial, type VerifiedMaterial } from './decision-mix';
import './material-inspector.css';

type Props = {primary?:Role;peers:Role[];text:string;disabled:boolean};
function itemName(item: VerifiedMaterial) {
  if (item.kind === 'check') return '预览复验 · ' + item.name;
  if (item.kind === 'capture') return '页面框选 · ' + item.width + ' × ' + item.height;
  const {advice} = item;
  const label = advice ? (advice.groupNumber ? '第 ' + advice.groupNumber + ' 组 · ' : '') +
    '方案 ' + advice.slot + (advice.selected ? ' · 已选' : advice.selected === false ? ' · 未选' : ' · 未盲选') + ' · ' : '';
  return label + item.roleName + '的回执';
}

function Inspection({primary,peers,text,close}:Props & {close:()=>void}) {
  const draft = useMaterialDraft();
  const [base] = useState(draft.items), [order,setOrder] = useState(()=>base.map((_,i)=>i));
  const [items,setItems] = useState<VerifiedMaterial[]>([]), [error,setError] = useState('');
  useEffect(()=>{
    let current = true;
    api('materials.inspect',{conversationId:draft.conversationId,materials:serializeMaterials(base)}).then((verified:VerifiedMaterial[])=>{
      if (!current) return;
      if (verified.length !== base.length) throw Error('有重复材料，请移除重复引用后重新核对。');
      if (base.some((m,i)=>!sameMaterial(m,verified[i]))) throw Error('草稿来源与原始记录不一致，请移除对应材料再添加。');
      setItems(verified);
    }).catch(e=>{ if(current) setError(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/,'')); });
    return ()=>{current=false;};
  },[draft.conversationId,base]);
  function move(i:number,by:number) {
    const next = [...order];
    [next[i],next[i+by]] = [next[i+by],next[i]];
    setOrder(next);
  }
  const changed=order.some((v,i)=>v!==i);
  const mismatch=draft.items!==base;
  const quotes=items.filter(m=>m.kind==='quote');
  const repeated=quotes.some(m=>m.kind==='quote' && text.includes(m.text));
  const other=quotes.some(m=>m.advice && !m.advice.selected);
  const shared=new Set(quotes.map(m=>m.kind==='quote' && m.text)).size < quotes.length;
  const recipients=[...(primary ? [primary] : []),...peers];
  const noImage=items.some(m=>m.kind==='capture') ? recipients.filter(r=>r.runtime!=='codex') : [];
  function apply() {
    if (changed && !draft.reorder(base,order)) return setError('草稿发生变化，请重新核对。');
    close();
  }
  return <Modal title="核对派工材料" close={close} wide>
    <div className="materialProof">
      <div className="proofPeople">
        {recipients.map((r,i)=><span key={r.id}>{i ? '协作者' : '主职位'} · {r.name} <small>{displayRuntime(r.runtime)}</small></span>)}
        <p>主职位和实际接到派工的协作者会拿到下方材料。正文与项目文件另计。</p>
        {!!noImage.length && <p className="proofCaution">{noImage.map(r=>r.name).join('、')}只接收截图地址和留言。</p>}
        {repeated && <p className="proofCaution">正文里也有完整引用。可以删去正文中的副本，只保留材料。</p>}
        {shared && <p className="proofCaution">不同来源有完全相同的原文。请按组号和职位核对。</p>}
        {other && <p className="proofCaution">有未选或尚未盲选的方案。若不想带上，请回草稿移除。</p>}
      </div>
      {(mismatch || error) ? <p role="alert">{mismatch?'草稿已经变化，请关闭后重新核对。':error}</p> :
        !items.length ? <p role="status">正在核对本机原始记录…</p> :
          <ol>{order.map((key,i)=>{
            const m=items[key];
            return <li key={key}>
              <div><b>{i+1}. {itemName(m)}</b>
                {order.length > 1 && ([-1,1] as const).map(by=><button key={by} className="ib"
                  aria-label={(by<0?'上移':'下移')+'材料 '+(i+1)} disabled={i+by<0 || i+by>=order.length}
                  onClick={()=>move(i,by)}><Icon name={by<0?'up':'down'} size={15}/></button>)}
              </div>
              <pre>{m.kind==='quote'?m.text:m.kind==='check'?m.summary:[m.url,m.note].filter(Boolean).join('\n')}</pre>
            </li>;
          })}</ol>}
      <footer>
        <span>{items.length>0 && !error && !mismatch ? '已核对 '+items.length+' 项来源' : '草稿保留原样'}</span>
        {changed && <button className="light" onClick={close}>放弃调整</button>}
        <button className="primary" onClick={apply} disabled={changed && (mismatch || !!error)}>
          {changed?'保存顺序':'回到草稿'}
        </button>
      </footer>
    </div>
  </Modal>;
}

export function MaterialInspector(props:Props) {
  const [open,setOpen]=useState(false);
  const {items}=useMaterialDraft();
  return <div className="proofButton">
    <button disabled={props.disabled} onClick={()=>setOpen(true)} aria-label="核对派工材料" aria-haspopup="dialog">
      <Icon name="shield" size={14}/>核对派工材料 · {items.length} 项<Icon name="arrow" size={13}/>
    </button>
    {open && <Inspection {...props} close={()=>setOpen(false)}/>}
  </div>;
}
