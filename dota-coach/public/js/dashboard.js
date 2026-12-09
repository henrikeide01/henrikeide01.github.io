import { esc, heroImg, itemImg, abilityImg, skillImg, fmtClock, fmtNum, api, connect, Speaker, throttle } from './common.js';
import { mountOverlay, patch, patchList, layout } from './overlay-view.js';
import { lineChart, deathMap, scoreColumns } from './charts.js';
import { mountRouteMap, stepsHtml } from './route-map.js';

const $ = (id) => document.getElementById(id);
const BRACKET_NAME = { 1: 'Herald', 2: 'Guardian', 3: 'Crusader', 4: 'Archon', 5: 'Legend', 6: 'Ancient', 7: 'Divine', 8: 'Immortal' };
const ATTR = { str: 'Styrke', agi: 'Smidighet', int: 'Intelligens', all: 'Universal' };
const ROLE_NAME = { 1: 'pos 1 (carry)', 2: 'pos 2 (mid)', 3: 'pos 3 (offlane)', 4: 'pos 4 (soft support)', 5: 'pos 5 (hard support)' };

let state = null;
let status = null;
let settings = { role: 1, bracket: 5, voice: '', ttsRate: 1.05 };
let heroes = [];
let heroByName = new Map();
let pipUpdate = null;
let openReportId = null;
let update = null;
let knownVersion = null;
let updateRequested = false;
const speaker = new Speaker('dotacoach.tts.dashboard.v2', false);

function toast(msg, ms = 3500) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.append(el);
  setTimeout(() => el.remove(), ms);
}

// <details> that stay open across re-renders (patch() replaces the HTML when the content changes).
const openDetails = new Set();
document.addEventListener(
  'toggle',
  (e) => {
    const key = e.target?.dataset?.keep;
    if (!key) return;
    if (e.target.open) openDetails.add(key);
    else openDetails.delete(key);
  },
  true,
);
const keepOpen = (key) => `data-keep="${esc(key)}"${openDetails.has(key) ? ' open' : ''}`;

// 👎 on a suggestion: stored locally and sent along with «Kopier diagnose», so wrong advice can be fixed.
const flagged = new Set();
const flagBtn = (kind, id, dname) =>
  `<button class="flag ${flagged.has(`${kind}:${id}`) ? 'done' : ''}" data-flag="${esc(kind)}" data-id="${esc(id)}" data-dname="${esc(dname || id)}" title="Feil forslag? Trykk her, så blir det sett på.">${flagged.has(`${kind}:${id}`) ? '✓' : '👎'}</button>`;
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-flag]');
  if (!b) return;
  e.preventDefault();
  const key = `${b.dataset.flag}:${b.dataset.id}`;
  if (flagged.has(key)) return;
  try {
    await api('/api/feedback', {
      kind: b.dataset.flag,
      id: b.dataset.id,
      context: { hero: state?.hero?.name || state?.draftHelp?.ownHero?.name || null, role: settings.role, enemies: state?.enemies?.map((x) => x.name) || draft?.enemies || [], allies: draft?.allies || [], clock: state?.clock ?? null },
    });
    flagged.add(key);
    b.classList.add('done');
    b.textContent = '✓';
    toast(`Merket «${b.dataset.dname}» som feil. Send «Kopier diagnose» til Claude, så blir det rettet.`, 5000);
  } catch (err) {
    toast(`Klarte ikke å lagre: ${err.message}`);
  }
});

// ---------------- Counters: items and picks against the enemy heroes ----------------
const WHEN_TEXT = { lane: 'tidlig', mid: 'midtgame', late: 'sent' };
const THREAT_TEXT = {
  invis: 'usynlig', evasion: 'evasion', illusions: 'illusjoner', summons: 'summons', heal: 'healing', magic: 'magisk burst',
  physical: 'fysisk skade', passives: 'sterke passiver', mobile: 'mobil', disable: 'mye disable', spellspam: 'spammer evner',
  buffs: 'sterke buffs', targeted: 'målrettede evner', push: 'pusher fort', mana: 'trenger mana',
};

// Items against the enemies: every enemy the item answers, with the reason, and why it fits your hero.
function counterItemsHtml(list) {
  return list
    .map((x) => {
      const lines = (x.vs || []).map((v) => `<div class="ci-why">${heroImg(v.hero, v.dname, 'xs')}<span><b>${esc(v.dname)}:</b> ${esc(v.why)}</span></div>`).join('');
      const tags = [x.owned ? '<span class="ci-tag ok">✓ har</span>' : '', WHEN_TEXT[x.when] ? `<span class="ci-tag">${WHEN_TEXT[x.when]}</span>` : ''].join('');
      return `<div class="sit ci ${x.owned ? 'owned' : ''}">${itemImg(x.item, x.dname)}<div><div class="ci-top"><b>${esc(x.dname)}</b> <span class="faint num">${fmtNum(x.cost)} g</span>${tags}${flagBtn('counter', x.item, x.dname)}</div>${lines}${x.fit?.text ? `<div class="ci-fit">${esc(x.fit.text)}</div>` : ''}</div></div>`;
    })
    .join('');
}

// Per enemy: what it brings, the tip, the best items for you and the heroes that counter it.
function enemyBreakdownHtml(list, key) {
  if (!list?.length) return '';
  const rows = list
    .map((e) => {
      const tags = (e.threats || []).map((t) => THREAT_TEXT[t]).filter(Boolean);
      const items = e.items?.length
        ? e.items.map((i) => `<div class="eb-item ${i.owned ? 'owned' : ''}">${itemImg(i.item, i.dname, 'sm')}<span><b>${esc(i.dname)}</b> – ${esc(i.why)}</span></div>`).join('')
        : '<div class="faint">Ingen items i listen passer helten og rollen din mot denne.</div>';
      const picks = e.counters?.length ? `<div class="eb-picks"><span class="label-sm">Gode picks mot ${esc(e.dname)}</span>${e.counters.map((c) => `<div class="eb-pick">${heroImg(c.hero, c.dname, 'xs')}<span><b>${esc(c.dname)}</b> – ${esc(c.why)}</span></div>`).join('')}</div>` : '';
      return `<div class="eb-row">${heroImg(e.hero, e.dname)}<div><div class="eb-name">${esc(e.dname)}${tags.length ? ` <span class="eb-tags">${tags.map(esc).join(' · ')}</span>` : ''}</div>${e.tip ? `<div class="eb-tip">${esc(e.tip)}</div>` : ''}${items}${picks}</div></div>`;
    })
    .join('');
  return `<details class="eb" ${keepOpen(key)}><summary>Per fiende: hva de gjør, hva du kjøper og hvem som countrer dem</summary>${rows}</details>`;
}

// ---------------- Navigation ----------------
const TAB_TITLE = { live: 'Live-coach', draft: 'Draft-hjelp', meta: 'Meta og builds', matches: 'Kamper og analyse', setup: 'Oppsett' };
let activeTab = 'live';
function showTab(name) {
  activeTab = name;
  document.querySelectorAll('.nav-item').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  for (const id of Object.keys(TAB_TITLE)) $(`tab-${id}`).classList.toggle('hidden', id !== name);
  $('page-title').textContent = TAB_TITLE[name];
  if (name === 'draft') {
    initDraft();
    if (pendingDraft) syncDraft(pendingDraft);
  }
  if (name === 'meta') loadMeta();
  if (name === 'setup') {
    renderSetup();
    renderUpdateCard();
  }
  if (name === 'matches') {
    $('new-report').classList.add('hidden');
    if (!openReportId) loadMatches();
  }
  try {
    localStorage.setItem('dotacoach.tab', name);
  } catch {
    // ignore
  }
}
document.querySelectorAll('.nav-item').forEach((t) =>
  t.addEventListener('click', () => {
    if (t.dataset.tab === 'matches') openReportId = null;
    showTab(t.dataset.tab);
  }),
);

// ---------------- Header controls ----------------
async function saveSettings(patchObj) {
  settings = await api('/api/settings', patchObj);
  Object.assign(speaker.settings, settings);
}

$('role').addEventListener('change', async (e) => {
  await saveSettings({ role: Number(e.target.value) });
  if (activeTab === 'draft') pushDraft();
  if (activeTab === 'meta') loadMeta(true);
});
$('bracket').addEventListener('change', async (e) => {
  await saveSettings({ bracket: Number(e.target.value) });
  if (activeTab === 'draft') pushDraft();
  if (activeTab === 'meta') loadMeta(true);
});

function renderTtsButton() {
  const b = $('tts');
  b.classList.toggle('on', speaker.enabled);
  b.textContent = !speaker.enabled ? '🔈 Tale av' : speaker.canSpeak() ? '🔊 Tale på' : '🔊 Klikk for å aktivere tale';
}
// Browsers only allow speech after the user has clicked somewhere on the page.
document.addEventListener('pointerdown', () => setTimeout(renderTtsButton, 0), { once: true });
$('tts').addEventListener('click', () => {
  speaker.setEnabled(!speaker.enabled);
  renderTtsButton();
  if (speaker.enabled) speaker.say('Tale er på');
});

$('popout').addEventListener('click', openPopout);

// After an update the page reloads and the pop-out overlay closes; it needs a click to come back.
try {
  if (sessionStorage.getItem('dotacoach.reopenPip')) {
    sessionStorage.removeItem('dotacoach.reopenPip');
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = 'Dota Coach ble oppdatert, og overlay-vinduet ble lukket. <button class="btn primary">⧉ Åpne overlay-vinduet igjen</button>';
    el.querySelector('button').addEventListener('click', () => {
      el.remove();
      openPopout();
    });
    document.body.append(el);
    setTimeout(() => el.remove(), 60000);
  }
} catch {}

async function openPopout() {
  if (!('documentPictureInPicture' in window)) {
    window.open('overlay.html', 'dotacoach-overlay', 'width=380,height=560');
    toast('Nettleseren støtter ikke vinduer som alltid ligger øverst. Bruk Chrome eller Edge, eller «Dota Coach.bat».', 6000);
    return;
  }
  const pip = await documentPictureInPicture.requestWindow({ width: 370, height: 540 });
  for (const href of ['css/app.css', 'css/overlay.css']) {
    const link = pip.document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL(href, location.href).href;
    pip.document.head.append(link);
  }
  pip.document.title = 'Dota Coach';
  pip.document.body.className = 'overlay-page';
  const root = pip.document.createElement('div');
  pip.document.body.append(root);
  pipUpdate = mountOverlay(root);
  pipUpdate(state, status);
  pip.addEventListener('pagehide', () => (pipUpdate = null));
}

// ---------------- Connection ----------------
function renderConn() {
  const el = $('conn');
  let cls = '';
  let text = 'Ingen kontakt med coach-serveren';
  if (status) {
    if (status.gsiConnected) {
      cls = 'on';
      text = state?.hero ? `${state.hero.dname} · ${state.phaseLabel}` : `Koblet til Dota 2 · ${state?.phaseLabel || ''}`;
    } else {
      cls = 'wait';
      text = status.everConnected ? 'Mistet kontakten med Dota 2' : 'Venter på Dota 2';
    }
  }
  patch(el, `<span class="dot ${cls}"></span><span>${esc(text)}</span>`);
}

const renderState = throttle(() => {
  renderLive();
  renderConn();
  pipUpdate?.(state, status);
});

connect({
  onState: (s) => {
    state = s;
    renderState();
    speaker.handleTips(s.tips);
    syncDraft(s.draft);
  },
  onStatus: (s) => {
    // A new version is running (after an update): load the new pages.
    if (knownVersion && s.version && s.version !== knownVersion) {
      // The pop-out overlay closes with the reload and needs a click to open again: remind the user.
      try {
        if (pipUpdate) sessionStorage.setItem('dotacoach.reopenPip', '1');
      } catch {}
      return location.reload();
    }
    knownVersion = knownVersion || s.version;
    // Dota only reads its GSI config at start-up: after the app asked for more data, say so once.
    if (s.gsiConfigUpdated && s.gsiConnected && !status?.gsiConnected) {
      try {
        if (!sessionStorage.getItem('dotacoach.gsiRestart')) {
          sessionStorage.setItem('dotacoach.gsiRestart', '1');
          toast('Coachen ber nå Dota om mer data (bl.a. nøytrale items). Start Dota på nytt når det passer, så kommer alt med.', 9000);
        }
      } catch {}
    }
    status = s;
    renderUpdate();
    settings = { ...settings, ...s.settings };
    Object.assign(speaker.settings, s.settings || {});
    $('patch').textContent = s.patch ? `patch ${s.patch}` : '';
    if (document.activeElement !== $('role')) $('role').value = settings.role;
    if (document.activeElement !== $('bracket')) $('bracket').value = settings.bracket;
    renderConn();
    if (draftReady) renderVisionLine();
    if (!state?.hero) renderLive();
    if (activeTab === 'setup') renderSetup();
    pipUpdate?.(state, status);
  },
  onReport: (summary) => {
    if (activeTab === 'matches' && openReportId === summary.matchId) return openReport(summary.matchId);
    if (activeTab === 'matches' && !openReportId) return loadMatches();
    $('new-report').classList.remove('hidden');
    toast(`Kampanalysen er klar: ${summary.hero?.dname || ''} fikk karakter ${summary.grade}. Se «Kamper».`, 7000);
    // Right after a match (not in the middle of one) jump straight to the report, like Blitz does.
    if (activeTab === 'live' && (!state || state.matchId === summary.matchId || ['post', 'menu'].includes(state.phase))) {
      openReportId = summary.matchId;
      showTab('matches');
      openReport(summary.matchId);
    }
  },
  onUpdate: (u) => {
    update = u;
    renderUpdate();
    if (activeTab === 'setup') renderUpdateCard();
  },
  onConnection: (ok) => {
    if (!ok) {
      status = null;
      renderConn();
    }
  },
});

// ---------------- Live ----------------
function renderWaiting() {
  const connected = status?.gsiConnected || (!!state?.phase && state.phase !== 'menu' && Date.now() - (state.updatedAt || 0) < 35000);
  const phase = state?.phase;
  let big = '🎮';
  let title = 'Venter på Dota 2';
  let text = 'Start Dota 2, så kobler coachen seg til automatisk. Vil du se hvordan det ser ut? Kjør <code>demo.bat</code> (eller <code>npm run simulate</code>).';
  if (!status) {
    big = '🔌';
    title = 'Får ikke kontakt med coach-serveren';
    text = 'Sjekk at <code>start.bat</code> fortsatt kjører.';
  } else if (connected && phase === 'draft') {
    big = '🧠';
    title = 'Hero-valg pågår';
    const dh = state?.draftHelp;
    text = dh?.picks?.length
      ? `${draftHelpIntro(dh)}${draftPicksHtml(dh.picks.slice(0, 5))}${dh.banPhase && dh.bans?.length ? `<div class="draft-sub">Foreslåtte bans</div>${draftPicksHtml(dh.bans.slice(0, 3), 'ban')}` : ''}<div style="margin-top:10px">Mer detaljer og manuell retting under <a href="#" data-goto="draft">Draft-hjelp</a>.</div>`
      : 'Gå til <a href="#" data-goto="draft">Draft-hjelp</a> og legg inn fiendene. Da får du forslag til hero og items.';
  } else if (connected) {
    big = '✅';
    title = 'Koblet til Dota 2';
    text = 'Coachen er klar. Live-tipsene starter når du er i en kamp.';
  }
  const steps = !connected
    ? `<div class="steps">
        <div class="step ${status?.tokenIsDefault === false ? 'done' : ''}"><div>Kjør <code>setup.bat</code> én gang. Den legger inn GSI-konfigurasjonen i Dota-mappen.</div></div>
        <div class="step"><div>Legg til <code>-gamestateintegration</code> under Startalternativer for Dota 2 i Steam.</div></div>
        <div class="step"><div>Start Dota 2. Statusen nede til venstre blir grønn.</div></div>
      </div>`
    : '';
  patch($('live-waiting'), `<div class="big">${big}</div><h2>${title}</h2><p class="muted">${text}</p>${steps}`);
}

