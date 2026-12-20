// AIアシスタント。まず登録データから計算で答え（通信なし）、APIキーがあれば Claude に詳しく聞ける。
// どの数字が「確定」でどれが「見込み・予測」かを必ず分けて示す。
import { yen } from './money.js';
import { fmtDate, daysBetween, OWNERS } from './model.js';

export const QUESTIONS = [
  ['can', '今の資金で結婚式を実施できる？'],
  ['left', '結婚式後に手元にいくら残る？'],
  ['burden', 'ご祝儀を考えると自己負担はいくら？'],
  ['need', 'これからいくら資金が必要？'],
  ['over', '見積もりから増えた項目は？'],
  ['save', '節約できそうな項目は？'],
  ['trip', '新婚旅行の予想額は？'],
  ['schedule', '支払いスケジュールに問題はない？'],
];

export function detectIntent(q) {
  const s = String(q);
  if (/節約|削れ|減らせ|安く/.test(s)) return 'save';
  if (/旅行|ハワイ|ハネムーン|現地/.test(s)) return 'trip';
  if (/スケジュール|期限|いつ|資金繰り|問題/.test(s)) return 'schedule';
  if (/オーバー|超過|超え|増え/.test(s)) return 'over';
  if (/残る|残り|手元|式後|結婚式後/.test(s)) return 'left';
  if (/自己負担|ご祝儀|持ち出し/.test(s)) return 'burden';
  if (/必要|あといくら|不足|足りな|貯め/.test(s)) return 'need';
  if (/実施|できる|大丈夫|足りる/.test(s)) return 'can';
  return 'summary';
}

const F = (text) => ({ tag: 'fix', text }); // 確定（登録済みの事実）
const E = (text) => ({ tag: 'est', text }); // 見込み・予測（未確定の値を含む）
const P = (text) => ({ tag: '', text }); // 説明

