# Crazy Split Drive Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 3～7 人用手機分工開同一台車、投影幕顯示 3D 隨機關卡的派對遊戲，部署在 `https://drive.wwwang.tw:8081`。

**Architecture:** 沿用 gussdraw：Node（ESM）＋ `ws` 伺服器管理房間、角色、進度並轉送按鈕；投影端瀏覽器用 Rapier 跑物理、Three.js 繪圖；`shared/` 放純函式（角色表、變速箱、關卡產生器），可在 Node 測試。

**Tech Stack:** Node 20、ws 8、Vite 5、Vitest 2、three 0.187.0、@dimforge/rapier3d-compat 0.21.0、qrcode。

**Spec:** `docs/superpowers/specs/2026-12-02-crazy-split-drive-design.md`

**執行方式：** 使用者要求「一路做到可以試玩」，採 Native（Claude 自己依序實作）。每個 Task 完成就 commit + push。

## Global Constraints

- Port 8081；正式網址 `https://drive.wwwang.tw:8081`；程式在主機 `/opt/crazy-split-drive`，systemd `crazy-split-drive.service`
- 不可動到主機上的其他服務
- 人數 3～7；7 人才有離合器；按鈕心跳 250ms、投影端 600ms 沒收到就全部放開
- 重置：按住 1 秒；伺服器 2 秒內去重；掉落 3 秒後自動重置（歸給「掉下去」）
- 斷線 5 秒後暫停；房間閒置 2 小時刪除；房間代碼 4 碼（避開 0/O/1/I）
- 手排：R ↔ 1 ↔ 2 ↔ 3 ↔ 4；紅線 7000 rpm；綠區 5000～6500；怠速 900；換檔 0.3 秒；不熄火
- 方向盤 0.35 秒轉到底；左右同按抵消
- 物理固定步長 1/60 秒（accumulator），與螢幕更新率無關
- 所有可調手感數值集中在 `shared/tuning.js`

## 已用 Node 實測確認的 Rapier 事實（scratch/probe*.mjs）

- `vehicle.indexUpAxis = 1; vehicle.setIndexForwardAxis = 2;` → 正的 engineForce 往 +z
- 正的 steering 往 +x 轉。鏡頭在車後看向 +z 時，螢幕右邊是 −x，所以「右轉」= 負的 steering
- 輪子射線把 kinematic body 當地面（升降平台可行）
- 輪子**不會**對 dynamic body 施力（dynamic 蹺蹺板不會傾斜）→ 蹺蹺板改成 kinematic，由車子在板上的位置決定傾角

## Review Focus

1. 手機切背景／來電／鎖屏時按住的按鈕 → 必須放開（Task 4 測 InputBoard 逾時；Task 6 測伺服器斷線送 release）
2. 換角色瞬間舊角色的按鈕訊號 → 伺服器依新角色過濾（Task 3 測）
3. 投影頁重新整理 → 用伺服器保存的 seed／CP／時間復原（Task 6 整合測試）
4. 產生器在某些 seed 產生重疊或過陡路段 → 1000 seed 規則測試（Task 9）
5. 同時多人按重置 → 只算一次（Task 3 測）

---

## Milestone 1：最小可玩版本

### Task 1: 專案骨架 + 伺服器（靜態檔、房間、加入、重連）
**Files:** `package.json`, `vite.config.js`, `vitest.config.js`, `host.html`, `play.html`, `server/index.js`, `server/static.js`, `server/rooms.js`, `server/room.js`, `server/ws.js`, `shared/protocol.js`, `src/common/socket.js`, `src/common/style.css`, `tests/server.test.js`
**Produces:** `createServer({port, sslCert, sslKey, distDir})`；訊息 `host:create/resume`、`player:join` → `joined {playerId, token}`；`state {view}`
- [x] package.json、安裝套件
- [x] 從 gussdraw 移植 index/static/rooms/socket（port 預設 8081）
- [x] 測試：host 建房、玩家加入、暱稱取回、第 8 人進候補

