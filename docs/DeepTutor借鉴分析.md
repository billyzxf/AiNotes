# DeepTutor 借鉴分析（面向 AiNotes）

> 仓库：<https://github.com/HKUDS/DeepTutor>　许可证：Apache-2.0
> 本地克隆：`.refs/DeepTutor`（232MB，已加入 `.gitignore`）

---

## 一、先看清定位差异

| | DeepTutor | AiNotes |
| --- | --- | --- |
| 目标 | AI 家教产品（伴读、题库、知识库、学习路径） | 本地 Markdown 笔记本 + AI 伴读 |
| 形态 | Python 后端（18M）+ Next.js 前端（31M）+ Electron 壳 | 纯 Electron，渲染进程打包成静态文件 |
| 核心抽象 | agent-native：Tools（单发工具）+ Capabilities（多阶段接管一轮对话） | 单机单用户，无后端 |
| 笔记存储 | BlockNote JSON（块结构） | 原生 `.md` 文件 |

**结论：整体架构不能照搬**（重、依赖 Python 运行时和服务进程，会毁掉"免安装绿色版"这个优点），
但它里面有 **6 个高内聚、几乎零依赖的小模块**，逻辑可以直接搬到 JS 里用。

---

## 二、强烈建议借鉴（高价值 / 低成本）

### 1. `deeptutor/capabilities/obsidian/vault.py`（341 行）— Markdown 库语义层

它把"一个 Markdown 笔记库该有的行为"写成了一个纯函数集合，只依赖 `pathlib + re + yaml`：

- `resolve_note()`：既能按路径解析，也能像 Obsidian 链接那样按**裸文件名**全库匹配（先精确后忽略大小写）
- `split_frontmatter()`：拆 YAML frontmatter，YAML 写坏了也不抛错
- `outgoing_links()` / `backlinks()`：`[[wikilink]]` 出链与反向链接
- `collect_tags()`：行内 `#tag`（支持 `#a/b`）与 frontmatter `tags` 合并计数
- `search_notes()`：标题+正文子串搜索，带命中上下文片段
- `_safe_join()`：拒绝任何越出库根的路径

**AiNotes 现状**：只有文件树 + 读写 + 全文搜索，缺双链、反向链接、标签、frontmatter。
这四个能力补上之后，笔记之间才有"关系"，AI 伴读也才有上下文可依。

**两条值得抄的设计**：
- **读宽松、写严格**：读用 `errors="replace"` 容忍坏字节（一个坏文件不能中断全库操作）；
  写回前用严格解码，宁可报错也不把 U+FFFD 写进用户文件
- **写入只做增量**：`create_note` / `append_note` / `set_property`，没有"原地改写正文"的入口 —— AI 误操作也不会毁掉原文

### 2. `deeptutor/notes/proposals.py`（225 行）— AI 改笔记的「提案 → 审核」机制 ★最关键

AI 直接改用户文件是危险的，它用一套很克制的机制解决：

- AI 只能**创建提案**（`insert` / `replace` / `delete` / `comment`），不能直接落盘
- 每条提案锚定一个 block，并记录 `original` 快照；用户点"接受"时再比对一次
- **乐观并发**：提案带上 `expected_original`，若用户在此期间改过该块 → 抛 `RevisionConflict`，要求重新读取
- **幂等**：`source_turn_id` 相同且同一 block 的提案直接复用，重跑一轮不会刷出重复建议
- **配额**：待审 ≤ 100 条、历史保留 500 条、单条正文 ≤ 20 万字符
- 接受时保留子结构、保持块 ID 稳定（链接和其他待审提案的锚点不失效）

**AiNotes 适配**：我们没有 block id，改用 **「文本区间 + 原文哈希」** 做锚点；
CodeMirror 自带 change mapping，可以让锚点跟着用户后续编辑自动平移，冲突检测同样成立。

### 3. `deeptutor/reading/_grounding.py`（115 行）— 伴读的「选区 + 上下文窗口 + 引文校验」

这是"选中文字问 AI"最该先抄的一段：

- `normalized_with_map()` / `selection_range()`：先精确匹配，失败则**空白归一化后再匹配**，并保留每个输出字符到原文下标的映射 —— PDF 换行、缩进差异都能定位回原文
- `grounding_context()`：以选区为中心截一个**有上限的窗口（6000 字符）**，而不是把整篇笔记塞给模型
- `evidence_key()`：把引文做归一化（丢掉纯行号行、空白、连字符）后比对，用来回答"**这句真的是原文说的吗**" —— 直接防幻觉
- `grounded_prompt()`：所有伴读动作统一发 `{selection, surrounding_context}` 这一个 JSON

**AiNotes 用法**：选中文字 → 提问 / 解释 / 续写，走这套；AI 回答里的引文可以点击跳回原文位置。

