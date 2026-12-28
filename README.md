# AiNotes

本地优先的 Markdown 笔记本，交互参考 Typora：**默认所见即所得，随时可切源码**。
所有笔记都是磁盘上普通的 `.md` 文件，不锁进数据库，随时能用 Typora / Obsidian / VS Code 打开。

## 已经实现（v0.5.6）

**编辑**

- Typora 式混合渲染：标题、加粗、斜体、删除线、行内代码、链接、引用、列表、任务清单、代码块、分割线、图片、表格都会就地排版
- 光标进入某一行时，该行的 Markdown 记号（`#`、`**`、`` ` ``、`>`）自动露出，方便精确修改
- 源码模式：`Ctrl + /` 切换，带行号与语法配色，改嵌套结构、复杂表格更稳
- 表格渲染成真正的 HTML 表格（表头、对齐、边框）：**v0.5.4 起 Typora 式常驻渲染 + 单元格就地编辑**——光标进入表格不再退回 `|` 源码；**v0.5.6 起编辑态与渲染态完全一致**：单元格常驻可编辑（渲染后的加粗 / 代码 / 公式 / 链接原样保留），点击只是多出一个文本光标，没有焦点外框、不改字体 / 底色 / 边框；渲染态下可直接用鼠标拖选单元格文字（含跨单元格）并 `Ctrl+C` 复制，选着文字直接打字即替换；公式 / 行内代码按整体处理（光标不落进 KaTeX / `<code>` 内部，点到公式光标落在其后）；输入时只重写对应单行源码（保留 CodeMirror 撤销栈与自动保存），支持 Tab / Shift+Tab 前后跳格（末尾 Tab 自动加一行）、Enter 下一行（末行自动新建）、Esc 退出
- **表格右键菜单（v0.5.4）**：在任意单元格上右键可「在上方 / 下方插入行」「删除当前行」（表头禁删）、「在左侧 / 右侧插入列」「删除当前列」（仅剩 1 列禁删）、设置列对齐（默认 / 左 / 居中 / 右）、复制表格 Markdown、删除整个表格
- **表格公式与转义（v0.5.4）**：单元格内支持块级 `$$...$$` 与行内 `$...$` 的 KaTeX 渲染（行内代码 `` `...` `` 中的 `$` 不误判），`\|` 转义竖线正常切分与还原，单元格内的 Markdown 链接可直接点击跳转
- **表格观感优化（v0.5.5 / v0.5.6）**：数据行采用隔行斑马纹（白色与透明度很高的浅灰交替，6 套主题各有配套的 `--table-zebra` 淡色），表头列名加粗，整体观感对齐 Typora；v0.5.6 进一步去掉编辑态的焦点外框与所有样式差异，编辑态即渲染态（见上条）
- **Mermaid 图表（v0.5.5 / v0.5.6）**：` ```mermaid ` 围栏代码块（含 `gantt`、`kanban`、`flowchart`、`sequenceDiagram`、`classDiagram`、`stateDiagram`、`pie`、`erDiagram` 等 Mermaid 11 全部图型，支持围栏内的 YAML frontmatter 配置与 kanban 的 `@{ ticket: …, priority: …, assigned: … }` 注解）在光标不进入时整块就地渲染成 SVG 图表；点击图表即回到源码编辑，同时**源码下方挂一份随输入实时更新的预览**（防抖 300ms），移出光标恢复图表；图表配色跟随当前主题（切换主题自动重绘），渲染失败时显示错误原因与源码；AI 回复里的 Mermaid 代码块同样渲染。Mermaid 通过动态 `import()` 懒加载，不拖慢启动。**v0.5.6 修复甘特图过小**：甘特图改为按容器实测宽度排版（`ResizeObserver` 跟随窗口 / 侧栏宽度变化重排），viewBox 与显示宽度一致、不再整体缩小，任务条与字号同步放大（`barHeight 26` / `fontSize 14` / `sectionFontSize 14`）；横轴刻度字号提到 12px 并自动隐藏互相重叠的日期标签
- **普通 Markdown 链接点击跳转（v0.5.4）**：`[文字](地址)` 在渲染态**单击即可跳转**，光标进入该行露出源码时可 **Ctrl/Cmd + 点击**；支持当前文件标题锚点 `#标题`、相对路径另一个笔记 `xxx.md` / `sub/笔记.md`（含中文名、URL 编码、省略 `.md` 后缀、库内同名相对路径兜底）以及跨文件带锚点 `xxx.md#标题`（自动定位到目标标题行）；找不到目标文件时仅提示、不自动新建；双链 `[[...]]` 与 `#标签` 仍保持 Ctrl+点击
- 代码块按语言语法高亮（highlight.js）：**v0.5.3 起默认「素白」主题对齐 VS Code Light+ 的亮色配色**——关键字蓝 `#0000ff`、控制流紫 `#af00db`、类名/类型青 `#267f99`、函数名棕黄 `#795e26`、字符串红棕 `#a31515`、注释绿 `#008000`、数字/常量翠绿 `#098658`、变量深蓝 `#001080`；其他主题也各有配套的亮色代码配色
  支持 Python / Bash / JS / TS / C / C++ / Java / Go / Rust / SQL / JSON / YAML / Markdown / HTML / CSS 等 36 种常用语言（另加自定义的 `gdscript`、`tscn` 共 38 种）及 `py`、`sh`、`js`、`yml`、`c++` 等别名，纯文本与未标注语言的代码块保持原样
