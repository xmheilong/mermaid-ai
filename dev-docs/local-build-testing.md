# 本地构建与打包测试记录

记录本机验证过的开发/打包命令，方便后续直接复用。默认系统 `node` 为 v18，项目要求 `>=22.12`（且 `vite 8`、`mermaid 12` 需要新 Node），构建前先切换环境里已有的 Node 24。

## 构建与 Linux deb 打包

```bash
cd /home/xmheilong/githubTools/archyne
export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$PATH"

npm run build                 # typecheck + 前端 dist/ + 桌面前端 dist-host/
npx electron-builder --linux deb -c.electronDist="$PWD/node_modules/electron/dist"
```

`-c.electronDist=...` 直接复用本地 `node_modules/electron/dist`，避免 electron-builder 联网下载 Electron 时因网络卡住超时。

产物：

- `release/mermaid-ai-1.11.27-alpha.1-amd64.deb`（约 111 MB；`app.asar` 约 61 MB）
- `release/linux-unpacked/`（未打包的 Electron 目录，可直接运行测试）

说明：

- `electron-builder.yml` 里 Linux target 配置了 `AppImage` 和 `deb`；上面的命令只指定 `deb`，所以不会同时生成 AppImage。
- 首次打包会由 electron-builder 自动下载 Electron / fpm / 7zip 工具到缓存，之后复用；若 Electron 下载卡住，用上面的 `-c.electronDist="$PWD/node_modules/electron/dist"`。
- 打包会输出一条非致命警告：未设置 `desktopName`，不影响运行，只影响部分桌面环境下窗口与 `.desktop` 的关联。
- `/home/xmheilong/githubTools/archyne` 当前版本（测试时）为 `1.11.27-alpha.1`，产物文件名随 `package.json` 版本变化。
- `dependencies` 只保留运行时需要的 `fflate`，页面依赖都在 `devDependencies`（由 Vite 打进 `dist/`），所以 electron-builder 不会再把整个 `node_modules` 塞进 `app.asar`。
- 重新打包后如果系统双击提示“已经安装”，说明版本号没递增；需要先递增 `package.json` 的 `version`（扩展同步改 `extensions/vscode/package.json`）再重新打包。

## 本地测试 deb

```bash
# 1) 直接运行解包版（不安装）
./release/linux-unpacked/mermaid-ai

# 2) 安装 deb
sudo dpkg -i release/mermaid-ai-1.11.27-alpha.1-amd64.deb
# 若提示缺依赖
sudo apt-get -f install

# 3) 解包到临时目录运行
dpkg-deb -x release/mermaid-ai-1.11.27-alpha.1-amd64.deb /tmp/mermaid-deb-test
/tmp/mermaid-deb-test/opt/Mermaid-AI/mermaid-ai

# 4) 检查 deb 元数据/内容
dpkg-deb --info release/mermaid-ai-1.11.27-alpha.1-amd64.deb
dpkg-deb --contents release/mermaid-ai-1.11.27-alpha.1-amd64.deb | head
```

已验证：`npm run build`、`npx electron-builder --linux deb -c.electronDist="$PWD/node_modules/electron/dist"` 均通过，deb 元数据中 Package 为 `mermaid-ai`、Version 为 `1.11.27~alpha.1`、Architecture 为 `amd64`。

## 需要注意的打包细节

- deb 的 Depends 会自动写入：`libgtk-3-0, libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0, libuuid1, libsecret-1-0`，并推荐 `libappindicator3-1`。
- 若后续要出 AppImage，执行 `npx electron-builder --linux AppImage` 或 `--linux`。
