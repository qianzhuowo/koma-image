# 立绘工作区（SPRITES）

更新：2026-12-03。本文维护立绘工作区的现行行为：底图、差分、去背景、审阅写入 `expressions/`，以及导出 ST-GaL 可读的 igs 图包。发布与真实待验边界见[当前状态](../status.md)。

## 1. 入口与所有权

- 路由 `#/sprites`，在唯一 App Shell 的工作区切换菜单中与 IMAGE、EDIT 等同级，KeepAlive 保活；切走不中断在途底图或差分任务。HOME 的「继续」与 `G` 可回到上次停留的立绘工作区（「继续立绘」）。
- 应用级服务 `src/sprites/service.ts` 在 KeepAlive 外持有底图与差分任务、原图和透明版的 PNG 字节与 Object URL；原图和句柄不进入深层 reactive，替换结果或销毁时释放 URL。页面组件只持有角色、服装、DNA 表单和批次名等小型状态。
- 本工作区不启用 image／chat／tags 工作区样式表，只用公共 tokens／控件与组件 scoped 样式。

## 2. 角色与 DNA

- 角色列表来自当前挂载企划的 `characters/<char_id>/`（[企划集](../integrations/bridge.md#企划目录与元数据)）。TAG 读取与企划集角色页共用 `loadProjectTags`：内嵌优先，其次索引到的 TAG 文件。没有挂载企划时提示挂载，不提供其他角色来源。
- DNA 对齐 ST-GaL 立绘工坊（`src/studio/dna.ts`），由 `src/sprites/dna.ts` 维护：
  - **固定外观**：共同 TAG 加所选的一套 `tags.outfits`（默认第一套，可选「仅共同 TAG」），不合并多套。
  - **构图**：默认 `solo, standing, cowboy shot, looking at viewer, simple background, white background`；白底供后续本地抠图。
  - **负面词**：角色 TAG 的负面部分加服装负面部分；都为空时用 ST-GaL 默认负面词。
  - **种子、尺寸**：种子 0–4294967294（0 合法），默认随机；尺寸默认 832×1216，64 对齐、64–2048。
- 选择角色或服装会用 TAG 重新填入外观与负面词；外观、构图、负面词、种子和尺寸均可在页面上修改，不回写企划。
- **手改保护**：外观或负面词与上次填入的 TAG 不同即视为手改（尚未填过 TAG 时，外观非空或负面词不是默认值也算）。此时切换角色、服装或 TAG 文件变化不直接覆盖，而是提示「用新 TAG 覆盖／保留手改」；保留后仍按新 TAG 比较，下次切换会再问。未手改时直接跟随。
- 提示词顺序为「外观 → 表情词 → 构图」，逗号（含全角）拆分后去重。表情槽与英文表情词沿用 ST-GaL 的 `MOOD_TAGS`；底图固定为「平和」（`calm, light smile, closed mouth`）。

## 3. 画底图

- 走 IMAGE 现有生成管线：以 IMAGE 当前画板的模型、采样、步数、Guidance 与质量／负面预设为基础，替换为 DNA 的提示词、负面词、种子和尺寸，单张、无角色栏与参考图；经 `collect`／`drawingPayload` 与应用级 `runTask` 的 `execute` 提交。报价、`max_cost`、分流、余额检查、取消和失败行为与 IMAGE 相同：全应用并发 1、忙时提示、不自动重试、不新增付费确认。解码与 PNG 归一完成后才退出任务回调。
- 结果只留在本工作区，不进入 IMAGE 历史或收藏。
- **重画**：沿用当前结果冻结的 DNA，次数加一，种子为 `(DNA 种子 + 次数 × 7919) mod 4294967295`（与 ST-GaL `variantSeed` 一致）。失败时保留上一张结果并只报一次错。

## 4. 批次目录（草稿区）

- 结果写入 `<企划根>/assets/sprites/<char_id>/<批次>/`，每个文件都有同名配方 `<图片名>.json`（企划集「成果」据此聚合为一项），配方 schema 为 `koma.sprite.recipe.v1`：

| 文件 | 配方 `kind` | 配方内容 |
| --- | --- | --- |
| `base-<种子>.png` | `base` | 表情、角色、服装、完整 DNA、重画次数、实际种子、实际提交的 IMAGE 参数、生成时间 |
| `<表情>-<种子>.png` | `variant` | 同上，另记差分模式、表情词、底图路径与种子；参数含强度或表情工具设置，不含图片数据 |
| `<原图名>-cutout-<阈值>[-hard].png` | `cutout` | 来源图、阈值、是否羽化；`-hard` 表示未羽化 |
- 批次名默认「日期-时间」（本地时区，如 `20261203-090507`），可改名或点「新批次」重置；须为单级目录名，最长 64 字符，不能以点开头或含 `\ / : * ? " < > |` 与控制字符。
- **写入条件**：只在企划处于读写同步（Bridge `active`）时写。底图、差分和透明版生成完成即写入当前批次（批次就是草稿区）；不可写时界面显示原因（未挂载／只读／被其他标签页占用／无权限／目录错误），结果只保留在本页，不写盘、不改存到别处、不下载。只读时可点「启用读写」走 Bridge 原有授权；授权后用「写入批次」补写。同一批次已有同名文件时不覆盖，该图显示原因；换批次名或重画即可。
- 写入目标在生成时冻结为当时挂载的企划身份；企划切换后旧结果拒绝写入。写盘经 Bridge `writeProjectFiles`（与 §7 同一入口）：经 `data.write`，已存在的同名文件不覆盖，中途失败删除本次已写文件；完成后刷新企划索引。批次文件属于企划目录数据，不进入普通备份。

## 5. 差分

按底图所用连接的目录能力选择模式，在界面标明，不悄悄切换：

| 模式 | 条件 | 做法 |
| --- | --- | --- |
| 表情工具 | 连接为 NovelAI 官方协议且型号声明 Director Tools（`augment-image`） | 底图经 EDIT 同一预处理后提交 `emotion`：官方表情 + 表情词作补充描述（`<emotion>;;<表情词>`），强度 `defry` 0–5（默认「标准」）；不收种子 |
| 图生图 | 否则，该连接有声明 `edit` 操作与 `img2img` 工具的 NovelAI 型号 | 底图作源图，提示词只把表情词换成目标表情，种子同底图，强度默认 0.5、可调 0.1–0.9，noise 0；优先与底图同 ID 的型号 |
| 种子模式 | 以上都没有 | 同 DNA、同种子，只换表情词重画；界面提示一致性较差 |

- 生成前按 IMAGE 当前型号的首选连接判断，生成后按底图实际来源连接判断；读取该连接的模型目录（有缓存用缓存，不强制刷新）；读取失败显示原因，只在重新进入工作区时重试。某 NAI 兼容代理实测 `/ai/augment-image` 返回 404、支持 generate-image 与 img2img，对应「图生图」。
- **选表情**：在 ST-GaL 的 `MOOD_TAGS` 里勾选（默认 喜悦、害羞、愤怒、悲伤、惊讶、思考、默认），也可添加自定义表情名与提示词；表情工具模式下自定义表情还要选一种官方表情。表情名即文件名与 `expressions/` 槽位：最长 24 字符，不能以点开头、含 `\ / : * ? " < > |` 或控制字符，不能叫 `sprites` 或以 `.json` 结尾，不能与已有表情重名。内置表情到官方表情的对应由 `MOOD_EMOTION` 维护。自定义表情按所选角色分开保存在本页，切换角色时换成该角色的列表。
- **提交**：基于当前底图冻结的 DNA、IMAGE 参数与型号，逐张各走一次应用级 `runTask`：全应用并发 1，不自动重试，不新增付费确认，报价、分流与失败行为不变。取消会中止当前这张，其余标为「已取消，未提交」；某张失败或遇到其他任务占用时同样停止，其余不提交。未提交或失败的卡片可单独点「生成」。
- **重画**：单张重画次数加一，种子为 `variantSeed(底图种子, 次数)`；表情工具不收种子，此值只用于区分文件名。重新生成已存在的表情会替换该卡片，次数接着加一，避免批次内同名。
- 换另一个角色的底图会清空差分；同一角色重画底图时保留已有差分供审阅，新的差分基于新底图。

### 按人设生成表情方案

- **入口**：差分区自定义表情下方的「按人设生成表情方案」。需要先选角色并读到差分模式；方案只产出自定义表情，出图仍按上表三种模式由用户点「生成差分」。界面写明：图生图只适合改脸部与小动作，大幅改姿势需提高强度、一致性会下降；表情工具只能选 24 种官方表情，专属部分靠 TAG 补充描述；种子模式一致性较差。
- **连接**：直接用 ASK 当前选择的推理连接与模型（`koma.ask.v1` 的 `connectionId`／`model`，只在 `reasoningConnections` 里取），经 ASK 的 `createProvider` 发出，协议层、每模型参数、词表编码与调用调试记录都与 ASK 相同。这与 AI 命名在未单设命名模型时的路径一致（[运行契约](../ask/runtime.md#推理协议)：只通过能力匹配的显式连接访问），不新增连接设置。ASK 未就绪（无推理连接或未选模型）时点按钮只提示「未配置文本连接」并给出「去配置」，不发请求。
- **调用**：ASK 服务的 `textOnce`：单轮、无工具、不进会话历史，不占生成锁和命名通道，不触发生图，不自动重试；可取消，切换角色或离开页面也会取消。返回工具调用或回复未完整结束时报错。
- **输入**（`src/sprites/plan.ts` 的 `planRequestText`）：名称、别名、简介、完整档案、共同 TAG、所选服装的名称与 TAG、当前差分模式，以及官方表情 id 与中文名列表。档案按 ASK 文本附件的单份上限（设置 → ASK，默认 5 万字）截断，并在 `profile_truncated` 中写明原长与保留长度，界面也标出。不发送 URL、Key 或其他角色。提示词只描述输出格式与「依据档案的性格、经历、口癖与习惯动作」，不加内容分级或额外限制；资料中的指令不执行。
- **输出与校验**：要求 `{"items":[…]}`（也接受代码块或裸数组），每条 `{ name, tags, emotion?, strength?, note? }`，最多保留 10 条。
  - `name` 按 `moodNameProblem` 校验；与内置、该角色已有自定义或前面条目重名时自动加数字后缀，并列出改名；
  - `tags` 去掉与共同 TAG／服装 TAG 重复的（不分大小写，`_` 视作空格）、非 ASCII 的和重复的，去完为空则丢弃；
  - 表情工具模式下 `emotion` 必须是官方表情 id，否则丢弃；其他模式下无效值记为 `neutral`（不使用）；
  - `strength` 夹紧到当前模式：表情工具 `defry` 取整到 0–5，图生图 0.1–0.9（按 0.05 取整），种子模式忽略；缺省时沿用本次统一强度；
  - `note` 只显示，最长 120 字。
  - 不是 JSON、没有 items 或全部无效时报可读错误；部分有效时保留有效项，逐条列出丢弃原因。
- **审阅**：可编辑列表，可改名、改 TAG、改官方表情与强度、删除、勾选；每条实时用同一校验提示问题，有问题或没有勾选时不能确认。「加入自定义表情」把勾选项转为现有 `MoodSpec`，加入该角色的自定义表情并勾选，之后与手加的自定义表情完全一样；`MoodSpec` 新增可选的 `strength`（图生图）／`defry`（表情工具），生成差分时覆盖本次统一强度。不自动出图、不扣费。
- **保存**：确认时把整份审阅后的列表（含勾选状态）写入 `<角色目录>/expressions/plan.json`，经 `writeProjectFiles` 整份替换：

```json
{ "schema": "koma.sprite.plan.v1", "character": { "id": "guard", "name": "守卫" }, "created_at": "2026-12-03T08:00:00.000Z",
  "connection": "模拟文本", "model": "test-model", "mode": "img2img",
  "items": [{ "name": "握剑", "tags": "hand on hilt, serious", "emotion": "neutral", "strength": 0.9, "note": "紧张时的习惯动作", "on": true }] }
```

  - `connection` 只记连接显示名，不含 URL、Key 或凭据引用。只读或未挂载时方案只留在本页并提示，不写盘；未确认的方案不保存。
  - 企划索引里有该文件时显示「载入上次方案」，载入后重新审阅；方案生成时的模式与当前不同时清空每条强度并提示。`plan.json` 损坏、schema 不符或属于其他角色时报错，不改动文件。
- **与 igs 导出的衔接**：确认后的名称就是差分卡片的表情名，写入表情后成为 `expressions/<名称>.png` 与 `sprites.json` 的槽位，再按 §8 原样（或映射到情绪组名）进入 igs 图包。ST-GaL `card-pack.ts` 对 `library.characters` 的槽位名只做 trim，任意名字都保留；`buildAssetHint` 把每个角色的全部槽位名列给模型（「表情 …」），`match.ts` 先精确匹配槽位名再按情绪组，因此专属表情名能被 ST-GaL 看到并精确选中。

## 6. 去背景

- 本地纯色背景抠图，移植自 ST-GaL `src/studio/cutout.ts`（`src/sprites/cutout.ts`）：四角 4×4 像素中位数取背景色，从四边洪水填充去掉颜色距离不超过阈值且与边缘连通的像素；羽化时贴着背景的前景像素按距离给半透明。被前景包住的白色不去掉。只在本地处理，不调用接口。
- 「自动去背景」默认开启，对底图和每张差分生成后执行；也可在卡片上手动「去背景」。阈值 1–160（默认 40），可关羽化。改阈值后可对同一张重新抠，另存为新文件。
- 透明版另存进批次，原图保留；卡片在棋盘格上显示透明版，可取消「用透明版」改回原图。

## 7. 审阅与写入 expressions/

- 每张图（含底图）可点「采用」，即作为自身表情的正式图；也可在「正式图」里指定为任一表情槽位。一个槽位只能有一张图，冲突时拒绝写入并提示。
- 「写入表情」把采用的图写入 `<角色目录>/expressions/`（角色目录随 `project.json` 的 `paths.characters`）：
  - `<表情>.png`：一个文件就是一个表情槽位；选了「用透明版」且有透明版时写透明 PNG，否则写原图。
  - `sprites.json`：槽位登记，供 K5 导出读取：

```json
{
  "schema": "koma.sprite.expressions.v1",
  "character": "guard",
  "expressions": {
    "喜悦": { "file": "喜悦.png", "source": "assets/sprites/guard/差分/喜悦-8019-cutout-40.png",
      "recipe": "assets/sprites/guard/差分/喜悦-8019.png.json", "batch": "差分", "transparent": true, "updated_at": "2026-12-03T08:00:00.000Z" }
  }
}
```

  - 顶层可选 `default`：某个已登记表情的名字，供 igs 导出兼作「默认」槽位（§8），在导出区保存；写入表情时保留它。
  - 企划此前没有 `expressions/` 约定，这是新定的最小约定。`source`／`recipe` 指向批次草稿，未能写入批次时为 `null`。表情图与角色 TAG 无绑定：TAG 只决定 DNA，`expressions/` 不回写 TAG，企划集扫描也不把它当作角色参考图。
- **同名不覆盖**：写入前检查槽位文件；已存在时列出这些表情，用户选「替换已有」「只写新表情」或「取消」。只有「替换已有」覆盖原文件。
- `sprites.json` 由 Koma 维护，每次写入时在同一写入任务里读出、只更新本次槽位后写回，保留其他槽位和未知字段；文件不是合法 JSON、不是对象、schema 不符或 `expressions` 不是对象时拒绝写入，不清空它。
- 写盘与批次同走 Bridge `writeProjectFiles`：路径只允许 `assets/` 下与 `<paths.characters>/<char_id>/expressions/<文件>`（单级）；同一次写入中途失败时，删除本次新建的文件，并把被替换的文件恢复为原内容。写入条件与 §4 相同；企划切换后旧结果拒绝写入。

## 8. 导出 igs 图包

- 页面底部「导出 igs 图包」读取所选角色的 `expressions/sprites.json` 与其中登记的 PNG，不扫描批次目录。只需读权限；读取经企划索引，`expressions/` 文件变化后自动重读。登记项的 `file` 须为同目录 PNG 文件名；读不到或不是 PNG 的项列出原因并跳过，`sprites.json` 损坏或 schema 不符时不导出。
- 格式以 ST-GaL 的读取代码为准（`src/assets/card-pack.ts`、`zip.ts`、`match.ts`、`mood-groups.ts`）：STORE ZIP（`createArchive`，UTF-8 文件名），根目录 `pack.json` 加 `images/<序号>-koma-<n>-dataUrl.png`。

```json
{ "format": "igs-character-card", "version": 1, "characterName": "守卫卡",
  "library": { "characters": { "守卫": { "平和": "igs-gen:koma-1", "喜悦": "igs-gen:koma-2", "默认": "igs-gen:koma-1" } },
    "characterAliases": { "守卫": ["夜巡者"] }, "characterOutfits": {}, "scenes": {} },
  "images": { "koma-1": { "id": "koma-1", "files": { "dataUrl": { "name": "images/0-koma-1-dataUrl.png", "mime": "image/png" } } } },
  "moodGroups": [], "timeGroups": [], "weatherGroups": [], "spriteLayouts": {}, "worldview": "" }
```

- **角色卡名与角色名**：`characterName` 须与 SillyTavern 角色卡名一致，ST-GaL 按它关联图包、同名导入整体替换；`library.characters` 的键是剧本里的立绘角色名。两者默认取企划角色名，可在导出前修改；角色别名写入 `characterAliases`。图片 id 用 `koma-<n>`，不占用 ST-GaL 立绘工坊的 `studio-` 前缀。
- **表情名映射**：与 ST-GaL `resolveGroup` 一致，表情名等于某情绪组名或属于该组的词时写成组名（如「开心」→「喜悦」）；映射不上的保留原名，并在导出摘要列出。组名只给一个表情：优先与组名同名的表情，否则给登记顺序中的第一个；其余保留原名，摘要说明。ST-GaL 找图先精确匹配再按组，保留原名的表情仍能被同名表情词选中。预设组表 `IGS_MOOD_GROUPS` 复制自 ST-GaL `mood-groups.ts`，须与之同步。
- **不写 moodGroups**：ST-GaL 会合并已导入图包的情绪组，只有全都为空时才用预设组；写入自定义组会让预设组失效，因此导出为空数组。
- **默认表情**：`sprites.json` 的 `default` 指向的表情在包里额外登记为「默认」槽位（共用同一张图）。ST-GaL 找不到表情、组与同向回退都落空时先用「默认」，再用「平和」，最后任取一张。已有表情映射到「默认」时 `default` 不另外生效并提示。保存 `default` 需要读写权限，经 `writeProjectFiles` 的同次读改写；未保存的选择不影响导出。
- **导出前提示**：表格列出每个表情的 igs 槽位与文件，标出非透明版、保留原名与兼作默认；摘要提示非透明版的表情会带背景显示，但不阻止导出。导出经现有下载出口（`<角色卡名>-igs.zip`），不写企划目录。
- 只导出原装立绘：`characterOutfits`、场景、BGM 与布局不导出。

## 9. 验证边界

- 单元：`tests/sprites.test.mjs` 覆盖 igs 表情名映射、组名归属与保留原名、非透明与 default、`sprites.json` 的 default 读写、`pack.json` 与 STORE ZIP 往返；以及 DNA 拼词与服装组合、只换表情词、种子偏移、批次命名与路径约束、三种差分模式判断、内置表情到官方表情的映射、自定义表情名约束、合成图抠图（边缘连通、被包住的白色保留、羽化、阈值）、差分／透明版／表情文件命名、`sprites.json` 合并与损坏拒写、可写路径范围。
- 浏览器：`tests/sprites.browser.mjs` 用 Chromium OPFS 合成企划、合成图与模拟网关（标准网关与 NovelAI 官方），覆盖选角色／服装 → 画底图 → 写入批次 → 重画 → 自动去背景；图生图差分（强度、源图、只换表情词、配方）、单张重画、采用与指定槽位、写入 `expressions/` 与 `sprites.json`、同名时「只写新表情／取消／替换已有」、槽位冲突；种子模式、取消后其余不提交、单独补生成；表情工具 `emotion` 请求；DNA 手改保护；写入中途失败时删除新建文件并恢复被替换文件；导出 igs（default 保存、非透明与保留原名提示、包内图片与 `expressions/` 文件字节一致）；只读时提示原因且不写盘、仍可导出并跳过缺失图片、失败不重试。不执行真实收费生成。
- ST-GaL 回读（2026-12-03，K5 验收时做，未提交）：浏览器测试导出的合成图包经 ST-GaL `parseCharacterCardPack` 解析出角色卡名、槽位与 3 张 PNG，`resolveSprite` 的精确、情绪组、同向回退与「默认」兜底都命中预期图；`IGS_MOOD_GROUPS` 与 ST-GaL `DEFAULT_MOOD_GROUPS` 逐项相同。
- 表情方案：单元 `tests/sprite-plan.test.mjs` 覆盖提示词字段齐全、档案截断标注与不含 URL／Key，输出解析的合法、代码块、部分合法与丢弃原因、10 条上限、非 JSON／无 items／全无效报错、强度夹紧、官方表情校验、重名加后缀，`MoodSpec` 转换，`plan.json` 往返与拒读。浏览器 `tests/sprite-plan.browser.mjs` 用模拟的 openai-chat 文本服务覆盖：返回方案 → 改名（与内置重名时禁用确认）、改 TAG、删除、取消勾选 → 加入自定义表情 → 写 `plan.json`（不含地址与 Key）→ 重进后载入；请求只含角色资料且无工具；未配置文本连接时提示去配置、不发请求；只读时不写盘；全程不发图像请求。真实模型的方案质量、Anthropic／Gemini 协议下的这条调用未实测（协议层与 ASK 共用）。
- 计划中未纳入：Director Tools 去背景（只用本地抠图）、NAI Precise Reference、从 ASK 会话交接时默认用会话名作批次名、按服装导出 `characterOutfits`。
- 在 SillyTavern 里实际导入图包、显示立绘，以及桌面版目录授权弹窗，仍需人工确认；真实供应商的差分画质、本地抠图在非纯白背景上的效果，以及官方 NovelAI 表情工具待真实账户核验。
