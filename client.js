/**
 * dsh-session-manager — 浏览器半（v6 · 现代双栏重构版）。
 *
 * 彻底告别传统堆叠表格风，采用 Linear / macOS 风格双栏主从布局：
 *   - 左侧导航栏：总存储分布条 + 智能视图（全部 / 待清理 / 已归档 / 子代理）+ 工作区列表 + 孤儿/未归类
 *   - 右侧主内容区：极简双行会话项（悬停浮现操作、不堆满百个按钮）、按时间/体积排序、多选批量删除浮条
 *   - 全部核心逻辑保留并修复：
 *       1. 仅真实子代理 (isSubagent) 折叠挂在父会话下，普通 Fork 会话平级展示并带「分支」标签
 *       2. 智能识别三类待清理项（报错失败 / 无标题空壳对话 / 原父会话已删的孤儿子代理）并支持一键清理
 *       3. 删除父会话时自动连带清理名下所有子代理，杜绝再次残留孤儿子代理
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useMemo } = React

    const API = '/x-session-manager/api'

    const WS_COLORS = [
      '#3b82f6', // 蓝
      '#f97316', // 橙
      '#10b981', // 翠绿
      '#8b5cf6', // 紫
      '#ec4899', // 玫红
      '#06b6d4', // 青
      '#eab308', // 金
    ]

    // 极简 Lucide 风格内联 SVG 图标（零外部依赖、零廉价 Emoji）
    function ico(paths, size = 14) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24',
        fill: 'none', stroke: 'currentColor', strokeWidth: 2,
        strokeLinecap: 'round', strokeLinejoin: 'round',
        style: { display: 'block', flexShrink: 0 },
        'aria-hidden': 'true',
      }, ...paths.map((p, i) =>
        typeof p === 'string'
          ? h('path', { key: i, d: p })
          : h(p[0], Object.assign({ key: i }, p[1]))
      ))
    }

    const ICONS = {
      layers: () => ico(['M12 2 2 7l10 5 10-5-10-5Z', 'm2 17 10 5 10-5', 'm2 12 10 5 10-5'], 15),
      inbox: () => ico(['M22 12h-6l-2 3h-4l-2-3H2', 'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z'], 14),
      sparkles: () => ico(['M12 3l1.9 5.8a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-1.9a2 2 0 0 0 1.3-1.3Z'], 14),
      archive: () => ico([['rect', { x: 2, y: 3, width: 20, height: 5, rx: 1 }], 'M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8', 'M10 12h4'], 14),
      cpu: () => ico([['rect', { x: 4, y: 4, width: 16, height: 16, rx: 2 }], ['rect', { x: 9, y: 9, width: 6, height: 6 }], 'M15 2v2', 'M15 20v2', 'M2 15h2', 'M2 9h2', 'M20 15h2', 'M20 9h2', 'M9 2v2', 'M9 20v2'], 14),
      alert: () => ico([['circle', { cx: 12, cy: 12, r: 10 }], 'M12 8v4', 'M12 16h.01'], 14),
      folder: () => ico(['M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'], 14),
      search: () => ico([['circle', { cx: 11, cy: 11, r: 8 }], 'm21 21-4.3-4.3'], 14),
      refresh: () => ico(['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M8 16H3v5'], 14),
      close: () => ico(['M18 6 6 18', 'm6 6 12 12'], 15),
      pencil: () => ico(['M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z'], 13),
      trash: () => ico(['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2'], 13),
      chevronR: () => ico(['m9 18 6-6-6-6'], 13),
      chevronD: () => ico(['m6 9 6 6 6-6'], 13),
      branch: () => ico([['circle', { cx: 18, cy: 6, r: 3 }], ['circle', { cx: 6, cy: 18, r: 3 }], 'M6 3v12', 'M18 9a9 9 0 0 1-9 9'], 12),
      sort: () => ico(['m3 16 4 4 4-4', 'M7 20V4', 'm21 8-4-4-4 4', 'M17 4v16'], 13),
    }

    async function call(payload) {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const text = await res.text()
      let data
      try { data = JSON.parse(text) } catch { throw new Error('响应不是 JSON: ' + text.slice(0, 120)) }
      if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status))
      return data
    }

    const CSS = `
.dsm-overlay{
  position:fixed;inset:0;z-index:2147483000;
  background:var(--dsw-alias-bg-mask-3,rgba(15,23,42,.45));
  backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;
  animation:dsmFade .15s ease-out;
}
@keyframes dsmFade{from{opacity:0}to{opacity:1}}
@keyframes dsmZoom{from{opacity:0;transform:translateY(10px) scale(.985)}to{opacity:1;transform:none}}

.dsm-shell{
  width:min(1160px,100%);height:min(820px,88vh);
  display:grid;grid-template-columns:252px minmax(0,1fr);
  background:var(--dsw-alias-bg-layer-1,#ffffff);
  color:var(--dsw-alias-label-primary,#0f172a);
  border:1px solid var(--dsw-alias-border-l2,#e2e8f0);
  border-radius:16px;
  box-shadow:0 28px 90px rgba(15,23,42,.26),0 6px 20px rgba(15,23,42,.08);
  overflow:hidden;outline:none;position:relative;
  font-size:13px;
  animation:dsmZoom .18s cubic-bezier(.16,1,.3,1);
}

/* ==================== 左侧导航栏 ==================== */
.dsm-sidebar{
  display:flex;flex-direction:column;min-height:0;
  background:var(--dsw-alias-bg-layer-2,#f7f8fa);
  border-right:1px solid var(--dsw-alias-border-l2,#e5e7eb);
  user-select:none;
}
.dsm-brand{
  display:flex;align-items:center;gap:10px;
  padding:16px 16px 12px;
}
.dsm-brand-mark{
  width:28px;height:28px;border-radius:8px;flex:0 0 28px;
  background:linear-gradient(135deg,#2563eb,#6366f1);
  color:#fff;display:flex;align-items:center;justify-content:center;
  box-shadow:0 4px 12px rgba(37,99,235,.28);
}
.dsm-brand-text{min-width:0;flex:1}
.dsm-brand-title{margin:0;font-size:14.5px;font-weight:700;line-height:1.25}
.dsm-brand-sub{font-size:11px;color:var(--dsw-alias-label-tertiary,#64748b);margin-top:2px;font-variant-numeric:tabular-nums}

/* 存储占用彩条 */
.dsm-meter-box{padding:0 16px 12px}
.dsm-meter-bar{
  height:6px;border-radius:999px;overflow:hidden;display:flex;gap:1.5px;
  background:color-mix(in srgb,var(--dsw-alias-border-l2,#cbd5e1) 70%,transparent);
}
.dsm-meter-seg{height:100%;min-width:3px;transition:width .25s ease}

.dsm-nav-scroll{
  flex:1;overflow:auto;padding:4px 10px 14px;display:flex;flex-direction:column;gap:14px;
}
.dsm-nav-scroll::-webkit-scrollbar{width:5px}
.dsm-nav-scroll::-webkit-scrollbar-thumb{background:rgba(100,116,139,.22);border-radius:999px}

.dsm-nav-sec-title{
  font-size:10.5px;font-weight:700;letter-spacing:.6px;text-transform:uppercase;
  color:var(--dsw-alias-label-tertiary,#64748b);
  padding:0 8px 5px;display:flex;align-items:center;justify-content:space-between;
}
.dsm-nav-list{display:flex;flex-direction:column;gap:2px}
.dsm-nav-item{
  width:100%;border:0;background:transparent;text-align:left;
  display:flex;align-items:center;gap:9px;
  padding:7px 9px;border-radius:9px;cursor:pointer;
  color:var(--dsw-alias-label-secondary,#475569);
  font-size:12.5px;font-weight:500;
  transition:background .12s,color .12s;
}
.dsm-nav-item:hover{
  background:var(--dsw-alias-interactive-bg-hover,rgba(15,23,42,.05));
  color:var(--dsw-alias-label-primary,#0f172a);
}
.dsm-nav-item.active{
  background:var(--dsw-alias-bg-layer-1,#ffffff);
  color:var(--dsw-alias-label-primary,#0f172a);
  font-weight:650;
  box-shadow:0 1px 4px rgba(15,23,42,.08),0 0 0 1px color-mix(in srgb,var(--dsw-alias-border-l2,#e2e8f0) 80%,transparent);
}
.dsm-nav-dot{
  width:8px;height:8px;border-radius:50%;flex:0 0 8px;
  box-shadow:0 0 0 2px color-mix(in srgb,currentColor 20%,transparent);
}
.dsm-nav-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsm-nav-cnt{
  font-size:11px;font-weight:600;padding:1px 6px;border-radius:999px;
  color:var(--dsw-alias-label-tertiary,#64748b);
  background:color-mix(in srgb,var(--dsw-alias-border-l2,#cbd5e1) 50%,transparent);
  font-variant-numeric:tabular-nums;
}
.dsm-nav-cnt-warn{background:rgba(239,68,68,.14);color:#dc2626}
.dsm-nav-cnt-amber{background:rgba(245,158,11,.16);color:#b45309}

.dsm-side-foot{
  padding:10px 14px;border-top:1px solid var(--dsw-alias-border-l2,#e5e7eb);
  font-size:11px;color:var(--dsw-alias-label-tertiary,#64748b);line-height:1.45;
}

/* ==================== 右侧主工作区 ==================== */
.dsm-main{
  display:flex;flex-direction:column;min-width:0;min-height:0;
  background:var(--dsw-alias-bg-layer-1,#ffffff);position:relative;
}
.dsm-main-head{
  display:flex;align-items:center;gap:12px;padding:15px 22px 12px;
  border-bottom:1px solid var(--dsw-alias-border-l2,#e5e7eb);
}
.dsm-view-info{min-width:0;flex:1}
.dsm-view-title-row{display:flex;align-items:center;gap:8px}
.dsm-view-title{
  margin:0;font-size:16px;font-weight:700;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
}
.dsm-view-meta{
  font-size:11.5px;color:var(--dsw-alias-label-tertiary,#64748b);
  margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
}
.dsm-head-btns{display:flex;align-items:center;gap:7px;flex-shrink:0}

/* 搜索与工具栏 */
.dsm-controls{
  display:flex;align-items:center;gap:10px;padding:10px 22px;
  border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-border-l2,#e5e7eb) 75%,transparent);
}
.dsm-search-box{position:relative;flex:1;min-width:140px;display:flex;align-items:center}
.dsm-search-ico{
  position:absolute;left:11px;color:var(--dsw-alias-label-tertiary,#94a3b8);pointer-events:none;
}
.dsm-search{
  width:100%;border:1px solid var(--dsw-alias-border-l2,#e2e8f0);border-radius:9px;
  background:var(--dsw-alias-bg-layer-2,#f8fafc);
  color:var(--dsw-alias-label-primary,#0f172a);
  padding:7px 12px 7px 32px;font-size:12.5px;outline:none;
  transition:border-color .15s,box-shadow .15s,background .15s;
}
.dsm-search:focus{
  border-color:var(--dsw-alias-brand-primary,#2563eb);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary,#2563eb) 14%,transparent);
  background:var(--dsw-alias-bg-layer-1,#fff);
}

.dsm-check-all{
  display:inline-flex;align-items:center;gap:6px;font-size:12px;
  color:var(--dsw-alias-label-secondary,#475569);cursor:pointer;white-space:nowrap;
  padding:4px 8px;border-radius:7px;
}
.dsm-check-all:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.04))}

/* 按钮体系 */
.dsm-btn{
  border:1px solid var(--dsw-alias-border-l2,#dce1e8);
  background:var(--dsw-alias-bg-layer-1,#fff);
  color:var(--dsw-alias-label-primary,#1e293b);
  border-radius:8px;padding:5px 11px;font-size:12px;font-weight:550;line-height:18px;
  cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:5px;
  transition:all .14s ease;
}
.dsm-btn:hover:not(:disabled){
  background:var(--dsw-alias-interactive-bg-hover,rgba(15,23,42,.05));
}
.dsm-btn:disabled{opacity:.42;cursor:not-allowed}
.dsm-btn-ghost{border-color:transparent;background:transparent;padding:5px 8px}
.dsm-btn-icon{
  width:30px;height:30px;padding:0;justify-content:center;
  border-radius:8px;color:var(--dsw-alias-label-secondary,#475569);
}
.dsm-btn-danger{
  color:#dc2626;border-color:rgba(220,38,38,.26);background:rgba(220,38,38,.06);
}
.dsm-btn-danger:hover:not(:disabled){background:rgba(220,38,38,.12);border-color:rgba(220,38,38,.42)}
.dsm-btn-danger-solid{
  background:linear-gradient(135deg,#ef4444,#dc2626);
  border-color:transparent;color:#fff;font-weight:600;
  box-shadow:0 2px 10px rgba(220,38,38,.28);
}
.dsm-btn-danger-solid:hover:not(:disabled){filter:brightness(1.06)}
.dsm-btn-primary{
  background:linear-gradient(135deg,#3b82f6,#2563eb);
  border-color:transparent;color:#fff;font-weight:600;
}
.dsm-btn-primary:hover:not(:disabled){filter:brightness(1.06)}

/* 顶部提示条 */
.dsm-banner{
  padding:8px 22px;font-size:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;
  border-bottom:1px solid var(--dsw-alias-border-l2,#e5e7eb);
  background:color-mix(in srgb,#2563eb 7%,var(--dsw-alias-bg-layer-1,#fff));
}
.dsm-banner-err{
  background:color-mix(in srgb,#ef4444 9%,var(--dsw-alias-bg-layer-1,#fff));
  color:#dc2626;
}

/* ==================== 极简双行会话列表 ==================== */
.dsm-list-scroll{
  flex:1;overflow:auto;padding:8px 16px 76px;overscroll-behavior:contain;
}
.dsm-list-scroll::-webkit-scrollbar{width:7px}
.dsm-list-scroll::-webkit-scrollbar-thumb{background:rgba(100,116,139,.25);border-radius:999px}

.dsm-ws-divider{
  display:flex;align-items:center;gap:8px;
  padding:12px 10px 6px;font-size:11.5px;font-weight:700;
  color:var(--dsw-alias-label-secondary,#475569);
}
.dsm-ws-divider-line{flex:1;height:1px;background:var(--dsw-alias-border-l2,#e5e7eb)}

.dsm-item-wrap{margin-bottom:2px}
.dsm-item{
  display:flex;align-items:center;gap:11px;
  padding:9px 12px;border-radius:10px;
  border:1px solid transparent;
  transition:background .12s,border-color .12s;
  position:relative;
}
.dsm-item:hover{
  background:var(--dsw-alias-bg-layer-2,#f8fafc);
  border-color:color-mix(in srgb,var(--dsw-alias-border-l2,#e2e8f0) 80%,transparent);
}
.dsm-item.selected{
  background:color-mix(in srgb,#2563eb 8%,var(--dsw-alias-bg-layer-1,#fff));
  border-color:color-mix(in srgb,#2563eb 30%,transparent);
}

.dsm-cb{
  width:15px;height:15px;accent-color:#2563eb;cursor:pointer;flex:0 0 15px;margin:0;
  opacity:.42;transition:opacity .12s;
}
.dsm-item:hover .dsm-cb,.dsm-item.selected .dsm-cb,.dsm-cb:checked{opacity:1}
.dsm-cb:disabled{opacity:.18;cursor:not-allowed}

.dsm-item-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.dsm-item-top{display:flex;align-items:center;gap:7px;min-width:0}
.dsm-item-title{
  margin:0;font-size:13.5px;font-weight:600;line-height:1.35;
  color:var(--dsw-alias-label-primary,#0f172a);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer;
}
.dsm-item-title-empty{color:var(--dsw-alias-label-tertiary,#94a3b8);font-weight:500;font-style:italic}

.dsm-item-meta{
  display:flex;align-items:center;gap:8px;flex-wrap:wrap;
  font-size:11.5px;color:var(--dsw-alias-label-tertiary,#64748b);
  font-variant-numeric:tabular-nums;
}
.dsm-dot-sep{opacity:.4}
.dsm-meta-id{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;opacity:.85}
.dsm-meta-ws{
  display:inline-flex;align-items:center;gap:4px;
  font-weight:500;color:var(--dsw-alias-label-secondary,#475569);
}

/* 精致徽章 */
.dsm-pill{
  display:inline-flex;align-items:center;gap:3px;
  font-size:10.5px;font-weight:600;line-height:18px;padding:0 7px;
  border-radius:999px;white-space:nowrap;flex-shrink:0;
}
.dsm-pill-green{background:rgba(16,185,129,.14);color:#059669}
.dsm-pill-blue{background:rgba(59,130,246,.13);color:#2563eb}
.dsm-pill-purple{background:rgba(139,92,246,.13);color:#7c3aed}
.dsm-pill-amber{background:rgba(245,158,11,.15);color:#b45309}
.dsm-pill-red{background:rgba(239,68,68,.13);color:#dc2626}
.dsm-pill-muted{background:rgba(100,116,139,.13);color:#64748b}

.dsm-sub-toggle{
  border:0;cursor:pointer;
  background:rgba(59,130,246,.11);color:#2563eb;
  font-size:11px;font-weight:600;padding:1px 8px;border-radius:999px;
  display:inline-flex;align-items:center;gap:3px;flex-shrink:0;
  transition:background .12s;
}
.dsm-sub-toggle:hover{background:rgba(59,130,246,.2)}

/* 悬停浮现操作（静止时界面极度清爽，不堆满按钮） */
.dsm-item-actions{
  display:flex;align-items:center;gap:4px;flex-shrink:0;
  opacity:0;pointer-events:none;transition:opacity .12s ease;
}
.dsm-item:hover .dsm-item-actions,.dsm-item:focus-within .dsm-item-actions{
  opacity:1;pointer-events:auto;
}
.dsm-act-btn{
  width:28px;height:28px;border-radius:7px;border:1px solid transparent;
  background:transparent;color:var(--dsw-alias-label-secondary,#475569);
  display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0;
  transition:all .12s;
}
.dsm-act-btn:hover:not(:disabled){
  background:var(--dsw-alias-bg-layer-1,#fff);
  border-color:var(--dsw-alias-border-l2,#dce1e8);
  color:var(--dsw-alias-label-primary,#0f172a);
}
.dsm-act-btn-del:hover:not(:disabled){
  background:rgba(239,68,68,.10);border-color:rgba(239,68,68,.28);color:#dc2626;
}
.dsm-act-btn:disabled{opacity:.3;cursor:not-allowed}

/* 嵌套子代理区 */
.dsm-sub-tree{
  margin:2px 0 8px 34px;padding:4px 0 4px 12px;
  border-left:2px solid color-mix(in srgb,#3b82f6 38%,transparent);
  border-radius:0 10px 10px 0;
  background:color-mix(in srgb,var(--dsw-alias-bg-layer-2,#f8fafc) 75%,transparent);
}
.dsm-sub-tree .dsm-item{padding:6px 10px}
.dsm-sub-tree .dsm-item-title{font-size:12.5px;font-weight:550}

/* 底部多选批量操作悬浮条 */
.dsm-bulk-bar{
  position:absolute;bottom:16px;left:50%;transform:translateX(-50%);z-index:4;
  display:flex;align-items:center;gap:12px;
  padding:8px 14px 8px 18px;border-radius:999px;
  background:#0f172a;color:#f8fafc;
  box-shadow:0 14px 36px rgba(15,23,42,.36);
  font-size:12.5px;font-weight:500;
  animation:dsmZoom .16s ease-out;
}
.dsm-bulk-bar .dsm-btn{
  border-color:rgba(255,255,255,.18);background:rgba(255,255,255,.10);color:#fff;border-radius:999px;
}
.dsm-bulk-bar .dsm-btn:hover{background:rgba(255,255,255,.2)}
.dsm-bulk-bar .dsm-btn-danger-solid{background:linear-gradient(135deg,#ef4444,#dc2626);border-color:transparent}

.dsm-empty-state{
  height:100%;min-height:260px;display:flex;flex-direction:column;align-items:center;justify-content:center;
  gap:8px;color:var(--dsw-alias-label-tertiary,#64748b);text-align:center;padding:32px;
}
.dsm-empty-ico{
  width:44px;height:44px;border-radius:12px;
  background:var(--dsw-alias-bg-layer-2,#f1f5f9);
  display:flex;align-items:center;justify-content:center;margin-bottom:4px;
}

/* 确认与改名弹窗 */
.dsm-modal-scrim{
  position:absolute;inset:0;z-index:10;
  background:var(--dsw-alias-bg-mask-2,rgba(15,23,42,.38));
  backdrop-filter:blur(4px);
  display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;
}
.dsm-modal{
  width:min(540px,100%);max-height:84%;display:flex;flex-direction:column;
  background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#0f172a);
  border:1px solid var(--dsw-alias-border-l2,#e2e8f0);border-radius:14px;
  box-shadow:0 24px 64px rgba(15,23,42,.32);padding:20px;gap:12px;
  box-sizing:border-box;outline:none;animation:dsmZoom .14s ease-out;
}
.dsm-modal-title{font-size:15.5px;font-weight:700}
.dsm-modal-desc{font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-secondary,#475569);margin:0}
.dsm-modal-list{
  margin:0;padding:8px 12px;max-height:210px;overflow:auto;list-style:none;
  background:var(--dsw-alias-bg-layer-2,#f8fafc);
  border:1px solid var(--dsw-alias-border-l2,#e2e8f0);border-radius:9px;
  font-size:12px;line-height:22px;
}
.dsm-modal-list li{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsm-modal-foot{font-size:12px;color:#dc2626;font-weight:500}
.dsm-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
.dsm-input{
  width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,#cbd5e1);
  border-radius:9px;background:var(--dsw-alias-bg-layer-2,#f8fafc);
  color:var(--dsw-alias-label-primary,#0f172a);padding:9px 12px;font-size:13px;outline:none;
}
.dsm-input:focus{border-color:#2563eb;box-shadow:0 0 0 3px rgba(37,99,235,.16)}

.dsm-trigger{
  border:1px solid var(--dsw-alias-border-l2,#e5e7eb);background:transparent;
  color:var(--dsw-alias-label-primary,#1a1a1a);border-radius:6px;
  padding:2px 9px;font-size:12px;line-height:20px;cursor:pointer;white-space:nowrap;
}
.dsm-trigger:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}

@media (max-width:780px){
  .dsm-shell{grid-template-columns:1fr;height:92vh}
  .dsm-sidebar{display:none}
  .dsm-item-actions{opacity:1;pointer-events:auto}
}
`

    function fmtSize(n) {
      if (!n || n < 1024) return (n || 0) + ' B'
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
      if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB'
      return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB'
    }

    function fmtRelative(ms) {
      if (!ms) return '—'
      const diff = Math.max(0, Date.now() - ms)
      const minutes = Math.floor(diff / 60000)
      if (minutes < 1) return '刚刚'
      if (minutes < 60) return minutes + ' 分钟前'
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return hours + ' 小时前'
      const days = Math.floor(hours / 24)
      if (days < 30) return days + ' 天前'
      const months = Math.floor(days / 30)
      if (months < 12) return months + ' 个月前'
      return Math.floor(days / 365) + ' 年前'
    }

    function fmtAbsolute(ms) {
      if (!ms) return ''
      const d = new Date(ms)
      const p = (x) => String(x).padStart(2, '0')
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
    }

    function shortId(id) {
      return String(id || '').replace(/^session-/, '').slice(0, 8)
    }

    function titleOf(session) {
      return session.title || ('无标题对话 ' + shortId(session.id))
    }

    function workspaceName(ws) {
      if (!ws) return ''
      if (ws.title === 'default-workspace') return '默认工作区'
      return ws.title || ws.id
    }

    function summarize(result) {
      if (!result) return '操作完成'
      if (result.ok === false) return '失败：' + (result.error || '')
      const parts = []
      if (result.renamed) parts.push('已重命名为「' + (result.title || '') + '」')
      const removed = Array.isArray(result.removed) ? result.removed.length : 0
      const cleaned = Array.isArray(result.cleaned) ? result.cleaned.length : 0
      const skipped = Array.isArray(result.skipped) ? result.skipped.length : 0
      const errors = Array.isArray(result.errors) ? result.errors.length : 0
      if (removed) parts.push('已删除 ' + removed + ' 条对话')
      if (cleaned) parts.push('已清理 ' + cleaned + ' 条失效引用')
      if (skipped) parts.push('跳过 ' + skipped + ' 条（运行中/内存中）')
      if (errors) parts.push(errors + ' 条出错')
      if (result.sessions && typeof result.sessions === 'object') {
        const inner = summarize(result.sessions)
        if (inner) parts.push('对话：' + inner)
      }
      if (result.deleted) parts.push('工作区已删除')
      return parts.join('，') || '完成'
    }

    function signatureOf(data) {
      if (!data) return ''
      const sessions = (data.sessions || []).map(s => (s.live ? Object.assign({}, s, { mtime: 0, size: 0 }) : s))
      return JSON.stringify({ workspaces: data.workspaces, archivedSessionIds: data.archivedSessionIds, sessions })
    }

    function Panel({ onClose, refreshSessions }) {
      const [data, setData] = useState(null)
      const [loadError, setLoadError] = useState('')
      const [actionError, setActionError] = useState('')
      const [busy, setBusy] = useState('')
      const [note, setNote] = useState('')
      const [nav, setNav] = useState('all') // 'all' | 'cleanup' | 'archived' | 'subagents' | 'orphan_sub' | 'unassigned' | 'ws:<id>'
      const [query, setQuery] = useState('')
      const [sortBy, setSortBy] = useState('time') // 'time' | 'size'
      const [subOpen, setSubOpen] = useState({})
      const [selected, setSelected] = useState({})
      const [modal, setModal] = useState(null)

      const inFlight = React.useRef(false)
      const queuedReload = React.useRef(false)
      const lastSig = React.useRef('')
      const shellRef = React.useRef(null)
      const modalRef = React.useRef(null)
      const modalInputRef = React.useRef(null)

      const load = useCallback(async () => {
        if (inFlight.current) { queuedReload.current = true; return }
        inFlight.current = true
        try {
          do {
            queuedReload.current = false
            try {
              const next = await call({ op: 'list' })
              const sig = signatureOf(next)
              if (sig !== lastSig.current) {
                lastSig.current = sig
                setData(next)
              }
              setLoadError('')
            } catch (e) {
              setLoadError(String((e && e.message) || e))
            }
          } while (queuedReload.current)
        } finally {
          inFlight.current = false
        }
      }, [])

      useEffect(() => { void load() }, [load])
      useEffect(() => { modalRef.current = modal }, [modal])

      useEffect(() => {
        if (modal && modal.kind === 'rename' && modalInputRef.current) {
          try { modalInputRef.current.focus(); modalInputRef.current.select() } catch {}
        }
      }, [modal && modal.kind, modal && modal.id])

      useEffect(() => {
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          if (modalRef.current) { event.stopPropagation(); setModal(null); return }
          if (query.trim() !== '') { event.stopPropagation(); setQuery(''); return }
          event.stopPropagation()
          onClose()
        }
        window.addEventListener('keydown', onKey, true)
        return () => window.removeEventListener('keydown', onKey, true)
      }, [onClose, query])

      useEffect(() => {
        const timer = setInterval(() => {
          if (document.hidden || busy) return
          void load()
        }, 15000)
        return () => clearInterval(timer)
      }, [load, busy])

      const runAction = useCallback(async (key, payload) => {
        setBusy(key)
        setNote('')
        setActionError('')
        try {
          const result = await call(payload)
          setNote(summarize(result))
          setSelected({})
          await load()
          try { refreshSessions && refreshSessions() } catch {}
        } catch (e) {
          setActionError('操作失败：' + String((e && e.message) || e))
          try { await load() } catch {}
        } finally {
          setBusy('')
        }
      }, [load, refreshSessions])

      const workspaces = (data && data.workspaces) || []
      const wsMap = useMemo(() => {
        const m = new Map()
        workspaces.forEach((w, idx) => m.set(w.id, { ws: w, color: WS_COLORS[idx % WS_COLORS.length] }))
        return m
      }, [workspaces])

      const sessions = useMemo(() => {
        const raw = (data && data.sessions) || []
        const allIds = new Set(raw.map(s => s.id))
        return raw.map(s => {
          const isOrphanSubagent = !!(s.isSubagent && (!s.parentSession || !allIds.has(s.parentSession)))
          const isEmpty = !s.isSubagent && !s.title && !s.lastTurnKind && (s.size || 0) < 1024 && !s.live
          const isFork = !s.isSubagent && !!s.parentSession
          const isCleanupTarget = !!(s.invalid || isEmpty || isOrphanSubagent)
          return Object.assign({}, s, { isOrphanSubagent, isEmpty, isFork, isCleanupTarget })
        })
      }, [data])

      // 仅真实子代理 (isSubagent) 挂到父会话下
      const subagentsByParent = useMemo(() => {
        const byId = new Map(sessions.map(s => [s.id, s]))
        const map = new Map()
        for (const s of sessions) {
          if (s.isSubagent && s.parentSession && byId.has(s.parentSession)) {
            const list = map.get(s.parentSession) || []
            list.push(s)
            map.set(s.parentSession, list)
          }
        }
        return map
      }, [sessions])

      const collectDescendants = useCallback((rootId) => {
        const out = []
        const seen = new Set([rootId])
        const stack = [...(subagentsByParent.get(rootId) || [])]
        while (stack.length > 0) {
          const cur = stack.shift()
          if (!cur || seen.has(cur.id)) continue
          seen.add(cur.id)
          out.push(cur)
          const kids = subagentsByParent.get(cur.id)
          if (kids && kids.length) stack.push(...kids)
        }
        return out
      }, [subagentsByParent])

      const stats = useMemo(() => {
        const totalSize = sessions.reduce((a, s) => a + (s.size || 0), 0)
        const cleanup = sessions.filter(s => s.isCleanupTarget)
        const archived = sessions.filter(s => s.archived)
        const subagents = sessions.filter(s => s.isSubagent)
        const orphanSubs = sessions.filter(s => s.isOrphanSubagent)
        const unassigned = sessions.filter(s => !s.isSubagent && !s.archived && (!s.workspaceId || !wsMap.has(s.workspaceId)))
        const wsCounts = new Map()
        const wsSizes = new Map()
        for (const ws of workspaces) { wsCounts.set(ws.id, 0); wsSizes.set(ws.id, 0) }
        for (const s of sessions) {
          if (!s.isSubagent && s.workspaceId && wsMap.has(s.workspaceId)) {
            wsCounts.set(s.workspaceId, wsCounts.get(s.workspaceId) + 1)
            const subSz = collectDescendants(s.id).reduce((a, c) => a + (c.size || 0), 0)
            wsSizes.set(s.workspaceId, wsSizes.get(s.workspaceId) + (s.size || 0) + subSz)
          }
        }
        return {
          total: sessions.length,
          mainCount: sessions.filter(s => !s.isSubagent).length,
          totalSize,
          cleanup,
          cleanupDeletable: cleanup.filter(s => !s.live),
          archived,
          archivedRefs: data && Array.isArray(data.archivedSessionIds) ? data.archivedSessionIds.length : 0,
          subagents,
          orphanSubs,
          unassigned,
          wsCounts,
          wsSizes,
        }
      }, [sessions, workspaces, wsMap, data, collectDescendants])

      // 当前右侧视图要展示的会话列表
      const visibleItems = useMemo(() => {
        const q = query.trim().toLowerCase()
        const matchQ = (s) => {
          if (!q) return true
          const hay = [s.title || '', s.id || '', s.errorCode || '', s.parentSession || ''].join(' ').toLowerCase()
          return hay.includes(q)
        }

        let base = []
        let flatMode = false // 为 true 时直接平铺显示子代理（比如查看「子代理」「待清理」「孤儿子代理」视图）

        if (nav === 'all') {
          // 全部主会话（子代理折叠在各自父会话下）
          base = sessions.filter(s => !s.isSubagent)
        } else if (nav === 'cleanup') {
          base = stats.cleanup
          flatMode = true
        } else if (nav === 'archived') {
          base = stats.archived
        } else if (nav === 'subagents') {
          base = stats.subagents
          flatMode = true
        } else if (nav === 'orphan_sub') {
          base = stats.orphanSubs
          flatMode = true
        } else if (nav === 'unassigned') {
          base = stats.unassigned
        } else if (nav.startsWith('ws:')) {
          const wid = nav.slice(3)
          base = sessions.filter(s => !s.isSubagent && s.workspaceId === wid)
        }

        const filtered = base.filter(s => {
          if (matchQ(s)) return true
          if (!flatMode) {
            return collectDescendants(s.id).some(matchQ)
          }
          return false
        })

        const sorted = [...filtered].sort((a, b) => {
          if (sortBy === 'size') return (b.size || 0) - (a.size || 0)
          return (b.mtime || 0) - (a.mtime || 0)
        })
        return { list: sorted, flatMode }
      }, [nav, sessions, stats, query, sortBy, collectDescendants])

      // 当前视图标题 & 副标题
      const viewMeta = useMemo(() => {
        if (nav === 'all') return { title: '全部主会话', sub: stats.mainCount + ' 条主对话 · ' + stats.subagents.length + ' 条子代理 · 总占用 ' + fmtSize(stats.totalSize), ws: null }
        if (nav === 'cleanup') return { title: '待清理无效对话', sub: '包含报错失败、无标题空壳对话以及原父会话已删除的孤儿子代理', ws: null }
        if (nav === 'archived') return { title: '已归档对话', sub: '已归档但仍占用本地磁盘空间的会话日志', ws: null }
        if (nav === 'subagents') return { title: '全部子代理会话', sub: '共 ' + stats.subagents.length + ' 条子代理（其中 ' + stats.orphanSubs.length + ' 条原父会话已删）', ws: null }
        if (nav === 'orphan_sub') return { title: '孤儿子代理', sub: '原父会话已从磁盘删除的残留子代理，可安全一键清空', ws: null }
        if (nav === 'unassigned') return { title: '无所属工作区', sub: '未绑定左侧任何工作区的未归档对话（已归档会话请到「已归档」查看）', ws: null }
        if (nav.startsWith('ws:')) {
          const entry = wsMap.get(nav.slice(3))
          if (entry) return { title: workspaceName(entry.ws), sub: entry.ws.path || entry.ws.id, ws: entry.ws, color: entry.color }
        }
        return { title: '会话管理', sub: '', ws: null }
      }, [nav, stats, wsMap])

      // 多选状态
      const selectableIds = useMemo(() => visibleItems.list.filter(s => !s.live).map(s => s.id), [visibleItems])
      const selectedIds = useMemo(() => Object.keys(selected).filter(id => selected[id]), [selected])
      const allChecked = selectableIds.length > 0 && selectableIds.every(id => selected[id])
      const toggleSelectAll = () => {
        if (allChecked) setSelected({})
        else {
          const next = {}
          for (const id of selectableIds) next[id] = true
          setSelected(next)
        }
      }
      const toggleOne = (id) => setSelected(prev => Object.assign({}, prev, { [id]: !prev[id] }))

      const reasonTagText = (s) => {
        if (s.isOrphanSubagent) return '孤儿子代理'
        if (s.isEmpty) return '空对话'
        if (s.invalid) return '最后失败' + (s.errorCode ? ':' + s.errorCode : '')
        return ''
      }

      // 各类确认弹窗
      const askBatchDelete = useCallback((ids, customTitle, customDesc) => {
        const byId = new Map(sessions.map(s => [s.id, s]))
        const finalSet = new Set()
        for (const id of ids) {
          const s = byId.get(id)
          if (!s || s.live) continue
          finalSet.add(id)
          for (const sub of collectDescendants(id)) {
            if (!sub.live) finalSet.add(sub.id)
          }
        }
        const finalIds = [...finalSet]
        if (finalIds.length === 0) { setNote('没有可删除的离线对话。'); return }
        const totalSz = finalIds.reduce((a, id) => a + ((byId.get(id) && byId.get(id).size) || 0), 0)
        setModal({
          kind: 'confirm',
          title: customTitle || ('批量删除 ' + finalIds.length + ' 条对话'),
          description: customDesc || ('将永久删除 ' + finalIds.length + ' 条对话（释放 ' + fmtSize(totalSz) + '，包含所选主会话名下的关联子代理）。'),
          items: finalIds.map(id => {
            const s = byId.get(id)
            if (!s) return id
            const r = reasonTagText(s)
            return (s.isSubagent ? '↳ ' : '') + (r ? '[' + r + '] ' : '') + titleOf(s) + '  (' + fmtSize(s.size) + ')'
          }),
          foot: '会话日志与投影缓存会从磁盘彻底移除，无法恢复；项目目录不会被触碰。',
          okLabel: '永久删除 ' + finalIds.length + ' 条',
          actionKey: 'batch',
          payload: { op: 'deleteSessions', ids: finalIds },
        })
      }, [sessions, collectDescendants])

      const askCleanupInvalid = useCallback(() => {
        const targets = stats.cleanupDeletable
        if (targets.length === 0) { setNote('当前非常干净，没有待清理的无效对话、空对话或孤儿子代理。'); return }
        const nOrphan = targets.filter(s => s.isOrphanSubagent).length
        const nEmpty = targets.filter(s => s.isEmpty).length
        const nErr = targets.filter(s => s.invalid).length
        const breakdown = [
          nOrphan ? nOrphan + ' 条孤儿子代理' : '',
          nEmpty ? nEmpty + ' 条无标题空对话' : '',
          nErr ? nErr + ' 条报错失败对话' : '',
        ].filter(Boolean).join(' + ')
        askBatchDelete(targets.map(s => s.id), '一键清理无效对话', '将永久清理共 ' + targets.length + ' 条无效对话（' + breakdown + '）。')
      }, [stats, askBatchDelete])

      const askArchived = useCallback(() => {
        const targets = stats.archived.filter(s => !s.live)
        if (targets.length === 0 && stats.archivedRefs === 0) { setNote('没有已归档对话。'); return }
        if (targets.length === 0 && stats.archivedRefs > 0) {
          setModal({
            kind: 'confirm',
            title: '清理失效归档引用',
            description: '将清理 ' + stats.archivedRefs + ' 条失效的归档索引引用。',
            items: [],
            foot: '仅清理索引记录。',
            okLabel: '清理引用',
            actionKey: 'archived',
            payload: { op: 'deleteArchived' },
          })
          return
        }
        askBatchDelete(targets.map(s => s.id), '删除全部已归档对话', '将永久删除 ' + targets.length + ' 条已归档对话及其名下子代理。')
      }, [stats, askBatchDelete])

      const askWorkspaceDelete = useCallback((ws) => {
        const all = sessions.filter(s => s.workspaceId === ws.id && !s.isSubagent)
        const live = all.filter(s => s.live)
        const name = workspaceName(ws)
        setModal({
          kind: 'confirm',
          title: '删除工作区「' + name + '」',
          description: '移除工作区注册记录并删除其下 ' + (all.length - live.length) + ' 条对话日志。磁盘上的项目代码目录本身不会被删除。',
          items: all.map(titleOf),
          foot: '此操作不可恢复。',
          okLabel: '确认删除工作区',
          actionKey: 'ws:' + ws.id,
          payload: { op: 'deleteWorkspace', id: ws.id, withSessions: true },
        })
      }, [sessions])

      const askRename = useCallback((target, id, curTitle, label) => {
        setModal({
          kind: 'rename',
          target,
          id,
          title: target === 'workspace' ? '重命名工作区' : '重命名会话',
          description: '当前名称：' + label,
          value: curTitle || '',
          actionKey: 'rn:' + target + ':' + id,
        })
      }, [])

      const saveRename = () => {
        if (!modal || modal.kind !== 'rename') return
        const value = String(modal.value || '').trim()
        if (!value) return
        const payload = modal.target === 'workspace'
          ? { op: 'renameWorkspace', id: modal.id, title: value }
          : { op: 'renameSession', id: modal.id, title: value }
        const dlg = modal
        setModal(null)
        void runAction(dlg.actionKey, payload)
      }

      const renderRow = (s, depth, allowNest) => {
        const kids = allowNest ? (subagentsByParent.get(s.id) || []) : []
        const isOpen = !!subOpen[s.id]
        const checked = !!selected[s.id]
        const wsEntry = s.workspaceId ? wsMap.get(s.workspaceId) : null

        const pills = []
        if (s.running) pills.push({ k: 'run', t: '运行中', c: 'dsm-pill-green' })
        if (s.isOrphanSubagent) pills.push({ k: 'osub', t: '孤儿子代理', c: 'dsm-pill-amber' })
        else if (s.isSubagent) pills.push({ k: 'sub', t: '子代理', c: 'dsm-pill-blue' })
        if (s.isEmpty) pills.push({ k: 'emp', t: '空对话', c: 'dsm-pill-red' })
        if (s.isFork) pills.push({ k: 'frk', t: '分支', c: 'dsm-pill-purple', tip: '分支自 ' + shortId(s.parentSession) })
        if (s.pinned) pills.push({ k: 'pin', t: '已固定', c: 'dsm-pill-amber' })
        if (s.archived) pills.push({ k: 'arc', t: '已归档', c: 'dsm-pill-muted' })
        if (s.invalid) pills.push({ k: 'err', t: '失败' + (s.errorCode ? ':' + s.errorCode : ''), c: 'dsm-pill-red' })

        return h('div', { key: s.id, className: 'dsm-item-wrap' },
          h('div', { className: 'dsm-item' + (checked ? ' selected' : '') },
            h('input', {
              type: 'checkbox',
              className: 'dsm-cb',
              checked,
              disabled: !!s.live,
              'aria-label': '选择 ' + titleOf(s),
              onChange: () => toggleOne(s.id),
            }),
            h('div', { className: 'dsm-item-body' },
              h('div', { className: 'dsm-item-top' },
                h('h3', {
                  className: 'dsm-item-title' + (!s.title ? ' dsm-item-title-empty' : ''),
                  title: titleOf(s) + '\nID: ' + s.id + (s.parentSession ? '\n来源: ' + s.parentSession : '') + '\n双击可改名',
                  onDoubleClick: () => askRename('session', s.id, s.title, titleOf(s)),
                }, titleOf(s)),
                kids.length > 0
                  ? h('button', {
                      type: 'button',
                      className: 'dsm-sub-toggle',
                      onClick: () => setSubOpen(prev => Object.assign({}, prev, { [s.id]: !isOpen })),
                      title: '点击展开或折叠名下子代理会话',
                    }, isOpen ? ICONS.chevronD() : ICONS.chevronR(), kids.length + ' 个子代理')
                  : null,
                pills.map(p => h('span', { key: p.k, className: 'dsm-pill ' + p.c, title: p.tip || '' }, p.t)),
              ),
              h('div', { className: 'dsm-item-meta' },
                wsEntry && !nav.startsWith('ws:')
                  ? h('span', { className: 'dsm-meta-ws' },
                      h('span', { className: 'dsm-nav-dot', style: { background: wsEntry.color, color: wsEntry.color } }),
                      workspaceName(wsEntry.ws))
                  : null,
                wsEntry && !nav.startsWith('ws:') ? h('span', { className: 'dsm-dot-sep' }, '·') : null,
                h('span', { title: fmtAbsolute(s.mtime) }, fmtRelative(s.mtime)),
                h('span', { className: 'dsm-dot-sep' }, '·'),
                h('span', null, fmtSize(s.size)),
                h('span', { className: 'dsm-dot-sep' }, '·'),
                h('span', { className: 'dsm-meta-id', title: s.id }, '#' + shortId(s.id)),
                s.isOrphanSubagent && s.parentSession
                  ? [h('span', { key: 's', className: 'dsm-dot-sep' }, '·'), h('span', { key: 'p' }, '原父会话 #' + shortId(s.parentSession) + ' 已删')]
                  : null,
              ),
            ),
            h('div', { className: 'dsm-item-actions' },
              h('button', {
                type: 'button',
                className: 'dsm-act-btn',
                title: '重命名会话',
                disabled: !!busy,
                onClick: () => askRename('session', s.id, s.title, titleOf(s)),
              }, ICONS.pencil()),
              h('button', {
                type: 'button',
                className: 'dsm-act-btn dsm-act-btn-del',
                title: s.live ? '会话在内存中，重启 DSH 后可删' : (kids.length > 0 ? '删除会话及名下 ' + kids.length + ' 条子代理' : '永久删除会话'),
                disabled: !!busy || !!s.live,
                onClick: () => askBatchDelete([s.id], '删除会话', kids.length > 0 ? '将永久删除「' + titleOf(s) + '」及其下 ' + kids.length + ' 条子代理会话。' : '确认永久删除「' + titleOf(s) + '」？'),
              }, ICONS.trash()),
            ),
          ),
          kids.length > 0 && isOpen
            ? h('div', { className: 'dsm-sub-tree' }, kids.map(c => renderRow(c, depth + 1, true)))
            : null,
        )
      }

      const selectedSize = useMemo(() => {
        const byId = new Map(sessions.map(s => [s.id, s]))
        return selectedIds.reduce((a, id) => a + ((byId.get(id) && byId.get(id).size) || 0), 0)
      }, [selectedIds, sessions])

      const switchNav = (next) => { setNav(next); setSelected({}) }

      return h('div', {
        className: 'dsm-overlay',
        onMouseDown: (e) => { if (e.target === e.currentTarget) onClose() },
      },
        h('div', {
          ref: shellRef,
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': '会话管理',
          tabIndex: -1,
          className: 'dsm-shell',
        },
          // ==================== 左侧栏 ====================
          h('aside', { className: 'dsm-sidebar' },
            h('div', { className: 'dsm-brand' },
              h('div', { className: 'dsm-brand-mark' }, ICONS.layers()),
              h('div', { className: 'dsm-brand-text' },
                h('h1', { className: 'dsm-brand-title' }, '会话管理'),
                h('div', { className: 'dsm-brand-sub' },
                  data ? (stats.total + ' 条对话 · ' + fmtSize(stats.totalSize)) : '加载中…'),
              ),
            ),
            // 存储占用彩色进度分布条
            data && stats.totalSize > 0 ? h('div', { className: 'dsm-meter-box', title: '各工作区磁盘占用分布' },
              h('div', { className: 'dsm-meter-bar' },
                workspaces.map((ws, idx) => {
                  const sz = stats.wsSizes.get(ws.id) || 0
                  if (!sz) return null
                  return h('div', {
                    key: ws.id,
                    className: 'dsm-meter-seg',
                    style: { width: Math.max(2, (sz / stats.totalSize) * 100) + '%', background: WS_COLORS[idx % WS_COLORS.length] },
                    title: workspaceName(ws) + '：' + fmtSize(sz),
                  })
                }),
              ),
            ) : null,

            h('div', { className: 'dsm-nav-scroll' },
              // 智能视图
              h('div', null,
                h('div', { className: 'dsm-nav-sec-title' }, '智能视图'),
                h('div', { className: 'dsm-nav-list' },
                  h('button', { type: 'button', className: 'dsm-nav-item' + (nav === 'all' ? ' active' : ''), onClick: () => switchNav('all') },
                    ICONS.inbox(), h('span', { className: 'dsm-nav-label' }, '全部主会话'),
                    h('span', { className: 'dsm-nav-cnt' }, String(stats.mainCount))),
                  h('button', { type: 'button', className: 'dsm-nav-item' + (nav === 'cleanup' ? ' active' : ''), onClick: () => switchNav('cleanup') },
                    ICONS.sparkles(), h('span', { className: 'dsm-nav-label' }, '待清理无效'),
                    h('span', { className: 'dsm-nav-cnt' + (stats.cleanup.length > 0 ? ' dsm-nav-cnt-warn' : '') }, String(stats.cleanup.length))),
                  h('button', { type: 'button', className: 'dsm-nav-item' + (nav === 'archived' ? ' active' : ''), onClick: () => switchNav('archived') },
                    ICONS.archive(), h('span', { className: 'dsm-nav-label' }, '已归档'),
                    h('span', { className: 'dsm-nav-cnt' }, String(stats.archived.length))),
                  h('button', { type: 'button', className: 'dsm-nav-item' + (nav === 'subagents' ? ' active' : ''), onClick: () => switchNav('subagents') },
                    ICONS.cpu(), h('span', { className: 'dsm-nav-label' }, '全部子代理'),
                    h('span', { className: 'dsm-nav-cnt' }, String(stats.subagents.length))),
                ),
              ),

              // 工作区列表
              h('div', null,
                h('div', { className: 'dsm-nav-sec-title' },
                  h('span', null, '工作区'),
                  h('span', null, String(workspaces.length)),
                ),
                h('div', { className: 'dsm-nav-list' },
                  workspaces.map((ws, idx) => {
                    const key = 'ws:' + ws.id
                    const color = WS_COLORS[idx % WS_COLORS.length]
                    const cnt = stats.wsCounts.get(ws.id) || 0
                    return h('button', {
                      key: ws.id,
                      type: 'button',
                      className: 'dsm-nav-item' + (nav === key ? ' active' : ''),
                      title: workspaceName(ws) + '\n' + (ws.path || '') + '\n占用：' + fmtSize(stats.wsSizes.get(ws.id) || 0),
                      onClick: () => switchNav(key),
                    },
                      h('span', { className: 'dsm-nav-dot', style: { background: color, color } }),
                      h('span', { className: 'dsm-nav-label' }, workspaceName(ws)),
                      h('span', { className: 'dsm-nav-cnt' }, String(cnt)),
                    )
                  }),
                ),
              ),

              // 异常/残留分组
              (stats.orphanSubs.length > 0 || stats.unassigned.length > 0) ? h('div', null,
                h('div', { className: 'dsm-nav-sec-title' }, '残留与未归类'),
                h('div', { className: 'dsm-nav-list' },
                  stats.orphanSubs.length > 0 ? h('button', {
                    type: 'button',
                    className: 'dsm-nav-item' + (nav === 'orphan_sub' ? ' active' : ''),
                    onClick: () => switchNav('orphan_sub'),
                  },
                    ICONS.alert(), h('span', { className: 'dsm-nav-label' }, '孤儿子代理'),
                    h('span', { className: 'dsm-nav-cnt dsm-nav-cnt-amber' }, String(stats.orphanSubs.length))) : null,
                  stats.unassigned.length > 0 ? h('button', {
                    type: 'button',
                    className: 'dsm-nav-item' + (nav === 'unassigned' ? ' active' : ''),
                    onClick: () => switchNav('unassigned'),
                  },
                    ICONS.folder(), h('span', { className: 'dsm-nav-label' }, '无所属工作区'),
                    h('span', { className: 'dsm-nav-cnt' }, String(stats.unassigned.length))) : null,
                ),
              ) : null,
            ),

            h('div', { className: 'dsm-side-foot' },
              '删父会话自动连带清理子代理；删除工作区不触碰项目目录。'),
          ),

          // ==================== 右侧主面板 ====================
          h('main', { className: 'dsm-main' },
            h('div', { className: 'dsm-main-head' },
              h('div', { className: 'dsm-view-info' },
                h('div', { className: 'dsm-view-title-row' },
                  viewMeta.color ? h('span', { className: 'dsm-nav-dot', style: { background: viewMeta.color, color: viewMeta.color, width: 10, height: 10 } }) : null,
                  h('h2', { className: 'dsm-view-title' }, viewMeta.title),
                ),
                viewMeta.sub ? h('div', { className: 'dsm-view-meta', title: viewMeta.sub }, viewMeta.sub) : null,
              ),
              h('div', { className: 'dsm-head-btns' },
                // 按当前视图给出最顺手的上下文主操作
                viewMeta.ws ? [
                  h('button', {
                    key: 'rn', type: 'button', className: 'dsm-btn', disabled: !!busy,
                    onClick: () => askRename('workspace', viewMeta.ws.id, workspaceName(viewMeta.ws), workspaceName(viewMeta.ws)),
                  }, ICONS.pencil(), '重命名'),
                  h('button', {
                    key: 'del', type: 'button', className: 'dsm-btn dsm-btn-danger', disabled: !!busy,
                    onClick: () => askWorkspaceDelete(viewMeta.ws),
                  }, ICONS.trash(), '删除工作区'),
                ] : null,
                (nav === 'all' || nav === 'cleanup') && stats.cleanupDeletable.length > 0
                  ? h('button', {
                      type: 'button', className: 'dsm-btn dsm-btn-danger', disabled: !!busy,
                      onClick: askCleanupInvalid,
                      title: '一键清理报错失败、无标题空壳对话与孤儿子代理',
                    }, ICONS.sparkles(), '一键清理无效 (' + stats.cleanupDeletable.length + ')')
                  : null,
                nav === 'archived' && (stats.archived.length > 0 || stats.archivedRefs > 0)
                  ? h('button', {
                      type: 'button', className: 'dsm-btn dsm-btn-danger', disabled: !!busy,
                      onClick: askArchived,
                    }, ICONS.trash(), '清空已归档 (' + stats.archivedRefs + ')')
                  : null,
                (nav === 'orphan_sub' || nav === 'unassigned') && selectableIds.length > 0
                  ? h('button', {
                      type: 'button', className: 'dsm-btn dsm-btn-danger', disabled: !!busy,
                      onClick: () => askBatchDelete(selectableIds, '一键清空「' + viewMeta.title + '」', '将永久删除当前分类下的 ' + selectableIds.length + ' 条离线对话。'),
                    }, ICONS.trash(), '一键清空 (' + selectableIds.length + ')')
                  : null,
                h('button', { type: 'button', className: 'dsm-btn dsm-btn-icon', title: '刷新列表', disabled: !!busy, onClick: () => void load() }, ICONS.refresh()),
                h('button', { type: 'button', className: 'dsm-btn dsm-btn-icon', title: '关闭 (Esc)', onClick: onClose }, ICONS.close()),
              ),
            ),

            // 搜索 & 排序 & 全选栏
            h('div', { className: 'dsm-controls' },
              h('label', { className: 'dsm-check-all' },
                h('input', { type: 'checkbox', checked: allChecked, disabled: selectableIds.length === 0, onChange: toggleSelectAll, style: { accentColor: '#2563eb' } }),
                '全选',
              ),
              h('div', { className: 'dsm-search-box' },
                h('span', { className: 'dsm-search-ico' }, ICONS.search()),
                h('input', {
                  className: 'dsm-search',
                  type: 'search',
                  placeholder: '搜索标题、会话 ID 或父会话 ID…',
                  value: query,
                  onChange: (e) => setQuery(e.target.value),
                }),
              ),
              h('button', {
                type: 'button',
                className: 'dsm-btn',
                title: '切换排序方式',
                onClick: () => setSortBy(s => (s === 'time' ? 'size' : 'time')),
              }, ICONS.sort(), sortBy === 'time' ? '按时间' : '按体积'),
            ),

            note ? h('div', { className: 'dsm-banner' },
              h('span', null, note),
              h('button', { type: 'button', className: 'dsm-btn dsm-btn-ghost', onClick: () => setNote('') }, '关闭'),
            ) : null,
            loadError ? h('div', { className: 'dsm-banner dsm-banner-err' }, '读取失败：' + loadError) : null,
            actionError ? h('div', { className: 'dsm-banner dsm-banner-err' }, actionError) : null,

            // 会话列表主体
            h('div', { className: 'dsm-list-scroll' },
              !data && !loadError
                ? h('div', { className: 'dsm-empty-state' }, '正在扫描会话…')
                : visibleItems.list.length === 0
                  ? h('div', { className: 'dsm-empty-state' },
                      h('div', { className: 'dsm-empty-ico' }, ICONS.sparkles()),
                      h('div', { style: { fontWeight: 600 } }, query.trim() ? '没有找到匹配的会话' : '这里非常干净，暂无会话'),
                    )
                  : visibleItems.list.map(s => renderRow(s, 0, !visibleItems.flatMode)),
            ),

            // 底部多选浮动操作条
            selectedIds.length > 0 ? h('div', { className: 'dsm-bulk-bar' },
              h('span', null, '已选 ' + selectedIds.length + ' 项 · ' + fmtSize(selectedSize)),
              h('button', { type: 'button', className: 'dsm-btn', onClick: () => setSelected({}) }, '取消'),
              h('button', {
                type: 'button',
                className: 'dsm-btn dsm-btn-danger-solid',
                disabled: !!busy,
                onClick: () => askBatchDelete(selectedIds),
              }, ICONS.trash(), '批量删除'),
            ) : null,
          ),

          // 确认与改名弹窗
          modal ? h('div', {
            className: 'dsm-modal-scrim',
            onMouseDown: (e) => { if (e.target === e.currentTarget) setModal(null) },
          },
            modal.kind === 'rename'
              ? h('div', { className: 'dsm-modal', role: 'dialog', 'aria-modal': 'true' },
                  h('div', { className: 'dsm-modal-title' }, modal.title),
                  h('p', { className: 'dsm-modal-desc' }, modal.description),
                  h('input', {
                    ref: modalInputRef,
                    className: 'dsm-input',
                    type: 'text',
                    value: modal.value,
                    maxLength: 200,
                    onChange: (e) => setModal(prev => (prev ? Object.assign({}, prev, { value: e.target.value }) : prev)),
                    onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); saveRename() } },
                  }),
                  h('div', { className: 'dsm-modal-actions' },
                    h('button', { type: 'button', className: 'dsm-btn', onClick: () => setModal(null) }, '取消'),
                    h('button', { type: 'button', className: 'dsm-btn dsm-btn-primary', disabled: !!busy || !String(modal.value || '').trim(), onClick: saveRename }, '保存'),
                  ),
                )
              : h('div', { className: 'dsm-modal', role: 'alertdialog', 'aria-modal': 'true' },
                  h('div', { className: 'dsm-modal-title' }, modal.title),
                  h('p', { className: 'dsm-modal-desc' }, modal.description),
                  modal.items && modal.items.length > 0
                    ? h('ul', { className: 'dsm-modal-list' }, modal.items.map((t, i) => h('li', { key: i, title: t }, t)))
                    : null,
                  modal.foot ? h('div', { className: 'dsm-modal-foot' }, modal.foot) : null,
                  h('div', { className: 'dsm-modal-actions' },
                    h('button', { type: 'button', className: 'dsm-btn', onClick: () => setModal(null) }, '取消'),
                    h('button', {
                      type: 'button', className: 'dsm-btn dsm-btn-danger-solid', disabled: !!busy,
                      onClick: () => { const d = modal; setModal(null); void runAction(d.actionKey, d.payload) },
                    }, modal.okLabel || '确认删除'),
                  ),
                ),
          ) : null,
        ),
      )
    }

    const OPEN_EVENT = 'dsh-session-manager:open'
    function requestOpen() {
      try { window.dispatchEvent(new Event(OPEN_EVENT)) } catch {}
    }

    function HeaderButton() {
      return h('button', {
        type: 'button',
        onClick: requestOpen,
        title: '管理 DSH 工作区与会话（批量删除 / 清理无效对话 / 改名）',
        className: 'dsm-trigger',
      }, '会话管理')
    }

    function OverlayHost({ refreshSessions }) {
      const [open, setOpen] = useState(false)
      useEffect(() => {
        const handler = () => setOpen(true)
        window.addEventListener(OPEN_EVENT, handler)
        return () => window.removeEventListener(OPEN_EVENT, handler)
      }, [])
      return h(React.Fragment, null,
        h('style', { key: 'dsm-style' }, CSS),
        open ? h(Panel, { onClose: () => setOpen(false), refreshSessions }) : null,
      )
    }

    return {
      inject: ['slots', 'sessions'],
      apply(ctx) {
        const refreshSessions = () => {
          try {
            const service = ctx.get('sessions')
            if (service && typeof service.refresh === 'function') {
              const r = service.refresh()
              if (r && typeof r.catch === 'function') r.catch(() => {})
            }
          } catch {}
        }
        const Overlay = () => h(OverlayHost, { refreshSessions })
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'dsh-session-manager',
          order: 60,
        }, Overlay))
        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'session-manager',
          order: 500,
        }, HeaderButton))
      },
    }
  },
})
