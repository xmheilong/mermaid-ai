<p align="center">
  <img src="public/logo.svg" alt="Mermaid MCP Canvas" width="120">
</p>

# Mermaid MCP Canvas — Mermaid 图表的可视化编辑器

[English](README.en.md) | 简体中文

一个 draw.io 风格的图表编辑器，**与 Mermaid 代码双向同步**。既可以可视化编辑
（拖拽、连线、重命名），也可以直接编辑 Mermaid 文本——两边互相更新。选中画布上的
节点或连线，它在源码中的那几行会**立即高亮**；反过来，光标停在某行源码上，画布上
写在这一行的节点或连线就**被选中**（不在视野内会自动带过来）。改代码，画布跟着变；
拖画布，代码跟着改。因为文档本身就是标准 Mermaid，LLM 可以把它当纯文本来生成、阅读
和修改，而它们产出的任何图表都能直接在画布上打开。

整个程序跑在你自己的机器上——浏览器里、桌面应用里，或者 VS Code 里。没有服务器、
没有账号，什么都不会离开你的电脑。把 `dist/` 目录放到任意静态文件服务器上即可自托管。

> 本仓库是 [Archyne](https://github.com/archyne/archyne)（作者 Dario / naxeris，MIT 协议）
> 的修改版（fork），由 xmheilong 维护；原始版权声明见 [LICENSE](LICENSE)。

<p align="center">
  <a href="https://github.com/xmheilong/mermaid-mcp-canvas/actions/workflows/ci.yml"><img src="https://github.com/xmheilong/mermaid-mcp-canvas/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT"></a>
</p>

## 立即体验

**[打开在线演示 →](https://xmheilong.github.io/mermaid-mcp-canvas/)** —— 就是同一个静态构建，直接在
浏览器里跑。不上传任何东西。

或者本地运行，无需克隆、无需构建：

```sh
npx mermaid-mcp-canvas                 # 打开 http://localhost:4173
npx mermaid-mcp-canvas diagram.mmd     # …并载入一张已有的图
```

或者装进你正在用的编辑器里：

```sh
code --install-extension xmheilong.mermaid-mcp-canvas
```

Mermaid MCP Canvas 注册为 `.mmd` 的可选编辑器，文件仍归 VS Code 管——它的脏点、撤销、保存、
与 `HEAD` 的 diff 都不变。Markdown 里的 ` ```mermaid ` 代码块上方会出现
**Open on canvas** 按钮——Mermaid 图大多住在 Markdown 里：图就地在画布上编辑，
文档其余部分原样不动。扩展已上架
[Marketplace](https://marketplace.visualstudio.com/items?itemName=xmheilong.mermaid-mcp-canvas)
和 [Open VSX](https://open-vsx.org/extension/xmheilong/mermaid-mcp-canvas)（适用于 VSCodium、
Cursor、Windsurf、Gitpod 和 Theia）。

Windows、macOS 和 Linux 的桌面构建附在每个
[release](https://github.com/xmheilong/mermaid-mcp-canvas/releases/latest) 页面。它们**尚未做代码
签名**——Windows 会警告，macOS 需要一条 `xattr` 命令——每个 release 页面都有说明；
网页版和 `npx mermaid-mcp-canvas` 则完全没这个问题。

<p align="center">
  <img src="docs/images/editor-flowchart-light.png" alt="Mermaid MCP Canvas 正在编辑一张流程图：左侧形状面板，中间画布，右侧 Mermaid 源码" width="100%">
</p>

<table>
<tr>
<td width="50%">
<img src="docs/images/editor-architecture-dark.png" alt="一张带 Cloudflare、AWS、Node.js、Redis 和 Postgres 厂商图标的架构图，分组在 VPC 里" width="100%">
<p align="center"><em>架构图，内置 16 000+ 可搜索的厂商图标</em></p>
</td>
<td width="50%">
<img src="docs/images/editor-sequence-dark.png" alt="一张时序图，含参与者、激活条、备注和编号消息" width="100%">
<p align="center"><em>时序图——拖动参与者即可重排</em></p>
</td>
</tr>
</table>

截图由真实应用运行 `node scripts/screenshots.mjs` 生成，所以不会悄悄过时。

## 运行

```sh
npm install
npm run dev            # 开发模式，http://localhost:5173
npm run build          # 生产构建到 dist/（纯静态，任意 web 服务器可托管）
npm start              # 本地起服务托管构建产物（同 npx mermaid-mcp-canvas）
npm test               # 解析器/序列化器往返测试
npm run mcp            # MCP 服务器（stdio），供 LLM agent 使用
npm run mcp:smoke      # MCP 服务器端到端测试
npm run desktop        # 桌面应用（构建产物外的 Electron 壳）
npm run desktop:build  # Windows 安装包（NSIS）输出到 release/
```

没有后端：网页版是静态文件，桌面应用是同一份构建放进 Electron 窗口，图表就存在
你的文件里。用桌面应用打开 `.mmd` 文件会直接加载（安装包注册了文件关联），**保存
写回同一个文件**——浏览器里也一样，在支持 File System Access API 的引擎上；其他
引擎上保存退化为下载。

Mermaid MCP Canvas 没有可视化编辑器的图族——`gantt`、`pie`、`mindmap` 等——也能打开，以只读
方式渲染，Mermaid 代码完全可编辑，保存时文件原样保留。

## 导入非 Mermaid 文件

**Import…**（在溢出菜单里）接受另外七种格式，各自转换为最接近的 Mermaid 图。它与
「打开」是刻意区分的两个动作：打开意味着编辑并保存回原文件，而导入从不写回。

**每次转换都会先给你看。** 导入器跑完后，结果进入预览——用 Mermaid 自己的渲染器画出
的图、转换成了什么类型、带过来多少元素和连线、以及每一条注意事项：跳过的页、没有
对应物的元素、看起来像另一种图的画。预览打开在只读的 Mermaid MCP Canvas 画布上——和编辑器用的
是同一批组件，所以所见即所得，支持缩放和平移——两个按钮可切换到 Mermaid 原生渲染和
生成的源码。当一种来源可以被读成不止一种图——PlantUML 可以是三种，draw.io 可以是
两种——**Read as** 允许你推翻自动识别，先看看另一种读法再决定。取消不付任何代价，
因为还没有任何东西被放进文档。导入按构造就是有损的，发现这件事的时机应该在你看着
它的时候，而不是它替换了原图之后。**原始文件永远不被碰**：导入进来的图与来源解绑，
保存即是「另存为」一个新的 `.mmd`，不会有它自己的工具读不回来的 Mermaid 覆盖任何
东西。凡是没能带过来的，都会被计数，而不是无声略过。

| 格式                             | 变成               | 带过来的内容                                                                                                   |
| -------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------- |
| **PlantUML** `.puml` `.plantuml` | 时序 / 类 / 状态图 | 从文件直接读出。消息与参与者；或类、成员与关系；或状态与迁移。                                                 |
| **Graphviz** `.dot` `.gv`        | 流程图 或 类图     | 全部用 `shape=record` 标签画的文件是一份类模型——doxygen 输出的那种——会被照此读取。                             |
| **SQL DDL** `.sql` `.ddl`        | ER 图              | 表、列、类型、主键/外键/唯一键，外键的基数从约束上读出。                                                       |
| **draw.io** `.drawio` `.xml`     | 流程图 或 架构图   | 形状、颜色、容器、连线标签、几何位置、手工拐点。AWS、Azure、GCP 或 Kubernetes 的图会变成架构图，连同模板一起。 |
| **Visio** `.vsdx`                | 流程图             | 按 master 识别形状、文本、字面颜色、连接关系、页面几何。                                                       |
| **Lucidchart** `.lucid`          | 流程图             | 按类型识别形状、文本、颜色、连线和标签、线型、手工拐点、几何位置。                                             |
| **Excalidraw** `.excalidraw`     | 流程图             | 矩形、椭圆、菱形、绑定的文本、绑定的箭头、frame 容器、几何位置。                                               |

### Graphviz DOT

`.dot` 和 `.gv`，有向无向、`strict` 与否都行。节点、边、形状、颜色、`rankdir`、边
标签和线型，`cluster_*` 子图作为容器——DOT 描述的是图而非画，所以几乎没有读不出来的
东西。普通子图保持不可见，与 Graphviz 一致。没有坐标的文件用 ELK 布局；经过
`dot -Tdot` 处理过的保留它原有的位置。

重点在于那些没人手写的 DOT。`terraform graph`、`go mod graph`、doxygen、dbt 和大
多数构建工具都会产出它，而人们通常只在手边随便哪个查看器里眯着眼看：

```sh
terraform graph > graph.dot   # 然后打开 graph.dot
```

节点 id 按标签命名，所以你得到的是值得读的源码，而不是 `n1 --> n2`。

### draw.io

`.drawio`（以及旧版本写的 `.xml`）。带过来的是画出来的那部分：矩形和它们的文字、
每个的形状、颜色、连线和它们的标签与线型、容器，以及**所有东西原来的位置**——几何
位置落在 `%% graph:positions` 注释里，所以导入的图打开时和你离开时一个样，而不是从
头重新布局。手工拐点也一并带来。

这是迁移，不是镜像。draw.io 是自由几何编辑器而 Mermaid 不是，所以旋转、图层、逐
形状字体和上千个模板没有对应物，不会幸存；Mermaid 的十四种节点形状会尽量匹配，认
不出的都变成矩形。多页文件只转换第一页，并且会告诉你。

### SQL DDL

一份 schema 本来就是一张 ER 图，只是用 `CREATE TABLE` 写出来。表变成实体，列变成
带类型的属性，外键变成一条关系，其基数是**从约束上读出来的**而不是猜的：除非列唯一，
子端是多；列可空则父端可选；只有键属于子表自身主键时，线才是实线（identifying）。

方言无关、刻意浅读：只读描述形状的语句，跳过视图、触发器、授权、索引和分区——这才
使得整份 `pg_dump` 能直接打开，而不是手工修剪过的摘录。事后用 `ALTER TABLE` 加的
约束——dump 总是这么写——与内联的同等对待。

### PlantUML

**仅时序图。** PlantUML 是十几种语言共用一对 `@start`/`@end` 标记，其中时序文法与
Mermaid 吻合到无需猜测即可转换的程度。类图、状态图或组件图会**点名拒绝**，而不是
半生不熟地转换出一堆你得逐行核对的东西。

时序图内：参与者及其种类、消息和箭头样式、激活（含 `++` 简写）、备注、以及
`alt`/`else`/`opt`/`loop`/`par`/`break`/`critical` 块。不带走：`skinparam` 和颜色、
预处理器、`box` 参与者分组、分隔线与延迟。

### 你会得到哪种图

三种文本格式自带声明，所以图族从文件上读而不是写死：PlantUML 的 `class` 关键字
产出 Mermaid 类图，`[*] -->` 产出状态图，通篇 record 标签的 DOT 文件产出类图而不
是装满竖线的矩形。

四种绘图格式不自报家门。draw.io、Visio、Excalidraw 和 Lucidchart 把所有种类的图放
在同一张画布上，那里的时序图是生命线**形状**而非时序**图**。这些一律按流程图导入
——但 draw.io 会被检查特征样式，一张看起来像时序、ER 或类图的画会在导入时说出实情，
而不是让你自己琢磨它为什么变成了一堆矩形。Excalidraw 完全没有语义类型，没什么可
读；Lucid 的文件按 `.lucid` 几乎总是的东西——流程图——读取。

### Visio 与 Excalidraw

Visio `.vsdx` 从它的包里直接读：带文字的形状、master 暗示的形状、字面颜色、
`<Connects>` 表变成边，以及页面几何——从纸底向上以英寸计的中心点，转成从顶部向下以
像素计的角点。容器、图层、主题和组合的子形状不做尝试：Visio 的组合十有八九是一块
复合模板而非逻辑容器，所以它按看上去的样子——一个形状——到来。

Excalidraw 场景交出它的矩形、椭圆和菱形及绑定在上的文字、绑定所指的箭头、frame 容
器和位置。手绘笔迹、图片和自由文本没有对应物，按计数略过。

### Lucidchart

`.lucid` 文件是一个装着 `document.json` 的 zip——Lucid 为自家导入设计的交换格式。
文档本身也被接受：就是同一个东西，没装进 zip。带过来的是文件说得出的话：矩形和它
们的文字、每个的形状（Lucid 的图库按 Mermaid 十四种形状尽量匹配）、实际有人选过的
颜色、连线和它们的标签与线型、手工拐点变成拐点，以及几何——坐标就是画布自己的坐
标，所以布局原封不动地存进 `%% graph:positions`。多页文件会在预览里提供选择，由你
决定带哪一页过来。

不带走：旋转、透明度和图片填充没有 Mermaid 对应物，Lucid 的不可见热点按计数略过。
Lucid 的**组**是选择分组——让成员一起移动和缩放，而不是 Mermaid 子图做的事——所以
组的成员按它们看上去的样子作为自由形状到来。容器在文件里没有成员列表，所以每个
容器按它的样子作为一个矩形到来，而不是空子图。

> Windows 注意：如果 `desktop:build` 报 `EPERM … rename win-unpacked`，说明项目在
> Defender 保护的文件夹里（比如「文档」）。把输出指到别处构建：
> `npx electron-builder --win -c.directories.output=%LOCALAPPDATA%\mcp-canvas-release`

## Generate —— 说句话就能改图

**More → Generate** 把一句你自己的话（"支付失败后加一次重试"）变成对屏幕上那张图的
一次编辑，每一步都可撤销。Mermaid MCP Canvas 不自带模型也不运营服务：Generate 用你自己选的。

- **你自己电脑上的模型** —— Ollama、LM Studio 或任何说 OpenAI API 的服务器，所有
  构建都有。网页版只能访问 `localhost`，所以图不会离开你的机器。
- **托管服务**，桌面应用和 VS Code —— 任何 OpenAI 兼容服务、Anthropic、Azure
  OpenAI / AI Foundry、Amazon Bedrock 或 Google Vertex AI，支持 key、OAuth（浏览器、
  设备码、机器或服务账号身份、DPoP）、AWS Signature V4 或客户端证书。密钥留在系统
  钥匙串或 VS Code 的 secret storage；页面永远不持有密钥。

配置方法、网页版需要的 CORS 设置、密钥存放在哪里：[docs/generate.md](docs/generate.md)。

## 嵌入到别的应用

在 iframe 里用 `?embed=1` 加载应用，通过 `postMessage` 与它对话。嵌入模式下 Mermaid MCP Canvas
从不碰 localStorage——数据归宿主。

桥接是**默认拒绝**的：必须用 `&origin=https://your.app` 声明你的 origin，图表内容
也只会发回列表里的 origin。需要多个就逗号分隔。`origin=*` 接受任意父框架，仅限本地
开发。

```html
<iframe
  id="mf"
  src="https://mermaid-mcp-canvas.your.host/?embed=1&origin=https://your.app"
></iframe>
<script>
  const MF = "https://mermaid-mcp-canvas.your.host";
  const mf = document.getElementById("mf").contentWindow;
  window.addEventListener("message", (e) => {
    if (e.origin !== MF) return; // 发送方也要校验
    if (e.data.type === "ready")
      mf.postMessage({ type: "load", code: "flowchart TD\n a-->b" }, MF);
    if (e.data.type === "change") save(e.data.code); // 实时编辑，防抖
    if (e.data.type === "exported") show(e.data.dataUrl); // png/svg data URL
  });
  // 按需调用：
  mf.postMessage({ type: "getCode" }, MF); // → { type:"code", code }，首次 load 之前无 code
  // format: "png" | "svg" | "pdf"
  mf.postMessage({ type: "export", options: { format: "png", background: "light" } }, MF);
</script>
```

编辑器发出的消息：`ready`、`loaded`、`change {code}`、`code {code}`、
`exported {format, dataUrl}`、`error {message}`。嵌入时 Mermaid MCP Canvas 不打开自己的图：画布
等待宿主的第一个 `load`。在那之前 `code` 不携带 `code`，`change` 只在其后的编辑才发。
`/embed-demo.html` 附带一个可运行的示例。

加 `&pan=drag` 让在空白画布上的拖动平移视图，与多数宿主应用里的画布一致；此时框选
为 Shift + 拖动。不加时拖动画出选框，视图用中键或右键、按住 Space 或手型（H）平移。
与手型不同——手型从任何地方都能平移且框线不动——`&pan=drag` 只从空白画布平移：框
和线照常移动与选择。

嵌入时 Mermaid MCP Canvas 从 "system" 主题起步，除非用户保存过别的：iframe 里这就是宿主页面的
`color-scheme`，所以在你的页面上设 `color-scheme: light` 或 `dark`，编辑器就会跟随，
包括它变化的时候。

## MCP 服务器 —— 让 agent 编辑你的图

装好 VS Code 扩展就齐了：扩展在 `127.0.0.1` 上自带 MCP 端点，agent 一行接入，
八个工具——四个文件工具，加四个 VS Code 桥工具（打开画布、按打字的路径改文档、
读画布实际状态对账）——全在扩展里，不用 clone、不用第二个包。

```sh
# Claude Code
claude mcp add --transport http mermaid-mcp-canvas http://127.0.0.1:47821/mcp
```

```jsonc
// 通用 .mcp.json（CodeBuddy / Claude Code 工作区；Claude Desktop、Cursor
// 用 "url" 或 { "type": "http" } 指向同一地址）
{
  "mcpServers": {
    "mermaid-mcp-canvas": { "url": "http://127.0.0.1:47821/mcp" },
  },
}
```

端口由设置 `mermaid-mcp-canvas.bridgePort` 决定（默认 47821，设 0 关闭）。
桥只应答 loopback 请求，带 `Origin` 头的一律拒绝——浏览中的网页驱动不了它。

| 工具                    | 作用                                              |
| ----------------------- | ------------------------------------------------- |
| `list_diagrams`         | 找出工作区下所有 `.mmd` / `.mermaid` 文件         |
| `read_diagram`          | 原始 Mermaid 源码 + 解析后的结构（节点/边/分组）  |
| `validate_mermaid`      | 只解析校验，不写盘                                |
| `write_diagram`         | 校验后写入；坏掉的 Mermaid 直接拒绝               |
| `vscode_status`         | 桥是否可达、哪些文件开着画布                      |
| `vscode_open_on_canvas` | 把文件在画布上打开（可分屏在文本旁）              |
| `vscode_edit`           | 在 VS Code 里改文档——与打字触发同一事件           |
| `vscode_canvas_state`   | 画布实际持有的 code、已绘节点，以及 `inSync` 对账 |

**不装扩展、只要文件工具？** `mcp/server.ts` 是同一套文件工具的 stdio 版，从仓库直接跑
（`GRAPH_DIR` 默认当前目录）。仓库自带的 `.mcp.json` 会在你用 Claude Code 打开本项目时
自动注册；其他地方：

```sh
claude mcp add mermaid-mcp-canvas -- npx tsx mcp/server.ts
```

写入按构造就是安全的：无效代码永远不落盘、路径逃不出根目录，而如果 agent 重写图时
丢掉了 `%% graph:positions` 和 `%% graph:waypoints` 行，原有的手工布局会为仍然存在
的节点和边续接——LLM 重构你的图不会弄乱你手摆的布局。

**实时协作编辑。** 编辑器里打开的文件会被监视，agent 的写入几秒内落到画布上，无需
刷新。有未保存修改的文档绝不会被覆盖：你会被告知文件变了、你的工作原地保留，想要
另一版时从溢出菜单点 **Reload from disk**。

## 工作原理

- **画布 → 代码**：结构性编辑（增删/连线/重命名/换形状）重新生成 Mermaid 文本；拖动
  节点只改写位置注释，其余文本分毫不动。
- **代码 → 画布**：文本用 Mermaid 自己的解析器解析，Mermaid 接受的一切都能渲染到
  画布上。解析错误会显示出来，但不破坏上一次的画布状态。
- **布局**存在尾部注释里，外界一律无视——节点位置和尺寸一条，手工拐点一条：

  ```
  %% graph:positions {"start":{"x":0,"y":0},"db":{"x":40,"y":300,"w":220,"h":90}}
  %% graph:waypoints {"start>check":[[120,80]]}
  %% graph:arranged
  ```

  文件因此始终是 100% 合法的 Mermaid（GitHub、Notion、LLM、mermaid-cli 都能渲染），
  而手工布局在保存/重载/LLM 编辑的循环里幸存。只有你真的拖过、缩放过、对齐过或点过
  Auto-layout，位置才会写进文件，`%% graph:arranged` 就是“这是人排的”这个标记；没有
  该标记的位置注释会被当作旧版派生布局的残留而忽略，画布照代码重排，和 Preview 一致。
  节点尺寸始终来自代码（只有手工缩放过或分组才写 `w`/`h`），所以文件里记的是一个位置，
  不是一个被冻结的框。边按端点而不是索引做键，所以在一条边上方插入一行不会把它的拐点
  挪到别的连线上。

## 当前支持

八种 Mermaid 图族，全部可视化编辑、双向同步。Mermaid 能画的其余一切——gantt、pie、
mindmap、timeline——只读打开，渲染出来而不是拒绝你。

- **流程图** —— 全部 14 种节点形状、全部边线型/箭头，子图作为分组（工具栏创建/解
  散），`classDef`/`style` 完整往返，检查器里取色器可选色。
- **状态图**（`stateDiagram-v2`）—— 状态、起止伪状态、带标签的迁移、复合状态作为
  分组（嵌套迁移正确往返）。
- **ER 图** —— 带类型属性/键/注释的实体、鸦爪基数、identifying 与非 identifying
  关系。
- **类图** —— 字段与方法（含 abstract/static 标记）、«interface» 注解、泛型、命名
  空间作为分组、便签、继承/组合/聚合/依赖标记、基数、虚线关系。
- **时序图** —— 参与者/角色作为可拖拽的列和生命线（横向拖动重排），消息按序排为
  水平箭头，八种操作符齐全；按住抓取条拖动消息即可重排，可进出块，或在检查器里步
  进。备注和 loop/alt/opt 块从面板创建（放到某一行）、就地重命名和删除；par/
  critical/break 块、激活条与 autonumber 在任何画布编辑下都完整保留。
- **架构图**（`architecture-beta`）—— 云/方案架构配**厂商图标**——微软自家的
  **636 个 Azure 架构图标**内置（`azure:virtual-networks`，其他工具写的目录编号也能
  解析），加上 Iconify 的 `logos`、`devicon`、`carbon`、`tabler` 和 `simple-icons`
  集合：超过 16 000 个图标，全部可从面板搜索，VPC/子网用嵌套分组，junction 节点，
  以及按端定箭头的侧边锚接。厂商自己的套装——Azure 的、AWS 的——可以**以 SVG 导入**，
  来自文件或粘贴的链接；桌面版可整收一个 `.zip`。Iconify 约 20 万个图标都能这样拉
  进来（`api.iconify.design/mdi/database.svg`）。导入的图标经过净化，为浏览器保留，
  并随使用它的 `.mmd` 一起走——没有图标包也没有网络的读者打开文件照样画得对。
- **C4 模型**（`C4Context`/`C4Container`/`C4Component`）—— 人员、系统、容器、组件
  （含 `_Ext`/db/queue 变体）、企业/系统/容器边界作为分组、带技术标签的关系和双向
  箭头。原始 C4 风格与标题往返保留。
- **SysML 需求图**（`requirementDiagram`）—— 六种需求（功能、接口、性能、物理、设
  计约束与普通）及其 id、文本、风险和验证方法，带类型和文档引用的元素，以及七种关
  系——contains、copies、derives、satisfies、verifies、refines、traces——按 SysML
  的画法绘制。重命名一条需求会重命名指向它的每条关系。SysML 的其余部分用上述图族
  表达，四个模板做了示范：«block» 的类图即块定义图，外加状态机、活动图和同一系统的
  需求模型。见 [`docs/sysml.md`](docs/sysml.md)。

面板、检查器和"New…"菜单随当前图族自适应。另外：**撤销/重做**（Ctrl+Z/Y——代码即
真相源，历史就是一摞快照）、**复制/粘贴**（Ctrl+C/V，id 重映射，连线一并带走——复制
出来的既是给幻灯片的图，也是给编辑器的 Mermaid，粘贴到流程图上的图变成图片节点）、
**缩放**（拖拽手柄或输入宽高）、网格吸附、拖动时的**对齐参考线**、双击任意节点或
连线重命名、拖放、方向切换、ELK 自动布局、`.mmd` 打开/保存、画布**导出 PNG/SVG/PDF**
——存文件或直进剪贴板贴进文档、复制代码、localStorage 自动保存、实时 Mermaid 预览
标签页。

选中也有代码侧的呼应：**点画布上的节点或连线，Mermaid 编辑器里写它的那一行立即高亮
并滚入视野**，取消选中即清除——在几百条连线的图里，一眼找到"这条线是哪行代码"，改
图不再需要猜。**反方向同样成立**：把光标放在某行源码上，画布上写在这一行的节点或连
线随即被选中，和用鼠标点它一样（属性面板同步切换）；光标停在空行或 `%%` 注释上，
选中就清空。只有图元不在视野里时画布才滚动过去，所以边打字边看代码不会让图乱晃。

源码面板本身就像个编辑器：**拖它的边**给代码让地方（或给画布，宽度会被记住），
**Ctrl+=** 和 **Ctrl+-** 调字号——Ctrl+滚轮和 A−/A+ 按钮同理，Ctrl+0 复原——
**Shift+Alt+F** 格式化文档，重排缩进、整理空行但不碰任何一行的内容。应用为自己写的
`%% graph:…` 注释默认**折叠**成一行说明；它们仍在文件里，点一下就展开。

PDF 是单页，或裁到图形，或居中于 A4/Letter，图比页宽时自动转横。它把图作为无损压缩
的图像按所选质量嵌入而非矢量路径——3× 是 288 dpi，打印干净；必须无限缩放的成品请用
SVG 导出。

## 面向审阅者与采购方

Mermaid MCP Canvas 按构造就是本地优先：没有后端、没有账号、没有遥测，也没有必须联网取的东西
——Mermaid 的渲染器和图标集全部随构建携带。你的图表永远不会离开这台机器。

只有一种请求会出网，而且只有你点名要求时：从你粘贴的链接导入图标。内容安全策略里
的 `connect-src` 恰好列出这件事需要的五个主机，别无其他——永远不会是 `*`——清单与
代码不一致时测试会失败。

| 文档                                             | 覆盖内容                                     |
| ------------------------------------------------ | -------------------------------------------- |
| [安全策略](SECURITY.md)                          | 威胁模型、报告范围、如何私下报告             |
| [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) | 依赖许可；`npm run sbom` 产出 CycloneDX SBOM |
| [NOTICE](NOTICE)                                 | 唯一非 MIT 的内置内容：微软的 Azure 图标     |
| [代码签名政策](CODE_SIGNING.md)                  | 签了什么、谁批准、应用向网络发送什么         |
| [CHANGELOG.md](CHANGELOG.md)                     | 发布了什么、刻意没完成什么                   |

不受信任的图表文本由两个独立层把守——Mermaid 的净化器和 CSP——每次 pull request 都
在真实浏览器里分别验证。无障碍同样如此：`axe` 在十七个界面上、两套主题下均无 WCAG
2.2 AA 违例。

两件事提前声明而不是事后发现：桌面安装包**尚未代码签名**（见
[代码签名政策](CODE_SIGNING.md)），无障碍工作是自评而非签发版 VPAT。更完整的安全架
构说明和逐条合规报告已备好，可按需提供。

## 代码签名政策

代码签名由 [SignPath.io](https://about.signpath.io) 免费提供，证书来自
[SignPath Foundation](https://signpath.org)。申请审核中，Windows 安装包尚未签名；
[CODE_SIGNING.md](CODE_SIGNING.md) 有状态、签名内容、批准人和隐私政策。

## 许可证

[MIT](LICENSE) —— 适用于 Mermaid MCP Canvas 自己的代码。第三方依赖许可见
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)；均与 MIT 分发兼容（elkjs 是
EPL-2.0，原样作为库使用；Iconify 集合是 CC0/MIT/Apache-2.0，图中的 logo 仍归其所有
者商标）。完整明细也在应用内：⋯ 菜单的 **About Mermaid MCP Canvas**。

**有一件内置的东西不是 MIT。** `src/icons-azure.generated.json` 里的 636 个 Azure
架构图标是微软的，按
[其条款](https://learn.microsoft.com/azure/architecture/icons/) 随附，允许用于架构
图、培训材料和文档。Mermaid MCP Canvas 的 MIT 授权不及于它们。[`NOTICE`](NOTICE) 完整陈述了
条款——重新分发构建之前先读它。

## 商标

Mermaid MCP Canvas 是独立项目，**与** Mermaid、Mermaid Chart 或 Microsoft **无隶属、背书或赞
助关系**。Microsoft、Azure 和 Azure 图标是 Microsoft 集团公司的商标，此处仅用于标
识其发布的图标。

"Mermaid" 是其所有者的商标。它出现在这里和界面里，只是为了描述 Mermaid MCP Canvas 读写文件的
格式——这种用法表明的是兼容性而非出处。Mermaid 库本身按其
[MIT 许可](https://github.com/mermaid-js/mermaid) 使用，该许可授予的是代码的权利而
非名称的权利。

内置图标集里的厂商 logo 同样仍是其各自所有者的商标。