- **Godot 引擎文件阅读与高亮（v0.5.3）**：`.gd`（GDScript）与 `.tscn`（Godot 场景文本 / `.tres` 资源）可直接在应用内打开阅读并编辑，内置自定义的 GDScript 与 Godot 场景语法规则（`extends` / `class_name` / `@export` / `func` / 类型标注 / `#` 注释；`[gd_scene]` / `[ext_resource]` / `[sub_resource]` / `[node]` 段头、`key = value` 属性、`Vector2` / `Color` / `ExtResource` 等内建类型、`;` 注释）；`.godot`、`.import` 按 INI 处理，`.gdshader` 按 GDScript 近似高亮；状态栏标签显示 `GD · GDScript` / `TSCN · Godot 场景`
- **列表层级符号（v0.5.3）**：无序列表按嵌套层级像 Typora 一样区分符号与颜色——一级实心圆点 `•`、二级空心圆 `◦`、三级方块 `▪`，四级起循环；有序列表的数字同样按层级换色（一级强调色、二级青绿、三级橙），AI 回复里的列表也按 `disc / circle / square` 区分
- **多主题切换（v0.5.3）**：内置 6 套**浅色**主题（素白、暖纸、护眼绿、天青、樱粉、青灰，不含深色主题），从顶部菜单「视图 → 主题」单选、标题栏最右侧的调色板按钮（打开主题卡片弹窗）都能切换；主题即时生效并写入 `config.json` 的 `theme` 字段，下次启动恢复；每个主题都自带配套的 `--hl-*` 代码高亮配色与 `--list-l*` 列表配色
- AI 回复里的代码块同样着色
- 任务清单的复选框可以直接点击勾选
- 图片按相对路径解析并内联显示（走自定义协议，不依赖 `file://`）
- frontmatter 折叠成一行属性摘要，点一下露出原始 YAML
- 自动保存：停止输入约 0.8 秒写入磁盘，状态栏有明确回显
- **阅读宽度自适应（v0.5.2）**：Markdown 正文阅读栏宽度从固定 780px 改为随编辑区宽度自适应（默认占编辑区 92%，左右各留约 4% 留白），34 英寸等大屏 / 全屏时能铺开显示，窄窗口下自动收紧；源码模式与所见即所得模式一致
- **关闭窗口常驻托盘（v0.5.2）**：点击关闭按钮只隐藏到右下角系统托盘，不退出应用；单击托盘图标（或托盘菜单「打开 AiNotes」）即可重新打开，再次从桌面 / 开始菜单启动也会唤起已有窗口；托盘菜单「退出 AiNotes」或顶部菜单「文件 → 退出」才真正退出。渲染进程若意外崩溃会自动重新加载，并把崩溃记录写到 `userData/crash.log`
- 行内快捷格式：`Ctrl + B` / `Ctrl + I` / `Ctrl + K` / `` Ctrl + ` ``

**公式（KaTeX，v0.3 新增）**

- 块级 `$$ … $$` 居中排版，整块就地渲染；光标点到公式上就露出 TeX 源码，**源码下方同步显示随输入实时更新的预览**，移开恢复渲染
- 支持 `$$…$$` 多行、`$…$` 单行块公式，以及 `\begin{aligned}`、`\frac`、`\sum`、上下标等常用宏
- 行内 `$ … $` 同样渲染，光标在公式内部时才露出源码，敲完闭合 `$` 立刻渲染（不用移出整行），并沿用 Typora 的判定规则：`$ x$`、`$x $`、`$5 到 $10` 这类（空格开合、被数字夹住）不误判为公式
- 在单独一行输入 `$$` 后回车会自动补出闭合行，直接进入源码 + 实时预览
- 代码块、行内代码、frontmatter 里的 `$` 一律不碰
- 公式写错不会崩：显示成带红色背景的原始源码，改对就恢复
- AI 回复里的 `$…$` / `$$…$$` 也按同样规则渲染（remark-math + rehype-katex）

**内联 HTML（v0.3 新增）**

- Markdown 正文里可以直接写 HTML，按 Typora 的方式就地渲染，不再显示成一堆尖括号
- 块级：`<div>`、`<center>`、`<details>/<summary>`（折叠块，含空行也能正确配对）、`<table>`、`<img>`、`<video>`、`<audio>`、`<hr>` 等
- 行内：`<u>`、`<mark>`、`<sub>`/`<sup>`、`<kbd>`、`<font color>`、`<span>`、`<br>`、`<a>`、`<b>`/`<strong>`/`<i>`/`<em>`/`<s>`/`<del>`、`<abbr>`、`<q>`
- `<img>` 走图片同一条相对路径解析（`assets/demo.svg` 这类直接显示），支持 `width` / `height`
- 统一过白名单清洗：`script` / `style` / `iframe` 等整段丢弃，所有 `on*` 属性、`javascript:` 链接、`position` / `url()` 样式全部去掉；`<a href>` 只放行 `http(s)` / `mailto`，点击走系统浏览器
- 交互元素（链接、折叠标题、音视频）正常响应点击；其它 HTML 块点一下露出源码，方便改属性

**PDF 阅读、批注与 AI 伴读（v0.3 新增 / 迭代）**

- 文件树里直接显示并打开 `.pdf`（带 `PDF` 角标），走本地 PDF.js 渲染，不联网
- 整页渲染 + 文本层：可选中、可复制，页面按 `devicePixelRatio` 出图，滚动到附近才渲染，离开视野就释放 canvas
- 工具栏：上一页 / 下一页、页码输入跳转、缩放（缩小 / 百分比 / 放大）、适合宽度、面板开关、PDF 写入状态
- 划线：选中一段文字，浮出四色（黄 / 绿 / 蓝 / 粉）工具条，点颜色即成高亮；高亮用 CSS Custom Highlight 画在文本层上
- 点击已有高亮弹出小卡片：看原句、换颜色、写备注、删除划线
- **划线 / 笔记真正写入 PDF 文件**：用 `pdf-lib` 把每条划线写成标准 `Highlight` 注解（`QuadPoints` + 颜色 + 不透明度），有文字笔记时再补一个页边的 `Text` 便签注解，`Contents` 存笔记原文（UTF-16，支持中文）。用 Acrobat、Edge、WPS、Foxit 或别的 PDF 阅读器打开同一份 PDF 都能看到高亮和批注；每次保存先清掉上次由 AiNotes 写入的注解（`/NM` 以 `ainotes:` 开头）再重写，不重复叠加，也不动其它工具写的注解
- 批注同时保留在 `‹笔记库›/.ainotes/pdf/<hash>.json` 侧车文件里作为编辑数据源（输入停顿 250ms 落盘），PDF 写入做 900ms 防抖并在工具栏显示「写入 PDF… / 已写入 PDF / 失败」；第一次写入前会把原 PDF 备份到 `.ainotes/pdf/backups/<hash>.pdf`（只备份一次）
- 老版本只存了字符偏移、没有坐标的批注，打开时会自动用 PDF 文本项 / 页面文本层补算位置后再写入 PDF，不需要重新划线
- 右侧面板分三个页签，宽度可拖拉（280–760px，记进配置）：
  - **划线**：按页列出全部划线，每条可继续编辑备注、单条删除，点条目跳到对应位置并闪一下；「导出为笔记」生成 `‹PDF名›.读书笔记.md`
  - **笔记**：默认绑定同目录同名的 `‹PDF名›.md`。没有就点「创建笔记」生成带 PDF 链接的模板；有就直接在右侧用完整 Markdown 编辑器（实时渲染、公式、图片粘贴、右键菜单与主编辑器一致）边看边记，800ms 自动保存，也能一键「主编辑器打开」
  - **笔记切换**：笔记页签顶部「切换笔记」可搜索并打开笔记库里的**任意其他 Markdown 笔记**（复用同一个编辑器，自动保存写回原文件，标题旁标「其他笔记」）；打开其他笔记时下方出现「回到同名笔记」与「合并到同名笔记」——合并会把当前笔记内容以 `> 合并自 xxx.md` 引用块追加到同名笔记末尾（同名笔记不存在时先按模板创建），方便把多篇笔记统一到一篇 PDF 笔记里
  - **AI**：选中 PDF 文字后可直接点浮动工具条或面板里的 **解释 / 翻译 / 引导**，也能直接提问（会带上当前页原文与选中片段）：
    - 解释：讲清这段在说什么、关键概念、符号与公式（KaTeX 渲染）
    - 翻译：中英互译，保留公式、引用编号与术语标注
    - 引导：参考 DeepTutor 的引导式学习，用苏格拉底式提问一步步带你自己读懂，不直接给答案；追问会保持引导模式
    - 流式输出、可停止、可复制回复；模型与 API Key 沿用 AI 设置（面板右上角显示当前模型并可打开设置）

**页面缩放（v0.4.1 新增）**

- 代码 / 纯文本页（`.py`、`.js`、`.json`、`.txt` 等）顶部有缩放工具条：`−` / 当前百分比 / `+` / `重置`，档位 50% – 300%（按 50/67/75/80/90/100/110/125/150/175/200/250/300 步进，超出档位按 ×1.1 / ÷1.1）；代码页只缩放字号（基准 13.5px，实际字号限制在 9–48px），不提供「适合宽度」
- HTML 预览页顶部工具条为 `−` / 当前百分比 / `+` / `适合宽度` / `重置`：**「适合宽度」按页面内容自然宽度计算倍率，让内容宽度正好对齐中间显示区（类似 PDF，内容窄时会放大、宽时会缩小）**，并用提示条回显「已放大到 / 已缩放到 xx% 以适合宽度」；「重置」回到 100%
- HTML 缩放作用在页面内容本身（helper 设置 `documentElement` 的 CSS zoom），iframe 始终铺满容器，所以放大时显示高度不会变小、底部不会出现上移的空白，滚动条在页面内部
- 鼠标在代码区或 HTML 预览区按住 `Ctrl` 滚轮即可放大 / 缩小；图片预览同样支持 `Ctrl` 滚轮缩放
- 缩放倍率记进配置（`codeZoom` / `htmlZoom`），下次打开保持

**AI 文件助手（Agent，v0.4 新增）**

- 所有能打开的文件统一使用**同一个 AI 面板**（Markdown 右侧「AI」页签，其他文件右侧「AI 助手」）：选中内容后可以 **解释 / 翻译 / 引导** 或直接提问，也能让 AI **读文件、改文件、建文件、删文件**；Markdown 额外提供 **润色 / 缩写 / 扩写 / 续写** 四个写作动作（同样通过 `edit_file` 改文件并需审批）
- 面板里是真正的 Agent 循环（function calling）：模型决定调用哪个工具 → 主进程执行 → 结果回喂模型 → 再决定下一步，最多 12 轮；回复流式输出，工具调用显示为可展开的卡片（工具名、参数摘要、状态、输出）
- 内置 9 个工具，全部被限制在当前笔记库内（`..` 越界、库外绝对路径、`.ainotes` 隐藏目录一律拒绝）：只读类 `list_files` / `read_file` / `search_text` / `open_file`（自动执行）；写类 `write_file` / `edit_file` / `create_folder` / `rename_path` / `delete_path`（删除走系统回收站）
- **写操作默认需要审批**：卡片上出现「允许 / 拒绝」，允许才落盘；拒绝会把「用户拒绝了该操作」回给模型，不会重试。勾选「自动允许写操作」后写操作直接执行（仅本次面板状态，不持久化）
- 改到当前打开的文件时，编辑器内容、保存状态、HTML / 图片预览会同步刷新，文件树与全库索引也同步更新；`open_file` 会直接切换打开对应文件并提示
- 提问时会附带当前文件路径与类型，文本类文件最多 8000 字符的节选（围绕选区 / 光标附近截取），选中的内容单独列出；快捷指令 chips：解释 / 翻译 / 引导（所有文件）+ 润色 / 缩写 / 扩写 / 续写（仅 Markdown）
- 写操作前会等当前文件自动保存落盘（`beforeRun`），避免编辑器里的旧内容覆盖 AI 的修改
- 对话历史**落盘保存**：每次发送 / 回答结束后把消息写入 `userData/sessions.json`，同一文件再次打开会自动挂载它最近一次会话；发给模型的上下文取最近 16 条（Agent 实际带最近 10 条、PDF 带最近 8 条）
- 输入框：**Enter 发送，Ctrl+Enter 换行**（Shift+Enter 也保留换行）；底部左侧是快捷键提示，右侧是当前模型标签（带服务商图标，如 DeepSeek 鲸鱼，点击打开 AI 设置）和发送按钮；每条消息的角色头用图标代替文字（用户人形图标 / 当前模型图标），非提问类动作仍带一个小标签（如「解释」）
- 想跨文档总结时可以直接在对话里说（例如「总结 notes/ 下所有文档」）：Agent 会用 `list_files` / `search_text` / `read_file` 按需读取多个文件，而不是把整库内容塞进上下文
- **模型参数（AI 设置）**：除温度外新增 `top_p`、`max_tokens`、`presence_penalty`、`frequency_penalty`、`stop` 五项，每项都标了默认值与参考建议，可一键「恢复默认」；参数统一作用于对话、PDF 助手与文件助手，保存在 `config.json` 的 `ai.options` 里（旧版 `ai.temperature` 自动兼容）。默认值不额外发送（如 `top_p=1`、`max_tokens=0` 不发），避免个别服务不认这些字段
- **Token 用量**：每次请求结束后，消息底部显示「输入 · 输出 · 共 tokens」徽标，点击展开明细卡片（总 token 用量、未缓存输入、缓存读取、缓存写入、推理 token、缓存命中率、模型用时、首字延迟 TTFT、生成速度 TPS）；面板顶部显示会话累计（`Σ … tokens`，点击可看汇总）；Agent 多步工具循环会把每步用量累加。请求自动带 `stream_options.include_usage`，服务不返回 usage 时不显示徽标

**Agent 引擎切换：内置 Agent / DeepSeek Harness（dsh）**

- AI 设置页顶部新增「Agent 引擎（文件助手）」两个选项：**内置 Agent**（默认，轻量，就是上面那套 9 个工具的循环）与 **DeepSeek Harness（dsh）**（增强，内置 `@deepseek-ai/dsh@0.3.0-rc.3` 运行时，走它的 `--profile sdk` 标准协议，随应用一起放在 `vendor/` 里，免安装）；选择记进 `config.json` 的 `agentEngine`
- dsh 引擎下文件助手的能力：**联网搜索**（`web_search` / `web_fetch`，回答会带来源链接）、**看图**（`read_image`，读取笔记库里插入的图片）、**待办计划**（`todo_write`，多步任务先列计划再执行）、`glob` / `grep` / `read` / `write` / `edit` / `apply_patch` 文件操作、`present` 交付文件、`skill` 加载技能；AI 面板工具栏会出现「dsh 引擎」小标签，空状态也换成 dsh 能力说明
- **联网搜索本地化（v0.5.1）**：dsh 自带的 `web_search` 依赖 DeepSeek 服务端的原生搜索，第三方网关通常不支持。现在主进程内置一个只监听 `127.0.0.1` 的轻量搜索服务（`electron/localSearch.js`，随应用运行、不是独立常驻进程），按 dsh 的 Messages 协议接住 `web_search` 请求，实际去抓 Bing 的 RSS / HTML 搜索结果（DuckDuckGo lite 兜底），返回标题、链接与摘要；默认启用，AI 设置里可切回「DeepSeek 服务端搜索」（官方接口适用）
- **对话粘贴图片（v0.5.1）**：文件助手输入框支持直接 `Ctrl+V` 粘贴剪贴板里的截图 / 图片（PNG / JPEG / WebP / GIF，最多 4 张、单张 ≤ 8 MB），输入框上方显示缩略图可移除，发送后图片随消息一起传给模型（dsh 走 SDK 的 `image` 内容块，内置引擎走 OpenAI 兼容的 `image_url` data URL）；只发图片不写文字也可以发送。图片保存在 `userData/agent-uploads/`，会话只记路径与元信息，消息气泡里显示缩略图（点击用系统程序打开）
- **自定义模型看图（v0.5.1）**：dsh 自带模型目录只认官方模型名，第三方网关的自定义模型名会被当成纯文本模型、图片被替换成 `[image omitted ...]`。主进程每次启动 dsh 前会在 `userData/dsh-home/model.patch.yml` 里动态把当前模型名声明为支持 `text + image`，作为第二个 `--patch` 传给 dsh
- **权限与审批**：默认预设是 `readonly-ask`（只读沙箱 + 升级时询问）。AI 想写 / 改 / 删文件时会先被沙箱拒绝（工具卡片显示「只读模式已拦截，下一步会请求你确认」），随后它带 `sandbox_permissions` 重试，主进程弹出审批卡片（「请求写入笔记库：…」），点「允许」才真正落盘，点「拒绝」会告诉它被拒且不会重试；勾选「自动允许写操作」时本次会话切到 `workspace-write` 预设，写操作直接执行不再询问
- 工具卡片与内置引擎完全一致（名称、参数摘要、状态、输出），审批卡片也复用同一套 UI；Token 用量按 dsh 返回的 `inputTokens / outputTokens / cacheReadTokens / cacheWriteTokens / reasoningTokens` 折算成同一套 `usage` 口径，会话累计照常显示
- 会话：AiNotes 的会话 id 直接作为 dsh 的 `sessionId`，两边各存一份（AiNotes 存展示用消息，dsh 把完整会话日志存在 `userData/dsh-home/sessions/`）；恢复旧会话时会先 `session/resume` 再带上一段对话摘要（`historyTranscript`），保证上下文连贯；「停止」会结束本次 dsh 运行时进程（下一次发送自动重新拉起并 resume 该会话）
- 工作目录固定为当前笔记库根目录；切换笔记库、换模型或换接口地址时会自动重启 dsh 运行时；应用退出时也会结束它，避免留下孤儿 `node.exe`
- dsh 引擎走 Anthropic Messages 协议（`POST …/v1/messages`，`x-api-key` 鉴权），既支持 DeepSeek 官方也支持提供该协议的第三方网关（如 new-api / one-api 类中转站）：`baseUrl` 为 `api.deepseek.com` 时自动使用 `https://api.deepseek.com/anthropic`；其它地址自动去掉末尾 `/v1` 作为根地址（如 `https://gateway.example.com/v1` → `https://gateway.example.com/v1/messages`）；地址路径不同时可在 AI 设置里单独填写「dsh 接口地址（Anthropic 兼容，可选）」覆盖；dsh 走 `DEEPSEEK_API_KEY`，与 AI 设置里填的 Key 是同一份（存在 `secrets.js` 加密存储里，启动时注入子进程环境变量）
- 已通过 patch（`vendor/dsh/ainotes.patch.yml`）禁用高风险与不需要的插件：`bash / pwsh / jobs / workflow / subagent / agent-team / schedule / ask-user / office-kit / plugin-manager / cordis / otel` 等，并覆盖系统提示词（中文学习助手人设，工作目录 = 笔记库根目录，要求引用来源、保留 `[[双链]]`、先读后改等）
- 首次启动 dsh 运行时约 10–16 秒（冷启动要加载 600+ 个包），之后常驻复用；打开笔记库且引擎为 dsh 时会在后台预热

