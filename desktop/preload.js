'use strict';

/**
 * Electron 预加载脚本：只暴露最小、不可提权的桌面能力。
 * 保持 contextIsolation + sandbox，渲染进程拿不到 Node。
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('quantumRadarDesktop', {
  isDesktop: true,
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  /** 用系统默认浏览器打开外链 */
  openExternal: (url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      ipcRenderer.send('desktop:open-external', url);
    }
  },
  /** 切换窗口置顶（盯盘模式） */
  setAlwaysOnTop: (flag) => ipcRenderer.send('desktop:set-always-on-top', Boolean(flag)),
});
