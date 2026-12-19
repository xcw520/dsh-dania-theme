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
- **达妮娅 Galgame**：控制面板「系统」分组、拉海洛方块下面，有两个并排的入口，方便对照：
  - **达妮娅 Galgame**（AnimaVN 版）：弹窗（不是全屏，可拖动、可拉大）里嵌入 [AnimaVN](https://github.com/JayziLi/AnimaVN) 二开的视觉小说 —— 和达妮娅实时对话、立绘表情随台词切换、背景 / BGM / 存档都走 AnimaVN。第一次用时在弹出的窗口里填 AnimaVN 目录即可。
  - **达妮娅 Galgame（自家版）**：插件自己实现的原生前端 + 后端。标题页 / 角色选择 / 游戏页 / 设置 / 预设 / 素材库 / CG 相册 / 调试台；接 AnimaVN 的角色卡、立绘、背景和音乐；多存档 / 分支 / 版本 / 重来；世界书 / 宏 / 预设 / Token 预算；DSH 会话或自定义 Key（OpenAI 兼容 / Anthropic）；GPT-SoVITS / OpenAI / MiniMax / IndexTTS / Fish 语音；Decision 逐句标注；酒馆 PNG / JSON 角色卡导入导出；NovelAI 生图和 CG 相册；备份导入导出；窄屏全屏。接口在 `/dsh-dania/api/galgame-native`，和 AnimaVN 版的 `/dsh-dania/api/galgame` 分开存。开场黑屏徽标页和纸面标题页按 AnimaVN 的风格对齐；完整标志分两版：标题页用原始完整图 `assets/galgame-logo-full.png`（黑字透明底，2172×724，保留图标与字标之间的原始留白）；黑底开场页用拼接收紧后的 `assets/galgame-logo-full-white.png`（黑底白字，890×246）。单图标还有 `assets/galgame-logo.png`（透明底白图）和 `assets/galgame-logo-dark.png`（深色底）。
- **鸣潮助手**：控制面板「鸣潮」分组，点「鸣潮助手」打开可拖动的弹窗，分四页：
  - **今日**：结晶波片、结晶单质、活跃度、周本、周度游历、电台、深塔 / 海墟进度，加上游戏签到和库街区社区签到。可以开机自动签到。需要登录库街区（手机验证码或 token）。
  - **日历**：当期角色 / 武器卡池（官方立绘和图标）、版本活动甘特图、深塔 / 海墟换期。数据来自库街区 wiki，不需要登录。
  - **唤取**：从本机游戏日志自动读取唤取链接，也可以粘贴链接或导入 / 导出 JSON。显示总抽数、平均出金、不歪率、当前垫抽和五星记录。
  - **声骸**：读取库街区角色展示柜里每个角色身上的 5 件声骸，按所选权重（攻击 / 生命 / 防御输出、辅助）给单件和整套评分，并提示先换哪件。需要登录库街区。
  - 体力到阈值、活动 / 卡池 3 天内结束、签到结果等会由达妮娅在气泡里提醒，配有语音（跟随「功能语音」开关，专注模式下不打扰）。
- **模型鉴别**：控制面板「功能」分组，检验当前对话用的模型是不是真的。做法是让模型凭第一反应写几百个 1–355 的整数，再把这些数字的分布（区间偏好、末位、分块形态）和 ModelBank 的参考指纹库比对 —— 每个模型的「数字笔迹」相对固定。可以让它写 1 题快速判断，也可以 3 题更稳。判定全部在本机完成，题目和回复都不外发；首次使用会从 modelbank.ai 下载约 2 MB 参考指纹库。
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
| 模型鉴别的参考指纹库缓存 | `%USERPROFILE%\.dsh\dania-verify\` | 环境变量 `DANIA_VERIFY_DIR` |
| Galgame 的 AnimaVN 目录 / 端口 | `%USERPROFILE%\.dsh\.dania.json` 的 `galgameRoot` / `galgamePort` | 弹窗第一次打开时填写，或环境变量 `DANIA_GALGAME_ROOT` |
| Galgame 子进程日志 | `%USERPROFILE%\.dsh\.dania-galgame.log` | — |
| 自家版 Galgame 数据 | `%USERPROFILE%\.dsh\dania-galgame\`（`settings.json` / `connections.json` / `chats/` / `cards/` / `presets/` / `voice.json` / `image.json` / `cg/` / `tts-cache/`；素材库在 `library/animavn/`） | 自家版弹窗里改；API Key 只在本机，不进备份 |

## 达妮娅 Galgame 怎么用

两个入口都在 控制面板 →「系统」→ 拉海洛方块下面。

### AnimaVN 版（「达妮娅 Galgame」）

1. 准备一份 [AnimaVN](https://github.com/JayziLi/AnimaVN) 二开目录：装好 `AnimaBackend/.venv`，构建过 `frontend/dist`（构建时把 `VITE_API_BASE_URL` 设成空串走同源）。
2. 第一次打开时弹窗会让你填 AnimaVN 目录；填完点「保存并打开」。插件会在 `127.0.0.1:5181`（`galgamePort`）拉起 AnimaVN，然后把 `debug.html?play=1` 嵌进弹窗。
3. 拖动标题栏可以挪位置，右下角可以拉大；「刷新」重载游戏页面，「×」关闭弹窗（后台服务继续留着，下次秒开）。
4. 模型连接、语音和存档在 AnimaVN 自己页面里配，数据在 `AnimaVN/AnimaBackend/data/`。插件卸载 / 重载时会收掉自己拉起的 AnimaVN 进程。

### 自家版（「达妮娅 Galgame（自家版）」）

1. 标题页菜单和 AnimaVN 一致：继续 / 新的故事 / 读档 / 角色 / 设置 / 调试台；「预设 / 素材 / 相册」的入口在「设置 → 数据」里。标题页背景用当前角色上次的场景，右侧站着她的大立绘；点立绘会轮换表情（和 AnimaVN 一样）。菜单悬浮的星星和高亮用从当前立绘取的角色的主题色；「继续」下面显示场景 · 时间，「角色」旁边显示当前角色名，右下的提示卡只在还没开始对话时显示。
2. 「角色」选卡后点「开始」；右上「导入」导入酒馆 PNG / JSON；「编辑」里能改字段、备用开场白、世界书，套用别的卡的素材包，导出 JSON / PNG。
3. 游戏页：输入框发送；点对话框 / 舞台推进；顶栏有 自动 / 上一版 / 下一版 / 重来 / CG / 返回标题；标题栏有 设置 / 历史 / ⤢ 最大化 / ×；历史里每条回复下能「在这里分叉」。
4. 设置页照 AnimaVN 做成纸面风格：左侧角色头像 + 读档 / 设置切换，顶部标签（文字 / 声音 / 显示 / 进阶 / 数据 / 连接），右边有实机预览（字号、字体、对话框皮肤、不透明度会实时反映）；里选模型来源（DSH 当前会话 / 自定义连接）、Decision 标注、TTS 引擎、上下文预算、外观；「数据与备份」导出 / 导入整包（不含 API Key）。
5. 画面标签 `[表情:…]`、`[场景:…]`、`[音乐:…]`、`[特效:震动]`、`[特效:闪光]` 由前端解析，也兼容 AnimaVN 的 `<sprite:…>` / `<bg:…>` / `<bgm:…>`。
6. 「设置 → 数据」里的「素材」看立绘 / 背景、试听音乐；「相册」填 NovelAI token 后可生图、看历史 CG，也能把 CG 铺到游戏舞台；「预设」编辑提示词预设块。
7. 读档页也是 AnimaVN 风格的白纸卡片：每段对话一张卡，带场景缩略图、头像、角色名、时间和台词预览；右上「返回标题」。读档 / 设置页按 Esc 先关面板，再按才关弹窗。

鸣潮助手的接口地址和请求格式参考了 [XutheringWavesUID](https://github.com/Loping151/XutheringWavesUID) / [RoverSign](https://github.com/Loping151/RoverSign) 公开的调用方式，代码为独立实现。声骸评分是本插件自己的简化权重，不等同于上述项目的评分。

## 模型鉴别怎么用

控制面板 →「功能」→「模型鉴别」，会打开一个和「鸣潮助手」一样可拖动的弹窗。

- **当前对话**：显示这次要检验的 provider / 模型（跟着会话实时更新）。
- **对照型号**：下拉默认「跟随当前对话」；也可以从指纹库的 70 个型号里挑一个，比如怀疑对方其实是 `deepseek-v4.1-flash`，就选它来对照。
- **开始鉴别**：让模型写 1 题数字；**精准 · 3 题**：连写 3 题，结论更稳。
- **更新**（指纹库那一行）：重新从 modelbank.ai 拉一次参考指纹库，下载失败时旧缓存不动。

结果分三层：

- **家族**：Claude / GPT / Gemini / DeepSeek / Qwen … 哪一家的笔迹。这一层最可靠。
- **型号**：对照型号在指纹库里时，会直接说「相符 / 不像」；没收录的型号只能到家族级。
- **结论徽章**：`相符` / `家族一致` / `型号存疑` / `可疑` / `不一致` / `无法判断`。

要注意的两件事：

- 指纹库收录 70 个公开型号（2026-11-14 版），没收录的型号（`deepseek-flash`、`winwork-os-5.5` 这类）只能确认到家族；想判断具体型号，就在「对照型号」里选一个库里的型号来比。
- 1 题只能算线索。按 ModelBank 自己的数据，判断「是不是声称的那个模型」至少要 2 题；两次都对不上才说明确实有问题。所以看到「可疑」先换个时间再来一次。

原理和算法核心来自 [ModelBank 的模型检测](https://modelbank.ai/zh/verify)，MIT，版权声明见 [lib/verify/LICENSE-reference.txt](lib/verify/LICENSE-reference.txt)。参考指纹库不随插件分发，首次使用时从 modelbank.ai 下载并缓存到本地；题目和回复只在本机处理，不上传。


## 自己加开机 CG

[tools/make_cg_lines.py](tools/make_cg_lines.py) 会从一张图生成正片和 8 组线稿（需要 Python + Pillow + numpy）：

```
python tools/make_cg_lines.py 原图.png assets/boot 名字 脸部x比例 脸部y比例
```

然后在 `assets/app.js` 的 `BOOT_CGS` 里加一条 `{ file, lines, strokes, name, pos }`；人物在左侧时加 `side: 'right'` 让文字放右边。

## 授权

- 代码：MIT，见 [LICENSE](LICENSE)。
- 素材（语音、角色曲、立绘、CG、表情包）：© KURO GAMES，不在 MIT 授权范围内，仅限非商用同人使用，见 [NOTICE](NOTICE)。如权利人提出异议，将立即删除相关素材。
