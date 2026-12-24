# AiNotes Learning workspace — DeepSeek Harness plugin

把笔记库做成 DSH 的第一等主工作区：左侧真实目录树，中间阅读/编辑 Markdown、PDF 和网页文章，右侧内嵌学习助手、笔记信息与 PDF 标注。

## 打开方式

1. 左侧导航在 **插件 / 自动化任务** 下方点击 **笔记库**。
2. 激活期间，DSH 左侧的工作区/会话列表会临时替换为笔记库的文件夹树；中间成为笔记工作区。
3. 切回 **对话 / 插件 / 自动化任务** 时，左侧恢复 DSH 原生的会话列表。

首次打开使用安装时配置的笔记库（当前是本机 `demo-notes`）。在左侧树顶部点击笔记库名称，可以切换到任意本地目录。

## 功能

- 左侧目录树：真实文件夹层级、展开/折叠、文件名搜索、新建笔记、新建文件夹、重命名、移到笔记库回收站、刷新、切换笔记库、读取网页文章
- 中间：Markdown 渲染/源码编辑，PDF 阅读/缩放/适合宽度/页码跳转/四色划线备注，网页文章阅读/保存为笔记
- 右侧：**笔记**（信息与大纲）、**标注**（当前文件与全部摘录）、**AI 助手**（连续对话）
- 选词工具条：PDF 高亮、解释、翻译、引导、自定义提问、摘录到笔记
- 内嵌 AI 助手：右侧直接发送消息，回答流式显示、可停止、可新开对话；每个笔记库有独立的 DSH Agent 会话，能调用 `learning_*` 阅读工具与 DSH 文件工具
- 摘录与笔记：选区写入任意 Markdown 笔记并自动带来源；PDF 标注数据与页面缩放保持

## 本地开发

```powershell
# 在 AiNotes 项目根目录执行
node plugins/ainotes-learning/scripts/build.mjs
node plugins/ainotes-learning/scripts/test-all.mjs
```

`client.js` 是由 `src/client/` 构建出来的 DSH Client 模块。Client 端依赖项目根目录的 `pdfjs-dist`、`react-markdown`、`remark-*`、`rehype-katex`、`katex`、`highlight.js` 和 `esbuild`；Host 端只用 Node 内置模块，读取 PDF 文本时使用 `pdfjs-dist/legacy/build/pdf.js`。

已安装到本机 DSH Desktop profile 的入口是 `include:ainotes-learning`。开发时修改源码并重新构建后，重新加载 DSH 页面（或在插件管理里重新启用本插件）以加载新的 `client.js`；当前安装 profile 通过工作区链接指向此目录。若 Client 页面在 HMR 后失去连接，刷新/重新打开 DSH 窗口即可恢复。

完整用户说明与验证边界见 [docs/DETAIL.md](docs/DETAIL.md)。
