# 提供商分栏模型选择器 / Provider model columns

DeepSeek Harness 的本地 UI 插件。点击输入框原来的模型入口直接展开横向分栏：DeepSeek、Anthropic、GPT、Google、xAI 等；同一栏内按提供商分组，模型纵向排列。模型列表下方可调整推理等级、开关共享任务板。

## 行为

- 顶部显示当前模型和来源。与 DSH 原生菜单一样，行尾对勾标记已选模型，浅底表示鼠标悬停或键盘焦点；开启团队协作时，输入栏会显示团队标记。宽屏并排展示最多四个完整的厂商栏，左右箭头可移动一栏；单栏时可点选厂商名或横向滑动。切换厂商只移动列表，不会提交模型选择。
- 列表超出面板宽度时，可按住鼠标左键横拖、用触控板左右滑动、拖动底部滚动条或按 **Shift + 滚轮** 横滚。普通滚轮在厂商标题或短列表上横滚，在长列表内上下滚动。窄屏顶部的厂商条也可横滚。
- 输入栏变窄时，模型按钮保留当前模型名和已有的模型标签、账号池标签，文字过长时用省略号；打开面板可看完整模型名，以及模型支持的推理等级。
- 每栏独立纵向滚动，提供商标题吸顶。单个提供商与栏名相同时不再重复。账号池标签显示在分组标题和输入栏里，不在每个模型旁重复。
- 多账号来源取自 DSH 公开目录的展示名。例如 `工作 · GPT 6` 可显示为「工作」分组下的 `GPT 6`。提供商名或模型名以「账号池 · 」开头，或模型徽标注明「账号池」时，选择器会在标题和输入栏标注账号池。没有展示提示就沿用目录中的普通分组，既不从路由 ID 猜账号，也不查询实际服务账号。若使用订阅插件，实际服务账号由该插件自行呈现。
- 底栏的分段滑块显示可选推理等级，支持直接点选、拖动和键盘调整。名称过长或档位过多时显示刻度和当前值，只有一档时只显示该值。松开后提交，失败时恢复原等级。
- 选择器按提供商 ID 和完整模型 ID 记住成功设置的推理等级，同名模型、独立账户和账号池互不影响。切回时只恢复目录仍支持的等级，否则使用该路由默认值。未声明默认等级时，滑块最左端是“提供商默认”，选回该位置会重置记忆。已下架的当前等级仍可见，但不会在切回时重新提交。
- 等级偏好存储在当前浏览器、当前站点的 `localStorage` 中，跨会话和刷新保留；存储不可用时只保留在本页。打开历史会话不会自动改写会话配置。选择器与 `/model` 共用模型目录，只有从此选择器切换时才读取本地偏好。
- 主会话的选择器底部有 **共享任务板** 开关，点击即可切换 DSH 的智能体团队协作。任务详情在「会话面板 → 共享任务」查看。已有模型请求时，关闭协作需要在原处确认；已有任务和子智能体保留。没有团队功能或相关访问权限时不显示开关。
- 在 `0.3.0-rc.2`，开关只影响当前会话树。在 `0.4.0-rc.1`，与 DSH 原生菜单一样，当前会话切换成功后，还会尝试把同一选择设为新主会话的默认值，不改变其他已有会话。若设置服务不可用、没有写入权限或保存未获确认，面板会提示当前会话已切换而默认值未确认，不回滚本次切换。
- 键盘：上下移动当前栏的高亮，左右切换栏；Enter 选择；Home/End 到栏首栏尾；滑块获得焦点后用方向键或 Home/End 调整；Tab 可移动至任务板开关。Escape 取消关闭协作的确认或关闭选择器；点击外部也可关闭。
- 配色、控件状态和焦点跟随 DSH 主题。触屏加大操作区域，系统开启减少动画时停用滑动过渡。

## 安装与维护

可单独通过 DSH 插件管理器安装此目录，无需其他本地插件。源码位于 `src`，在本目录运行 `node build.mjs` 生成浏览器入口，再运行 `node --test test/layout.test.mjs` 检查分组、路由、偏好、槽位释放和构建产物。构建与测试均不需要联网或安装依赖。

