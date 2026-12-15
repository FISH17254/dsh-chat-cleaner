# dsh-chat-cleaner

面向 **DeepSeek Harness (DSH)** 的现代双栏会话与工作区管理插件（v2.0.0）。

在会话头部右侧操作区加入 **「会话管理」** 按钮，点开后以 Linear / macOS 风格的双栏主从界面统一管理所有工作区、主会话、分支会话与子代理会话，支持物理清理磁盘日志与投影缓存，自动刷新左侧会话栏。

---

## 界面预览

> 以下截图均使用脱敏 Mock 演示数据生成。

### 1. 主界面与子代理折叠树（浅色主题）
![浅色主界面与子代理树](./docs/preview-light.png)

### 2. 待清理无效对话与批量删除浮条
自动汇总报错失败、无标题空壳对话以及原父会话已删除的孤儿子代理，支持多选批量或右上角一键清理：
![待清理无效对话与批量删除](./docs/preview-cleanup.png)

### 3. 暗色主题适配
自动跟随 DeepSeek Harness 亮色 / 暗色主题变量：
![暗色主题主界面](./docs/preview-dark.png)

---

## 核心功能（v2.0.0）

- **现代双栏主从界面（适配亮色 / 暗色主题）**
  - **左侧导航栏**：总磁盘占用统计、各工作区彩色存储占比条、智能视图（`全部主会话` / `待清理无效` / `已归档` / `全部子代理`）、工作区快速切换，以及底部的 `孤儿子代理` 与 `无所属工作区` 分类。
  - **右侧清爽列表**：极简双行布局，静止时无满屏按钮干扰，悬停浮现改名与删除图标；支持关键词搜索（标题 / 会话 ID / 父会话 ID / 错误码）、**按时间 / 按体积排序**、以及**全选 / 多选 + 底部悬浮批量删除条**。
- **精准区分「子代理」与「分支 Fork」**
  - 仅真正的子代理会话（`origin === "subagent"`）会折叠挂在对应父会话下，父会话行显示可点击的 **`N 个子代理`** 徽章。
  - 普通 Fork / 续写产生的会话保持平级展示并标注 **`分支`** 标签，不再误嵌套成多层套娃。
- **三类无效对话一键清理**
  - 自动汇总 **报错失败对话**（最后 `turn/end` 为 `error`）、**无标题空壳对话**（`< 1 KB` 且无回合结束）以及 **孤儿子代理**（原父会话已删除的残留子代理），右上角支持一键批量清理。
- **删除父会话自动连带清理子代理**
  - 删除主会话或已归档会话时，自动纳入其名下所有离线子代理并在确认弹窗中逐条列出，避免再次残留孤儿子代理。
- **无所属工作区与已归档清晰分离**
  - 已归档会话统一归口在「已归档」视图管理，「无所属工作区」仅展示未归档且未绑定任何工作区的会话。
- **双击重命名 & 完整工作区管理**
  - 支持双击会话标题或点击按钮重命名会话 / 工作区；支持删除整个工作区及其对话日志（**绝不触碰磁盘上的项目代码目录**）。

---

## 安装方式

### 方式一：通过 DSH CLI / npm 一键安装（推荐）

```bash
dsh plugin add dsh-chat-cleaner
```

### 方式二：通过 DSH 插件管理器安装 `.tgz`

从 [GitHub Releases](../../releases) 下载最新的 `dsh-chat-cleaner-2.0.0.tgz`（或本地执行 `npm pack` 打包）：

1. 打开 DeepSeek Harness，进入左侧 **Plugins** → **Add plugin**；
2. 粘贴 `dsh-chat-cleaner-2.0.0.tgz` 的绝对路径（或解压后的文件夹绝对路径）并确认安装；
3. **完全退出并重启一次 DeepSeek Harness** 以加载 Host 端接口（仅刷新页面只会重载前端 UI）。

### 方式三：手动安装到 `$DSH_HOME`

```bash
# 1. 将本仓库放到 ~/.dsh/plugins/dsh-chat-cleaner
# 2. 在 ~/.dsh/profiles/desktop/node_modules/ 下创建指向该目录的软链接 / Junction
# 3. 在 ~/.dsh/profiles/desktop/package.json 中添加依赖与 dsh.profile.bundles:
#      "dependencies": { "dsh-chat-cleaner": "file:../../plugins/dsh-chat-cleaner" }
#      "dsh": { "profile": { "bundles": [..., "dsh-chat-cleaner"] } }
# 4. 完全重启 DeepSeek Harness
```

---

## 安全与删除语义

- **仅允许本机回环访问**：Host 端点 `POST /x-chat-cleaner/api` 拒绝跨域请求。
- **安全目录校验**：仅当会话目录内全部文件均为规范的 `session*.jsonl[.zstd]` 日志时才执行物理删除。
- **同步清理缓存与索引**：同步移除 `$DSH_HOME/storages/session_projcache/sessions/<id>.json`，并通过 `workspaceRegistry` 更新账目，不直接手改 `workspace.json`。
- **保护运行中会话**：仍在 Host 内存或运行中的会话自动跳过。
- **项目目录零风险**：删除工作区仅移除 DSH 注册记录与会话日志，**绝不会删除磁盘上的项目代码目录**。

---

## 目录结构

```text
dsh-chat-cleaner/
├── client.js          # 前端 UI（React，挂载于 conversation.session.header.utilities & shell.overlay）
├── lib/
│   ├── host.js        # Host 端插件入口与 POST /x-chat-cleaner/api 控制器
│   └── core.js        # 磁盘会话扫描、zstd 帧头尾快速解析与元数据缓存
├── cordis.patch.yml   # Cordis bundle 注入配置
├── locale/            # 中/英文插件元信息
├── icon.svg           # 插件图标
├── package.json
└── LICENSE            # MIT
```

## License

[MIT](./LICENSE)
