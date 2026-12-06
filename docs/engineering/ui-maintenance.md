# 界面工程：样式与字体维护

更新：2026-11-15。维护现行级联、主题材质、组件责任与字体配置／重建。视觉标准见[设计语言](../product/design-language.md)，检查规则集中在本文[样式检查](#样式检查)。

## 基础入口与级联

变量、基础规则和控件分层加载，保持选择器和级联顺序。`index.html` 显式加载：

```text
fonts/index.css
→ styles/tokens.css → base.css → controls.css → ui.css
→ styles.css（image）→ chat.css → tags.css
→ editor.css → settings.css → transfer.css
→ Vite 输出的组件样式
```

`styles.css` 首行的重复 `@import "./ui.css"` 已删除；没有新增运行时导入链、级联层、预处理器或依赖。字体入口继续由 `config/fonts.json` 生成，字体资源与映射不变。

`presentation.ts` 及三个工作区 stylesheet 的 ID／media 开关保持不变：绘图启用 image，对话启用 chat，词典启用 image＋tags。HOME 不启用这三个工作区样式，仅使用公共 tokens／控件和 `src/home/*.vue` 的 scoped 样式。词典仍复用绘图样式的公共顶栏与控件，自己的小屏布局归 tags.css；不再依赖传统 IMAGE 的手机外壳。

## 主题与材质变量

颜色的唯一维护入口是 `public/styles/tokens.css`：`:root` 保留暗色基线，`:root[data-theme="light"]` 提供柔白背景、白色浮起表面与紫色强调的亮色基底。两种主题使用同一套语义变量，组件不按主题分支、不复制整份 CSS。用户从工作区外观按钮或通用设置选择外观，默认暗色；行为与持久化边界见[外观](../workspaces/settings-and-tags.md#外观)。

| 调整目标 | 变量入口 |
| --- | --- |
| 表面、文字、分隔、状态 | `--canvas/chrome/sunken/raised/hover`、`--fg*`、`--line*`、`--a*`、`--ok/warn/err` |
| 图片舞台与环境柔光 | `--stage`、`--stage-wash`、`--ambient-ink`；舞台底色独立于页面 `--canvas`，亮色不保留大面积紫色柔光 |
| 阅读页底板与缩略图衬底 | `--page-bg` 管 HOME、CHAT 阅读区、词典与设置（`--settings-bg` 取同值），亮色为最浅的 `#fcfcfd`；`--thumb-backdrop-filter` 管缩略图留白处的模糊图像，亮色低饱和、18% 不透明度，暗色沿用原有压暗效果；不作用于原图 |
| 输入、开关与分段控件 | `--well*`、`--field-line/hover`、`--field-shadow`、聚焦边界 `--focus-line` 管输入（亮色 `--ring` 取输入投影，不加光晕），关闭的开关取 `--switch-track/-hover`、`--switch-knob/-shadow`；弹窗、导入卡、小编辑器和尺寸面板内的输入用 `--panel-well`；分段内槽用 `--seg-bg/line/shadow`（`.seg`、图片分类和底部标签共用），未选中字色 `--seg-ink`，选中用 `--seg-active-*`（含 `--seg-active-weight`）／`--seg-quiet-shadow`；画幅方向、比例及尺寸分组分别用 `--choice-*`（含 `--choice-active-shadow`）、`--ratio-*`（含 `--ratio-active-shadow`）、`--size-panel-bg`。亮色为浅灰内槽加白色滑块，方向与比例为淡紫底加 1.5px 紫边；`--seg-hover-bg` 管灰色悬停 |
| 导航状态与悬停 | `--nav-active-bg/ink/shadow` 管导航选中，亮色为白色凸起、紫字；`--hover`、`--ghost-hover`、`--tab-hover-bg` 管灰色悬停，选中态不由悬停覆盖 |
| 外观选择器 | `--appearance-bg/selected-bg/selected-shadow`；紧凑两等分、浅色白色浮片、深色亮一级浮片，中性选中文字；专用材质不改变其他分段控件 |
| IMAGE 结果信息栏 | `--result-*`；亮色与右侧栏共用 `--chrome` 底板、不加顶部投影，参数名／数值分层，ID 浅紫、可复制 Seed 白色、只读参数极浅灰；下载实心紫白字、ASK 保留紫色图形配中性文字。暗色保留原材质，布局与尺寸归 `styles.css` 和 `ImageStage.vue` |
| 卡片与分组 | `--card-bg/shadow`、`--group-bg/line`、历史栏空槽 `--ghost-tile-bg/ring`；亮色按明度分层，`--canvas` 最低、`--chrome` 高一级，白色只给控件与浮起表面 |
| 设置子弹窗 | `--settings-dialog-bg` 统一供应商、模型目录、条目、来源参数与排序弹窗；暗色复用 `--chrome`，亮色复用白色 `--raised`。输入使用 `--sunken`，聚焦保留原底色、只改变边界；规则归 `settings.css` |
| 共享菜单 | `--menu-*` 管表面、边界、磨砂与交互状态；暗色保持实底，亮色用接近实色的白色玻璃与浅紫选中底 |
| ASK 玻璃、输入、悬停及高光边缘 | `--glass-*`；`--glass-pop-bg/shadow` 统一 ASK 浮层遮盖度与阴影，菜单宽度变体归 `AskMenu.vue`；上下文、候选、预览、草稿菜单及调用调试在各自 scoped 样式消费同一材质。`AskDrawer.vue` 保留 `--ask-*` 别名和 HOME／手机实色覆盖 |
| 遮罩、阴影及表面叠色 | `--scrim*`、`--lightbox-bg`、`--shadow-rgb/strength`、`--surface-tint`、`--specular` |
| 品牌字标、主按钮与加载效果 | `--brand-fill` 可为纯色或渐变，其他材质取 `--brand-*`、`--action-*`（含各状态阴影及价格、快捷键胶囊）、`--bar-ink`、`--sheen-ink`、`--a-shine`；方块标识的半格／淡格不透明度取 `--mark-mid/faint`，sprite `mk-*`、`WaveMark.vue` 与 `AskMark.vue` 共用；HOME 五格空状态图形使用 `--empty-mark-back/front` |
| 草稿差异、Tag 分类、权重高亮 | `--diff-*`、`--tag-*`、`--weight-*` |
| 透明图棋盘底 | `--checker-a/b`，由 `--image-checker` 组合 |

组件继续负责布局、局部阴影几何、渐变方向与透明度；共享颜色取变量，需要半透明时用 `color-mix()`，不在组件中重复色值。`--surface-tint` 是随主题变化的表面叠色，`--specular` 是固定白色高光，二者不能混用。提示词权重解析只计算强度，生成的高亮样式引用 `--weight-*`，换配色不重算词文。

亮色强调色与玻璃材质参考 [AgIzT/NovelAI-Tag 的 tokens.css](https://github.com/AgIzT/NovelAI-Tag/blob/569ed7199e1df2e78d69085000ffff2644db4f9a/site/assets/tokens.css)及[控件状态](https://github.com/AgIzT/NovelAI-Tag/blob/569ed7199e1df2e78d69085000ffff2644db4f9a/site/assets/ui-kit.css)，以已核对的提交 `569ed71` 为准。底板按用户给定的明度层级并按反馈提亮：图片舞台 `#f7f7fa`，只比侧栏低一小级；HOME、CHAT、词典与设置的页面底 `#fcfcfd`，侧栏、顶栏与历史栏 `#fafafc`，控件、卡片、额度条、输入和浮窗为白色；悬停与外观选择器内槽 `#efeff4`；分隔与边界为半透明冷灰 `rgb(30 32 72 / .06)`、`.09`，输入边界 `.1`、悬停 `.15`，在灰底和白底上读数一致；分段内槽 `#e9eaf2`。主文及操作标签用 `#232a3c`，次级文字 `#343b4e`，标签与提示 `#5c6377`，分段未选中 `#6b7184`，弱色 `#878da3` 只给占位、附注或装饰；强调色 `#6f5cf2`、浅选中底 `#ece9fe`。中性底板和画幅填充状态是 Koma 的适配，不宣称来自参考仓库；不引入该项目依赖、字体、布局或业务脚本。

Koma 字标在亮色中为纯墨蓝，方块保留品牌紫，形状与字体不变；顶栏方块置于白色底板（发丝边与轻投影），半格／淡格不透明度由暗色的 50%／24% 提到 62%／30%。HOME 五格图形使用内联 SVG 消费主题变量，亮色为淡紫后层、白色前层，暗色保持原值。生成主按钮保持实心紫白字，由上至下微亮渐变、顶部白色高光、深一级紫色发丝边与贴身短投影立体化，不用宽光晕；各状态阴影与暗色同槽位以便过渡。价格为半透明白玻璃胶囊配白字，快捷键为压入底色的深紫胶囊，禁用与生成中沿用原规则。结果栏下载用实心紫白字，不加光晕。分段（含角色自动／手动与草稿分段）为浅灰内槽加白色凸起滑块，选中深色中粗字、未选中弱灰字；画幅方向卡与比例选中为 7% 淡紫底、1.5px 紫边和紫字，比例不用下划线；菜单选中为浅紫底。尺寸输入与所在分组均为白色；ASK 建议卡、输入框和设置卡片沿用同一层次。边界保持极淡，卡片与输入投影向下柔和扩散，不形成硬底边；聚焦边界为 42% 紫与白的调和色，不加外圈光晕。关闭的开关为 13% 冷灰轨道与白色凸起圆钮；权重标点在亮色不透明，避免词块旁出现接缝。设置导航、图片历史／收藏、底部标签及 HOME 排列选中为白色凸起、紫字；历史栏空槽为半透明白；未选中控件保留灰度悬停反馈。共享表面阴影收敛为低透明度中性双层投影，避免边缘出现厚重灰晕。ASK 浮窗与菜单采用参考菜单的 93% 白色和 18px 磨砂，ASK 不增饱和；HOME 停靠和手机全屏仍用实色。Koma 常驻面板为 `--chrome` 浅灰实色，不移植参考站点 74% 白色的悬浮侧栏布局。环境紫色柔光关闭，亮色不反转原图，也不靠整体滤镜转换暗色。

以下颜色有意独立：图片内的操作、编号和关闭按钮用固定的 `--media-*`，保持深底、浅字与浅紫强调；CSS mask、画笔光标黑白描边、聚焦范围遮罩属于功能性颜色；原图、导出图片、黑白蒙版字节及供应商品牌原色不进入主题。Photopea 内部主题由官方环境配置控制，首次创建随当前外观使用 White（`6`）或 Dark Blue（`3`）。保活实例沿用内部主题，Koma 外观切换不重建分层文档。

`index.html` 在首屏样式加载前解析保存的暗／亮选择，避免主题闪烁；App Shell 的 `src/app/theme.ts` 接管根元素 `data-theme`，两套 tokens 各自声明 `color-scheme`。同一服务监听跨页偏好变化，销毁时释放订阅。Canvas 加载方块与 EDIT 蒙版预览通过 `src/native/theme-watch.ts` 重新读取 `--a` 并重绘，实例销毁时断开观察；只改变展示色，不改变原图、蒙版字节与编辑历史。

## 组件层级与开发预览

本项目继续使用 Vue 自有组件、原生 dialog／popover 和公共 CSS，不引入外部 UI 框架。复用分为三层：

| 层级 | 位置与责任 |
| --- | --- |
| 基础行为 | `src/shared/ui/use-popover.ts` 管原生菜单开闭、定位测量、resize／scroll、可选 Observer／visualViewport 和 KeepAlive／卸载清理；`src/shared/popover.ts` 保留定位及方向键工具 |
| 共享呈现 | `shared/ui/PopoverMenu.vue` 提供插槽式操作菜单；`shared/boards/BoardMenu.vue` 提供画板胶囊、列表、嵌套菜单与行内改名；`shared/nai/` 提供 IMAGE／EDIT 共用的模型、提示词选项、角色、参考、底部面板、Guidance 与 token 计数；`shared/gallery/` 提供 HOME 定稿与企划成果共用的行／列／拼图纯布局及切换控件，图片来源与偏好由各页面持有 |
| 业务包装 | IMAGE `BoardSwitcher.vue` 和 EDIT `EditBoards.vue` 各自接收服务、执行操作与删除／关闭确认；`ask/AskMenu.vue` 只补 ASK 的 Escape 层和窗口可见性；设置组件归 `overlays/settings/` |

共享呈现不取得其他工作区服务。NAI 组合控件通过 `app/nai-composer.ts` 接收所在工作区的端口与 ID 前缀；`DrawingBottomPanel.vue` 的参数内容由工作区插槽提供，IMAGE 保留 `DrawingParameters.vue`，EDIT 保留 `EditorParameters.vue`。画板组件只发出 select／rename／remove／create／action，不处理持久化、任务锁或确认弹窗。

`usePopover` 不统一所有焦点规则：NAI 选择器仅键盘打开时聚焦选项；操作菜单支持 Escape／Tab 返回触发器；`PopoverMenu` 在指针按下时保留触发按钮的收起意图，避免原生 light-dismiss 先关闭、随后 click 又重新打开，键盘激活沿用当前开关状态；画板子菜单先处理自身 Escape，保留父菜单。当前采用者为画板、NAI 选择器、设置连接菜单和 `PopoverMenu`。自动补全、编辑参数面板、带选择状态的 CHAT 专用菜单仍由本专题所属组件管理，不为迁移而扩张通用 API。新增普通菜单优先使用基础层；特殊策略在消费者中明确声明。

### 开发预览

运行 `npm run dev` 后访问 [组件预览](http://127.0.0.1:3216/__ui)。入口为 `src/dev/UiPreview.vue`，可切换暗／亮主题、加载／错误和禁用状态，操作真实画板菜单、NAI 选择器、Guidance 与连接列表。预览中的按钮只改变内存示例，不配置 Key、不初始化应用服务、不请求供应商、不写数据库或偏好；刷新还原。

`src/main.ts` 仅在开发模式与 `/__ui` 路径选择预览，正式入口仍由 `app/bootstrap.ts` 创建唯一应用。生产构建删除预览分支及其专有组件代码；生产站点没有预览页或产品导航入口。使用公共 CSS 与实际组件，不另抄一套展示组件。组件行为由真实工作区的画板菜单、设置和草稿主链路覆盖；开发预览只用于人工查看，不另维护示例内容测试。视觉调整目视检查，不锁定尺寸和动画数值。

### 设置页分工

| 文件 | 责任 |
| --- | --- |
| `SettingsOverlay.vue` | 设置导航、父 dialog、连接删除／测试／排序、配置导入导出、模型弹窗协调 |
| `settings/SupplierDialog.vue` | 供应商字段、Key 显隐／保存选择、目标变更校验与保存事务；Key 只留在 DOM 输入和凭据服务，关闭清空 |
| `settings/ConnectionsSection.vue` | 单连接卡、状态、额度、用途入口与生图顺位展示；仅通过事件请求业务操作 |
| `settings/ConnectionOrderDialog.vue` | 生图连接顺序弹层、上下移动事件与关闭清理，复用原生 dialog |
| `settings/ModelMappingMenu.vue` | 目录 ID 的模型关联菜单，复用 `PopoverMenu` 并完整显示模型名与参数参考 |
| `settings/AskSection.vue` | ASK 设置分组；连接区采用左侧标题与协议／地址、右侧下拉整体居中的两栏布局，收紧行间距与下拉文字／箭头间距；模型列表预留选中勾位置，连接箭头、管理箭头与参数齿轮共用右侧图标槽宽度，窄屏保留触控热区。创作标题旁承载独立导入／导出；词条和替换列表有视口相关最大高度及内部滚动，编辑区在滚动列表外，长规则预览三行。布局与控件样式归组件，文件字段与校验归 `ask/creation-settings.ts` |
| `settings/ModelParametersDialog.vue`、`settings/AskParametersDialog.vue` | 图像来源参数与 ASK 每模型参数分别保存，共用 `shared/ModelParameterInput.vue` 值输入。两处均在标题下显示供应商／参数来源两个胶囊，保留表头与底栏分隔线，参数行之间不加横线，底部留白收紧，保留启用开关。图像参数样式归原组件；ASK 使用 `shared/ModelParameterDialogContent.vue`、`ModelParameterKey.vue` 和 `ModelParameterType.vue`，参数行样式归 `AskParametersDialog.vue` |
| `shared/ModelParameterInput.vue` | CHAT／EDIT 按字段类型呈现选项或输入，空值跟随接口，校验用户输入 |
| `settings/ConnectionMenu.vue` | 单张连接卡的菜单、唯一 ID 与关闭清理 |
| `settings/use-connection-catalogs.ts` | 目录／额度读取、请求取消、陈旧响应丢弃、变更局部失效与订阅释放 |

原有 General／Models／Backup／Ask 页面及模型列表弹窗保持各自职责；表单拆分不改变凭据存储、分流、报价、扣费与数据租约路径。

## 维护责任

| 负责文件 | 维护内容与边界 |
| --- | --- |
| `public/styles/tokens.css` | 全局色彩、尺寸、字重、间距、圆角、层级与动效变量；三个字体角色仍来自生成入口 |
| `public/styles/base.css` | reset、默认排版、表单继承、焦点、选区和滚动条 |
| `public/styles/controls.css` | 表单、按钮、图标、勾选、开关（`.switch`，宿主用 `--sw-w`／`--sw-h` 定尺寸）、分段、滑杆、共享菜单（`.menu`／`.menu-item`）及共享 Tag 分类色点 |
| `public/styles/ui.css` | 跨工作区使用的顶栏、额度、组合布局、分栏、舞台／图片、图片栏／缩略图、结果操作组、提示词卡片（规则限定 `.promptbox`，角色编辑器的标签条不受影响）、加载、灯箱、通用弹窗与 sheet 宿主 |
| `public/styles/styles.css` | 绘图布局、画幅、参数导入、图片栏扩展及结果元数据；先放原公共元数据规则，再放绘图覆盖 |
| `public/styles/chat.css`／`tags.css` | 对话／词典布局与各自上下文；按各工作区加载 |
| `public/styles/editor.css` | 独立编辑页面、画布及版本栏；工具栏、放大／Director 共用的紧凑面板几何与排版、去背景变体与工具角标 |
| `src/layer/*.vue`、`use-layer-workspace.ts` | Koma Layer 拆分工作台的共享状态与各子视图 scoped 样式（顶栏／浮岛胶囊、空态、底部双层画布工具、自动拆层与候选池、图层栈与精修检查器、局部补画）；直接消费 `controls.css`／`ui.css`／`editor.css` 材质与主题 tokens，不再维护全局 `layer-panel.css` |
| `public/styles/settings.css`／`transfer.css` | 设置与备份界面；持续加载。设置行统一为「文字列 + 一个控件或一组控件」：`.s-ctl` 控件组、`.s-field` 字段宽度（≤640px 换到文字下方）、`.s-toggle` 开关、`.s-block` 整行内容、`.s-meta` 标签加说明 |
| `src/home/*.vue` | HOME 头部、空状态、继续／进行中、定稿与大图的 scoped 布局；不复制 IMAGE／CHAT 全局样式。HOME 标记复用 `WaveMark.vue` 的分块动画与现有品牌字标；`HomeEmpty.vue` 维护五格欢迎卡，整页空状态柔光与静态粒纹归 `HomeWorkspace.vue` scoped 样式，不写全局背景补丁。其独立样式块仅维护带 HOME 临时状态限定的 View Transition 伪元素；资源 URL 留给既有服务 |
| `src/ask/AskModelPicker.vue`、`AskSend.vue`、`AskActivity.vue`、`src/bridge/DirectoryChip.vue` | ASK 与 HOME 共用的模型菜单、发送／停止、运行动作与工具计数、目录状态与菜单；目录的 HOME 尺寸通过 prop 区分，菜单 ID 保持唯一，停用时关闭 |
| `src/shared/TagPicker.vue` | 选择器私有 scoped 规则、局部输入底色、加载动画与移动覆盖；通用 `.sheet` 外框仍由 ui 管理 |
| `src/workspaces/tags/TagResult.vue` | 关键词卡片的文字、选中态及统一更多菜单；向工作区发出组合、复制事件，菜单仅提供复制与外链打开 Danbooru，样式归 `tags.css` |
| `src/shared/HighlightInput.vue` | 高亮宿主与镜像指标采用普通样式块，自动补全采用 scoped 样式块；详见下文 |
| `src/shared/ToastList.vue` | Toast 的 scoped 外观、动画、局部底色、移动布局及减少动效下的真实计时例外；车间通知避开 ASK 的启动图标、结果胶囊与窗口操作 |
| `src/shared/ConfirmSheet.vue` | 确认内容与脚注的 scoped 规则；通用 modal 框架仍由 ui 管理 |
| `src/navigation/NavigationBar.vue` | 活动栏、侧栏外框、拖宽手柄与窄屏抽屉（含遮罩与抽屉内设置入口）的 scoped 样式；工作区的左侧让位只通过 `--nav-inset`（`tokens.css` 缺省 0，由 `navigation/service.ts` 写入），`base.css` 的 body、`editor.css` 的独立编辑页与 `tags.css` 的固定导航各读一次，不加其他全局补丁 |
| `src/navigation/WorkspacesView.vue`、`ExplorerView.vue`、`ConversationsView.vue`、`ImagesView.vue` | 四个侧栏视图各自的 scoped 列表样式：工作区行、最近企划与默认企划（文件树复用 `bridge/project/ProjectFileTree.vue`）、历史对话行与翻页、生图历史日期分组网格与原图只读弹窗；数据只来自 ASK、绘图和 bridge 服务，状态与分页规则归 `navigation/state.ts` |
| `src/shared/BrandButton.vue` | 各工作区左上品牌按钮的结构（标识、字标、副标）；全局 `.brand-button` 外观仍在 `ui.css`，TAGS 尺寸在 `tags.css`。宽屏点击打开设置，活动栏浮动时作为浮岛打开导航抽屉 |
| `src/sprites/SpritePlan.vue` | 立绘表情列表方案审阅（逐条保留／修改／删除／新增、接受与撤销）的 scoped 样式；立绘工作区布局仍归 `SpritesWorkspace.vue` |
| `src/workspaces/image/EmptyStage.vue` | 空白页的 scoped 布局与说明；品牌子组件的字形样式用明确的 `:deep()` 保留 |
| `src/ask/AskDrawer.vue` | ASK 五态透明容器、磨砂材质的局部别名、胶囊基线、窗口及响应式边界；材质颜色由 tokens 管理，图标整数网格与呼吸归 `AskMark.vue`，紧凑草稿归 `DraftCard.vue`，输入与消息的透明底归各自组件；车间不挤压工作区布局，HOME 停靠与手机端全屏共用该组件的实色表面，背景交互由工作区模板随全屏状态隔离 |
| `src/ask/AskStream.vue` | 提问气泡与右对齐、消息间距、正文对比度和行高、复制／编辑／分支操作及候选图片；工具摘要与明细的私有样式归 `AskToolGroup.vue`，抽取工具组件时保留消息布局规则 |
| `src/ask/AskMarkdown.vue` | ASK 回复与提问的 Markdown 内容排版，标题层级、嵌套列表、引用、表格与代码块滚动；解析树到 Vue 节点的映射，不接管窗口和消息操作布局 |

绘图与 EDIT 通过 `src/app/nai-composer.ts` 共享 `src/shared/nai/` 展示控件，各服务独立持有数据、异步写入目标和控件 ID；EDIT 的专用强度／噪声与 Seed 控件归 `EditorParameters.vue`／`src/workspaces/edit/EditWorkspace.vue`，编辑页面布局归 `editor.css`。

`GuidanceControl.vue` 共用 Guidance 滑杆、手输值与同行 Variety+ 小按钮；开关消费共享按钮材质，按官方 V4.5 能力显示，不增加参数面板行高或公共样式补丁。

`AppIcon.vue` 与 `BrandMark.vue` 统一引用页面内的 SVG symbol，由外壳唯一挂载 `IconSymbols.vue`；开发预览也挂载同一组件。图形源仍为 `public/assets/icons.svg`，通过 raw import 随应用打包，不再在运行时单独请求外部 SVG sprite，避免一次资源加载失败使关闭、搜索或品牌图形持续空白。

`src/shared/ThemeToggle.vue` 维护五个工作区共用的单击外观按钮，当前暗／亮分别用本地图标精灵中的月亮／太阳表示，标签说明下一步切换目标；不依赖菜单。`src/app/theme.ts` 同时提供按钮和通用设置的两档选择，首屏脚本与服务均以暗色为缺省，不监听系统颜色。

Photopea 应用级唯一宿主、固定紧凑顶栏与加载／错误反馈归 `PhotopeaPanel.vue` 的 scoped 样式，覆盖当前工作区。顶栏无展开／折叠功能。回传下拉复用共享菜单；分体边角只在存在两个按钮时生效，融合的独立确认按钮使用完整圆角。跨域 iframe 内部只用官方 Environment API 设置首次创建时的 White／Dark Blue、中文、面板折叠以及菜单／工具白名单，配置归 `photopea-scripts.ts`，不覆写第三方 DOM／CSS。

宿主容器为相对定位的 block，使用 `overflow: clip` 阻止 iframe 内部聚焦导致宿主自动滚动；iframe 绝对固定 `top: 0; left: 0; margin: 0`，宽高均为 100%。不使用固定 gutter 扩宽，避免裁掉右侧工具。

NAI 提示词内底栏归 `NaiPromptOptions.vue`，档位菜单归 `NaiSelect.vue`，模型区（模型框与模式／Effort 分段）归 `ModelField.vue`，画幅归 `DrawingControls.vue`；复用站内 popover 和共享菜单，不新增全局补丁。

组件私有规则归对应 Vue，不保留第二份全局副本。

通用菜单的表面、行高、状态、分组标题、右侧附注、分隔线与入场写在 `controls.css`；`conv-menu`／`model-panel`（chat）、`conn-menu`（settings）与各组件菜单只保留宽度、定位和特殊部件，例如画板行内 ⋯ 与底栏、模型分组、编辑参数输入。EDIT 画布工具弹窗的玻璃材质例外统一归 `editor.css` 的 `.editor-flyout`，与底部工具胶囊共用表面。ASK 浮层以 `--glass-pop-*` 替换普通菜单表面，行状态仍取共享规则；ASK 与原有任务菜单在触屏保持 32px 行的例外由 `PopoverMenu.vue` 的 `compact` 属性启用。

外部协同目录标签归 `src/bridge/DirectoryChip.vue`，锚定菜单的定位和焦点清理归 `shared/ui/PopoverMenu.vue`；ASK 内通过 `AskMenu.vue` 注册关闭层，HOME 直接使用通用菜单，材质取共享菜单；手动 JSON 兜底归 `BridgeSettings.vue`，在已有设置 ASK 页面内复用共享设置行。无资料选择或独立导出弹窗。

企划集界面归 `src/bridge/project/` 的 scoped 样式：`ProjectPanel.vue` 管居中弹窗、右上关闭、导航、卡片总览与响应布局；以命名容器 `project-window` 的宽度驱动列数与详情适配。`ProjectCharacter.vue` 管角色检视、服装选择与原文阅读框，`ProjectCharacterForm.vue` 管新建／编辑角色表单（服装列表、冲突确认与窄屏内边距），`ProjectImport.vue` 管导入入口、重名确认与结果提示，`ProjectMedia.vue` 管立绘／参考图缩略条及大图弹窗，`ProjectImage.vue` 管图片适配、图内棋盘底、同图衬底与参考图边缘渐隐，加载后提供实际尺寸及比例。`ProjectFile.vue` 管资料原文并将图片交给 `ProjectImageFile.vue`，后者共用参考／成果的图片舞台、底部信息和按需说明，不再固定图片高度。图片使用懒加载和独立资源清理；不复制静态预览样例数据，不在全局 CSS 增补企划专用覆盖。操作继续复用 `ProjectActions.vue`、`PopoverMenu.vue` 和现有服务，底部 EDIT／下载快捷按钮与更多菜单使用同一操作状态。

任务与配方审阅归 `DraftSlate.vue`，文件紧凑行与可读详情归 `DraftFiles.vue`；共用 DraftCard 的图标槽、缩进和颜色变量。完成记录复用 `AskToolGroup.vue`，外部来源以同行小字显示，详细来源按需展开；不添加全局补丁或独立草稿卡。

连接图标由 `src/shared/ConnectionAvatar.vue` 统一展示，`src/domain/connection-icon.ts` 优先按官方 Profile／已识别官方地址选择 Logo，其余按 Profile 能力选择通用图标：仅图像为图片框，仅文字为气泡，同时启用图像与文字为三层叠层符号（`i-connection-multi`）。统一复用模型 Logo 和站内 sprite；设置卡片和供应商模型列表标题的图标容器、尺寸仍归 `settings.css`；模型页来源行不重复图标。

连接卡内的图像／文字用途行、已启用／已选计数、只读生图顺位和模型页的分组、来源、主题及响应式布局归 `settings.css`。模型页由 `ModelsSection.vue` 维护分组、标题右侧来源「＋」与保存，`ModelSourceRow.vue` 维护 ID 原位编辑、恢复自动匹配和开关交互，`ModelSourceAdd.vue` 维护按需显示的紧凑来源添加表单，`ModelEntryDialog.vue` 维护名称／默认参数与新增表单；生图排序弹层复用共享 `.modal`，列表专属样式归 `ConnectionOrderDialog.vue` 的 scoped 样式。顶栏实际来源的 Logo 与同行张数估算归 `ui.css`，不增加下方注释行。

### 高亮、Teleport 与公共结构

- `.hl-wrap`、textarea 和镜像的指标保留原全局选择器，使绘图／对话／编辑的上下文高度与边框覆盖继续生效。组件仍由 Vue 创建节点，原生测量与滚动逻辑不变。
- `v-html` 生成的权重标记使用 `:where(.hl-mirror) .w`／`.w-mark`，限定在镜像中，同时保留原选择器权重。自动补全的单行布局归组件，表面、行状态与入场取共享菜单，不再依赖绘图样式。
- `HighlightInput` 的 `highlight` 显式默认为 `true`，保留 IMAGE／EDIT 的 NAI 正负词及角色权重高亮；仅通用 EDIT 修改说明传入 `false`。NAI 编辑器未启用自动补全；共用同一组件不代表开启所有可选功能。
- Tag 选择器、自动补全和 Toast 的 scoped 属性随节点进入 Teleport 宿主；规则不依赖原工作区的父节点。Toast 仍可进入原生 dialog 的顶层，不改变层级或焦点行为。
- `.stage`／`.viewport`／`.print`、图片栏／缩略图、组合面板和 `.result-actions` 存在编辑或对话消费者，因此继续共享；仅图片结果的元数据、参数、Seed 和关联容器查询归入绘图 CSS。

### 编辑版本栏的继承边界

EDIT 已独立，版本栏由 `editor.css` 的 `--editor-rail` 管理，不再继承底下工作区的尺寸。画板菜单呈现归 `src/shared/boards/BoardMenu.vue`，`src/workspaces/edit/EditBoards.vue` 只负责编辑画板业务接线。重绘／放大共用 `EditToolMode.vue` 的分体入口、尺寸对齐、类型菜单定位及生命周期，表面与菜单行复用共享样式；原生／外部放大的模型与参数过滤归 `EditWorkspace.vue`，不改放大服务链路。模板内范围覆盖层归 `EditWorkspace.vue` 的 scoped 样式，尺寸角标与指针几何由 `src/native/focus-region.ts` 更新，不新增公共 Canvas 补丁。

Director 魔棒、工具条、强度分段与选项菜单的私有规则归 `DirectorTools.vue`；批注、重绘、放大与 Director 弹窗共用 `.editor-flyout` 材质、菜单行和反馈，放大与 Director 参数共用 `.editor-mini-*` 行和动作布局。倍率、尺寸和执行按钮保持单行，放大面板按内容宽度展开并受视口限制，不将按钮挤到下一行。根弹窗定位归 `src/workspaces/edit/panels.ts`，位于主编辑胶囊上方 8px 并限制到视口内；打开时隐藏上方画笔／批注操作胶囊但保留占位，关闭后原位恢复。NovelAI Upscale 与其他模型文字使用 `--sans`／`--fw-semibold`，不改共享菜单字重。

EDIT 底部按编辑、视图、图片操作分为三个同高玻璃胶囊，复用发送胶囊的材质与亮暗悬停；移动端同样绝对定位在画布内，不增加独立底板，宽度不足时按整组居中换行，蒙版画笔按需展开在上方。工具尺寸使用 `--editor-tool-size`，鼠标 32px、触屏 36px；主生成按钮的尺寸规则限定在 `.composer-foot`，不得影响弹窗。布局归 `editor.css`，`src/native/editor-toolbar.ts` 只测量整体高度，为画布与对比控件留位；不搬移 Vue 节点，页面隐藏时暂停 Observer 与 rAF，恢复时重新测量，卸载时清理。

结果比较由 `EditComparisonTools.vue` 呈现，直接位于 `.editor-toolbar` 的独立上排；只接收状态并发出查看／色彩／融合／应用事件，预览与写入仍由原服务负责。窄屏复用 `EditToolMode.vue` 的文字主按钮及 `after-options` 插槽；图标统一由 `shared/PhotopeaIcon.vue` 提供，胶囊与应用按钮的局部尺寸归 `editor.css`。CHAT 的 `AnnotationReview.vue` 沿用共享 `.seg`、`.switch` 和按钮，不复制另一套工具栏或业务状态。

EDIT 右上角发送操作带的横向布局、胶囊玻璃与亮色悬停归 `editor.css`，行为见[批注交接](../workspaces/annotations.md#edit选区与交接)。它复用 `PopoverMenu` 的开闭与焦点策略，并显式开启横向键盘导航和关闭后保留节点，以支持原生 `display/overlay` 过渡；其他菜单保持原行为。

批注覆盖层与专用工具栏归 `shared/annotations/RegionAnnotator.vue`，指针与临时几何归 `native/region-annotator.ts`；共享 `AnnotationCard.vue` 在 ASK 使用 `usePopover` 列表，在 CHAT 内联展开。控件沿用主题变量与图标库，图像上的线框／编号采用独立媒体强调色，不追加全局样式覆盖。

版本栏使用 132px／中等宽度 112px 及原有窄屏断点；主动折叠用 `.editor[data-rail="off"]` 设置为 0，不读取其他工作区的 `--hist`。

Koma Layer 通过 `EditWorkspace.vue` 的 Teleport 宿主在两套布局间复用同一套状态（`src/layer/use-layer-workspace.ts`）与组件：传统布局（`!coCreate`）将项目菜单与原图对照放在中栏画布左上角，EDIT 顶栏提供编辑／分件切换与 Photopea 精修。左栏承载拆层与补画，右侧 `.layer-rail` 可拖动左缘调宽、双击重置，也可经顶栏或图层栏按钮收起；画布协创 BETA（`coCreate`）将项目胶囊与视图切换放入画布顶部玻璃浮岛，右侧单一玻璃托盘以「图层／拆层／局部补画」三页签承载全部任务，移动端共用 `canvas-sheet` 抽屉与窥视条。图层栈采用独立滚动树、悬停显露行操作与平齐的双行底栏（按需向上展开「精修／变换」+ 单一无缝分体导出），不在灰底上嵌套灰框；空画布状态经独立 `emptyHost` 居中在舞台内，底部双层画布工具（上方上下文参数条、下方主工具与底板／缩放弹出菜单）复用 `.editor-tool-capsule` 与 `PopoverMenu`。

## 角色、画板与命名

多角色／画板样式归属：胶囊与下拉在 `shared/boards/BoardMenu.vue`；角色折叠列表、文本页签和放大定位栏在 `CharactersEditor.vue`；定位板与点位在 `CharacterPosition.vue`。历史归属圆点留在 `ImageLibrary.vue`，角色草稿合并和新画板应用入口留在 `DraftCard.vue`。全部复用站内 tokens 与现有高亮输入，不新增全局覆盖。

AI 命名的共用星光／停止按钮与状态动效由 `src/shared/AiNameButton.vue` 的 scoped 样式负责；画板胶囊内的位置归 `shared/boards/BoardMenu.vue`，ASK 标题与手动改名行归 `AskConversations.vue`。命名模型设置复用现有设置行与模型列表；减少动效时停止脉动，不新增全局规则。

绘图统一底栏、三段导航与抽屉动画归 `DrawingBottomPanel.vue`，参考缩略图及控件私有排布归 `NaiReferenceEditor.vue`，原参数宿主归 `DrawingParameters.vue`，底栏表面归 `ImageWorkspace.vue`；不改公共 scrub 的填充矩形样式。

会话内紧凑 Todo 与高度展开动画归 `src/slate/AskTodos.vue`，280px 轻量总览归 `SlatePanel.vue`，必要的成果选图／查看归 `SlateDeliverable.vue`；复用共享 modal、控件和 tokens。没有大任务板、单项详情编辑或常驻关联行，不新增全局样式补丁。

供应商配置复用共享 modal、输入控件与设置样式；原有 Koma Logo＋品牌名排布、字段间距、Key 内嵌显隐按钮和保存 Key 复选行归 `settings/SupplierDialog.vue` scoped 样式。原全屏 Key gate 组件、属性钩子和全局专用样式已删除。

## 样式检查

### 按改动检查

```sh
npm ci
npm run styles:check
npm run check
```

`stylelint.config.mjs` 为唯一样式检查配置，精确锁定 Stylelint 17.16.0 和 Vue 样式解析器 postcss-html 2.0.0。`styles:check` 检查 `public/styles/**/*.css`、`src/**/*.css` 与 `src/**/*.vue` 的样式块，不解析 Vue 的脚本、模板事件或动态样式值。

`check` 仅执行严格类型、纯逻辑单元测试和构建；样式与字体检查为按需命令。CI 额外只跑少量业务冒烟，不对 CSS 值、尺寸、动画或视口间距做断言。纯样式调整目视核对涉及页面即可，不要求全量浏览器回归。

生成字体 CSS、构建输出、依赖和 `.local/` 不参与手写样式检查。字体仍由 `fonts:check` 核对配置、生成声明、字体资源、许可与预加载，不因排除生成文件而放弃验证。

### 规则与例外

- 检查 CSS 语法、未知属性／值／函数／单位、非法颜色、重复声明／自定义属性、被简写意外覆盖的属性、关键帧与媒体特征等实际错误。
- 不检查排版格式、不限制选择器命名或复杂度、不禁止合法重复选择器、不重排声明，不强制 scoped 或全部 token 化。连续且语法不同的兼容声明可以保留。
- 手写 `font-family` 使用 `var(--sans)`／`var(--mono)`／`var(--brand)` 或 CSS 继承关键字；`font` 简写须以字体角色结束或使用继承关键字。三个角色的定义禁止出现在手写 CSS，统一由字体配置生成。
- 图标尺寸 `--ico` 只接受 `var(--ico-xs|sm|md|lg)`，`stroke-width` 只接受 `var(--ico-stroke)`／`var(--ico-stroke-strong)`。ASK 上下文占用环是独立 viewBox 的进度环，就近注明后保留原线宽。
- 禁止无说明的 `!important`。必要例外使用就近的 Stylelint 指令，注明具体原因；缺少说明、无效作用域和已经无用的禁用指令同样报错。不要用文件级豁免跳过新问题。
- Vue 的 `:deep()`／`:global()`／`:slotted()` 作为合法伪类处理；允许现有容器查询、现代色彩函数与上下文覆盖。

现有优先级例外保留原声明和值：

| 位置 | 保留原因 |
| --- | --- |
| chat／editor／settings／通用 modal 的 `[hidden]` | 使隐藏状态优先于组件 display 布局 |
| controls 中 `.fld-hero` 及其 resized 状态 | 提示词占用剩余高度，手动调整后停止伸展 |
| ui 的 reduced-motion 区域 | 覆盖组件动效，并将加载光带改为可见的静态状态 |
| Toast 的 reduced-motion 计时器 | 隐藏进度动效，但保留真实停留时长，避免提示立即消失 |

共享颜色和字号继续优先消费现有变量；图片几何、光学校正、类别色和组件局部数值可以保留。是否值得新增 token 由实际复用语义决定，不靠 lint 将所有数值机械替换。

### 检查范围与依赖

按变更运行 `styles:check` 或完整 `check`；UI 基础视口为 320／390／768／1440px。跨工作区共享控件、Teleport、普通样式块和词典依赖必须按归属文档维护，不为消除选择器而改业务或外观。

依赖安全结论须注明版本和检查时间，不沿用历史漏洞数量或「零告警」作为当前结果。检查只使用仓库固定模式，不接受用户输入，工具依赖不进入静态产物或无需安装依赖的本地包。若更新检查依赖，核验锁文件并复验规则，不强制降级或放宽检查来消除告警。

## 字体配置与重建

### 唯一配置来源


| 文件 | 职责 |
| --- | --- |
| `config/fonts.json` | 字体族、样式、字重映射、格式、许可路径、用途与预加载清单；资源圆体还声明离线源文件及工具版本 |
| `config/font-ranges/koma-rounded.json` | Unicode 分片的唯一源配置；不按字重重复手工维护 |
| `scripts/build-font-css.mjs` | 仅用 Node 生成字体声明与角色，并检查资源、许可、预加载和生成一致性 |
| `public/fonts/index.css` | 生成输出，供浏览器加载；不要手改 |
| `scripts/build-rounded-font.py` | 可选的离线 WOFF2 重建，读取同一清单和分片配置 |

三个字体用途也由清单生成，其他样式继续只消费 `var(--sans)`、`var(--mono)`、`var(--brand)`：

- `sans`：Koma Rounded 与 sans-serif，用于界面中英文。
- `mono`：JetBrains Mono Variable、Koma Rounded 与 monospace，用于参数／数字等。
- `brand`：Fredoka Variable、Koma Rounded 与 sans-serif，仅用于品牌字。

资源圆体仍为三个静态字重：400＝Regular，500＝Medium，`600 700`＝Bold；保留 `font-synthesis: none`。JetBrains Mono 与 Fredoka 继续使用原有可变字重与字符覆盖。没有重新切分或合并 WOFF2，原文件名、二进制、比例 `·`／`×` 字形和许可均保留。

HTML 的拉丁字体预加载与清单保持一致，检查程序核对 type 和匿名 crossorigin。只使用统一字体 CSS，不增加第二份手写声明。

### 日常维护

修改字体清单或范围后运行：

```sh
npm run fonts:build
npm run fonts:check
```

如调整预加载清单，同时更新 `index.html` 的对应 `<link>`；不匹配时生成与检查都会报错。生成失败不会覆盖现有 CSS。源码中的生成文件应随清单变更一起提交。

`npm run dev` 与 `npm run build` 会先生成字体 CSS；已开启的开发服务器中修改配置后，重新执行 `fonts:build` 即可更新静态 CSS。字体配置变更应在构建前显式运行 `npm run fonts:check`，避免构建自动生成后掩盖漏提交；普通检查不重复执行字体专项验证。

普通构建只需要 Node 与已提交的 WOFF2，不需要 Python、原始 TTF、外部字体服务或额外 npm 依赖。

### 可选：更新字体二进制

只有主动更新字体资源时才执行以下流程。源文件由维护者自行准备，不纳入普通构建或发布包：

```sh
python3 -m venv /tmp/koma-font-tools
/tmp/koma-font-tools/bin/python -m pip install fonttools==4.60.1 brotli==1.1.0
/tmp/koma-font-tools/bin/python scripts/build-rounded-font.py /path/to/ttf-dir
npm run fonts:build
npm run check
```

源目录需含清单指定的 `ResourceHanRoundedCN-Regular.ttf`、`Medium.ttf`、`Bold.ttf`，版本为 0.990。离线脚本核对工具版本，保留比例字形补丁与内部重命名；先在同一文件系统的临时目录完成全部分片，再替换 `files/`。生成失败不清空原目录，替换异常尝试恢复原目录；极端恢复失败时保留原文件的暂存目录。许可文件不参与替换。

可用 `--output /path/to/scratch-family` 将重建结果写到临时位置而不替换正式资源，`--workers` 控制离线处理进程数，默认最多 4 个。该设置与应用任务并发无关。

字体来源、比例字形修改及许可见[第三方资源](../third-party-assets.md)。

## 演进

`src/ask/retrospect/` 持有演进界面私有样式。`RecipeInspector` 统一正式与静态预览的配方外壳、停靠／关闭控件和操作插槽，`ComparePair` 复用 PopoverMenu 与 `CompareIdentity`；局部下拉箭头使用专属类名，不复用全局抽屉的 `.caret`。`RecipeReview`／`GroupBody` 持有浅槽连续分组与现有 Diff token，不在宿主另写一套正文覆盖。关系图与大图由 `StageDock` 统一承载底部胶囊，复用 EDIT 材质与按钮，`GraphTools`／`StageTools` 只提供当前视图工具；`StageDock` 测量自身高度供窄屏配方浮窗避让，隐藏视图不覆盖有效测量，卸载清理 Observer。画布不为工具栏裁切留白，工具宿主透传指针事件，仅胶囊恢复交互。选择复用 EditToolMode，批注编辑条沿用区域批注呈现；配方开合／停靠状态和画布避让归 `RetrospectPanel`。`VersionGraph` 在原生相机绘制中同步更新局部 CSS 圆点背景的尺寸、偏移与密度淡化，以及节点控件反向缩放变量和细节档位，不增加监听器、动画循环或全局样式。`EvolutionAction` 共用 PopoverMenu、AppIcon 与现有图片操作栏，承载单图提拔和工坊交付，不另起工具栏；`WorkshopNode` 的轻量待交付挂件只参与场景布局，沿用同一指针驱动与曲线，状态区分待交付、已停止与目标失效。`VersionNode` 持有图外标题、相册下方的短圆角状态浮片、唯一选中边界及右侧图钉，复用 `i-pin`；图钉和分页为独立按钮，隔离指针与双击事件，恢复经宿主复用原端口。`node-chrome.ts` 共用上下文字预留、状态行尺寸与缩放档位，供画布命中和渲染使用。节点拖动的原生 rAF、Pointer Capture 和取消清理由 `VersionGraph` 持有；`continuation.ts` 共用连线与后继放置计算，手动锚点与画布镜头在本页 store 保存，不进入演进修订号；指针过程由原生驱动，离开关系图或卸载时才提交镜头快照。实际新增版本继承预留锚点，重开不重新布局或适应全图。`RetrospectHost` 负责唯一 ASK 浮窗的 Teleport，主外壳仍只挂一个实例。字段规则、选择／批注与状态生命周期仅在[演进专题](../workspaces/recipe-retrospect.md)维护，原型方案仍在 `.local/`，不打包未选分支。

## IMAGE／EDIT／CHAT 协创布局

共享交互与断点只在 [ASK UI](../ask/ui.md#12-画布协创beta) 维护，材质与动效见[设计语言](../product/design-language.md#画布协创beta)。代码按以下归属修改，不重新加入传统手机布局的全局覆盖：

| 入口 | 责任 |
| --- | --- |
| `ask/canvas-presentation.ts` | 共用偏好、各工作区面板选择、紧凑覆盖状态、面板头折叠与过渡状态；不持有第二份业务数据 |
| `ask/presentation.ts`、`RetrospectHost.vue` | 选择唯一 ASK 的宿主；`selectCanvasPanel` 统一切换并在显式打开时调用 `ask.show()`，`onLocate` 协调定位后的面板收起；显式 reveal、快捷键与引用复用同一状态 |
| `shared/ui/CanvasPanelSwitch.vue` | 分段切换、滑块测量与 `data-placed`／`data-ready`；Observer 随 KeepAlive 暂停／恢复／清理，工作区只传选项和选择 |
| `shared/canvas-surface.css` | 托盘、面板头与玻璃变量；普通控件仍在 `controls.css` 读取 `--menu-*`／`--tip-*`，Teleport 弹层自身也挂协创作用域 |
| `shared/canvas-motion.css`、`shared/ui/use-transient-mark.ts` | 托盘／内胆与画布退后动效；凹槽短时标记只在用户展开时触发，自动出现或返回页面不重播 |
| `shared/canvas-history.css` | IMAGE 历史与 EDIT 版本的手机浏览层、自适应列和材质；由各工作区 scoped 载入。8px 虚化放在 dialog 的 `::backdrop`，覆盖图片和已打开的表单；画布本身只放大偏移，不重复叠加滤镜 |
| `ask/canvas-sheet.ts`、`native/canvas-sheet.ts`、`shared/canvas-sheet.css` | IMAGE／EDIT／CHAT 共用手机底部抽屉：半屏／全屏与上次面板状态在 `canvas-presentation.ts`；组合函数给出抽屉模式、覆盖判定、切换显示、把手单击、输入聚焦升全屏和遮挡高度 `--sheet-cover`；原生驱动只写 `--sheet-drag` 与 `data-sheet-dragging`，松手再定档。样式钩子为 `.canvas-sheet`／`-host`／`-tray`／`-content`／`-ask`／`-grip`，IMAGE／EDIT 收起态的 `.canvas-sheet-peek` 与悬停入口也在此维护；底部保留输入栏或操作栏、各面板并入头部一行的方式，归工作区样式 |
| `native/canvas-splitter.ts` | 分隔条逐帧仅写委托的 CSS 变量，结束保存比例；监听及 VisualViewport 更新随工作区暂停和清理 |
| `ImageWorkspace.vue`、`ImageLibrary.vue` | IMAGE 视图／表单／配方与底部操作宿主；同一历史列表 Teleport 到图片贴边槽或手机浏览层，分类及原生 dialog 焦点归列表组件 |
| `ImageStage.vue`、`retrospect/StageImage.vue` | 在原适应尺寸计算中预留桌面历史槽宽，手机取消预留；图片和凹槽作为一组排布，不覆盖原图 |
| `ImageResultActions.vue`、`use-image-actions.ts`、`ImageResultDetails.vue` | 大图与演进检视共用原收藏、下载、交接及参数复制路径；操作沿用 EDIT 工具胶囊 |
| `retrospect/surface.ts`、`RetrospectPanel.vue` | 同一 dialog 的模态／嵌入生命周期及查看状态；同一 `StageDock` 进入生成按钮旁宿主，`RecipeInspector` 进入侧栏，不增加第三栏 |
| `EditWorkspace.vue`、`edit-canvas.css` | EDIT 宿主和 scoped 私有布局；原画布驱动预留版本槽宽，不承担已删除的旧底栏测量 |
| `ChatWorkspace.vue`、`chat-canvas.css` | CHAT 宿主、悬浮入口、会话抽屉和台面滤罩；`ContextPanel.vue` 的 embedded 模式由 `open` 属性控制，不触发模态聚焦；楼层内容仍归 `chat.css` |
| `tokens.css` 的 `--composer-*` | CHAT（`chat.css` 的 `.chat-composer`）与 ASK（`AskComposer`、`AskSend`、`AskModelPicker`、`DirectoryChip`）输入栏共用的外壳尺寸；改规格只改令牌，不在任一方覆盖另一方的样式 |
| `CompactLayoutNotice.vue` | 应用级窄屏建议，读取同一模式偏好；不刷新、复制工作区或叠加已有模态层 |
| `navigation/service.ts`、`NavigationBar.vue` | 协创（`dockedCanvas` 不为空）或窄于 1080px 时活动栏浮动、侧栏成抽屉；抽屉与协创 `panel` 互斥（打开抽屉在紧凑布局下置空 `panel`、ASK 全屏时先收起 ASK；`panel` 有值或 ASK 全屏时关闭抽屉），不另设面板状态 |
| `HomeHead.vue`、`TagsWorkspace.vue`、`AskDrawer.vue` | HOME／TAGS 读取同一 BETA 偏好，用根作用域与 `data-beta` 切换角落岛及停靠材质，保持各自布局 |
| `SettingsOverlay.vue`、`settings.css` 末尾「Canvas collaboration (BETA)」 | 打开设置时读取 BETA 偏好（`beta` 快照）并挂 `is-beta`／`canvas-collaboration`；`.set-home` 平时 `display: contents`，BETA 时成为返回岛；分组岛复用 `CanvasPanelSwitch`（`meta` 显示数量）；scoped 载入 `canvas-surface.css` 提供玻璃变量，设置旁的三个弹窗由宿主传入类，设置内的弹窗继承；弹窗材质与进场按 `.modal.set-ui:is(.canvas-collaboration, .settings.is-beta *)` 归设置样式，关闭同步退出 |

`panel` 管按钮选中、焦点和 Esc；`shownPanel` 在退场期间保留原内胆，`trayHeld` 延后释放列宽，`switchInTray` 让手机切换控件留在抽屉头直到退场结束。各工作区把 `trayDuration`（读 `--t3`／`--t2`）传给 Transition；共享抽屉样式在 `canvas-motion.css` 之后载入，手机外壳只位移、内容单独渐显，不叠加外壳透明度或台面 `filter` 动画。ASK 流的激活跟随 `panel` 而非 `shownPanel`，退场中重开仍回到最新。同一拍内选中又恢复的面板不留下记录；切出时已关闭则直接释放。`trayMotion` 跳过开关 BETA／切页的过渡，`paneMotion` 在结束后清除，KeepAlive 插回不重播。ASK 的 `data-arriving` 同样只跳过该次内容入场。设置主窗口的进场用 `@starting-style`，退场只在 `@supports (overlay: auto)` 下以 display／overlay 离散过渡延后隐藏，不推迟 `close()`。二级弹窗只做进场，关闭时立即释放内容与遮罩，不保留已失去 `[open]` 布局、清空字段或 Key 的窗口做退场动画；分组入场依赖 v-show 由隐藏变为显示时 CSS 动画自然重播，不另设标记。

`useCanvasSheet` 的 `stageCovered` 仅在手机 ASK 全屏时隔离舞台，半屏仍可交互；台面标记 `data-receded`／`inert`，不隔离包含侧栏的整个工作区。IMAGE 用 `paused` 暂停观察器、揭示和波浪；EDIT 的 `canvasPaused` 还包括全屏表单，只暂停画布／框选，保留底部生成与工具栏尺寸更新，ASK 全屏才暂停工具栏测量。收起恢复原驱动。EDIT 的遮挡量测量固定 `#editorCanvas`，通过 `--sheet-cover` 收缩内部编辑视口；不可测量随遮挡量变化的视口本身，以免形成尺寸反馈。抽屉监听与 Observer 随工作区活动周期清理。演进嵌入时不测量浮层避让高度，返回浮窗恢复 Observer 并负责清理。生成任务不会因切页取消。

手机抽屉头使用 `canvas-tray-head` 与 `data-sheet-grip`，收起入口、半屏／全屏切换和拖拽走同一驱动；不展示旧面板头的关闭／折叠按钮。选项菜单用 `menu-class="canvas-options-menu"`、`pointer-focus="menu"`，不将初始焦点环落到首按钮。

手机拖拽在按下时测量边界，移动只计算高度并以 rAF 合并样式写入，不交错读取刚修改的布局；逐帧 `--sheet-drag` 只写在抽屉上，不让背后的画布继承更新。触屏从把手的隐式 Pointer Capture 转交宿主会冒泡一次 `lostpointercapture`，只处理宿主自身失去捕获；取消手势、窗口失焦或视口变化恢复起始状态，退出清理待执行帧与捕获。CHAT 只有固定高度的非空消息流增加遮挡占位，按内容定高的空会话不能把遮挡量再加回自己，避免 Logo 重排反馈。遮挡测量保持同一坐标系，仅在数值变化时写入。

IMAGE 底部换行按画布容器宽度，相关阈值归工作区样式；浮动操作宿主透传空白处的指针，具体工具恢复交互。历史折叠选择器明确排除 `.filmstrip`，不通过修改全局历史偏好伪装布局。表单滚动与参数区保持面板内部，不恢复页面固定脚栏。传统外壳仍分别归 `styles.css`、`editor.css`、`chat.css`。

Stylelint 检查 `src/` 下 Vue 和 CSS。相关浏览器用例等待实际隐藏／恢复、选图、画笔、草稿与生成结果，不断言过渡帧、控件坐标或材质数值。

手机玻璃由 `canvas-surface.css` 在协创作用域将虚化降至 8px、取消饱和度增强，保持同一颜色令牌。`canvas-sheet.css` 在已有 `data-sheet-dragging` 期间使用 `--glass-pop-bg` 并关闭实时背景滤镜，结束／取消后恢复，不新增手势状态；设置二级弹窗只在 `::backdrop` 虚化，手机不做整页／弹窗缩放进场。`WaveMark.vue` 在设置打开时暂停背后 Logo 的 CSS 动画，关闭后恢复。桌面浏览器的图层与内存诊断不能代替 Android 真机崩溃分析。