**会话历史与左侧栏切换（v0.4.1 迭代）**

- 左侧栏顶部三个图标页签：**会话历史**（时钟图标）、**笔记库**（书本图标）和**浏览**（地球图标，见下一节「内嵌浏览器与网页 AI」），当前页签显示图标 + 文字（圆角胶囊），未选中只显示图标；页签选择记进配置 `sidebarTab`，默认仍是「笔记库」
- 「会话历史」按时间分组（今天 / 昨天 / 近 7 天 / 近 30 天 / 更早）列出**所有** AI 会话（文件助手 Agent 与 PDF 助手共用一套），每条显示标题、时间、对应文件名、PDF 标记，跨笔记库的会话还会带笔记库名标签；顶部支持按标题 / 路径搜索
- **点击任意会话会自动打开它对应的文件并继续对话**：若会话属于另一个笔记库，会先切换笔记库再打开文件；若是 Markdown / 其他文件会展开右侧 AI 面板，若是 PDF 会直接停在 AI 页签。悬停条目可重命名（内联编辑）或删除（二次确认）
- 面板里的「清空」改为「**新会话**」：保留当前会话到历史，面板清空后开新对话；同一文件第一次发消息时才创建会话记录，标题自动取第一条用户消息前 34 字
- 会话数据存在 `userData/sessions.json`（与 `config.json` 分开，整表原子写入，最多保留 300 条）：消息里保留文字与工具调用卡片（不含流式中间态和审批句柄），以及每次回答的 token 用量与会话累计；重启应用后会话列表、消息和「当前会话」累计都会恢复
- 发给模型的对话历史由已保存的消息推导（只取文字正文，工具过程不进上下文）；恢复旧会话后可以直接接着追问

**内嵌浏览器与网页 AI（v0.4.1 迭代）**

- 左侧栏顶部新增第三个页签「浏览」（地球图标），点进去就是一个内置浏览器：中间是网页、右侧是「AI 助手」面板、左侧是标签页 / 收藏 / 最近浏览 / 下载记录，整体布局与看笔记时保持一致
- 基于 Electron 自带的 `WebContentsView`（Chromium 内核，不额外打包内核、体积几乎不变），每个标签页一个独立视图，共享 `persist:ainotes-web` 持久化会话（Cookie / 登录态 / 本地存储重启后保留）；UA 伪装为常规 Chrome
- 地址栏：输入网址直接访问，自动补全协议（域名补 `https://`，`localhost` / IP 补 `http://`）；输入的不是网址（含空格或非域名）就按当前搜索引擎搜索，搜索引擎可选百度 / Bing / Google，记进配置 `webSearchEngine`
- 多标签（最多 16 个）：新建标签页、切换、关闭；最后一个标签关闭后自动回到新标签页；新标签页提供搜索框与快捷访问（收藏 + GitHub / 百度 / 哔哩哔哩 / 知乎 / Google / DeepSeek + 最近浏览）
- 工具条：后退 / 前进 / 刷新（加载中变停止）/ 地址栏 / 收藏（星标，再点取消）/ 缩放 `−` `+` 与百分比 / 页内查找（`Ctrl+F`，显示 `当前/总数`，`Enter` 下一个、`Shift+Enter` 上一个、`Esc` 关闭）
- 网页里选中文字，浮出「问 AI / 解释 / 翻译」浮条（Shadow DOM 隔离，不污染页面样式）；右键菜单也提供问 AI / 解释 / 翻译 / 百度搜索、编辑操作、后退前进刷新、复制链接 / 图片地址、在新标签页打开链接
- 右侧网页 AI 面板：快捷指令「解释 / 翻译 / 引导 / 总结本页」+ 自由提问；提问时自动抓取当前网页正文（最多 30000 字，提示词里截取 6000 字）与选中片段，历史取最近 8 条；流式输出、停止、复制、token 用量与会话累计与文件助手一致；输入框同样是 Enter 发送、Ctrl+Enter 换行
- 网页会话同样写入 `sessions.json`（`kind: 'web'`，记录 `url` / `pageTitle`），左侧「会话历史」显示为「网页」标签、带地球图标与网址；点击任意网页会话会自动切到「浏览」页签、打开对应网页并恢复对话；在同一网页继续提问会自动挂载该页最近一次会话
- 持久化：打开的标签页、当前标签、最近浏览（最多 200 条，可清空）、收藏（最多 100 条，可删除）、搜索引擎都写进 `config.json`，重启后恢复
- 下载：点击链接下载的文件直接保存到系统下载目录（重名自动加 ` (1)`），左侧「下载记录」可打开文件、在文件夹中显示或移除记录；非 `http(s)` 的跳转（如 `mailto:`）交给系统处理
- 原生视图层级处理：网页视图只在「浏览页签 + 当前标签有真实网页 + 无弹窗（AI 设置 / 图片设置 / 快速打开 / 搜索 / 菜单）+ 无加载错误」时显示，避免盖住应用自己的弹窗与输入；浏览模式下 toast 显示在顶部、状态栏改为显示「网页浏览 / 标签页数 / 缩放」，标题栏显示网页标题与地址
- 快捷键隔离：`Ctrl+F`（页内查找）、`Ctrl+L`（聚焦地址栏）、`Ctrl+R`、`Ctrl+0/+/-` 在网页聚焦时由主进程截获并交给应用处理；网页缩放 50%–300%（步长 10%），`Ctrl+滚轮` 同样生效
- 加载失败显示错误页（含重试与新建标签页）；权限默认拒绝，仅放行剪贴板写入与全屏

**右键菜单与图片操作（v0.3 迭代）**

- 编辑器正文右键弹出 Typora 式菜单：剪切 / 复制 / 粘贴 / 删除图标行，加粗 / 斜体 / 行内代码 / 链接，引用 / 无序列表 / 有序列表 / 任务列表，
  「段落」子菜单（正文 + 一至六级标题），「插入」子菜单（图像、脚注、链接引用、水平分割线、表格、代码块、公式块、内容目录、YAML Front Matter），以及段落（上方）/ 段落（下方）
- 右键点在词上会先自动选中该词（英文 / 数字按整词、中文按连续汉字），已有选区包含点击位置时保持原选区不动
- 加粗、斜体、行内代码、引用、各类列表都是开关语义：对已加格式的内容再点一次会取消或换样式
- 对应快捷键：`Ctrl + T` 表格、`Ctrl + Shift + K` 代码块、`Ctrl + Shift + M` 公式块、`Ctrl + Shift + I` 选图插入、`Ctrl + 0` ~ `Ctrl + 6` 正文 / 一至六级标题
- 「图像」会打开文件选择框，选中后自动复制到当前笔记对应的图片目录（默认同目录 `assets/`，可按下面的设置修改）并插入相对路径（同名自动加后缀）
- 图片右键菜单（Markdown 图片 `![]()` 与内联 HTML `<img>` 都支持）：
  - **复制图片**：写入系统剪贴板，可直接粘贴到飞书 / 微信 / Word（PNG / JPEG 走原生解码，SVG / WebP 等自动用 canvas 转成 PNG 再写入）
  - 复制 Markdown 语法（`![alt](src)`）、复制图片路径、另存为…、用系统默认程序打开、在文件管理器中显示

**粘贴图片与保存位置**

- 编辑器里直接 `Ctrl + V`：剪贴板里有截图 / 复制的图片（文件或 HTML 内嵌 `data:` 图片）就存成文件并在光标处插入 Markdown，截图带文件名文本时也不会被误当文字插入
- 右键菜单的「粘贴」在没有文字时会读系统剪贴板里的位图保存；「粘贴」始终可用
- 图片存到哪里可以在标题栏的设置按钮（图片保存位置）里改，四种模式：
  - 笔记同目录 `assets/`（默认）
  - 笔记同目录的指定子文件夹（可写多级，如 `assets/images`）
  - 笔记库根目录下的固定文件夹（全库集中存放，如 `media`）
  - 自定义目录（固定绝对路径，可以在笔记库外，例如同步盘里的图片目录）
