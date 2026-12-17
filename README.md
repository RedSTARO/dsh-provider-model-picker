# 提供商分栏模型选择器 / Provider model columns

DSH `0.2.2-rc.1` 的本地 UI 插件。点击输入框原来的模型入口直接展开横向分栏：DeepSeek、Anthropic、GPT、Google、xAI 等；同一栏内按提供商分组，模型纵向排列。面板按 DeepSeek Harness 的菜单材质、圆角、字号与状态色绘制，推理等级是模型列表下方的滑块。

## 行为

- 没有搜索框。模型厂商横向排列，同一厂商的多个提供商纵向分组；每栏独立纵向滚动，提供商标题吸顶，窄窗口横向滚动，弹层限制在可见视口内。
- 输入栏变窄时，模型按钮保留当前模型名和已有的模型标签、账号池标签，文字过长时用省略号；打开面板可看完整模型名，以及模型支持的推理等级。
- 只有多家提供商的栏才显示提供商标题；栏名已经说明提供商时不重复。
- 与 `dsh-plugin-subscriptions` 的独立账户路由联调：该插件用保留的 `~account:<账户>:<模型>` 模型 ID 注册每个账户的独立入口，并在显示名前加 `<账户别名> · `。本插件把这些入口按账户拆成独立的提供商分组，账户别名成为分组标题，模型行去掉重复前缀；选择仍提交原来的账户路由模型 ID，不改变该插件的路由、凭据或模型发现。
- 推理等级位于模型选择器下方：轨道按当前模型公开的等级等距分布，拖动或点击轨道吸附到最近的等级，松开后提交；提交过程中滑块禁用，选择完成后轨道与配置同步，失败则回到原等级。
- 新模型使用该路由的默认等级，不把其他提供商的等级带过去；路由没有默认等级时，滑块最左端是“提供商默认”。目录已下架但仍被选中的等级保留为一个可回退的位置。
- 键盘：上下移动当前栏的高亮，左右切换栏；Enter 选择；Home/End 到栏首栏尾；滑块获得焦点后用方向键或 Home/End 调整；Escape 或点击外部关闭；Tab 到面板末尾时关闭并回到模型入口。
- 使用 DSH 已有的共享模型目录，和 `/model` 同步，不改模型路由、凭据、提示词或交易程序。
- 视觉只使用主题的 `--dsw-*` 语义变量：菜单表面填充和背景模糊、16px 卡片圆角与 4px 内边距、12px 菜单行圆角、13px 模型名、11px 标题、悬停与键盘焦点填充、胶囊标签徽章、原生错误提示；没有写死的颜色值。

## 安装与维护

通过 DSH 插件管理器安装此目录即可。源码位于 `src`，运行 `node build.mjs` 生成浏览器入口，`node --test test/layout.test.mjs` 运行纯逻辑与包完整性测试。插件已固定为当前验证的 DSH 版本；升级 DSH 前需重新检查共享模型目录接口。

禁用“提供商分栏模型选择器”会恢复原来的模型入口。此插件不会禁用或修改其他插件。它替换了整个模型选择器，因此依赖原生模型菜单的第三方推理滑块不会显示在新入口中；推理等级改由面板下方的滑块提供。

模型厂商来自模型 ID/名称与提供商名称的显式规则，因为 DSH 目录没有独立的厂商字段；未知模型保留在“其他”中，仍能选择。相同提供商名称会添加顺序编号，不展示内部账户标识。

## Verification boundary

JavaScript syntax, package resources, classification, provider isolation, selection payloads, keyboard index movement, effort-position mapping and viewport calculations can be checked without browser control. These are not rendered UI or end-to-end interaction tests. Visual appearance, light/dark contrast, pointer/keyboard behavior and installed icon rendering require a connected DSH Browser Control page.

## English

A local selector replacement for DSH `0.2.2-rc.1`. Model makers are arranged horizontally; each column contains vertically stacked provider groups and model rows. The panel is drawn with DeepSeek Harness's menu material, radius, typography and state colors, and reasoning effort is a slider below the model list.

In a narrow composer, the trigger keeps the model name and any model or account-pool badges, truncating long text as needed. Open the picker to see the full selected name and, when supported, its reasoning level.

There is no search field. Identical model names on separate routes remain independent, using the exact provider/model pair and that route's reasoning metadata. Provider headings pin while a column scrolls and appear only when the column holds more than one provider. Routes from `dsh-plugin-subscriptions` independent accounts (`~account:<account>:<model>` model IDs, `<alias> · ` display prefixes) are split into their own provider group named by the account alias, with the repeated prefix removed from the model rows; the original account route ID is still what gets submitted. The slider uses the current model's advertised levels, adds a provider-default position only when the route declares no default, commits on release and rolls back on failure. The shared DSH directory keeps selections synchronized with `/model` and leaves routing and credentials unchanged. Disable this bundle to restore the shipped selector. The replacement includes the effort slider; third-party sliders that hook the native selector do not appear in this entry.

The icon is original SVG artwork authored for this plugin. No runtime dependencies, install scripts, extra Host operations, or external resources are required.
