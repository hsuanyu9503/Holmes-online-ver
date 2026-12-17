// P0a 規則凍結文件 v1.0 第 7 節：黃金測試案例 G01–G52
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_CODES, DECKS, clueOrderFor, buildCodeMap, codeForDice, codeToIndex, diceOffset, drawDeck, nextDeadline, project, validateDeck, scriptedRng, seededRng,
  shuffle, type View,
} from '../src/index.ts';
import { Game, T0 } from './helpers.ts';

// ───────── 7.1 代碼與情報卡 ─────────

test('G01 codeMap 長度 48，A1–D4 各 3 次', () => {
  for (const seed of [1, 2, 3, 99]) {
    const cm = buildCodeMap(seededRng(seed));
    assert.equal(cm.length, 48);
    for (const c of ALL_CODES) assert.equal(cm.filter((x) => x === c).length, 3, c);
  }
});

const CM = buildCodeMap(seededRng(7));
test('G02 擲出 1、1 → codeMap[0]', () => assert.equal(codeForDice(CM, 1, 1), CM[0]));
test('G03 擲出 8、6 → offset 47', () => {
  assert.equal(diceOffset(8, 6), 47);
  assert.equal(codeForDice(CM, 8, 6), CM[47]);
});
test('G04 擲出 3、4 → offset 15', () => assert.equal(diceOffset(3, 4), 15));
test('G05 B3 → 答案格索引 9', () => {
  const cells = shuffle(DECKS[0].words, seededRng(5));
  assert.equal(codeToIndex('B3'), 9);
  assert.equal(cells[codeToIndex('B3')], cells[9]);
});
test('G06 同卡不同種子洗牌：排列不同、皆為原 16 詞', () => {
  const a = shuffle(DECKS[0].words, seededRng(1));
  const b = shuffle(DECKS[0].words, seededRng(2));
  assert.notDeepEqual(a, b);
  assert.deepEqual([...a].sort(), [...DECKS[0].words].sort());
  assert.deepEqual([...b].sort(), [...DECKS[0].words].sort());
});

// ───────── 7.2 題庫 ─────────

test('G07 連續 10 輪題組互不重複', () => {
  let used: string[] = []; const got: string[] = []; const rng = seededRng(3);
  for (let i = 0; i < 10; i++) { const d = drawDeck(used, rng); used = d.used; got.push(d.deck.id); }
  assert.equal(new Set(got).size, 10);
  // 引擎也使用同一機制：開局後 usedDecks 含本輪題組
  const g = new Game(); g.addPlayers(2); g.start();
  assert.deepEqual(g.s.usedDecks, [g.s.round!.deckId]);
});
test('G08 第 11 輪開新循環，第 11–20 輪仍互不重複', () => {
  let used: string[] = []; const rng = seededRng(4);
  for (let i = 0; i < 10; i++) used = drawDeck(used, rng).used;
  const next: string[] = [];
  for (let i = 0; i < 10; i++) { const d = drawDeck(used, rng); used = d.used; next.push(d.deck.id); }
  assert.equal(new Set(next).size, 10);
});

// ───────── 7.3 開始與等待區 ─────────

test('G09 2 位玩家 startRound → PLAYER_COUNT，狀態不變', () => {
  const g = new Game(); g.addPlayers(1); g.readyAll();
  const before = g.s;
  assert.deepEqual(g.send('h', { type: 'startRound' }), { ok: false, error: 'PLAYER_COUNT' });
  assert.equal(g.s, before);
});
test('G10 4 位玩家 1 位未準備 → NOT_READY', () => {
  const g = new Game(); g.addPlayers(3);
  for (const id of ['h', 'p2', 'p3']) g.ok(id, { type: 'setReady', ready: true });
  assert.deepEqual(g.send('h', { type: 'startRound' }), { ok: false, error: 'NOT_READY' });
});
function fourWithOneUnready() {
  const g = new Game(); g.addPlayers(3); // 第 3 人在 T0 加入，threePlayersSince = T0
  for (const id of ['h', 'p2', 'p3']) g.ok(id, { type: 'setReady', ready: true });
  return g;
}
test('G11 滿 3 人 29 秒 forceStart → TOO_EARLY', () => {
  const g = fourWithOneUnready(); g.now = T0 + 29_000;
  assert.deepEqual(g.send('h', { type: 'forceStart' }), { ok: false, error: 'TOO_EARLY' });
});
test('G12 滿 3 人 30 秒 forceStart → identity，未準備者 waiting', () => {
  const g = fourWithOneUnready(); g.now = T0 + 30_000;
  g.ok('h', { type: 'forceStart' });
  assert.equal(g.s.phase, 'identity');
  assert.equal(g.s.members.p4.status, 'waiting');
  assert.equal(g.s.round!.seats.length, 3);
});
test('G13 3 人 1 位未準備 forceStart → PLAYER_COUNT', () => {
  const g = new Game(); g.addPlayers(2);
  for (const id of ['h', 'p2']) g.ok(id, { type: 'setReady', ready: true });
  g.now = T0 + 30_000;
  assert.deepEqual(g.send('h', { type: 'forceStart' }), { ok: false, error: 'PLAYER_COUNT' });
});

