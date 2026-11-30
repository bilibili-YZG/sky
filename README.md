# 滚动的天空 · 音乐关卡

以用户自己的音乐（4:04，约 130 BPM）为基准做的 Rolling Sky 风格关卡。
直接用浏览器打开 `index.html` 就能玩，不需要构建步骤，没有外部依赖。

## 文件

| 文件 | 说明 |
| --- | --- |
| `index.html` | 页面结构、HUD、开始/暂停/结束界面 |
| `game.js` | 游戏逻辑：节拍谱面、伪 3D 赛道、碰撞、计分、检查点 |
| `style.css` | 银河霓虹样式（深蓝 + 水晶蓝，和班徽同风格） |
| `music.mp3` | 关卡音乐（用户上传的 WAV 转码，128k，3.8 MB） |

## 怎么玩

- **目标**：跟着音乐滚完全程 4:04，撞障碍扣 1 颗心（共 3 颗），到终点即通关。
- **键盘**：← / → 或 A / D 换道，空格 / ↑ 跳跃，P 暂停，R 重开。
- **手机**：左右滑动换道，点屏幕跳跃；底部也有 ◀ ▲ ▶ 按钮。
- **障碍**：🔴 红块——换道躲或跳过去；🕳️ 橙色缺口——必须跳；🟣 紫墙——只能换道躲，跳不过去；🟡 摆锤——看准时机跳。
- **宝石**：💎 吃到 +50 分。分数还随滚动距离增长。
- **检查点**：每个段落开头（0:12 / 0:20 / 1:30 / 2:00 / 3:10 / 3:50）都是检查点，失败后可以“从检查点继续”，不用从头打。

## 音乐同步

- 实测节拍约 **130 BPM**，每拍 **0.4615 秒**；障碍物全部生成在节拍网格上（谱面共 296 个障碍、359 颗宝石），不是随机乱放的。
- 同步用 `audio.currentTime`（歌曲播放位置），不用墙上时钟，不会越跑越偏；背景星光和光晕每拍脉冲一次。
- 难度跟音乐能量走：Intro（0–12s）教学、Build（12–20s）中等、Main A（20–90s）密集高速、Breakdown（90–120s）放缓、Main B（120–190s）最快最密、Breakdown 2（190–230s）放缓、Outro（230–244s）收尾。
- 如果 `music.mp3` 丢失或播不出来，游戏会用 Web Audio 生成 130 BPM 节拍音代替，照样能玩，并会提示。

## 发布到 GitHub Pages（sky 仓库）

把这个文件夹里的全部文件推到 `bilibili-YZG/sky` 仓库根目录即可：

```bash
cd sky
cp -r ~/workspace/rolling-sky-game/* .
git add index.html game.js style.css music.mp3 README.md
git commit -m "Add Rolling Sky music level"
git push
```

然后访问 `https://sky.slpd.club/`（或 `https://bilibili-yzg.github.io/sky/`）就能玩。
注意：音乐文件 3.8 MB，GitHub 单文件 100 MB 限制内，没问题。

## 测试

- `node --check game.js`：语法通过。
- Node 桩测试（DOM / Canvas / Audio 桩，跑真实 `game.js`）：谱面 655 条、障碍 296、宝石 359；同拍最多 2 个障碍、不同道、无双紫墙；障碍全部落在节拍网格上；Main A 障碍数 109，远高于 Intro 的 3 个和 Outro 的 6 个；渲染一帧无异常。
- 本地 `python3 -m http.server` 实测：`index.html` / `game.js` / `style.css` / `music.mp3` 全部 200，引用路径无误。

## 已知限制

- 音乐需用户手势点击“开始”后才能播放（浏览器自动播放策略），这是正常的。
- 谱面是按 130 BPM 网格程序生成的，不是人工逐拍手写；同一首歌每次打开谱面完全一样（固定随机种子）。
- iOS Safari 上 `<audio>` 进度偶尔有 0.1 秒级抖动，碰撞窗口留了 ±0.11 秒容错。
