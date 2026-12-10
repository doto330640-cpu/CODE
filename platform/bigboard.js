/* ECM 스마트 AI 빅보드 — 경영자 / 코스팀장 대형 화면. app.js가 route()에서 호출한다. */
(function () {
  'use strict';
  const BC = ['#4ADE80', '#60A5FA', '#FBBF24', '#C4A1FF', '#F472B6']; // 어두운 배경용 코스 색
  const SEV = { bad: { c: '#FF6B6B', l: '긴급' }, watch: { c: '#FBBF24', l: '주의' }, info: { c: '#60A5FA', l: '참고' }, ok: { c: '#4ADE80', l: '양호' } };
  const ROT = 14; // 화면 순환 간격(초)
  let timers = [], slide = 0, paused = false;

  function stop() { timers.forEach(clearInterval); timers = []; }
  const every = (fn, ms) => { timers.push(setInterval(fn, ms)); };

  /* ---------- AI 브리핑: 규칙 기반 자동 해석 ---------- */
  function briefExec(A) {
    const { DATA, DR, DRONE, metrics, wxAfter, lastOf, spikes, topRisk, f1, f2, md, gap, sgn, WX } = A;
    const ms = DATA.courses.map(metrics), out = [];
    const sEnd = ms.reduce((a, m) => (m.sLast.date > a ? m.sLast.date : a), '');
    const wEnd = Object.values(WX).reduce((a, d) => (d.length && d[d.length - 1].date > a ? d[d.length - 1].date : a), '');
    const wxs = ms.map((m) => ({ m, w: wxAfter(m) })).filter((x) => x.w);
    if (wEnd && gap(sEnd, wEnd) >= 7) {
      const wet = wxs.filter((x) => x.w.bal > 0).length;
      out.push({ sev: 'watch', t: `토양센서 자료가 ${gap(sEnd, wEnd)}일 지난 상태입니다`, d: `관수 판정은 ${md(sEnd)} 기준입니다. 이후 ${md(wxs[0].w.from)}~${md(wEnd)} 동안 ${wxs.length}개 코스 중 ${wet}곳은 강수가 증발산보다 많아 수분이 회복됐을 가능성이 큽니다.`, e: '근거: 센서 마지막 수신일, ECM 일별날씨 (출처가 달라 수분수지는 따로 계산)' });
    }
    ms.filter((m) => m.st === 'off').forEach((m) => out.push({ sev: 'bad', t: `${m.c.name} 토양센서 수신 중단`, d: (A.SENS[m.c.name] || {}).outage || `${md(m.sLast.date)} 이후 값이 들어오지 않습니다. 전원·통신을 먼저 확인하세요.`, e: `근거: 마지막 토양값 ${md(m.sLast.date)}, 기상은 ${md(m.wLast.date)}까지 수신` }));
    ms.filter((m) => m.st === 'bad' || m.st === 'watch').forEach((m) => out.push({ sev: m.st === 'bad' ? 'bad' : 'watch', t: `${m.c.name} ${m.S.label} (${md(m.sLast.date)} 기준)`, d: `토양수분 ${f1(m.sLast.vwc)}%로 관측 범위의 ${Math.round(m.p * 100)}% 위치, 7일 수분수지 ${sgn(m.bal7, 1)}mm입니다.`, e: '근거: 코스 자체 관측 범위 내 위치 + 7일 강수 − 증발산' }));
    const dry = wxs.filter((x) => x.w.bal7 < 0).sort((a, b) => a.w.bal7 - b.w.bal7)[0];
    if (dry) out.push({ sev: 'watch', t: `${dry.m.c.name} 최근 7일 수분수지 ${sgn(dry.w.bal7, 1)}mm`, d: '최근 일주일은 강수가 증발산을 따라가지 못했습니다. 센서 자료를 갱신해 실제 수분을 확인하세요.', e: `근거: ${md(dry.w.from)}~${md(dry.w.to)} ECM 일별날씨` });
    // 드론: 식생지수가 나빠진 구역
    const dz = A.DATA.courses.map((c) => DR[c.name]).filter(Boolean).map((d) => {
      const zs = d.holes.flatMap((h) => Object.entries(h.zones).map(([z, v]) => ({ h: h.hole, z, c: v.change, n: v.last.ndvi }))).filter((x) => x.c != null && x.c <= -0.03).sort((a, b) => a.c - b.c);
      return { d, zs };
    }).filter((x) => x.zs.length).sort((a, b) => b.zs.length - a.zs.length);
    if (dz[0]) { const x = dz[0], w = x.zs[0]; out.push({ sev: x.zs.length >= 5 ? 'bad' : 'watch', t: `${x.d.name} 식생지수 하락 구역 ${x.zs.length}곳`, d: `가장 큰 하락은 ${w.h}번 홀 ${w.z} ${sgn(w.c, 3)}(현재 ${f2(w.n)})입니다. 첫 촬영 대비 비교입니다.`, e: `근거: 드론 NDVI ${md(x.d.first)} → ${md(x.d.last)}, 하락 −0.03 이상` }); }
    // 센서-드론 교차 분석
    ms.forEach((m) => { const d = DR[m.c.name]; if (!d) return; const ch = d.holes.flatMap((h) => Object.values(h.zones).map((v) => v.change)).filter((v) => v != null); if (!ch.length) return;
      const avg = ch.reduce((a, b) => a + b, 0) / ch.length;
      if (avg <= -0.03 && m.st === 'ok') out.push({ sev: 'info', t: `${m.c.name}: 센서는 양호, 드론은 하락`, d: `평균 식생지수 변화 ${sgn(avg, 3)}. 수분이 아닌 다른 원인(병해, 시비, 예고, 그늘)일 수 있어 현장 확인이 필요합니다.`, e: '근거: 센서 판정과 드론 식생지수 변화의 교차 비교' }); });
    // 병해 위험
    const pr = A.DATA.courses.map((c) => DR[c.name]).filter(Boolean).map((d) => ({ d, r: topRisk(lastOf(d).risk, 1)[0] })).filter((x) => x.r && x.r[1] >= 50).sort((a, b) => b.r[1] - a.r[1]);
    if (pr.length) out.push({ sev: 'info', t: `병해 위험 ${DRONE.pests[pr[0].r[0]] || pr[0].r[0]} ${Math.round(pr[0].r[1])} 이상: ${pr.map((x) => x.d.name).join('·')}`, d: '드론 위험지수는 촬영 시점의 값입니다. 최근 기상과 현장 증상을 함께 확인하세요.', e: `근거: 드론 병해 위험지수(0~100), 마지막 촬영 ${md(pr[0].d.last)}` });
    // 자료 품질
    const sp = A.DATA.courses.map((c) => DR[c.name]).filter(Boolean).flatMap((d) => spikes(d).map((x) => `${d.name} ${md(x.date)}`));
    const ref = A.DATA.courses.map((c) => DR[c.name]).filter(Boolean).reduce((a, d) => a + d.trend.filter((x) => x.ref).length, 0), tot = A.DATA.courses.map((c) => DR[c.name]).filter(Boolean).reduce((a, d) => a + d.trend.length, 0);
    if (tot) out.push({ sev: 'info', t: `드론 TSI ${tot}회 중 ${ref}회가 참고값입니다`, d: (sp.length ? `급등락 의심 촬영: ${sp.join(', ')}. ` : '') + '엽록소 밴드가 없는 촬영은 식생지수 변화 위주로 보세요.', e: '근거: 촬영 비고의 엽록소 밴드 유무, NDVI ±0.08 급등락 후 복귀' });
    const order = { bad: 0, watch: 1, info: 2, ok: 3 };
    return out.sort((a, b) => order[a.sev] - order[b.sev]).slice(0, 7);
  }

  function briefTeam(A, i) {
    const { DATA, DR, DRONE, metrics, reasons, wxAfter, lastOf, topRisk, f1, f2, md, sgn } = A;
    const m = metrics(DATA.courses[i]), D = DR[m.c.name], W = wxAfter(m), out = [];
    out.push({ sev: m.st === 'ok' ? 'ok' : m.st === 'bad' ? 'bad' : 'watch', t: `센서 판정: ${m.S.label} (${md(m.sLast.date)} 기준)`, d: reasons(m).slice(0, 2).join(' / '), e: '근거: 코스 관측 범위 내 위치 + 7일 수분수지' });
    if (W) out.push({ sev: W.bal7 < 0 ? 'watch' : 'info', t: `센서 이후 ${md(W.from)}~${md(W.to)} 기상`, d: `강수 ${f1(W.rain)}mm, 증발산 ${f1(W.et0)}mm → 수지 ${sgn(W.bal, 1)}mm. 최근 7일은 ${sgn(W.bal7, 1)}mm입니다.${W.bal > 0 ? ' 센서 판정보다 실제 수분은 나아졌을 수 있습니다.' : ''}`, e: '근거: ECM 일별날씨 (현장 센서와 강수 출처가 다름)' });
    if (D) {
      const t = lastOf(D), hs = D.holes.slice().sort((a, b) => a.tsi - b.tsi), zs = D.holes.flatMap((h) => Object.entries(h.zones).map(([z, v]) => ({ h: h.hole, z, c: v.change, n: v.last.ndvi }))).filter((x) => x.c != null && x.c <= -0.03).sort((a, b) => a.c - b.c);
      out.push({ sev: t.tsi < 50 ? 'bad' : t.tsi < 65 ? 'watch' : 'ok', t: `드론 TSI ${f1(t.tsi)} · ${t.grade}`, d: `가장 낮은 홀은 ${hs[0].hole}번(${f1(hs[0].tsi)}), ${hs[1].hole}번(${f1(hs[1].tsi)}), ${hs[2].hole}번(${f1(hs[2].tsi)})입니다.${t.ref ? ' 이번 촬영은 엽록소 밴드가 없어 TSI는 참고값입니다.' : ''}`, e: `근거: 드론 ${md(D.last)} 촬영, 양호 기준 65` });
      if (zs.length) out.push({ sev: zs.length >= 5 ? 'bad' : 'watch', t: `나빠지는 구역 ${zs.length}곳`, d: zs.slice(0, 3).map((x) => `${x.h}번 홀 ${x.z} ${sgn(x.c, 3)}`).join(', ') + ' (첫 촬영 대비 식생지수)', e: `근거: 드론 NDVI ${md(D.first)} → ${md(D.last)}` });
      const rk = topRisk(t.risk, 2).filter((r) => r[1] >= 40);
      if (rk.length) out.push({ sev: 'info', t: `병해 위험: ${rk.map((r) => (DRONE.pests[r[0]] || r[0]) + ' ' + Math.round(r[1])).join(', ')}`, d: '촬영 시점 값입니다. 해당 홀에서 증상(반점, 잎끝 마름)을 확인하세요.', e: '근거: 드론 병해 위험지수(0~100)' });
      const ch = D.holes.flatMap((h) => Object.values(h.zones).map((v) => v.change)).filter((v) => v != null), avg = ch.reduce((a, b) => a + b, 0) / (ch.length || 1);
      if (avg <= -0.03 && m.st === 'ok') out.push({ sev: 'info', t: '센서는 양호, 드론은 하락', d: `평균 식생지수 변화 ${sgn(avg, 3)}. 수분 외 원인을 현장에서 확인하세요.`, e: '근거: 센서 판정과 드론 변화 교차 비교' });
    }
    if (A.SENS[m.c.name] && A.SENS[m.c.name].outage) out.unshift({ sev: 'bad', t: '토양센서 수신 중단', d: A.SENS[m.c.name].outage, e: '근거: 마지막 토양값 ' + md(m.sLast.date) });
    const order = { bad: 0, watch: 1, info: 2, ok: 3 };
    return out.sort((a, b) => order[a.sev] - order[b.sev]).slice(0, 6);
  }

  /* ---------- 조각 ---------- */
  function aiPanel(A, items, per) {
    const { el } = A, pages = Math.max(1, Math.ceil(items.length / per)); let pg = 0;
    const list = el('ul', { class: 'bb-ins' }), pgEl = el('span', { class: 'pg num' });
    const draw = () => { list.replaceChildren(...items.slice(pg * per, pg * per + per).map((x, i) => el('li', { style: `--i:${i};--ic:${SEV[x.sev].c}` }, el('i'), el('div', null, el('div', { class: 't' }, el('em', null, SEV[x.sev].l), x.t), el('div', { class: 'd' }, x.d), el('div', { class: 'e' }, x.e))))); pgEl.textContent = pages > 1 ? `${pg + 1} / ${pages}` : ''; };
    draw(); if (pages > 1) every(() => { if (!document.hidden) { pg = (pg + 1) % pages; draw(); } }, ROT * 1000);
    return el('section', { class: 'bb-p bb-ai' },
      el('div', { class: 'bb-ph' }, el('span', { class: 'badge' }, 'AI 브리핑'), pgEl, el('span', { class: 'eng' }, '분석 엔진 · 규칙 기반 자동 해석')),
      list, el('div', { class: 'bb-foot-ai' }, `총 ${items.length}건 · ※ 현장 확정 전 기준값으로 자동 생성한 해석입니다. 조치 전 현장 확인이 필요합니다.`));
  }
  function header(A, view, idx) {
    const { el, s } = A, clock = el('div', { class: 'bb-clock num' }), upd = () => { const n = new Date(), W = ['일', '월', '화', '수', '목', '금', '토']; clock.replaceChildren(el('b', null, `${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`), el('small', null, `${n.getFullYear()}.${n.getMonth() + 1}.${n.getDate()} (${W[n.getDay()]})`)); };
    upd(); every(upd, 10000);
    const logo = s('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: '#fff', 'stroke-width': '2.4', 'stroke-linecap': 'round' });
    logo.innerHTML = '<path d="M4 18c3-8 9-12 16-13"/><path d="M4 12c2-3 5-5 9-6"/>';
    const sEnd = A.DATA.courses.reduce((a, c) => { const l = c.daily[c.daily.length - 1].date; return l > a ? l : a; }, '');
    const wEnd = Object.values(A.WX).reduce((a, d) => (d.length && d[d.length - 1].date > a ? d[d.length - 1].date : a), '');
    const seg = el('div', { class: 'bb-seg', role: 'group', 'aria-label': '보기 전환' }, ['exec', 'team'].map((v) => { const b = el('button', { type: 'button', 'aria-pressed': String(v === view) }, v === 'exec' ? '경영자' : '코스팀장'); b.addEventListener('click', () => A.go(v, idx)); return b; }));
    const fs = el('button', { class: 'bb-ib', type: 'button' }, '전체화면'); fs.addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen(); });
    const back = el('button', { class: 'bb-ib', type: 'button' }, '일반 화면'); back.addEventListener('click', () => { location.hash = view === 'team' ? '#team/' + encodeURIComponent(A.DATA.courses[idx].name) : '#exec'; });
    return el('header', { class: 'bb-top' },
      el('div', { class: 'bb-logo' }, el('i', null, logo), el('div', null, el('b', null, 'ECM', el('span', null, '스마트 AI 빅보드')), el('small', null, view === 'exec' ? '경영 현황 · 전 코스' : A.DATA.courses[idx].name + ' · 코스팀장'))),
      el('div', { class: 'bb-sp' }),
      el('div', { class: 'bb-asof' }, el('span', null, '센서', el('b', { class: 'num' }, A.md(sEnd))), el('span', null, '기상', el('b', { class: 'num' }, wEnd ? A.md(wEnd) : '—'))),
      seg, fs, back, clock);
  }
  function ticker(A, items) {
    const { el } = A;
    return el('footer', { class: 'bb-ticker' }, el('b', null, '조치 우선순위'), el('div', { class: 'bb-tk' }, el('div', null, items.map((x, i) => el('span', null, el('b', { style: `color:${SEV[x.sev].c}` }, `${i + 1}.`), x.t)))), el('span', { class: 'bb-ver' }, '센서 → 드론 → 현장 확인'));
  }
  // 순환하는 큰 차트 무대
  function stage(A, title, sub, slides) {
    const { el } = A, host = el('div', { class: 'bb-chart' }), extra = el('div'), prog = el('div', { class: 'bb-prog' }, el('i')), note = el('div', { class: 'bb-note' });
    const tabs = el('div', { class: 'bb-tabs', role: 'group', 'aria-label': '화면 선택' });
    const panel = el('section', { class: 'bb-p bb-stage' }, el('div', { class: 'bb-ph' }, el('h2', null, title), el('span', { class: 'sub' }, sub), tabs), note, host, extra, prog);
    const show = (i, manual) => {
      slide = (i + slides.length) % slides.length;
      [...tabs.children].forEach((b, k) => b.setAttribute('aria-pressed', String(k === slide)));
      const sl = slides[slide]; note.textContent = sl.note || ''; extra.replaceChildren(sl.legend ? sl.legend() : '');
      host.replaceChildren(); requestAnimationFrame(() => sl.draw(host));
      prog.classList.remove('run'); void prog.offsetWidth; if (!paused) { prog.style.setProperty('--dur', ROT + 's'); prog.classList.add('run'); }
      if (manual) { paused = true; prog.classList.remove('run'); }
    };
    slides.forEach((sl, i) => { const b = el('button', { type: 'button', 'aria-pressed': 'false' }, sl.name); b.addEventListener('click', () => show(i, true)); tabs.append(b); });
    const pb = el('button', { type: 'button', 'aria-pressed': 'false' }, paused ? '▶ 순환' : '❚❚ 멈춤'); pb.addEventListener('click', () => { paused = !paused; pb.textContent = paused ? '▶ 순환' : '❚❚ 멈춤'; show(slide); }); tabs.append(pb);
    every(() => { if (!paused && !document.hidden) show(slide + 1); }, ROT * 1000);
    show(slide);
    return panel;
  }
  const leg = (A, items) => () => A.el('div', { class: 'legend' }, items.map((q) => A.el('span', null, A.el('i', { style: `display:inline-block;width:${q.bar ? '.9em' : '1.2em'};height:${q.bar ? '.8em' : '.28em'};border-radius:.15em;background:${q.color}` }), q.name)));

  /* ---------- 경영자 ---------- */
  function renderExec(A) {
    const { DATA, DR, metrics, wxAfter, lastOf, el, f1, md, sgn, spark, lineChart, rainEtChart, STATUS } = A;
    const ms = DATA.courses.map(metrics), by = (st) => ms.filter((m) => m.st === st), bad = by('bad'), off = by('off'), watch = by('watch');
    const drs = ms.map((m) => DR[m.c.name]).filter(Boolean), drAvg = drs.length ? drs.reduce((a, d) => a + lastOf(d).tsi, 0) / drs.length : 0, drWorst = drs.slice().sort((a, b) => lastOf(a).tsi - lastOf(b).tsi)[0];
    const avgBal = ms.reduce((a, m) => a + m.bal7, 0) / ms.length, items = briefExec(A);
    const kp = (k, v, u, d, c) => el('div', { class: 'bb-k ' + (c || '') }, el('div', { class: 'k' }, k), el('div', { class: 'v num' }, v, u ? el('small', null, u) : null), el('div', { class: 'd' }, d));
    const kpis = el('section', { class: 'bb-kpis' },
      kp('모니터링 코스', String(ms.length), '곳', ms.map((m) => m.c.name.replace(/CC$/, '')).join(' · '), 'info'),
      kp('관수 점검 · 주의', `${bad.length} · ${watch.length}`, '곳', [...bad, ...watch].map((m) => m.c.name).join(', ') || '해당 없음', bad.length ? 'bad' : watch.length ? 'watch' : 'ok'),
      kp('드론 TSI 평균', f1(drAvg), '점', drWorst ? `${drWorst.name} ${f1(lastOf(drWorst).tsi)}점 최저` : '', drAvg < 65 ? 'watch' : 'ok'),
      kp('센서 이상', String(off.length), '곳', off.length ? off.map((m) => `${m.c.name} ${m.stale}일째`).join(', ') : '전 코스 수신 중', off.length ? 'bad' : 'ok'),
      kp('7일 수분수지 평균', sgn(avgBal, 1), 'mm', '강수 − 증발산 (센서 기준)', avgBal < -5 ? 'watch' : 'ok'));
    const courses = el('section', { class: 'bb-courses' }, ms.map((m, i) => {
      const last14 = m.d.filter((x) => x.vwc != null).slice(-14).map((x) => x.vwc), D = DR[m.c.name];
      const sp = el('div', { class: 'spk' }); const sv = spark(last14, BC[i]); sv.querySelector('path') && sv.querySelector('path').setAttribute('stroke-width', '3'); sp.append(sv);
      const b = el('button', { class: 'bb-c ' + m.S.cls, type: 'button', 'aria-label': m.c.name + ' 코스팀장 빅보드' },
        el('div', { class: 'nm' }, m.c.name), el('div', { class: 'st' }, m.S.label),
        el('div', { class: 'bigv num' }, f1(m.sLast.vwc), el('small', null, '%')), sp,
        el('div', { class: 'meta num' }, el('span', null, '수지 ', el('b', null, sgn(m.bal7, 1))), D ? el('span', null, 'TSI ', el('b', null, f1(lastOf(D).tsi))) : null, el('span', null, md(m.sLast.date))));
      b.addEventListener('click', () => A.go('team', i)); return b;
    }));
    const dts = [...new Set(drs.flatMap((d) => d.trend.map((x) => x.date)))].sort();
    const swatch = ms.map((m, i) => ({ name: m.c.name, color: BC[i] }));
    const slides = [
      { name: '드론 TSI 추이', note: '촬영일별 종합 상태(0~100) · 점선은 양호 기준 65 · 엽록소 밴드 없는 촬영은 참고값', legend: leg(A, swatch), draw: (h) => lineChart(h, { dates: dts, connect: true, min: 40, max: 90, ref: 65, h: h.clientHeight || 320, label: '코스별 TSI 추이', unit: '점', series: drs.map((d) => ({ name: d.name, color: BC[ms.findIndex((m) => m.c.name === d.name)], w: 2.8, vals: dts.map((dt) => (d.trend.find((x) => x.date === dt) || {}).tsi ?? null) })) }) },
      { name: '토양수분 비교', note: '최근 21일 · 3개 포트 평균(%) · 김해상록은 9/27 이후 센서 중단', legend: leg(A, swatch), draw: (h) => { const dates = [...new Set(ms.flatMap((m) => m.d.filter((x) => x.vwc != null).map((x) => x.date)))].sort().slice(-21); lineChart(h, { dates, h: h.clientHeight || 320, min: 8, max: 26, unit: '%', label: '코스별 토양수분', series: ms.map((m, i) => ({ name: m.c.name, color: BC[i], w: 2.8, vals: dates.map((d) => (m.d.find((x) => x.date === d) || {}).vwc ?? null) })) }); } },
      { name: '7일 수분수지', note: '강수 − 증발산(mm) · 음수일수록 물이 부족 (센서 기준 최근 7일)', draw: (h) => { const mx = Math.max(10, ...ms.map((m) => Math.abs(m.bal7))); h.append(el('div', { class: 'bb-bars' }, ms.slice().sort((a, b) => a.bal7 - b.bal7).map((m) => el('div', { class: 'bb-bar num' }, el('span', null, m.c.name), el('div', { class: 'tr' }, el('b', { style: `width:${(Math.abs(m.bal7) / mx) * 100}%;background:${m.bal7 < -10 ? '#FF6B6B' : m.bal7 < 0 ? '#FBBF24' : '#4ADE80'}` })), el('span', { class: 'val ' + (m.bal7 < 0 ? 'dn' : 'up') }, sgn(m.bal7, 1)))))); } },
      { name: '센서 이후 기상', note: 'ECM 연계 일별날씨 · 현장 센서와 출처가 달라 강수량 값이 다를 수 있음', draw: (h) => { const w = ms.map((m) => ({ m, w: wxAfter(m) })).filter((x) => x.w); h.append(el('div', { class: 'bb-wx' }, el('div', { class: 'bb-wr h' }, ['코스', '강수 합', '증발산 합', '수분수지', '최근 7일 수지', '최근 7일 기온'].map((t) => el('span', null, t))), w.sort((a, b) => a.w.bal7 - b.w.bal7).map(({ m, w }) => el('div', { class: 'bb-wr num' }, el('b', null, m.c.name), el('span', null, f1(w.rain) + 'mm'), el('span', null, f1(w.et0) + 'mm'), el('span', { class: w.bal < 0 ? 'dn' : 'up' }, sgn(w.bal, 1)), el('span', { class: w.bal7 < 0 ? 'dn' : 'up' }, sgn(w.bal7, 1) + 'mm'), el('span', null, f1(w.t7) + '℃'))))); } }
    ];
    const order = ms.slice().sort((a, b) => a.S.rank - b.S.rank || a.p - b.p);
    const tk = items.length ? items : [{ sev: 'ok', t: '특이사항 없음' }];
    return el('div', { class: 'bb' }, header(A, 'exec', 0), kpis, el('div', { style: 'display:grid;grid-template-rows:auto minmax(0,1fr);gap:1em;min-height:0' }, courses, el('div', { class: 'bb-main' }, stage(A, '한눈에 보는 추이', '자동 순환 · 눌러서 고정', slides), aiPanel(A, items, 4))), ticker(A, tk));
  }

  /* ---------- 코스팀장 ---------- */
  function renderTeam(A, idx) {
    const { DATA, DR, DRONE, GRADE, GRADE_DARK, metrics, reasons, wxAfter, lastOf, el, f1, f2, md, mdw, sgn, lineChart, rainEtChart, pn, STATUS } = A;
    const ms = DATA.courses.map(metrics), m = ms[idx], D = DR[m.c.name], W = wxAfter(m), items = briefTeam(A, idx);
    const head = m.st === 'bad' ? '오늘 관수를 점검하세요' : m.st === 'off' ? '센서부터 확인하세요' : m.st === 'watch' ? '수분 추이를 지켜보세요' : '오늘은 현재 관리 유지';
    const tabs = el('div', { class: 'bb-tabs2', role: 'group', 'aria-label': '코스 선택' }, ms.map((x, i) => { const b = el('button', { type: 'button', 'aria-pressed': String(i === idx) }, el('i', { style: `background:${x.st === 'bad' ? '#FF6B6B' : x.st === 'watch' ? '#FBBF24' : x.st === 'off' ? '#94A39A' : '#4ADE80'}` }), x.c.name); b.addEventListener('click', () => A.go('team', i)); return b; }));
    const dec = el('div', { class: 'bb-dec ' + m.S.cls }, el('div', { class: 'lab' }, `오늘의 판단 · ${m.S.label} · 센서 ${md(m.sLast.date)} 기준`), el('div', { class: 'hd' }, head), el('div', { class: 'sm' }, reasons(m)[m.st === 'off' ? 0 : 1] || ''));
    const kp = (k, v, u, d, c) => el('div', { class: 'bb-k ' + (c || '') }, el('div', { class: 'k' }, k), el('div', { class: 'v num' }, v, u ? el('small', null, u) : null), el('div', { class: 'd' }, d));
    const last = m.sLast;
    const kpis = el('section', { class: 'bb-tkpis' }, dec,
      kp('토양수분', f1(last.vwc), '%', `${md(last.date)} · 7일 ${sgn(m.delta, 1)}`, m.st === 'bad' ? 'bad' : m.st === 'watch' ? 'watch' : 'ok'),
      kp('7일 수분수지', sgn(m.bal7, 1), 'mm', `강수 ${f1(m.rain7)} − 증발산 ${f1(m.et7)}`, m.bal7 < -10 ? 'bad' : m.bal7 < 0 ? 'watch' : 'ok'),
      kp('지온 · EC', `${f1(last.soilT)}`, '℃', `공극수 EC ${f2(last.ec)} mS/cm`, 'info'),
      D ? kp('드론 TSI', f1(lastOf(D).tsi), '점', `${lastOf(D).grade} · ${md(D.last)} 촬영`, lastOf(D).tsi < 50 ? 'bad' : lastOf(D).tsi < 65 ? 'watch' : 'ok') : kp('드론 TSI', '—', '', '자료 없음', 'info'));

    // 홀 격자
    let sel = (D && D.holes.slice().sort((a, b) => a.tsi - b.tsi)[0].hole) || null;
    const detail = el('div', { class: 'bb-hd' }), grid = el('div', { class: 'bb-holes', role: 'group', 'aria-label': '홀 선택' });
    const showHole = (n) => { sel = n; const h = D.holes.find((x) => x.hole === n); grid.querySelectorAll('button').forEach((b) => b.classList.toggle('sel', Number(b.dataset.h) === n));
      const zs = ['그린', '티박스', '페어웨이'].filter((z) => h.zones[z]);
      detail.replaceChildren(el('h3', null, `${h.name}${h.par ? ' · 파' + h.par : ''}`, el('span', { class: 'bb-gt', style: `background:${GRADE[h.grade] || '#8A948D'};color:${GRADE_DARK[h.grade] ? '#fff' : '#1D2A22'}` }, `${h.grade} ${f1(h.tsi)}`)),
        ...zs.map((z) => { const v = h.zones[z], c = v.change, bad = c != null && c <= -0.03; return el('div', { class: 'z num' }, el('span', null, z), el('div', { class: 'tr' }, el('b', { style: `width:${Math.min(100, (v.last.ndvi || 0) * 100)}%;background:${bad ? '#FF6B6B' : '#4ADE80'}` })), el('span', null, f2(v.last.ndvi)), el('span', { class: bad ? 'dn' : c != null && c >= 0.03 ? 'up' : '' }, c == null ? '—' : (c > 0 ? '▲ ' : c < 0 ? '▼ ' : '') + Math.abs(c).toFixed(3))); }),
        el('div', { class: 'bb-note' }, `식생지수(NDVI) · 변화는 첫 촬영(${md(D.first)}) 대비`)); };
    const holePanel = el('section', { class: 'bb-p' }, el('div', { class: 'bb-ph' }, el('h2', null, '홀별 현황'), el('span', { class: 'sub' }, D ? `드론 ${md(D.last)} · 낮은 홀을 자동으로 훑어봅니다` : ''), D ? el('span', { class: 'end' }, el('span', { class: 'bb-gt', style: `background:${GRADE[lastOf(D).grade]};color:${GRADE_DARK[lastOf(D).grade] ? '#fff' : '#1D2A22'}` }, lastOf(D).grade)) : null));
    if (D) {
      D.holes.forEach((h) => { const b = el('button', { type: 'button', 'data-h': String(h.hole), style: `background:${GRADE[h.grade] || '#8A948D'};color:${GRADE_DARK[h.grade] ? '#fff' : '#1D2A22'}`, 'aria-label': `${h.name} TSI ${h.tsi}` }, el('b', null, String(h.hole)), el('small', { class: 'num' }, f1(h.tsi))); b.addEventListener('click', () => { showHole(h.hole); }); grid.append(b); });
      const worstZ = D.holes.flatMap((h) => Object.entries(h.zones).map(([z, v]) => ({ h: h.hole, z, c: v.change, n: v.last.ndvi }))).filter((x) => x.c != null && x.c <= -0.03).sort((a, b) => a.c - b.c).slice(0, 4);
      holePanel.append(grid, el('div', { class: 'bb-lgd' }, Object.keys(GRADE).map((g) => el('span', null, el('i', { style: `background:${GRADE[g]}` }), g))), detail, el('div', { class: 'bb-wz' }, el('div', { class: 'bb-note', style: 'margin:0 0 .3em;color:#A9BFB0;font-weight:700' }, '나빠지는 구역 (첫 촬영 대비)'), worstZ.length ? worstZ.map((x) => el('div', { class: 'r num' }, el('span', null, `${x.h}번 홀 ${x.z}`), el('span', null, f2(x.n)), el('b', { class: 'dn' }, sgn(x.c, 3)))) : el('div', { class: 'bb-note' }, '식생지수 하락 0.03 이상 구역 없음')));
      showHole(sel);
      const low = D.holes.slice().sort((a, b) => a.tsi - b.tsi).slice(0, 5).map((h) => h.hole); let k = 0;
      every(() => { if (!paused && !document.hidden) { k = (k + 1) % low.length; showHole(low[k]); } }, 8000);
    } else holePanel.append(el('div', { class: 'bb-note' }, '이 코스의 드론 자료가 없습니다.'));

    // 차트 무대
    const soil = m.d.filter((x) => x.vwc != null).slice(-21), dts = soil.map((x) => x.date), ports = [0, 1, 2].filter((i) => soil.some((x) => x.ports[i] != null));
    const slides = [
      { name: '토양수분', note: `포트별 최근 21일(%) · ${A.SENS[m.c.name] && A.SENS[m.c.name].map ? A.SENS[m.c.name].map : ''}`, legend: leg(A, [...ports.map((i) => ({ name: pn(m.c.name, i), color: BC[i] })), { name: '평균', color: '#F1F7F2' }]), draw: (h) => lineChart(h, { dates: dts, h: h.clientHeight || 300, unit: '%', label: '포트별 토양수분', series: [...ports.map((i) => ({ name: pn(m.c.name, i), color: BC[i], w: 2.2, vals: soil.map((x) => x.ports[i]) })), { name: '평균', color: '#F1F7F2', w: 3, dash: '6 5', vals: soil.map((x) => x.vwc) }] }) },
      { name: '강수·증발산', note: '일별(mm) · 막대가 선보다 낮으면 물이 줄어드는 날 (센서 기상)', legend: leg(A, [{ name: '강수량', color: '#2D7BD3', bar: true }, { name: '증발산량(ET0)', color: '#D98E16' }]), draw: (h) => rainEtChart(h, m.d.slice(-21), h.clientHeight || 300) }
    ];
    if (W) slides.push({ name: '센서 이후 기상', note: `${md(W.from)}~${md(W.to)} · 강수 ${f1(W.rain)}mm, 증발산 ${f1(W.et0)}mm, 수지 ${sgn(W.bal, 1)}mm (ECM 일별날씨)`, legend: leg(A, [{ name: '강수량', color: '#2D7BD3', bar: true }, { name: '증발산량(ET0)', color: '#D98E16' }]), draw: (h) => rainEtChart(h, W.rows.slice(-30), h.clientHeight || 300) });
    if (D) slides.push({ name: '드론 TSI 추이', note: '촬영일별 종합 상태 · 점선은 양호 기준 65', draw: (h) => lineChart(h, { dates: D.trend.map((x) => x.date), connect: true, min: 40, max: 90, ref: 65, h: h.clientHeight || 300, unit: '점', label: 'TSI 추이', series: [{ name: 'TSI', color: '#4ADE80', w: 3, vals: D.trend.map((x) => x.tsi) }, { name: '식생지수×100', color: '#60A5FA', w: 2, dash: '5 4', vals: D.trend.map((x) => (x.ndvi == null ? null : x.ndvi * 100)) }] }), legend: leg(A, [{ name: 'TSI', color: '#4ADE80' }, { name: '식생지수×100', color: '#60A5FA' }]) });
    const st = stage(A, '추이 확인', '', slides);

    // 센서 포트 + 오늘 작업
    const tkDate = W ? W.to : m.wLast.date; let ts = { done: {}, custom: [] }; try { ts = JSON.parse(localStorage.getItem(`ecm.tasks.${m.c.name}.${tkDate}`)) || ts; } catch (e) { /* 저장값 없음 */ }
    const tasks = [];
    if (m.st === 'off') tasks.push({ id: 'sensor', t: '토양센서 전원·통신 점검' }); if (m.st === 'bad') tasks.push({ id: 'irr', t: `${pn(m.c.name, m.lowIdx)} 주변 분할 관수` }); if (m.st === 'watch') tasks.push({ id: 'chk', t: '건조 의심 구역 현장 확인 후 관수 여부 결정' });
    tasks.push({ id: 'verify', t: '센서 값과 현장 상태 대조 (그린 표면·잔디 시들음)' }); ts.custom.forEach((c) => tasks.push({ id: c.id, t: c.t }));
    const side = el('section', { class: 'bb-p' }, el('div', { class: 'bb-ph' }, el('h2', null, '센서 포트 · 오늘 작업')),
      el('div', { class: 'bb-pt' }, last.ports.map((v, i) => el('div', { class: 'r num' + (i === m.lowIdx && m.st !== 'ok' ? ' low' : '') }, el('span', null, pn(m.c.name, i)), el('div', { class: 'tr' }, el('b', { style: `width:${v == null ? 0 : Math.min(100, (v / 30) * 100)}%;background:${BC[i]}` })), el('span', { style: 'text-align:right' }, v == null ? '—' : f1(v) + '%')))),
      el('div', { class: 'bb-note', style: 'margin-top:.8em' }, `${mdw(tkDate)} 작업 (체크는 일반 화면에서)`),
      el('ul', { class: 'bb-tasks' }, tasks.slice(0, 3).map((t) => el('li', { class: ts.done[t.id] ? 'done' : '' }, el('i'), el('span', null, t.t)))));
    const tk = items.length ? items : [{ sev: 'ok', t: '특이사항 없음' }];
    return el('div', { class: 'bb' }, el('div', { style: 'display:grid;gap:.8em' }, header(A, 'team', idx), tabs), kpis,
      el('div', { class: 'bb-tmain' }, holePanel, st, el('div', { style: 'display:grid;grid-template-rows:minmax(0,1.35fr) minmax(0,1fr);gap:1em;min-height:0' }, aiPanel(A, items, 3), side)), ticker(A, tk));
  }

  function render(A, view, idx) {
    stop();
    const root = view === 'team' ? renderTeam(A, idx) : renderExec(A);
    const wrap = document.createElement('div');
    wrap.append(root, A.el('div', { class: 'bb-narrow' }, A.el('div', null, A.el('h2', null, '빅보드는 가로 화면용입니다'), A.el('p', null, 'TV나 PC 모니터(16:9)에서 열어 주세요. 휴대폰에서는 일반 화면이 더 보기 편합니다.'), A.el('a', { href: '#exec', style: 'color:#4ADE80;font-weight:700' }, '일반 화면으로'))));
    document.getElementById('app').replaceChildren(wrap);
  }
  window.ECMBIG = { render, stop };
})();