export function answer(intent, c, db) {
  const out = [];
  const confirmedCost = c.wItems.filter((x) => x.c.confirmed).reduce((a, x) => a + x.c.cost, 0);
  switch (intent) {
    case 'can': {
      const ok = c.needAdditional <= 0;
      out.push(ok ? P('はい、確定している資金だけで今後の支払いをまかなえる見込みです。') : P(`確定している資金だけでは ${yen(c.needAdditional)} 足りません。`));
      out.push(F(`使える現金（貯蓄）${yen(c.cash)}、確定入金予定 ${yen(c.firmIncome)}`));
      out.push(E(`今後の支払い ${yen(c.totalUnpaid)}（うち最終確定済みの項目 ${yen(Math.max(0, confirmedCost - c.wItems.filter((x) => x.c.confirmed).reduce((a, x) => a + x.c.paid, 0)))}、残りは見積もりベース）`));
      if (!ok) {
        out.push(E(`見込みの入金 ${yen(c.tentativeIncome)} とご祝儀の未受取 ${yen(c.gifts.outstanding)} を含めると ${c.needWithForecast > 0 ? yen(c.needWithForecast) + ' 不足' : '足ります'}`));
        if (c.invest > 0) out.push(F(`投資資産 ${yen(c.invest)} を換金すれば ${c.needWithInvest > 0 ? 'なお ' + yen(c.needWithInvest) + ' 不足' : '確定分だけでも足ります'}`));
      }
      out.push(E(`結婚式の予想額は ${yen(c.wedding.cost)}（支払い済み ${yen(c.wedding.paid)}）`));
      break;
    }
    case 'left': {
      out.push(E(`結婚式後に手元に残るお金は ${c.afterWedding < 0 ? '−' + yen(-c.afterWedding) + '（不足）' : yen(c.afterWedding)} の見込みです。`));
      out.push(P(`計算：今の貯蓄 ${yen(c.cash)} ＋ 入金予定 ${yen(c.plannedIncome)} ＋ 未受取のご祝儀 ${yen(c.gifts.outstanding)} − 結婚式のこれからの支払い ${yen(c.wedding.unpaid)}`));
      if (c.trip.unpaid > 0) out.push(E(`新婚旅行の残り ${yen(c.trip.unpaid)} も払うと ${c.afterTrip < 0 ? '−' + yen(-c.afterTrip) : yen(c.afterTrip)} です`));
      if (c.extrasTotal > 0) out.push(E(`予備資金・式のあとの予定 ${yen(c.extrasTotal)} を取り分けると ${c.afterExtras < 0 ? '−' + yen(-c.afterExtras) : yen(c.afterExtras)} です`));
      if (c.invest > 0) out.push(F(`投資 ${yen(c.invest)} は含めていません`));
      break;
    }
    case 'burden': {
      out.push(E(`最終自己負担見込みは ${yen(c.finalBurden)} です。`));
      out.push(E(`計算：総費用 ${yen(c.totalCost)} − ご祝儀見込み ${yen(c.gifts.forecast)} − 親の援助・補助金 ${yen(c.support)}`));
      out.push(F(`ご祝儀の受取済み ${yen(c.gifts.received)}（${c.gifts.receivedCount}組）`));
      out.push(E(`ご祝儀の未受取（予想額）${yen(c.gifts.outstanding)}`));
      if (c.supportReceived < c.support) out.push(E(`援助のうち未入金 ${yen(c.support - c.supportReceived)} は予定額で計算しています`));
      if (c.recoveryRate !== null) out.push(E(`結婚式費用に対するご祝儀の回収率 ${Math.round(c.recoveryRate * 100)}%`));
      if (!db.guests.length) out.push(P('ゲストとご祝儀の予想額がまだ登録されていないため、ご祝儀は0円で計算しています。ご祝儀タブで登録すると自動で更新されます。'));
      break;
    }
    case 'need': {
      out.push(c.needAdditional > 0 ? E(`必要追加資金は ${yen(c.needAdditional)} です。`) : E(`確定分だけで ${yen(-c.needAdditional)} の余裕があります。`));
      out.push(P(`計算：今後の支払い ${yen(c.totalUnpaid)} − 使える現金 ${yen(c.cash)} − 確定入金予定 ${yen(c.firmIncome)}`));
      for (const i of db.incomes.filter((x) => x.status !== 'received')) out.push((i.certainty === 'firm' ? F : E)(`${i.name} ${yen(i.expAmount)}（${i.expDate ? fmtDate(i.expDate, { year: true }) : '日付未定'}・${i.certainty === 'firm' ? '確定' : '見込み'}）`));
      if (c.needAdditional > 0 && db.settings.weddingDate) {
        const days = daysBetween(c.today, db.settings.weddingDate);
        if (days > 30) out.push(E(`挙式日まで約${Math.floor(days / 30.4375)}か月。毎月 ${yen(Math.ceil(c.needAdditional / (days / 30.4375)))} ずつ用意すれば間に合う計算です`));
      }
      break;
    }
    case 'over': {
      const list = c.increases.slice(0, 5);
      if (!list.length && !c.tripOver.length) out.push(P('当初見積もりから増えた項目、予想額より高くなった旅行費用はありません。'));
      for (const x of list) out.push((x.c.confirmed ? F : E)(`${x.it.name}：${yen(x.c.initial)} → ${yen(x.c.latest)}（${yen(x.c.diff, { sign: true })}）${x.it.reason ? '理由：' + x.it.reason : ''}`));
      for (const x of c.tripOver.slice(0, 3)) out.push(E(`旅行｜${x.it.name}：予想額 ${yen(x.c.budget)} に対し ${yen(x.c.cost)}（${yen(x.c.over, { sign: true })}）`));
      for (const d of c.days.filter((d) => d.over)) out.push(F(`${fmtDate(d.d.date)}（${d.d.label}）：予算 ${yen(d.budget)} に対して ${yen(d.spent)} 使っています`));
      break;
    }
    case 'save': {
      const open = c.wItems.filter((x) => !x.c.confirmed && x.c.unpaid > 0).sort((a, b) => b.c.cost - a.c.cost);
      if (!open.length) { out.push(P('未確定で未払いの結婚式費用がないため、見直せる余地はデータ上ありません。')); }
      else {
        out.push(P('まだ金額が確定しておらず、未払いが残っている大きな項目から見直すのが効果的です。'));
        for (const x of open.slice(0, 4)) out.push(E(`${x.it.name}（${x.it.cat}）${yen(x.c.cost)}・総費用の${Math.round((x.c.cost / Math.max(1, c.totalCost)) * 100)}%`));
      }
      const up = c.increases.filter((x) => !x.c.confirmed).slice(0, 3);
      if (up.length) out.push(P('当初より増えた未確定の項目は、増額分の取り消しや代替プランを交渉できる候補です：' + up.map((x) => `${x.it.name}（${yen(x.c.diff, { sign: true })}）`).join('、')));
      const per = c.gifts.attendingPeople;
      const food = c.wItems.filter((x) => x.it.cat === '料理・飲み物').reduce((a, x) => a + x.c.cost, 0);
      if (per && food) out.push(E(`料理・飲み物は出席者1人あたり ${yen(Math.round(food / per))}（出席 ${per}名で計算）`));
      const local = c.tItems.filter((x) => x.it.phase === 'local' && x.c.budget > 0);
      if (local.length) out.push(E(`旅行の現地支出の予算 ${yen(c.trip.localBudget)}（${local.map((x) => x.it.name).join('・')}）`));
      out.push(P('どれを削るかはおふたりの優先順位次第です。金額が確定したら「最終確定金額」を入れると見込みが正確になります。'));
      break;
    }
    case 'trip': {
      const tr = c.trip;
      out.push(E(`新婚旅行の予想額は ${yen(tr.cost)} です。`));
      out.push(F(`支払い済み ${yen(tr.paid)}（うち現地支出 ${yen(tr.localSpent)}）`));
      out.push(E(`見込み総額 ${yen(tr.cost)}（予約費用 ${yen(tr.bookingCost)}・現地 ${yen(Math.max(tr.localBudget, tr.localSpent))}）`));
      const rates = db.rateRecords.filter((r) => r.rate > 0).map((r) => `1${r.id}=${r.rate}円`).join('、');
      if (rates) out.push(P(`外貨の未払い分は登録レート（${rates}）で換算した予測です。支払い済みの外貨は確定した円額で計算しています。`));
      break;
    }
    case 'schedule': {
      const overdue = c.schedule.filter((r) => r.status === 'overdue');
      const soon = c.schedule.filter((r) => r.status === 'planned' && r.date && daysBetween(c.today, r.date) <= 14);
      const undated = c.schedule.filter((r) => r.status !== 'paid' && r.undated);
      if (overdue.length) out.push(F(`期限切れの未払いが${overdue.length}件：` + overdue.map((r) => `${r.title}（${fmtDate(r.date)}・${yen(r.jpy)}）`).join('、')));
      if (soon.length) out.push(F(`2週間以内の支払い：` + soon.map((r) => `${fmtDate(r.date)} ${r.title} ${yen(r.jpy)}`).join('、')));
      const cf = c.cashflow.firm;
      out.push(cf.shortDate ? E(`確定入金だけで資金繰りを計算すると、${fmtDate(cf.shortDate, { year: true })} に資金が不足します（最低残高 ${yen(cf.min)}）。`) : E(`確定入金だけで計算しても、残高は最低 ${yen(cf.min)}（${fmtDate(cf.minDate)}）で不足しません。`));
      const fc = c.cashflow.forecast;
      if (cf.shortDate) out.push(E(fc.shortDate ? `見込み入金・ご祝儀を含めても ${fmtDate(fc.shortDate)} に不足します。` : '見込み入金・ご祝儀を含めれば不足しません。入金のタイミングを確認してください。'));
      if (undated.length) out.push(P(`期限が未設定の支払いが${undated.length}件（${yen(undated.reduce((a, r) => a + r.jpy, 0))}）あります。期限を入れると資金繰りの精度が上がります（未設定分は挙式日・出発日に支払う前提で計算）。`));
      if (!overdue.length && !soon.length && !cf.shortDate) out.push(P('今のところ、支払いスケジュールに問題は見つかりません。'));
      break;
    }
    default: {
      out.push(E(`最終自己負担見込み ${yen(c.finalBurden)}・必要追加資金 ${yen(Math.max(0, c.needAdditional))}`));
      out.push(F(`支払い済み ${yen(c.totalPaid)}／使える現金 ${yen(c.cash)}`));
      out.push(P('下の質問を選ぶか、「旅行の予想額は？」のように聞いてください。'));
    }
  }
  return out;
}

