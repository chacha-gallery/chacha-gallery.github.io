# 茶稿图鉴统计表 · 在线打卡版

基于 GitHub Pages 托管的茶稿图鉴在线交互打卡页（共 291 款，支持按店铺分组及按六色系浏览，零外部第三方依赖）。

- 在线访问：https://chacha-gallery.github.io/

---

## 功能说明

- **三种核心状态 + 大图半透明遮盖**：点击「已拥有 / 在途中 / 待购买」即在图上盖上醒目彩色大遮罩，支持大/中/小图密度切换、按店铺或六色系浏览、状态筛选、关键词搜索及大图预览。
- **两种保存进度方式（云端同步 + 离线进度链接）**：
  1. **输入用户名（云端自动保存，推荐）**：起一个代号/昵称（无需手机号或密码，建议「昵称 + 数字」防重名），绑定后每次勾选自动静默同步到 Supabase；前端先做 SHA-256 哈希，云端不存明文，并内置重名二次确认、多设备冲突保护及旧缓存高槽位无损保留。
  2. **保存专属进度链接**：`v2:...` 链接直接编码了当前所有勾选状态，可一键复制/转发至「文件传输助手」或备忘录留存（每次更新状态后需重新复制新链接）；发给好友预览时不会覆盖对方记录。
- **三重本地防丢 + 离线兜底**：本机同步写入 `localStorage` + `IndexedDB` + `Cookie`，支持清空/导入一键撤销、JSON 导入导出、高危内置浏览器预警及 iOS Safari「添加到主屏幕」PWA 支持。即使云端不可用，网页与所有离线备份功能仍可正常使用。
- **打卡图自带恢复二维码**：按分类、色系或全部生成带大遮盖的高清总览图，底部自动附带恢复进度二维码（支持至 QR V24 ECC-M，并带 iOS 画布内存保护），微信长按扫图即可还原进度继续编辑。

---

## 仓库文件结构

| 文件 / 目录 | 说明 |
| :--- | :--- |
| `index.html` | 单页主程序（页面结构、样式、交互、本地缓存、云同步与打卡图合成逻辑） |
| `items.js` | 全量图鉴数据（`window.CHAGAO_ITEMS`），每款含 `id` / `num` / `cat` / `shop` / `color` / `title` / `note` / `img` |
| `images/` | 图鉴高清 WebP 原图资源（命名与 `id` 对应，如 `item_001.webp`，供放大预览与导出打卡图使用） |
| `thumbs/` | 列表卡片专用 320px 宽 WebP 缩略图（与 `images/` 同名，大幅降低首屏加载流量；缺失时前端会自动回退加载 `images/` 原图） |
| `sw.js` | 轻量 Service Worker（仅对 `thumbs/`、`images/`、`icon.svg` 做长期 Cache-First 缓存，HTML/JS 始终走网络获取最新） |
| `cloud-sync.js` | 轻量零依赖 Supabase RPC 客户端与纯 JS SHA-256 实现 |
| `sync-config.js` | Supabase 公开接入配置（仅含 Project URL 与前端公开 Publishable key，不含私密密钥） |
| `qrcode.js` | 零依赖 ISO/IEC 18004 二维码编码器（Byte 模式，支持 Versions 1–24，ECC M） |
| `supabase_setup.sql` | Supabase 建表、RLS 锁表与受限 RPC（`sync_load` / `sync_save` / `sync_ping` / `track_visit`）初始化脚本 |
| `.github/workflows/supabase-keepalive.yml` | GitHub Actions 定时保活心跳任务（每 3 天调用一次 `sync_ping`） |

---

## 维护说明（新增 / 修改图件防错位规则）

进度码 `v2:...` 按每款稿图的**永久编号槽位**（如 `item_001` → 槽位 `0`，`item_291` → 槽位 `290`）做位压缩编码，不依赖 `items.js` 的数组顺序：

1. **新增稿图**：
   - 原图放入 `images/item_292.webp`，建议同时生成同名 320px 缩略图放入 `thumbs/item_292.webp`（例如 `cwebp -resize 320 0 -q 74 -m 6 -sharp_yuv images/item_292.webp -o thumbs/item_292.webp`；若暂未生成，前端也会自动回退加载原图），再在 `items.js` 中插入到任意分类/显示位置；
   - **必须**给新款分配新的递增纯数字 `id`（如 `item_292`、`item_293`…），**切勿**使用非纯数字 `id`（如 `item_291a`）或复用已删除过的 `id`；
   - 显示序号 `num` 建议保持纯数字字符串；「存打卡图」中各分类与色系的款数会自动根据 `items.js` 实时统计，无需手改按钮数量；
   - 页面已内置**高槽位无损保护**：即使老用户在旧缓存标签页拉取到含新款的云端进度，也不会截断抹掉新款数据，刷新后自动显示。