// ───────── 7.4 身分與擲骰 ─────────

test('G14 自動主持：第 4 人確認後立即進入 dossier', () => {
  const g = new Game(); g.addPlayers(3); g.start();
  const seats = g.s.round!.seats;
  for (let i = 0; i < 3; i++) g.ok(g.idOfSeat(seats[i]), { type: 'confirmIdentity' });
  assert.equal(g.s.phase, 'identity');
  g.ok(g.idOfSeat(seats[3]), { type: 'confirmIdentity' });
  assert.equal(g.s.phase, 'dossier');
});
test('G15 自動主持：1 人未確認，30 秒後自動確認並擲骰', () => {
  const g = new Game(); g.addPlayers(3); g.start();
  const seats = g.s.round!.seats;
  for (let i = 0; i < 3; i++) g.ok(g.idOfSeat(seats[i]), { type: 'confirmIdentity' });
  g.advance(30_000);
  assert.equal(g.s.phase, 'dossier');
  assert.deepEqual([...g.s.round!.identityConfirmed].sort(), [...seats].sort());
});
test('G16 手動主持：全員確認後等待主控擲骰', () => {
  const g = new Game({ settings: { hostMode: 'manual' } }); g.addPlayers(3); g.start(); g.confirmAll();
  g.advance(60_000);
  assert.equal(g.s.phase, 'identity');
  g.ok('h', { type: 'rollDice' });
  assert.equal(g.s.phase, 'dossier');
});
test('G17 擲骰 2.9 秒時情報員看不到骰值與代號，3.0 秒時看得到', () => {
  const g = new Game(); g.addPlayers(3); g.start(); g.confirmAll();
  const rolled = g.s.round!.diceRolledAt!;
  const agent = g.agentId();
  const a = project(g.s, agent, rolled + 2_900);
  assert.equal(a.round!.dice, undefined);
  assert.equal(a.you.secretCode, undefined);
  const b = project(g.s, agent, rolled + 3_000);
  assert.deepEqual(b.round!.dice, g.s.round!.dice);
  assert.equal(b.you.secretCode, g.s.round!.secretCode);
});
test('G17b 擲骰 3 秒時伺服器計時器放行骰值（狀態版本前進，觸發推送），4 秒進入線索', () => {
  const g = new Game(); g.addPlayers(3); g.start(); g.confirmAll();
  const v0 = g.s.version;
  assert.equal(nextDeadline(g.s), g.s.round!.diceRolledAt! + 3_000);
  g.advance(3_000);
  assert.equal(g.s.phase, 'dossier');
  assert.equal(g.s.round!.diceShown, true);
  assert.ok(g.s.version > v0);
  g.advance(1_000);
  assert.equal(g.s.phase, 'clue');
});

// ───────── 7.5 線索 ─────────