- 设置弹窗会实时预览「当前笔记的新图片将保存到 <实际路径>」；保存后下次粘贴 / 插入立即生效，配置存在 `config.json` 的 `imageSave` 里
- 存库外的图片在 Markdown 里用相对路径（跨盘符时用绝对路径）引用，`ainotes://` 协议只额外放行「当前自定义保存目录」内的图片
- 文件名规则：优先用原文件名（清洗非法字符，通用名如 `image`、`截图` 改用 `image-<时间戳>`），重名自动加 `-1`/`-2`；扩展名按文件头判断（PNG / JPEG / GIF / WebP / BMP / ICO / AVIF / SVG），单张上限 60MB
- 也可以右键菜单「图片保存位置…」直接打开设置弹窗

**AI 伴读**

- 右侧对话栏：选中文字就能 **润色 / 缩写 / 扩写 / 续写**，不选也能直接提问
- 提问时只把选区周围 6000 字符的原文发给模型，不是整篇笔记
- AI 回复用 Markdown 渲染；它引用的原文会逐条核对，找不到会标出来
- **AI 不能直接改笔记**：所有修改先变成「提案」，卡片上并排显示原文与新文，你点「接受」才写进文档
- 冲突保护：提案记下了原文快照，你在审核期间改过那段文字，接受时会被拒绝并提示重新生成
- 锚点会跟着编辑平移：你一边等 AI 一边继续打字，建议仍然指向正确位置
- API Key 用系统安全存储（`safeStorage`）加密后存在本机，不随笔记同步，也不会回传给界面
- 接口是 OpenAI 兼容格式，DeepSeek / 通义千问 / Kimi / 硅基流动 / Ollama 换地址和模型名即可
- 模型可选可填（v0.3 新增）：设置里「测试连接」会自动拉取 `GET /models` 得到可用模型下拉，也能手填任意模型名
  （例如 `deepseek-v4-flash`）；模型输入框旁始终显示「当前：xxx」，面板右上角也回显当前模型，避免不知道用的是哪个

**笔记互联**

- `[[笔记名]]` 双链：`Ctrl + 点击` 跳转，指向不存在的笔记会直接新建；支持 `[[笔记#小节|显示名]]`
- 反向链接：右侧「链接」面板列出所有链接到当前笔记的文件，带上下文摘要
- 标签：正文 `#标签`（支持 `#a/b` 嵌套与中文）与 frontmatter 的 `tags`，点一下看全库哪些笔记带这个标签
- 属性面板：直接增删 frontmatter 的键值，只动那一块，正文和注释原样保留

**管理**

- 文件树：多级目录、新建笔记 / 文件夹、重命名、移到回收站、在文件管理器中显示（右键菜单）
- 文件树默认显示笔记库里的**所有文件**并保留后缀名（`.md` 不再被隐藏）；**打开笔记库时默认全部折叠**，不自动展开一级目录（只有当前打开文件所在的目录会自动展开以便定位）；不同类型的打开方式：
  - Markdown（`.md` / `.markdown` / `.mdx`）：原有实时渲染 / 源码编辑与全部 Markdown 功能
  - PDF（`.pdf`）：阅读、划线写回、右侧笔记与 AI 对话
  - HTML（`.html` / `.htm`）：默认**沙箱预览**（`ainotes://doc/...`，可加载同目录 CSS / JS / 图片），可一键切到源码编辑；预览与源码都有缩放工具条、`Ctrl` 滚轮缩放、「适合宽度」，右侧「AI 助手」面板可对选中内容提问与让 AI 改文件
  - 图片（`.png` / `.jpg` / `.jpeg` / `.gif` / `.webp` / `.svg` / `.bmp` / `.ico` / `.avif`）：预览，支持缩放 / 适应窗口 / 100% / 双击切换 / `Ctrl` 滚轮，右侧「AI 助手」面板可问答
  - 纯文本与代码（`.txt`、`.json`、`.yaml`、`.py`、`.js`、`.ts`、`.sh`、`.sql`、`.css`、`.c` / `.cpp`、`Makefile` 等）：源码编辑 + highlight.js 语法高亮、行号、自动保存；纯文本不高亮；顶部缩放工具条（`−` / `%` / `+` / 重置）与 `Ctrl` 滚轮缩放字号，右侧「AI 助手」面板可选中提问、让 AI 读写文件
  - 其他类型（Word、Excel、压缩包等）：占位页提示，并可一键「用系统默认程序打开」/「在文件夹中显示」；右侧同样有「AI 助手」面板可问答与操作库内文件；文件树右键菜单里任意文件也有「用系统默认程序打开」
- `Ctrl + P` 按名称模糊跳转
- `Ctrl + Shift + F` 全库全文搜索，命中高亮、点击直接跳到对应行
- 右侧面板：Markdown 有三个页签「大纲 / AI / 链接」（「AI」就是统一的 Agent 文件助手，原来的提案式伴读面板已合并进来）；其他文件只有「AI 助手」页签，宽度可拖拉，开关状态与宽度记进配置
- 左右侧栏都能拖拉宽度：按住侧栏与正文之间的分隔条左右拖，双击分隔条恢复默认；宽度记进配置，下次启动保持。AI 页签默认更宽，中间阅读区被挤窄时自动收紧左右留白，保证正文不被压成一条
- 记住上次的笔记库、上次打开的笔记、编辑模式、字号、右侧页签、侧栏宽度
- 记住窗口位置与大小（多显示器下会夹回有效工作区）
- 外部改动（例如你用别的编辑器改了文件）会自动刷新文件树与索引

## 顶部菜单（v0.5.0 重构）

窗口最上方的应用菜单按功能分成六组，界面里能调的设置基本都能在菜单里找到；勾选 / 单选状态和当前数值会跟着界面实时刷新（由 `electron/menu.js` 的纯模板函数生成，配置变化时自动重建）：

| 菜单 | 内容 |
| --- | --- |
| 文件 | 新建笔记 `Ctrl+N`、新建文件夹、打开笔记库 `Ctrl+O`、快速打开 `Ctrl+P`、在资源管理器中显示笔记库、保存 `Ctrl+S`、**图片保存位置…**、退出 |
| 编辑 | 撤销 / 重做 / 剪切 / 复制 / 粘贴 / 全选、在笔记库中搜索 `Ctrl+Shift+F` |
| 视图 | 切换编辑模式 `Ctrl+/`（并显示当前是实时渲染还是源码）、显示侧栏 `Ctrl+\`（勾选）、**侧栏内容**（会话历史 / 笔记库 / 浏览，单选）、**右侧面板**（大纲 / AI 文件助手 / 链接，单选 + 隐藏右侧面板）、**主题**（素白 / 暖纸 / 护眼绿 / 天青 / 樱粉 / 青灰，单选 + 主题设置…）、**字号**（增大 / 减小 / 重置为 16px，标题显示当前 px）、**缩放**（界面放大缩小实际大小、代码与文本缩放、HTML 预览缩放、浏览器网页缩放，标题显示当前百分比）、全屏、开发者工具 |
| AI | **AI 设置…** `Ctrl+,`（接口 · 模型 · API Key · 参数）、**Agent 引擎**（内置 Agent / DeepSeek Harness（dsh），单选，直接切换并提示）、显示 / 隐藏 AI 面板 |
| 浏览器 | 打开浏览页签、后退 / 前进 / 刷新当前网页、**搜索引擎**（百度 / 必应 / Google，单选）、网页缩放 |
| 帮助 | 关于 AiNotes（版本、Electron / Chromium / Node 版本、当前引擎与 dsh 版本、配置目录、笔记库路径）、打开配置目录、打开笔记库目录 |

## 快捷键

| 操作 | 快捷键 |
| --- | --- |
| 快速打开笔记 | `Ctrl + P` |
| 全文搜索 | `Ctrl + Shift + F` |
| 切换渲染 / 源码 | `Ctrl + /` |
| 新建笔记 | `Ctrl + N` |
| 新建文件夹 | 无（侧栏按钮） |
| 保存 | `Ctrl + S` |
| 加粗 / 斜体 / 链接 / 行内代码 | `Ctrl + B` / `Ctrl + I` / `Ctrl + K` / `` Ctrl + ` `` |
| 显示隐藏侧栏 | `Ctrl + \` |
| 显示隐藏大纲 / AI / 链接面板 | `Ctrl + Shift + O` / `Ctrl + Shift + A` / `Ctrl + Shift + L` |
| 打开笔记库 | `Ctrl + O` |
| 编辑器内查找 | `Ctrl + F` |
| AI 设置 | `Ctrl + ,` |
| 全屏 | `F11` |
| 表格 / 代码块 / 公式块 | `Ctrl + T` / `Ctrl + Shift + K` / `Ctrl + Shift + M` |
| 插入本地图片 | `Ctrl + Shift + I` |
| 粘贴剪贴板图片 | `Ctrl + V`（编辑器内） |
| 正文 / 一至六级标题 | `Ctrl + 0` ~ `Ctrl + 6` |
| 缩放代码页 / HTML 预览 / 图片 | `Ctrl + 滚轮`（或页面工具条上的 `−` / `+` / 适合宽度 / 重置） |
| 显示隐藏 AI 助手面板（非 Markdown 文件） | `Ctrl + Shift + A`（或标题栏右侧面板按钮） |
| 浏览器：聚焦地址栏 / 页内查找 / 刷新 | `Ctrl + L` / `Ctrl + F` / `Ctrl + R` |
| 浏览器：缩放 / 重置缩放 | `Ctrl + 滚轮`、`Ctrl + +` / `Ctrl + -`、`Ctrl + 0` |

## 运行

```bash
npm install             # 首次
npm run dev             # 开发模式（Vite + Electron 热更新）
npm start               # 以生产构建启动（不打包）
npm test                # 自测（531 项）：原文定位、提案冲突、锚点平移、双链解析、普通 Markdown 链接解析与标题锚点匹配、表格模型与公式/转义渲染、流式客户端、公式扫描、HTML 清洗、PDF 批注与写入 PDF、PDF AI 提示词、代码高亮、右键编辑命令、图片保存规则与粘贴提取、缩放规则、文件助手提示词、文件工具与 Agent 循环、生成参数归一化与 usage 解析、会话历史序列化与清洗、模型图标识别、网页 URL 归一化与网页 AI 提示词、dsh 事件映射（工具元信息 / 参数解析 / 文本提取 / usage 折算 / 轮次错误 / 审批摘要 / 补丁路径 / 历史摘要 / dsh 提示词构造 / 运行时可用性）、本地搜索（RSS / HTML 解析、查询提取、响应结构、HTTP 服务与缓存）、图片附件（MIME 嗅探、dsh / OpenAI 内容块、会话序列化与历史）、应用菜单模板（分组 / 勾选与单选状态 / 动作派发 / 默认值 / 主题子菜单）
npm run icon            # 重新生成应用图标 build/icon.ico + electron/assets/icon.png
npm run dist            # 打包免安装目录  dist-app/win-unpacked/AiNotes.exe
npm run dist:installer  # 打包 NSIS 安装包（安装向导可选目录，生成 AiNotes Setup <ver>.exe）
```

> **关于 `vendor/`（dsh 运行时）**：仓库只提交 `vendor/node/node.exe`（约 91 MB，大文件）、
> `vendor/dsh/package.json` / `package-lock.json` / `ainotes.patch.yml`；`vendor/dsh/node_modules`
> （约 546 MB / 4.2 万文件）被 `.gitignore` 的 `node_modules/` 规则排除、不进 Git。克隆后若要启用
> dsh 引擎，请执行：
>
> ```bash
> cd vendor/dsh && npm install --omit=dev && cd ../..
> ```
>
> 另需下载 Node 24（`^24.22.3 || >=26.13.1`）的 win-x64 版本放到 `vendor/node/node.exe`。
> 不启用 dsh 时用「内置 Agent」引擎即可，其余功能不受影响。
>
> 国内网络装依赖时如果 Electron 下载慢，先设置镜像：
> `set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`
>
> 打包时如果卡在 `winCodeSign` 解压（报 `Cannot create symbolic link`），是当前 Windows 账号
> 没有创建符号链接的权限（未开启开发者模式）。两个办法：
> 1. 先手动解压一次 `winCodeSign-2.6.0.7z` 到
>    `%LOCALAPPDATA%\electron-builder\Cache\winCodeSign\winCodeSign-2.6.0`（跳过 darwin 目录即可）；
> 2. 或加 `--config.win.signAndEditExecutable=false` 跳过 exe 资源写入，但这样 exe 会丢掉图标和版本信息。
>
> 打包脚本会先跑 `scripts/patch-rcedit.mjs`：electron-builder 25.1.8 会给 rcedit 传一个空的
> `OriginalFilename`，rcedit 2.6.0 遇到空值直接报 `Unable to commit changes`，exe 就拿不到图标和版本信息。
>
> 如果 rcedit 仍然偶发报 `Unable to commit changes`，多半是输出目录被网盘同步或杀毒软件占着文件。
> 把产物写到同步盘外面即可，例如：
> `npx electron-builder --win --config.directories.output=C:/Users/<你>/WorkBuddy/ainotes-dist`
>
> 公式（`katex`）、AI 回复渲染（`react-markdown` / `remark-math` / `rehype-katex` / `remark-gfm`）、PDF 阅读（`pdfjs-dist@3.11.174`）
> 和 PDF 注解写入（`pdf-lib`）都已经编进渲染进程的 `dist/`，运行时不需要 `node_modules`；`public/pdfjs/` 里的 `cmaps` 与 `standard_fonts`
> 是从 `node_modules/pdfjs-dist` 复制出来的 CID 字体映射与标准字体，升级 pdfjs-dist 后要重新复制一次。

### 没有 API Key 也能验证 AI 流程

```bash
node scripts/mock-llm.mjs        # 起一个本地假模型服务，端口 18080
```

然后在 AI 设置里把接口地址填成 `http://127.0.0.1:18080`，点「测试连接」拿到模型下拉
（假服务返回 `mock-model` / `deepseek-chat` / `deepseek-v4-flash` 三个），选一个即可；
选中文字点「润色」就能看到提案卡片、接受写入、冲突拦截的全过程。