const SRC_TEXT = { gsi: 'fra spillet', screen: 'fra skjermen', manual: 'lagt inn for hånd' };

function draftHelpIntro(dh) {
  const vs = dh.enemies?.length ? `mot ${(dh.enemyNames || dh.enemies).map(esc).join(', ')}` : 'etter meta (ingen fiender kjent ennå)';
  const who = dh.forTeam ? `Du har valgt ${esc(dh.ownHero?.dname || '')}. Forslag til lagkameratene` : `Beste valg for deg som ${esc(ROLE_NAME[settings.role] || `pos ${settings.role}`)}`;
  const src = dh.source ? ` <span class="src-pill ${esc(dh.source)}">Draften ${SRC_TEXT[dh.source] || ''}</span>` : '';
  const needs = dh.needsText ? `<div class="draft-needs">⚠️ ${esc(dh.needsText)}</div>` : '';
  return `${who} ${vs}:${src}${needs}`;
}

// A reason list from the server: [{ text, kind: 'pos' | 'neg' | 'info' }] (or plain strings for bans).
function reasonsHtml(r) {
  const list = (r.reasons || []).map((x) => (typeof x === 'string' ? { text: x } : x));
  if (!list.length) {
    if (r.good?.length) list.push({ text: `Sterk mot ${r.good.join(', ')}`, kind: 'pos' });
    if (r.bad?.length) list.push({ text: `Svak mot ${r.bad.join(', ')}`, kind: 'neg' });
  }
  if (r.winrate != null && list.length < 3) list.push({ text: `${(r.winrate * 100).toFixed(1)} % seier` });
  return list.map((x) => (x.kind === 'pos' || x.kind === 'neg' ? `<span class="${x.kind}">${esc(x.text)}</span>` : esc(x.text))).join(' · ');
}

function draftPicksHtml(picks, kind = '') {
  return `<div class="draft-picks">${picks
    .map((r) => `<div class="sugg ${kind}">${heroImg(r.name, r.dname)}<div><div class="name"><span class="tier ${esc(r.tier)}">${esc(r.tier)}</span> ${esc(r.dname)}</div><div class="why">${reasonsHtml(r)}</div></div></div>`)
    .join('')}</div>`;
}

document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-goto]');
  if (go) {
    e.preventDefault();
    showTab(go.dataset.goto);
  }
});

function renderLive() {
  const live = !!state?.hero && !['menu', 'loading'].includes(state.phase);
  $('live-waiting').classList.toggle('hidden', live);
  $('live-game').classList.toggle('hidden', !live);
  if (!live) return renderWaiting();

  const s = state;
  const h = s.hero;
  const p = s.player;
  const day = s.daytime === null ? '' : s.daytime ? '☀️ Dag' : '🌙 Natt';
  const hero = layout($('c-hero'), 'hero', '<div class="portrait" data-p="img"></div><div data-p="info"></div><div class="statline" data-p="stats"></div>');
  hero('img').classList.toggle('dead', !h.alive);
  patch(hero('img'), heroImg(h.name, h.dname, 'lg'));
  patch(
    hero('info'),
    `<div class="hero-name">${esc(h.dname)} <span class="lvl">Nivå ${h.level ?? '?'}</span>${h.alive ? '' : `<span class="pill">💀 ${h.respawn}s</span>`}</div>
     <div class="meta-row"><span><b class="num">${esc(s.clockText)}</b>${s.paused ? ' ⏸' : ''}</span><span>${day}</span><span>${esc(s.phaseLabel)}</span>
       <span>${esc(s.roleLabel || '')}</span>${s.location ? `<span>📍 ${esc(s.location.label)}</span>` : ''}</div>`,
  );
  patch(
    hero('stats'),
    `<div class="stat"><div class="k">KDA</div><div class="v">${p.kills}/${p.deaths}/${p.assists}</div></div>
     <div class="stat"><div class="k">LH / DN</div><div class="v">${p.lastHits}<small> / ${p.denies}</small></div></div>
     <div class="stat"><div class="k">Gull</div><div class="v gold">${fmtNum(p.gold)}</div></div>
     <div class="stat"><div class="k">GPM</div><div class="v">${p.gpm}</div></div>
     <div class="stat"><div class="k">XPM</div><div class="v">${p.xpm}</div></div>`,
  );

  // The fight meter, the death recap and "Kjøp nå" have their own cards, so their tips are only read aloud here.
  // The death card already says what to buy while dead.
  const deadBuy = s.deathRecap?.whileDead?.buy?.item;
  const tips = s.tips.filter((t) => !t.id.startsWith('fight-') && !t.id.startsWith('death-') && !t.id.startsWith('buy-') && !(deadBuy && t.id === `afford-${deadBuy}`));
  $('c-tipcount').textContent = tips.length ? `${tips.length} aktive` : '';
  if (tips.length) {
    patchList($('c-tips'), tips, (t) => t.key, (t) => `<div class="ico">${t.icon}</div><div>${esc(t.text)}</div>`, (t) => `tip ${t.level}`);
  } else patch($('c-tips'), '<div class="empty">✅ Ingenting som haster akkurat nå. Følg fokuset under.</div>');

  patch(
    $('c-focus'),
    `<h3>Fokus i denne fasen</h3>
     ${s.focus ? `<div class="focus-text"><span class="label-sm">Hva du bør gjøre</span>${esc(s.focus)}</div>` : ''}
     ${s.farm ? `<div class="focus-text"><span class="label-sm">Hvor du bør være / farme</span>${esc(s.farm)}</div>` : ''}`,
  );

  renderFight();
  renderRoute();
  renderDeath();
  renderBuyNow();
  renderNext();
  renderSkills();
  renderNeutral();
  renderBuild();
  renderSituational();
  renderTimers();
  renderPerf();
  renderEnemyTips();
}

function renderFight() {
  const f = state.fight;
  const card = $('c-fight');
  if (state.phase === 'post') {
    card.className = 'card fight-card';
    return patch(card, `<div class="fm-label"><span class="fm-icon">🏁</span><div><div class="fm-word">KAMPEN ER OVER</div><div class="fm-sub">Analysen lages nå</div></div></div><div class="fm-headline">Rapporten med karakter, hva som gikk bra og hva du bør jobbe med dukker opp under «Kamper» om et øyeblikk.</div><div><button class="btn primary" data-goto="matches">📜 Gå til Kamper</button></div>`);
  }
  card.classList.toggle('hidden', !f);
  if (!f) return;
  card.className = `card fight-card ${f.level}`;
  const box = layout(
    card,
    'fight',
    `<div class="fm-label"><span class="fm-icon" data-p="icon"></span><div><div class="fm-word" data-p="word"></div><div class="fm-sub">Fight-meter</div></div></div>
     <div><div class="fm-headline" data-p="head"></div><div class="fm-gauge"><i data-p="marker"></i></div><div class="fm-scale"><span>Trekk deg</span><span>Farm</span><span>Nøytral</span><span>Press</span><span>Kjemp</span></div></div>
     <div class="fm-reasons" data-p="reasons"></div>`,
  );
  patch(box('icon'), f.icon);
  patch(box('word'), esc(f.label));
  patch(box('head'), esc(f.headline));
  box('marker').style.left = `${(f.score + 100) / 2}%`;
  patch(
    box('reasons'),
    f.reasons.length
      ? f.reasons.map((r) => `<div class="fm-reason"><b class="${r.delta > 0 ? 'pos' : 'neg'}">${r.delta > 0 ? '+' : '−'}${Math.abs(r.delta)}</b><span>${esc(r.text)}</span></div>`).join('')
      : '<div class="muted">Ingen sterke signaler akkurat nå.</div>',
  );
}

// The live route: the minimap is built once and then only moved with attribute changes (smooth at 4 updates/s).
let routeMap = null;
const ROUTE_WHY = { timing: 'endret: timing', danger: 'endret: fare', reached: 'neste stopp', better: 'bedre mål', expired: 'nytt mål' };
function renderRoute() {
  const r = state.route;
  routeMap ||= mountRouteMap($('c-route-map'));
  routeMap(state);
  const sub = !r?.target ? '' : r.respawn ? 'mens du er død' : r.changedAt != null && state.clock - r.changedAt < 8 && ROUTE_WHY[r.changeWhy] ? ROUTE_WHY[r.changeWhy] : 'oppdateres live';
  $('c-route-sub').textContent = sub;
  patch($('c-route-steps'), `${stepsHtml(r, { clock: state.clock })}${r?.target ? '<div class="rm-note">Posisjonene er omtrentlige (sone-nivå), og bølgene er et estimat fra klokka.</div>' : ''}`);
}

// "Kjøp nå": item suggestions that adapt to the match (HP/mana, enemies, gold, role, time).
function renderBuyNow() {
  const list = state.liveItems || [];
  const card = $('c-buy');
  card.classList.toggle('hidden', !list.length);
  if (!list.length) return patch(card, '');
  const pr = (p) => (p >= 80 ? 'high' : p >= 60 ? 'mid' : 'low');
  const rows = list
    .map((x) => {
      const alt = x.alt?.length ? `<div class="buy-alt">Eller: ${x.alt.map((a) => esc(a.dname)).join(', ')}</div>` : '';
      const fit = x.fit ? `<div class="buy-alt">${esc(x.fit)}</div>` : '';
      return `<div class="buy ${pr(x.priority)}">${itemImg(x.item, x.dname)}<div class="buy-body"><div class="buy-top"><b>${esc(x.dname)}</b><span class="buy-gold ${x.afford ? 'ok' : ''}">${esc(x.goldText)}</span>${flagBtn('buy', x.item, x.dname)}</div><div class="why">${esc(x.reason)}</div>${alt}${fit}</div></div>`;
    })
    .join('');
  patch(card, `<h3>Kjøp nå <span class="right faint">tilpasses kampen</span></h3>${rows}`);
}

// Death recap: what most likely went wrong, and what to do while dead. Disappears on respawn.
function renderDeath() {
  const d = state.deathRecap;
  const card = $('c-death');
  card.classList.toggle('hidden', !d);
  // While the recap is up, the fight meter only says "dead": the recap takes its place.
  if (d) $('c-fight').classList.add('hidden');
  if (!d) return patch(card, '');
  const facts = [];
  if (d.where) facts.push(`📍 ${esc(d.where.label)}${d.where.night ? ' · natt' : ''}`);
  if (d.hp) facts.push(d.hp.lowFor >= 6 ? `❤️ ${d.hp.lowFor} s på lav HP` : `❤️ ${d.hp.from} % → 0 på ${Math.max(1, d.hp.secs)} s`);
  if (d.fight) facts.push(`Fight-meter: ${esc(d.fight.label)}`);
  if (d.lost) facts.push(`🪙 −${fmtNum(d.lost)} gull`);
  if (d.streak >= 2) facts.push(`💀 ${d.streak} på 5 min`);
  const w = d.whileDead || {};
  const bb = w.buyback ? `<div class="dr-do bb ${w.buyback.advice}"><span>💰</span><span>${esc(w.buyback.text)}</span></div>` : '';
  patch(
    card,
    `<div class="dr-head"><span class="dr-skull">💀</span><div><div class="dr-title">Du døde ${esc(d.clockText)}${d.n ? ` <span class="faint">(${d.n}. gang)</span>` : ''}</div><div class="dr-facts">${facts.map((f) => `<span>${f}</span>`).join('')}</div></div><div class="dr-respawn num">${d.respawn ? `${d.respawn} s` : ''}</div></div>
     <div class="dr-cols">
       <div><span class="label-sm">Hva gikk galt</span><ol class="dr-list">${d.mistakes.map((m) => `<li>${esc(m.text)}</li>`).join('')}</ol></div>
       <div><span class="label-sm">Mens du er død</span>
         ${w.buy ? `<div class="dr-do">${w.buy.item ? itemImg(w.buy.item, w.buy.dname, 'sm') : '<span>🛒</span>'}<span>${esc(w.buy.text)}</span></div>` : ''}
         ${bb}
         ${w.go ? `<div class="dr-do"><span>🧭</span><span>${esc(w.go)}</span></div>` : ''}
       </div>
     </div>`,
  );
}

function renderNext() {
  const s = state;
  const n = s.next;
  if (!n) {
    const msg =
      s.buildStatus === 'loading'
        ? '<span class="spinner"></span> Henter populær build for helten …'
        : s.buildStatus === 'none'
          ? 'Fant ingen build-data (OpenDota er utilgjengelig). Sjekk internett.'
          : 'Du har alle kjerne-itemene i builden. Kjøp situasjonsitems eller luksus-items.';
    return patch($('c-next'), `<h3>Neste item</h3><div class="muted">${msg}</div>`);
  }
  const have = Math.min(s.player.gold, n.remaining);
  const pct = n.remaining > 0 ? Math.round((have / n.remaining) * 100) : 100;
  const missing = Math.max(0, n.remaining - s.player.gold);
  const eta = missing > 0 && s.player.gpm > 0 ? ` · ca. ${Math.max(1, Math.round(missing / s.player.gpm))} min` : '';
  const box = layout(
    $('c-next'),
    'next',
    '<h3>Neste item <span class="right" data-p="full"></span></h3><div class="next-item"><span data-p="img"></span><div><div class="name" data-p="name"></div><div class="muted num" data-p="missing"></div><div class="bar" data-p="bar"><i></i></div></div></div><div class="next-src faint" data-p="src"></div><div data-p="hint"></div>',
  );
  patch(box('full'), n.cost !== n.remaining ? `fullpris ${fmtNum(n.cost)} g` : '');
  patch(box('img'), itemImg(n.name, n.dname, 'lg'));
  patch(box('name'), esc(n.dname));
  patch(box('missing'), missing > 0 ? `Mangler ${fmtNum(missing)} gull${eta}` : '<span style="color:var(--green)">Du har råd. Kjøp nå!</span>');
  box('bar').classList.toggle('green', pct >= 100);
  const h = s.counterHint;
  patch(
    box('hint'),
    h ? `<div class="next-hint">${itemImg(h.item, h.dname, 'sm')}<span>Vurder <b>${esc(h.dname)}</b> først: den svarer på ${esc(h.vs.join(', '))}. ${esc(h.why)}</span></div>` : '',
  );
  patch(box('src'), n.core ? 'Neste item i den populære builden (pro-kamper), et viktig powerspike.' : 'Neste item i den populære builden (pro-kamper).');
  box('bar').firstChild.style.width = `${pct}%`;
}

