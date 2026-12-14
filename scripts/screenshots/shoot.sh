#!/bin/bash
# shoot.sh <dark|light>: full window + each view's sidebar at one fixed height (H css px)
cd "$(dirname "$0")"
mode=$1; t=$([ "$mode" = dark ] && echo obsidian || echo moonstone); H=820
ev() { node cdp.mjs eval "$1"; }
ev "app.changeTheme ? app.changeTheme('$t') : app.setTheme('$t'); require('electron').remote.getCurrentWindow().setSize(1440, 900); await new Promise(r=>setTimeout(r,1000)); document.querySelectorAll('.ttv-switch')[0].click(); await new Promise(r=>setTimeout(r,1000)); document.activeElement?.blur?.(); return 1" >/dev/null
for ext in png webp; do node cdp.mjs shot out/window-$mode.$ext 0 0 1440 900 2; done
ev "require('electron').remote.getCurrentWindow().setSize(1440, 2300); if(!document.getElementById('shotcss')){const s=document.createElement('style'); s.id='shotcss'; s.textContent='.status-bar{display:none!important} .shot-cut{display:none!important}'; document.head.append(s);} await new Promise(r=>setTimeout(r,1000)); return 1" >/dev/null
names=(today upcoming anytime logbook)
for i in 0 1 2 3; do
  read x y w h < <(ev "document.querySelectorAll('.ttv-switch')[$i].click(); await new Promise(r=>setTimeout(r,1200)); document.activeElement?.blur?.(); const c=document.querySelector('.ttv-root').closest('.workspace-leaf').getBoundingClientRect(); const top=c.y+8; for (const g of document.querySelectorAll('.ttv-root .ttv-group')) if (g.getBoundingClientRect().bottom > top+$H-8) g.classList.add('shot-cut'); return [Math.floor(c.x)+4, Math.floor(top), Math.floor(c.width)-4, $H].join(' ')" | tr -d '"')
  for ext in png webp; do node cdp.mjs shot out/sidebar-${names[$i]}-$mode.$ext $x $y $w $h 2; done
  ev "document.querySelectorAll('.shot-cut').forEach(e=>e.classList.remove('shot-cut')); return 1" >/dev/null
done
ev "require('electron').remote.getCurrentWindow().setSize(1440, 900); document.getElementById('shotcss')?.remove(); return 1" >/dev/null