function seats2357() {
  const g = new Game({ hostPlays: false });
  for (let i = 1; i <= 7; i++) g.ok(`a${i}`, { type: 'join', name: `特務${i}` }); // 座位 1–7
  for (const id of ['a1', 'a4', 'a6']) g.ok('h', { type: 'removePlayer', targetId: id });
  return g;
}
test('G18 座位 2、3、5、7，整個打亂：首位 5，其餘洗牌 → 5→3→7→2', () => {
  const g = seats2357();
  // 首位 = seats[2] = 5；其餘 [2,3,7] 洗牌：j=0 → [7,3,2]，j=0 → [3,7,2]
  g.toClue(scriptedRng([2, 0, 0]));
  assert.deepEqual(g.s.round!.clueOrder, [5, 3, 7, 2]);
  g.finishClues();
  assert.deepEqual(g.s.round!.clues.map((c) => c.seat), [5, 3, 7, 2]);
});
test('G19 非當前座位提交 → NOT_YOUR_TURN', () => {
  const g = new Game(); g.addPlayers(3); g.toClue();
  const other = g.s.round!.clueOrder[1];
  assert.deepEqual(g.send(g.idOfSeat(other), { type: 'submitTextClue', text: '線索' }), { ok: false, error: 'NOT_YOUR_TURN' });
});
test('G20 31 字與全空白 → LENGTH', () => {
  const g = new Game(); g.addPlayers(3); g.toClue();
  const id = g.idOfSeat(g.currentSeat());
  assert.deepEqual(g.send(id, { type: 'submitTextClue', text: '字'.repeat(31) }), { ok: false, error: 'LENGTH' });
  assert.deepEqual(g.send(id, { type: 'submitTextClue', text: '   ' }), { ok: false, error: 'LENGTH' });
  g.ok(id, { type: 'submitTextClue', text: '字'.repeat(30) });
});
test('G21 語音模式提交文字線索 → WRONG_MODE', () => {
  const g = new Game({ settings: { mode: 'voice' } }); g.addPlayers(3); g.toClue();
  assert.deepEqual(g.send(g.idOfSeat(g.currentSeat()), { type: 'submitTextClue', text: '線索' }), { ok: false, error: 'WRONG_MODE' });
});
test('G22 文字線索 60 秒未動作 → timeout，換下一位', () => {
  const g = new Game(); g.addPlayers(3); g.toClue();
  const first = g.currentSeat();
  g.advance(59_999);
  assert.equal(g.s.round!.clues.length, 0);
  g.advance(1);
  assert.deepEqual(g.s.round!.clues[0], { seat: first, result: 'timeout', at: g.now });
  assert.equal(g.s.round!.clueIndex, 1);
});
test('G23 當前座位離線 30 秒 → disconnected，換下一位', () => {
  const g = new Game(); g.addPlayers(3); g.toClue();
  const first = g.currentSeat();
  g.ok('system', { type: 'presence', playerId: g.idOfSeat(first), online: false });
  g.advance(30_000);
  assert.equal(g.s.round!.clues[0].result, 'disconnected');
  assert.equal(g.s.round!.clues[0].seat, first);
  assert.equal(g.s.round!.clueIndex, 1);
});
test('G24 最後一位提交後進入 discussion', () => {
  const g = new Game(); g.addPlayers(3); g.toClue(); g.finishClues();
  assert.equal(g.s.phase, 'discussion');
  assert.equal(g.s.round!.clues.length, 4);
  assert.deepEqual(new Set(g.s.round!.clues.map((c) => c.seat)), new Set(g.s.round!.seats));
});

// ───────── 7.6 討論 ─────────

test('G25 限時 180 秒：第 100 秒暫停，300 秒後恢復，剩 80 秒；暫停中聊天 → PAUSED', () => {
  const g = new Game({ settings: { discussionSeconds: 180 } }); g.addPlayers(3); g.toDiscussion();
  g.now += 100_000;
  g.ok('h', { type: 'controlDiscussion', action: 'pause' });
  g.now += 300_000;
  assert.deepEqual(g.send('p2', { type: 'sendChat', text: '嗨' }), { ok: false, error: 'PAUSED' });
  g.ok('system', { type: 'tick' });
  assert.equal(g.s.phase, 'discussion');
  g.ok('h', { type: 'controlDiscussion', action: 'resume' });
  assert.equal(g.s.round!.discussion.endsAt! - g.now, 80_000);
});
test('G26 同一人 1 秒內送 2 則 → RATE', () => {
  const g = new Game(); g.addPlayers(3); g.toDiscussion();
  g.ok('p2', { type: 'sendChat', text: '第一則' });
  g.now += 999;
  assert.deepEqual(g.send('p2', { type: 'sendChat', text: '第二則' }), { ok: false, error: 'RATE' });
  g.now += 1;
  g.ok('p2', { type: 'sendChat', text: '第二則' });
});
test('G27 限時到期：自動主持 → vote_1；手動主持 → vote_pending', () => {
  const a = new Game({ settings: { discussionSeconds: 180 } }); a.addPlayers(3); a.toDiscussion();
  a.advance(180_000);
  assert.equal(a.s.phase, 'vote_1');
  const m = new Game({ settings: { discussionSeconds: 180, hostMode: 'manual' } }); m.addPlayers(3); m.toDiscussion();
  m.advance(180_000);
  assert.equal(m.s.phase, 'vote_pending');
});

// ───────── 7.7 投票 ─────────

