# Document Node

Document Node 是画布内打开和编辑文件的节点形态。它把“读写文件”建模为一等画布能力，同时保持文件内容真相在 filesystem。

## Durable Truth

Document Node 持久化的是：

- 文件 `uri`
- 节点标题和窗口 frame
- 必要的显示偏好
- 创建时的 `workerBinding`（来源 endpoint/mount）。旧节点无此字段时才兼容使用所属 Space 的 `targetMountId`。

不应持久化为文件内容真相的状态：

- 当前 selection / cursor
- hover / focus
- 临时错误提示
- renderer-local media object URL

## Read And Save

打开文本文件：

- 无 mount context 时调用 `filesystem.readFileText`。
- 有 mount context 时调用 `filesystem.readFileTextInMount`。
- 文件疑似二进制或过大时显示不可编辑状态。
- 文本编辑器使用 Monaco（VS Code 同款编辑器内核）。
- 已打开的 clean 文本文档在磁盘内容变化后应自动刷新；dirty 文档不得静默覆盖本地草稿，而应进入可解释的冲突状态。

保存文本文件：

- 无 mount context 时调用 `filesystem.writeFileText`。
- 有 mount context 时调用 `filesystem.writeFileTextInMount`。
- 文本变更会 debounce 自动保存；`Save` 按钮和 `Cmd/Ctrl+S` 仍可显式保存。
- 保存失败时保留 dirty 状态并显示应用内错误，不使用系统弹窗。

## Media Preview

终端或文档入口打开的图片、音视频由共享文件内容分类器分派到 Document Node 内的预览：

- Durable truth 仍是原始文件 `uri`。
- bytes 读取走 `filesystem.readFileBytes` 或 `filesystem.readFileBytesInMount`。
- Renderer 使用 `img` 预览图片，使用原生 `audio` / `video` 控件播放。
- 图片支持 `png`、`jpg/jpeg`、`webp`、`gif`、`avif`、`svg`、`bmp`、`ico`。
- 图片保留原始 URI 和 mount，不调用画布附件导入；已有 PNG 文档节点恢复后也走图片预览。
- 音视频支持范围：`mp3`、`wav`、`wave`、`ogg`、`oga`、`mp4`、`webm`。

如果扩展名在支持范围内但 runtime 无法解码实际编码，UI 显示对应的图片预览失败或不可播放状态，不回退成文本编辑。已知 PDF、Office 与压缩包直接进入不可编辑状态；未知扩展名继续按内容判断文本或二进制。

- 文件 URI 和 mount 是内容身份；Object URL 只由当前 viewer 持有，替换或关闭时释放。
- 旧 URI、旧 mount 或已关闭窗口的异步读取结果不能覆盖当前预览。
- 图片预览限制为 50 MiB，读取前检查 stat、创建 Blob 前复核实际字节长度；超限不降级到文本。
- 图片源文件改变后按 stat 刷新预览；音视频播放期间不主动替换媒体源。
- 非文本结果消费终端的 transient navigation intent，但不创建 Monaco 或暴露保存操作。
- 不支持预览或解码失败时，只有 Electron 确认 HomeWorker 与来源 mount 都在本机，才显示显式的系统默认应用打开操作。Web、远程来源不允许打开客户端同名路径，Main 继续校验 approved path。

## Markdown Preview

`.md`、`.markdown`、`.mdown`、`.mkd` 文本文档默认以渲染后的预览打开：

- 标题栏的 Preview / Source 按钮在渲染预览与 Monaco 源码之间切换；这个选择是 renderer-local 状态，不持久化，重新打开后回到预览。
- 预览复用插件文档的 Markdown 渲染器（`PluginReadme`）。内容真相仍是文件文本，读取、自动保存、磁盘刷新与冲突规则不变。
- 预览中指向其他文件的相对链接走与终端文件链接相同的文档导航入口，在画布上打开目标文件并保持同一 mount；外部链接交给浏览器，锚点链接留在当前文档。
- 磁盘上的文档不是经过审查的内容（可能来自克隆的仓库或由 Agent 写入），因此预览不加载任何图片，只显示其 alt 文本；这样打开文档不会向远程服务器发出请求，也不会经由图片 URL 带出数据。
- 预览是可聚焦的滚动区域，拥有自己的键盘作用域（`data-cove-focus-scope="document-preview"`）：Ctrl/Cmd+A 选中文档文本，方向键、Page Down、End 与 Space 滚动文本，画布不接收这些按键。
- 渲染是同步的，只在文本变化时重新解析。空文件与超过 `MARKDOWN_PREVIEW_MAX_LENGTH`（200,000 字符）的文档直接以源码打开，不提供 Preview 按钮；在编辑器中输入不会自动切回预览。
- 原始 HTML 不会成为标记，而是按字面文本显示；HTML 注释保持隐藏。
- 带行号的导航只能由编辑器执行，因此会直接切到源码视图；不带行号的导航由预览确认消费。

## Space Explorer Integration

Space Explorer 是 Document Node 的主要入口：

- 单击文件预览，双击创建或聚焦 Document Node；从文件浏览器拖到画布背景也可创建文件节点。
- 点击媒体文件显示预览或创建媒体窗口。Explorer 支持格式的图片导入仍创建附件副本；URI 文档预览与附件导入是不同语义。
- 节点读写必须保持在触发它的 mount scope 内；移入/移出其他 Space 仅改变布局归属，不改变源文件位置。
- Folder Node 使用相同的浏览与文件操作能力，导航和图标/列表视图见 [Filesystem](./FILESYSTEM.md)。

## Terminal Navigation

终端文件链接与 Space Explorer 复用同一文档创建、复用和空间归属入口：

- 链接的 filesystem scope 来自产生输出的终端 `workerBinding`，不能由终端当前的视觉位置改写。
- 优先在绑定相同 mount 的所属 Space 打开；终端被移走后，仅在唯一匹配来源 mount 的 Space 中打开。没有匹配或存在歧义时返回不可用，不回退到本机同名路径。
- 无 mount 的本机终端可以在 workspace root 打开文件；文件复用同时检查 URI、Space 和 mount。
- 行列范围是每个 canvas 内的 transient navigation intent。Monaco ready 后应用、聚焦并消费；旧请求不能消费新请求，关闭文档或切换 workspace 后不得应用迟到请求。
- 链接跳转不能替换已有文档草稿，不能持久化 selection/cursor，也不能改变终端的启动目录或恢复意图。
- 目录链接可以把匹配 Space 的 Explorer 临时定位到其浏览根目录范围内的子目录；底部路径仍保留可返回父级的根目录范围，关闭 Explorer 后清除临时位置。独立 Folder Node 可以放在根画布或 Space 中，保留各自来源与导航范围。

## UI Constraints

- 使用 `--cove-*` token。
- 编辑区域必须声明 `nodrag` / `nowheel`，避免干扰画布手势。
- 错误展示统一使用应用内反馈。

## Verification Anchors

- 从 Space Explorer 打开文件，修改后磁盘内容变化。
- Mount-aware Space 内打开和保存文件走 `*InMount`。
- 未批准路径或越界 mount root 被拒绝，且 UI 可解释。
