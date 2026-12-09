# Persona Weaver 维护索引

这张地图以 `3.6.1` 为基线。先区分两件事：「生成人设」是在编辑器写一份文字；「人设微调」只在发送时对原人设应用补丁，不改原稿。

| 要查什么 | 当前入口与文件 |
| --- | --- |
| 生成人设、润色、参考图片、草稿和世界书 | [index.js](../index.js) 是现有主入口，[style.css](../style.css) 是主界面样式；头像联动单独在 [avatar.js](../avatar.js) |
| 原生人设面板入口与微调弹窗 | [persona-tweaker-launch.js](../persona-tweaker-launch.js)、[persona-tweaker-ui.js](../persona-tweaker-ui.js)、[persona-tweaker-ui.css](../persona-tweaker-ui.css) |
| 同名 User、备注搜索与原生绑定 | [persona-tweaker-picker.js](../persona-tweaker-picker.js)；[选择器测试](../tests/tweaker-picker.test.mjs) |
| 补丁如何计算、旧备份字段怎么迁移 | [persona-tweaker-core.js](../persona-tweaker-core.js)、[persona-tweaker-store.js](../persona-tweaker-store.js)；[迁移与回退说明](tweaker.md) |
| 开关保存、关窗卡住、刷新后没记住 | [persona-tweaker-runtime.js](../persona-tweaker-runtime.js)、[persona-tweaker-readback.js](../persona-tweaker-readback.js)；[保存队列测试](../tests/persona-tweaker-store.test.mjs)、[浏览器回归](../tests/tweaker-ui.browser.cjs) |
| 模型实际收到的 User 人设 | [persona-tweaker-runtime.js](../persona-tweaker-runtime.js)；[发包回归](../tests/tweaker-native.py) 是合成酒馆，不调用真实模型 |
| 查看版本与测试办法 | [manifest.json](../manifest.json)、[验证命令和诊断](tweaker.md#测试) |

## 动态人设：之后设计，不是现有功能

目前不把微调补丁、酒馆原生人设锁定、或柏宝绘角色外貌库当成动态人设系统。开始做之前，把「基础 User 人设」「对当前角色与存档有效的人设」「这轮剧情建议的变化」分开讨论。外貌、年龄、经历、性格等哪些要管理，版本保留多久，在哪个范围生效，是否接柏宝书，都还要单独定。

现阶段可以复用稳定标识、有效文本计算和发送前验证；不要为了预留规划，先写迁移、加后台任务或改现有发送逻辑。以后有了确定的设计，再为动态人设另建功能文档，从这里链接进去。