### 公式 / HTML / PDF 的样例

```bash
node scripts/make-sample-pdf.mjs   # 重新生成 demo-notes/样例论文.pdf（纯手写的最小 PDF，供验证阅读与划线）
```

`demo-notes/代码块高亮.md` 放了 Python / Bash / JS / JSON / SQL / YAML / C++ / 纯文本与未标注语言的代码块，用来核对语法配色。
`demo-notes/列表层级.md` 用来核对列表层级符号/配色与代码高亮亮色配色；`demo-notes/Godot示例/` 放了 `.gd` 脚本与 `.tscn` 场景，用来核对 Godot 文件阅读与高亮。
`demo-notes/公式与HTML.md` 覆盖了块级公式、行内公式、反例（`$5 到 $10`）、`<details>` 折叠、
`<center>`、`<u>` / `<mark>` / `<sub>` / `<sup>` / `<kbd>` / `<font>`、`<br>`、本地 `<img>` 等各种写法。
`demo-notes/右键菜单与图片.md` 用来试正文右键菜单（点词选中、加粗、段落、插入子菜单）和两种图片的右键菜单（Markdown 图片与 HTML `<img>`）。

## 产物

| 文件 | 用途 |
| --- | --- |
| `release\win-unpacked-0.5.5\AiNotes.exe` | 免安装绿色版，整个目录拷走即可运行 |
| `release\AiNotes-Setup-0.5.4.exe` | NSIS 安装版（约 217 MB），双击按向导安装（可选安装目录，默认 `%LOCALAPPDATA%\Programs\AiNotes`），创建桌面 / 开始菜单快捷方式，可在「设置 → 应用」卸载且不删数据 |

> 目录整理：旧版构建与 0.5.1 / 0.5.2 产物已清理；0.5.3 免安装版已由 0.5.4 取代（0.5.3 安装包保留作历史备份）。**v0.5.5 目前只出了免安装版**——按要求先让用户测试，确认没有阶段性 bug 后再补打 `AiNotes-Setup-0.5.5.exe` 安装包；在此之前安装版仍以 0.5.4 为准。

## 结构

```
electron/
  main.js           主进程：窗口、菜单、IPC、目录监听、ainotes:// 图片与 HTML 沙箱协议、PDF 读取 / 批注侧车 / 写回 PDF、HTML 注入缩放 helper、agent:run / approve / abort 通道
  preload.js        contextBridge 暴露给渲染进程的 API（window.native：readImage / openPath / agent.* 等）
  llm.js            OpenAI 兼容的流式客户端（SSE）+ 模型列表探测 + function calling 工具调用累计 + 生成参数归一化 + usage / 耗时解析
  agent.js          Agent 循环：请求模型 → 执行工具 → 结果回喂 → 最多 12 轮；写操作挂起等待审批；abort 取消；累加每步 usage
  agentTools.js     9 个文件工具的规格、参数解析、路径沙箱（resolveInRoot）与执行（只读 / 写类，删除走回收站）
  menu.js           应用菜单模板（纯数据，可单测）：文件 / 编辑 / 视图 / AI / 浏览器 / 帮助六组，含勾选与单选状态、当前字号与缩放百分比
  dsh.js            dsh 运行时管理：可用性检查、spawn `vendor/node/node.exe` 跑 `dsh --profile sdk --patch …`、按行 JSON-RPC 收发、initialize 握手、session/resume、/permission 切换、prompt 重试、shutdown / kill
  dshEvents.js      dsh 事件到 AgentPanel 事件的纯映射：工具元信息与参数摘要、usage 折算、轮次错误文案、审批摘要、apply_patch 路径提取、历史对话摘要（可单测）
  localSearch.js    本地搜索服务（dsh web_search 后端）：Bing RSS / HTML 解析、查询提取、Messages 响应构造、127.0.0.1 临时 HTTP 服务与结果缓存（可单测）
  agentImages.js    对话图片附件工具：MIME 嗅探、dsh image 块 / OpenAI image_url 内容块转换、附件元信息清洗（可单测）
  browser.js        内嵌浏览器主进程：WebContentsView 标签页管理、导航 / 缩放 / 查找 / 下载、权限与右键菜单、快捷键截获、web:event 事件
  web-preload.js    网页视图的隔离世界脚本：选区监听、Shadow DOM 浮条（问 AI / 解释 / 翻译）、Ctrl+滚轮缩放
  secrets.js        API Key 的 safeStorage 加密存取
  vault.js          笔记库索引：双链解析、反向链接、标签统计
  window-bounds.js  多显示器安全的窗口位置恢复
shared/
  semantics.mjs     frontmatter / 双链 / 标签的纯文本规则（主进程和渲染进程共用一份）
  imageSave.mjs     图片保存位置规则（模式 / 目录解析 / 文件头判扩展名 / 文件名生成，主进程与设置弹窗共用）
  fileTypes.mjs     文件类型判定与语言映射（主进程与渲染进程共用：md / pdf / html / image / code / other）
  zoom.mjs          缩放倍率工具：档位、clamp、stepZoom、fitZoom、zoomPercent（HTML 预览 / 代码页 / 单测共用）
public/pdfjs/       PDF.js 的 cmaps 与 standard_fonts（随构建复制到 dist/pdfjs，离线可用）
src/
  App.jsx           应用状态机：笔记库、当前文件、保存、AI 流程、会话历史、面板、PDF 分支
  ai/
    grounding.js    原文定位、上下文窗口、引文核对
    actions.js      润色 / 缩写 / 扩写 / 续写 / 提问的消息体与输出清洗
    pdf.js          PDF 阅读助手：解释 / 翻译 / 引导（苏格拉底式）提示词与消息构造
    agent.js        文件助手：system 提示词、文件上下文节选（clipFileContext）、消息构造（system + 最近 10 条历史 + 当前文件 / 选区 / 请求）
    usage.js        前端用量工具：formatTokens / formatSeconds / mergeUsage（会话累计）
    sessions.js     会话历史纯逻辑：标题推导、持久化清理（serializeMessages）、历史推导、读盘清洗
    model.js        按模型名 / 接口地址识别服务商（deepseek / openai / claude / gemini / qwen / generic），给模型挑图标
    web.js          网页 AI 纯逻辑：搜索引擎表、normalizeUrl / displayUrl / hostOf / pageKey / isWebUrl、网页正文截取、网页问答消息构造
    proposals.js    提案创建、查重、待审上限、冲突校验
  browser/useWebBrowser.js  浏览器状态 hook：标签页、收藏、历史、下载、选区、持久化（config.json）、与主进程同步可见性与 bounds
  components/       EditorPane / FileTree / RightDock / AiPanel / AgentPanel / PdfAiPanel / WebAiPanel / BrowserSidebar / BrowserWorkspace / SessionHistory / ModelIcon / AiSettings / UsageBadge / ImageSettings / LinksPanel / MessageContent / PdfViewer / ZoomControls / HtmlPreview / ImagePreview / MermaidBlock
                    ContextMenu（支持图标行与子菜单）/ MenuIcons
  editor/
    cm.js           CodeMirror 装配：基础排版、源码高亮、行内命令、大纲提取
    typora.js       混合渲染装饰层 + 表格块 + frontmatter 折叠
    math.js         块级公式 StateField + 行内公式 ViewPlugin + KaTeX Widget
    mermaid.js      Mermaid 块级 StateField + 图表 Widget + 源码下方实时预览 Widget（主题联动重绘）
    html.js         块级 / 行内 HTML 渲染 + 白名单清洗 + 点击露出源码
    links.js        [[双链]] 与 #标签 的装饰和 Ctrl+点击跳转
    anchors.js      提案锚点：随编辑平移 + 高亮
    widgets.js      图片、复选框、分割线、列表圆点、表格等 Widget
    commands.js     右键菜单的 Markdown 编辑命令（纯函数 TransactionSpec，可单测）+ 快捷键
    contextMenus.jsx 正文 / 图片右键菜单的定义与图片复制（含 SVG→PNG 兜底）
  lib/
    vaultIndex.js   前端侧的双链解析、标签统计、frontmatter 编辑
    markdownMath.js 纯文本数学扫描器（块 / 行内 / 代码与 frontmatter 保护区）
    tableModel.mjs   Markdown 表格解析、序列化、行列增删与单行写回（纯函数）
    tableRender.mjs  表格单元格内联渲染（KaTeX $$ / $ 公式、粗斜体、链接 data-md-href、\| 转义）
    markdownLinks.mjs 普通 Markdown 链接目标解析（相对路径 / 库内兜底 / URL 编码）与标题锚点匹配
    mermaidBlocks.mjs Mermaid 围栏块扫描（``` / ~~~、info 参数、未闭合不认，纯函数）
    mermaidRender.js  Mermaid 懒加载渲染封装（主题配置、串行队列、结果缓存、SVG 清洗）
    mathRender.js   KaTeX 渲染封装（失败返回原始源码）
    htmlRender.js   HTML 白名单清洗 → DocumentFragment，链接接管
    asset.js        相对路径资源解析（ainotes:// 协议）
    codeHighlight.js 代码块语法高亮（highlight.js → 区间 + 调色桶）
    imagePaste.js   剪贴板图片提取（File / HTML data URL）与 data URL 解码
  pdf/notes.js      批注数据结构、去重、按页分组、quads 归一化与兜底估算、导出 Markdown、同目录笔记路径与模板
  pdf/embed.js      用 pdf-lib 把划线 / 笔记写成标准 PDF 注解（Highlight + Text），清理自有旧注解、保留他人注解
  styles.css        设计变量与全部 UI 样式
