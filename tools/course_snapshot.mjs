// ECM '코스 현황' 저장본(HTML + _files 폴더)에서 실제 코스 지도 이미지를 복원한다.
// 사용법: node tools/course_snapshot.mjs <저장한.html> <_files 폴더> [출력이름]
//   예:   node tools/course_snapshot.mjs "drafts/ecm/ECM Admin Dashboard.html" "drafts/ecm/ECM Admin Dashboard_files" 2026-10-02_코스
// 결과(images/source/):
//   출력이름_항공.png      위성(바탕) + 드론 정사영상 타일만
//   출력이름_윤곽.png      항공 + 코스 윤곽선(페어웨이·그린·티·벙커) + 문제 구역 칸 + 경보 지점
//   출력이름_윤곽만.png    어두운 바탕 + 윤곽선·문제 구역 (사진이 없을 때 대체용)
import { createRequire } from 'node:module';
import { readFileSync, existsSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node-tools/node_modules/playwright')); }

const [htmlPath, filesDir, outName = 'course'] = process.argv.slice(2);
if (!htmlPath) { console.error('사용법: node tools/course_snapshot.mjs <저장한.html> <_files 폴더> [출력이름]'); process.exit(1); }
const src = readFileSync(htmlPath, 'utf8');

// 1) 타일 레이어: leaflet-layer 단위로 나눠 z-index·투명도·컨테이너 변환·타일 위치를 읽는다
const layers = [];
const layerRe = /<div class="leaflet-layer[^"]*" style="z-index: (\d+); opacity: ([\d.]+);">([\s\S]*?)(?=<div class="leaflet-layer|<div class="leaflet-pane leaflet-shadow-pane)/g;
for (const m of src.matchAll(layerRe)) {
  const [, z, op, body] = m;
  const cont = body.match(/leaflet-tile-container[^>]*transform: translate3d\(([-\d.]+)px, ([-\d.]+)px, 0px\)(?: scale\(([\d.]+)\))?/);
  const tiles = [...body.matchAll(/<img alt="" src="([^"]+)" class="leaflet-tile[^>]*translate3d\(([-\d.]+)px, ([-\d.]+)px/g)]
    .filter(t => !t[1].startsWith('data:'))
    .map(t => ({ file: decodeURIComponent(t[1].replace(/^\.\/[^/]+\//, '')), x: +t[2], y: +t[3] }));
  layers.push({ z: +z, opacity: +op, tx: cont ? +cont[1] : 0, ty: cont ? +cont[2] : 0, scale: cont && cont[3] ? +cont[3] : 1, tiles });
}

// 2) 벡터 오버레이(윤곽선·문제 구역·경보 지점)와 마커
const svgM = src.match(/<svg pointer-events="none" class="leaflet-zoom-animated" width="(\d+)" height="(\d+)" viewBox="([-\d]+) ([-\d]+) [^"]*"[\s\S]*?<\/svg>/);
const svg = svgM[0].replace(/ style="transform:[^"]*"/, '');
const [W, H] = [+svgM[1] + 2 * +svgM[3], +svgM[2] + 2 * +svgM[4]]; // 지도 화면 크기 (Leaflet SVG 여백 10% 제외)
const markers = [...src.matchAll(/<div class="leaflet-marker-icon[^>]*translate3d\(([-\d]+)px, ([-\d]+)px[^>]*>([\s\S]*?)<\/div>\s*<\/div>/g)]
  .map(m => ({ x: +m[1], y: +m[2], label: m[3].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() }));

// 경보 지점·건수 마커 원본 HTML (ECM 화면 그대로)
const markerHtml = [...src.matchAll(/<div class="leaflet-marker-icon[^>]*><div[^>]*>[^<]*<\/div><\/div>/g)].map(m => m[0]).join('');
const dir = filesDir ? resolve(filesDir) : null;
const missing = [];
const layerHtml = (withPhoto) => layers.map(l => `<div style="position:absolute;left:0;top:0;z-index:${l.z};opacity:${l.opacity};transform:translate(${l.tx}px,${l.ty}px) scale(${l.scale});transform-origin:0 0">` +
  (withPhoto ? l.tiles.map(t => {
    const p = dir && join(dir, t.file);
    if (!p || !existsSync(p)) { missing.push(t.file); return ''; }
    return `<img src="${pathToFileURL(p).href}" style="position:absolute;width:256px;height:256px;transform:translate(${t.x}px,${t.y}px)">`;
  }).join('') : '') + '</div>').join('');

const page = (mode) => `<!doctype html><meta charset="utf-8"><style>
  body{margin:0;background:${mode === 'outline' ? '#15301F' : '#0b1a12'}} #map{position:relative;width:${W}px;height:${H}px;overflow:hidden}
  #vec{position:absolute;left:${svgM[3]}px;top:${svgM[4]}px;z-index:400}
  ${mode === 'photo' ? '#vec{display:none}' : ''}
  ${mode === 'outline' ? '#vec path[fill="none"]{stroke-opacity:.9;stroke:#CFE8DA;stroke-width:1.6}' : '#vec path[fill="none"]{stroke-opacity:.85;stroke-width:1.6}'}
  .leaflet-marker-icon{position:absolute;left:0;top:0} #mk{position:absolute;inset:0;z-index:500} ${mode === 'photo' ? '#mk{display:none}' : ''}
</style><div id="map">${mode === 'outline' ? '' : layerHtml(true)}<div id="vec">${svg}</div><div id="mk">${markerHtml}</div></div>`;

mkdirSync('images/source', { recursive: true });
const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
// 코스가 있는 범위(윤곽선 묶음)로 잘라낸다
await tab.setContent(page('outline'));
const box = await tab.evaluate(() => {
  const r = [...document.querySelectorAll('#vec path[fill="none"]')].map(p => p.getBoundingClientRect());
  const x0 = Math.min(...r.map(b => b.left)), y0 = Math.min(...r.map(b => b.top));
  const x1 = Math.max(...r.map(b => b.right)), y1 = Math.max(...r.map(b => b.bottom));
  return { x0, y0, x1, y1 };
});
const pad = 40;
const clip = { x: Math.max(0, box.x0 - pad), y: Math.max(0, box.y0 - pad) };
clip.width = Math.min(W, box.x1 + pad) - clip.x; clip.height = Math.min(H, box.y1 + pad) - clip.y;

const outs = [['outline', '윤곽만']];
if (dir) outs.push(['photo', '항공'], ['both', '윤곽']);
const tmp = join(mkdtempSync(join(tmpdir(), 'course-')), 'page.html');
for (const [mode, suffix] of outs) {
  // 로컬 사진 파일을 읽으려면 file:// 주소로 열어야 한다
  writeFileSync(tmp, page(mode));
  await tab.goto(pathToFileURL(tmp).href, { waitUntil: 'load' });
  const out = `images/source/${outName}_${suffix}.png`;
  await tab.screenshot({ path: out, clip });
  console.log(`저장: ${out}`);
}
await browser.close();

// 3) 빅보드에서 쓸 메타데이터 (자른 범위 기준 좌표)
writeFileSync(`images/source/${outName}_meta.json`, JSON.stringify({
  clip, layers: layers.map(l => ({ z: l.z, opacity: l.opacity, tiles: l.tiles.length })),
  markers: markers.map(m => ({ ...m, x: m.x - clip.x, y: m.y - clip.y })),
}, null, 2));
if (dir && missing.length) console.warn(`타일 ${missing.length}장을 폴더에서 찾지 못했습니다: ${[...new Set(missing)].slice(0, 5).join(', ')} ...`);
if (!dir) console.log('_files 폴더를 주면 항공·드론 사진이 들어간 이미지도 만듭니다.');
