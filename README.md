# KeyFlow

**KeyFlow — Web MIDI Piano & Studio**  
**KeyFlow — 网页 MIDI 钢琴与工作站**

纯前端 Web MIDI 钢琴、MIDI 调试器、MIDI 演奏器。无构建工具、无 npm 运行依赖，可部署到任意 HTTPS 静态服务器。

## 启动

需要本地 HTTP 服务（ES Modules 不能直接用 `file://`）。

```bash
cd keyflow
python3 -m http.server 8787
```

然后打开：

```text
http://127.0.0.1:8787/
```

核心测试：

```text
http://127.0.0.1:8787/tests/test.html
```

或：

```bash
node tests/node-smoke.mjs
```

## 电脑键盘

默认（`event.code`）：

```text
 W E   T Y U   O P
A S D F G H J K L ; '

Z 八度降   X 八度升   Space 延音   Esc PANIC
```

`A` 对应基准音（默认 C4）。在输入框内打字时不会触发演奏。

## 手机与平板

竖屏和横屏都可以上下滑动页面。手指点按琴键可弹单音，多指同时点按可弹和弦。横向移动音域可双指同向拖动，也可拖琴键上方的音域图或把手。在琴谱列表中可用 **回到琴键** 快速定位。需要更大的琴键区域时，点 **全屏弹奏**，浏览器支持时会请求横屏。

## 琴谱、跟弹与教学

在 **琴谱** 标签页选择曲目，可按中文或外文曲名、作曲家、作品编号搜索。欣赏和跟弹模式按谱播放双手，跟弹时可以用电脑键盘、屏幕琴键或 MIDI 设备同时演奏。教学模式会亮出下一组右手琴键，并等待匹配的实际 MIDI 音高。暂停保留拍位或教学进度，停止和切换曲目会归零。

琴谱使用原谱音高。本地移调和设备配置只作用于对应的演奏输入，亮键显示移调后的发声音符。输入通道筛选适用于外接 MIDI 和 MIDI Simulator，MIDI Thru 转发演奏输入。

包括完整版《致爱丽丝》在内的 38 首曲谱来自 [Mutopia Project](https://www.mutopiaproject.org/)，曲目详情链接到对应的 [公版版本](https://www.mutopiaproject.org/legal.html#publicdomain)。手录练习版的曲目详情附有可用的旋律参考谱。双手音符和节拍数据随页面一起提供，可离线使用。

## MIDI Simulator

打开底部 **MIDI Simulator**。所有模拟消息都经过 `MidiParser → MidiRouter`，与真实 MIDI 设备同一路径。

- Note On / Note Off
- CC（例如 `64` + `127` 为 Sustain ON）
- Pitch Bend（中心 `8192`）
- Program Change / Aftertouch
- Raw Hex：`90 3C 64`

## 模拟不同键盘尺寸

工具栏 **Keyboard** 下拉，或 Simulator → Virtual keyboard → Apply：

| 预设 | 音域 |
| --- | --- |
| 25 | C3–C5 |
| 32 | C2–G4 |
| 37 | C2–C5 |
| 49 | C2–C6 |
| 61 | C2–C7 |
| 73 | E1–E7 |
| 76 | E1–G7 |
| 88 | A0–C8 |
| Custom | 任意 MIDI 0–127 |

自定义示例：

- 43 键：最低 `41`（F2），最高 `83`（B5）
- 67 键：最低 `36`（C2），最高 `102`（F#7）

核心逻辑只使用 `minNote` / `maxNote`，从不写死 25/49/61/88。

## 真实 USB MIDI Keyboard

1. 使用 Chrome / Edge / Chromium
2. HTTPS 或 localhost
3. 点击 **Connect MIDI**
4. 选择 MIDI Input / Output
5. 热插拔会自动刷新设备列表

可在 **Settings → Keyboard Profile → Detect Keyboard Range** 按下最低键和最高键，保存到设备 Profile。

## macOS IAC Driver

1. 打开 **Audio MIDI Setup**
2. **Window → Show MIDI Studio**
3. 双击 **IAC Driver**，勾选 **Device is online**
4. 在 KeyFlow 中将 IAC Bus 选为输入或输出
5. 可用其他软件向 IAC 发送 MIDI 来测试 KeyFlow

## Windows loopMIDI

1. 安装 [loopMIDI](https://www.tobias-erichsen.de/software/loopmidi.html)
2. 新建虚拟端口
3. 在 KeyFlow 中选择该端口作为 Input / Output
4. 用 DAW 或其他 MIDI 工具向该端口发送数据

## 部署

静态上传整个目录即可：GitHub Pages、Cloudflare Pages、Nginx、NAS。GitHub Pages 已包含 `.nojekyll`。

Web MIDI 要求安全上下文（HTTPS 或 localhost）。