scripts/
  selftest.mjs        自测（553 项）
  mock-llm.mjs        本地假模型服务（含 /models）
  make-sample-pdf.mjs 生成样例 PDF
  patch-rcedit.mjs    修 electron-builder 的 rcedit 空 OriginalFilename
vendor/
  node/node.exe      独立 Node 24 运行时（v24.24.0 win-x64，dsh 要求 Node ^24.22.3 || >=26.13.1，Electron 33 自带的 Node 20 跑不了）
  dsh/               @deepseek-ai/dsh@0.3.0-rc.3 的生产依赖（package.json / node_modules，约 546 MB / 4.2 万文件）
  dsh/ainotes.patch.yml  dsh 的 patch overlay：禁用高风险工具与插件、配置权限预设、覆盖系统提示词
```

### 多主题与代码高亮配色是怎么做的

- 主题元数据只有一份：`shared/themes.json`（键、中文名、说明），渲染进程通过 `shared/themes.mjs` 引用，主进程菜单 `electron/menu.js` 直接 `require`，自测同时校验两边一致
- 颜色全部是 CSS 变量：`src/styles.css` 的 `:root` 是默认「素白」主题，其余主题在 `[data-theme='key']` 里覆盖 `--bg` / `--bg-sidebar` / `--text*` / `--accent*` / `--panel*` / `--table-*` / `--list-l1..l3` / `--hl-*` 等变量；切换主题就是给 `<html>` 设 `data-theme`，没有深色主题
- 代码高亮不直接写颜色：`src/lib/codeHighlight.js` 只把 highlight.js 的 token 归到「调色桶」（`kw` 关键字、`control` 控制流、`type` 类名/类型、`fn` 函数、`const` 数字常量、`var` 变量/参数、`str` 字符串、`comment` 注释、`builtin` 内置、`attr` 属性、`meta` 修饰符、`tag` 标签等），编辑器与 AI 回复统一样式 `.cm-hl-<桶>`，颜色取 `var(--hl-<桶>)`，所以换主题时高亮配色自动跟着换
- Godot 支持：`codeHighlight.js` 用 `hljs.registerLanguage` 注册了自定义的 `gdscript`（`.gd`）与 `tscn`（`.tscn/.tres`）两种语言，并在 `EXTRA_ALIASES` 里补了 `gd`、`godot`、`tscn`、`tres` 等别名；`shared/fileTypes.mjs` 把 `.gd/.tscn/.tres/.escn/.godot/.import/.gdshader/.gdshaderinc` 加入可编辑文本与语言映射，编辑器代码模式按 `languageOfPath()` 自动上色

### 双模式是怎么做的

两种模式**共用同一个文档模型**，切换时只是重新配置 CodeMirror 的扩展（`Compartment`），不做内容转换，所以不会出现两份内容不同步：

- 渲染模式 = `typoraPreview`（ViewPlugin 装饰：隐藏记号 + 加样式）+ `tableBlocks` / `frontmatterBlock`（StateField 块级装饰）
- 源码模式 = `lineNumbers` + `syntaxHighlighting`

隐藏记号的规则只有一条：**光标不在的那一行才藏**。这就是「看得见成品、点进去能改源码」的全部机制。

### AI 改笔记为什么是安全的

1. 模型只收到「选区 + 周围一小段原文」，看不到整篇笔记，也拿不到任何写文件的接口
2. 返回的文本先清洗（去掉思考标签、代码围栏），再包成一条提案，提案里记着原文内容和它的哈希
3. 提案的锚点从发起那一刻就挂在编辑器上，跟着你的编辑平移
4. 你点「接受」时，先比对锚点区间当前的文字和当初的哈希：对不上就判冲突、拒绝写入
5. 待审提案上限 100 条，同一轮对话的同一段文字不会重复生成

## 实现原理

### AI 文件助手（Agent）是怎么做的

1. **工具声明**：`electron/agentTools.js` 里定义 9 个工具的 JSON Schema（名称、描述、参数），每次请求模型时通过 OpenAI 兼容的 `tools` 字段一起发出去（`llm.chatStream` 支持 `tools` / `toolChoice`，流式累计 `delta.tool_calls` 分片后拼出完整的 `{id, name, arguments}`）
2. **Agent 循环**（`electron/agent.js`）：消息数组初始为 `system + 历史 + user`，请求模型；若返回 `tool_calls`，把 assistant 消息（含 tool_calls）加回消息，逐个执行工具，再把每个结果以 `role:'tool'`（`tool_call_id` 对应）追加，再次请求模型；直到模型不再调用工具或达到 12 轮上限
3. **权限模型**：工具带 `mutates` 标记。只读工具（列目录 / 读文件 / 搜文本 / 打开文件）直接执行；写工具（写 / 改 / 建目录 / 改名 / 删除）先 `emit('approval-request')` 并 `await requestApproval(id)` 挂起，渲染进程弹「允许 / 拒绝」卡片，回传 `agent:approve` 后主进程 resolve 放行或把「用户拒绝」文本作为工具结果回喂模型（不会重试）
4. **路径沙箱**：所有工具参数先经 `resolveInRoot(root, p)` 归一化并校验必须落在当前笔记库内，拒绝 `..` 越界、库外绝对路径、`.ainotes` 与空字节；删除通过注入的 `shell.trashItem` 进系统回收站，不是硬删
5. **流式事件**：主进程把 `text-delta / tool-start / approval-request / tool-result / done` 通过 `agent:event` 推给渲染进程，`AgentPanel` 按 `runId` 过滤后增量更新消息块；工具卡片展示参数摘要与输出（可展开）
6. **与编辑器同步**：工具结果带 `mutated / paths / openPath`，渲染进程据此刷新文件树与全库索引，当前文件被改时重读磁盘内容并替换编辑器文档（CodeMirror 需命令式 `replaceRange`），HTML / 图片预览按 `fileVersion` 重新挂载；`open_file` 直接调 `openFile` 切换并 toast 提示
7. **取消**：`agent:abort` 触发 `AbortController`，同时把所有挂起的审批 resolve 为拒绝，循环退出并清理 `activeAgents`

### 页面缩放是怎么做的

- 倍率状态在 `App.jsx`（`codeZoom` / `codeWrap` / `htmlZoom`），纯计算抽到 `shared/zoom.mjs` 便于单测
- 代码页把倍率乘到 CodeMirror 字号上（不改基准字号，避免反复缩放误差）；「适合宽度」= 通过 `Compartment` 重新配置 `EditorView.lineWrapping` 与 `.cm-code-wrap` 样式（`.cm-content` 的 `minWidth:max-content` 必须同时改为 0，否则不会折行）
- HTML 预览的 iframe 固定 100% 宽高，缩放倍率通过 postMessage 发给页面内的 helper，由它设置 `document.documentElement.style.zoom`（页面内容缩放、iframe 尺寸不变，所以高度不会缩）；由于 iframe 是沙箱（无 `allow-same-origin`），主进程返回 HTML 时注入一段 helper：接收缩放倍率、上报内容自然宽度 / 可见宽度 / 选中文字；父页面只认 `event.source === iframe.contentWindow` 的消息
- 「适合宽度」由 helper 量出 body 直接子元素的最大宽度（除以当前 zoom 得到自然宽度），按 `可见宽 / 内容宽` 计算倍率，可放大也可缩小，类似 PDF 的适合宽度
- 所有 `Ctrl + 滚轮` 都用 `{passive:false}` 的 `wheel` 监听并 `preventDefault`，避免触发页面缩放

### 内嵌浏览器是怎么做的

1. **为什么是 `WebContentsView`**：Electron 33 自带 Chromium，用 `new WebContentsView({ webPreferences: { partition: 'persist:ainotes-web', preload: electron/web-preload.js, contextIsolation: true, nodeIntegration: false, sandbox: true } })` 给每个标签页建独立视图，`win.contentView.addChildView(view)` 挂到窗口上，`view.setBounds()` 对齐渲染进程里 `.web-stage` 的位置（`ResizeObserver` + 窗口 resize 时实时上报）；不引入 `webview` 标签、不额外打包内核
2. **原生视图永远在 DOM 之上**：所以浏览视图只在 `webVisible` 为真时 `setVisible(true)`——条件是「左侧是浏览页签、当前标签有真实网页 URL、没有加载错误、没有任何应用弹窗（AI 设置 / 图片设置 / 快速打开 / 搜索 / 菜单）打开」；浏览模式下 toast 固定在顶部，状态栏改为显示浏览信息，避免被视图遮住
3. **主进程 `electron/browser.js`**：维护 `tabs: Map<tabId, { id, view, wc, zoom, favicon }>`，监听 `did-start-loading / did-stop-loading / did-navigate / did-navigate-in-page / page-title-updated / page-favicon-updated / did-fail-load / render-process-gone / found-in-page`，统一用 `send('web:event', { tabId, type, ... })` 推给渲染进程；`setWindowOpenHandler` 把 `http(s)` 新窗口转成 `new-window` 事件由前端开新标签，非 `http(s)` 跳转交给系统；`will-download` 直接存系统下载目录并推 `download` 事件
4. **选区与浮条**：`electron/web-preload.js` 在隔离世界里监听 `mouseup / keyup / selectionchange`，选区非空时在 `#ainotes-web-toolbar` 的 Shadow DOM 里显示浮条，点按钮 `ipcRenderer.send('web:page-action', ...)`；`Ctrl+滚轮` 在页面内 `preventDefault` 后发 `web:page-zoom`。只有 `window.top === window` 才启用，避免 iframe 里重复弹浮条
5. **网页 AI**：`src/ai/web.js` 的 `normalizeUrl` 决定「地址还是搜索」，`buildWebMessages` 把网页标题、地址、正文节选、选中内容与用户请求拼成一条 user 消息（历史取最近 8 条）；`WebAiPanel` 发送前用 `api.web.getPageText(tabId)` 取 `document.body.innerText`（截 30000 字），再走与文件助手相同的 OpenAI 兼容流式接口
6. **网页会话**：`sessions.js` 扩展 `kind: 'web'`，`filePath` 存 URL、`relPath` 存显示用网址；`pageKey(url)`（忽略 hash 与末尾斜杠）用来把「当前标签页」和「最近一次网页会话」对上——切到某网页自动挂载旧会话，点击历史里的网页会话则反过来切到浏览页签并打开该 URL
7. **快捷键隔离**：网页聚焦时键盘事件不会到应用层，所以 `before-input-event` 在 `wc` 上截获 `Ctrl+F / Ctrl+L / Ctrl+R / Ctrl+0 / Ctrl++ / Ctrl+-`，转成 `shortcut` 事件交给前端处理（打开查找条、聚焦地址栏、刷新、缩放）；`findInPage` 的 `findNext` 参数语义与直觉相反（`true` 是「开始新会话」），因此传 `findNext: !forwardNext`
8. **权限收紧**：`session.setPermissionRequestHandler` 默认拒绝，仅放行 `clipboard-sanitized-write` 与 `fullscreen`；`setUserAgent` 伪装成常规 Chrome UA，减少网站对 Electron 的拦截

