# 神·综合音源（MusicFree 插件 v2.2.0）

10 源聚合：酷我、QQ音乐、网易云、酷狗、咪咕、歌曲宝、5sing、哔哩哔哩、开心汽水、猫耳FM。

## 来源显示

每条搜索结果的专辑列最前面会写「神·来源」，例如 `神·酷我 · 叶惠美`、`神·网易云 · 七里香`、`神·哔哩哔哩 · BV...`。全开时也能一眼分清来源。

平台列保持「神·综合音源」，用于 MusicFree 找到本插件播放。

## 来源开关（数字 1-10）

MusicFree → 插件管理 → 神·综合音源 → 插件变量 →「启用音源开关（数字编号）」：

1 酷我 / 2 QQ音乐 / 3 网易云 / 4 酷狗 / 5 咪咕 / 6 歌曲宝 / 7 5sing / 8 哔哩哔哩 / 9 开心汽水 / 10 猫耳FM

- 留空：全部 10 个源
- 填 `3`：只搜网易云
- 填 `1,3,8` 或 `1-3`：搜这些编号对应的源
- 填 `0` 或 `关闭`：全部停用，不联网不占资源

## 安装 / 镜像 / 更新

- 安装：`https://raw.githubusercontent.com/165fzs/shen-zonghe-musicfree/main/shen_zonghe.js`
- 镜像：`https://cdn.jsdelivr.net/gh/165fzs/shen-zonghe-musicfree@main/shen_zonghe.js`
- 插件内 `srcUrl` 指向 raw 地址；MusicFree 插件管理点「更新」/「检查更新」同步新版。
