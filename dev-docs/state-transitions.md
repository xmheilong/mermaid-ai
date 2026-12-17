# 运行机制：文档（实例）与侧边栏状态转换

面向开发者的内部状态说明，对应代码约 v1.11.8 的实现。用户视角里的「Mermaid 图实例」在代码里就是 workspace 的一个**文档**；本文说明文档之间如何切换、画布/代码/对话如何并排，以及哪些状态跟着文档走、哪些是全局的。

## 一句话模型

- 工作区（`useWorkspace`）持有文档列表 `docs` 和唯一激活的 `activeId`；同一时间只有一个文档在屏幕/编辑区生效。
- 每个文档各自拥有：Mermaid 源码、撤销/重做历史、AI 对话线程、AI 输入框草稿。
- 布局是三栏：左侧形状栏（`paletteOpen`）、中间「画布 + 文档标签栏 + 底部代码面板」、右侧 AI 对话（`sideOpen`）。画布与代码上下分栏、同时可见，代码面板可拖高与折叠（`codeOpen` / `codeHeight`）。
- 右侧栏不再有标签：AI 对话常驻。元素属性检查器（`Inspector`）位于代码面板内部右侧（代码编辑器旁），由 `inspectorOpen` 开关控制：开关打开时选中元素弹出、点击空白隐藏；面板头部隐藏按钮把开关关掉，之后点击元素不再弹出；开关关闭或当前无选中元素时同侧常驻“属性”竖条按钮，点击切换开关（`graph:inspector` 持久化，打开态高亮）。显式重命名/编辑标签会打开开关、展开代码坞并聚焦标签字段。
- 系统提示词是**全局设置**（`useAiPrompt`，持久化到 `localStorage` 的 `graph:ai-prompts`）：每个工作模式（从0开始/优化/问答）一份提示词，模式选择器在对话输入条上，提示词本身在工具栏溢出菜单的「设置…」弹窗里按模式编辑；不按文档拆分。
- 文档切换时，运行中的 AI 生成会被中止；未完成的回答不会落盘。AI 对话与撤销历史只在内存中，刷新即丢；文档源码会持久化。

## 术语与代码映射

| 用户/讨论中的说法    | 代码中的对应                                                                                      | 位置                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 实例、Mermaid 图     | 文档 `DocMeta`（`id` / `name` / 文件绑定 / `savedCode`）                                          | `src/workspace.ts`、`src/documents.ts`                             |
| 实例列表、当前实例   | `useWorkspace`: `docs[]` + `activeId`                                                             | `src/workspace.ts`                                                 |
| 新建 Mermaid 图      | `createDoc(kind?)`（工具栏新建图表 / 标签栏 `+`）                                                 | `src/documents.ts`                                                 |
| 切换 Mermaid 图      | `switchTo(id)`（标签栏、文档列表、命令面板）                                                      | `src/documents.ts`                                                 |
| 把回答另存为新图     | `createDocFromCode(code)`（整体图下方的「另存为新图」按钮）                                       | `src/documents.ts`、`src/components/AiPanel.tsx`                   |
| 应用回答的整体图     | `aiApply(turnId)` → `applyCode(code, { record: true })`（整体图下方的「应用」按钮，局部图无按钮） | `src/store.ts`、`src/components/AiPanel.tsx`                       |
| 画布、Mermaid 图     | 中央 `CanvasView`（`CanvasPanel`）+ 文档标签栏                                                    | `src/components/CanvasView.tsx`、`src/components/DocumentTabs.tsx` |
| 代码（Mermaid 源码） | 画布列底部的 `CodePanel` 代码坞                                                                   | `src/components/CodePanel.tsx`、`src/layoutStore.ts`               |
| 对话                 | 右侧栏常驻的 `AiPanel`                                                                            | `src/components/AiPanel.tsx`、`src/App.tsx`                        |
| 元素属性检查器       | 代码面板右侧 `Inspector`                                                                          | `src/components/Inspector.tsx`                                     |
| 提示词内容           | `useAiPrompt.prompts[mode]` / `mode` / `draft`                                                    | `src/ai/prompt.ts`                                                 |
| 提示词编辑入口       | 溢出菜单「设置…」弹窗里的 `PromptPanel`（按模式切换编辑）                                         | `src/components/SettingsDialog.tsx`                                |
| 对话线程 / 输入草稿  | `aiTurns` / `aiDraft`（按文档 id 暂存）                                                           | `src/store.ts`                                                     |

## 状态归属与生命周期

