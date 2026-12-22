/* global MLProtocol */
(function () {
  'use strict';
  var P = MLProtocol;
  var $ = function (id) { return document.getElementById(id); };
  var ws = null; var state = null; var serverSkew = 0;
  var PHASE_KO = { collecting: '수집 중 (개별 인식/영상)', preparing: '피날레 준비 (프리로드)', scheduled: '피날레 시작 예약', playing: '피날레 재생 중' };
  var LABEL = { left: '담지 · 왼쪽 (left)', center: '순희 · 가운데 (center)', right: '하루미 · 오른쪽 (right)' };

  function send(msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }

  function connect() {
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    ws.onopen = function () { $('conn').innerHTML = '<span class="ok">● 코디네이터 연결됨</span>'; send({ type: P.ADMIN.HELLO }); };
    ws.onclose = function () { $('conn').innerHTML = '<span class="bad">● 연결 끊김 — 재시도</span>'; setTimeout(connect, 1500); };
    ws.onmessage = function (ev) {
      var m = JSON.parse(ev.data);
      if (m.type === P.S2C.STATE) { state = m.state; serverSkew = state.serverTime - Date.now(); render(); }
    };
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function yes(b) { return b ? '<span class="ok">✔</span>' : '<span style="opacity:.4">–</span>'; }

  function render() {
    if (!state) return;
    $('session').textContent = state.sessionId;
    $('phase').textContent = PHASE_KO[state.phase] || state.phase;
    var f = state.finale;
    var info = '';
    if (f && f.startAt) {
      var dt = (f.startAt - (Date.now() + serverSkew)) / 1000;
      info = dt > 0 ? '시작까지 ' + dt.toFixed(1) + 's' : '경과 ' + (-dt).toFixed(1) + 's / ' + (f.durationSec || 0).toFixed(1) + 's';
    } else if (f) info = '준비 응답 대기 (재시도 ' + f.retries + ')';
    $('finaleInfo').textContent = info || '피날레 대기';
    var html = '';
    P.ROLES.forEach(function (r) {
      var s = state.stations[r]; var st = s.status || {};
      var pb = st.playback || {};
      var age = st.at ? Math.round((state.serverTime - st.at) / 1000) : null;
      html += '<div class="card"><h2>' + LABEL[r] + (s.connected ? ' <span class="ok">● 연결</span>' : ' <span class="bad">● 끊김</span>') + '</h2><table>' +
        '<tr><td>인식 / 개별영상 완료</td><td>' + yes(s.recognized) + (s.recognizedSource ? ' (' + esc(s.recognizedSource) + ')' : '') + ' / ' + yes(s.individualDone) + '</td></tr>' +
        '<tr><td>피날레 준비 / 종료</td><td>' + yes(s.ready) + ' / ' + yes(s.ended) + '</td></tr>' +
        '<tr><td>스테이션 상태</td><td>' + esc(st.state || '-') + (age != null && age > 5 ? ' <span class="warn">(' + age + 's 전)</span>' : '') + '</td></tr>' +
        '<tr><td>카메라</td><td class="' + (String(st.camera).indexOf('on') === 0 ? 'ok' : 'warn') + '">' + esc(st.camera || '-') + '</td></tr>' +
        '<tr><td>인식 엔진</td><td>' + esc(st.recognizer || '-') + '</td></tr>' +
        '<tr><td>최근 매칭</td><td>' + (st.lastMatch ? 'good ' + st.lastMatch.good + ' / inliers ' + st.lastMatch.inliers + (st.lastMatch.ok ? ' <span class="ok">OK</span>' : '') + ' · ' + st.lastMatch.ms + 'ms · streak ' + st.streak : '-') + '</td></tr>' +
        '<tr><td>시계 오프셋 / RTT</td><td>' + (st.clockOffsetMs != null ? st.clockOffsetMs + 'ms / ' + st.rttMs + 'ms' : '-') + '</td></tr>' +
        '<tr><td>재생</td><td>' + esc(pb.kind || '-') + (pb.placeholder ? ' <span class="warn">대체 화면</span>' : '') +
          (pb.drift != null ? '<br>드리프트 ' + (pb.drift * 1000).toFixed(0) + 'ms · rate ' + pb.rate : '') + '</td></tr>' +
        '<tr><td>누락 미디어</td><td class="' + ((st.missingMedia || []).length ? 'warn' : '') + '">' + esc((st.missingMedia || []).join(', ') || '없음') + '</td></tr>' +
        '<tr><td>오류</td><td>' + esc((st.errors || []).join(' | ') || '-') + '</td></tr>' +
        '</table></div>';
    });
    $('stations').innerHTML = html;
    $('log').textContent = (state.history || []).slice().reverse().map(function (h) {
      return new Date(h.t).toLocaleTimeString() + '  ' + h.msg + (h.data ? '  ' + JSON.stringify(h.data) : '');
    }).join('\n');
  }

  $('btnReset').onclick = function () { if (confirm('모든 스테이션을 처음 상태로 리셋할까요?')) send({ type: P.ADMIN.RESET }); };
  $('btnForce').onclick = function () { send({ type: P.ADMIN.FORCE_FINALE }); };
  $('btnTriggerAll').onclick = function () { P.ROLES.forEach(function (r) { send({ type: P.ADMIN.TRIGGER, role: r }); }); };
  $('btnReload').onclick = function () { if (confirm('세 스테이션 브라우저를 새로고침할까요?')) send({ type: P.ADMIN.RELOAD }); };
  Array.prototype.forEach.call(document.querySelectorAll('[data-trigger]'), function (b) {
    b.onclick = function () { send({ type: P.ADMIN.TRIGGER, role: b.getAttribute('data-trigger') }); };
  });
  setInterval(render, 500);
  connect();
})();