// Claude に渡す要約（個人名は送らない：ゲスト名・口座名は伏せる）
export function contextForAI(c, db) {
  return {
    today: c.today,
    weddingDate: db.settings.weddingDate, venue: db.settings.venue, guestPlan: db.settings.guestPlan,
    trip: { destination: db.trip.destination, depart: db.trip.depart, return: db.trip.ret, travelers: db.trip.travelers },
    budgets: { wedding: c.wedding.budget, trip: c.trip.budget, total: c.totalBudget },
    totals: {
      costEstimate: c.totalCost, paid: c.totalPaid, unpaid: c.totalUnpaid, budgetLeft: c.budgetLeft,
      weddingCost: c.wedding.cost, weddingPaid: c.wedding.paid, tripCost: c.trip.cost, tripPaid: c.trip.paid, tripLocalSpent: c.trip.localSpent,
      cash: c.cash, investments: c.invest, firmIncomePlanned: c.firmIncome, tentativeIncomePlanned: c.tentativeIncome,
      giftForecast: c.gifts.forecast, giftReceived: c.gifts.received, giftOutstanding: c.gifts.outstanding, support: c.support,
      finalBurden: c.finalBurden, needAdditional: c.needAdditional, cashLeftAfterWedding: c.afterWedding, cashLeftAfterTrip: c.afterTrip, reservesAndAfterPlans: c.extrasTotal, cashLeftAfterReserves: c.afterExtras,
    },
    weddingItems: c.wItems.map((x) => ({ category: x.it.cat, name: x.it.name, initialEstimate: x.c.initial, latestEstimate: x.c.latest, confirmed: x.c.confirmed, cost: x.c.cost, paid: x.c.paid, due: x.it.due || null, increaseReason: x.it.reason || null, unplanned: !!x.it.unplanned })),
    tripItems: c.tItems.map((x) => ({ category: x.it.cat, name: x.it.name, phase: x.it.phase, budget: x.c.budget, currency: x.it.cur, booked: x.it.booked, cost: x.c.cost, paid: x.c.paid })),
    incomes: db.incomes.map((i) => ({ type: i.type, owner: OWNERS[i.owner], expected: i.expAmount, expectedDate: i.expDate, certainty: i.certainty, status: i.status, actual: i.actAmount })),
    schedule: c.schedule.filter((r) => r.status !== 'paid').map((r) => ({ date: r.date || null, title: r.title, scope: r.scope, amountJPY: r.jpy, overdue: r.status === 'overdue' })),
    cashflow: { firmOnly: { minBalance: c.cashflow.firm.min, minDate: c.cashflow.firm.minDate, shortDate: c.cashflow.firm.shortDate }, withForecast: { minBalance: c.cashflow.forecast.min, shortDate: c.cashflow.forecast.shortDate } },
    days: c.days.map((d) => ({ date: d.d.date, label: d.d.label, budget: d.budget, spent: d.spent })),
    fxRates: db.rates,
    guests: { records: db.guests.length, attendingPeople: c.gifts.attendingPeople, bySide: c.gifts.bySide, byRelation: c.gifts.byRel },
  };
}