| 状态                                                       | 所属                                              | 作用域   | 持久化                                                                | 切换文档时                                 |
| ---------------------------------------------------------- | ------------------------------------------------- | -------- | --------------------------------------------------------------------- | ------------------------------------------ |
| 文档源码 `code`                                            | `useGraphStore.code`，落盘到文档                  | 每文档   | `graph:doc:<id>`（嵌入模式下仅内存）                                  | 旧文档写回；新文档读入                     |
| 撤销/重做                                                  | `histories`（闭包内 `Map<docId, {past,future}>`） | 每文档   | 否（仅内存）                                                          | 暂存旧文档；换入新文档栈（`swapHistory`）  |
| AI 对话线程 `aiTurns`                                      | `useGraphStore.aiTurns`，暂存于 `aiThreads` Map   | 每文档   | 否（仅内存）                                                          | 旧文档暂存；新文档恢复；运行中生成被 abort |
| AI 输入草稿 `aiDraft`                                      | `useGraphStore.aiDraft`，暂存于 `aiDrafts` Map    | 每文档   | 否（仅内存）                                                          | 旧文档暂存；新文档恢复                     |
| AI 高亮 `aiHighlight`                                      | `useGraphStore`                                   | 当前屏幕 | 否                                                                    | 切换时清空                                 |
| 代码坞开关/高度 `codeOpen` / `codeHeight`                  | `useLayoutStore`                                  | 全局     | `graph:code-dock`                                                     | 保持不变                                   |
| 侧边栏开关/宽度                                            | `useLayoutStore`                                  | 全局     | `graph:panels` / `graph:layout`（宽屏）                               | 保持不变                                   |
| 提示词模式与各模式提示词 `mode` / `prompts` / 草稿 `draft` | `useAiPrompt`                                     | 全局     | `prompts` 编辑过的模式与 `mode` 存 `graph:ai-prompts`；`draft` 仅内存 | 保持不变，所有文档共用                     |
| AI 模型 `aiModel`、`aiOpen`                                | `useGraphStore`                                   | 全局     | 否                                                                    | 保持不变                                   |

## 一、布局与面板状态机

画布与代码坞上下并排、右侧栏与它们水平并列：三块同时可见。代码坞折叠后只剩标题栏；右侧栏关闭时画布列占满剩余宽度。提示词不再占视图位置，只在设置弹窗中编辑。

```mermaid
stateDiagram-v2
  direction LR
  state Layout {
    CodeOpen : 代码坞展开
    CodeClosed : 代码坞折叠（只剩标题栏）
    SideOpen : 右侧栏显示（对话）
    SideClosed : 右侧栏关闭
    [*] --> CodeOpen
    CodeOpen --> CodeClosed : 点击折叠按钮
    CodeClosed --> CodeOpen : 点击展开按钮
    SideOpen --> SideClosed : 工具栏右侧开关
    SideClosed --> SideOpen : 工具栏右侧开关 / "对话"
  }
  Settings : 设置弹窗（系统提示词）
  [*] --> Settings : 溢出菜单「设置…」
  Settings --> [*] : 关闭 / Esc
%% graph:positions {"Layout":{"x":12,"y":36,"w":760,"h":320},"CodeOpen":{"x":60,"y":120},"CodeClosed":{"x":60,"y":230},"SideOpen":{"x":420,"y":120},"SideClosed":{"x":420,"y":230},"Settings":{"x":840,"y":120}}
%% graph:arranged
```

要点：

- 工具栏左侧两个图标按钮分别切换形状栏（`paletteOpen`）与右侧栏（`sideOpen`）：图标按侧别固定（panel-left / panel-right），面板显示时对应侧栏区域填充、隐藏时只描边。
- 窄屏（≤900px）下形状栏与右侧栏退化为抽屉；代码坞仍留在画布列底部，可折叠。
- `AiPanel` 在右侧栏挂载一次（懒加载），不再随标签卸载；`Inspector` 在代码坞展开且 `inspectorOpen` 为真且有选中元素时渲染，否则显示右侧竖条开关按钮。
- `PromptPanel` 只在 `SettingsDialog` 打开时挂载；草稿与保存值仍在全局 `useAiPrompt` 中，关闭弹窗不丢已保存内容。

## 二、文档（实例）级状态转换

```mermaid
stateDiagram-v2
  direction TB

  state "激活文档 A" as A {
    state "源码 A / 历史 A / 对话 A / 草稿 A" as AState
  }
  state "激活文档 B" as B {
    state "源码 B / 历史 B / 对话 B / 草稿 B" as BState
  }

  [*] --> A : loadWorkspace 恢复（或迁移旧的单图数据）
  A --> B : switchTo(B)
  B --> A : switchTo(A)
  A --> B : createDoc()（新建空文档并切换）
  A --> B : createDocFromCode(code)（回答另存为新文档，并继承当前对话）
  A --> A : 编辑 / 撤销重做 / 生成（仅影响 A）
  B --> B : 编辑 / 撤销重做 / 生成（仅影响 B）

  note right of A
    删除当前文档：从剩余文档中选最近更新者激活；最后一个被删则新建空文档
    删除非当前文档：仅移除其源码与索引，不影响当前视图
  end note
```

### 新建 / 切换到文档时 `switchTo` 的实际步骤