function voting(players: number, settings = {}) {
  const g = new Game({ settings }); g.addPlayers(players - 1); g.toVote();
  assert.equal(g.s.phase, 'vote_1');
  return g;
}
test('G28 投給自己 → SELF_VOTE', () => {
  const g = voting(4);
  assert.deepEqual(g.send(g.idOfSeat(2), { type: 'castVote', targetSeat: 2 }), { ok: false, error: 'SELF_VOTE' });
});
test('G29 重複投票 → ALREADY_VOTED，票數不變', () => {
  const g = voting(4);
  g.votes({ 2: 3 });
  assert.deepEqual(g.send(g.idOfSeat(2), { type: 'castVote', targetSeat: 4 }), { ok: false, error: 'ALREADY_VOTED' });
  assert.equal(Object.keys(g.s.round!.ballots1).length, 1);
  assert.equal(g.s.round!.ballots1[g.idOfSeat(2)], 3);
});
test('G30 5 人 3／1／1 → identified 3 票者', () => {
  const g = voting(5);
  g.votes({ 1: 3, 2: 3, 4: 3, 3: 5, 5: 1 });
  assert.equal(g.s.phase, 'vote_result');
  assert.equal(g.s.round!.voteResult!.type, 'identified');
  assert.equal(g.s.round!.voteResult!.identifiedSeat, 3);
});
test('G31 4 人 2／2 → vote_2，候選人為兩位，第一輪得票公開', () => {
  const g = voting(4);
  g.votes({ 1: 3, 2: 4, 3: 4, 4: 3 });
  assert.equal(g.s.phase, 'vote_2');
  assert.deepEqual(g.s.round!.candidates, [3, 4]);
  assert.deepEqual(g.view('p2').round!.tally1, { 3: 2, 4: 2 });
});
test('G32 決選候選人 3、5，投給 4 → NOT_CANDIDATE', () => {
  const g = voting(5);
  g.votes({ 1: 3, 2: 5, 3: 5, 4: 3, 5: 1 });
  assert.deepEqual(g.s.round!.candidates, [3, 5]);
  assert.deepEqual(g.send(g.idOfSeat(2), { type: 'castVote', targetSeat: 4 }), { ok: false, error: 'NOT_CANDIDATE' });
});
test('G33 決選再次 2／2 → tie', () => {
  const g = voting(4);
  g.votes({ 1: 3, 2: 4, 3: 4, 4: 3 });
  g.votes({ 1: 3, 2: 4, 3: 4, 4: 3 });
  assert.equal(g.s.phase, 'vote_result');
  assert.equal(g.s.round!.voteResult!.type, 'tie');
});
test('G34 自動主持投票 90 秒無人投票 → no_votes', () => {
  const g = voting(4, { voteSeconds: 90 });
  g.advance(90_000);
  assert.equal(g.s.phase, 'vote_result');
  assert.equal(g.s.round!.voteResult!.type, 'no_votes');
});
test('G35 6 人同時投票：6 票全記錄、只計票一次、版本單調遞增', () => {
  const g = voting(6);
  const versions: number[] = [g.s.version];
  let transitions = 0;
  for (const seat of g.s.round!.seats) {
    const before = g.s.phase;
    g.ok(g.idOfSeat(seat), { type: 'castVote', targetSeat: seat === 1 ? 2 : 1 });
    if (g.s.phase !== before) transitions++;
    versions.push(g.s.version);
  }
  assert.equal(transitions, 1);
  assert.equal(Object.keys(g.s.round!.ballots1).length, 6);
  for (let i = 1; i < versions.length; i++) assert.ok(versions[i] > versions[i - 1]);
  assert.equal(g.s.round!.voteResult!.tally1[1], 5);
});

// ───────── 7.8 猜題與勝負 ─────────

function guessing(identifyUndercover: boolean, players = 4) {
  const g = voting(players);
  const uc = g.undercoverSeat();
  const target = identifyUndercover ? uc : g.s.round!.seats.find((x) => x !== uc)!;
  g.voteAllFor(target);
  g.toGuessFromResult();
  assert.equal(g.s.phase, 'guess');
  return g;
}
const answer = (g: Game) => codeToIndex(g.s.round!.secretCode!);