### DeepSeek Harness（dsh）引擎是怎么接的

1. **为什么是 sidecar**：dsh 要求 Node `^24.22.3 || >=26.13.1`，而 Electron 33 内置 Node 20，直接在主进程里 `import` 跑不起来；所以把 dsh 的生产依赖（`vendor/dsh/node_modules`）和一份独立 `node.exe`（`vendor/node/node.exe`）随应用打包，主进程用 `child_process.spawn` 拉起 `node.exe dsh/lib/bin.js --profile sdk --patch ainotes.patch.yml`，工作目录设为 `userData/dsh-home`（`DSH_HOME`），笔记库目录通过 `initialize.cwd` 传入
2. **协议**：stdio 按行分帧的 JSON-RPC 2.0。`initialize { cwd, provider: 'deepseek-official', model, approvalRequests: true, capabilities: { userQuestions: true } }` 握手（冷启动 10–16 秒，超时 120 秒）→ `session/resume`（首次新会话失败即视为懒创建）→ `session/query` 发 `/permission <preset>` 切换权限预设 → `session/prompt { sessionId, contentBlocks }`；服务端通过 `session.event` 推事件、`session.status` 推 running / idle，通过 `approval/request`（id 形如 `req_<hex>`）反向请求审批，客户端回 `{ outcome: 'allowed-once' | 'rejected' }`；`shutdown` 后进程退出
3. **事件映射**（`electron/dshEvents.js` + `main.js` 的 `translateDshEvent`）：`assistant/message` 的 text 块 → `text-delta`，同时把 `usage` 折算成 AiNotes 的 `{ promptTokens = input + cacheRead + cacheWrite, completionTokens, cachedTokens, cacheWriteTokens, reasoningTokens, … }` 并累加；`tool/call` → `tool-start`（参数是 JSON 字符串，解析失败也不影响展示）；`tool/result` → `tool-result`（`isError` 取反为 `ok`，命中 `[sandbox: … denied` 时在摘要后追加「只读模式已拦截，下一步会请求你确认」，`mutated` 只在成功且是写类工具时为真）；`turn/end` 的 `reason.kind` 为 `error / aborted / blocked / interrupted` 时转成错误文案；`session.status: idle` → `done`
4. **审批链路**：默认预设 `readonly-ask` 的沙箱是 `read-only`，模型直接写会被沙箱拒绝并拿到升级提示，下一轮带 `sandbox_permissions: 'workspace-write'` 重试时 dsh 发 `approval/request`（`reason` 形如 `escalate sandbox to workspace-write: …`），主进程生成 `approvalId` 存入 `run.pending` 并推 `approval-request`，用户点「允许」回 `allowed-once`、「拒绝」回 `rejected`；勾选「自动允许写操作」时发 `/permission workspace-write`（dsh 会把预设持久化到会话日志），之后的写直接落盘
5. **会话与恢复**：AiNotes 会话 id（`s_<时间戳>_<随机>`）直接当 dsh 的 `sessionId`；新会话首次 `session/resume` 失败后不传历史，由 `historyTranscript` 把此前对话摘要拼进首个 `contentBlocks`（先一段 text 再用户请求）；`session/prompt` 若报 `already exists`（会话在磁盘上存在但当前进程没 resume），`DshRuntime.sendPrompt` 会自动 `session/resume` 重试一次
6. **停止与退出**：dsh 没有取消 / 关闭会话的 RPC，所以「停止」= 结束本次运行时进程（`rt.kill()`），把所有挂起审批按拒绝处理，推 `done { aborted: true }`，下次发送自动重新拉起并 resume 该会话；`before-quit` 里 `shutdown` 兜底，避免孤儿 `node.exe`
7. **运行时复用**：`ensureDshRuntime` 用 `[笔记库根目录, 模型, 接口地址, 生效的 Key]` 组成 identity，相同就复用常驻实例，变化（切库 / 换模型 / 换地址 / 改 Key）就先 `shutdown` 旧实例再拉起；`agent:warmup` 在打开笔记库且引擎为 dsh 时后台预热

## 致谢

