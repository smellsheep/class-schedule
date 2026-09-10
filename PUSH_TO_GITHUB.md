# 推送到 GitHub 并打出 iOS 安装包

本机没有 `gh` CLI，需要你在 GitHub 网页上建一个**空仓库**，然后把地址给助手，由助手加 `origin` 并推送。
下面是完整步骤。

当前状态：本地分支 `main`，有 5 个提交待推送，`upstream` 指向上游 shuakami/timetable。

---

## 一、在 GitHub 建空仓库

### 步骤

1. 打开 https://github.com/new
2. **Repository name**：填一个名字，例如 `damosheng-timetable`（只能用字母、数字、短横线、下划线）
3. **Description**：可留空
4. 选 **Public**
5. **下面三个勾全部不要勾选**：
   - Add a README file
   - Add .gitignore
   - Choose a license
6. 点 **Create repository**

### 注意事项

- **必须三个勾都不选**。仓库里一旦有 README 或 license，就会产生一个本地没有的提交，
  首次 `git push` 会被拒绝（`failed to push some refs`），需要额外处理。
- **建议选 Public**。本项目基于 GPL-3.0 的 shuakami/timetable 二次开发，
  只要把 App 分发给其他人（包括把 IPA 发给同学），GPL-3.0 就要求你提供完整源码。
  设成 Public 是最省事的做法。若只想自己用、不分发，Private 也可以。
- 仓库名不重要，可以随时改；但 App 显示名已经固定在代码里（「大魔王课程表」）。

### 成功标志

页面跳转到一个显示 **「Quick setup — if you've done this kind of thing before」** 的页面，
中间有一个仓库地址，形如 `https://github.com/你的用户名/仓库名.git`。
页面上还会出现 「…or create a new repository on the command line」 这类命令提示——
这些都说明仓库已建好且是空的。

**把这个地址复制下来给助手。**

---

## 二、助手做的事（你不用自己敲）

拿到地址后，助手会执行：

```bash
git remote add origin <你给的地址>
git push -u origin main
```

### 注意事项（涉及账户与凭证，先看一下）

- **GitHub 已经不支持用账号密码推送**。两种认证方式选一个：
  - **HTTPS**（地址以 `https://` 开头）：密码处要填 **Personal Access Token**，
    在 GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic)
    生成，勾选 `repo` 权限。
  - **SSH**（地址以 `git@github.com:` 开头）：需要你本机已配置 SSH 密钥并加到 GitHub。
- 这是**只增不删**的操作，不会动你本地文件，也不会删除远端任何东西（远端是空仓库）。
- 如果推送时提示输入凭据，那是 GitHub 在验证身份，凭据只在本机使用，不会写进仓库。

### 成功标志

命令行出现类似：

```
To https://github.com/xxx/damosheng-timetable.git
 * [new branch]      main -> main
branch 'main' set up to track 'origin/main'.
```

刷新 GitHub 仓库页面，能看到 **5 个提交**，最新一个是「chore: 应用名改为「大魔王课程表」」。

---

## 三、打出 iOS 安装包（未签名 IPA）

### 步骤

1. 打开你的仓库页面 → 点上方 **Actions** 标签
2. 左侧列表里点 **Build iOS IPA**
3. 右边点 **Run workflow** 下拉按钮
4. 两个输入框保持默认即可：
   - App 显示名称：`大魔王课程表`
   - Bundle Identifier：`cn.smellsheep.timetable`（已经是你自己的反向域名，一般不用改）
5. 点绿色 **Run workflow**
6. 等 8～15 分钟，刷新页面

### 注意事项

- **Bundle Identifier 已固定为 `cn.smellsheep.timetable`**，与代码里的配置一致，撞车概率极低。
  若触发构建时填了别的，会以你填的为准（会覆盖打包结果，旧数据不迁移）。
- **别频繁改 bundle id**：换一次等于装一个全新 App，已导入的课表会丢；
  免费 Apple ID 每 7 天最多注册 10 个 id，折腾几次名额就没了。
- 构建过程中会打印一段 **Verify TtEdu plugin registration** 的日志。
  正常会输出 `TtEdu.swift 已在 Sources 构建阶段`。
  如果它变红并报 `TtEdu.swift 不在 Sources 构建阶段`，说明工程文件被覆盖过，需要修。
- 仓库 Public 时 GitHub Actions 免费额度够用；Private 仓库每月有 2000 分钟上限，一次构建约 10 分钟。

### 成功标志

- 该次运行出现**绿色对勾**
- 页面下方 **Artifacts** 区域出现 `Timetable-unsigned-ipa`
- 点它可以下载一个 zip，解压得到 `Timetable-unsigned.ipa`

---

## 四、把 IPA 装到 iPhone

下载到 `Timetable-unsigned.ipa` 后，用 **AltStore / SideStore / Sideloadly** 配合你自己的
Apple ID 自签安装。详细步骤（含前置条件与成功标志）见 **`IOS_INSTALL.md`** 的方式 B。

需要提醒的两点：
- 免费 Apple ID 签名的有效期是 **7 天**，到期后需要用电脑重新签一次，App 数据不会丢。
- 自签需要把 Apple ID 交给签名工具。介意的话，可以用专门的备用 Apple ID。

---

## 五、只想马上用起来，不想等 IPA

PWA 版本已经部署好了，iPhone Safari 打开链接 → 分享 → **添加到主屏幕**，
图标名就是「大魔王课程表」，可以离线用。教务系统一键导入在 PWA 里**不可用**
（浏览器限制，无法带 Cookie 跨域访问教务站），需要教务导入就必须走上面的 IPA。
