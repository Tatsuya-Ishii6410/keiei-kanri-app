// 保存の照合（syncSavedSame）のテスト。keiei-kanri.html の「@sync-verify-rules-begin〜end」を切り出して Node で読む
// リトライ中に conflict が返ったとき、シートの内容が自分の送った内容と同じなら「先の送信が届いていた」＝成功として扱う（Issue #6）
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '..', 'keiei-kanri.html'), 'utf8');
const begin = html.indexOf('@sync-verify-rules-begin');
const end = html.indexOf('@sync-verify-rules-end');
assert(begin > 0 && end > begin, 'keiei-kanri.html に @sync-verify-rules の範囲が見つかりません');
const app = {};
vm.createContext(app);
vm.runInContext(html.slice(html.indexOf('\n', begin) + 1, html.lastIndexOf('\n', end)) + '\nglobalThis.exported = { syncSavedSame };', app);
const { syncSavedSame } = app.exported;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + e.message); process.exitCode = 1; }
}
const clone = x => JSON.parse(JSON.stringify(x));
// アプリが送る形（S）
const sent = () => ({
  projects: [{ id: 1, name: 'A案件', client: 'X社', amount: 100000, status: '進行中', contract: 'monthly', start: '2026-01', end: '2026-12', memo: '' }],
  quotes: [{ id: 'Q1', client: 'X社 御中', amount: 55000, items: [{ name: '支援', qty: 1, price: 50000 }] }],
  ledger: [
    { id: 1, date: '2026-11-01', type: '売上', desc: '入金', amount: 330000, status: 'actual' },
    { id: 2, date: '2026-11-02', type: '交通費', desc: '駅→駅', amount: 560, status: 'actual', visit: 'A社', purpose: '商談', note: 'アプリだけの項目' }
  ],
  monthlyBillings: [{ id: 1, projectId: 1, billingMonth: '2026-11', amount: 300000, invoiceStatus: 'uninvoiced', invoiceId: null, paidDate: null, paidAmount: null }],
  fixedCosts: [{ id: 1, type: '家賃', desc: '事務所', amount: 50000, startMonth: '2026-01', endMonth: '', enabled: true }],
  fiscalYears: [], nextProjectId: 2, nextQuoteNum: 2, nextLedgerId: 3, nextFixedCostId: 2, nextBillingId: 2,
  company: { name: 'アスリンク株式会社', tel: '' }, finance: { loan: 0 }, monthClose: { '2026-10': { done: true } },
  travel: { fareCache: { a: 1 } }
});
// シートを通って戻ってきた形：数値は数値のまま、空は ''／null、項目はシートの列だけ（note は列が無いので消える）、旅費などは対象外
const back = () => {
  const r = clone(sent());
  r.ledger[1] = { id: 2, date: '2026-11-02', type: '交通費', desc: '駅→駅', amount: '560', memo: '', status: 'actual', visit: 'A社', purpose: '商談', receiptId: '' };
  r.ledger[0] = { id: 1, date: '2026-11-01', type: '売上', desc: '入金', amount: 330000, memo: '', status: 'actual', visit: '', purpose: '', receiptId: '' };
  r.projects[0].memo = ''; r.projects[0].paidMonth = ''; r.projects[0].paidAmount = 0;
  r.monthlyBillings[0].note = ''; r.monthlyBillings[0].expectedPayDate = null;
  delete r.travel;
  return r;
};

console.log('保存の照合（syncSavedSame）');

test('シートを通って形が変わっても（数値↔文字・空の項目・シートに無い列）同じ内容なら同じ', () => {
  assert.strictEqual(syncSavedSame(sent(), back()), true);
});

test('金額が違う・内容が違う → 違う（本物の conflict）', () => {
  const r = back(); r.ledger[0].amount = 330001;
  assert.strictEqual(syncSavedSame(sent(), r), false);
  const r2 = back(); r2.projects[0].name = '別の名前';
  assert.strictEqual(syncSavedSame(sent(), r2), false);
});

test('件数が違う（片方にだけある行）・別の端末が足した行 → 違う', () => {
  const r = back(); r.ledger.push({ id: 9, date: '2026-11-03', type: '雑費', desc: '他の端末', amount: 100, memo: '', status: 'actual' });
  assert.strictEqual(syncSavedSame(sent(), r), false);
  const r2 = back(); r2.ledger.pop();
  assert.strictEqual(syncSavedSame(sent(), r2), false);
});

test('シートの列にある項目が、送った内容では入っているのにシートでは空 → 違う（保存が届いていない）', () => {
  const s = sent(); s.ledger[0].memo = '備考あり';   // シートの列（memo）に入るはずの値
  assert.strictEqual(syncSavedSame(s, back()), false);
});

test('番号・会社・計画・月次締めの違いも見る。シートが返さない項目（travel など）は見ない', () => {
  const r = back(); r.nextLedgerId = 4;
  assert.strictEqual(syncSavedSame(sent(), r), false);
  const r2 = back(); r2.monthClose['2026-10'].done = false;
  assert.strictEqual(syncSavedSame(sent(), r2), false);
  const r3 = back(); r3.company.name = '別の会社';
  assert.strictEqual(syncSavedSame(sent(), r3), false);
  const r4 = back(); r4.travel = { fareCache: { zzz: 9 } };   // 見ない
  assert.strictEqual(syncSavedSame(sent(), r4), true);
});

test('欠けた・空のデータでも落ちない（送った内容が空→シートも空なら同じ。片方だけ空は違う）', () => {
  assert.strictEqual(syncSavedSame({}, {}), true);
  assert.strictEqual(syncSavedSame(null, null), false);   // 比べられない → 成功扱いにしない
  assert.strictEqual(syncSavedSame(sent(), {}), false);
  assert.strictEqual(syncSavedSame(sent(), null), false);
});

console.log(`\n${passed}件 成功` + (process.exitCode ? '（失敗あり）' : ''));
