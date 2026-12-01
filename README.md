# 达妮娅·虚质界面（dsh-dania）

《鸣潮》达妮娅主题的 [DeepSeek Harness](https://github.com/deepseek-ai)（DSH）桌面插件：开机 CG、粉紫主题配色、会随工作状态换表情和说话的达妮娅桌宠，外加唱片机和一个小游戏。

> 非商用同人作品。代码基于 [dsh-mornye](https://www.npmjs.com/package/dsh-mornye)（Dreamlands5115，MIT）修改；游戏素材版权归 © KURO GAMES / 库洛游戏，详见 [NOTICE](NOTICE)。

![泡影的梦](assets/boot/dania-bubble.webp)

## 功能

- **开机 CG**：启动 DSH 时全屏播放，从「泡影的梦」「晨曦的泡」「仲夏午后」「光影双生」「绮丽幻梦」五张里随机一张。粉→蓝紫渐变的线稿从人物脸部向外逐笔画出，再晕开成完整画面；同时随机播放一句达妮娅语音，字幕同步。点击或按任意键跳过。
- **界面主题**：粉紫配色、CG 壁纸、侧栏品牌位换成达妮娅头像；「深度求索中」思考提示换成达妮娅台词。
- **桌宠**：20 个动态表情。点击、拖动、工具调用、出错、一轮完成、长时间闲置等场景各有对应的表情和语音；台词气泡里显示余额、今日用量和本轮 Token。
- **悬浮球**：可切换成系统级置顶悬浮球（独立窗口，浮在所有程序上面），右键菜单可打开 DSH、迷你播放器、退出等。
- **唱片机**：自带《坠入虚无》《直到下次再见》两首角色曲，可播放本地曲目，也能搜索 B 站、试听后下载。
- **拉海洛方块**：控制面板「系统」分组里的俄罗斯方块小游戏，弹窗形式，可拖动，记录最高分。
- **鸣潮助手**：控制面板「鸣潮」分组，点「鸣潮助手」打开可拖动的弹窗，分四页：
  - **今日**：结晶波片、结晶单质、活跃度、周本、周度游历、电台、深塔 / 海墟进度，加上游戏签到和库街区社区签到。可以开机自动签到。需要登录库街区（手机验证码或 token）。
  - **日历**：当期角色 / 武器卡池（官方立绘和图标）、版本活动甘特图、深塔 / 海墟换期。数据来自库街区 wiki，不需要登录。
  - **唤取**：从本机游戏日志自动读取唤取链接，也可以粘贴链接或导入 / 导出 JSON。显示总抽数、平均出金、不歪率、当前垫抽和五星记录。
  - **声骸**：读取库街区角色展示柜里每个角色身上的 5 件声骸，按所选权重（攻击 / 生命 / 防御输出、辅助）给单件和整套评分，并提示先换哪件。需要登录库街区。
  - 体力到阈值、活动 / 卡池 3 天内结束、签到结果等会由达妮娅在气泡里提醒，配有语音（跟随「功能语音」开关，专注模式下不打扰）。
- **其他**：休息提醒、专注模式、需要授权时的提示音、一键重启 / 退出 DSH。

所有开关都在桌宠的控制面板里：右键桌宠，或点桌宠右上角的 ⋯。

## 安装

需要 Windows 版 DSH。

1. 下载本仓库：点 **Code → Download ZIP** 解压，或 `git clone https://github.com/xcw520/dsh-dania-theme.git`。放到一个不会删除的位置，例如 `D:\dsh-plugins\dsh-dania-theme`。
2. 在 DSH 里让助手执行安装，例如对它说：

   > 用插件管理安装 `link:D:/dsh-plugins/dsh-dania-theme`

   也可以在 DSH 的插件管理页面里按「本地路径」安装同一个目录。
3. 如果之前装过 `dsh-mornye`，先在插件管理里停用它，否则两个插件会各播一遍开机 CG。
4. 刷新 DSH 页面（或重启 DSH）。

更新：`git pull`（或重新下载覆盖同一目录），然后在插件管理里把本插件停用再启用一次。

## 数据存放位置

| 内容 | 默认位置 | 修改方式 |
|---|---|---|
| 设置、用量统计 | `%USERPROFILE%\.dsh\.dania.json` | — |
| 曲库 | `%USERPROFILE%\.dsh\dania-music` | 唱片机里「选择文件夹」，或环境变量 `DANIA_MUSIC_DIR` |
| 自定义壁纸 | `%USERPROFILE%\.dsh\dania-wallpaper` | 环境变量 `DANIA_WALLPAPER_DIR` |
| 鸣潮助手设置、库街区登录态 | `%USERPROFILE%\.dsh\.dania-wuwa.json` | 助手里退出登录即清除 token |
| 唤取记录、图片缓存 | `%USERPROFILE%\.dsh\dania-wuwa\` | — |

鸣潮助手的接口地址和请求格式参考了 [XutheringWavesUID](https://github.com/Loping151/XutheringWavesUID) / [RoverSign](https://github.com/Loping151/RoverSign) 公开的调用方式，代码为独立实现。声骸评分是本插件自己的简化权重，不等同于上述项目的评分。

## 自己加开机 CG

[tools/make_cg_lines.py](tools/make_cg_lines.py) 会从一张图生成正片和 8 组线稿（需要 Python + Pillow + numpy）：

```
python tools/make_cg_lines.py 原图.png assets/boot 名字 脸部x比例 脸部y比例
```

然后在 `assets/app.js` 的 `BOOT_CGS` 里加一条 `{ file, lines, strokes, name, pos }`；人物在左侧时加 `side: 'right'` 让文字放右边。

## 授权

- 代码：MIT，见 [LICENSE](LICENSE)。
- 素材（语音、角色曲、立绘、CG、表情包）：© KURO GAMES，不在 MIT 授权范围内，仅限非商用同人使用，见 [NOTICE](NOTICE)。如权利人提出异议，将立即删除相关素材。
