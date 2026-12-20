# 想法

1、开发一款本地优先、离线优先的 PC 端跨平台的音乐播放器，支持无损音乐

2、要尽可能的实现千千静听所有的功能，其实定位就是现代版的千千静听

3、支持换肤以及插件开发，好看又好用还能拓展

4、使用 github actions 进行跨平台打包，需要支持三大系统平台，Windows 需要绿色版和 nsis安装版，苹果要支持 Intel 芯片和苹果芯片，Linux 要支持低发行版本以及更多安装格式（比如：Ubuntu 22、deb/rpm等）

5、本项目是标准开源项目，因为负担不起各种费用，所以不签名、不公证等

6、项目中文名：博音音乐播放器；英文名：BiuPlayer

7、支持将打包产物发布到 winget、[choco](https://chocolatey.org/)、scoop 等命令行包管理器上

8、主色调使用宋式美学，用淡雅之色渲染出宁静致远的空

9、技术栈：Electron + React + Vite + TypeScript + Shadcn/ui + tailwind css 等

10、引入 Playwright 框架，保证完备的单元测试、集成测试以及E2E测试
