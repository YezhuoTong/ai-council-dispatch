# Dispatch 中文操作指南

这是 Dispatch 的首个公开源码版本，面向 Windows x64，界面为中文。适合在本机给不同职位分配工作，查看原生执行过程、回执和产物，再决定是否采纳。当前仍处于早期阶段。写入项目之前请先备份。

## 从零开始

安装 Git 和带 npm 的 Node.js 24 及以上版本。在 PowerShell 运行以下命令，首次下载依赖和 Electron 需要网络。

~~~powershell
git clone https://github.com/YezhuoTong/ai-council-dispatch.git
cd ai-council-dispatch
npm.cmd ci
node node_modules/electron/install.js
npm.cmd run demo
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
npm.cmd start
~~~

`demo` 在临时目录用真实调度器、SQLite、MCP 子进程和文件系统复现派工。模拟的是两个模型提供方，预期通过一项测试。子任务写出文本，主任务接回并再次编辑，冻结副本仍保留原文。安装后此例可离线运行。

`start` 打开真实工作台并检测外部 CLI。首次使用空资料库时应有九个职位。桌面没有内置离线模型。若仅检查窗口启动，使用 `npm.cmd run smoke`，程序会在隔离目录启动，检查输入框与空资料库后关闭。

## 用真实账号派工

1. 在终端自行安装、登录所需官方 CLI。在「设置」检查原生 exe 路径和登录状态。Codex 使用 `codex login`，Antigravity 使用 `agy acp --login`。前者通过 app-server 接入，后者通过 ACP 接入。工具、订阅和额度均由使用者提供，真实派工可能产生费用。[版本限制和安装链接见英文说明](README.md#connect-a-provider)。
2. 点击「新任务 → 选择项目」，选独立空目录。保留只读的「项目经理」作为主职位。输入半角 @，在菜单选中「点子王」，再输入下面的请求。直接粘贴人名不会建立派工关系。
3. 发送「把合成数据 Amber 8、Azure 13、Fern 5 交给点子王，只派工一次，选出数字最大的一项并用 report_result 交回结论。不要访问文件、联网或执行命令。收到后核对并简短回复。」展开派工卡检查回执与主任务答案，期望为 Azure 13。
4. 比较方案时，在「怎么协作」选择「比方案」，指定两个只读职位。盲读后可从「方案库」引用选中段落，再核对派工材料。检查改动时请打开「任务产物」和实际文件，逐项验证后再标为通过。

## 数据和故障排查

工作台默认使用 `%LOCALAPPDATA%\AI-Council-Dispatch-OSS`。测试可在启动前运行 `. .\examples\profile.ps1`，临时指定独立资料目录。会话、附件、截图、导出、日志及文件路径可能包含敏感内容。请选择可信项目，避免给不必要的职位写权限。模型提供方可收到任务材料。

没有可用职位时先检查登录、额度和版本，重新检测。Antigravity 仅支持 1.5.26 至 1.5.30 的只读任务，写任务仅限 1.5.26。程序或资料目录不能与项目重叠。双击 `start.cmd` 会优先打开本地打包版本。源码验证、打包和已知限制请看 [README](README.md)。
