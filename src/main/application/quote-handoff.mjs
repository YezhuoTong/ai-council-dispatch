// Only trusted, resolved quotes are candidates. Keep the receipt and caller's
// original request intact. Rewrite the outgoing agreement, never the material.
function slotName(advice) {
  return (advice.groupNumber?'第 '+advice.groupNumber+' 组 · ':'')+'方案 '+advice.slot
}

function slotLabel({advice}) {
  if(!advice)return ''
  const state=advice.selected===true?'用户已选':advice.selected===false?'未选中，仅按本次明确要求引用':'尚未保存取舍'
  return '本批盲选固定编号：'+slotName(advice)+'（'+state+'）'
}

function sourceLabel(m) {
  return '引用'+m.roleName+'的原生回执 '+m.eventId
}

export function quoteHeading(m) {
  const label=slotLabel(m)
  const guidance=m.advice?.groupNumber
    ? '。请同时保留组号和方案字母。不同组的同名方案各自独立，按随附顺序和下方原文核对。\n'
    : '。请以此编号和下方原文为准，沿用同一编号，不按历史汇总或派工次序重新配对。\n'
  return (label?label+guidance:'')+
    sourceLabel(m)+'（以下为逐字原文）：\n'
}

// Match literal copies, including folded lines. Never treat a quote as a
// regular expression. Preserve short words in unrelated prose and file names.
export function quoteReferences(materials=[],{wholeOnly=false}={}) {
  const copies=new Map()
  for(const [i,m] of materials.entries()) {
    if(m.kind!=='quote')continue
    const pointer='【见派工材料第'+(i+1)+'项】'
    const body=m.text.trim().replace(/\r\n?/g,'\n')
    const parts=[body,body.replace(/\n/g,'\\n'),body.replace(/\s+/g,' ')]
    if(!wholeOnly)parts.push(quoteHeading(m).trim(),slotLabel(m),sourceLabel(m),m.eventId,m.advice?.receiptId)
    if(m.advice?.groupNumber && !wholeOnly) {
      // The manager may also repeat a prior single-group header. Shared
      // labels, like shared titles, must not point at just one of the groups.
      const single={...m,advice:{...m.advice,groupNumber:undefined}}
      parts.push(slotName(m.advice),slotLabel(single),quoteHeading(single).trim())
    }
    // The title and body are often pasted into different agreement fields.
    if(m.advice && !wholeOnly)parts.push(...body.split('\n').map(s=>s.trim()).filter(s=>s.length>=4))
    for(const part of parts) {
      if(!part)continue
      const prior=copies.get(part)
      copies.set(part,prior && prior!==pointer?'【见派工材料】':pointer)
    }
  }
  if(!copies.size)return text=>text
  return text=>{
    const value=text.replace(/\r\n?/g,'\n')
    const ranges=new Map()
    for(const [part,pointer] of copies) {
      for(let pos=value.indexOf(part);pos!==-1;pos=value.indexOf(part,pos+part.length)) {
        const end=pos+part.length
        // A short selection like "价格" may also be part of "价格排序".
        if(part.length<6 && ((pos && !/[\s：“「『"'《]/.test(value[pos-1])) ||
            (end<value.length && !/[\s。；”」』"'》]/.test(value[end]))))continue
        if(!ranges.has(pos) || ranges.get(pos).end<end)ranges.set(pos,{end,pointer})
      }
    }
    if(!ranges.size)return text
    // Work on original offsets so replacements cannot become new matches.
    let offset=0,result=''
    for(const [pos,{end,pointer}] of [...ranges].sort(([a],[b])=>a-b)) {
      if(pos<offset)continue
      result+=value.slice(offset,pos)+pointer
      offset=end
    }
    return result+value.slice(offset)
  }
}

export function quoteFreeAgreement(spec,materials) {
  const reference=quoteReferences(materials)
  return {...spec,task:reference(spec.task),expected_deliverable:reference(spec.expected_deliverable),
    done_when:reference(spec.done_when)}
}
