import { createHash } from 'node:crypto'
import { feedbackInstructions } from './feedback-materials.mjs'

// Match each distinct text against the entire outgoing prompt independently.
// One quote may contain another or have the same text as a different receipt.
function occurrences(input,text) {
  if(!text)return 0
  let count=0
  for(let i=input.indexOf(text);i!==-1;i=input.indexOf(text,i+text.length))count++
  return count
}

// Only hashes and counts belong in the completed turn, never prompt contents
// or image bytes. This records the runtime input, not a claim that it was read.
export function materialAudit(task,prompt,images=[]) {
  const texts=new Map()
  const items=task.spec.materials.map(m=>{
    const {kind}=m
    if(kind==='capture') {
      const {captureId:id,sha256}=m
      const count=images.filter(image=>image.captureId===id && image.sha256===sha256).length
      return {kind,id,occurrences:count,sha256}
    }
    const id=kind==='quote'?m.eventId:m.runId
    const text=kind==='quote'?m.text:m.summary
    if(!texts.has(text))texts.set(text,{
      occurrences:occurrences(prompt,text),
      sha256:createHash('sha256').update(text,'utf8').digest('hex'),
    })
    return {kind,id,...texts.get(text)}
  })
  return {v:1,items,blockCount:occurrences(prompt,feedbackInstructions(task,true)),imageCount:images.length}
}