test('G36 情報員猜題 → NOT_UNDERCOVER', () => {
  const g = guessing(true);
  assert.deepEqual(g.send(g.agentId(), { type: 'submitGuess', cellIndex: 0 }), { ok: false, error: 'NOT_UNDERCOVER' });
});
test('G37 指認正確且臥底猜中 → 臥底反殺', () => {
  const g = guessing(true);
  g.ok(g.undercoverId(), { type: 'submitGuess', cellIndex: answer(g) });
  assert.equal(g.s.phase, 'answer');
  assert.equal(g.s.round!.ending, 'undercover_reverse');
});
test('G38 指認正確且臥底猜錯 → 情報員勝', () => {
  const g = guessing(true);
  g.ok(g.undercoverId(), { type: 'submitGuess', cellIndex: (answer(g) + 1) % 16 });
  assert.equal(g.s.round!.ending, 'agents');
});
test('G39 指認錯人 → 臥底勝', () => {
  const g = guessing(false);
  g.ok(g.undercoverId(), { type: 'submitGuess', cellIndex: (answer(g) + 1) % 16 });
  assert.equal(g.s.round!.ending, 'undercover');
});
test('G40 決選平手，臥底放棄 → 臥底勝', () => {
  const g = voting(4);
  g.votes({ 1: 3, 2: 4, 3: 4, 4: 3 });
  g.votes({ 1: 3, 2: 4, 3: 4, 4: 3 });
  g.toGuessFromResult();
  g.ok(g.undercoverId(), { type: 'skipGuess' });
  assert.equal(g.s.round!.ending, 'undercover');
});
test('G41 指認正確、臥底離線、猜題逾時 → 情報員勝', () => {
  const g = guessing(true);
  g.ok('system', { type: 'presence', playerId: g.undercoverId(), online: false });
  g.setTime(g.s.round!.guessDeadline!);
  assert.equal(g.s.phase, 'answer');
  assert.equal(g.s.round!.guess!.how, 'timeout');
  assert.equal(g.s.round!.ending, 'agents');
});

// ───────── 7.9 可見範圍（洩漏測試） ─────────

const PHASES_BEFORE_REVEAL = ['identity', 'dossier', 'clue', 'discussion', 'vote_1', 'vote_2', 'vote_result'];

/** 走完一整局，在每個階段（含擲骰放行前後）收集指定觀察者的投影。 */
function walk(g: Game, viewers: string[], forceUndercoverSeat?: number) {
  const views: { phase: string; who: string; v: View }[] = [];
  const snap = () => { for (const who of viewers) views.push({ phase: g.s.phase, who, v: g.view(who) }); };
  g.start();
  if (forceUndercoverSeat !== undefined) g.s.round!.undercoverSeat = forceUndercoverSeat; // 測試夾具
  snap();
  g.confirmAll(); snap();               // dossier（放行前）
  g.now += 3_000; snap();               // dossier（放行後）
  g.advance(1_000); snap();             // clue
  g.finishClues(); snap();              // discussion
  g.ok('h', { type: 'controlDiscussion', action: 'end' }); snap(); // vote_1
  const seats = g.s.round!.seats;
  const [a, b] = seats;
  // 製造平手進決選：一半投 a、一半投 b
  const map: Record<number, number> = {};
  seats.forEach((x, i) => { map[x] = x === a ? b : x === b ? a : i % 2 === 0 ? a : b; });
  g.votes(map); snap();                 // vote_2 或 vote_result
  if (g.s.phase === 'vote_2') { g.voteAllFor(a); snap(); }
  g.advance(6_000); snap();             // reveal
  g.advance(6_000); snap();             // guess
  g.ok(g.undercoverId(), { type: 'submitGuess', cellIndex: 0 }); snap(); // answer
  return views;
}
const has = (v: View, key: string) => JSON.stringify(v).includes(`"${key}"`);

