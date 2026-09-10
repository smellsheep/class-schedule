# iPhone 安装指南

两条路，可以两条都走：

| 方式 | 门槛 | 原生能力 | 有效期 |
| --- | --- | --- | --- |
| A. 网页添加到主屏幕 | 零门槛，1 分钟 | 无（桌面小组件、系统日历、系统分享面板用不了） | 长期 |
| B. 自签 IPA | 需要 GitHub + 电脑 | 完整（含教务系统一键导入） | 免费账号 **7 天**，需重签 |

---

## 方式 A：网页添加到主屏幕

### 步骤

1. 用 **iPhone 自带 Safari** 打开已发布的链接（必须是 Safari，微信/QQ 内置浏览器不行）。
2. 点底部「分享」按钮（方框 + 向上箭头）。
3. 下滑找到「**添加到主屏幕**」，点右上角「添加」。

### 注意事项

- 必须用 Safari。第三方浏览器没有这个入口。
- 首次打开请联网一次，Service Worker 会把页面缓存下来，之后断网也能用。
- 课表数据存在浏览器本地，**清理 Safari 数据 / 换手机会丢**。重要课表请用「分享课表」导出 .ics 备份。

### 成功标志

- 主屏幕出现应用图标，点开后**没有 Safari 地址栏**（全屏运行）。
- 断网后仍能打开并看到已有的课表。

---

## 方式 B：自签 IPA

### 前置条件

- 一个 GitHub 账号（用来跑 macOS 构建机，本机是 Windows，装不了 Xcode）。
- 电脑上有 **AltStore**（推荐）或 **Sideloadly**。
- 你的 Apple ID（免费账号即可，不需要 99 美元的开发者账号）。

### 第一步：建仓库并推送

1. 在 GitHub 新建一个**空仓库**（不要勾选 README / .gitignore / License）。
2. 把仓库地址（形如 `https://github.com/你的用户名/仓库名.git`）给助手，由助手加 remote 并推送。

### 第二步：跑构建

1. 打开仓库页面 → **Actions** 标签。
2. 左侧选 **Build iOS IPA** → 右侧「Run workflow」。
3. 可以填 `App 显示名称` 和 `Bundle Identifier`（建议改成自己的，如 `com.你的名字.timetable`，避免和别人冲突）。
4. 点绿色「Run workflow」，等 5–15 分钟。
5. 运行结束后，在 **Artifacts** 里下载 `Timetable-unsigned-ipa`，解压得到 `.ipa`。

### 第三步：自签安装（以 AltStore 为例）

1. 电脑装 AltStore（Windows 需要先装 iTunes 与 iCloud 的官方版本，不要用 Microsoft Store 版）。
2. 数据线连 iPhone，AltStore → 右键托盘图标 → `Install AltStore` → 选你的设备，输入 Apple ID。
3. iPhone 上：`设置 → 通用 → VPN与设备管理`，信任你的 Apple ID 证书。
4. 打开 AltStore →「My Apps」→ 左上角 **+** → 选择下载好的 `.ipa`。
5. 等待签名安装完成。

### 注意事项

- **7 天有效期**：免费 Apple ID 签的应用 7 天后无法打开。到期前连电脑用 AltStore 点「Refresh」续签即可，**不会丢数据**。
- **免费账号上限**：最多同时 3 个自签 App、10 个 App ID。装不上时可换一个 Bundle Identifier 再构建。
- **首次编译可能失败**：iOS 原生插件（`TtEdu.swift`）没有在 macOS 上验证过。若 Actions 报 Swift 编译错误，把报错信息贴给助手修。
- **教务站是 http**：已放宽 ATS（`NSAllowsArbitraryLoads`）。这属于个人自签范畴，若将来要上架 App Store 需要改成按域名白名单。
- **首次打开教务导入**：会请求访问学校网站，登录由你本人在应用内浏览器完成，应用不保存账号密码。

### 成功标志

- 主屏幕出现应用图标，能正常打开并进入引导页。
- 「导入课表」→ 选学校 → 能在应用内打开教务登录页（**这一条能验证原生浏览器插件工作正常**）。
- 登录后进到课表页，能读出课程数量并导入。

---

## 常见问题

**Q：导入时提示「内置浏览器仅在应用内可用」？**
说明你用的是方式 A（网页版），或者原生插件没加载。教务系统一键导入只有方式 B 的自签 App 支持；网页版请用「粘贴课表 HTML / JSON / CSV」或「让 AI 转换」。

**Q：Excel / .ics 文件导入在网页版能用吗？**
能。用 `<input type="file">` 选择文件，iOS 和网页都支持。

**Q：Actions 构建太慢 / 失败在 `npm ci`？**
网络波动，直接点「Re-run all jobs」重试即可。

**Q：想改 App 名字和图标？**
名字在 `capacitor.config.ts`（`appName`）、`index.html`（`<title>`）、`public/manifest.webmanifest`（`name`）、`ios/App/App/Info.plist`（`CFBundleDisplayName`）四处；图标替换 `public/icon.png`（512×512）后重新构建。