```mermaid
flowchart TB
  U["调用 switchTo(id)（标签栏 / 文档列表 / 命令面板）"] --> Q{"id 与当前 activeId 相同？"}
  Q -->|是| NoOp["直接返回，不改任何状态"]
  Q -->|否| Cap["captureActive()：把当前源码写回 graph:doc:&lt;旧id&gt;，并保存文件绑定/名称/保存基准"]
  Cap --> Active["activeId := 目标 id，写回工作区索引 graph:workspace"]
  Active --> Swap["swapHistory(旧id, 新id)"]
  Swap --> Abort["若 id 变化：aiRun.abort() 中止旧文档进行中的生成"]
  Abort --> Stash["aiThreads / aiDrafts 暂存旧文档的对话与草稿"]
  Stash --> Restore["aiDocId := 新id；aiTurns := 新文档线程；aiDraft := 新文档草稿；清空 aiHighlight"]
  Restore --> Bind["adoptBinding(目标文档)：替换文件绑定（路径 / handle / savedCode / 名称）"]
  Bind --> Load["applyCode(readDocCode(新id) ?? SAMPLE, record:false)：重绘画布，不写入新文档撤销栈"]
  Load --> Done["完成：屏幕显示目标文档"]
```

要点：

- 切换顺序是「先保存旧文档，再切内存归属，再载入新文档」，撤销历史与对话都在 `swapHistory` 一步完成换入换出。
- `applyCode(..., { record: false })` 表示切换本身不会在目标文档的撤销历史里留下一步。
- 运行中的生成通过 `AbortController` 中止；被中止的半成品回合会被移除，不进入任何文档的线程。
- `createDoc(kind?)` 与 `createDocFromCode(code)` 走相同的 `swapHistory` + `applyCode` 路径；区别在于新文档源码（SAMPLE / 指定类型的 `NEW_DIAGRAM` / 回答代码）、是否 `forceLayout`，以及 `createDocFromCode` 会把调用时的 `aiTurns` 数组赋给新文档（原文档已由 `swapHistory` 暂存，仍保留自己的对话；新文档草稿从空开始）。
- 注意：`useGraphStore.newDiagram(kind)` 是「替换当前文档的源码」，不是新建文档；新建文档的入口是 `createDoc`。

## 三、删除与清理

- `deleteDoc(id)`：移除 `graph:doc:<id>` 源码缓存与磁盘监视；若删的是最后一个文档，会立刻 `createDoc()` 建一个空白文档，保证工作区始终有激活文档。
- 若删的是当前激活文档且还有剩余：按 `updatedAt` 选最近更新的剩余文档，经 `switchTo` 激活。
- 若删的是非激活文档：只更新剩余列表与索引，不动当前视图。
- 嵌入模式（VS Code webview / `?embed=1`）下宿主文档 `hostDocId()` 不可删除。
- `aiClear`：清空当前文档对话的同时删除 `aiThreads` 中对应条目，避免切走再切回时旧线程复活。

## 四、不变量与常见误区

- 同一时间只有一个 `activeId`；界面上的源码、画布、`Inspector` 只反映激活文档。
- 对话常驻右侧栏、代码坞常驻画布列底部，二者不互斥；折叠/关闭任一都不丢各自内容（对话在 store，代码坞内容在 store，提示词草稿在全局 `useAiPrompt`）。
- 「新建 Mermaid 图」会得到一份独立的新文档：空对话、空草稿、独立源码与独立撤销栈；但系统提示词仍是全局共享设置，不是每个实例一份。
- 「切换 Mermaid 图」是整份文档（源码 + 对话 + 草稿 + 撤销栈）一起换入；不是同一个图里只换内容。
- 代码坞折叠状态与高度是全局视图状态（`graph:code-dock`），切换文档不会重置；刷新后保持。
- 对话线程、输入草稿、撤销历史均为内存态：刷新页面或关闭程序后不会恢复；只有源码、当前提示词模式和各模式编辑过的提示词会持久化（`graph:ai-prompts`）。

## 关键代码索引

- `src/workspace.ts`：文档列表、`activeId`、索引与单文档源码存储、嵌入模式。
- `src/documents.ts`：`switchTo`、`createDoc`、`createDocFromCode`、`duplicateDoc`、`deleteDoc`、`captureActive`、`adoptBinding`。
- `src/store.ts`：`swapHistory`、`aiGenerate`/`aiCancel`/`aiClear`、`histories`/`aiThreads`/`aiDrafts`、`aiOpen`。
- `src/layoutStore.ts`：`codeOpen`/`codeHeight`、`sideOpen`/`paletteOpen`、宽度与抽屉断点。
- `src/ai/prompt.ts`：工作模式（从0开始/优化/问答）与各模式默认提示词、持久化与有效值回退。
- `src/components/CodePanel.tsx`：代码坞（编辑器栏、折叠/拖高、预览弹窗）。
- `src/components/AiPanel.tsx`：右侧栏常驻对话面板（懒加载）。
- `src/components/SettingsDialog.tsx`：设置弹窗（系统提示词）。
- `src/components/Inspector.tsx`：代码面板右侧的元素属性检查器，按选中元素显示，头部按钮可隐藏。
- `src/layoutStore.ts`：`inspectorOpen`（默认显示，存 `graph:inspector`）。