test('G42 主控不兼任：identity～guess 不含臥底座位、codeMap、機密代號', () => {
  const g = new Game({ hostPlays: false }); g.addPlayers(4);
  for (const { phase, v } of walk(g, ['h'])) {
    if (phase === 'answer') continue;
    assert.equal(has(v, 'codeMap'), false, phase);
    assert.equal(v.you.secretCode, undefined, phase);
    assert.equal(v.round?.secretCode, undefined, phase);
    assert.equal(v.you.role, undefined, phase);
    if (PHASES_BEFORE_REVEAL.includes(phase)) assert.equal(has(v, 'undercoverSeat'), false, phase);
  }
});
test('G43 主控兼任且為臥底：不含 codeMap 與機密代號；揭曉前不含他人角色', () => {
  const g = new Game(); g.addPlayers(3);
  const hostSeat = g.s.members.h.seat!;
  for (const { phase, v } of walk(g, ['h'], hostSeat)) {
    if (phase === 'answer') continue;
    assert.equal(v.you.role, 'undercover', phase);
    assert.equal(has(v, 'codeMap'), false, phase);
    assert.equal(v.you.secretCode, undefined, phase);
    assert.equal(v.round?.secretCode, undefined, phase);
    if (PHASES_BEFORE_REVEAL.includes(phase)) assert.equal(has(v, 'undercoverSeat'), false, phase);
  }
});
test('G44 主控兼任且為情報員：有 codeMap 與代號；揭曉前不含臥底座位', () => {
  const g = new Game(); g.addPlayers(3);
  const hostSeat = g.s.members.h.seat!;
  const other = [1, 2, 3, 4].find((x) => x !== hostSeat)!;
  const views = walk(g, ['h'], other);
  for (const { phase, v } of views) {
    if (phase === 'answer') continue;
    assert.equal(v.you.role, 'agent', phase);
    assert.equal(v.you.codeMap?.length, 48, phase);
    if (PHASES_BEFORE_REVEAL.includes(phase)) assert.equal(has(v, 'undercoverSeat'), false, phase);
  }
  const afterRelease = views.filter((x) => x.phase !== 'identity');
  assert.equal(afterRelease[0].v.you.secretCode, undefined); // dossier 放行前
  assert.ok(afterRelease[1].v.you.secretCode);              // dossier 放行後
});
test('G45 waiting 玩家與不兼任主控相同', () => {
  const g = new Game(); g.addPlayers(3); g.start();
  g.ok('late', { type: 'join', name: '遲到的人' });
  assert.equal(g.s.members.late.status, 'waiting');
  // 逐階段檢查 late（identity → dossier 放行前後 → clue → discussion）
  g.confirmAll();
  const checks: View[] = [g.view('late')];
  g.now += 3_000; checks.push(g.view('late'));
  g.advance(1_000); checks.push(g.view('late'));
  g.finishClues(); checks.push(g.view('late'));
  for (const v of checks) {
    assert.equal(v.you.role, undefined);
    assert.equal(has(v, 'codeMap'), false);
    assert.equal(v.you.secretCode, undefined);
    assert.equal(has(v, 'undercoverSeat'), false);
  }
});
test('G46 投票全程任何人的投影都不含「誰投給誰」', () => {
  const g = new Game(); g.addPlayers(4);
  const ids = Object.keys(g.s.members);
  for (const { v } of walk(g, ids)) {
    const json = JSON.stringify(v);
    assert.equal(json.includes('ballots'), false);
    for (const id of ids) {
      // 玩家 id 只能出現在成員清單與 you/hostId，不能作為選票的鍵出現在 round 內
      assert.equal(JSON.stringify(v.round ?? {}).includes(`"${id}"`), false);
    }
  }
});
test('G47 猜題階段其他人看不到臥底的猜測；提交後直接進入結算才公開', () => {
  const g = guessing(true);
  assert.equal(g.view(g.agentId()).round!.guess, undefined);
  g.ok(g.undercoverId(), { type: 'submitGuess', cellIndex: 3 });
  assert.equal(g.s.phase, 'answer');
  assert.equal(g.view(g.agentId()).round!.guess!.cellIndex, 3);
});

// ───────── 7.10 冪等、版本與例外 ─────────