### Task 2: 角色表與輪換（`shared/roles.js`）
**Produces:** `ROLE_TABLE[n]`、`ROLE_CONTROLS[role]`、`assignRoles(seatIds, prev) → Map<pid, string[]>`、`allowedControls(roles) → Set`
- [x] 測試：3～7 人分配與表一致；同一組人下一關每人換到不同角色；人數變化後盡量不重複角色

### Task 3: 房間遊戲流程（`server/room.js`）
**Produces:** `Room.start() / nextLevel() / skip() / pause(b) / end() / restart() / reassign()`、`Room.playerReset(pid, now)`、`Room.hostProgress({elapsedMs, checkpoint})`、`Room.hostFinish({timeMs})`、`Room.hostAutoReset()`、`Room.filterInput(pid, control)`
- [x] 測試：start 至少 3 人；重置 2 秒去重並計入個人；finish 後 summary 再自動下一關；skip 不計關數；斷線 5 秒暫停；filterInput 依角色

### Task 4: 變速箱、方向、輸入板（`shared/drivetrain.js`, `shared/tuning.js`, `src/host/inputs.js`）
**Produces:** `createDrivetrain()`、`stepDrivetrain(dt, st, {throttle, brake, clutch, shiftUp, shiftDown, speed, clutchRequired}) → {driveForce, brakeForce, events[]}`、`stepSteer(cur, left, right, speed, dt) → number`、`InputBoard.apply(pid, msg, now) / tick(now) / state() / takeShifts()`
- [x] 測試：1 檔起步有力、4 檔起步幾乎無力、紅線斷油、R 只能停車換、離合器模式沒踩會喀、換檔 0.3 秒無力；方向逐漸轉、左右抵消；輸入板 600ms 逾時放開

### Task 5: 車輛物理（`src/host/game/vehicle.js`）＋ 平地場景
**Produces:** `createSim(RAPIER) → {world, step(dt)}`、`createCar(sim, pos, yaw) → car`、`car.update(dt, controls)`、`car.speed()`、`car.place(pos, yaw)`
- [x] Node 測試（真 Rapier）：油門 1 檔往前、右轉往螢幕右邊、R 往後、靜止 10 秒後仍能反應

### Task 6: 投影端 + 手機端（M1 版）
- [x] 投影：大廳 QR、Three.js 平地、追尾鏡頭、轉速表、玩家按鍵狀態、延遲顯示
- [x] 手機：加入、依角色顯示按鈕、心跳、背景時放開、重置按住 1 秒
- [x] 整合測試：輸入轉送、斷線送 release、角色過濾
- [x] 瀏覽器實測（chrome-devtools）：開 host + 3 個手機頁，按油門車子會動

### Task 7: 部署
- [x] `deploy/crazy-split-drive.service`、`scripts/deploy.sh`、Dockerfile、README
- [ ] 憑證（certbot DNS-01，需 DNS 記錄 `drive`）→ HTTPS（目前先用 HTTP：http://<server-ip>:8081）

## Milestone 2：房間流程完整化
### Task 8: 關卡結算／總結算、暫停、重新分配、投影頁重新整理復原、Wake Lock、震動
- [x] 整合測試：host 斷線重連拿回 seed/CP/時間

## Milestone 3：關卡產生
### Task 9: `shared/rng.js`、`shared/noise.js`、`shared/level/*`（generateLevel、障礙定義、validateLevel、toMapData）
- [x] 1000 seed 規則測試：每段 2～3 路線都接到下一個廣場、坡度、轉彎半徑、寬度、路線不重疊、跳台缺口範圍、地形低於路面
### Task 10: 投影端依 LevelData 建 3D 與碰撞、CP／終點判定、掉落偵測與自動重置、導航員地圖
- [x] Node 測試：每種障礙在參數極端值下，用腳本控制的車可以通過（跳台最大缺口、最陡坡）

## Milestone 4：補完
### Task 11: 障礙補到 10 種、音效（WebAudio）、趣味獎項、最終部署與實機檢查
