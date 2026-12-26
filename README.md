# 提供商分栏模型选择器 / Provider model columns

DeepSeek Harness 的本地 UI 插件。点击输入框原来的模型入口直接展开横向分栏：DeepSeek、Anthropic、GPT、Google、xAI 等；同一栏内按提供商分组，模型纵向排列。模型列表下方可调整推理等级、开关共享任务板。

## 行为

- 顶部显示当前模型和来源，已选模型用浅底和对勾标记。宽屏并排展示最多四个完整的厂商栏，左右箭头可移动一栏；单栏时可点选厂商名或横向滑动。切换厂商只移动列表，不会提交模型选择。
- 列表超出面板宽度时，可按住鼠标左键横拖、用触控板左右滑动、拖动底部滚动条或按 **Shift + 滚轮** 横滚。普通滚轮在厂商标题或短列表上横滚，在长列表内上下滚动。窄屏顶部的厂商条也可横滚。
- 输入栏变窄时，模型按钮保留当前模型名和已有的模型标签、账号池标签，文字过长时用省略号；打开面板可看完整模型名，以及模型支持的推理等级。
- 每栏独立纵向滚动，提供商标题吸顶。单个提供商与栏名相同时不再重复。账号池标签显示在分组标题和输入栏里，不在每个模型旁重复。
- 与 `dsh-plugin-subscriptions` 的独立账户路由联调：该插件用保留的 `~account:<账户>:<模型>` 模型 ID 注册每个账户的独立入口，并在显示名前加 `<账户别名> · `。本插件把这些入口按账户拆成独立的提供商分组，账户别名成为分组标题，模型行去掉重复前缀；选择仍提交原来的账户路由模型 ID，不改变该插件的路由、凭据或模型发现。
- 底栏的分段滑块显示可选推理等级，支持直接点选、拖动和键盘调整。名称过长或档位过多时显示刻度和当前值，只有一档时只显示该值。松开后提交，失败时恢复原等级。
- 选择器按提供商 ID 和完整模型 ID 记住成功设置的推理等级，同名模型、独立账户和账号池互不影响。切回时只恢复目录仍支持的等级，否则使用该路由默认值。未声明默认等级时，滑块最左端是“提供商默认”，选回该位置会重置记忆。已下架的当前等级仍可见，但不会在切回时重新提交。
- 等级偏好存储在当前浏览器、当前站点的 `localStorage` 中，跨会话和刷新保留；存储不可用时只保留在本页。打开历史会话不会自动改写会话配置。选择器与 `/model` 共用模型目录，只有从此选择器切换时才读取本地偏好。
- 主会话的选择器底部有 **共享任务板** 开关，点击即可切换 DSH 的智能体团队协作。任务详情在「会话面板 → 共享任务」查看。已有模型请求时，关闭协作需要在原处确认；已有任务和子智能体保留。没有团队功能或相关访问权限时不显示开关。
- 键盘：上下移动当前栏的高亮，左右切换栏；Enter 选择；Home/End 到栏首栏尾；滑块获得焦点后用方向键或 Home/End 调整；Tab 可移动至任务板开关。Escape 取消关闭协作的确认或关闭选择器；点击外部也可关闭。
- 配色、控件状态和焦点跟随 DSH 主题。触屏加大操作区域，系统开启减少动画时停用滑动过渡。

## 安装与维护

通过 DSH 插件管理器安装此目录即可。源码位于 `src`，运行 `node build.mjs` 生成浏览器入口，`node --test test/layout.test.mjs` 运行纯逻辑与包完整性测试。任务板对接 DSH `0.3.0-rc.2` 的 `agentTeam` 会话投影和 `remote.agentTeams.setEnabled`；升级时需检查这两个接口以及共享模型目录。

禁用“提供商分栏模型选择器”会恢复原来的模型入口。此插件不会禁用或修改其他插件。它替换了整个模型选择器，因此依赖原生模型菜单的第三方推理滑块不会显示在新入口中；推理等级改由面板下方的滑块提供。

模型厂商来自模型 ID/名称与提供商名称的显式规则，因为 DSH 目录没有独立的厂商字段；未知模型保留在“其他”中，仍能选择。相同提供商名称会添加顺序编号，不展示内部账户标识。

## Verification boundary

JavaScript syntax, package resources, classification, provider isolation, selection payloads, keyboard index movement, effort-position mapping and viewport calculations can be checked without browser control. These are not rendered UI or end-to-end interaction tests. Visual appearance, light/dark contrast, pointer/keyboard behavior and installed icon rendering require a connected DSH Browser Control page.

## English

A local selector replacement for DeepSeek Harness. The header shows the current model and source. Browse up to four full maker columns at once or choose a maker from the strip on narrow screens. The footer shows a labeled effort slider when space permits, a compact scale for long lists, or just the value for a single level.

Scroll across overflowing columns with a horizontal swipe, a mouse drag, the scrollbar or **Shift + wheel**. The regular wheel scrolls long columns vertically and moves sideways over short columns or maker headings. The narrow maker strip also scrolls horizontally.

When switching back through this picker, the last saved effort for the exact provider and model is restored if still supported. Preferences stay in this browser's local storage for this site, or in memory if storage is blocked. Opening a session does not change its selection. The native `/model` command keeps its own switching behavior.

In a root session, the **Shared task board** switch at the bottom of the picker toggles DSH agent teamwork directly. After the first model request, disabling teamwork requires inline confirmation. See **Shared tasks** in the Session panel for task details.

In a narrow composer, the trigger keeps the model name and any model or account-pool badges, truncating long text as needed. Open the picker to see the full selected name and, when supported, its reasoning level.

There is no search field. Identical model names on separate routes remain independent, using the exact provider/model pair and that route's reasoning metadata. Provider headings pin while a column scrolls. The pool badge appears once per pool group. Routes from `dsh-plugin-subscriptions` independent accounts (`~account:<account>:<model>` model IDs, `<alias> · ` display prefixes) are split into their own provider group named by the account alias, with the repeated prefix removed from the model rows; the original account route ID is still what gets submitted. The slider uses the current model's advertised levels, adds a provider-default position only when the route declares no default, commits on release and rolls back on failure. The shared DSH directory keeps selections synchronized with `/model` and leaves routing and credentials unchanged. Disable this bundle to restore the shipped selector. The replacement includes the effort slider; third-party sliders that hook the native selector do not appear in this entry.

The icon is original SVG artwork authored for this plugin. No runtime dependencies, install scripts, extra Host operations, or external resources are required.