test('G48 同一 requestId 的 castVote 送兩次 → 回傳第一次結果，只記一票', () => {
  const g = voting(4);
  const id = g.idOfSeat(2);
  assert.deepEqual(g.send(id, { type: 'castVote', targetSeat: 3 }, { requestId: 'r-1' }), { ok: true });
  const after = g.s;
  assert.deepEqual(g.send(id, { type: 'castVote', targetSeat: 3 }, { requestId: 'r-1' }), { ok: true });
  assert.equal(g.s, after);
  assert.equal(Object.keys(g.s.round!.ballots1).length, 1);
});
test('G49 expectedVersion 不符 → STALE，狀態不變', () => {
  const g = new Game(); g.addPlayers(2);
  const before = g.s;
  assert.deepEqual(g.send('p2', { type: 'setReady', ready: true }, { expectedVersion: before.version - 1 }), { ok: false, error: 'STALE' });
  assert.equal(g.s, before);
});
test('G50 clue 階段新人加入 → waiting，不在線索順序；下一輪改為 playing', () => {
  const g = new Game(); g.addPlayers(3); g.toClue();
  g.ok('late', { type: 'join', name: '遲到的人' });
  const late = g.s.members.late;
  assert.equal(late.status, 'waiting');
  assert.equal(g.s.round!.clueOrder.includes(late.seat!), false);
  g.finishClues();
  g.ok('h', { type: 'controlDiscussion', action: 'end' });
  g.voteAllFor(g.undercoverSeat());
  g.toGuessFromResult();
  g.ok(g.undercoverId(), { type: 'skipGuess' });
  g.ok('h', { type: 'nextRound' });
  assert.equal(g.s.phase, 'lobby');
  assert.equal(g.s.members.late.status, 'playing');
});
test('G51 主控離線 60 秒 → 最早加入且在線的玩家成為主控', () => {
  const g = new Game(); g.now = T0; g.addPlayers(1);
  g.now += 10; g.ok('p3', { type: 'join', name: '玩家3' });
  g.ok('system', { type: 'presence', playerId: 'h', online: false });
  g.advance(59_999);
  assert.equal(g.s.hostId, 'h');
  g.advance(1);
  assert.equal(g.s.hostId, 'p2');
});
test('G52 手動主持在 vote_pending 主控離線 60 秒 → 新主控可以 startVote', () => {
  const g = new Game({ settings: { hostMode: 'manual' } }); g.addPlayers(3);
  g.toDiscussion();
  g.ok('h', { type: 'controlDiscussion', action: 'end' });
  assert.equal(g.s.phase, 'vote_pending');
  g.ok('system', { type: 'presence', playerId: 'h', online: false });
  g.advance(60_000);
  assert.equal(g.s.hostId, 'p2');
  g.ok('p2', { type: 'startVote' });
  assert.equal(g.s.phase, 'vote_1');
});

test('G53 回座申請：遊戲中主控看得到；主控離線時在線玩家看得到並可核准；離線者看不到', () => {
  const g = new Game(); g.addPlayers(3);
  g.toClue();
  const seat3 = g.s.members.p3.seat!;
  g.ok('newbie', { type: 'requestSeatReclaim', name: '玩家3' });
  assert.deepEqual(g.view('h').pendingReclaims, [seat3]);
  assert.equal(g.view('p2').pendingReclaims, undefined, '主控在線時其他人看不到');
  g.ok('system', { type: 'presence', playerId: 'h', online: false });
  g.ok('system', { type: 'presence', playerId: 'p4', online: false });
  assert.deepEqual(g.view('p2').pendingReclaims, [seat3], '主控離線 → 在線玩家看得到');
  assert.equal(g.view('p4').pendingReclaims, undefined, '離線者看不到');
  g.ok('p2', { type: 'approveSeatReclaim', seat: seat3 });
  assert.equal(g.s.members.newbie.seat, seat3);
  assert.equal(g.s.members.p3, undefined);
  assert.equal(g.view('newbie').you.role !== undefined, true, '回座後拿回本輪角色');
});

// ───────── v1.2：自訂題組與公共螢幕 ─────────

const myDeck = (id: string, title = '我的題組') => ({ id, title, words: Array.from({ length: 16 }, (_, i) => `詞${id}${i}`) });

test('G54 自訂題組：驗證規則（字數、數量、重複、控制字元）', () => {
  assert.equal(validateDeck(myDeck('a')).ok, true);
  assert.equal(validateDeck({ title: '', words: myDeck('a').words }).ok, false);
  assert.equal(validateDeck({ title: '一二三四五六七八九', words: myDeck('a').words }).ok, false, '名稱超過 8 字');
  assert.equal(validateDeck({ title: 'x', words: myDeck('a').words.slice(0, 15) }).ok, false, '不足 16 個');
  assert.equal(validateDeck({ title: 'x', words: [...myDeck('a').words.slice(0, 15), '一二三四五六七'] }).ok, false, '詞超過 6 字');
  assert.equal(validateDeck({ title: 'x', words: [...myDeck('a').words.slice(0, 15), '詞a0'] }).ok, false, '重複');
  assert.equal(validateDeck({ title: 'x<b>', words: myDeck('a').words }).ok, false, '不允許的字元');
  const v = validateDeck({ title: ' 夜市 ', words: myDeck('a').words.map((w) => ` ${w} `) });
  assert.ok(v.ok && v.title === '夜市' && v.words[0] === '詞a0', '前後空白會去掉');
});