对照 DSH `0.3.0-rc.2` 和 `0.4.0-rc.1`：选择器只在共享目录 `modelDirectories.directoryFor(sessionId)` 可用时接管 `conversation.input.model`。它订阅目录的 `store`，通过 `load()`、`select()` 与 `/model` 同步；新版优先使用 `modelDirectories.pickerGroups()` 取得已排序、本地化的提供商组。

`src/team.js` 将团队开关与界面分开。它使用 DSH 的 `agentTeam`、`modelSelection` 会话投影及 `remote.agentTeams.setEnabled`，不依赖其他本地插件。优先查找新版服务键 `remote:agentTeams`，仅旧键可用时不写默认值。新版还要通过 `settings/mutate` 权限检查，且公共设置表单明确提供可写的布尔字段，才通过 `configForms.get('agent-team').set('defaultEnabled', enabled)` 保存。打开选择器不会保存设置。

禁用“提供商分栏模型选择器”会恢复原来的模型入口。此插件替换整个模型选择器，因此依赖原生模型菜单的第三方推理滑块不会显示在新入口中；推理等级改由面板下方的滑块提供。

目录未提供独立的厂商或账号身份字段。选择器先看模型展示名，再看提供商展示名；仍无法判断时放在“其他”。同栏内重名来源和重复模型按目录顺序编号以便选择，编号只用于展示，不代表账号身份。提交选择及保存推理等级始终使用目录中的完整提供商、模型 ID 对，不解码、不重写，也不将它们填入界面标签。

## Verification boundary

JavaScript syntax, package resources, classification, provider isolation, selection payloads, keyboard index movement, effort-position mapping and viewport calculations can be checked without browser control. These are not rendered UI or end-to-end interaction tests. Visual appearance, light/dark contrast, pointer/keyboard behavior and installed icon rendering require a connected DSH Browser Control page.

## English

A local selector replacement for DeepSeek Harness. The header shows the current model and source. A trailing check identifies the selected model, while the menu highlight follows hover and keyboard focus. The composer indicates when teamwork is on. Browse up to four full maker columns at once or choose a maker from the strip on narrow screens. The footer shows a labeled effort slider when space permits, a compact scale for long lists, or just the value for a single level.

Scroll across overflowing columns with a horizontal swipe, a mouse drag, the scrollbar or **Shift + wheel**. The regular wheel scrolls long columns vertically and moves sideways over short columns or maker headings. The narrow maker strip also scrolls horizontally.

When switching back through this picker, the last saved effort for the exact provider and model is restored if still supported. Preferences stay in this browser's local storage for this site, or in memory if storage is blocked. Opening a session does not change its selection. The native `/model` command keeps its own switching behavior.

In a root session, the **Shared task board** switch toggles DSH teamwork. On `0.3.0-rc.2` this changes the current session tree only. On `0.4.0-rc.1` it also attempts to save the same default for new root sessions after the session change succeeds. An unconfirmed default is reported separately and never rolls back a successful session change. After the first model request, disabling teamwork requires inline confirmation. See **Shared tasks** in the Session panel for task details.

In a narrow composer, the trigger keeps the model name and any model or account-pool badges, truncating long text as needed. Open the picker to see the full selected name and, when supported, its reasoning level.

This bundle works without other local plugins. Only public catalog display data determines grouping. For example, `Work · GPT 6` can appear as `GPT 6` under `Work`. A visible `Account Pool` prefix or model badge adds one pool label to the heading and trigger. Neither labels nor ordinals identify the account that served a request. That information belongs to the provider or subscription plugin; the picker never polls for it. Models without source labels stay in their provider group. Duplicate display names remain selectable with their original opaque provider/model pairs and reasoning metadata.

The slider uses the current model's advertised levels, adds a provider-default position only when the route declares no default, commits on release and rolls back on failure. The shared DSH directory keeps selections synchronized with `/model` and leaves routing and credentials unchanged. Disable this bundle to restore the shipped selector. The replacement includes the effort slider; third-party sliders that hook the native selector do not appear in this entry.

The icon is original SVG artwork authored for this plugin. No runtime dependencies, install scripts, extra Host operations, or external resources are required.
