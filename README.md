# Clip Reader

独立的 macOS 阅读器。收藏网页和长文章，在两栏界面中阅读、翻译、朗读、划线，并同步 X 书签中的 Article。

[下载最新版本](https://github.com/nicing/clip-reader/releases/latest) · [功能说明](docs/FEATURES.md)

## 安装与更新

需要 macOS 13 或更高版本。下载 Release 中的 DMG，将 **Clip Reader** 拖入 **Applications**。Universal 包支持 Apple Silicon 和 Intel。正式发行包使用 Developer ID 签名、Hardened Runtime 和 Apple 公证。

App 启动后会自动检查更新，也可以从 **Clip Reader → 检查更新…** 或 **设置 → 软件更新** 手动检查。找到新版本后点击“下载更新”，完成后点击“重启并安装”。文章、翻译缓存与划线保存在用户数据目录，更新不会替换这些数据。

视频与字幕受原平台可用性限制，参见对应 Release 的验证说明。翻译、朗读、在线媒体和 X 同步需要网络；本地文章和已缓存译文可以离线阅读。

## 本地开发

需要 macOS、Node.js 24 和 Xcode Command Line Tools。

```sh
git clone https://github.com/nicing/clip-reader.git
cd clip-reader
npm ci
npm run prepare:fonts -- '/Applications/Clip Reader.app'
npm start
```

第三方字体不以单独字库形式镜像到代码仓库。`prepare:fonts` 从本机已安装的正式 Clip Reader 中复制字体，并按 `assets/font-manifest.json` 校验；也可以传入包含对应原始字体文件的目录。字体授权和原始来源见 `licenses/fonts/` 与 `THIRD_PARTY_NOTICES.md`。

`vendor/clip/` 保留本版使用的 Clip Reader 页面、服务与抓取代码，构建完全在本仓库完成，无需相邻 Eagle 仓库，也无需运行 Eagle。`generated/` 是构建结果，不要直接修改。

```sh
npm test                 # 无字体资源也能运行的 38 项单元测试
npm run test:updates      # 设置中的更新流程与 IPC 边界
# 使用已签名旧版的副本，验证 GitHub 下载、原生安装及文章/高亮保留
CLIP_UPDATE_BASELINE='/path/to/older/Clip Reader.app' npm run test:updates:live
npm run test:library      # 文章库和布局回归
npm run test:video        # 视频导入与嵌入回退
npm run test:embeds       # YouTube 加载与 X 动态尺寸回归
CLIP_READER_BUNDLE='/path/to/Clip Reader.app' npm run test:embeds:live # 签名包的实际播放和滚动条检查
npm run build             # 本机调试包，带 ad-hoc 签名
```

本地数据默认位于 `~/Library/Application Support/Clip Reader/`。测试均使用临时用户目录。

## 发布维护

后续版本的源码、版本标签、DMG、更新 ZIP 与 `latest-mac.yml` 均通过本仓库维护。需要在维护者的 macOS 设备上持有有效的 Developer ID Application 证书及可用的 notarytool 钥匙串配置。

```sh
# 修改并提交代码；为新版本增加 docs/releases/vX.Y.Z.md
npm version patch
APPLE_KEYCHAIN_PROFILE='你的公证配置名称' npm run build:release
npm run publish:release
```

`build:release` 构建并签名 Universal App，提交 App 公证并附加票据，再生成 DMG/ZIP；DMG 另行签名、公证和附加票据。ZIP 用于 App 内更新。`publish:release` 验证工作区、版本标签、Apple 公证和文件校验值后推送源码与标签，并上传公开 Release。发布时必须保持 ZIP 和 `latest-mac.yml` 与当前版本配套。

证书、私钥、密码、用户文章及浏览器登录信息不进入 Git。使用本机钥匙串保存公证凭据；无需把签名私钥上传到 GitHub。GitHub Actions 自动运行代码测试，正式签名发布在维护者本机完成。

## 许可

应用代码以 AGPL-3.0-only 发布。第三方模块和字体按各自许可提供，不受顶层许可证重新授权。详见 [LICENSE](LICENSE) 和 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