2. **修改已有图件**：
   - 修改 `title`（名称）、`shop`（店名）、`cat`（分类）、`color`（色系）、`note`（备注）、`num`（序号）或调整排列顺序时，**保留原有 `id` 不变**，所有用户的云端记录、历史链接和二维码均不会错位；
   - **切勿删除后又复用旧 `id`**；如需新增 `THEME_SECTIONS` 之外的新大分类，需同步在 `index.html` 的 `THEME_SECTIONS` 中注册。
3. **刷新缓存**：
   - 每次修改 `items.js` 后，请递增 `index.html` 中 `<script src="items.js?v=...">` 和 `<head>` 内 `<link rel="preload" ... href="items.js?v=...">` 的版本号；
   - 若原地覆盖替换了某张已有的 `.webp` 图片，请同步更新 `thumbs/` 中对应的缩略图，并给该条目在 `items.js` 中的 `img` 路径加上版本号（如 `images/item_004.webp?v=2`）或更换文件名，避免微信、浏览器与 Service Worker 缓存继续展示旧图。

---

## 自建部署 / Fork 接手维护指南

若后续有同好希望 Fork 本仓库独立部署或继续更新图鉴，约 5 分钟即可完成搭建（**原站所有用户的 `v2:...` 进度链接、打卡图二维码和 JSON 备份均可直接在新站无损导入**）：

### 1. 配置自己的 Supabase 免费版后台
1. 打开 [Supabase](https://supabase.com/) 注册/登录，新建一个 **Free** 项目（地区推荐选 **Tokyo** 或 **Singapore**）。
2. 进入左侧 **SQL Editor → New query**，完整粘贴仓库中的 `supabase_setup.sql` 并点击 **Run**（脚本幂等，已通过 RLS + `revoke all` 锁死表级直接读写，仅开放 4 个受限 RPC，含隐私友好的访客 PV/UV/独立 IP 哈希统计）。
3. 进入 **Project Settings → API / Data API**，复制：
   - **Project URL**（形如 `https://xxxx.supabase.co`）
   - **Publishable key**（`sb_publishable_...`）或 legacy **anon public key**（`eyJ...`）
   - ⚠️ 切勿填写 `secret` / `service_role` 管理员密钥！
4. 将上述两项填入仓库的 `sync-config.js`，并在 GitHub 仓库 **Settings → Pages** 中启用 `main` 分支根目录托管，提交推送后即可生效。

### 2. 配置外部免费定时保活（防 Supabase 7 天无访问休眠）
GitHub 公开仓库若连续 **60 天**无新提交，内置的定时 Actions 会被系统自动暂停。建议额外在 [cron-job.org](https://cron-job.org)（免费）配置一条每日保活任务：
- **URL**：`https://<你的项目ID>.supabase.co/rest/v1/rpc/sync_ping`
- **Schedule**：每天执行 1 次（如 `03:00`），并开启失败邮件通知
- **Request method**：`POST`
- **Headers**：
  - `Content-Type`: `application/json`
  - `apikey`: `<你的 Publishable key>`
- **Request body**：`{}`
- 点击 **TEST RUN** 确认返回 **`200 OK`** 后保存即可。（也可使用 Cloudflare Workers Cron Triggers 替代。）

### 3. 查看访客统计与定期备份
- **查看访客统计（PV / 独立访客 / 独立 IP）**：在 Supabase 控制台 **Table Editor** 中可直接查看（所有访客表均已锁死外部读写，且仅存 IP 的 SHA-256 哈希，不存明文 IP）：
  - `site_daily_stats`：按北京时间每日汇总的浏览次数（`page_views`）、当日独立访客（`unique_visitors`）、当日独立 IP（`unique_ips`）与历史新增访客（`new_visitors`）；
  - `site_visitors`：历史累计独立访客明细（总行数 = 累计独立访客数，可查看访问次数、来源渠道如微信/小红书/Safari、以及本机勾选款数）；
  - `site_unique_ips`：历史累计独立 IP 哈希（总行数 = 累计独立 IP 数）。
- **定期备份与单用户恢复**：Supabase 免费版不含自动每日备份，建议定期在控制台 **Table Editor → `checklist_progress` → Export to CSV** 留底。
  - 若有用户反馈重名被覆盖，可在浏览器控制台通过 `ChagaoCloud.validatePassphrase("用户名").hash` 算出其 64 位 `code_hash`，从表中的 `prev_state_code` 字段或历史 CSV 备份里取出对应的 `v2:...` 进度码发给用户，在网页「保存进度 → 粘贴进度链接 / 口令恢复」即可一键还原。