function renderSkills() {
  const sk = state.skills;
  const card = $('c-skills');
  card.classList.toggle('hidden', !sk);
  if (!sk) return patch(card, '');
  if (!sk.games) {
    const msg = {
      loading: '<span class="spinner"></span> Henter skill-builds fra pro-kamper …',
      none: 'Ingen pro-data for skill-rekkefølge på denne helten ennå.',
    }[state.skillsStatus] ||
      `Fant ingen skill-data for helten akkurat nå${state.skillsError ? ` (${esc(state.skillsError)})` : ''}. Prøver igjen om noen minutter.`;
    return patch(card, `<h3>Evner og talenter</h3><div class="muted">${msg}</div>`);
  }
  const n = sk.next;
  const nextHtml = n
    ? `<div class="next-skill">${skillImg(n, 'lg')}<div>
         <div class="name">${n.talent ? `Talent: ${esc(n.dname)}` : `${esc(n.dname)} <span class="faint">→ nivå ${n.toLevel}</span>`}</div>
         <div class="muted">${n.talent && n.reason ? `Anbefalt: ${esc(n.reason)}` : `${n.pct} % av pro-spillerne${n.exact ? ' med samme build' : ''} tar denne nå`}</div>
         ${n.alternatives?.length ? `<div class="alt muted">Ellers: ${n.alternatives.map((a) => `${esc(a.dname)} ${a.pct} %`).join(' · ')}</div>` : ''}
       </div></div>`
    : sk.unspent > 0
      ? `<div class="muted">Du har ${sk.unspent} ubrukt${sk.unspent > 1 ? 'e' : ''} poeng, men pro-kampene sier ikke noe sikkert om akkurat dette steget. Se rekkefølgen under.</div>`
      : '<div class="muted">Ingen ubrukte poeng. Du får neste råd når du går opp i nivå.</div>';
  const spent = sk.spent ?? Math.max(0, (state.hero?.level || 0) - (n ? 1 : 0));
  const strip = sk.typical?.length
    ? `<div class="subhead">Vanlig rekkefølge hos pro-spillere</div><div class="skill-strip">${sk.typical
        .map((t, i) => `<div class="st ${i < spent ? 'done' : i === spent ? 'now' : ''}" title="${esc(`${i + 1}: ${t.dname} (${t.pct} %)`)}">${skillImg(t, 'sm')}<span>${i + 1}</span></div>`)
        .join('')}</div>`
    : '';
  const t = sk.talent;
  const talent = t
    ? `<div class="subhead">Talent nivå ${t.level}${t.open ? ' – velg nå' : ' – snart'}</div>${t.options
        .map((o) => choiceRow('<span class="aimg sm talent">★</span>', o.dname, o.winPct != null ? `${o.winPct} % seier med dette` : '', o.pct, o.name === t.pick, false))
        .join('')}<div class="muted" style="font-size:12.5px;margin-top:6px">Anbefalt fordi: ${esc(t.reason)}.${t.hint ? ` ${esc(t.hint)}` : ''}</div>`
    : '';
  patch(card, `<h3>Evner og talenter <span class="right faint">${sk.games} pro-kamper</span></h3>${nextHtml}${talent}${strip}`);
}

function choiceRow(img, name, sub, pct, pick, taken) {
  return `<div class="choice ${taken ? 'taken' : pick ? 'pick' : ''}">${img}<div><div class="nm">${esc(name)}${taken ? '<span class="badge-taken">Valgt</span>' : pick ? '<span class="badge-pick">Anbefalt</span>' : ''}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}${pct != null ? `<div class="bar blue"><i style="width:${Math.max(2, pct)}%"></i></div>` : ''}</div><span class="pct">${pct != null ? `${pct} %` : ''}</span></div>`;
}

function renderNeutral() {
  const sk = state.skills;
  const card = $('c-neutral');
  const n = sk?.neutral;
  const pro = sk?.proNeutrals;
  card.classList.toggle('hidden', !n && !pro);
  if (n) {
    const arts = n.artifacts.map((a) => choiceRow(itemImg(a.name, a.dname, 'sm'), a.dname, [a.stats, a.winPct != null ? `${a.winPct} % seier` : ''].filter(Boolean).join(' · '), a.pct, a.name === n.pickArtifact, a.selected)).join('');
    const ench = n.enchantments.map((e) => choiceRow(itemImg(e.name, e.dname, 'sm'), e.dname, e.stats, null, e.name === n.pickEnchantment, e.selected)).join('');
    return patch(
      card,
      `<h3>Nøytralt item <span class="right faint">tier ${n.tier}${n.madstone != null ? ` · ${n.madstone} madstone` : ''}</span></h3>
       ${arts ? `<div class="subhead">Artefakt <span class="faint">(% = andel av pro-spillerne på helten)</span></div>${arts}` : ''}
       ${ench ? `<div class="subhead">Fortryllelse</div>${ench}` : ''}
       <div class="muted" style="font-size:12.5px;margin-top:6px">Artefakt: ${esc(n.artifactReason)}. Fortryllelse: ${esc(n.enchantmentReason)}.</div>`,
    );
  }
  if (pro) {
    const arts = (pro.items || [])
      .map((x, i) => choiceRow(itemImg(x.name, x.dname, 'sm'), x.dname, [x.stats, x.winPct != null ? `${x.winPct} % seier` : ''].filter(Boolean).join(' · '), x.pct, i === 0, false))
      .join('');
    const ench = (pro.enchantments || []).map((e, i) => choiceRow(itemImg(e.name, e.dname, 'sm'), e.dname, e.stats, null, i === 0, false)).join('');
    return patch(
      card,
      `<h3>Nøytrale items <span class="right faint">tier ${pro.tier}${pro.source === 'pro' ? ' · pro-spillere' : ''}</span></h3>
       ${arts ? `<div class="subhead">Beste artefakter for helten din${pro.source === 'pro' ? ' <span class="faint">(% = andel pro-spillere)</span>' : ''}</div>${arts}` : ''}
       ${ench ? `<div class="subhead">Fortryllelse</div>${ench}` : ''}
       <div class="muted" style="font-size:12.5px;margin-top:6px">${pro.source === 'pro' ? 'Artefaktene er sortert etter hva pro-spillere bruker.' : 'Sortert etter hva statsene gir helten og rollen din.'}${pro.enchantmentReason ? ` Fortryllelsen ${esc(pro.enchantmentReason)}.` : ''} Valgene fra spillet dukker opp her når du lager et nøytralt item.</div>`,
    );
  }
  patch(card, '');
}

function buildItems(list, owned, next) {
  return list
    .map((it) => `<span class="item-chip ${owned.has(it.name) ? 'owned' : ''} ${next === it.name ? 'next' : ''}">${itemImg(it.name, it.dname, 'sm')}</span>`)
    .join('');
}

function renderBuild() {
  const b = state.build;
  if (!b) return patch($('c-build'), `<h3>Build</h3><div class="muted">${state.buildStatus === 'loading' ? '<span class="spinner"></span> Laster …' : 'Ingen build-data tilgjengelig.'}</div>`);
  const owned = new Set(b.owned);
  const next = state.next?.name;
  const row = (lbl, list) => (list?.length ? `<div class="build-row"><span class="lbl">${lbl}</span><div class="items">${buildItems(list, owned, next)}</div></div>` : '');
  patch(
    $('c-build'),
    `<h3>Populær build <span class="right faint">fra pro-kamper (OpenDota)</span></h3>
     <div class="muted ci-sub">Det pro-spillere på ${esc(state.hero?.dname || 'helten')} kjøper oftest i hver fase, det mest kjøpte først. Builden tar ikke hensyn til fiendene: se «Mot fiendelaget» og «Kjøp nå».</div>
     ${row('Start', b.start)}${row('Tidlig', b.early)}${row('Mid', b.mid)}${row('Sent', b.late)}`,
  );
}

function renderSituational() {
  const list = state.counterItems || [];
  if (!state.enemies?.length) {
    return patch($('c-sit'), '<h3>Mot fiendelaget</h3><div class="muted">Fiendene kommer fra draften (automatisk) eller fra <a href="#" data-goto="draft">Draft-hjelp</a>. Da får du items mot akkurat dem.</div>');
  }
  const role = ROLE_NAME[state.role] || '';
  patch(
    $('c-sit'),
    `<h3>Mot fiendelaget <span class="right">${state.enemies.map((e) => heroImg(e.name, e.dname, 'xs')).join(' ')}</span></h3>
     <div class="muted ci-sub">For ${esc(state.hero?.dname || 'helten din')} som ${esc(role)}. Sortert etter hvor mange av fiendene itemet svarer på.</div>
     ${list.length ? counterItemsHtml(list) : '<div class="muted">Ingen items i kunnskapsbasen passer helten og rollen din mot dette laget. Følg builden.</div>'}
     ${enemyBreakdownHtml(state.enemyBreakdown, 'eb-live')}`,
  );
}

function renderTimers() {
  $('c-timers-card').classList.toggle('hidden', settings.showTimers === false);
  const t = settings.showTimers === false ? [] : state.timers || [];
  patch(
    $('c-timers'),
    t.length
      ? t.map((x) => `<div class="timer ${x.in <= 30 ? 'soon' : ''}"><div class="k">${esc(x.label)}</div><div class="v">${fmtClock(x.in)}</div></div>`).join('')
      : '<div class="muted">Timerne starter når kampen begynner.</div>',
  );
}

function pctRow(label, value, display) {
  if (value == null) return '';
  const pct = Math.round(value * 100);
  const cls = pct >= 70 ? 'green' : pct >= 40 ? 'blue' : 'red';
  return `<div class="perf-row"><span class="muted">${label}</span><div class="bar ${cls}"><i style="width:${Math.max(3, pct)}%"></i></div><span class="num">${display}</span></div>`;
}

function renderPerf() {
  const pf = state.perf || {};
  const rows = [pctRow('GPM', pf.gpmPct, `${Math.round((pf.gpmPct ?? 0) * 100)}. pst`), pctRow('XPM', pf.xpmPct, `${Math.round((pf.xpmPct ?? 0) * 100)}. pst`), pctRow('LH/min', pf.lhPct, `${Math.round((pf.lhPct ?? 0) * 100)}. pst`)].join('');
  patch(
    $('c-perf'),
    `<h3>Prestasjon <span class="right faint">mot andre ${esc(state.hero.dname)}-spillere</span></h3>
     ${rows || '<div class="muted">Sammenligningen starter etter 10 minutter.</div>'}
     ${pf.lhAt10 != null ? `<div class="muted" style="margin-top:8px">Last hits ved 10:00: <b style="color:var(--text)">${pf.lhAt10}</b></div>` : ''}`,
  );
}

function renderEnemyTips() {
  const tips = state.enemyTips || [];
  $('c-enemy').classList.toggle('hidden', !tips.length);
  if (!tips.length) return patch($('c-enemy'), '');
  patch(
    $('c-enemy'),
    `<h3>Husk mot fiendene</h3>${tips.map((t) => `<div class="enemy-tip">${heroImg(t.hero, heroByName.get(t.hero)?.dname || t.hero, 'xs')}<span>${esc(t.text)}</span></div>`).join('')}`,
  );
}

