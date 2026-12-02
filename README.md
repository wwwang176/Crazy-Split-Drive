# Crazy Split Drive

朋友聚會用的合作開車派對遊戲：3～7 個人用手機分工開**同一台車**（方向、油門、煞車、手排換檔、導航），投影幕顯示 3D 隨機關卡。

- 正式網址：https://csd.wwwang.tw:8081 （投影頁 `/host`，玩家頁 `/r/<房間代碼>`）
- 設計文件：`docs/superpowers/specs/2026-12-02-crazy-split-drive-design.md`
- 實作計畫：`docs/superpowers/plans/2026-12-02-crazy-split-drive.md`

## 本機開發

```bash
npm install
npm test            # 單元、整合、關卡規則（1000 個 seed）、障礙物理（自動駕駛）測試
npm run build       # 打包前端到 dist/
npm start           # http://localhost:8081/host
```

`/host?debug` 可以用鍵盤開車：方向鍵（↑ 油門、↓ 煞車、← →）、E 升檔、Q 降檔、C 離合器、R 重置。

手感數值全部集中在 `shared/tuning.js`；關卡幾何規則在 `shared/level/config.js`。

## 部署

```bash
./scripts/deploy.sh
```

先把 `deploy/deploy.env.example` 複製成 `deploy/deploy.env`（不進 git）填入主機資訊。本機 build 後傳到主機 `/opt/crazy-split-drive`，systemd 服務 `crazy-split-drive`，port 8081。
如果主機上有 `/etc/letsencrypt/live/csd.wwwang.tw/` 憑證就走 HTTPS，否則走 HTTP。不會動到主機上的其他服務。

## 現場使用建議

- 主持人電腦接投影機，Chrome 全螢幕，按一下畫面讓音效能播放
- 手機建議用自己的 4G/5G
- 手機鎖屏或切 App 時，按住的按鈕會自動放開；回來會自動重連
