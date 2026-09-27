export function agentUiTurn(input) {
  if(JSON.stringify(input.messages).includes('Agent 新能力验收')){
    const calls=input.messages.flatMap(m=>m.tool_calls||[]),n=calls.length;
    const steps=[
      ['ask_user',{title:'这次验收先关注哪一项？选择后会创建真实文件与可交互预览。',options:['执行详情与文件变更','项目预览与页面检查']}],
      ['workspace_exec',{command:'echo 准备项目目录; sleep 1; echo 工作空间已就绪'}],
      ['write_file',{path:'environment/index.html',content:'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Zelos 项目预览</title><style>body{margin:0;background:#f6f8f4;color:#263127;font-family:system-ui;padding:clamp(24px,6vw,80px)}h1{font-size:clamp(26px,4vw,48px)}button{border:0;border-radius:12px;padding:14px 22px;background:#618e54;color:white;font-size:15px}p{line-height:1.8;color:#61715d}.eyebrow{letter-spacing:3px;font-size:12px;color:#759e65}</style></head><body><div class="eyebrow">ZELOS WORKSPACE</div><h1>从想法，到可以使用的成果</h1><p id="module-proof">正在加载页面脚本…</p><button id="counter">点击验证交互 · 0</button><script type="module" src="./app.js"></script></body></html>'}],
      ['write_file',{path:'environment/part.js',content:'export const message = "模块已加载，项目文件、执行过程和预览都是真实运行的。";'}],
      ['write_file',{path:'environment/app.js',content:'import {message} from "./part.js";document.getElementById("module-proof").textContent=message;let count=0;document.getElementById("counter").onclick=event=>event.target.textContent="点击验证交互 · "+(++count);'}],
      ['write_file',{path:'修改记录.md',content:'# 执行记录\n\n预算：12000 元\n状态：待检查'}],
      ['write_file',{path:'修改记录.md',content:'# 执行记录\n\n预算：12800 元\n状态：已回读核对'}],
      ['start_preview',{command:'python3 -m http.server 4173 --bind 127.0.0.1',port:4173}],
      ['inspect_preview',{}],
      ['finish_task',{outcome:'completed',summary:'持续工作空间、文件变更和桌面/手机预览检查已完成。',checks:[{label:'实际预览',passed:true,evidence:'Chromium 实际打开页面，桌面和手机无横向溢出与脚本异常。'}]}]
    ];
    const step=steps[n];return step?{role:'assistant',tool_calls:[{index:0,id:'features_'+n,type:'function',function:{name:step[0],arguments:JSON.stringify(step[1])}}]}:{role:'assistant',content:'执行已完成。可以展开工具查看输入、日志与文件变更，也可以打开项目预览并点击按钮验证交互。\n\n> 当前使用本地验收模型，工具由真实 Pi SDK 与 Docker 执行。'};
  }
  if(!JSON.stringify(input.messages).includes('Agent 执行验收')) return null;
  const calls=input.messages.flatMap(m=>m.tool_calls || []), n=calls.length;
  const steps=[{id:'read',title:'检查工作空间与现有资料',status:'running'},{id:'write',title:'整理项目交付报告',status:'pending'},{id:'verify',title:'回读成果并核对交付内容',status:'pending'}];
  const complete=steps.map(s=>({...s,status:'completed',evidence: s.id==='read'?'已通过 list_files 检查当前工作空间':s.id==='write'?'交付报告.md 已写入并持久保存':'read_file 返回完整报告，项目和金额一致'}));
  const plan=[['update_plan',{steps}],['list_files',{}],['update_plan',{steps:steps.map((s,i)=>({...s,status:i===0?'completed':i===1?'running':'pending',...(i===0?{evidence:'工作空间检查完成'}:{})}))}],['write_file',{path:'交付报告.md',content:'# 项目交付报告\n\n本期预算 12800 元。\n\n- 已完成工作空间检查\n- 项目报告已整理\n- 交付前回读验证\n\n本记录来自本地协议验收模型，工具和存储通过真实 Pi SDK 执行。'}],['update_plan',{steps:complete.map((s,i)=>({...s,status:i===2?'running':'completed'}))}],['read_file',{path:'交付报告.md'}],['update_plan',{steps:complete}],['finish_task',{outcome:'completed',summary:'项目交付报告已生成并回读核验，可在下方预览或下载。',checks:[{label:'文件回读',passed:true,evidence:'read_file 成功读取交付报告.md，包含预算 12800 元和全部交付项目。'}]}]];
  const step=plan[n]; return step ? {role:'assistant',tool_calls:[{index:0,id:'agent_ui_'+n,type:'function',function:{name:step[0],arguments:JSON.stringify(step[1])}}]} : {role:'assistant',content:'### 项目报告已准备好\n\n已保存 **交付报告.md**，并回读核对了预算 **12,800 元**与交付内容。\n\n| 检查项目 | 结果 |\n| --- | --- |\n| 项目预算 | 12,800 元，与原始记录一致 |\n| 成果文件 | Markdown，可继续编辑 |\n| 内容核验 | 已回读检查 |\n\n你可以预览、下载，或继续补充修改要求。\n\n```json\n{\n  "document": "交付报告.md",\n  "budget": 12800,\n  "verified": true\n}\n```\n\n> 当前为本地验收模型；文件与工具由真实 Pi SDK 执行。'};
}
