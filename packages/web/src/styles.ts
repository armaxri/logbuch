export const STYLES = /* css */ `
:host{
  --lb-colmix:100%; --lb-tag-l:72%; --lb-tag-b:40%;
  --lb-bg:var(--logbuch-bg,#0e1116); --lb-panel:var(--logbuch-panel,#151a21); --lb-panel2:var(--logbuch-panel2,#1b212a);
  --lb-line:var(--logbuch-line,#262e3a); --lb-line2:var(--logbuch-line2,#323c4b);
  --lb-fg:var(--logbuch-fg,#d6dde8); --lb-muted:var(--logbuch-muted,#8592a6); --lb-dim:var(--logbuch-dim,#5b6678);
  --lb-accent:var(--logbuch-accent,#6aa7ff); --lb-accent2:var(--logbuch-accent-strong,#2f6fd6);
  --lb-sel:var(--logbuch-selection,#1d3352); --lb-hl:var(--logbuch-highlight,#f5d90a); --lb-unparsed:var(--logbuch-unparsed,#a99cf0);
  --lb-hover:var(--logbuch-hover,#151b24); --lb-rowline:var(--logbuch-row-line,#161b22);
  --lb-ok:var(--logbuch-ok,#9bd1a8); --lb-anchor:var(--logbuch-anchor,#dfe7f5); --lb-anchor-fg:var(--logbuch-anchor-fg,#0b0e12);
  --lb-mono:var(--logbuch-font-mono,'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace);
  --lb-ui:var(--logbuch-font-ui,system-ui,-apple-system,'Segoe UI',sans-serif);
  display:block; position:relative; height:100%; min-height:240px; background:var(--lb-bg); color:var(--lb-fg);
  font:13px var(--lb-ui); contain:strict;
}
:host([data-mode=light]){
  --lb-bg:var(--logbuch-bg,#ffffff); --lb-panel:var(--logbuch-panel,#f6f8fa); --lb-panel2:var(--logbuch-panel2,#eef1f5);
  --lb-line:var(--logbuch-line,#e1e5ea); --lb-line2:var(--logbuch-line2,#cfd6de);
  --lb-fg:var(--logbuch-fg,#1f2630); --lb-muted:var(--logbuch-muted,#5d6b7c); --lb-dim:var(--logbuch-dim,#8a96a5);
  --lb-accent:var(--logbuch-accent,#1f6feb); --lb-accent2:var(--logbuch-accent-strong,#1f6feb);
  --lb-sel:var(--logbuch-selection,#dbe9ff); --lb-hl:var(--logbuch-highlight,#ffe066); --lb-unparsed:var(--logbuch-unparsed,#6e56cf);
  --lb-hover:var(--logbuch-hover,#f1f5fb); --lb-rowline:var(--logbuch-row-line,#f0f2f5);
  --lb-ok:var(--logbuch-ok,#1a7f37); --lb-anchor:var(--logbuch-anchor,#33405a); --lb-anchor-fg:var(--logbuch-anchor-fg,#ffffff);
  --lb-colmix:58%; --lb-tag-l:34%; --lb-tag-b:70%;
}

*{box-sizing:border-box}
button,input,select{font:inherit;color:inherit}
select{background:var(--lb-panel2);border:1px solid var(--lb-line2);border-radius:6px;padding:0 6px;font-size:12px;height:24px}
.dialog select,.form select{background:var(--lb-bg);height:auto}
.root{display:flex;height:100%;position:relative}
aside{width:var(--side-w,290px);flex:none;border-right:1px solid var(--lb-line);background:var(--lb-panel);overflow:auto;padding:10px}
.side-wrap{position:relative;flex:none;display:flex}
.side-rz{position:absolute;top:0;right:-4px;bottom:0;width:8px;cursor:col-resize;z-index:4}
.root.side-hidden .side-wrap{display:none}
.narrow .side-wrap{position:absolute;z-index:5;top:0;bottom:0;left:0;box-shadow:4px 0 24px #000a;display:none}
.narrow.side-open .side-wrap{display:flex}
.narrow .side-rz{display:none}
.side-btn.on{background:var(--lb-panel2)}
.dock-open{border:0;background:transparent;color:var(--lb-accent);cursor:pointer;font-size:11px;padding:0}
.chk{display:flex;align-items:center;gap:8px;padding:5px 8px;border:1px solid var(--lb-line2);border-radius:6px;margin-bottom:12px;cursor:pointer;user-select:none}
.facet{margin-bottom:14px}
.facet h4{margin:0 0 6px;font-size:13px;font-weight:700;display:flex;gap:6px;align-items:center}
.facet h4 .n{color:var(--lb-muted);font-weight:500}
.ctl{display:flex;gap:4px;margin-bottom:5px}
.ctl input{flex:1;min-width:0;height:24px;background:var(--lb-bg);border:1px solid var(--lb-line2);border-radius:6px;padding:0 7px;font-size:12px}
.seg{display:inline-flex;border:1px solid var(--lb-line2);border-radius:5px;overflow:hidden;flex:none}
.seg button{border:0;background:var(--lb-panel2);height:22px;padding:0 7px;font-size:12px;cursor:pointer}
.seg button+button{border-left:1px solid var(--lb-line2)}
.seg button.on{background:var(--lb-accent2);color:#fff}
/* rows are 24 px high and the list shows whole rows (7 + padding and border) */
ul{list-style:none;margin:0;padding:3px;border:1px solid var(--lb-line2);border-radius:6px;max-height:calc(7 * 24px + 8px);overflow:auto}
li{display:flex;align-items:center;gap:7px;height:24px;padding:0 4px;border-radius:4px;cursor:pointer;user-select:none}
li:hover{background:var(--lb-panel2)}
li .lbl{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--lb-mono);font-size:12px}
li .c{color:var(--lb-muted);font-variant-numeric:tabular-nums;font-size:12px}
li.zero .lbl,li.zero .c{opacity:.4}
li input{margin:0;accent-color:var(--lb-accent)}
li.more{color:var(--lb-muted);cursor:default;font-size:11px}
.fmts{border:1px solid var(--lb-line2);border-radius:6px;padding:3px}
.fmt{display:flex;align-items:center;gap:6px;padding:3px 4px}
.fmt .p{color:var(--lb-dim);font-family:var(--lb-mono);font-size:11px;width:16px;text-align:right}
.fmt .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px}
.fmt .nm i{color:var(--lb-accent);font-style:normal;font-size:10px;margin-left:4px}
.fmt .c{color:var(--lb-muted);font-size:11px;min-width:30px;text-align:right;font-variant-numeric:tabular-nums}
.fmt.off .nm{opacity:.45}
.hint{color:var(--lb-muted);font-size:11px;margin:4px 2px 0;line-height:1.4}
.badge{display:inline-flex;align-items:center;justify-content:center;min-width:28px;height:17px;padding:0 4px;border-radius:4px;font-family:var(--lb-mono);font-size:11px;font-weight:700;color:#0b0e12}
.tag{display:inline-block;padding:0 5px;border-radius:4px;font-size:11px;line-height:16px;border:1px solid}
main{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden}
main>*{flex:none}
.toolbar{display:flex;align-items:center;gap:6px;padding:6px 8px;border-bottom:1px solid var(--lb-line);background:var(--lb-panel);flex-wrap:wrap;container-type:inline-size;container-name:lbtb}
.toolbar>*{flex:none}
.toolbar .actbtn{margin-left:auto}
/* narrow layouts: rarely used controls move into the ⋯ menu */
@container lbtb (max-width:820px){.toolbar .tb-opt1{display:none}}
@container lbtb (max-width:620px){.toolbar .tb-opt2{display:none}}
@container lbtb (max-width:420px){.toolbar .tb-l{display:none}.toolbar .search[data-k]{min-width:120px;flex-basis:120px}}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:24px;border:1px solid var(--lb-line2);background:var(--lb-panel2);border-radius:6px;padding:0 8px;cursor:pointer;white-space:nowrap;font-size:12px}
.btn:hover{border-color:var(--lb-accent)}
.btn.on{background:var(--lb-accent2);border-color:var(--lb-accent2);color:#fff}
.toolbar .search{position:relative;flex:1 1 240px;display:flex;align-items:center;height:24px;border:1px solid var(--lb-line2);border-radius:6px;background:var(--lb-bg);padding:0 4px 0 8px;min-width:200px}
.search input{height:100%;flex:1;border:0;outline:0;background:transparent;padding:5px 0;font-family:var(--lb-mono);font-size:12px;min-width:0}
.toolbar .search.bad{border-color:#e5484d}
.toolbar .search.nohit{border-color:#e5484d;background:color-mix(in srgb,#e5484d 10%,var(--lb-bg))}
.search.nohit .cnt{color:#ff6b6b;font-weight:600}
.search .qerr{display:none;position:absolute;left:0;top:100%;margin-top:3px;z-index:24;max-width:min(560px,100%);padding:4px 8px;border-radius:6px;background:color-mix(in srgb,#e5484d 18%,var(--lb-panel));border:1px solid #e5484d;color:var(--lb-fg);font:11.5px var(--lb-ui);box-shadow:0 6px 18px #0006;pointer-events:none}
.search.bad .qerr:not(:empty){display:block}
.search .qmode{flex:none;margin:0 4px;padding:0 5px;border-radius:7px;font:600 10px var(--lb-ui);line-height:14px;color:var(--lb-muted);border:1px solid var(--lb-line2);white-space:nowrap}
.search .qmode:empty{display:none}
.search .qmode.m-f{color:var(--lb-accent);border-color:var(--lb-accent)}
@container lbtb (max-width:520px){.search .qmode{display:none}}
.search .qinfo{display:none;position:absolute;left:0;top:100%;margin-top:3px;z-index:23;max-width:min(560px,100%);padding:5px 9px;border-radius:6px;background:var(--lb-panel);border:1px solid var(--lb-line2);color:var(--lb-fg);font:11.5px/1.5 var(--lb-ui);box-shadow:0 6px 18px #0005;pointer-events:none}
.search .qinfo code{font-family:var(--lb-mono);font-size:11px}
.search:focus-within .qinfo:not(:empty){display:block}
.search.bad .qinfo,.search .qsug.on~.qinfo{display:none!important}
.search.bad .cnt{color:#ff6b6b;font-weight:600}
.info-banner{display:flex;align-items:center;gap:8px;padding:5px 10px;background:color-mix(in srgb,var(--lb-accent) 14%,var(--lb-bg));color:var(--lb-fg);font-size:12px;border-bottom:1px solid var(--lb-line2)}
.info-banner span{flex:1;min-width:0}
.warn-banner{background:color-mix(in srgb,#f5a524 18%,var(--lb-bg))}
.rep{display:inline-flex;align-items:center;margin-right:6px;padding:0 6px;height:16px;border-radius:8px;border:1px solid var(--lb-accent);background:color-mix(in srgb,var(--lb-accent) 14%,transparent);color:var(--lb-accent);font:600 11px var(--lb-ui);cursor:pointer;vertical-align:1px}
.rep.open{background:transparent;border-style:dashed}
.rep.hits{border-color:#e0a800;box-shadow:0 0 0 1px var(--lb-hl)}
.rep-hits{margin-left:5px;padding:0 4px;border-radius:6px;background:var(--lb-hl);color:#1a1a1a}
.ct .toff{color:var(--lb-accent);margin-right:3px;font-weight:700}
.status .toffs{cursor:pointer;color:var(--lb-accent)}.status .toffs:hover{text-decoration:underline}
.status .dropped{color:#f5a524;font-weight:600}.status .dropped b{color:inherit}
.st-err{display:block;color:#ff6b6b;font-size:11.5px;min-height:0}
.st-err:empty{display:none}
.foot .st-saveerr{margin-right:auto;align-self:center;display:inline}
.form .hint.bad{color:#ff6b6b}
.chart.flash,.smachine.flash{outline:2px solid var(--lb-accent);outline-offset:-2px;transition:outline-color .3s}
.tg-only{font-family:var(--lb-ui);white-space:nowrap}
@container lbtb (max-width:760px){.toolbar .tg-only .tb-l{display:none}}
.cnt{color:var(--lb-muted);font-size:11px;padding:0 6px;white-space:nowrap}
.tg{border:0;background:transparent;color:var(--lb-muted);padding:3px 6px;border-radius:4px;cursor:pointer;font-family:var(--lb-mono);font-size:12px}
.tg.on{background:var(--lb-accent2);color:#fff}
.menu{position:relative}
.menu .pop{display:none;position:absolute;right:0;top:calc(100% + 4px);z-index:6;background:var(--lb-panel);border:1px solid var(--lb-line2);border-radius:8px;padding:6px;min-width:180px;box-shadow:0 8px 30px #000a}
.menu.open .pop{display:block}
.pop label{display:flex;gap:8px;align-items:center;padding:3px 6px;border-radius:4px;cursor:pointer;white-space:nowrap}
.pop label:hover{background:var(--lb-panel2)}
.scroller{flex:1 1 0;min-height:35%;overflow:auto;position:relative;font-family:var(--lb-mono);font-size:12px}
.grid{display:grid;align-items:center}
.hdr{position:sticky;top:0;z-index:2;background:var(--lb-panel2);border-bottom:1px solid var(--lb-line2);height:26px;font:700 11px var(--lb-ui);color:var(--lb-muted);text-transform:uppercase;letter-spacing:.4px}
.hdr>div,.row>div{padding:0 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.spacer{position:relative}
.row{position:absolute;left:0;right:0;height:22px;border-bottom:1px solid var(--lb-rowline)}
.row:hover{background:var(--lb-hover)}
.row.sel{background:var(--lb-sel)!important;outline:1px solid var(--lb-accent);outline-offset:-1px}
.row.match{box-shadow:inset 3px 0 0 var(--lb-hl)}
.row.unparsed>div{grid-column:1/-1;color:var(--lb-unparsed);font-style:italic}
.ct,.cl{cursor:pointer}
.toolbar select.tfmt{max-width:150px}
.ct:hover,.cl:hover{text-decoration:underline dotted}
.anc{display:inline-block;background:var(--lb-anchor);color:var(--lb-anchor-fg);border-radius:3px;padding:0 4px;margin-right:4px;font-weight:700;font-size:11px}
.rel{color:var(--lb-ok)}
.more-l{color:var(--lb-accent);margin-left:6px;font-size:11px}
mark{background:var(--lb-hl);color:#000;border-radius:2px;padding:0 1px}
.dock{flex:0 1 auto;display:flex;flex-direction:column;border-top:1px solid var(--lb-line);background:var(--lb-panel);height:var(--dock-h,220px);min-height:27px;position:relative}
.dock.collapsed{height:auto}
.dock.collapsed .detail,.dock.collapsed .dock-rz{display:none}
.dock.hidden{display:none}
.dock-rz{position:absolute;top:-4px;left:0;right:0;height:8px;cursor:row-resize;z-index:3}
.dock-rz:hover,.side-rz:hover,.dragging{background:color-mix(in srgb,var(--lb-accent) 35%,transparent)}
.dock-head{display:flex;align-items:center;gap:6px;padding:2px 6px 2px 10px;font-size:11.5px;color:var(--lb-muted);border-bottom:1px solid var(--lb-line);user-select:none;min-height:26px}
.dock.collapsed .dock-head{border-bottom:0}
.dock-head .t{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dock-head .t b{color:var(--lb-fg)}
.dock-head .t .dim{opacity:.75}
.dock-head button{border:0;background:transparent;color:var(--lb-muted);cursor:pointer;padding:1px 7px;border-radius:4px;font-size:12px}
.dock-head button:hover{background:var(--lb-panel2);color:var(--lb-fg)}
.detail{flex:1;min-height:0;overflow:auto;padding:6px 12px;font-family:var(--lb-mono);font-size:12px}
.detail .empty{color:var(--lb-muted);font-family:var(--lb-ui)}
.detail table{border-collapse:collapse}
.detail td{padding:1px 12px 1px 0;vertical-align:top}
.detail td:first-child{color:var(--lb-muted)}
.jt-box{margin-top:6px}
.jt-title{font-family:var(--lb-ui);font-size:11.5px;color:var(--lb-fg);margin-bottom:2px}
.jt-title .muted{color:var(--lb-muted)}
.jtree{font-family:var(--lb-mono);font-size:12px;line-height:1.5}
.jtree details>summary{cursor:pointer;list-style:none;padding-left:14px;position:relative}
.jtree details>summary::-webkit-details-marker{display:none}
.jtree details>summary::before{content:'▸';position:absolute;left:0;color:var(--lb-muted)}
.jtree details[open]>summary::before{content:'▾'}
.jtree .jt-kids{padding-left:14px;border-left:1px solid var(--lb-line);margin-left:4px}
.jtree .jt-row{padding-left:14px;white-space:pre-wrap;word-break:break-all}
.jtree .jk{color:var(--lb-accent)}
.jtree .jt-sum{color:var(--lb-muted)}
.jtree .js{color:var(--lb-ok)}.jtree .jnum{color:#d19a66}.jtree .jb,.jtree .jn{color:#c678dd}
.detail .raw{margin-top:6px;padding:6px 8px;background:var(--lb-bg);border-radius:5px;white-space:pre-wrap;word-break:break-all;color:var(--lb-muted)}
.dh{display:flex;justify-content:space-between;color:var(--lb-muted);margin-bottom:4px}
.dh b{color:var(--lb-fg)}
.status{flex:none;display:flex;gap:14px;padding:3px 10px;border-top:1px solid var(--lb-line);background:var(--lb-panel);color:var(--lb-muted);font-size:11px;flex-wrap:wrap}
.status b{color:var(--lb-fg);font-weight:600}
.dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:5px;background:var(--lb-dim)}
.dot.open{background:#46c37b}.dot.connecting{background:#f5a524}.dot.error{background:#ff6b6b}
.err-banner{padding:6px 10px;background:color-mix(in srgb,#ff6b6b 22%,var(--lb-bg));color:var(--lb-fg);font-size:12px;border-bottom:1px solid #7a2a33}
.scroller:focus{outline:none}
.row.multi{background:color-mix(in srgb,var(--lb-sel) 70%,transparent)}
.chips{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:4px 8px;border-bottom:1px solid var(--lb-line);background:var(--lb-panel);font-size:11.5px}
.chips:empty{display:none}
.chip{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--lb-line2);background:var(--lb-panel2);border-radius:12px;padding:1px 4px 1px 9px;max-width:320px}
.chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--lb-mono)}
.chip button{border:0;background:transparent;color:var(--lb-muted);cursor:pointer;padding:0 4px;border-radius:8px}
.chip button:hover{color:var(--lb-fg);background:var(--lb-line2)}
.chips .clear{border:0;background:transparent;color:var(--lb-accent);cursor:pointer;font-size:11.5px}
.ctx{position:absolute;z-index:27;min-width:230px;max-width:380px;background:var(--lb-panel);border:1px solid var(--lb-line2);border-radius:8px;padding:4px;box-shadow:0 10px 34px #000b;display:none;max-height:80vh;overflow:auto}
.ctx.on{display:block}
.mi{display:flex;align-items:center;gap:8px;width:100%;border:0;background:transparent;text-align:left;padding:4px 8px;border-radius:5px;cursor:pointer;font-size:12.5px}
.mi:hover:not([disabled]),.mi:focus{background:var(--lb-accent2);color:#fff;outline:none}
.mi[disabled]{opacity:.45;cursor:default}
.mc{width:12px;flex:none;color:var(--lb-accent)}
.mi:hover .mc,.mi:focus .mc{color:#fff}
.ml{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mh{color:var(--lb-muted);font-size:11px;font-family:var(--lb-mono)}
.mi:hover .mh,.mi:focus .mh{color:#e8eefc}
.msep{height:1px;background:var(--lb-line2);margin:4px 6px}
.mhead{color:var(--lb-muted);font-size:10.5px;text-transform:uppercase;letter-spacing:.5px;padding:5px 8px 2px}
.toast{position:absolute;left:50%;bottom:34px;transform:translateX(-50%);background:var(--lb-panel2);border:1px solid var(--lb-line2);border-radius:8px;padding:7px 14px;font-size:12.5px;box-shadow:0 8px 30px #000a;opacity:0;pointer-events:none;transition:opacity .2s;z-index:30;max-width:80%}
.toast.on{opacity:1}
.toast.act{pointer-events:auto}
.toast .lnk{margin-left:10px;border:0;background:none;color:var(--lb-accent);cursor:pointer;font:inherit;font-weight:600;text-decoration:underline;padding:0}
.paused{color:#f5a524;font-weight:600}
.help{display:grid;grid-template-columns:auto 1fr;gap:2px 14px;font-size:12px}
.help kbd{font-family:var(--lb-mono);background:var(--lb-bg);border:1px solid var(--lb-line2);border-radius:4px;padding:0 5px;font-size:11px}
.row.ctxline{opacity:.5}
.row.gap{border-top:1px dashed #f5a524}
.row.gap::before{content:attr(data-gap);position:absolute;right:10px;top:-8px;z-index:1;font:600 10px var(--lb-ui);color:#f5a524;background:var(--lb-bg);padding:0 5px;border-radius:6px;border:1px solid #f5a52466}
.row.gap.absent{border-top:2px solid #e5484d}
.row.gap.absent::before{color:#ff6b6b;border-color:#e5484d88}
.wl .absent{flex:none;font-size:10.5px;color:var(--lb-muted);margin-left:4px;white-space:nowrap}
.wl li.cur .lbl{text-decoration:underline;text-decoration-color:var(--lb-accent);text-underline-offset:3px}
.wl .absent.on{color:#ff6b6b;font-weight:700}
.dur{color:var(--lb-ok);margin-left:8px;font-size:11px}
.wrap .row{align-items:start}
.wrap .row>div{padding-top:3px}
.wrap .row>div.msgc{white-space:normal;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;line-height:15px}
.timeline{position:relative;height:48px;border-bottom:1px solid var(--lb-line);background:var(--lb-panel);cursor:crosshair;flex:none}
.timeline canvas{position:absolute;inset:0;width:100%;height:100%}
.timeline .tip{position:absolute;top:2px;pointer-events:none;background:var(--lb-panel2);border:1px solid var(--lb-line2);border-radius:5px;padding:1px 6px;font-size:11px;white-space:nowrap;display:none;z-index:2}
.timeline.off{display:none}
.hdr>div{position:relative;cursor:grab}
.hdr>div.dragover{box-shadow:inset 2px 0 0 var(--lb-accent)}
.rz{position:absolute;right:0;top:0;bottom:0;width:6px;cursor:col-resize}
.rz:hover{background:var(--lb-accent2)}
.wdot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:4px}
.wchip{cursor:pointer}
.wchip:hover b{text-decoration:underline}
.overlay{position:absolute;inset:0;z-index:25;background:#0008;display:none;align-items:flex-start;justify-content:center;padding-top:60px}
.overlay.on{display:flex}
.dialog{background:var(--lb-panel);border:1px solid var(--lb-line2);border-radius:10px;box-shadow:0 16px 50px #000c;min-width:340px;max-width:min(900px,92%);max-height:80%;display:flex;flex-direction:column}
.dialog h3{margin:0;padding:10px 14px;font-size:14px;border-bottom:1px solid var(--lb-line);display:flex;justify-content:space-between;align-items:center;gap:8px}
.dialog .body{padding:10px 14px;overflow:auto}
.dlg-warn{margin-right:auto;align-self:center;color:#f5a524;font-size:12px}
.dialog.shake{animation:lb-shake .3s}
@keyframes lb-shake{25%{transform:translateX(-6px)}75%{transform:translateX(6px)}}
.dialog .foot{padding:8px 14px;border-top:1px solid var(--lb-line);display:flex;gap:8px;justify-content:flex-end}
.dialog input[type=text]{width:100%;background:var(--lb-bg);border:1px solid var(--lb-line2);border-radius:6px;padding:6px 8px}
.diff{border-collapse:collapse;width:100%;font-size:12px}
.diff td{padding:3px 8px;border-bottom:1px solid var(--lb-line);vertical-align:top}
.diff td.p{font-family:var(--lb-mono);word-break:break-word}
.diff tr{cursor:pointer}
.diff tr:hover{background:var(--lb-panel2)}
.diff tr.th{cursor:default;color:var(--lb-muted);font-size:11px}.diff tr.th:hover{background:none}
.diff td.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;font-weight:600}
.diff td.nw{white-space:nowrap}
.sp-stats{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0}
.sp-stat{display:flex;flex-direction:column;padding:4px 10px;border:1px solid var(--lb-line2);border-radius:6px;background:var(--lb-panel2);min-width:64px}
.sp-stat span{font-size:11px;color:var(--lb-muted)}.sp-stat b{font-size:14px;font-variant-numeric:tabular-nums}
.sp-stat.warn{border-color:#f5a524}.sp-stat.warn b{color:#f5a524}
.st{display:inline-block;border-radius:4px;padding:0 6px;font-size:11px;font-weight:700;color:#0b0e12}
.st.new{background:#ff6b6b}.st.gone{background:#5aa9ff}.st.more{background:#f5a524}.st.fewer{background:#7fc8c2}.st.same{background:#5b6678}
.tabs{display:flex;gap:4px;flex-wrap:wrap}
.sp-scope{display:inline-flex;gap:0;margin:4px 0}.sp-scope .btn{border-radius:0}.sp-scope .btn:first-child{border-radius:4px 0 0 4px}.sp-scope .btn:last-child{border-radius:0 4px 4px 0}
.sp-scope .btn.on,.tabs button.on{background:var(--lb-accent2);color:#fff;border-color:var(--lb-accent2)}
.tabs button.on{background:var(--lb-accent2);color:#fff;border-color:var(--lb-accent2)}
.progress{height:2px;background:var(--lb-accent);transition:width .1s;position:absolute;left:0;top:0;z-index:3}
.fmtbox{margin:6px 0 14px;border-top:1px solid var(--lb-line);padding-top:8px}
.fmtbox summary{cursor:pointer;color:var(--lb-muted);font-size:12px;font-weight:600;list-style:none;user-select:none}
.fmtbox summary::before{content:'▸ ';}
.fmtbox[open] summary::before{content:'▾ ';}
.fmtbox .fmts{margin-top:6px}
.themebtn{min-width:30px}
:host([data-mode=light]) .row.unparsed>div{color:var(--lb-unparsed)}
:host([data-mode=light]) mark{color:#000}
.ctx.sub{z-index:28}
.mi.has-sub.open:not(:hover){background:var(--lb-panel2);color:var(--lb-fg)}
.mi.has-sub.open:not(:hover) .mh{color:var(--lb-muted)}
.mi.has-sub.open:not(:hover) .mc{color:var(--lb-accent)}
.side-head{display:flex;align-items:center;gap:6px;margin:-10px -10px 10px;padding:7px 8px 7px 12px;border-bottom:1px solid var(--lb-line);position:sticky;top:-10px;background:var(--lb-panel);z-index:2}
.side-head .t{flex:1;font-weight:700;font-size:12px;text-transform:uppercase;letter-spacing:.5px;color:var(--lb-muted)}
.ib{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:24px;border:1px solid var(--lb-line2);background:var(--lb-panel2);color:var(--lb-fg);border-radius:6px;padding:0 8px;font-size:12px;cursor:pointer;white-space:nowrap}
.ib:hover{border-color:var(--lb-accent);color:var(--lb-accent)}
.dock-head .ib{color:var(--lb-fg);border:1px solid var(--lb-line2);background:var(--lb-panel2);padding:0 8px}
.dock-head .ib:hover{border-color:var(--lb-accent);color:var(--lb-accent)}
.side-tab{display:none;flex:none;writing-mode:vertical-rl;border:0;border-right:1px solid var(--lb-line);background:var(--lb-panel2);color:var(--lb-accent);font:700 12px var(--lb-ui);padding:14px 6px;cursor:pointer;letter-spacing:.6px;min-width:26px}
.side-tab:hover{color:var(--lb-accent)}
.root.side-hidden:not(.narrow) .side-tab{display:block}
.root.side-right{flex-direction:row-reverse}
.root.side-right aside{border-right:0;border-left:1px solid var(--lb-line)}
.root.side-right .side-rz{right:auto;left:-4px}
.root.side-right .side-tab{border-right:0;border-left:1px solid var(--lb-line)}
.root.side-right.narrow .side-wrap{left:auto;right:0}
.sw{width:14px;height:14px;border-radius:4px;flex:none;box-shadow:inset 0 0 0 1px #0003}
.wl li{gap:6px}
.wl .rate{font-size:10.5px;color:var(--lb-muted);min-width:0}
.rate.up{color:#f5a524;font-weight:600}
.wb{display:inline-flex;gap:1px;opacity:.8}
li:hover .wb{opacity:1}
.wb button{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;border:0;background:transparent;color:var(--lb-fg);cursor:pointer;padding:0 3px;border-radius:4px;font-size:12px}
.wb button:hover{background:var(--lb-line2)}
.facet h4 .ib{font-weight:500}
.facet h4 .seg button{font-weight:500}
/* below menus (20) and the dialog overlay (25) */
.notices{position:absolute;right:24px;top:120px;z-index:15;display:flex;flex-direction:column;gap:8px;width:min(360px,80%)}
.notice{background:var(--lb-panel);border:1px solid var(--lb-line2);border-left:4px solid #f5a524;border-radius:8px;box-shadow:0 10px 30px #0008;padding:7px 10px;font-size:12px;animation:lbIn .18s ease-out}
.notice .nh{display:flex;align-items:center;gap:8px}
.notice .nh b{flex:1}
.notice .nh span{color:var(--lb-muted);font-size:11px}
.notice .nh button{border:0;background:transparent;color:var(--lb-muted);cursor:pointer}
.notice .nb{margin-top:3px;font-family:var(--lb-mono);font-size:11.5px;cursor:pointer;color:var(--lb-fg);word-break:break-word}
.notice .nb:hover{text-decoration:underline}
@keyframes lbIn{from{transform:translateY(8px);opacity:0}to{transform:none;opacity:1}}
.form{display:flex;flex-direction:column;gap:9px;min-width:min(460px,80vw)}
.form label{display:flex;flex-direction:column;gap:3px;font-size:12px;color:var(--lb-muted)}
.form select{padding:5px 6px}
.form .lbl{font-size:12px;color:var(--lb-muted)}
.swatches{display:flex;gap:6px}
.swb{width:22px;height:22px;border-radius:6px;border:2px solid transparent;cursor:pointer}
.swb.on{border-color:var(--lb-fg)}
.row[data-note]::after{content:'📝 ' attr(data-note);position:absolute;right:6px;top:50%;transform:translateY(-50%);max-width:38%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:11.5px var(--lb-ui);padding:1px 7px;border-radius:4px;background:color-mix(in srgb,#f5d90a 22%,var(--lb-bg));color:var(--lb-fg);border:1px solid color-mix(in srgb,#f5d90a 45%,transparent);pointer-events:none}
.notebox{margin:0 0 8px;padding:6px 10px;border-radius:6px;background:color-mix(in srgb,#f5d90a 18%,transparent);border:1px solid color-mix(in srgb,#f5d90a 40%,transparent);white-space:pre-wrap;cursor:text;font-family:var(--lb-ui)}
.bl li{cursor:pointer}.bl li.more{cursor:default;color:var(--lb-muted)}
.dialog textarea{width:100%;box-sizing:border-box;font:inherit;background:var(--lb-bg);color:var(--lb-fg);border:1px solid var(--lb-line2);border-radius:6px;padding:6px 8px;resize:vertical}
.charts{flex:none;border-bottom:1px solid var(--lb-line);background:var(--lb-panel)}
.charts.off{display:none}
.chart{position:relative;padding:2px 0 4px;border-top:1px solid var(--lb-line)}
.chart:first-child{border-top:0}
.chart canvas{display:block;width:100%;cursor:crosshair}
.chead{display:flex;align-items:center;min-height:20px;padding:0 8px}
.legend{display:flex;align-items:center;gap:12px;flex:1;min-width:0;font-size:11.5px;color:var(--lb-muted);white-space:nowrap;overflow:hidden}
.legend .cn{color:var(--lb-fg);font-weight:600}
.legend .u{font-weight:400;color:var(--lb-muted)}
.legend .li{display:inline-flex;align-items:center;gap:4px}
.legend .li i{flex:none;width:10px;height:3px;border-radius:2px;display:inline-block}
.legend .li b{color:var(--lb-fg);font-weight:500;font-variant-numeric:tabular-nums}
.legend .when{font-family:var(--lb-mono);color:var(--lb-accent)}
.legend .sp{flex:1 1 0}
.legend>button,.legend>.range,.legend>.cn{flex:none}
.legend>.li,.legend>.when{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
.legend .range{font-variant-numeric:tabular-nums}
.legend button{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;border:0;border-radius:4px;background:transparent;color:var(--lb-fg);opacity:.8;cursor:pointer;padding:0 3px;font:inherit}
.legend button:hover{opacity:1;background:var(--lb-line2)}
.dialog.wide{width:min(1150px,96%);max-width:96%;max-height:92%}
.studio{display:flex;flex-direction:column;gap:8px;font-size:12.5px}
.studio label{display:flex;flex-direction:column;gap:3px;color:var(--lb-muted)}
.studio select,.studio input[type=text],.studio textarea{background:var(--lb-bg);color:var(--lb-fg);border:1px solid var(--lb-line2);border-radius:6px;padding:5px 7px;font:12px var(--lb-mono)}
.studio textarea{resize:vertical;white-space:pre;overflow:auto}
.st-row{display:flex;flex-wrap:wrap;gap:10px}.st-row>label{flex:1 1 200px;min-width:0}
.st-lbl{color:var(--lb-muted);display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.studio label.st-lbl{display:flex;flex-direction:column;align-items:stretch}
.st-tokens{display:flex;flex-wrap:wrap;gap:0;align-items:flex-end;padding:6px;background:var(--lb-bg);border:1px solid var(--lb-line);border-radius:6px;font:12.5px var(--lb-mono)}
.tok{display:inline-flex;flex-direction:column;align-items:flex-start;border:1px solid transparent;background:transparent;color:var(--lb-fg);font:inherit;padding:1px 3px 2px;border-radius:4px;cursor:pointer;min-height:32px;justify-content:flex-end}
.tok.sp{margin-left:7px}
.tok:hover{border-color:var(--lb-line2)}
.tok.on{background:color-mix(in srgb,var(--lb-accent) 18%,transparent);border-color:color-mix(in srgb,var(--lb-accent) 45%,transparent)}
.tok.inmsg{background:color-mix(in srgb,var(--lb-accent) 9%,transparent)}
.tok.lit{border-style:dashed;border-color:var(--lb-muted)}
.tok.act{outline:2px solid var(--lb-accent)}
.tok .tf{font:10px var(--lb-ui);color:var(--lb-accent);white-space:nowrap;line-height:12px}
.st-pick{display:flex;flex-wrap:wrap;gap:4px;align-items:center;min-height:24px}
.st-pick .ib.on{background:var(--lb-accent2);color:#fff}
.st-other{display:inline-flex;gap:2px}.st-other input{width:110px;padding:2px 6px!important}
.st-sum .ok{color:#46c37b}.st-sum .bad,.studio .bad{color:#ff6b6b}
.st-prev{max-height:260px;overflow:auto;border:1px solid var(--lb-line);border-radius:6px}
.st-prev table{border-collapse:collapse;width:100%;font:11.5px var(--lb-mono)}
.st-prev th{position:sticky;top:0;background:var(--lb-panel2);text-align:left;padding:3px 6px;font-weight:600;color:var(--lb-muted)}
.st-prev td{padding:2px 6px;border-top:1px solid var(--lb-line);white-space:nowrap;max-width:360px;overflow:hidden;text-overflow:ellipsis}
.st-prev tr.un td{color:#ff6b6b}.st-prev tr.oth td{color:var(--lb-muted)}.st-prev tr.out td{opacity:.35}
.root.filedrop::after{content:'Drop log files – .log, .gz, .zip, .tar, rotated parts …';position:absolute;inset:8px;border:2px dashed var(--lb-accent);border-radius:10px;background:color-mix(in srgb,var(--lb-accent) 10%,transparent);display:flex;align-items:center;justify-content:center;font-size:15px;color:var(--lb-fg);z-index:30;pointer-events:none}
.states{flex:none;border-bottom:1px solid var(--lb-line);background:var(--lb-panel)}
.states.off{display:none}
.smachine{padding:2px 0 4px;border-top:1px solid var(--lb-line)}
.smachine:first-child{border-top:0}
.smachine canvas{display:block;width:100%;cursor:crosshair}
.shead{padding:0 8px;min-height:20px}
.shead .viol{color:#ff6b6b!important;font-weight:600}
.panels{flex:0 1 auto;min-height:0;max-height:30%;overflow:auto;display:flex;flex-direction:column;scrollbar-gutter:stable}
.panels>*{flex:none}
.pmore{display:none;position:sticky;bottom:0;z-index:3;margin-top:-22px;height:22px;padding:4px 10px 0;text-align:center;font-size:11px;color:var(--lb-accent);background:linear-gradient(transparent,var(--lb-panel) 40%);pointer-events:none}
.pmore.on{display:block}
.panels.sized{max-height:none;flex:0 1 auto;min-height:40px}
.panels.off,.panels-rz.off{display:none}
.panels.stale .charts,.panels.stale .states{opacity:.35;pointer-events:none}
.panels-rz{flex:none;height:6px;margin-top:-1px;cursor:row-resize;border-bottom:1px solid var(--lb-line);background:var(--lb-panel);position:relative}
.panels-rz::after{content:'';position:absolute;left:50%;top:2px;width:36px;height:2px;margin-left:-18px;border-radius:1px;background:var(--lb-line2)}
.panels-rz:hover::after,.panels-rz.dragging::after{background:var(--lb-accent)}
.zoombar{position:sticky;top:0;z-index:3;display:flex;align-items:center;gap:6px;padding:2px 8px;font-size:11.5px;color:var(--lb-muted);background:var(--lb-panel);border-bottom:1px solid var(--lb-line)}
.zoombar .zinfo{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.zoombar .ib{flex:none;height:22px}
.panels{container-type:inline-size;container-name:lbpanels}
@container lbpanels (max-width:520px){.zoombar .zl{display:none}}
.zoombar .ib[disabled]{opacity:.4;cursor:default;border-color:var(--lb-line2);color:var(--lb-fg)}
.zoombar.on{color:var(--lb-fg);background:color-mix(in srgb,var(--lb-accent) 12%,var(--lb-panel))}
.charts,.states{position:relative}
.zoomsel{position:absolute;pointer-events:none;background:color-mix(in srgb,var(--lb-accent) 22%,transparent);border-left:1px solid var(--lb-accent);border-right:1px solid var(--lb-accent);z-index:4}
.row.outrange{opacity:.38;filter:grayscale(.7)}
.row.outrange:hover{opacity:.7}
.row.rstart{box-shadow:inset 0 2px 0 var(--lb-accent)}
.row.rend{box-shadow:inset 0 -2px 0 var(--lb-accent)}
.rj{position:sticky;height:0;z-index:3;display:flex;justify-content:center}
.rj.top{top:34px}.rj.bottom{bottom:30px}
.rj button{display:none;position:absolute;border:1px solid var(--lb-accent);background:var(--lb-panel2);color:var(--lb-fg);border-radius:14px;padding:3px 12px;font:12px var(--lb-ui);cursor:pointer;box-shadow:0 4px 14px #0006}
.rj.bottom button{bottom:0}
.rj button.on{display:block}
.chip .tmode{white-space:nowrap;border:0;background:transparent;color:var(--lb-accent);cursor:pointer;font:inherit;padding:0 4px}
.qsug{display:none;position:absolute;left:0;right:0;top:100%;margin-top:3px;z-index:25;background:var(--lb-panel);border:1px solid var(--lb-line2);border-radius:8px;box-shadow:0 10px 30px #0008;max-height:320px;overflow:auto;padding:3px;font:12px var(--lb-ui)}
.qsug.on{display:block}
.qsug .qh{padding:3px 8px;color:var(--lb-muted);font-size:11px}
.qsug .qi{display:flex;justify-content:space-between;gap:12px;padding:3px 8px;border-radius:5px;cursor:pointer;font-family:var(--lb-mono)}
.qsug .qi b{font-weight:500;color:var(--lb-muted);font-variant-numeric:tabular-nums}
.qsug .qi:hover,.qsug .qi.on{background:var(--lb-sel)}
.emptyview{display:none;position:sticky;left:0;top:40px;z-index:2;padding:16px}
.emptyview.on{display:block}
.ev-box{max-width:640px;margin:0 auto;background:var(--lb-panel);border:1px solid var(--lb-line2);border-radius:10px;padding:12px 16px;font:13px var(--lb-ui);color:var(--lb-fg)}
.ev-box h4{margin:0 0 6px;font-size:14px}
.ev-box p{margin:6px 0}.ev-box .muted{color:var(--lb-muted)}
.ev-box .lnk{border:0;background:none;color:var(--lb-accent);cursor:pointer;font:12px var(--lb-mono);padding:0;text-decoration:underline}
.facet h4[data-sec]{cursor:pointer;user-select:none}
.facet h4 .car{width:10px;color:var(--lb-muted);font-size:10px}
.facet.closed>:not(h4),.facet.closed h4 .seg{display:none!important}
.facet.closed{margin-bottom:8px}
.sec-empty{font-size:11.5px;color:var(--lb-muted);line-height:1.4;padding:2px 2px 0}
.ml li{cursor:default}.ml li.off .lbl{opacity:.5;text-decoration:line-through}
.redact{margin-top:6px}.form .redact label.chk,.redact label.chk{flex-direction:row;color:var(--lb-fg);font-size:13px}.redact textarea{white-space:pre;overflow:auto}.redact details{margin:-4px 0 8px}.redact summary{cursor:pointer;font-size:12px;color:var(--lb-muted);margin-bottom:6px}.redact textarea{font-family:var(--lb-mono, monospace);font-size:11px}
.red-prev{display:flex;flex-direction:column;gap:4px;max-height:160px;overflow:auto}.red-line{font:11px var(--lb-mono, monospace);display:flex;flex-direction:column;border-left:2px solid var(--lb-line2);padding-left:6px}.red-line s{opacity:.55}
.fhint{font-size:11px;color:var(--lb-muted);opacity:.85;line-height:1.35}
.fhint b{color:var(--lb-fg);font-weight:600}
.form input::placeholder,.form textarea::placeholder{color:var(--lb-muted);opacity:.7}
.dhelp{border:1px solid var(--lb-line2);border-radius:8px;background:color-mix(in srgb,var(--lb-accent) 7%,transparent);font-size:12px}
.dhelp summary{cursor:pointer;padding:6px 10px;color:var(--lb-accent);font-weight:600}
.dhelp-b{padding:0 12px 8px;color:var(--lb-fg);line-height:1.45}
.dhelp-b p{margin:4px 0}
.dhelp code{font:11.5px var(--lb-mono)}
.ex{border:1px solid var(--lb-line2);background:var(--lb-bg);color:var(--lb-fg);border-radius:12px;padding:1px 9px;margin:2px 2px 2px 0;font:11.5px var(--lb-ui);cursor:pointer}
.ex:hover{border-color:var(--lb-accent)}
.badge.outline{background:transparent;border:1px solid;height:15px}
.badge.plain{background:transparent;font-size:14px;font-weight:600;padding:0}
.row.synced{animation:lbSync .9s ease-out}
@keyframes lbSync{from{background:color-mix(in srgb,var(--lb-accent) 45%,transparent)}to{background:transparent}}
`;
