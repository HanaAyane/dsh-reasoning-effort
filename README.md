<p align="center">
  <img src="./assets/readme/hero-v1.webp" width="420" alt="身穿蓝色女仆装、向右奔跑的大肥鱼">
</p>

<h1 align="center">dsh-reasoning-effort 1.0.2</h1>

<p align="center">在 <strong>DeepSeek Harness</strong> 的原生模型菜单里拖动调节推理强度。支持 <strong>9 个模型家族、10 个跑步形象</strong>，以及可以直接试拖的独立设置页。</p>

<p align="center">
  <a href="README.en.md">English</a> · <a href="#安装与更新">安装</a> · <a href="https://www.npmjs.com/package/@ayanehana/dsh-reasoning-effort">npm</a> · <a href="https://github.com/HanaAyane/dsh-reasoning-effort/releases">发行版</a> · <a href="https://github.com/HanaAyane/dsh-reasoning-effort/issues">反馈</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ayanehana/dsh-reasoning-effort"><img src="https://shieldcn.dev/npm/dt/@ayanehana/dsh-reasoning-effort.svg?label=npm%20total%20downloads" width="153" alt="npm 累计下载量"></a>
  <a href="https://www.npmjs.com/package/@ayanehana/dsh-reasoning-effort"><img src="https://shieldcn.dev/npm/dm/@ayanehana/dsh-reasoning-effort.svg?label=npm%20downloads" width="163" alt="npm 近 30 天下载量"></a>
</p>

## 角色与轨道

<p align="center">
  <img src="./assets/readme/model-family-grid.webp" width="600" alt="九个模型家族的 Q 版跑步角色九宫格">
</p>

<img src="./assets/readme/runners-v1.webp" width="100%" alt="10 个跑步形象在深色和浅色主题下的滑块效果，按角色展示轨道和拖尾">

从大肥鱼和冬装，到 GPT 龙娘、Claude 娘、Gemini 哈基咪、Grok 大小姐、Kimi 娘、GLM 小 Z 狐、Qwen 娘和 MiniMax 海螺娘，每个形象都有 **16 帧**跑步动画。拖动时角色加速，轨道、高速气动尾迹与专属粒子随角色配色切换；冬装大肥鱼附带专属六角冰晶飘雪特效。

## 安装与更新

### Desktop

在 **插件 → 添加插件 → 包名或地址** 填入下面的包名，安装后按提示重新加载。

```text
@ayanehana/dsh-reasoning-effort@1.0.2
```

### Web

```powershell
dsh plugin --profile web add @ayanehana/dsh-reasoning-effort@1.0.2
```

安装后重启 DSH Web Host，再刷新页面。

## 调节推理强度

点击输入框下方的模型名，打开 **推理等级**，拖动或点击滑块选择当前模型支持的档位。按 `Esc` 返回模型菜单。模型搜索、分组和 Agent Teams 开关继续由 DSH 提供。切回某个模型时，插件会恢复它上次确认且仍受支持的档位。

## 自定义外观

在 **设置 → 推理强度滑块** 选择跟随模型、固定角色或普通滑块，并可切换 DeepSeek 模型的默认形象（默认普通大肥鱼，也可切为冬装飘雪；未适配模型默认回落冬装）。人物大小可调至 **50%–125%**，100% 对应默认尺寸。试拖设置页里的预览滑块，会话的推理档位保持原值。

<img src="./assets/readme/settings-v1-zh.webp" width="100%" alt="新版外观设置，展示 100% 人物大小、Gemini 彩虹轨道和 DeepSeek 普通与冬装形象切换">

## 兼容性与自定义模型

- 插件 **1.0.2** 适配 **DSH 0.4.0-rc.2**。使用 DSH 0.3.x（含 RC）的用户请保留插件 **1.0.1**，使用 DSH 0.2.2 的用户请保留 **1.0.0**。
- 自定义模型缺少档位时，在 **设置 → 模型 → 编辑提供商 → 自定义设置 → 模型选项 → 推理等级**，按端点的 API 文档填写。

感谢 @xihucuyudaichi 为多模型滑块贡献初版精灵图。 [PR #9](https://github.com/HanaAyane/dsh-reasoning-effort/pull/9)

[更新记录](CHANGELOG.md) · [参与开发](CONTRIBUTING.md) · [MIT 许可证](LICENSE)