test('G55 題庫來源：沒有自訂題組不能選；帶入後只用自訂只抽自訂、混抽兩種都會出現；不投影給玩家', () => {
  const g = new Game(); g.addPlayers(2);
  assert.equal(g.send('h', { type: 'updateSettings', settings: { deckSource: 'custom' } }).ok, false);
  assert.equal(g.send('h', { type: 'setCustomDecks', decks: [myDeck('a')], owner: 'x' }).ok, false, '玩家不能直接送 setCustomDecks');
  g.ok('system', { type: 'setCustomDecks', decks: [myDeck('a'), myDeck('b', '第二組')], owner: '小明' });
  g.ok('h', { type: 'updateSettings', settings: { deckSource: 'custom' } });
  assert.deepEqual(g.view('h').customDecks, { count: 2, owner: '小明', titles: ['我的題組', '第二組'] });
  assert.equal(g.view('p2').customDecks, undefined);
  assert.equal(JSON.stringify(g.view('p2')).includes('詞a0'), false, '題組內容不傳給玩家');
  g.start();
  assert.ok(g.s.round!.deckId.startsWith('c:'), '只用自訂：抽到自訂題組');
  assert.ok(g.s.round!.cells.every((w) => w.startsWith('詞')));
  // 混抽：抽 12 次（一個循環 12 組）內建與自訂都會出現且不重複
  const m = new Game({ seed: 7 }); m.addPlayers(2);
  m.ok('system', { type: 'setCustomDecks', decks: [myDeck('a'), myDeck('b', '第二組')], owner: '小明' });
  m.ok('h', { type: 'updateSettings', settings: { deckSource: 'mixed' } });
  const ids: string[] = [];
  for (let i = 0; i < 12; i++) {
    m.start();
    ids.push(m.s.round!.deckId);
    m.s = { ...m.s, phase: 'lobby', round: null };
    for (const mm of Object.values(m.s.members)) mm.ready = false;
  }
  assert.equal(new Set(ids).size, 12, '一個循環內不重複');
  assert.ok(ids.includes('c:a') && ids.includes('snacks'));
  // 清空自訂題組 → 退回只用內建
  m.ok('system', { type: 'setCustomDecks', decks: [], owner: '' });
  assert.equal(m.s.settings.deckSource, 'builtin');
});

test('G56 公共螢幕金鑰：只有主控在現場模式可產生；只投影給主控；重新產生後換新', () => {
  const g = new Game(); g.addPlayers(2);
  assert.equal(g.send('h', { type: 'rotateScreenKey' }).ok, false, '文字模式不能開');
  g.ok('h', { type: 'updateSettings', settings: { mode: 'onsite' } });
  assert.equal(g.send('p2', { type: 'rotateScreenKey' }).ok, false);
  g.ok('h', { type: 'rotateScreenKey' });
  const k1 = g.view('h').screenKey!;
  assert.match(k1, /^[a-z2-9]{24}$/);
  assert.equal(g.view('p2').screenKey, undefined);
  g.ok('h', { type: 'rotateScreenKey' });
  assert.notEqual(g.view('h').screenKey, k1);
});

test('G57 連續多輪：首位不連續重複、每輪都是全部座位、相鄰關係會改變', () => {
  const g = new Game({ seed: 7 }); g.addPlayers(4);
  const orders: number[][] = [];
  for (let k = 0; k < 30; k++) {
    g.toClue();
    const order = [...g.s.round!.clueOrder];
    assert.deepEqual([...order].sort((a, b) => a - b), [...g.s.round!.seats]);
    if (orders.length) assert.notEqual(order[0], orders[orders.length - 1][0], `第 ${k + 1} 輪首位與上一輪相同`);
    orders.push(order);
    g.finishClues();
    g.ok('h', { type: 'controlDiscussion', action: 'end' });
    g.voteAllFor(g.undercoverSeat());
    g.toGuessFromResult();
    g.ok(g.undercoverId(), { type: 'skipGuess' });
    g.ok('h', { type: 'nextRound' });
  }
  // 舊規則下「誰接在誰後面」永遠固定；新規則應出現多種接續關係
  const pairs = new Set(orders.flatMap((o) => o.slice(1).map((x, i) => `${o[i]}>${x}`)));
  assert.ok(pairs.size > 4, `接續關係只有 ${pairs.size} 種`);
});

test('G58 clueOrderFor：上一輪首位被排除；只有一人時仍可排入', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const o = clueOrderFor([1, 2, 3], 2, seededRng(seed));
    assert.notEqual(o[0], 2);
    assert.deepEqual([...o].sort(), [1, 2, 3]);
  }
  assert.deepEqual(clueOrderFor([4], 4, seededRng(1)), [4]);
  // 上一輪首位已離開：照常從全部座位抽
  assert.deepEqual([...clueOrderFor([1, 3], 2, seededRng(3))].sort(), [1, 3]);
});