// ---------------- Matches and post-game reports ----------------
const RESULT = { win: ['Seier', 'win'], loss: ['Tap', 'loss'], unknown: ['Ukjent', 'unknown'] };
const fmtDate = (iso) => {
  try {
    return new Date(iso).toLocaleString('nb-NO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
};
const meterClass = (score) => (score >= 72 ? 'good' : score >= 60 ? 'ok' : score >= 45 ? 'warn' : 'bad');

async function loadMatches() {
  $('match-report').classList.add('hidden');
  const list = $('matches-list');
  list.classList.remove('hidden');
  list.innerHTML = '<div class="card"><span class="spinner"></span> Henter kamper …</div>';
  let data;
  try {
    data = await api('/api/matches');
  } catch (err) {
    list.innerHTML = `<div class="card"><div class="notice warn">${esc(err.message)}</div></div>`;
    return;
  }
  if (!data.matches.length) {
    list.innerHTML = `<div class="waiting"><div class="big">📜</div><h2>Ingen kamper analysert ennå</h2>
      <p class="muted">Spill en kamp med coachen åpen. Når kampen er ferdig får du en rapport med karakter, hva som gikk bra og dårlig, og hva du bør jobbe med. Vil du se et eksempel, kjør <code>demo.bat</code>.</p></div>`;
    return;
  }
  const tr = data.trends;
  const fmt1 = (v) => (v == null ? '–' : (Math.round(v * 10) / 10).toLocaleString('nb-NO'));
  const common = tr.common.length
    ? `<div style="margin-top:14px"><span class="label-sm">Det du oftest bør jobbe med</span><div class="tip-cards">${tr.common
        .map((c) => `<div class="tip-card"><div><b>${esc(c.title)} <span class="faint">(${c.count} av ${tr.games} kamper)</span></b><span class="muted">${esc(c.text)}</span></div></div>`)
        .join('')}</div></div>`
    : '<p class="muted" style="margin:14px 0 0">Ingen feil går igjen i flere kamper ennå. Bra!</p>';
  list.innerHTML = `<div class="grid matches-grid">
    <div class="col">
      <div class="card"><h3>Trend <span class="right faint">siste ${tr.games} kamper</span></h3>
        <div class="trend-stats">
          <div class="stat"><div class="k">Snittscore</div><div class="v">${tr.avgScore}</div></div>
          <div class="stat"><div class="k">Vinnerrate</div><div class="v">${tr.winrate == null ? '–' : `${Math.round(tr.winrate * 100)} %`}</div></div>
          <div class="stat"><div class="k">Dødsfall</div><div class="v">${fmt1(tr.avgDeaths)}</div></div>
          <div class="stat"><div class="k">LH ved 10</div><div class="v">${fmt1(tr.avgLhAt10)}</div></div>
        </div>
        <div style="margin-top:14px"><span class="label-sm">Score per kamp</span><div id="score-cols"></div></div>
        ${common}
      </div>
    </div>
    <div class="col"><div class="card"><h3>Kamphistorikk</h3>${data.matches
      .map((m) => {
        const [rt, rc] = RESULT[m.result] || RESULT.unknown;
        return `<div class="match-row" data-match="${esc(m.matchId)}">${heroImg(m.hero?.name, m.hero?.dname)}
          <span class="grade ${m.grade}">${m.grade}</span>
          <div><b>${esc(m.hero?.dname || '')}</b> <span class="result ${rc}">${rt}</span><div class="muted" style="font-size:12.5px">${fmtDate(m.date)} · ${fmtClock(m.duration)} · Pos ${m.role}</div></div>
          <div class="num" style="text-align:right">${m.kda.join('/')}<div class="muted" style="font-size:12px">KDA</div></div>
          <div class="num" style="text-align:right">${m.score}<div class="muted" style="font-size:12px">score</div></div></div>`;
      })
      .join('')}</div></div></div>`;
  scoreColumns($('score-cols'), tr.scores);
}

$('matches-list').addEventListener('click', (e) => {
  const row = e.target.closest('[data-match]');
  if (!row) return;
  openReportId = row.dataset.match;
  openReport(openReportId);
});

async function openReport(id) {
  $('matches-list').classList.add('hidden');
  const box = $('match-report');
  box.classList.remove('hidden');
  box.innerHTML = '<div class="card"><span class="spinner"></span> Laster rapport …</div>';
  let r;
  try {
    r = await api(`/api/matches/${encodeURIComponent(id)}`);
  } catch (err) {
    box.innerHTML = `<div class="card"><div class="notice warn">${esc(err.message)}</div></div>`;
    return;
  }
  renderReport(r);
}

// ---------------- Dota Plus-style details (parsed OpenDota match) ----------------
const DMG_WORD = { physical: 'fysisk', magical: 'magisk', pure: 'ren', unknown: 'ukjent' };
const n0 = (v) => Number(v) || 0;
const pctOf = (r) => `${n0(r.pct)} %`;
const valPct = (value, pct) => `<b>${fmtNum(n0(value))}</b><span class="faint">${n0(pct)} %</span>`;

// Horizontal bars, longest = the biggest row. name/text return escaped HTML.
function barList(rows, { name, value = (r) => r.value, text, cls = () => '', tip = () => '', sub = () => '' }) {
  const max = Math.max(1, ...rows.map((r) => n0(value(r))));
  return `<div class="hb-list">${rows
    .map(
      (r) => `<div class="hb" title="${esc(tip(r))}">
        <div class="hb-top"><span class="hb-name">${name(r)}</span><span class="hb-val num">${text(r)}</span></div>
        <div class="hb-bar"><i class="${esc(cls(r))}" style="width:${Math.max(1.5, (n0(value(r)) / max) * 100).toFixed(1)}%"></i></div>${sub(r)}</div>`,
    )
    .join('')}</div>`;
}

const dmgKey = (t) => (DMG_WORD[t] ? t : 'unknown');
const dmgTag = (t) => `<span class="dmg-tag"><i class="sw ${dmgKey(t)}"></i>${DMG_WORD[dmgKey(t)]}</span>`;
// Icon in a fixed-width slot, then the text (which may wrap), so every row's text lines up.
const nameCell = (icon, label) => `<span class="hb-ico" aria-hidden="true">${icon}</span><span class="hb-label">${label}</span>`;
const heroName = (r) => nameCell(heroImg(r.name, r.dname, 'xs'), esc(r.dname));
const unitName = (r) => (r.kind === 'hero' ? heroName(r) : nameCell(r.kind === 'roshan' ? '🐲' : r.kind === 'tower' ? '🏰' : '•', esc(r.dname)));

function sourceName(s, { showHero }) {
  const icon = s.kind === 'item' ? itemImg(s.key, s.dname, 'sm') : s.kind === 'ability' ? abilityImg(s.key, s.dname, 'sm') : s.kind === 'attack' ? '⚔' : '…';
  const who = showHero && s.heroDname ? ` <span class="faint">· ${esc(s.heroDname)}</span>` : '';
  return nameCell(icon, `${esc(s.dname)}${who}${s.kind === 'rest' ? '' : ` ${dmgTag(s.dmg)}`}`);
}

function sourceBars(block, { showHero }) {
  return barList(block.rows, {
    name: (s) => sourceName(s, { showHero }),
    text: (s) => valPct(s.value, s.pct),
    cls: (s) => (s.kind === 'rest' ? 'unknown' : dmgKey(s.dmg)),
    tip: (s) => `${s.dname}${s.heroDname ? ` (${s.heroDname})` : ''}: ${fmtNum(n0(s.value))} skade, ${pctOf(s)}${s.kind === 'rest' ? '' : `, ${DMG_WORD[dmgKey(s.dmg)]} skade`}`,
  });
}

function heroBars(block, what) {
  return barList(block.rows, {
    name: unitName,
    text: (r) => valPct(r.value, r.pct),
    cls: (r) => (r.kind === 'hero' ? 'amount' : 'unknown'),
    tip: (r) => `${r.dname}: ${fmtNum(n0(r.value))} ${what} (${pctOf(r)})`,
    sub: (r) => (r.parts?.length ? `<div class="hb-sub">${r.parts.map((p) => `${esc(p.dname)} ${fmtNum(n0(p.value))}`).join(' · ')}</div>` : ''),
  });
}

function countBars(block, unitWord) {
  return barList(block.rows, {
    name: unitName,
    value: (r) => r.count,
    text: (r) => `<b>${n0(r.count)}</b><span class="faint">${n0(r.count) === 1 ? unitWord[0] : unitWord[1]}</span>`,
    cls: () => 'amount',
    tip: (r) => `${r.dname}: ${n0(r.count)} ${n0(r.count) === 1 ? unitWord[0] : unitWord[1]}`,
  });
}

function reasonBars(block, cls) {
  return barList(block.rows, {
    name: (r) => `<span class="hb-label">${esc(r.label)}</span>`,
    text: (r) => valPct(r.value, r.pct),
    cls: () => cls,
    tip: (r) => `${r.label}: ${fmtNum(n0(r.value))} (${pctOf(r)})`,
  });
}

function dpBlock(title, right, body) {
  if (!body) return '';
  return `<section class="dp-block"><h4><span>${title}</span>${right ? `<span class="faint num">${right}</span>` : ''}</h4>${body}</section>`;
}

function dpGroup(title, blocks) {
  const html = blocks.filter(Boolean).join('');
  return html ? `<div class="dp-group"><div class="label-sm">${title}</div><div class="dp-grid">${html}</div></div>` : '';
}

function renderDetails(d, r) {
  const st = d.stats || {};
  const tiles = [];
  const tile = (k, v, s = '') => tiles.push(`<div class="stat"><div class="k">${k}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`);
  if (st.maxHit) tile('Største treff', fmtNum(n0(st.maxHit.value)), `${esc(st.maxHit.source?.dname || '')}${st.maxHit.target ? ` mot ${esc(st.maxHit.target.dname)}` : ''}`);
  if (st.stuns != null) tile('Stuns', `${n0(st.stuns).toLocaleString('nb-NO')}<small> s</small>`, 'på fiendene');
  if (st.teamfight != null) tile('Teamfights', `${Math.round(n0(st.teamfight) * 100)}<small> %</small>`, 'deltakelse');
  if (st.runes) tile('Runer', n0(st.runes.total), esc((st.runes.rows || []).map((x) => `${x.label} ${x.count}`).join(', ')));
  if (st.buybacks != null) tile('Buybacks', n0(st.buybacks));
  if (st.timeDead != null) tile('Tid død', fmtClock(st.timeDead), r.duration ? `${Math.round((n0(st.timeDead) / r.duration) * 100)} % av kampen` : '');
  if (st.lhAt10 != null) tile('LH / DN ved 10', `${n0(st.lhAt10)}<small> / ${n0(st.dnAt10)}</small>`);
  if (st.laneEfficiency != null) tile('Lane-effektivitet', `${n0(st.laneEfficiency)}<small> %</small>`);

  const types = d.damageTypes;
  const typeBody = types
    ? `<div class="stack-bar" role="img" aria-label="${esc(types.rows.map((t) => `${t.label} ${t.pct} %`).join(', '))}">${types.rows
        .map((t) => `<i class="${esc(t.key)}" style="flex-grow:${n0(t.value)}" title="${esc(`${t.label}: ${fmtNum(n0(t.value))} (${pctOf(t)})`)}"></i>`)
        .join('')}</div>
       <div class="stack-legend">${types.rows.map((t) => `<span><i class="sw ${esc(t.key)}"></i>${esc(t.label)} <b class="num">${n0(t.pct)} %</b></span>`).join('')}</div>`
    : '';

  const gold = d.gold;
  const goldBody = gold
    ? reasonBars(gold, 'gold') + (gold.lost || gold.buyback ? `<div class="hb-sub" style="margin-top:8px">Tapt ved dødsfall: ${fmtNum(n0(gold.lost))} · Brukt på buyback: ${fmtNum(n0(gold.buyback))}</div>` : '')
    : '';
  const uses = d.uses?.length
    ? barList(d.uses, {
        name: (u) => nameCell(u.kind === 'item' ? itemImg(u.key, u.dname, 'sm') : abilityImg(u.key, u.dname, 'sm'), esc(u.dname)),
        value: (u) => u.count,
        text: (u) => `<b>${n0(u.count)}</b><span class="faint">${n0(u.count) === 1 ? 'gang' : 'ganger'}</span>`,
        cls: () => 'amount',
        tip: (u) => `${u.dname}: brukt ${n0(u.count)} ${n0(u.count) === 1 ? 'gang' : 'ganger'}`,
      })
    : '';
  const buys = d.purchases?.length
    ? `<div class="dp-buys">${d.purchases.map((p) => `<div class="dp-buy" title="${esc(p.dname)}">${itemImg(p.name, p.dname)}<span class="num">${fmtClock(p.t)}</span></div>`).join('')}</div>`
    : '';

  return `<div class="card dp-card" style="margin-top:16px">
    <h3>📊 Detaljert statistikk (som Dota Plus) <span class="right faint">fra OpenDota-analysen av replayen</span></h3>
    ${d.insights?.length ? `<div class="tips dp-insights">${d.insights.map((i) => `<div class="tip warn"><div class="ico">💡</div><div><b>${esc(i.label)}:</b> ${esc(i.text)}</div></div>`).join('')}</div>` : ''}
    ${tiles.length ? `<div class="trend-stats dp-tiles">${tiles.join('')}</div>` : ''}
    ${dpGroup('Skade du tok', [
      d.damageTaken && dpBlock('Skade tatt fra helter', fmtNum(n0(d.damageTaken.total)), heroBars(d.damageTaken, 'skade')),
      d.damageTakenBy && dpBlock('Skade tatt fra evner/items', '', sourceBars(d.damageTakenBy, { showHero: true })),
      (types || d.killedBy) &&
        `<div class="col dp-col">${types ? dpBlock('Skadetype', '', typeBody) : ''}${d.killedBy ? dpBlock('Drept av', `${n0(d.killedBy.total)} dødsfall`, countBars(d.killedBy, ['gang', 'ganger'])) : ''}</div>`,
    ])}
    ${dpGroup('Skade du ga', [
      d.damageDealt && dpBlock('Skade gitt til helter', fmtNum(n0(d.damageDealt.total)), heroBars(d.damageDealt, 'skade')),
      d.damageDealtBy && dpBlock('Skade gitt med evner', '', sourceBars(d.damageDealtBy, { showHero: false })),
      d.kills && dpBlock('Du drepte', `${n0(d.kills.total)} kills`, countBars(d.kills, ['gang', 'ganger'])),
    ])}
    ${dpGroup('Gull, XP og bruk', [
      gold && dpBlock('Gullkilder', fmtNum(n0(gold.total)), goldBody),
      d.xp && dpBlock('XP-kilder', fmtNum(n0(d.xp.total)), reasonBars(d.xp, 'xp')),
      (uses || buys) && `<div class="col dp-col">${dpBlock('Mest brukte evner/items', '', uses)}${dpBlock('Nøkkelkjøp', '', buys)}</div>`,
    ])}
  </div>`;
}

const DETAILS_HINT =
  'Skade tatt fra hver helt og evne, skadetyper, gull- og XP-kilder, største treff og mer kommer når OpenDota har analysert replayen. Coachen ber om analysen etter kampen og henter den automatisk (vanligvis innen 5–30 min).';

function renderReport(r) {
  const [rt, rc] = RESULT[r.result] || RESULT.unknown;
  const st = r.stats;
  const pctTxt = (p) => (p == null ? '' : ` <span class="faint">(${Math.round(p * 100)}. pst)</span>`);
  const od = r.opendota;
  const odCard = od
    ? `<div class="card"><h3>Fra OpenDota <span class="right faint">${od.parsed ? 'full analyse' : 'grunndata'}</span></h3>
        <div class="trend-stats">
          ${od.heroDamage != null ? `<div class="stat"><div class="k">Hero damage</div><div class="v">${fmtNum(od.heroDamage)}<small> #${od.teamRank.heroDamage} på laget</small></div></div>` : ''}
          ${od.towerDamage != null ? `<div class="stat"><div class="k">Tårnskade</div><div class="v">${fmtNum(od.towerDamage)}<small> #${od.teamRank.towerDamage}</small></div></div>` : ''}
          ${od.netWorth != null ? `<div class="stat"><div class="k">Net worth</div><div class="v">${fmtNum(od.netWorth)}<small> #${od.teamRank.netWorth}</small></div></div>` : ''}
          ${od.obsPlaced != null ? `<div class="stat"><div class="k">Observers</div><div class="v">${od.obsPlaced}</div></div>` : ''}
        </div>
        <div class="list-check" style="margin-top:12px">${od.good.map((t) => `<div><span>✅</span><span>${esc(t)}</span></div>`).join('')}${od.bad.map((t) => `<div><span>⚠️</span><span>${esc(t)}</span></div>`).join('')}</div>
      </div>`
    : `<div class="card"><h3>Fra OpenDota</h3><p class="muted" style="margin:0 0 10px">Hero damage, tårnskade, wards og detaljert statistikk (som i Dota Plus) hentes fra OpenDota når kampen er tilgjengelig der (vanligvis 5–15 min etter kampen, og bare hvis «Expose Public Match Data» er på i Dota).</p><button class="btn" data-od-refresh>↻ Hent nå</button></div>`;
  const detailsCard = od?.details
    ? renderDetails(od.details, r)
    : od
      ? `<div class="card" style="margin-top:16px"><h3>📊 Detaljert statistikk (som Dota Plus)</h3><p class="muted" style="margin:0 0 10px">${esc(DETAILS_HINT)}</p><button class="btn" data-od-refresh>↻ Hent nå</button></div>`
      : '';

  $('match-report').innerHTML = `
    <div style="margin-bottom:14px"><button class="btn" id="report-back">← Alle kamper</button></div>
    <div class="card report-head">
      ${heroImg(r.hero?.name, r.hero?.dname, 'lg')}
      <div><div class="hero-name">${esc(r.hero?.dname || '')} <span class="result ${rc}">${rt}</span></div>
        <div class="meta-row"><span>Pos ${r.role}</span><span>${fmtClock(r.duration)}</span><span>${fmtDate(r.date)}</span><span>KDA <b>${st.kills}/${st.deaths}/${st.assists}</b></span><span>LH <b>${st.lastHits}</b></span><span>GPM <b>${st.gpm}</b>${pctTxt(st.gpmPct)}</span><span>XPM <b>${st.xpm}</b>${pctTxt(st.xpmPct)}</span>${st.kp != null ? `<span>Kill-deltakelse <b>${Math.round(st.kp * 100)} %</b></span>` : ''}</div></div>
      <div class="report-score"><div class="hero-figure">${r.score}<small>/100</small></div><span class="grade lg ${r.grade}">${r.grade}</span></div>
    </div>
    <div class="card" style="margin-top:16px"><h3>Karakter per område</h3><div class="cat-tiles">${r.categories
      .map((c) => `<div class="cat-tile"><div class="top"><span>${esc(c.label)}</span><span class="grade sm ${c.grade}">${c.grade}</span></div><div class="meter ${meterClass(c.score)}"><i style="width:${Math.max(3, c.score)}%"></i></div><div class="muted num" style="font-size:12px;margin-top:5px">${c.score}/100</div></div>`)
      .join('')}</div></div>
    <div class="grid report-cols" style="margin-top:16px">
      <div class="card"><h3>✅ Dette gikk bra</h3><div class="list-check">${r.good.length ? r.good.map((g) => `<div><span>✅</span><span>${esc(g.text)}</span></div>`).join('') : '<div class="muted">Ingen klare styrker denne gangen.</div>'}</div></div>
      <div class="card"><h3>⚠️ Dette kan bli bedre</h3><div class="list-check">${r.bad.length ? r.bad.map((g) => `<div><span>⚠️</span><span>${esc(g.text)}</span></div>`).join('') : '<div class="muted">Ingen store feil. Bra jobba!</div>'}</div></div>
    </div>
    <div class="card" style="margin-top:16px"><h3>🎯 Fokus til neste kamp</h3><div class="tip-cards">${r.tips.map((t) => `<div class="tip-card"><div><b>${esc(t.title)}</b><span class="muted">${esc(t.text)}</span></div></div>`).join('')}</div></div>
    <div class="grid report-cols" style="margin-top:16px">
      <div class="card"><h3>Last hits over tid</h3>${r.charts.lhTargetPerMin ? '<div class="legend"><span><i></i>Du</span><span><i class="ref"></i>Mål</span></div>' : ''}<div class="chart" id="ch-lh"></div></div>
      <div class="card"><h3>Gull i lomma (ubrukt)</h3><div class="legend"><span><i></i>Ubrukt gull</span><span><i class="ref"></i>Grense før du bør kjøpe</span></div><div class="chart" id="ch-gold"></div></div>
    </div>
    <div class="grid report-cols" style="margin-top:16px">
      <div class="card"><h3>Hvor du døde</h3>${r.deaths.length ? `<div id="death-map"></div><div class="list-check" style="margin-top:12px">${r.deaths.map((d) => `<div><span class="num">${d.n}.</span><span><b class="num">${fmtClock(d.t)}</b> ${esc(d.label || '')}${d.why.length ? ` <span class="muted">– ${esc(d.why.join(', '))}</span>` : ''}</span></div>`).join('')}</div>` : '<div class="muted">Du døde ikke i det hele tatt. Sterkt!</div>'}</div>
      <div class="col">
        <div class="card"><h3>Viktige øyeblikk</h3>${r.moments.length ? r.moments.map((m) => `<div class="moment"><span class="t">${fmtClock(m.t)}</span><span>${m.icon}</span><span>${esc(m.text)}</span></div>`).join('') : '<div class="muted">Ingen registrert.</div>'}</div>
        <div class="card"><h3>Item-timinger</h3>${r.items.length ? r.items.map((it) => `<div class="item-time">${itemImg(it.name, it.dname, 'sm')}<span>${esc(it.dname)}${it.expected ? ` <span class="faint">vanlig ca. ${fmtClock(it.expected)}</span>` : ''}</span><b class="num">${fmtClock(it.t)}</b></div>`).join('') : '<div class="muted">Ingen items registrert.</div>'}</div>
        ${odCard}
      </div>
    </div>
    ${detailsCard}`;

  if (r.charts.lh.length) {
    lineChart($('ch-lh'), {
      points: r.charts.lh,
      name: 'Last hits',
      ref: r.charts.lhTargetPerMin ? { name: 'Mål', at: (t) => Math.max(0, (r.charts.lhTargetPerMin * (t - 30)) / 60) } : null,
    });
  }
  if (r.charts.gold.length) {
    lineChart($('ch-gold'), { points: r.charts.gold, name: 'Ubrukt gull', ref: { name: 'Grense', at: () => r.charts.unspentLimit } });
  }
  if (r.deaths.length) deathMap($('death-map'), r.deaths, r.team);
  $('report-back').addEventListener('click', () => {
    openReportId = null;
    loadMatches();
  });
  for (const btn of $('match-report').querySelectorAll('[data-od-refresh]')) {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Henter …';
      try {
        const res = await api(`/api/matches/${encodeURIComponent(r.matchId)}/opendota`, {});
        if (!res.found) toast('Kampen er ikke tilgjengelig på OpenDota ennå. Prøv igjen om noen minutter.');
        else {
          if (!res.report.opendota?.details) toast('OpenDota har ikke analysert replayen ennå. Prøv igjen om noen minutter.');
          return renderReport(res.report);
        }
      } catch (err) {
        toast(`Klarte ikke å hente: ${err.message}`);
      }
      btn.disabled = false;
      btn.textContent = '↻ Hent nå';
    });
  }
}

// ---------------- Heroes ----------------
async function loadHeroes() {
  if (heroes.length) return;
  const data = await api('/api/heroes');
  heroes = data.heroes;
  heroByName = new Map(heroes.map((h) => [h.name, h]));
}

// ---------------- Draft ----------------
const draft = { enemies: [], allies: [], bans: [], mode: 'enemies', auto: new Set(), removed: new Set(), autoAt: 0, rev: 0, sources: {}, source: null };
let draftInFlight = 0; // POSTs not answered yet: a state from the server may be older than the user's edit
const LIMITS = { enemies: 5, allies: 4, bans: 14 };
const GROUP_LABEL = { enemies: ['Fiender', 'motstanderlaget'], allies: ['Ditt lag', 'lagkameratene'], bans: ['Bans', 'bannede heroes'] };
let draftReady = false;
let draftTimer = null;
let draftSeq = 0;

async function initDraft() {
  if (draftReady) return;
  draftReady = true;
  await loadHeroes();
  try {
    applyServerDraft(await api('/api/draft'));
  } catch {
    // start empty
  }
  renderSlots();
  renderHeroGrid();
  pushDraft();
  $('hero-search').addEventListener('input', renderHeroGrid);
  $('hero-search').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const taken = new Set([...draft.enemies, ...draft.allies, ...draft.bans]);
    const top = searchHeroes(e.target.value).find((h) => !taken.has(h.name));
    if (top) {
      addHero(top.name);
      e.target.value = '';
      renderHeroGrid();
    }
  });
  $('draft-reset').addEventListener('click', () => {
    draft.enemies = [];
    draft.allies = [];
    draft.bans = [];
    draft.auto = new Set();
    draft.removed = new Set();
    draft.mode = 'enemies';
    draft.reset = true;
    renderSlots();
    renderHeroGrid();
    pushDraft();
  });
  $('vision-line').addEventListener('change', (e) => {
    if (e.target.matches('[data-vision-toggle]')) saveSettings({ vision: e.target.checked }).then(renderVisionLine);
    if (e.target.matches('[data-vision-auto]')) saveSettings({ visionAuto: e.target.checked }).then(() => fetchSuggestions());
  });
  $('vision-line').addEventListener('click', async (e) => {
    const ok = e.target.closest('[data-accept]');
    const no = e.target.closest('[data-reject]');
    const all = e.target.closest('[data-accept-all]');
    if (ok || no || all) {
      const p = draft.pending || {};
      const body = all ? { accept: [...(p.enemies || []), ...(p.allies || [])] } : ok ? { accept: [ok.dataset.accept] } : { reject: [no.dataset.reject] };
      try {
        const r = await api('/api/draft/confirm', body);
        applyServerDraft(r.draft);
        renderSlots();
        renderHeroGrid();
        renderVisionLine();
        fetchSuggestions();
      } catch (err) {
        toast(err.message);
      }
      return;
    }
    if (!e.target.closest('[data-vision-debug]')) return;
    try {
      const r = await api('/api/vision/debug', {});
      toast(r.active ? 'Tar et skjermbilde av draften. Mappen åpnes om et øyeblikk – dra bildet inn i chatten med Claude.' : 'Desktop-appen kjører ikke, så det finnes ikke noe skjermbilde å ta.', 6000);
      if (r.active) setTimeout(() => api('/api/vision/open-debug', {}).catch(() => {}), 2500);
    } catch (err) {
      toast(err.message);
    }
  });
  renderVisionLine();
}

// The server's draft = what the user entered + what the desktop app recognised on screen.
function applyServerDraft(d) {
  if (!d) return;
  draft.enemies = d.enemies || [];
  draft.allies = d.allies || [];
  draft.bans = d.bans || [];
  draft.rev = d.rev || 0;
  draft.auto = new Set([...(d.autoEnemies || []), ...(d.autoAllies || []), ...(d.autoBans || [])]);
  draft.unassigned = d.unassigned || [];
  draft.pending = d.pending || { enemies: [], allies: [] };
  draft.team = d.team || null;
  draft.autoAt = d.autoAt || 0;
  // The state's copy of the draft has no sources: keep the last ones then.
  if (d.sources) draft.sources = d.sources;
  if ('source' in d) draft.source = d.source;
}

// Called on every state update: pick up changes made elsewhere (heroes recognised on screen, a new match,
// another window). Skipped while the user's own edit is on its way, so it can't undo that edit.
let suggestSeq = 0;
let pendingDraft = null;
async function syncDraft(d) {
  if (!d || !draftReady || d.rev === draft.rev || draftTimer || draftInFlight) return;
  // Another tab is open: catch up when the draft tab is shown again.
  if (activeTab !== 'draft') {
    pendingDraft = d;
    return;
  }
  pendingDraft = null;
  const same = ['enemies', 'allies', 'bans'].every((k) => JSON.stringify(d[k] || []) === JSON.stringify(draft[k] || []));
  if (!d.pending && draft.pending) d = { ...d, pending: draft.pending }; // the state's copy has no pending list
  applyServerDraft(d);
  if (same) return renderVisionLine();
  renderSlots();
  renderHeroGrid();
  renderVisionLine();
  fetchSuggestions();
}

// Asks for the suggestions for the draft as it is. While the server is still fetching matchups (`loading`), it
// asks again a few times so the list is refined without a click.
async function fetchSuggestions(retry = 0) {
  const seq = ++suggestSeq;
  try {
    const res = await api('/api/draft', { suggestOnly: true, role: settings.role, bracket: settings.bracket });
    if (seq !== suggestSeq || draftTimer || draftInFlight) return;
    if (res.draft && res.draft.rev === draft.rev) {
      applyServerDraft(res.draft); // with the sources of each hero
      renderSlots();
      renderVisionLine();
    }
    renderSuggestions(res.suggestions);
    refineLater(res.suggestions, retry);
  } catch {
    // the next change tries again
  }
}

let refineTimer = null;
function refineLater(sg, retry) {
  clearTimeout(refineTimer);
  if (sg?.loading && retry < 8) refineTimer = setTimeout(() => fetchSuggestions(retry + 1), 1500);
}

function renderVisionLine() {
  const el = $('vision-line');
  if (!el) return;
  const v = status?.vision;
  const unassigned = draft.unassigned?.length
    ? `<span class="muted">Gjenkjent: ${draft.unassigned.map((n) => esc(heroByName.get(n)?.dname || n)).join(', ')} – venter på å vite hvilket lag du er på.</span>`
    : '';
  const debugBtn = '<button class="btn" data-vision-debug>📸 Lagre skjermbilde</button>';
  const toggle = v?.active
    ? `<label class="switch"><input type="checkbox" data-vision-toggle ${settings.vision !== false ? 'checked' : ''}> Les draften fra skjermen</label>${settings.vision !== false ? `<label class="switch"><input type="checkbox" data-vision-auto ${settings.visionAuto ? 'checked' : ''}> Legg inn uten å spørre</label>` : ''}`
    : '';
  // Heroes read from the screen that wait for ✓ / ✗ (nothing goes into the suggestions before that).
  const pend = draft.pending || { enemies: [], allies: [] };
  const pendRow = (g, label) =>
    pend[g]?.length
      ? `<div class="pend-row"><span class="pend-lbl">${label}</span>${pend[g].map((n) => `<span class="pend">${heroImg(n, heroByName.get(n)?.dname, 'xs')}<b>${esc(heroByName.get(n)?.dname || n)}</b><button class="pend-ok" data-accept="${esc(n)}" title="Riktig – bruk den">✓</button><button class="pend-no" data-reject="${esc(n)}" title="Feil – fjern den">✗</button></span>`).join('')}</div>`
      : '';
  const pending = pend.enemies?.length || pend.allies?.length
    ? `<div class="pend-box"><div class="pend-head">Skjermen tror den ser disse. Stemmer det? <button class="btn" data-accept-all>✓ Alle stemmer</button></div>${pendRow('enemies', 'Fiender')}${pendRow('allies', 'Laget')}</div>`
    : '';
  let html;
  const fromGame =
    draft.source === 'gsi' ? '<span class="pill src-pill gsi">🎮 Fra spillet</span><span class="muted">Dota sender draften direkte. Heroene merket SPILL kommer derfra.</span>' : '';
  if (fromGame) html = fromGame;
  else if (v?.active && settings.vision === false) html = '<span class="muted">Skjermlesing er slått av. Legg inn heroene selv, eller slå den på igjen.</span>';
  else if (!v?.active) html = '<span class="muted">Automatisk gjenkjenning av heroer krever desktop-appen (Dota Coach.bat). Her kan du også legge dem inn selv.</span>';
  else if (v.error || !v.ready) {
    html = `<span class="pill" style="background:rgba(230,160,40,.2)">⚠️ Gjenkjenning virker ikke ennå</span><span class="muted">${esc(v.error || 'Laster heltebildene …')} Legg inn heroene selv så lenge.</span>${debugBtn}`;
  } else {
    html = settings.visionAuto
      ? `<span class="pill" style="background:rgba(60,140,255,.18)">🤖 Automatisk</span><span class="muted">Desktop-appen leser heroene fra skjermen og legger dem inn (merket AUTO). Feil hero? Klikk på den for å fjerne den.</span>${debugBtn}`
      : `<span class="pill" style="background:rgba(60,140,255,.18)">🤖 Leser skjermen</span><span class="muted">Det den finner, dukker opp her med ✓ og ✗. Bare heroer du godtar, brukes i forslagene.</span>${debugBtn}`;
    if (v.hint) html += `<span class="muted" style="color:var(--gold)">${esc(v.hint)}</span>`;
  }
  if (fromGame && v?.active) html += debugBtn;
  patch(el, html + toggle + unassigned + pending);
}

// A hero in the draft, marked with where it came from: SPILL (Dota's own data), AUTO (the screen) or by hand.
function slotHero(g, n) {
  const auto = draft.auto.has(n);
  const src = auto ? (draft.sources?.[n] === 'gsi' ? 'gsi' : 'auto') : '';
  const title = src === 'gsi' ? 'Fra spillet (Dota) – klikk for å fjerne' : src ? 'Gjenkjent fra skjermen – klikk for å fjerne' : 'Klikk for å fjerne';
  return `<span class="slot-hero ${src}" data-remove="${g}:${n}" title="${title}">${heroImg(n, heroByName.get(n)?.dname)}</span>`;
}

function renderSlots() {
  const html = ['enemies', 'allies', 'bans']
    .map((g) => {
      const list = draft[g];
      const empty = Math.max(0, Math.min(LIMITS[g], g === 'bans' ? Math.max(list.length + 1, 3) : LIMITS[g]) - list.length);
      return `<div class="slot-row ${draft.mode === g ? 'active' : ''}" data-group="${g}">
        <div class="lbl">${GROUP_LABEL[g][0]}<small>${list.length}/${LIMITS[g]}</small></div>
        <div class="slot-list">${list.map((n) => slotHero(g, n)).join('')}${'<span class="slot"></span>'.repeat(empty)}</div>
      </div>`;
    })
    .join('');
  $('draft-slots').innerHTML = `${html}<div class="muted" style="font-size:12.5px">Klikk på en rad for å velge hvor heroene havner, og klikk deretter på heroene under. Klikk på en valgt hero for å fjerne den.</div>`;
}

$('draft-slots').addEventListener('click', (e) => {
  const rm = e.target.closest('[data-remove]');
  if (rm) {
    const [g, n] = rm.dataset.remove.split(':');
    draft[g] = draft[g].filter((x) => x !== n);
    if (draft.auto.has(n)) {
      draft.auto.delete(n);
      draft.removed.add(n);
    }
    renderSlots();
    renderHeroGrid();
    pushDraft();
    return;
  }
  const row = e.target.closest('[data-group]');
  if (row) {
    draft.mode = row.dataset.group;
    renderSlots();
  }
});

function addHero(name) {
  const g = draft.mode;
  if (draft[g].includes(name)) return;
  if (draft[g].length >= LIMITS[g]) {
    toast(`${GROUP_LABEL[g][0]} er full. Fjern en hero først, eller velg en annen rad.`);
    return;
  }
  draft[g].push(name);
  if (g === 'enemies' && draft.enemies.length === LIMITS.enemies) draft.mode = 'allies';
  renderSlots();
  renderHeroGrid();
  pushDraft();
}

// Short names players use. Typing one and pressing Enter adds that hero.
const ALIASES = {
  aa: 'ancient_apparition', abba: 'abaddon', alch: 'alchemist', am: 'antimage', arc: 'arc_warden', aw: 'arc_warden', bat: 'batrider', bb: 'bristleback',
  bh: 'bounty_hunter', bm: 'beastmaster', brew: 'brewmaster', brood: 'broodmother', bs: 'bloodseeker', cent: 'centaur', ck: 'chaos_knight',
  clock: 'rattletrap', cw: 'rattletrap', cm: 'crystal_maiden', dk: 'dragon_knight', dp: 'death_prophet', ds: 'dark_seer', dw: 'dark_willow',
  dawn: 'dawnbreaker', doom: 'doom_bringer', drow: 'drow_ranger', ember: 'ember_spirit', ench: 'enchantress', es: 'earthshaker', et: 'elder_titan',
  fv: 'faceless_void', void: 'faceless_void', grim: 'grimstroke', gyro: 'gyrocopter', io: 'wisp', jugg: 'juggernaut', kotl: 'keeper_of_the_light',
  lc: 'legion_commander', ld: 'lone_druid', lesh: 'leshrac', ls: 'life_stealer', lyc: 'lycan', magnus: 'magnataur', mk: 'monkey_king', morph: 'morphling',
  necro: 'necrolyte', np: 'furion', ns: 'night_stalker', od: 'obsidian_destroyer', ogre: 'ogre_magi', omni: 'omniknight', pa: 'phantom_assassin',
  pango: 'pangolier', pb: 'primal_beast', pl: 'phantom_lancer', potm: 'mirana', qop: 'queenofpain', sb: 'spirit_breaker', sd: 'shadow_demon',
  sf: 'nevermore', sk: 'sand_king', sky: 'skywrath_mage', snap: 'snapfire', spec: 'spectre', ss: 'shadow_shaman', rhasta: 'shadow_shaman', storm: 'storm_spirit',
  ta: 'templar_assassin', tb: 'terrorblade', thd: 'jakiro', tide: 'tidehunter', timber: 'shredder', troll: 'troll_warlord', ul: 'abyssal_underlord',
  underlord: 'abyssal_underlord', veno: 'venomancer', vs: 'vengefulspirit', vsp: 'void_spirit', wd: 'witch_doctor', wk: 'skeleton_king', wr: 'windrunner',
  ww: 'winter_wyvern', zeus: 'zuus', voker: 'invoker',
};

// Heroes matching what was typed, best first: a short name, then initials ("pa"), then the start of the name.
function searchHeroes(q) {
  q = q.trim().toLowerCase();
  if (!q) return heroes;
  const rank = (h) => {
    const d = h.dname.toLowerCase();
    if (ALIASES[q] === h.name) return 0;
    const initials = d.split(/[\s-]+/).map((w) => w[0]).join('');
    if (initials === q) return 1;
    if (d.startsWith(q)) return 2;
    if (d.split(/[\s-]+/).some((w) => w.startsWith(q))) return 3;
    if (d.includes(q) || h.name.includes(q)) return 4;
    return 9;
  };
  return heroes.map((h) => [h, rank(h)]).filter(([, r]) => r < 9).sort((a, b) => a[1] - b[1] || a[0].dname.localeCompare(b[0].dname)).map(([h]) => h);
}

function renderHeroGrid() {
  const q = $('hero-search').value.trim().toLowerCase();
  const taken = new Set([...draft.enemies, ...draft.allies, ...draft.bans]);
  const found = searchHeroes(q);
  const top = found.find((h) => !taken.has(h.name));
  const hint = $('hero-search-hint');
  if (hint) hint.innerHTML = q ? (top ? `Enter legger til <b>${esc(top.dname)}</b> som ${GROUP_LABEL[draft.mode][0].toLowerCase()}` : 'Ingen hero passer') : 'Skriv navnet eller en forkortelse (pa, am, wr, qop, sf …) og trykk Enter.';
  const match = new Set(found.map((h) => h.name));
  const groups = { str: [], agi: [], int: [], all: [] };
  for (const h of heroes) (groups[h.attr] || groups.all).push(h);
  $('hero-grid').innerHTML = Object.entries(groups)
    .map(([attr, list]) => {
      const visible = list.filter((h) => !q || match.has(h.name));
      if (!visible.length) return '';
      return `<div class="attr-group"><h4>${ATTR[attr]}</h4><div class="hero-grid">${visible
        .map((h) => `<button class="hero-btn ${taken.has(h.name) ? 'taken' : ''}" data-hero="${h.name}" title="${esc(h.dname)}">${heroImg(h.name, h.dname)}<span class="nm">${esc(h.dname)}</span></button>`)
        .join('')}</div></div>`;
    })
    .join('');
}

$('hero-grid').addEventListener('click', (e) => {
  const b = e.target.closest('.hero-btn');
  if (b) addHero(b.dataset.hero);
});

function pushDraft() {
  clearTimeout(draftTimer);
  // A newer edit makes every answer still on its way stale.
  const seq = ++draftSeq;
  suggestSeq++;
  draftTimer = setTimeout(async () => {
    if (draft.enemies.length) patch($('draft-results'), `<div class="card"><span class="spinner"></span> Regner ut forslag … (første gang kan ta noen sekunder)</div>`);
    const body = { enemies: draft.enemies, allies: draft.allies, bans: draft.bans, removed: [...draft.removed], reset: !!draft.reset, role: settings.role, bracket: settings.bracket };
    try {
      draft.removed = new Set();
      draft.reset = false;
      draftTimer = null;
      draftInFlight++;
      let res;
      try {
        res = await api('/api/draft', body);
      } finally {
        draftInFlight--;
      }
      if (seq === draftSeq) {
        applyServerDraft(res.draft);
        renderSlots();
        renderHeroGrid();
        renderVisionLine();
        renderSuggestions(res.suggestions);
        refineLater(res.suggestions, 0);
      }
    } catch (err) {
      for (const n of body.removed) draft.removed.add(n); // send the removals again with the next change
      if (seq === draftSeq) patch($('draft-results'), `<div class="card"><div class="notice warn">Klarte ikke å regne ut forslag: ${esc(err.message)}</div></div>`);
    }
  }, 200);
}

const fmtAdv = (a) => `${a > 0 ? '+' : '−'}${Math.abs(a).toFixed(1).replace('.', ',')} %`;
const fmtPP = (v) => `${v > 0.05 ? '+' : v < -0.05 ? '−' : '±'}${Math.abs(v).toFixed(1).replace('.', ',')}`;
const fmtPct = (x) => `${(x * 100).toFixed(1).replace('.', ',')} %`;
const games = (n) => (n ? `${fmtNum(n)} ${n === 1 ? 'kamp' : 'kamper'}` : '');

// The score of a pick suggestion, part by part, in plain words with the numbers behind it.
function whyPickHtml(r) {
  const p = r.parts || {};
  const rows = [];
  const row = (v, label, text) => rows.push(`<div class="wp-row"><b class="${v > 0.05 ? 'pos' : v < -0.05 ? 'neg' : ''}">${fmtPP(v)}</b><span><span class="wp-label">${label}</span> ${text}</span></div>`);
  row(p.meta || 0, 'Meta:', r.winrate != null ? `${fmtPct(r.winrate)} seier i ${BRACKET_NAME[settings.bracket]}${r.picks ? ` (${games(r.picks)})` : ''}, ${esc(r.tier)}-tier.` : 'ingen tall for din rank ennå.');
  const vs = r.vs || [];
  if (vs.length) {
    const pubSrc = vs.some((v) => v.source === 'public');
    rows.push(`<div class="wp-row"><b class="${(p.matchups || 0) > 0.05 ? 'pos' : (p.matchups || 0) < -0.05 ? 'neg' : ''}">${fmtPP(p.matchups || 0)}</b><span><span class="wp-label">Matchups</span> <span class="faint">(${pubSrc ? `offentlige rankede kamper i ${BRACKET_NAME[settings.bracket]}, siste uke` : 'pro-kamper'})</span></span></div>`);
    for (const v of [...vs].sort((a, b) => b.adv - a.adv)) {
      const cls = v.adv >= 1 ? 'pos' : v.adv <= -1 ? 'neg' : '';
      rows.push(`<div class="wp-row wp-sub"><span></span><span>${heroImg(v.name, v.dname, 'xs')} <b class="${cls}">${fmtAdv(v.adv)}</b> mot ${esc(v.dname)}: vinner ${fmtPct(v.wr)} av ${games(v.games)}</span></div>`);
    }
  } else if (Math.abs(p.matchups || 0) >= 0.1) row(p.matchups, 'Matchups:', 'små forskjeller mot fiendene.');
  for (const k of r.knownGood || []) row(2, 'Counter:', `mot ${esc(k.dname)}: ${esc(k.why)}`);
  for (const k of r.knownBad || []) row(-2, 'Blir countret:', `${esc(k.dname)} – ${esc(k.why)}`);
  const fills = (r.reasons || []).find((x) => x.text.startsWith('Gir laget'));
  if (p.team) row(p.team, 'Laget:', `${esc(fills?.text || 'dekker det laget mangler')}.`);
  for (const x of r.synergy || []) row(x.bonus, 'Kombo:', `med ${esc(x.dname)}: ${esc(x.why)}`);
  if (Math.abs(p.blind || 0) >= 0.05) {
    const hc = (r.hardCounters || []).map((w) => `${esc(w.dname)} ${fmtAdv(w.adv)}`).join(', ');
    row(p.blind, 'Kan den countres?', p.blind > 0 ? `få harde counters blant heroene folk picker i ${BRACKET_NAME[settings.bracket]} – trygg å picke før fiendene har valgt.` : `${hc ? `${hc} slår den, og ` : ''}fiendene kan fortsatt velge dem. Vent med å picke den hvis du kan.`);
  }
  if ((p.role || 0) < -0.05) row(p.role, 'Rolle:', `spilles sjeldnere i rollen din (vanligvis pos ${(r.positions || []).join('/')}).`);
  return `<details class="wp" ${keepOpen(`why-${r.name}`)}><summary>Hvorfor? Score ${fmtPP(r.score)}</summary>${rows.join('')}</details>`;
}

// ---- Win-chance suggestions (public ranked matches, like dotapicks.com) ----
const fmtSigned = (v) => `${v >= 0.05 ? '+' : v <= -0.05 ? '−' : '±'}${Math.abs(v).toFixed(1).replace('.', ',')}`;
const edgeCls = (v) => (v >= 1 ? 'pos' : v <= -1 ? 'neg' : '');
// One number chip: a hero portrait and the edge, with the games behind it in the tooltip.
function edgeChip(v, kind) {
  const what = kind === 'with' ? `sammen med ${v.dname}` : `mot ${v.dname}`;
  const title = v.games
    ? `${what}: vinner ${fmtPct(v.wr)} av ${games(v.games)}, forventet ${fmtPct(v.expected ?? 0.5)} ut fra heroenes vinnerrate`
    : `${what}: ingen kamper i dataene`;
  return `<span class="vchip ${edgeCls(v.edge)}${v.games && v.games < 50 ? ' few' : ''}" title="${esc(title)}">${heroImg(v.name, v.dname, 'xxs')}<b>${fmtSigned(v.edge)}</b></span>`;
}
const edgeChips = (r) =>
  (r.vs || []).length || (r.with || []).length
    ? `<div class="vchips">${(r.vs || []).map((v) => edgeChip(v, 'vs')).join('')}${(r.with || []).length ? `<span class="vsep">med</span>${r.with.map((v) => edgeChip(v, 'with')).join('')}` : ''}</div>`
    : '';

function whyModelHtml(r, group) {
  const p = r.parts || {};
  const rows = [];
  const row = (v, label, text) => rows.push(`<div class="wp-row"><b class="${v > 0.05 ? 'pos' : v < -0.05 ? 'neg' : ''}">${fmtSigned(v)}</b><span><span class="wp-label">${label}</span> ${text}</span></div>`);
  const sub = (v, text) => rows.push(`<div class="wp-row wp-sub"><span></span><span>${heroImg(v.name, v.dname, 'xs')} <b class="${edgeCls(v.edge)}">${fmtSigned(v.edge)}</b> ${text}</span></div>`);
  if ((r.vs || []).length) {
    row(p.matchups || 0, 'Matchups:', `hvor mye oftere den vinner mot hver fiende enn vinnerratene tilsier.`);
    for (const v of [...r.vs].sort((a, b) => b.edge - a.edge)) sub(v, `mot ${esc(v.dname)}: ${v.games ? `vinner ${fmtPct(v.wr)} av ${games(v.games)} (forventet ${fmtPct(v.expected ?? 0.5)})` : 'ingen kamper'}`);
  }
  if ((r.with || []).length) {
    row(p.synergy || 0, 'Synergi:', 'hvor godt den gjør det sammen med lagkameratene.');
    for (const v of [...r.with].sort((a, b) => b.edge - a.edge)) sub(v, `med ${esc(v.dname)}: ${v.games ? `vinner ${fmtPct(v.wr)} av ${games(v.games)} (forventet ${fmtPct(v.expected ?? 0.5)})` : 'ingen kamper'}`);
  }
  row(p.winrate || 0, 'Vinnerrate:', `${fmtPct(r.winrate)} seier i ${esc(group)} (${games(r.picks)}).`);
  const info = [];
  for (const k of r.knownGood || []) info.push(`<div class="wp-row"><span class="faint">info</span><span><span class="wp-label">Kjent counter</span> mot ${esc(k.dname)}: ${esc(k.why)}</span></div>`);
  for (const k of r.knownBad || []) info.push(`<div class="wp-row"><span class="faint">info</span><span><span class="wp-label">Blir countret</span> av ${esc(k.dname)}: ${esc(k.why)}</span></div>`);
  for (const x of r.synergy || []) info.push(`<div class="wp-row"><span class="faint">info</span><span><span class="wp-label">Kombo</span> med ${esc(x.dname)}: ${esc(x.why)}</span></div>`);
  if ((r.fillsText || []).length) info.push(`<div class="wp-row"><span class="faint">info</span><span><span class="wp-label">Laget</span> får ${esc(r.fillsText.join(', '))}.</span></div>`);
  if ((r.hardCounters || []).length) info.push(`<div class="wp-row"><span class="faint">info</span><span><span class="wp-label">Kan countres</span> av ${r.hardCounters.map((w) => `${esc(w.dname)} ${fmtSigned(w.adv)}`).join(', ')}, og fienden kan fortsatt velge dem.</span></div>`);
  if (r.fewGames) info.push(`<div class="wp-row"><span class="faint">info</span><span><span class="wp-label">Få kamper</span> bak tallene (snitt ${Math.round(r.avgGames)}), så de er trukket mot 0.</span></div>`);
  return `<details class="wp" ${keepOpen(`why-${r.name}`)}><summary>Hvorfor? ${fmtSigned(r.delta)} % vinnersjanse</summary>${rows.join('')}${info.length ? `<div class="wp-info">Teller ikke i tallet, men verdt å vite:</div>${info.join('')}` : ''}</details>`;
}

function pickRowModel(r, group) {
  const tags = [r.mine ? '<span class="tag-mine">din</span>' : '', r.fewGames ? '<span class="tag-few" title="Under 50 kamper i snitt bak tallene">Få kamper</span>' : ''].join('');
  const notes = (r.reasons || []).filter((x) => !/^(Sterk mot|God med|Svak mot|Få kamper|En av dine)/.test(x.text));
  return `<div class="sugg">${heroImg(r.name, r.dname)}
    <div><div class="name">${esc(r.dname)} ${tags}</div>${edgeChips(r)}${notes.length ? `<div class="why">${notes.map((x) => `<span class="${x.kind === 'neg' ? 'neg' : x.kind === 'pos' ? 'pos' : ''}">${esc(x.text)}</span>`).join(' · ')}</div>` : ''}${whyModelHtml(r, group)}</div>
    <div class="sugg-side"><div class="score ${r.delta >= 0.05 ? 'pos' : r.delta <= -0.05 ? 'neg' : ''}" title="Endring i vinnersjansen til laget ditt hvis dere picker den (offentlige rankede kamper i ${esc(group)})">${fmtSigned(r.delta)} %</div><div class="faint" style="font-size:11px;text-align:right" title="Vinnersjansen etter picken">${fmtPct(r.winAfter)}</div>${flagBtn('pick', r.name, r.dname)}</div></div>`;
}

// The draft's win chance for your team, with a grade, and the three numbers behind it.
function winCardHtml(wc, info) {
  if (!wc) return '';
  const f = wc.parts || {};
  const m = info?.model;
  const parts = [
    ['Matchups', f.matchups],
    ['Synergi', f.synergy],
    ['Vinnerrate', f.winrate],
  ]
    .map(([l, v]) => `<span class="${edgeCls(v ?? 0)}">${l} ${fmtSigned(v ?? 0)} %</span>`)
    .join(' · ');
  return `<div class="card win-card"><div class="win-main"><span class="grade lg ${esc(wc.grade[0])}">${esc(wc.grade)}</span><div><div class="win-p">${fmtPct(wc.p)} <span class="muted">vinnersjanse</span></div><div class="muted" style="font-size:12.5px">${parts} · ${wc.picked} av 10 heroer valgt${wc.picked < 10 ? ', heroer som mangler regnes som gjennomsnittlige' : ''}</div></div></div>
    ${m ? `<div class="faint" style="font-size:11.5px;margin-top:6px">Modellen er sjekket på ${fmtNum(m.holdout)} rankede kamper den ikke er tilpasset: AUC ${String(m.auc).replace('.', ',')} (myntkast = 0,5). Draften er bare en del av kampen.</div>` : ''}</div>`;
}

// How the suggestions are made, for players who want to know what to trust.
const howItWorks = (model) =>
  model
    ? `<details class="card how" ${keepOpen('how')}><summary><b>Slik regnes forslagene ut</b></summary>
  <ul>
    <li>Hver hero rangeres etter <b>hvor mye vinnersjansen til laget ditt endres</b> hvis dere picker den. Tallet bygger på offentlige rankede kamper i ranken din (to og to ranker slått sammen, f.eks. Legend–Ancient), samme idé som dotapicks.com.</li>
    <li><b>Matchups</b>: for hver fiende, hvor mye oftere helten vinner mot den enn de to heroenes vanlige vinnerrate tilsier. +3 betyr 3 prosentpoeng oftere enn forventet.</li>
    <li><b>Synergi</b>: det samme for lagkameratene: hvor mye bedre de to gjør det sammen enn forventet.</li>
    <li><b>Vinnerrate</b>: hvor ofte helten vinner i ranken din.</li>
    <li>Hvert tall ganges med n / (n + 200), der n er antall kamper bak, så tall fra få kamper trekkes mot 0. Snitt under 50 kamper merkes «Få kamper».</li>
    <li>Vektene på de tre tallene er tilpasset på ekte kamper og sjekket på nyere kamper modellen ikke har sett. Den er bedre enn myntkast, men draften avgjør bare en del av kampen.</li>
    <li>Kjente counters (kunnskapsbasen), kjente kombos, det laget mangler og «Lett å countre» vises som info, men endrer ikke rekkefølgen.</li>
    <li><b>Bans</b>: hvor mye en hero ville økt fiendens vinnersjanse, vektet med hvor ofte den blir picket i ranken din.</li>
    <li><b>Dine heroer</b>: heroene fra hero-griden din i Dota for rollen din vises i et eget kort øverst.</li>
  </ul>
  <div class="faint">Ser du et forslag som er feil? Trykk 👎 ved det, så kommer det med i «Kopier diagnose» og blir rettet i neste oppdatering.</div>
</details>`
    : `<details class="card how" ${keepOpen('how')}><summary><b>Slik regnes forslagene ut</b></summary>
  <ul>
    <li><b>Meta</b>: vinnerraten til helten i offentlige kamper i ranken din (OpenDota). Gir opptil ±3 poeng.</li>
    <li><b>Matchups</b>: hvor ofte helten vinner mot hver fiende i offentlige rankede kamper i ranken din den siste uka (OpenDota, de samme kampene Dotabuff bruker), sammenlignet med hva heroenes vanlige vinnerrate tilsier. +3 betyr at helten vinner 3 prosentpoeng oftere mot den fienden enn forventet. Antall kamper står ved tallet. Med få kamper tas nabo-rankene med, og tallet trekkes mot 0.</li>
    <li><b>Counter</b>: kjente counters fra Dota Coach sin kunnskapsbase for patch 7.42, med evnen som gjør jobben. Hver påstand er sjekket mot evne- og item-beskrivelsene i 7.42. Gir +2 per fiende (maks +5), og −2 når en fiende countrer helten.</li>
    <li><b>Kan den countres?</b> Så lenge fiendene ikke har valgt alle, teller det om helten har harde counters blant heroene folk picker mye i ranken din. En hero med få harde counters er tryggere å picke tidlig.</li>
    <li><b>Dine heroer</b>: appen leser hero-griden din i Dota (kategorier som Carry, Mid, Offlane og Bans). Heroer du har lagt i kategorien for rollen din, får +2 og vises øverst, og ban-lista di får forrang blant ban-forslagene.</li>
    <li><b>Laget</b>: det laget ditt mangler (initiering, stuns, frontlinje, waveclear, magisk eller fysisk skade, lategame-carry).</li>
    <li><b>Kombo</b>: kjente kombinasjoner med lagkameratene dine.</li>
    <li><b>Items mot fiendene</b>: fra den samme kunnskapsbasen, filtrert til det helten og rollen din faktisk kjøper. Står helten din i pro-statistikken for itemet, står det «Pro-spillere på … kjøper den».</li>
  </ul>
  <div class="faint">Ser du et forslag som er feil? Trykk 👎 ved det, så kommer det med i «Kopier diagnose» og blir rettet i neste oppdatering.</div>
</details>`;

function renderSuggestions(sg) {
  const model = sg.picks.some((r) => r.model);
  const group = sg.group || BRACKET_NAME[settings.bracket];
  const notices = [];
  if (!sg.hasStats && !model) notices.push('<div class="notice warn">Får ikke hentet meta fra OpenDota akkurat nå. Forslagene bygger bare på det som er lagret lokalt.</div>');
  if (!draft.enemies.length)
    notices.push(
      model
        ? '<div class="notice">Legg inn fiendene, så blir forslagene tilpasset dem. Til nå er listen sortert etter vinnerrate i rollen og ranken din (og synergi med laget ditt).</div>'
        : '<div class="notice">Legg inn fiendene, så blir forslagene tilpasset dem (counters). Til nå er listen sortert etter meta for din rolle og rank, laget ditt og bans.</div>',
    );
  else if (!sg.hasMatchups) notices.push(`<div class="notice warn">${sg.loading ? '<span class="spinner"></span> Henter matchup-data …' : 'Matchup-data er ikke tilgjengelig ennå.'} Forslagene bygger på meta og kjente counters så lenge.</div>`);
  if (sg.needsText) notices.push(`<div class="draft-needs">⚠️ ${esc(sg.needsText)}</div>`);

  const pickRow = (r) => {
      if (r.model) return pickRowModel(r, group);
      const why = [];
      for (const k of (r.knownGood || []).slice(0, 2)) why.push(`<span class="pos">Counter mot ${esc(k.dname)}</span>`);
      const dataGood = (r.good || []).filter((g) => !(r.knownGood || []).some((k) => k.name === g.name));
      if (dataGood.length) why.push(`<span class="pos">Sterk mot ${dataGood.map((g) => `${esc(g.dname)} ${fmtAdv(g.adv)}`).join(', ')}</span>`);
      for (const x of r.synergy || []) why.push(`<span class="pos">Kombo med ${esc(x.dname)}</span>`);
      for (const x of (r.reasons || []).filter((x) => x.text.startsWith('Gir laget'))) why.push(`<span class="pos">${esc(x.text)}</span>`);
      const weak = [...(r.knownBad || []).map((b) => b.dname), ...(r.bad || []).map((b) => b.dname)].filter((n, i, a) => a.indexOf(n) === i);
      if (weak.length) why.push(`<span class="neg">Svak mot ${weak.map(esc).join(', ')}</span>`);
      if (r.winrate != null) why.push(`${fmtPct(r.winrate)} seier i ${BRACKET_NAME[settings.bracket]}`);
      return `<div class="sugg">${heroImg(r.name, r.dname)}
        <div><div class="name"><span class="tier ${esc(r.tier)}">${esc(r.tier)}</span> ${esc(r.dname)}</div><div class="why">${why.join(' · ')}</div>${whyPickHtml(r)}</div>
        <div class="sugg-side"><div class="score" title="Samlet score: meta + matchups + kjente counters + det laget mangler + kombo">${fmtPP(r.score)}</div>${flagBtn('pick', r.name, r.dname)}</div></div>`;
  };
  const rows = sg.picks.map(pickRow).join('');
  const ROLE_SHORT = { 1: 'Carry', 2: 'Mid', 3: 'Offlane', 4: 'Soft support', 5: 'Hard support' };
  const poolCard = (sg.poolPicks || []).length
    ? `<div class="card pool-card"><h3>Beste av dine heroer <span class="right">${esc(ROLE_SHORT[sg.pool?.role] || '')} · fra hero-griden din i Dota</span></h3>${sg.poolPicks.map(pickRow).join('')}</div>`
    : '';

  const bans = (sg.bans || []).length
    ? `<div class="card"><h3>Foreslåtte bans</h3><div class="muted" style="font-size:12.5px;margin-bottom:4px">${
        model
          ? 'Heroene som ville økt fiendens vinnersjanse mest, vektet med hvor ofte de blir picket i ranken din.'
          : draft.allies.length || state?.draftHelp?.ownHero
            ? 'Sterke heroes i din rank som er gode mot laget ditt.'
            : 'De sterkeste heroene i din rank, særlig de du møter i lanen.'
      }</div>${sg.bans
        .slice(0, 5)
        .map((b) =>
          b.model
            ? `<div class="sugg">${heroImg(b.name, b.dname)}<div><div class="name">${esc(b.dname)}</div><div class="why">${b.reasons.map(esc).join(' · ')}</div></div><div class="score neg" title="Hvor mye fiendens vinnersjanse ville økt hvis de fikk denne heroen">${fmtSigned(b.delta)} %</div></div>`
            : `<div class="sugg">${heroImg(b.name, b.dname)}<div><div class="name"><span class="tier ${esc(b.tier)}">${esc(b.tier)}</span> ${esc(b.dname)}</div><div class="why">${b.reasons.map(esc).join(' · ')}</div></div></div>`,
        )
        .join('')}</div>`
    : '';

  const avoid = sg.avoid.length
    ? `<div class="card"><h3>Unngå mot dette laget</h3>${sg.avoid
        .map((r) => {
          if (r.model)
            return `<div class="sugg">${heroImg(r.name, r.dname)}<div><div class="name">${esc(r.dname)}</div><div class="vchips">${r.vs.map((v) => edgeChip(v, 'vs')).join('')}</div></div><div class="score neg" title="Summen av matchupene mot fiendene">${fmtSigned(r.counterSum)}</div></div>`;
          const lines = [
            ...(r.knownBad || []).map((k) => `<div class="ci-why">${heroImg(k.name, k.dname, 'xs')}<span><b>${esc(k.dname)}:</b> ${esc(k.why)}</span></div>`),
            ...(r.bad || []).filter((b) => !(r.knownBad || []).some((k) => k.name === b.name)).map((b) => `<div class="ci-why">${heroImg(b.name, b.dname, 'xs')}<span><b>${esc(b.dname)}:</b> vinner ${Math.abs(b.adv).toFixed(1).replace('.', ',')} prosentpoeng sjeldnere mot ham i pro-kamper${b.games ? ` (${games(b.games)})` : ''}</span></div>`),
          ];
          return `<div class="sugg">${heroImg(r.name, r.dname)}<div><div class="name">${esc(r.dname)}</div>${lines.join('')}</div><div class="score" style="color:var(--red)">${fmtPP(r.parts.matchups + r.parts.known)}</div></div>`;
        })
        .join('')}</div>`
    : '';

  const sit = (sg.situational || []).length
    ? `<div class="card"><h3>Items mot dette laget <span class="right faint">for ${esc(sg.forTeam && state?.draftHelp?.ownHero ? state.draftHelp.ownHero.dname : ROLE_NAME[settings.role] || 'deg')}</span></h3>${counterItemsHtml(sg.situational)}${enemyBreakdownHtml(sg.enemyBreakdown, 'eb-draft')}</div>`
    : draft.enemies.length && (sg.enemyBreakdown || []).length
      ? `<div class="card"><h3>Mot fiendene</h3>${enemyBreakdownHtml(sg.enemyBreakdown, 'eb-draft')}</div>`
      : '';
  const tips = sg.enemyTips.length
    ? `<div class="card"><h3>Husk mot fiendene</h3>${sg.enemyTips.map((t) => `<div class="enemy-tip">${heroImg(t.hero, heroByName.get(t.hero)?.dname, 'xs')}<span>${esc(t.text)}</span></div>`).join('')}</div>`
    : '';

  const title = sg.forTeam ? 'Forslag til lagkameratene' : 'Beste valg for deg';
  const sub = sg.forTeam ? `Alle posisjoner · ${esc(group)}` : `Pos ${settings.role} · ${esc(group)}`;
  patch(
    $('draft-results'),
    `${winCardHtml(sg.winChance, sg.matchupInfo)}${poolCard}<div class="card"><h3>${poolCard ? 'Alle heroer' : title} <span class="right">${sub}</span></h3>
      <div style="display:grid;gap:8px;margin-bottom:6px">${notices.join('')}</div>${rows || '<div class="muted">Ingen forslag.</div>'}</div>${bans}${avoid}${sit}${tips}${howItWorks(model)}`,
  );
}

// ---------------- Meta ----------------
let metaKey = '';
let metaSelected = null;
$('meta-role').addEventListener('change', () => loadMeta(true));

async function loadMeta(force) {
  await loadHeroes();
  const role = Number($('meta-role').value);
  const key = `${role}:${settings.bracket}`;
  if (!force && key === metaKey) return;
  metaKey = key;
  $('meta-table').innerHTML = '<span class="spinner"></span> Henter meta …';
  try {
    const data = await api(`/api/meta?role=${role}&bracket=${settings.bracket}`);
    if (key !== metaKey) return;
    const rows = data.rows.slice(0, 80);
    $('meta-table').innerHTML = `<div class="muted" style="margin-bottom:8px;font-size:12.5px">Vinnerrate og pick-rate i ${BRACKET_NAME[settings.bracket]} (offentlige rankede kamper, OpenDota, de samme kampene Dotabuff bruker). Tier er relativ til de andre heroene i lista. Klikk på en hero for builden og hvem den er sterk og svak mot.</div>
      <table><thead><tr><th>Tier</th><th>Hero</th><th>Vinnerrate</th><th>Pick-rate</th><th>Kamper</th><th>Posisjoner</th></tr></thead><tbody>${rows
        .map(
          (r) => `<tr data-hero="${r.name}" class="${metaSelected === r.name ? 'sel' : ''}"><td><span class="tier ${r.tier}">${r.tier}</span></td>
            <td class="hero-cell">${heroImg(r.name, r.dname, 'xs')}${esc(r.dname)}</td>
            <td class="num">${r.winrate != null ? (r.winrate * 100).toFixed(1) + ' %' : '–'}</td>
            <td class="num">${(r.pickrate * 100).toFixed(1)} %</td>
            <td class="num faint">${fmtNum(r.picks || 0)}</td>
            <td><div class="pos-badges">${r.positions.map((p, i) => `<span class="${i === 0 ? 'main' : ''}">${p}</span>`).join('')}</div></td></tr>`,
        )
        .join('')}</tbody></table>`;
  } catch (err) {
    metaKey = '';
    $('meta-table').innerHTML = `<div class="notice warn">${esc(err.message)}</div>`;
  }
}

$('meta-table').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-hero]');
  if (!tr) return;
  metaSelected = tr.dataset.hero;
  document.querySelectorAll('#meta-table tr.sel').forEach((r) => r.classList.remove('sel'));
  tr.classList.add('sel');
  loadHeroBuild(metaSelected);
});

function popList(title, list) {
  if (!list?.length) return '';
  return `<div style="margin-top:12px"><span class="label-sm">${title}</span>${list
    .map((it) => `<div class="pop-item">${itemImg(it.name, it.dname, 'sm')}<div><div>${esc(it.dname)} <span class="faint num">${fmtNum(it.cost)} g</span></div><div class="bar blue"><i style="width:${it.pop}%"></i></div></div><span class="faint num">${it.pop} %</span></div>`)
    .join('')}</div>`;
}

function skillsHtml(sk, err) {
  if (!sk?.games) return err ? `<div class="notice warn" style="margin-top:12px">Fikk ikke hentet skill-rekkefølge og talenter fra OpenDota: ${esc(err)}</div>` : '';
  const strip = `<div class="subhead">Vanlig skill-rekkefølge <span class="faint">(${sk.games} pro-kamper)</span></div><div class="skill-strip">${sk.typical
    .map((t, i) => `<div class="st" title="${esc(`${i + 1}: ${t.dname} (${t.pct} %)`)}">${skillImg(t, 'sm')}<span>${i + 1}</span></div>`)
    .join('')}</div>`;
  const talents = `<div class="subhead">Talenter <span class="faint">(andel som velger hver side)</span></div>${[...sk.talents]
    .reverse()
    .map((t) => {
      const best = Math.max(...t.options.map((o) => o.pct ?? -1));
      return `<div class="talent-tier"><span class="lvl">${t.level}</span>${t.options
        .map((o) => `<div class="opt ${o.pct != null && o.pct === best ? 'best' : ''}"><span>${esc(o.dname)}</span><b>${o.pct != null ? `${o.pct} %` : '–'}</b></div>`)
        .join('')}</div>`;
    })
    .join('')}`;
  const neutrals = sk.neutrals?.length
    ? `<div class="subhead">Nøytrale items <span class="faint">(pro-spillere, alle tiers)</span></div>${sk.neutrals
        .slice(0, 10)
        .map((it) => `<div class="pop-item">${itemImg(it.name, it.dname, 'sm')}<div><div>${esc(it.dname)} <span class="faint">tier ${it.tier ?? '?'}${it.winPct != null ? ` · ${it.winPct} % seier` : ''}</span></div><div class="bar blue"><i style="width:${Math.max(2, it.pct)}%"></i></div></div><span class="faint num">${it.pct} %</span></div>`)
        .join('')}`
    : '';
  return strip + talents + neutrals;
}

async function loadHeroBuild(name) {
  const h = heroByName.get(name);
  $('meta-build').innerHTML = `<h3>Build</h3><span class="spinner"></span> Henter build for ${esc(h?.dname || name)} …`;
  try {
    const data = await api(`/api/hero/${name}?bracket=${settings.bracket}`);
    if (metaSelected !== name) return;
    const b = data.build;
    const med = (k) => data.benchmarks?.[k]?.find((x) => x.percentile === 0.5)?.value;
    const top = (k) => data.benchmarks?.[k]?.find((x) => x.percentile === 0.9)?.value;
    const bench = data.benchmarks
      ? `<div class="statline" style="grid-column:auto;margin-top:12px">
          <div class="stat"><div class="k">GPM median</div><div class="v">${Math.round(med('gold_per_min') || 0)}<small> / topp 10 %: ${Math.round(top('gold_per_min') || 0)}</small></div></div>
          <div class="stat"><div class="k">LH/min median</div><div class="v">${(med('last_hits_per_min') || 0).toFixed(1)}<small> / ${(top('last_hits_per_min') || 0).toFixed(1)}</small></div></div>
        </div>`
      : '';
    const mu = data.matchups;
    const muRow = (x) => `<div class="mu-row">${heroImg(x.name, x.dname, 'xs')}<span>${esc(x.dname)}</span><b class="${x.adv >= 0 ? 'pos' : 'neg'}">${fmtAdv(x.adv)}</b><span class="faint num">${fmtPct(x.wr)} · ${fmtNum(x.games)}</span></div>`;
    const muHtml = mu?.best?.length
      ? `<div class="subhead">Matchups i ${BRACKET_NAME[mu.bracket] || ''} <span class="faint">(offentlige rankede kamper, siste uke${mu.totals ? ` · ${fmtNum(mu.totals.games)} kamper, ${fmtPct(mu.totals.wr)} seier` : ''})</span></div>
         <div class="mu-cols"><div><span class="label-sm">Sterk mot (pick ${esc(h?.dname || name)} mot disse)</span>${mu.best.map(muRow).join('')}</div>
         <div><span class="label-sm">Svak mot (unngå mot disse)</span>${mu.worst.map(muRow).join('')}</div></div>
         <div class="faint" style="font-size:11.5px;margin-top:4px">Tallet er hvor mange prosentpoeng oftere (eller sjeldnere) helten vinner mot den fienden enn heroenes vanlige vinnerrate tilsier. Så kommer vinnerraten mot fienden og antall kamper.</div>`
      : '';
    $('meta-build').innerHTML = `<h3>Build <span class="right faint">populært i pro-kamper</span></h3>
      <div style="display:flex;gap:12px;align-items:center">${heroImg(name, h?.dname, 'lg')}<div><div class="hero-name">${esc(h?.dname || name)}</div>
      <div class="pos-badges" style="margin-top:6px">${(h?.positions || []).map((p, i) => `<span class="${i === 0 ? 'main' : ''}">Pos ${p}</span>`).join('')}</div></div></div>
      ${bench}
      ${muHtml}
      ${skillsHtml(data.skills, data.skillsError)}
      ${b ? popList('Startitems', b.start) + popList('Tidlig (0–10 min)', b.early) + popList('Midgame (10–25 min)', b.mid) + popList('Lategame (25+ min)', b.late) : `<div class="notice warn" style="margin-top:12px">Ingen build-data: ${esc(data.error || 'ukjent feil')}</div>`}`;
  } catch (err) {
    $('meta-build').innerHTML = `<h3>Build</h3><div class="notice warn">${esc(err.message)}</div>`;
  }
}

// ---------------- Setup ----------------
function renderSetup() {
  const st = status;
  const ago = st?.lastGsiAt ? Math.round((Date.now() - st.lastGsiAt) / 1000) : null;
  const od = st?.opendota || {};
  const checks = [
    [st ? '✅' : '❌', st ? 'Coach-serveren kjører.' : 'Får ikke kontakt med coach-serveren. Start <code>start.bat</code>.'],
    [
      st?.gsiConnected ? '✅' : st?.everConnected ? '⚠️' : '⏳',
      st?.gsiConnected ? `Mottar data fra Dota 2 (sist for ${ago} s siden).` : st?.everConnected ? `Mistet kontakten med Dota 2 for ${ago} s siden.` : 'Har ikke mottatt data fra Dota 2 ennå. Følg stegene under og start Dota på nytt.',
    ],
    [
      od.fixtures ? '🧪' : od.online === true ? '✅' : od.online === false ? '⚠️' : '⏳',
      od.fixtures ? 'Bruker testdata (demo-modus).' : od.online === true ? 'OpenDota (meta og builds) er tilgjengelig.' : od.online === false ? `OpenDota svarer ikke (${esc(od.lastError || '')}). Bruker lagrede data hvis de finnes.` : 'Sjekker OpenDota …',
    ],
    [st?.tokenIsDefault ? 'ℹ️' : '✅', st?.tokenIsDefault ? 'Oppsettet er ikke kjørt ennå. Kjør <code>setup.bat</code> for å installere GSI-konfigurasjonen.' : 'GSI-konfigurasjonen er generert.'],
  ];
  $('setup-status').innerHTML = checks.map(([s, t]) => `<div class="check"><span class="st">${s}</span><div>${t}</div></div>`).join('');
  renderVoices();
}

function renderVoices() {
  const sel = $('voice');
  const voices = speaker.voices();
  const current = settings.voice || '';
  const opts = ['<option value="">Automatisk (norsk hvis tilgjengelig)</option>']
    .concat(
      voices
        .slice()
        .sort((a, b) => (/^(nb|no|nn)/i.test(b.lang) ? 1 : 0) - (/^(nb|no|nn)/i.test(a.lang) ? 1 : 0) || a.lang.localeCompare(b.lang))
        .map((v) => `<option value="${esc(v.name)}" ${v.name === current ? 'selected' : ''}>${esc(v.name)} (${esc(v.lang)})</option>`),
    )
    .join('');
  if (sel._opts !== opts) {
    sel.innerHTML = opts;
    sel._opts = opts;
  }
  $('rate').value = settings.ttsRate || 1.05;
  $('show-minimap').checked = settings.showMinimap !== false;
  $('show-timers').checked = settings.showTimers !== false;
  api('/api/heropool')
    .then((p) => {
      const R = { 1: 'Carry', 2: 'Mid', 3: 'Offlane', 4: 'Soft support', 5: 'Hard support' };
      const parts = p.found ? Object.entries(p.roles).filter(([, l]) => l.length).map(([r, l]) => `${R[r]}: ${l.length}`) : [];
      $('heropool-line').innerHTML = p.found
        ? `<b>Dine heroer</b> fra hero-griden i Dota («${esc(p.config || 'grid')}»): ${esc(parts.join(' · '))}${p.bans.length ? ` · Bans: ${p.bans.length}` : ''}. De vises øverst i Draft-hjelp.`
        : '<b>Dine heroer:</b> fant ingen hero-grid med kategorier som Carry, Mid, Offlane eller Support. Lag kategorier med de navnene i Dota (Heroes → Grid), så bruker appen dem.';
    })
    .catch(() => {});
}
if (speaker.supported) speechSynthesis.addEventListener?.('voiceschanged', () => activeTab === 'setup' && renderVoices());
$('voice').addEventListener('change', (e) => saveSettings({ voice: e.target.value }));
$('rate').addEventListener('change', (e) => saveSettings({ ttsRate: Number(e.target.value) }));
$('show-minimap').addEventListener('change', (e) => saveSettings({ showMinimap: e.target.checked }));
$('show-timers').addEventListener('change', (e) => saveSettings({ showTimers: e.target.checked }));
$('voice-test').addEventListener('click', () => speaker.say('Du har råd til Black King Bar. Kjøp den nå!'));

// ---------------- Updates ----------------
function changeNotes(changes) {
  return (changes || []).flatMap((c) => c.notes || []);
}

function renderUpdate() {
  $('app-version').textContent = status?.version ? `Versjon ${status.version}` : '';
  const box = $('update-banner');
  const u = update;
  let html = '';
  let error = false;
  if (u?.state === 'downloading') {
    const p = u.progress;
    const step = p ? `${p.step}${p.total ? ` ${p.done}/${p.total} filer` : ''}` : 'Starter …';
    html = `<span class="spinner"></span><div class="ub-text"><b>Oppdaterer til versjon ${esc(u.latest || '')} …</b><span>${esc(step)}</span></div>`;
  } else if (u?.state === 'installed') {
    html = `<span>✅</span><div class="ub-text"><b>Versjon ${esc(u.installed?.to || u.latest || '')} er installert</b><span>Lukk Dota Coach og start den på nytt for å ta i bruk den nye versjonen.</span></div>`;
  } else if (u?.state === 'restarting') {
    html = `<span class="spinner"></span><div class="ub-text"><b>Starter den nye versjonen …</b><span>${
      status?.canRestart === false ? 'Hvis ingenting skjer, lukk vinduet og start Dota Coach på nytt.' : 'Siden lastes inn på nytt av seg selv om noen sekunder.'
    }</span></div>`;
  } else if (u?.error && updateRequested) {
    // Shown before «version X is ready», otherwise a failed install looks like nothing happened.
    error = true;
    const title = u.available ? 'Oppdateringen feilet' : 'Fikk ikke sjekket etter oppdateringer';
    html = `<span>⚠️</span><div class="ub-text"><b>${title}</b><span>${esc(u.error)}</span></div>${u.available ? '<button class="btn primary" data-update="apply">Prøv igjen</button>' : ''}<button class="btn" data-update="dismiss">Lukk</button>`;
  } else if (u?.available) {
    const notes = changeNotes(u.changes);
    html = `<div class="ub-text"><b>🆕 Versjon ${esc(u.latest)} er klar</b><span>${esc(notes[0] || 'Forbedringer og feilrettinger.')}${notes.length > 1 ? ` (+${notes.length - 1} til)` : ''}</span></div>
      <button class="btn primary" data-update="apply">Oppdater nå</button><button class="btn" data-goto="setup">Hva er nytt?</button>`;
  }
  box.className = `update-banner${error ? ' error' : ''}${html ? '' : ' hidden'}`;
  patch(box, html);
}

async function applyUpdate() {
  updateRequested = true;
  if (
    state?.phase &&
    ['draft', 'strategy', 'pregame', 'laning', 'mid', 'late'].includes(state.phase) &&
    !confirm('Du er i en kamp eller draft. Oppdaterer du nå, starter coachen på nytt og er borte i noen sekunder. Vil du oppdatere likevel?')
  )
    return;
  if (update) update = { ...update, error: null };
  try {
    const res = await api('/api/update/apply', {});
    if (!res.ok) {
      update = { ...update, error: res.error, state: 'idle' };
      renderUpdate();
      toast(res.error, 6000);
    }
  } catch {
    // The server restarts right after a successful update, so a dropped request is expected.
  }
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-update]');
  if (!b) return;
  if (b.dataset.update === 'apply') applyUpdate();
  if (b.dataset.update === 'dismiss') {
    updateRequested = false;
    renderUpdate();
  }
  if (b.dataset.update === 'check') checkUpdateNow();
  if (b.dataset.update === 'rollback') rollbackUpdate();
});

async function checkUpdateNow() {
  updateRequested = true;
  const card = $('update-card');
  card.querySelector('[data-update=check]')?.setAttribute('disabled', '');
  try {
    update = await api('/api/update/check', {});
    if (!update.available && !update.error) toast('Du har nyeste versjon.');
  } catch (err) {
    toast(err.message);
  }
  renderUpdate();
  renderUpdateCard();
}

async function rollbackUpdate() {
  if (!confirm('Vil du gå tilbake til versjonen du hadde før forrige oppdatering?')) return;
  const res = await api('/api/update/rollback', {}).catch((err) => ({ ok: false, error: err.message }));
  if (!res.ok) toast(res.error, 6000);
  else toast(`Går tilbake til versjon ${res.to} …`);
}

async function renderUpdateCard() {
  const card = $('update-card');
  let info;
  try {
    info = await api('/api/update');
  } catch {
    return;
  }
  const checked = info.checkedAt ? new Date(info.checkedAt).toLocaleString('nb-NO', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : 'aldri';
  const upcoming = info.available
    ? `<div class="notice" style="margin-top:10px"><b>Versjon ${esc(info.latest)} er klar:</b><ul style="margin:6px 0 0;padding-left:18px">${changeNotes(info.changes).map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>`
    : '';
  const log = (info.log || []).slice(0, 4).map((c) => `<div><div class="ver">${esc(c.version)}<small>${esc(c.date || '')}</small></div><ul>${(c.notes || []).map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>`).join('');
  patch(
    card,
    `<h3>Oppdateringer</h3>
     <div class="kv"><span class="muted">Din versjon</span><b>${esc(info.current)}</b>
       <span class="muted">Sist sjekket</span><span>${checked}${info.error ? ` <span class="faint">(${esc(info.error)})</span>` : ''}</span></div>
     ${upcoming}
     <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px">
       ${info.available ? '<button class="btn primary" data-update="apply">Oppdater nå</button>' : ''}
       <button class="btn" data-update="check">↻ Se etter oppdateringer</button>
       ${info.backups?.length ? `<button class="btn" data-update="rollback">↩ Angre siste oppdatering</button>` : ''}
     </div>
     <label class="switch" style="margin-top:12px"><input type="checkbox" id="auto-update" ${settings.autoUpdate !== false ? 'checked' : ''}> Installer oppdateringer automatisk når appen starter</label>
     <div class="changelog"><span class="label-sm">Hva er nytt</span>${log}</div>`,
  );
  $('auto-update').addEventListener('change', (e) => saveSettings({ autoUpdate: e.target.checked }));
}

$('copy-diag').addEventListener('click', async () => {
  let text;
  try {
    const d = await api('/api/diagnostics');
    text = `Dota Coach – diagnose (${new Date().toLocaleString('nb-NO')})\n\`\`\`json\n${JSON.stringify(d, null, 1)}\n\`\`\``;
  } catch (err) {
    return toast(`Klarte ikke å lage diagnose: ${err.message}`);
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('Diagnosen er kopiert. Lim den inn i chatten med Claude.', 5000);
  } catch {
    // No clipboard access (e.g. opened over the network): show the text so it can be copied by hand.
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'width:100%;height:220px;margin-top:10px;background:var(--panel-2);color:var(--text);border:1px solid var(--border);border-radius:8px;font:12px var(--mono)';
    $('copy-diag').after(area);
    area.select();
  }
});

// ---------------- Start ----------------
// In the desktop app the overlay window handles speech and is always on top already.
if (/Electron/.test(navigator.userAgent)) {
  $('popout').classList.add('hidden');
  $('tts').classList.add('hidden');
  speaker.setEnabled(false);
}
renderTtsButton();
renderLive();
api('/api/settings')
  .then((s) => {
    settings = { ...settings, ...s };
    Object.assign(speaker.settings, s);
    $('role').value = settings.role;
    $('bracket').value = settings.bracket;
    $('show-minimap').checked = settings.showMinimap !== false;
  })
  .catch(() => {});
loadHeroes().catch(() => {});
api('/api/update')
  .then((u) => {
    update = u;
    renderUpdate();
  })
  .catch(() => {});
try {
  const t = localStorage.getItem('dotacoach.tab');
  if (t && t !== 'live') showTab(t);
} catch {
  // ignore
}