以下设计借鉴自 [DeepTutor](https://github.com/HKUDS/DeepTutor)（Apache-2.0）：
伴读的原文定位与引文核对（`reading/_grounding.py`）、提案审核与冲突检测（`notes/proposals.py`）、
三动作编辑协议（`co_writer/edit_agent.py`）、笔记库语义（`capabilities/obsidian/vault.py`）、
PDF 阅读助手的「引导」式苏格拉底提问（guided learning）、
多显示器安全的窗口位置恢复（`apps/desktop/src/window-bounds.mjs`）。
代码为按本项目形态（纯 Electron、笔记存原生 `.md`）重新实现，未直接复制。

## 下一步（按顺序建议）

1. PDF：独立缩放拖动的手型工具、矩形/文字框标注、按颜色筛选笔记
2. AI 文件助手增强：审批白名单/按路径范围授权、让助手读当前 PDF 的划线笔记、内置「总结这篇笔记并归档」等预设任务
3. 导出 PDF / HTML
4. 大文件性能：装饰层做增量更新（目前整页重算，几千行以内无感知）
5. dsh 引擎：接入真实 DeepSeek API 回归 `web_search` / `read_image`，把 dsh 的 `todo_write` 渲染成面板内的待办卡片，以及评估内置引擎是否保留（等 dsh 引擎稳定后可以只留一套）

## 已知取舍

- 表格、代码块在**光标进入时**回退为源码显示，而不是像 Typora 那样保持渲染、只高亮当前单元格 —— 实现成本低很多，改起来也更直接
- 双链和标签的装饰只在渲染模式生效；源码模式下它们就是普通文本，没有链接样式也不会被替换
- 行内标签要求 `#` 前面是空白或常见中文标点（`标签：#演示` 可以识别），`a#b` 这种中间夹着的不会被当成标签
- 旧版提案式伴读已合并到统一 AI 面板，原来的提案卡片流程不再使用（修改统一走工具审批：允许后直接写文件）
- 会话历史按「文件 + 一次连续对话」组织并全部保存在本机 `userData/sessions.json`（不写进笔记库，换电脑需要手动拷这个文件）；同一文件默认挂载最近一次会话，可以点「新会话」开新对话，旧会话都留在左侧历史里。跨文档任务靠 Agent 工具按需读文件，不预加载多个文档；如果以后要像 WorkBuddy 那样在会话里 @ 多个文档，建议把文件选择做成 @ 引用 / 工具检索，而不是把所有文档内容拼进上下文
- 会话只在发送消息、回答结束、重命名 / 删除时写盘；回答流式输出中途直接关闭 / 隐藏窗口时，这次回答可能来不及保存（用户提问会保存）；会话记录的是文件绝对路径，文件被移动 / 重命名后旧会话会打不开（可手动删除该条）
- 公式渲染用 KaTeX 而不是 MathJax：速度和体积更好，但 `\label` / `\ref` 交叉引用这类 LaTeX 惯用法不支持
- 块级 HTML 内部**不再解析 Markdown**（和 Typora / CommonMark 一致），`<details>` 里想写加粗就写 `<b>` 或 `<strong>`
- `style` 属性只保留排版相关声明（颜色、字号、对齐、宽高等），`url()`、`position`、`behavior`、`expression` 一律丢弃 —— 内联 HTML 是当内容渲染的，不该能注入样式表或定位层
- PDF 批注会写入 PDF 文件本身，同时保留 `.ainotes/pdf/` 侧车 JSON 作为编辑数据源；第一次写入前原 PDF 会备份到 `.ainotes/pdf/backups/`（只备份一次，之后不再更新）。带加密保护的 PDF 无法写入（会提示，批注仍保存在侧车 JSON）；PDF 正被其它阅读器占用时写入失败也会提示，关闭占用后重新编辑一次即可
- 写入 PDF 时用 pdf-lib 整份重写文件，可能让 PDF 的数字签名失效；特别大的 PDF（上百 MB）每次保存会有短暂卡顿，目前没有做增量更新
- 只写入/维护 AiNotes 自己产生的注解；在其它阅读器里对同一份 PDF 新加的批注，本应用不会读取回来显示（以侧车 JSON 为准）
- PDF 右侧「笔记」页签默认绑定同目录同名的 `‹PDF名›.md`：如果该目录已经有同名 Markdown 文件，会直接当作这篇 PDF 的笔记打开；「切换笔记」打开的其他 Markdown 只在本次打开 PDF 期间有效，切换 PDF 或重启后回到同名笔记（不会修改/移动其他笔记，编辑与合并都直接写回原文件）
- 「合并到同名笔记」是**追加**（不会覆盖同名笔记原有内容），每次点都会再追加一次；如果只想把部分内容并入，可先在编辑器里删掉不需要的段落再合并
- PDF 右侧 AI 对话同样进入会话历史并可恢复；每次只把当前页原文（过长时截取选中附近 6000 字）和选中片段发给模型，不会上传整份 PDF
- Token 用量与耗时依赖服务在流末尾返回 usage（请求带 `stream_options.include_usage`）：不支持的服务不会显示用量徽标；模型用时 / TTFT / TPS 是客户端按收到分片的时间测的，包含网络等待，不等于服务端计费口径；个别服务若因 `stream_options` 返回 400，需要换用兼容该字段的服务或模型
- 右键菜单目前只挂在编辑器正文与图片上；文件树菜单沿用原有实现（已升级成同一套支持子菜单的组件）
- 「复制图片」写入剪贴板的统一是位图：SVG / WebP 会在复制时被栅格化成 PNG（最大边 4096px），SVG 的矢量性不会保留；远程 `http(s)` 图片会先下载再写入，下载失败会提示
- 「插入图像」和粘贴图片都会真的把图片复制进配置的保存目录，原图删除不影响笔记里的图片；默认是笔记同目录 `assets/`，可在「图片保存位置」里改
- 自定义目录（笔记库外）的图片只在它仍是当前「自定义保存目录」时能显示；把保存位置切回其它模式后，旧笔记里指向该目录的图片会因为路径保护而加载失败（文件本身还在，切回自定义目录即可恢复）
- 库外图片按相对路径引用（跨盘符时是绝对路径），整个笔记库连同自定义目录一起搬走时相对路径仍有效，但如果是绝对路径需要手动改 Markdown 或重新粘贴
- 粘贴只识别图片（截图、复制的图片文件、HTML 里内嵌的 `data:image/...`）；直接粘贴网页富文本里带外链 `<img src="http://...">` 的内容不会自动下载图片
- PDF 选区按文本层字符偏移存（`page:start:end`），跨页选区目前不支持（选到页尾就停）；扫描版（无文本层）PDF 暂时只能看，不能划线
- HTML 沙箱预览用 `sandbox="allow-scripts allow-forms allow-modals"`（**不含** `allow-same-origin`）：页面脚本能正常运行，但拿不到应用页面、`window.native` 和同源存储，`localStorage` 这类同源 API 会报错；页面里的相对路径资源只允许读取笔记库内的文件，库外路径会被协议拦截；需要弹窗 / 下载 / 跳转新窗口的页面请用「用系统默认程序打开」
- 纯文本 / 代码文件按 UTF-8 读写且整体载入编辑器，超过 12MB 的文件会提示改用系统默认程序打开；图片预览超过 60MB 同样提示
- 代码文件的右键菜单只保留剪切 / 复制 / 粘贴 / 删除 / 全选，不提供 Markdown 元素操作；代码里不做自动补全、跳转定义或格式化
- 图片预览的缩放只在本次查看内有效，切换文件或重开窗口后回到「适应窗口」；不提供图片编辑与旋转；`Ctrl` 滚轮与工具条缩放会改 `zoom` 状态，不写回原图
- 代码 / 纯文本页只缩放字号，不缩放行号 / 界面其它元素；长行仍然横向滚动，不提供「适合宽度」自动换行
- HTML 预览缩放依赖注入的 helper 设置页面根元素 `zoom`；页面禁用脚本或 helper 被清掉时无法测量宽度，会提示「无法测量页面宽度」，此时手动 `−` / `+` / `Ctrl+滚轮` 仍可用（缩放指令也依赖 helper）。「适合宽度」按 body 直接子元素的最大宽度计算，若页面用通栏页眉/背景（宽度等于视口）包着窄正文，会被当成内容已满宽而保持 100%
- HTML 预览的选区上报依赖注入的 `DOC_HELPER_JS`（`<script data-ainotes-helper="1">`），页面自身脚本执行 `document.open()` 或整页重写 DOM 后 helper 可能失效，重新加载即可恢复
- AI 文件助手的写操作审批卡片只在本次运行内有效：审批挂起时关闭窗口、切换笔记库或点击停止，都会按拒绝处理，需要重新发起
- AI 文件助手的「自动允许写操作」只记在面板内存中，每次重新打开面板 / 重启应用都会恢复为默认的「需要审批」；审批只针对单次工具调用，没有路径白名单或按目录授权
- AI 文件助手只提供库内文件读写和打开能力，不执行 shell 命令、不运行代码、不访问网络；`read_file` 单次最多读 2MB / 24000 字符，`write_file` 单次上限 5MB，`search_text` 单文件最多 1MB；二进制文件、隐藏目录、`node_modules`、`.ainotes` 会被跳过
- AI 文件助手的对话历史只在面板内存里（最近 16 条参与模型上下文，界面上保留全部本次消息），切换文件时 `AgentPanel` 以 `key={currentFile}` 重新挂载并清空；当前文件上下文最多 8000 字符节选，超长时围绕选区 / 光标附近截取
- AI 文件助手修改当前打开的文件时，编辑器里的未保存修改会先被 `beforeRun` 落盘，然后以磁盘内容为准重载编辑器（会丢弃 AI 修改期间的本地未保存输入）；对同一文件的并发修改没有做合并或冲突提示
- 工具调用最多 12 轮：复杂任务（例如逐个读 20 个文件再总结）可能提前结束，需要分步发起或在下一轮继续
- 内嵌浏览器用的是 Electron 自带的 Chromium（`WebContentsView`），不是系统 Chrome / Edge：某些依赖 Widevine（DRM 视频）、特定扩展或强指纹校验的站点可能无法正常播放 / 登录；登录态存在 `persist:ainotes-web` 分区里，与系统浏览器互不相通，清除应用数据会一起清掉
- 网页视图是原生子视图，永远盖在网页 DOM 之上：浏览时应用自己的弹窗（AI 设置、图片设置、快速打开、搜索、菜单）会临时隐藏网页视图（显示为空白），关闭弹窗后恢复；toast 改在顶部显示、状态栏改为显示浏览信息；左侧栏与右侧 AI 面板在 DOM 层，不受影响
- 网页 AI 每次提问都会重新读取当前页面 `innerText`（最多 30000 字），提示词里截取 6000 字；页面是纯 canvas / 视频 / 需要滚动加载的内容可能抓不到正文，登录墙、PDF 内置阅读器里的文字也抓不到（此时可在页面里手动选中文字再问）
- 浏览器的前进 / 后退 / 刷新 / 查找等操作只作用于当前活动标签；关闭标签页会销毁其视图与页面状态（无法撤销恢复）；最多同时开 16 个标签页
- 下载文件直接落到系统下载目录且不做进度面板（可在左侧「下载记录」里打开文件 / 所在文件夹）；下载完成事件在应用关闭后不保留历史（记录存在 `config.json`，最多 50 条）
- 浏览器不提供扩展安装、代理设置、书签导入导出与密码管理；页面权限默认拒绝（仅剪贴板写入与全屏），需要摄像头 / 麦克风 / 定位的站点会失败
- 网页里的右键菜单由主进程接管，和系统 Chrome 的菜单项不完全一致（保留问 AI / 解释 / 翻译、编辑操作、导航与复制链接 / 图片地址）
- dsh 引擎首次启动需要 10–16 秒预热（加载 600+ 个包），之后常驻复用；「停止」会结束运行时进程，下一次发送要重新预热并 resume 会话，所以停止后立刻再发消息会有一次冷启动等待
- dsh 走 Anthropic Messages 协议（`POST …/v1/messages` + SSE 事件，`x-api-key` 鉴权）：DeepSeek 官方地址自动用 `https://api.deepseek.com/anthropic`，第三方网关自动用「接口地址去掉 /v1」作为根地址，也可在 AI 设置里单独填写「dsh 接口地址（Anthropic 兼容，可选）」；网关若不支持该协议或只接受 `Authorization: Bearer` 鉴权，dsh 会握手失败，此时请切回「内置 Agent」或更换网关地址；`web_search` 默认走内置本地搜索服务（抓 Bing，不依赖网关），AI 设置里可切到「DeepSeek 服务端搜索」（需要官方接口或支持该能力的网关）
- dsh 引擎依赖的 `vendor/`（Node 24 + dsh 依赖）约 633 MB、4.2 万个文件，会让免安装版体积明显增大；当前锁定 dsh `0.3.0-rc.3` 预览版，升级需要重新 `npm install --omit=dev` 到 `vendor/dsh` 并回归 patch 里的插件 id
- dsh 引擎下的审批只有「本次会话的只读 / 可写」两档（由「自动允许写操作」控制，切换会持久化到该 dsh 会话），没有内置引擎那样逐次审批的细粒度；`ask_user_question` 工具已在 patch 里禁用（主进程收到 `user-question/ask` 会直接回 `{ cancelled: true }`）
- dsh 引擎的会话记录在 `userData/dsh-home/` 下，与 `sessions.json` 是两套数据：删掉 `dsh-home` 后历史会话仍显示在左侧列表，但接着追问时 dsh 侧上下文会丢失（表现为重新开始一段新对话）
- dsh 引擎不执行 shell 命令（`bash` / `pwsh` 工具已禁用），联网能力仅限 `web_search` / `web_fetch`；默认的本地搜索服务（`DEEPSEEK_SEARCH_BASE_URL=http://127.0.0.1:<随机端口>/v1`）依赖系统能访问 `bing.com` / `cn.bing.com`，搜索结果条目与摘要质量取决于 Bing 返回，且不返回网页全文（需要全文时模型会继续用 `web_fetch`）；若 Bing 不可达可切回「DeepSeek 服务端搜索」
- 对话粘贴的图片仅支持 PNG / JPEG / WebP / GIF，单条消息最多 4 张、单张 ≤ 8 MB；图片保存在 `userData/agent-uploads/`，不写进笔记库，删除应用数据会一起清掉；模型是否真的能看懂图片取决于所配置的模型与网关（内置引擎要求网关支持 OpenAI 的 `image_url` 多模态消息，dsh 引擎会按当前模型名声明图片输入能力，但第三方网关若把图片块过滤掉则无法读图）
- dsh 引擎与模型无关的会话历史里只保存图片路径（用于界面展示），恢复会话后 dsh 侧仍保留图片块；内置引擎重放历史时只带文字并注明「附带 N 张图片」，不会重新发送旧图片
