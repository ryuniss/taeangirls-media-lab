// Each pair occupies the negative space either side of the character.
// A slash is a line break. A leading * marks the accented line.
window.createDialogue = function (stage) {
  'use strict';
  const lines = {
    left: {
      hello: ['*안녕!', '나한테/*카드를/보여줄래?'],
      close: ['화면 위/*카메라에/그림이 보이면', '*영상이/시작돼!'],
      card: ['*그림이/나를 보게', '*카드를/들어 줘!'],
      lens: ['*카드를/보여 주면', '*영상이/시작돼!'],
      hold: ['네 귀퉁이가/*다 보이게', '*잠깐만/멈춰 줘!'],
      looking: ['조금만 더','*볼게!'],
      retryCard: ['카드를','*다시 보여줄래?'],
      detecting: ['*어?', '잠깐만/*그대로!'],
      recognized: ['*찾았다!', '이제/*영상 시작!'],
      waiting: ['*얘들아!', '너희는/*다 봤어?'],
      ready: ['*드디어!', '다 같이/*보자!']
    },
    center: {
      hello: ['*안녕!', '나한테/*카드를/보여줄래?'],
      close: ['화면 위/*카메라에/그림이 보이면', '*영상을/틀어 줄게'],
      card: ['*그림이/나를 보게', '*카드를/들어 줄래?'],
      lens: ['*카드를/보여 주면', '*영상을/틀어 줄게'],
      hold: ['카드가/*다 보이면', '*잠시만/그대로 있어 줘'],
      looking: ['가까이서','*볼게'],
      retryCard: ['한 번 더','*보여줄래?'],
      detecting: ['*잠시만', '그대로/*있어 줘'],
      recognized: ['*잘 보여!', '이제/*같이 보자'],
      waiting: ['*우리', '친구들을 좀 더/*기다릴까?'],
      ready: ['*이제', '다 같이/*볼까?']
    },
    right: {
      hello: ['*안녕!', '나한테/*카드를/보여줄래?'],
      close: ['화면 위/*카메라에/그림이 보이면', '*영상이/시작돼!'],
      card: ['*그림은/내 쪽으로!', '*카드를/쓱 들어 줘!'],
      lens: ['*카드가/보이면', '*영상/시작!'],
      hold: ['카드가/*다 보이게', '하나 셀 동안/*얼음!'],
      looking: ['어디','*보자!'],
      retryCard: ['카드가','*어디 갔지?'],
      detecting: ['*쉿!', '그대로/*얼음!'],
      recognized: ['*빙고!', '그럼/*영상 시작!'],
      waiting: ['*슬쩍', '옆 친구는/*뭐 할까?'],
      ready: ['*자!', '다 같이/*출발!']
    }
  };
  const faceLines = {
    left: {
      hello:['*안녕!', '나랑/*눈 맞출래?'], close:['화면 위/*카메라를','*봐 줘!'],
      card:['네 얼굴이/*보이면','*영상 시작!'], lens:['*여기야!', '화면 위를/*봐 줄래?'],
      hold:['하나,/*둘!', '*잠깐만/그대로!'], retryCard:['*어디 갔어?', '다시/*보여 줘!']
    },
    center: {
      hello:['*안녕!', '나랑/*눈을 맞출래?'], close:['화면 위/*카메라를','바라봐/*줄래?'],
      card:['네 얼굴이/*보이면','*영상을/틀어 줄게'], lens:['*살짝','고개를/*들어 볼까?'],
      hold:['*잠시만', '그대로/*있어 줘'], retryCard:['*한 번 더','나를/*봐 줄래?']
    },
    right: {
      hello:['*까꿍!', '나랑/*눈싸움할래?'], close:['화면 위/*카메라에','*쏙!/얼굴 보여 줘'],
      card:['얼굴이/*보이면','*짜잔!/영상 시작!'], lens:['*여기 봐!', '화면/*위쪽이야!'],
      hold:['하나 셀 동안','*얼음!'], retryCard:['*까꿍!', '다시/*나와 봐!']
    }
  };
  for (const role of Object.keys(faceLines)) faceLines[role].closer = ['*조금 더', '가까이/*와 줘!'];
  // After a film: send the visitor to the friends whose films have not played yet.
  const names = {left:'담지', center:'순희', right:'하루미'};
  function invite(missing) {
    const who = missing.map((r, i) => '*' + names[r] + (i < missing.length - 1 ? '랑' : '도'));
    return [who.join('/') + '/만나고 와!', '셋이 모이면/*비밀 영상이/*열려!'];
  }
  let last, lastTime = 0, idlePass = 1;
  function cue(state, kind, t) {
    if (state.startsWith('finale_')) return ['finale_loading','finale_ready'].includes(state) ? 'ready' : '';
    if (state === 'greeting') return 'hello';
    if (state !== 'idle') return state;
    if (kind === 'animation:together') {
      idlePass = -1;
      // Clear before the turn at 6 s, then leave the entire walk back silent.
      return t < 3.24 ? 'hello' : t < 5.75 ? 'close' : '';
    }
    if (idlePass < 0) idlePass = 0; else if (t + 1 < lastTime) idlePass++;
    return ['hold','hello','close','card','lens','hold'][idlePass % 6];
  }
  function group(text, side, name) {
    const block = document.createElement('div');
    block.className = side;
    const delay = side === 'before' ? 0 : name === 'hello' ? 310 : name === 'detecting' ? 60 : 155;
    text.split('/').forEach((part, index) => {
      const line = document.createElement('span');
      const strong = part.startsWith('*');
      const word = part.replace(/^\*/, '');
      if (strong) line.className = 'key';
      const units = [...word].reduce((n, c) => n + (/^[!? ]$/.test(c) ? .45 : 1), 0);
      line.style.setProperty('--limit', 21.6 / units + 'cqw');
      line.style.animationDelay = (delay + index * 80) + 'ms';
      if (strong && /[를이은에을]$/.test(word)) {
        const particle = document.createElement('small');
        particle.textContent = word.slice(-1);
        line.append(word.slice(0,-1), particle);
      } else line.textContent = word;
      block.appendChild(line);
    });
    return block;
  }
  return function (role, state, kind, t, override) {
    const name = override || cue(state, kind, t);
    lastTime = t;
    if (last === name) return;
    last = name;
    stage.dataset.role = role;
    stage.dataset.cue = name.split(':')[0];
    const pair = name.startsWith('invite:') ? invite(name.slice(7).split(',')) : (window.faceMode && faceLines[role][name]) || lines[role][name];
    if (!pair) {
      stage.removeAttribute('aria-label');
      const exiting = stage.lastElementChild;
      if (exiting && state === 'idle' && kind === 'animation:together') {
        exiting.classList.add('leave');
        exiting.setAttribute('aria-hidden','true');
        setTimeout(() => exiting.remove(),180);
      } else stage.replaceChildren();
      return;
    }
    stage.setAttribute('aria-label', pair.join(' ').replaceAll('*','').replaceAll('/',' '));
    const page = document.createElement('div');
    page.className = 'words';
    page.append(group(pair[0],'before',name),group(pair[1],'after',name));
    const previous = stage.lastElementChild;
    if (previous) {
      previous.classList.add('leave');
      previous.setAttribute('aria-hidden','true');
      setTimeout(() => previous.remove(),180);
    }
    stage.appendChild(page);
  };
};
// Nearest screen first; with everyone done the finale is about to start.
window.inviteCue = function (role, done) {
  const near = {left:['center','right'], center:['left','right'], right:['center','left']}[role];
  const missing = near.filter((r) => !done.includes(r));
  return missing.length ? 'invite:' + missing : 'ready';
};
window.showDialogue = window.createDialogue(document.getElementById('instruction'));
