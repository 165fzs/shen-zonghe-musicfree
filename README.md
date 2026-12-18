# 神·综合音源（MusicFree 插件 v2.1.1）

10 源聚合：酷我、QQ音乐、网易云、酷狗、咪咕、歌曲宝、5sing、哔哩哔哩、开心汽水、猫耳FM。

## 来源显示

每条搜索结果的专辑列会带「神·来源」前缀，如 `神·酷我 · 叶惠美`、`神·哔哩哔哩 · ...`；平台列仍保留「神·综合音源」，用于 MusicFree 正确找到本插件播放。

## 来源开关

MusicFree → 插件管理 → 神·综合音源 → 插件变量 →「启用音源开关」：

- 留空：启用全部 10 个源
- 只搜一个源：填来源名，例如 `酷我`、`哔哩哔哩`、`开心汽水`
- 多个源：用逗号分隔，例如 `酷我,网易云,5sing`
- 全部关闭：填 `关闭`（不发起任何搜索请求，不占资源）

可选来源名：酷我、QQ音乐、网易云、酷狗、咪咕、歌曲宝、5sing、哔哩哔哩、开心汽水、猫耳FM。

## 安装

MusicFree → 插件管理 → 从网络安装，填入：

`https://raw.githubusercontent.com/165fzs/shen-zonghe-musicfree/main/shen_zonghe.js`

## 镜像地址（国内更稳）

`https://cdn.jsdelivr.net/gh/165fzs/shen-zonghe-musicfree@main/shen_zonghe.js`

## 更新

插件内已写入 `srcUrl` 指向 raw 地址。云端更新并推送后，在 MusicFree 插件管理点「更新」/「检查更新」即可同步新版。
