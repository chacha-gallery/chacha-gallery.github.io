# 茶稿图鉴统计表 · 在线打卡版

基于 GitHub Pages 托管的茶稿图鉴在线交互打卡页（共 290 款，支持按主题/店铺分组及按六色系浏览）。

## 功能说明
- **三种核心状态 + 大图半透明遮盖**：点击「已拥有 / 在途中 / 待购买」即在图上盖上醒目彩色大遮罩，一眼分清收藏状态。
- **自定义暗号 · 云端自动保存（Supabase 免费版）**：设一个专属暗号（如「昵称 + 4位数字」），绑定后每次勾选自动静默同步到云端，关网页、清缓存、换手机或换浏览器时重输暗号 1 秒找回；前端先做 SHA-256 哈希，云端不存明文暗号，并带防撞暗号确认与多设备冲突保护。
- **三重本地防丢 + 稳定进度链接**：本机同步写入 `localStorage` + `IndexedDB` + `Cookie`，支持一键复制/系统转发专属进度链接、清空/导入一键撤销、高危内置浏览器防丢预警以及 iOS Safari「添加到主屏幕」PWA 支持。
- **打卡图自带恢复二维码**：按主题或色系生成带大遮盖的高清总览图，底部自动附带恢复进度二维码，微信长按扫图即可还原进度继续编辑。

## Supabase 免费版后台启用步骤（约 3 分钟）
1. 打开 [Supabase](https://supabase.com/) 注册/登录，新建一个 **Free** 项目（地区推荐选 **Tokyo** 或 **Singapore**）。
2. 在 Supabase 控制台左侧进入 **SQL Editor → New query**，完整复制仓库中的 `supabase_setup.sql` 粘贴并点击 **Run**。
3. 在 Supabase 控制台进入 **Project Settings → API / Data API**，复制：
   - **Project URL**（形如 `https://xxxx.supabase.co`）
   - **Publishable key**（`sb_publishable_...`）或 **anon public key**（`eyJ...`）（切勿填 `secret` / `service_role` 密钥！）
4. 填入仓库中的 `sync-config.js` 并提交推送到 GitHub：
   - 网页上的「☁️ 云端暗号」会自动启用；
   - 仓库自带的 `.github/workflows/supabase-keepalive.yml` 会每 3 天自动向 Supabase 发送一次保活心跳，防止免费版 7 天无访问休眠（也可在 GitHub 仓库的 **Actions** 页手动点 `Run workflow` 立刻验证）。

## 维护说明（未来更新图鉴防错位规则）
进度码 `v2:...` 按每款稿图的**永久编号槽位**（如 `item_001` → 槽位 `0`，`item_290` → 槽位 `289`）编码，不再依赖 `items.js` 的数组顺序：
- **新增稿图**：可插入到任意分类/任意显示位置，只需给新款分配新的递增 `id`（如 `item_291`、`item_292`…），切勿复用已有或删除过的 `id`。
- **调整分类或排序**：移动任意稿图时保留原有 `id` 不变，所有用户的云端记录、历史链接和二维码均不会错位。