### 4. `deeptutor/co_writer/edit_agent.py`（409 行）— 三动作 + 可选外部参考 + 审计

- 动作固定为 `rewrite` / `shorten` / `expand`，外加一句用户指令；提示词契约是"**只输出改写后的正文，不要引号和解释**"
- 可选注入参考上下文（知识库 / 网页搜索），取不到就**降级为普通改写**，不报错中断
- 每次操作写审计历史：原子写入（崩溃不损坏）、最多 200 条、单字段截断 20000 字符；工具调用的原始返回另存文件留痕

**AiNotes 用法**：AI 面板的"润色 / 扩写 / 缩写"直接照这个协议做；
操作历史天然对应"AI 改了什么、可以撤销"。

### 5. `deeptutor/reading/knowledge_capture.py`（177 行）— 划线批注 → 结构化笔记

- 把阅读时的划线/批注按**大纲标题分组**输出 Markdown：引用块（原文）+ 自己的批注 + 来源标注（材料名 + 定位 + 批注 ID）
- 交给 LLM 的材料有字符预算（每份 12000 字符）并按块截断，不会失控
- 严格校验"批注必须属于这个阅读工作区"，防止串库

**AiNotes 用法**：伴读产生的划线一键"整理成笔记"，每条都带来源，可回溯。

### 6. `apps/desktop/src/window-bounds.mjs`（32 行）+ `content-zoom.mjs`（51 行）— Electron 细节

`restoreWindowBounds()` 的做法很稳：遍历所有显示器，按**与工作区重叠面积**挑最合适的一块，
并要求标题栏可见、水平重叠 ≥ 120px，最后把窗口尺寸夹回该工作区内。
纯函数、极易测试。

**AiNotes 现状**：窗口写死 1280×820，不记忆位置。直接移植这两个文件即可。

---

## 三、借鉴思路即可，不要照搬代码

| 模块 | 值得学的点 |
| --- | --- |
| `deeptutor/notes/blocks.py`（321 行） | **AI 生成内容入库前必须过白名单校验**：链接协议只允许 `https:` / `mailto:` / 相对路径 / 页内锚点，嵌套 ≤ 16 层，块 ≤ 10000，页面 ≤ 4MB。AiNotes 的 AI 插入内容同样要防 `javascript:` 这类链接 |
| `deeptutor/capabilities/obsidian/tools.py`（399 行） | 把库操作暴露给 LLM 的写法：工具描述写清"什么时候该用"、参数带默认值、错误转成用户能看懂的句子、未连接库时返回明确的"未连接"而不是空结果 |
| `deeptutor/services/llm/`（40+ 文件） | 整体太重，但挑三个思想：**错误映射**（把厂商报错翻译成人话）、**用量记账**（token 花费可见）、**故障转移**（多厂商自动切换） |
| `deeptutor/services/rag/`（lightrag / graphrag / pageindex…） | 对本地笔记是杀鸡用牛刀。AiNotes 已有全文搜索，初期"搜索 + 选区上下文"就够；等笔记量上来再考虑向量索引 |

---

## 四、明确不建议借鉴

1. **整体 agent-native 架构**（TurnEngine / CapabilityRegistry / StreamBus）：为多入口（CLI / WebSocket / SDK）和长任务设计，单机单用户引入只会增加复杂度
2. **Next.js + Python + Electron 三层结构**：引入 Python 运行时会直接毁掉"免安装绿色版"
3. **BlockNote 块编辑器**：用它意味着笔记存成 JSON，会失去"用 Typora / Obsidian 随时打开"这个核心卖点
4. 仓库里 62M 的 `docs/`、13M 的 `tests/`：不需要

---

## 五、建议落地顺序

1. **AI 伴读最小闭环**：移植 `_grounding.py`（选区 + 窗口 + 引文校验）+ `edit_agent` 的三动作协议；AI 消息用 `react-markdown + remark-gfm` 渲染
2. **AI 改笔记的安全层**：`proposals.py` 的提案-审核 + 冲突检测 —— 这是 AI 写用户文件前最该先立的护栏
3. **补齐 Markdown 库语义**：`vault.py` 的双链 / 反向链接 / 标签 / frontmatter（大纲和搜索已有，缺的是"关系"）
4. **体验细节**：`window-bounds` / `content-zoom`

---

## 六、合规提醒

- 仓库为 **Apache-2.0**，可以借鉴与移植；建议在 AiNotes 的 README 里保留致谢与版权声明
- 仓库带 `THIRD_PARTY_NOTICES.md`，若直接拷贝代码片段，需确认不牵入额外依赖
- 克隆目录 `.refs/DeepTutor` 有 232MB 且位于 WPS 同步目录内，**建议移到同步目录之外**（例如 `C:\Users\DT-Liuxiangfei\WorkBuddy\refs\`），避免被网盘上传
