// データの定義と初期データ。初期データの id は固定（2台の端末で同じ初期データを統合しても重複しない）。

export const COLLECTIONS = ['settings', 'trip', 'rates', 'weddingItems', 'tripItems', 'payments', 'accounts', 'incomes', 'transfers', 'guests', 'days', 'files', 'priceLog', 'extras'];

export const WEDDING_CATS = [
  '式場・会場使用料', '挙式費用', '料理・飲み物', 'ウェディングドレス', 'タキシード', 'ヘアメイク', 'ブーケ', '装花',
  '写真・映像', '演出・音響', '引き出物', 'ペーパーアイテム', '受付・その他', '親族の着付け', 'その他',
];
export const TRIP_CATS = [
  '航空券', 'ホテル', '現地交通費', '食事', 'ショッピング', '観光・アクティビティ', 'お土産', '通信費', '海外旅行保険', '空港・ラウンジ関連', 'その他',
];
// 旅行前に予約・支払うのが普通のカテゴリー（それ以外は現地支出）
export const TRIP_BOOKING_CATS = ['航空券', 'ホテル', '海外旅行保険', '通信費', '観光・アクティビティ', '空港・ラウンジ関連'];

export const OWNERS = { groom: '新郎', bride: '新婦', shared: '共同', parents: '親' };
export const SIDES = { groom: '新郎側', bride: '新婦側' };
export const RELS = { family: '親族', friend: '友人', work: '会社関係', other: 'その他' };
export const RSVP = { pending: '未回答', yes: '出席', no: '欠席' };
export const INVITE = { none: '未送付', sent: '送付済み' };
export const INCOME_TYPES = { savings: '貯蓄の入金', parent: '親からの援助', bonus: 'ボーナス', subsidy: '補助金・祝い金', other: 'その他の入金' };
export const SUPPORT_TYPES = ['parent', 'subsidy'];
export const METHODS = ['銀行振込', 'クレジットカード', '現金', 'デビットカード', '口座引き落とし', 'その他'];
export const TRIP_STATUS = ['未予約', '予約中', '予約済み', '手配完了'];
export const SEED_CLOCK = '000000000000000-seed';

export function todayISO(d = new Date()) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
export function isISODate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}
export function daysBetween(a, b) {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}
export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}
export function fmtDate(iso, { week = false, year = false } = {}) {
  if (!isISODate(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const w = '日月火水木金土'[new Date(y, m - 1, d).getDay()];
  return (year ? y + '/' : '') + m + '/' + d + (week ? '(' + w + ')' : '');
}

// 初期データ（すべて仮登録。後から編集・削除できる）
export function seedData() {
  const s = (rec) => ({ ...rec, _t: Object.fromEntries(Object.keys(rec).filter((k) => k !== 'id').map((k) => [k, SEED_CLOCK])) });
  return {
    settings: [s({ id: 'main', weddingDate: '2027-02-20', venue: 'ミライエウェディング', guestPlan: 52, weddingBudget: 4800000, tripBudget: 980000, groomName: '新郎', brideName: '新婦', seeded: true })],
    trip: [s({ id: 'main', destination: 'ハワイ', depart: '2027-02-21', ret: '2027-02-27', travelers: 2, airline: '', flights: '', hotel: '', bookingRef: '', status: '予約中', memo: '' })],
    rates: [s({ id: 'USD', rate: 150, updatedOn: '' })],
    weddingItems: [s({
      id: 'seed-w-total', cat: '式場・会場使用料', name: '見積もり総額（仮・内訳未入力）', vendor: 'ミライエウェディング', method: '銀行振込', due: '',
      initial: 4800000, latest: null, final: null, reason: '', unplanned: false, memo: '見積書が届いたら「内訳に分ける」でカテゴリーごとに分けてください。分けた分だけこの金額が減るので総額は変わりません。', files: [], hist: [{ d: '2026-12-01', v: 4800000 }],
    })],
    tripItems: [s({
      id: 'seed-t-total', cat: 'その他', name: '旅行費用（仮・内訳未入力）', phase: 'booking', budget: 980000, booked: null, cur: 'JPY', vendor: '', ref: '', status: '予約中', method: '', memo: '航空券・ホテルなどの内訳が決まったら「内訳に分ける」で分けてください。', files: [], hist: [{ d: '2026-12-01', v: 980000 }],
    })],
    payments: [
      s({ id: 'seed-p-w1', scope: 'wedding', itemId: 'seed-w-total', title: '申込金（仮）', amount: 100000, cur: 'JPY', jpy: null, status: 'paid', due: '', paidOn: '2026-12-01', accountId: 'none', payer: 'shared', method: '銀行振込', local: false, memo: '初期データ。支払い済み10万円。支払い元の口座が分かれば変更してください（「資金から差し引かない」は登録時の残高に反映済みの意味）。', files: [] }),
      s({ id: 'seed-p-t1', scope: 'trip', itemId: 'seed-t-total', title: '旅行の予約金（仮）', amount: 180000, cur: 'JPY', jpy: null, status: 'paid', due: '', paidOn: '2026-12-01', accountId: 'none', payer: 'shared', method: 'クレジットカード', local: false, memo: '初期データ。支払い済み18万円。', files: [] }),
    ],
    accounts: [
      s({ id: 'seed-a-groom', name: '新郎の貯蓄', owner: 'groom', kind: 'cash', opening: 620000, adj: [], memo: '' }),
      s({ id: 'seed-a-groom-inv', name: '新郎の投資資産', owner: 'groom', kind: 'invest', opening: 800000, adj: [], memo: '換金するまで使える現金には含めません。換金は「資金移動」で現金口座へ。' }),
      s({ id: 'seed-a-bride', name: '新婦の貯蓄', owner: 'bride', kind: 'cash', opening: 1000000, adj: [], memo: '' }),
      s({ id: 'seed-a-hand', name: '手元現金・ご祝儀', owner: 'shared', kind: 'cash', opening: 0, adj: [], memo: '受け取ったご祝儀は、銀行に入れるまでここに入ります。' }),
    ],
    incomes: [
      s({ id: 'seed-i-parent', type: 'parent', name: '親からの援助', owner: 'parents', expDate: '2027-01-31', expAmount: 1800000, certainty: 'firm', status: 'planned', actDate: '', actAmount: null, accountId: '', purpose: '結婚式', memo: '仮登録。受け取ったら「入金を確認」で入金済みにします。' }),
      s({ id: 'seed-i-bonus', type: 'bonus', name: 'ボーナス', owner: 'shared', expDate: '2026-12-25', expAmount: 800000, certainty: 'tentative', status: 'planned', actDate: '', actAmount: null, accountId: '', purpose: '結婚式・新婚旅行', memo: '入金が確認されるまでは予定資金として扱います。' }),
    ],
    transfers: [],
    guests: [],
    days: tripDaysSeed('2027-02-21', '2027-02-27').map(s),
    files: [],
    priceLog: [],
    extras: [],
  };
}

export function tripDaysSeed(depart, ret) {
  const labels = ['移動・チェックイン', '観光', 'ショッピング', 'アクティビティ', 'ホテル滞在', '自由行動', '移動・帰国'];
  const n = Math.max(0, Math.min(30, daysBetween(depart, ret)));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const label = i === n ? '移動・帰国' : (labels[i] || '自由行動');
    out.push({ id: 'day-' + addDays(depart, i), date: addDays(depart, i), label, budget: 0 });
  }
  return out;
}