const SYSTEM = `あなたは結婚式と新婚旅行の資金管理アプリに組み込まれたアシスタントです。
ユーザー（結婚するふたり）が登録したデータの要約がJSONで渡されます。必ずこのデータを根拠に、日本語で簡潔に答えてください。
- 金額は円で、カンマ区切りで示す。計算した場合は式も短く示す。
- 登録済みの事実（支払い済み、入金済み、受取済み、最終確定金額）は【確定】、見積もり・予定・予想・為替換算・あなたの推測を含む値は【見込み】と行頭に付けて区別する。
- データにないことは推測で埋めず、「未登録」と伝え、どこに何を登録すればよいかを案内する。
- 一般論だけの回答はしない。最後に、データから言える次の行動を1〜2個だけ挙げる。
- 投資の売却や借入などの判断は、ふたりの判断事項として選択肢と金額の影響だけを示す。`;

// Claude（公式 SDK をブラウザから利用。キーはこの端末にだけ保存）
export async function askClaude({ apiKey, question, history, context, onText }) {
  const { default: Anthropic } = await import('https://esm.sh/@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  const messages = [
    ...history.slice(-6),
    { role: 'user', content: `【登録データ（${context.today}時点）】\n${JSON.stringify(context)}\n\n【質問】\n${question}` },
  ];
  const stream = client.beta.messages.stream({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium' },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    messages,
  });
  stream.on('text', (t) => onText(t));
  const final = await stream.finalMessage();
  if (final.stop_reason === 'refusal') throw new Error('この質問には回答できませんでした。別の聞き方を試してください。');
  return final.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}
