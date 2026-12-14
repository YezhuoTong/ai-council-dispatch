'use strict'

const text = {type:'string',minLength:1}
const strings = {type:'array',items:text,maxItems:32}
function tool(name,description,properties,optional=[]) {
  return {name,description,inputSchema:{type:'object',properties,required:Object.keys(properties).filter(key=>!optional.includes(key)),additionalProperties:false}}
}
const tools = [
  tool('list_project_files','可委派的职位在当前项目内查找可交接的文件。按需传短查询，返回有限个相对路径。',{query:{type:'string',maxLength:180}},['query']),
  tool('delegate_task','向授权职位派发一个有验收条件的任务。用 input_refs 指定已核实相关的项目文件。平台会补充附件并自动传递已引用的原文。只写执行要求、交付物和验收条件，不在参数中转写引用。返回编号后结束当前轮。',{
    to_role_id:text,task:text,input_refs:strings,expected_deliverable:text,done_when:text,idempotency_key:text
  },['input_refs']),
  tool('get_task_result','读取自己或直接子任务的当前状态和已有结果。无需轮询。',{task_id:text}),
  tool('report_result','登记当前任务的候选回执。产物必须是项目内已存在的文件。结束此轮后平台才会交付。',{
    task_id:text,summary:text,artifact_refs:strings,checks:strings,unresolved:strings
  })
]
module.exports = tools
