const GAS_WEB_APP_URL = 'https://script.google.com/macros/s/AKfycbxdqBj8ot6YtEhEN5W4xvhnfI5-cacNTlIm1KTLNBz6MXxKLDwwf71wBMA5nXzH1SUL/exec';

const STORAGE_KEY_ACCOUNTS = 'cc_manager_accounts_v2';
const STORAGE_KEY_TXS = 'cc_manager_txs_v2';
const STORAGE_KEY_GIFTS = 'cc_manager_gifts_v1';
const STORAGE_KEY_TODO_STATE = 'cc_manager_todo_state_v1';
const STORAGE_KEY_TUTORIAL_SEEN = 'cc_manager_tutorial_seen_v2';
const STORAGE_KEY_ACTUAL_SHIGA = 'cc_manager_actual_shiga_v1';

const ACCOUNT_DEFS = [
  {
    id: 'free',
    bank: '滋賀銀行',
    name: '自由費',
    note: '日常決済・ATM引出・PayPay振替元',
    defaultBalance: 27194,
    goal: null,
    displayMode: 'usable'
  },
  {
    id: 'mc',
    bank: '滋賀銀行',
    name: 'マクド',
    note: 'マクド専用予算枠',
    defaultBalance: 3000,
    goal: null,
    displayMode: 'usable'
  },
  {
    id: 'travel',
    bank: 'ソニー銀行',
    name: '海外旅行積立貯金',
    note: '旅行決済・積立用',
    defaultBalance: 46000,
    goal: 200000,
    displayMode: 'usable'
  },
  {
    id: 'debt',
    bank: '現金',
    name: '父親借金返済',
    note: '現金手渡し返済（新規借入はマイナス計上）',
    defaultBalance: 57571,
    goal: 162033,
    displayMode: 'debt'
  },
  {
    id: 'nisa',
    bank: '関西みらい銀行',
    name: 'NISA積立（オルカン）',
    note: '父親に毎月1万円を渡して代理運用',
    defaultBalance: 20000,
    goal: 1000000,
    displayMode: 'investment'
  },
  {
    id: 'saving',
    bank: 'ゆうちょ銀行',
    name: '普通貯金',
    note: 'サブスク引落・利子付与口座',
    defaultBalance: 10851,
    goal: 200000,
    displayMode: 'usable'
  }
];

const INITIAL_HISTORY_SEED = [
  { id: 101, type: 'income', date: '2026-10-15', account: 'saving', amount: 3, memo: '利子等（ゆうちょ銀行）', category: 'その他', cycleKey: null, paid: true },
  { id: 102, type: 'withdraw', date: '2026-10-25', account: 'saving', amount: 770, memo: 'サブスク引落（10月分）', category: '趣味', cycleKey: null, paid: true },
  { id: 103, type: 'withdraw', date: '2026-10-28', account: 'debt', amount: 529, memo: '新規借入（現金）', category: '借入', cycleKey: null, paid: true },
  { id: 104, type: 'withdraw', date: '2026-10-30', account: 'debt', amount: 6900, memo: '新規借入（現金）', category: '借入', cycleKey: null, paid: true },
  { id: 105, type: 'withdraw', date: '2026-11-25', account: 'saving', amount: 770, memo: 'サブスク引落（11月分）', category: '趣味', cycleKey: null, paid: true }
];

const DEFAULT_ALLOCATIONS = {
  free: 27194,
  mc: 3000,
  travel: 25000,
  debt: 20000,
  nisa: 10000,
  saving: 6000
};

const SHEET_TARGET_ACCOUNTS = ['travel', 'debt', 'nisa', 'saving'];
const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];

const HISTORY_PAGE_SIZE = 15;
let historyVisibleLimit = HISTORY_PAGE_SIZE;

let accountBalances = loadAccounts();
let transactions = loadTransactions();
let gifts = loadGifts();
let todoState = loadTodoState();
let currentTutorialStep = 1;
const totalTutorialSteps = 4;

const nowInit = new Date();
let calYear = nowInit.getFullYear();
let calMonth = nowInit.getMonth() + 1;
let selectedDateStr = formatDateISO(nowInit);

function syncToSpreadsheet(payload) {
  if (!GAS_WEB_APP_URL) return;
  fetch(GAS_WEB_APP_URL, {
    method: 'POST',
    mode: 'no-cors',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8'
    },
    body: JSON.stringify(payload)
  }).catch(err => {
    console.error('Spreadsheet sync error:', err);
  });
}

function pushFullStateToCloud() {
  syncToSpreadsheet({
    action: 'sync_state',
    updatedAt: new Date().toISOString(),
    accountBalances,
    transactions,
    gifts,
    todoState
  });
}

async function pullFullStateFromCloud() {
  if (!GAS_WEB_APP_URL) return;
  try {
    const res = await fetch(`${GAS_WEB_APP_URL}?t=${Date.now()}`);
    if (!res.ok) return;
    const data = await res.json();
    if (data && data.status === 'ok') {
      if (data.accountBalances) {
        accountBalances = data.accountBalances;
        localStorage.setItem(STORAGE_KEY_ACCOUNTS, JSON.stringify(accountBalances));
      }
      if (Array.isArray(data.transactions)) {
        transactions = data.transactions.map(t => (t.category === '交際' ? { ...t, category: '遊興費' } : t));
        localStorage.setItem(STORAGE_KEY_TXS, JSON.stringify(transactions));
      }
      if (Array.isArray(data.gifts)) {
        gifts = data.gifts;
        localStorage.setItem(STORAGE_KEY_GIFTS, JSON.stringify(gifts));
      }
      if (data.todoState && data.todoState.monthKey === getCurrentMonthKey()) {
        todoState = data.todoState;
        localStorage.setItem(STORAGE_KEY_TODO_STATE, JSON.stringify(todoState));
      }
      renderAll();
    } else if (data && data.status === 'empty') {
      pushFullStateToCloud();
    }
  } catch (err) {
    console.error('Cloud load error:', err);
  }
}

function formatYearMonthForSheet(dateStr) {
  const [y, m] = dateStr.split('-').map(Number);
  return `${y}/${m}`;
}

function getCurrentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function loadAccounts() {
  const saved = localStorage.getItem(STORAGE_KEY_ACCOUNTS);
  if (saved) return JSON.parse(saved);
  const initial = {};
  ACCOUNT_DEFS.forEach(acc => {
    initial[acc.id] = acc.defaultBalance;
  });
  return initial;
}

function saveAccounts() {
  localStorage.setItem(STORAGE_KEY_ACCOUNTS, JSON.stringify(accountBalances));
}

function loadTransactions() {
  const saved = localStorage.getItem(STORAGE_KEY_TXS);
  if (saved) {
    const parsed = JSON.parse(saved);
    return parsed.map(t => (t.category === '交際' ? { ...t, category: '遊興費' } : t));
  }
  localStorage.setItem(STORAGE_KEY_TXS, JSON.stringify(INITIAL_HISTORY_SEED));
  return [...INITIAL_HISTORY_SEED];
}

function saveTransactions() {
  localStorage.setItem(STORAGE_KEY_TXS, JSON.stringify(transactions));
}

function loadGifts() {
  const saved = localStorage.getItem(STORAGE_KEY_GIFTS);
  if (saved) return JSON.parse(saved);
  return [];
}

function saveGifts() {
  localStorage.setItem(STORAGE_KEY_GIFTS, JSON.stringify(gifts));
}

function loadTodoState() {
  const currentMonth = getCurrentMonthKey();
  const saved = localStorage.getItem(STORAGE_KEY_TODO_STATE);
  if (saved) {
    const parsed = JSON.parse(saved);
    if (parsed.monthKey === currentMonth) {
      return parsed;
    }
  }
  return {
    monthKey: currentMonth,
    allocated: false,
    allocations: { ...DEFAULT_ALLOCATIONS },
    checked: {},
    forceExpand: false
  };
}

function saveTodoState() {
  localStorage.setItem(STORAGE_KEY_TODO_STATE, JSON.stringify(todoState));
}

function getAccountDef(id) {
  return ACCOUNT_DEFS.find(a => a.id === id) || ACCOUNT_DEFS[0];
}

function formatAccountLabel(id) {
  const acc = getAccountDef(id);
  return `${acc.bank}（${acc.name}）`;
}

function formatYen(num) {
  return '¥' + Math.round(Number(num)).toLocaleString('ja-JP');
}

function formatDateISO(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDateISO(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function diffDaysInclusive(startObj, endObj) {
  const s = new Date(startObj.getFullYear(), startObj.getMonth(), startObj.getDate());
  const e = new Date(endObj.getFullYear(), endObj.getMonth(), endObj.getDate());
  return Math.max(1, Math.round((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)) + 1);
}

function nthWeekdayOfMonth(year, month, weekday, n) {
  const firstDay = new Date(year, month - 1, 1).getDay();
  const offset = (weekday - firstDay + 7) % 7;
  return 1 + offset + (n - 1) * 7;
}

function getVernalEquinoxDay(year) {
  return Math.floor(20.8431 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

function getAutumnalEquinoxDay(year) {
  return Math.floor(23.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

function isFixedHoliday(y, m, d) {
  if (m === 1 && d === 1) return true;
  if (m === 1 && d === nthWeekdayOfMonth(y, 1, 1, 2)) return true;
  if (m === 2 && d === 11) return true;
  if (m === 2 && d === 23) return true;
  if (m === 3 && d === getVernalEquinoxDay(y)) return true;
  if (m === 4 && d === 29) return true;
  if (m === 5 && (d === 3 || d === 4 || d === 5)) return true;
  if (m === 7 && d === nthWeekdayOfMonth(y, 7, 1, 3)) return true;
  if (m === 8 && d === 11) return true;
  if (m === 9 && d === nthWeekdayOfMonth(y, 9, 1, 3)) return true;
  if (m === 9 && d === getAutumnalEquinoxDay(y)) return true;
  if (m === 10 && d === nthWeekdayOfMonth(y, 10, 1, 2)) return true;
  if (m === 11 && (d === 3 || d === 23)) return true;
  return false;
}

function isNationalHoliday(dateObj) {
  const y = dateObj.getFullYear();
  const m = dateObj.getMonth() + 1;
  const d = dateObj.getDate();

  if (isFixedHoliday(y, m, d)) return true;

  const prev = new Date(y, m - 1, d - 1);
  const next = new Date(y, m - 1, d + 1);
  if (isFixedHoliday(prev.getFullYear(), prev.getMonth() + 1, prev.getDate()) &&
      isFixedHoliday(next.getFullYear(), next.getMonth() + 1, next.getDate())) {
    return true;
  }

  let check = new Date(y, m - 1, d - 1);
  while (true) {
    const cy = check.getFullYear();
    const cm = check.getMonth() + 1;
    const cd = check.getDate();
    if (!isFixedHoliday(cy, cm, cd)) break;
    if (check.getDay() === 0) return true;
    check = new Date(cy, cm - 1, cd - 1);
  }

  return false;
}

function isBankHoliday(dateObj) {
  const dow = dateObj.getDay();
  if (dow === 0 || dow === 6) return true;

  const m = dateObj.getMonth() + 1;
  const d = dateObj.getDate();
  if ((m === 12 && d === 31) || (m === 1 && (d === 2 || d === 3))) {
    return true;
  }

  return isNationalHoliday(dateObj);
}

function getActualSalaryDate(year, month) {
  const nominal = new Date(year, month - 1, 15);
  const actual = new Date(nominal);
  while (isBankHoliday(actual)) {
    actual.setDate(actual.getDate() - 1);
  }
  return {
    nominal,
    actual,
    isShifted: nominal.getTime() !== actual.getTime()
  };
}

function getActualCardPayDate(year, month) {
  const nominal = new Date(year, month - 1, 10);
  const actual = new Date(nominal);
  while (isBankHoliday(actual)) {
    actual.setDate(actual.getDate() + 1);
  }
  return {
    nominal,
    actual,
    isShifted: nominal.getTime() !== actual.getTime()
  };
}

function getCurrentSalaryPeriod(todayObj = new Date()) {
  const today = new Date(todayObj.getFullYear(), todayObj.getMonth(), todayObj.getDate());
  const y = today.getFullYear();
  const m = today.getMonth() + 1;

  const thisSalary = getActualSalaryDate(y, m).actual;

  let startDate;
  let nextSalaryDate;

  if (today.getTime() >= thisSalary.getTime()) {
    startDate = new Date(thisSalary);
    const nextY = m === 12 ? y + 1 : y;
    const nextM = m === 12 ? 1 : m + 1;
    nextSalaryDate = getActualSalaryDate(nextY, nextM).actual;
  } else {
    const prevY = m === 1 ? y - 1 : y;
    const prevM = m === 1 ? 12 : m - 1;
    startDate = getActualSalaryDate(prevY, prevM).actual;
    nextSalaryDate = new Date(thisSalary);
  }

  const endDate = new Date(nextSalaryDate);
  endDate.setDate(endDate.getDate() - 1);

  const prevEndDate = new Date(startDate);
  prevEndDate.setDate(prevEndDate.getDate() - 1);
  const sY = startDate.getFullYear();
  const sM = startDate.getMonth() + 1;
  const pY = sM === 1 ? sY - 1 : sY;
  const pM = sM === 1 ? 12 : sM - 1;
  const prevStartDate = getActualSalaryDate(pY, pM).actual;

  const totalDays = diffDaysInclusive(startDate, endDate);
  const elapsedDays = Math.min(totalDays, diffDaysInclusive(startDate, today));
  const remainingDays = Math.max(1, totalDays - elapsedDays + 1);

  return {
    startDate,
    endDate,
    nextSalaryDate,
    prevStartDate,
    prevEndDate,
    totalDays,
    elapsedDays,
    remainingDays
  };
}

function formatMonthDayWithWeek(dateObj) {
  const m = dateObj.getMonth() + 1;
  const d = dateObj.getDate();
  const w = WEEKDAYS_JA[dateObj.getDay()];
  return `${m}月${d}日(${w})`;
}

function getPaymentCycleKey(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  let payYear = y;
  let payMonth = m;

  if (d <= 15) {
    payMonth += 1;
  } else {
    payMonth += 2;
  }

  if (payMonth > 12) {
    payYear += Math.floor((payMonth - 1) / 12);
    payMonth = ((payMonth - 1) % 12) + 1;
  }

  return `${payYear}-${String(payMonth).padStart(2, '0')}`;
}

function formatCycleLabel(cycleKey) {
  if (!cycleKey) return '即時反映';
  const [y, m] = cycleKey.split('-').map(Number);
  const payInfo = getActualCardPayDate(y, m);
  const actualStr = formatMonthDayWithWeek(payInfo.actual);
  if (payInfo.isShifted) {
    return `${y}年${actualStr}払い（後ろ倒し）`;
  }
  return `${y}年${actualStr}払い`;
}

function getCyclePeriodText(cycleKey) {
  const [y, m] = cycleKey.split('-').map(Number);
  let startYear = y;
  let startMonth = m - 2;
  let endYear = y;
  let endMonth = m - 1;

  if (startMonth <= 0) {
    startYear -= 1;
    startMonth += 12;
  }
  if (endMonth <= 0) {
    endYear -= 1;
    endMonth += 12;
  }

  return `対象期間: ${startYear}/${startMonth}/16 〜 ${endYear}/${endMonth}/15`;
}

function getCycleCloseDateStr(cycleKey) {
  const [y, m] = cycleKey.split('-').map(Number);
  let closeYear = y;
  let closeMonth = m - 1;
  if (closeMonth <= 0) {
    closeYear -= 1;
    closeMonth += 12;
  }
  return `${closeYear}-${String(closeMonth).padStart(2, '0')}-15`;
}

function isAdvanceOffsetEligible(tx) {
  if (!tx.isAdvance || !tx.advanceAmount || !tx.advanceDueDate || !tx.cycleKey) return false;
  if (tx.advanceReceived) return true;
  const closeDateStr = getCycleCloseDateStr(tx.cycleKey);
  return tx.advanceDueDate <= closeDateStr;
}

function getUpcomingCycleKeys() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const y = today.getFullYear();
  const m = today.getMonth() + 1;

  const thisMonthPay = getActualCardPayDate(y, m);

  let nextPayYear = y;
  let nextPayMonth = today.getTime() <= thisMonthPay.actual.getTime() ? m : m + 1;

  if (nextPayMonth > 12) {
    nextPayYear += 1;
    nextPayMonth -= 12;
  }

  let futurePayYear = nextPayYear;
  let futurePayMonth = nextPayMonth + 1;
  if (futurePayMonth > 12) {
    futurePayYear += 1;
    futurePayMonth -= 12;
  }

  const nextKey = `${nextPayYear}-${String(nextPayMonth).padStart(2, '0')}`;
  const futureKey = `${futurePayYear}-${String(futurePayMonth).padStart(2, '0')}`;

  return { nextKey, futureKey };
}

function calculateCycleSummary(cycleKey) {
  const targetTxs = transactions.filter(t => t.type === 'card' && t.cycleKey === cycleKey && !t.paid);
  const byAccount = {};
  const grossByAccount = {};
  ACCOUNT_DEFS.forEach(a => {
    byAccount[a.id] = 0;
    grossByAccount[a.id] = 0;
  });
  let total = 0;
  let grossTotal = 0;
  let advanceOffsetTotal = 0;

  targetTxs.forEach(item => {
    const offset = isAdvanceOffsetEligible(item) ? (item.advanceAmount || 0) : 0;
    const netAmount = Math.max(0, item.amount - offset);
    byAccount[item.account] = (byAccount[item.account] || 0) + netAmount;
    grossByAccount[item.account] = (grossByAccount[item.account] || 0) + item.amount;
    total += netAmount;
    grossTotal += item.amount;
    advanceOffsetTotal += offset;
  });

  return { total, grossTotal, advanceOffsetTotal, byAccount, grossByAccount, count: targetTxs.length };
}

function getTargetPayCycleForSalary(year, month) {
  let payYear = year;
  let payMonth = month + 1;
  if (payMonth > 12) {
    payYear += 1;
    payMonth -= 12;
  }
  return `${payYear}-${String(payMonth).padStart(2, '0')}`;
}

// 滋賀銀行（自由費＋マクド）の実質繰越残高を計算
function getShigaUsableCarryover() {
  const unpaidCardTxs = transactions.filter(t => t.type === 'card' && !t.paid);
  const reserved = { free: 0, mc: 0 };

  unpaidCardTxs.forEach(t => {
    if (t.account !== 'free' && t.account !== 'mc') return;
    const offset = isAdvanceOffsetEligible(t) ? (t.advanceAmount || 0) : 0;
    reserved[t.account] += Math.max(0, (Number(t.amount) || 0) - offset);
  });

  const freeUsable = (Number(accountBalances.free) || 0) - reserved.free;
  const mcUsable = (Number(accountBalances.mc) || 0) - reserved.mc;

  return {
    freeUsable,
    mcUsable,
    totalUsable: freeUsable + mcUsable,
    reserved
  };
}

function updateCarryoverPreview() {
  const totalEl = document.getElementById('carryoverTotalVal');
  const subEl = document.getElementById('carryoverBreakdownText');
  if (!totalEl || !subEl) return;

  const { freeUsable, mcUsable, totalUsable } = getShigaUsableCarryover();
  totalEl.textContent = formatYen(totalUsable);
  subEl.textContent = `自由費 ${formatYen(freeUsable)} ＋ マクド ${formatYen(mcUsable)}（未引落クレカ差し引き後）`;
}

function buildTodoItems(y, m) {
  const targetPayCycleKey = getTargetPayCycleForSalary(y, m);
  const cycleSummary = calculateCycleSummary(targetPayCycleKey);
  const cardByAcc = cycleSummary.byAccount;
  const alloc = todoState.allocations || DEFAULT_ALLOCATIONS;

  const netTravel = (alloc.travel || 0) - (cardByAcc.travel || 0);
  const netSaving = (alloc.saving || 0) - (cardByAcc.saving || 0);
  const netNisa = (alloc.nisa || 0) - (cardByAcc.nisa || 0);
  const netDebt = (alloc.debt || 0) - (cardByAcc.debt || 0);

  const depositTravel = Math.max(0, netTravel);
  const depositSaving = Math.max(0, netSaving);
  const depositNisa = Math.max(0, netNisa);
  const handoverDebt = Math.max(0, netDebt);

  const withdrawTotal = depositTravel + depositSaving + depositNisa + handoverDebt;
  const totalOffsetAmount =
    Math.min(alloc.travel || 0, cardByAcc.travel || 0) +
    Math.min(alloc.saving || 0, cardByAcc.saving || 0) +
    Math.min(alloc.nisa || 0, cardByAcc.nisa || 0) +
    Math.min(alloc.debt || 0, cardByAcc.debt || 0);

  const shigaRemain = (alloc.free || 0) + (alloc.mc || 0) + totalOffsetAmount;

  const items = [];

  if (withdrawTotal > 0) {
    items.push({
      id: 'withdraw_shiga',
      stepTag: 'STEP 1: 引き出し',
      isWithdraw: true,
      title: '滋賀銀行ATMで現金を引き出す',
      amount: withdrawTotal,
      desc: totalOffsetAmount > 0
        ? `クレカ引落相殺分 ${formatYen(totalOffsetAmount)} を自動差し引き済み（滋賀銀行へ残す自由費・引落充当計 ${formatYen(shigaRemain)}）`
        : `口座に残す自由費・マクド計 ${formatYen(shigaRemain)} を除いた他口座・手渡し分を一括引出`
    });
  }

  if (depositTravel > 0) {
    const used = cardByAcc.travel || 0;
    items.push({
      id: 'deposit_travel',
      stepTag: 'STEP 2: ATM入金',
      isWithdraw: false,
      title: 'ソニー銀行ATMへ入金（海外旅行積立貯金）',
      amount: depositTravel,
      desc: used > 0
        ? `積立予定 ${formatYen(alloc.travel)} − クレカ旅行利用 ${formatYen(used)} の差額のみ入金`
        : 'セブン銀行・イオン銀行・ローソン銀行等の提携ATMから入金'
    });
  } else if (netTravel < 0) {
    items.push({
      id: 'transfer_travel_shortage',
      stepTag: '不足分振込',
      isWithdraw: true,
      title: 'ソニー銀行 → 滋賀銀行へ不足分を振込・移動',
      amount: Math.abs(netTravel),
      desc: `クレカ旅行利用 ${formatYen(cardByAcc.travel)} が今月積立 ${formatYen(alloc.travel)} を上回っているため、差額を滋賀銀行へ移動`
    });
  }

  if (depositSaving > 0) {
    const used = cardByAcc.saving || 0;
    items.push({
      id: 'deposit_saving',
      stepTag: 'STEP 3: ATM入金',
      isWithdraw: false,
      title: 'ゆうちょ銀行ATMへ入金（普通貯金）',
      amount: depositSaving,
      desc: used > 0
        ? `積立予定 ${formatYen(alloc.saving)} − クレカ利用 ${formatYen(used)} の差額のみ入金`
        : 'ゆうちょATMへ入金（サブスク引落等の引き落とし口座）'
    });
  } else if (netSaving < 0) {
    items.push({
      id: 'transfer_saving_shortage',
      stepTag: '不足分振込',
      isWithdraw: true,
      title: 'ゆうちょ銀行 → 滋賀銀行へ不足分を振込・移動',
      amount: Math.abs(netSaving),
      desc: `クレカ利用 ${formatYen(cardByAcc.saving)} が今月積立 ${formatYen(alloc.saving)} を上回っているため差額を移動`
    });
  }

  if (depositNisa > 0) {
    const used = cardByAcc.nisa || 0;
    items.push({
      id: 'deposit_nisa',
      stepTag: 'STEP 4: ATM入金 / 手渡し',
      isWithdraw: false,
      title: '関西みらい銀行ATM入金（NISA積立・オルカン）',
      amount: depositNisa,
      desc: used > 0
        ? `積立予定 ${formatYen(alloc.nisa)} − クレカ利用 ${formatYen(used)} の差額を対応`
        : '入金後、父親へ1万円を渡して代理運用を依頼'
    });
  } else if (netNisa < 0) {
    items.push({
      id: 'transfer_nisa_shortage',
      stepTag: '不足分振込',
      isWithdraw: true,
      title: '関西みらい銀行 → 滋賀銀行へ不足分を振込・移動',
      amount: Math.abs(netNisa),
      desc: `クレカ利用 ${formatYen(cardByAcc.nisa)} が今月積立 ${formatYen(alloc.nisa)} を上回っているため差額を移動`
    });
  }

  if (handoverDebt > 0) {
    const used = cardByAcc.debt || 0;
    items.push({
      id: 'handover_debt',
      stepTag: 'STEP 5: 現金手渡し',
      isWithdraw: false,
      title: '父親へ借金返済分を現金で渡す',
      amount: handoverDebt,
      desc: used > 0
        ? `返済予定 ${formatYen(alloc.debt)} − クレカ立替 ${formatYen(used)} の差額を手渡し`
        : '手渡し完了後、残高・目標進捗を確認'
    });
  }

  return { items, withdrawTotal };
}

function renderPaceAnalysis() {
  const period = getCurrentSalaryPeriod(new Date());
  const startStr = formatDateISO(period.startDate);
  const endStr = formatDateISO(period.endDate);
  const prevStartStr = formatDateISO(period.prevStartDate);
  const prevEndStr = formatDateISO(period.prevEndDate);
  const todayObj = new Date();
  const todayStr = formatDateISO(todayObj);

  document.getElementById('pacePeriodText').textContent =
    `期間: ${formatMonthDayWithWeek(period.startDate)} 〜 ${formatMonthDayWithWeek(period.endDate)}（全${period.totalDays}日 / 残り${period.remainingDays}日）`;

  const periodFreeOutTxs = transactions.filter(t => {
    if (t.account !== 'free') return false;
    if (t.date < startStr || t.date > endStr) return false;
    return t.type === 'card' || t.type === 'withdraw';
  });

  const periodFreeSpent = periodFreeOutTxs.reduce((sum, t) => {
    const offset = (t.type === 'card' && isAdvanceOffsetEligible(t)) ? (t.advanceAmount || 0) : 0;
    return sum + Math.max(0, (Number(t.amount) || 0) - offset);
  }, 0);

  const prevPeriodFreeSpent = transactions
    .filter(t => {
      if (t.account !== 'free') return false;
      if (t.date < prevStartStr || t.date > prevEndStr) return false;
      return t.type === 'card' || t.type === 'withdraw';
    })
    .reduce((sum, t) => {
      const offset = (t.type === 'card' && isAdvanceOffsetEligible(t)) ? (t.advanceAmount || 0) : 0;
      return sum + Math.max(0, (Number(t.amount) || 0) - offset);
    }, 0);

  const periodFreeExtraIncome = transactions
    .filter(t => t.account === 'free' && t.type === 'income' && !t.memo.startsWith('給与分配') && t.date >= startStr && t.date <= endStr)
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

  const unpaidFreeReserved = transactions
    .filter(t => t.type === 'card' && !t.paid && t.account === 'free')
    .reduce((sum, t) => {
      const offset = isAdvanceOffsetEligible(t) ? (t.advanceAmount || 0) : 0;
      return sum + Math.max(0, (Number(t.amount) || 0) - offset);
    }, 0);

  const currentUsable = (Number(accountBalances.free) || 0) - unpaidFreeReserved;
  const totalBudget = Math.max(0, currentUsable + periodFreeSpent);

  const timeRatio = Math.min(1, Math.max(0, period.elapsedDays / period.totalDays));
  const usedRatio = totalBudget > 0 ? periodFreeSpent / totalBudget : (periodFreeSpent > 0 ? 1 : 0);
  const clampedUsedRatio = Math.min(1, Math.max(0, usedRatio));

  const idealSpentSoFar = totalBudget * timeRatio;
  const idealRemaining = totalBudget - idealSpentSoFar;
  const paceDiff = currentUsable - idealRemaining;

  const baseDailyBudget = totalBudget / period.totalDays;
  const currentDailyRate = periodFreeSpent / period.elapsedDays;
  const dailyAllowance = Math.max(0, currentUsable / period.remainingDays);
  const projectedTotalSpend = currentDailyRate * period.totalDays;
  const projectedEndBalance = totalBudget - projectedTotalSpend;

  const gaugeArc = document.getElementById('paceGaugeArc');
  const gaugeMarker = document.getElementById('paceGaugeMarker');
  if (gaugeArc) {
    gaugeArc.style.strokeDashoffset = String(100 - clampedUsedRatio * 100);
    gaugeArc.className.baseVal = 'gauge-fill';
  }
  if (gaugeMarker) {
    const angle = Math.PI * (1 - timeRatio);
    const cx = 110;
    const cy = 108;
    const rInner = 81;
    const rOuter = 99;
    gaugeMarker.setAttribute('x1', (cx + rInner * Math.cos(angle)).toFixed(1));
    gaugeMarker.setAttribute('y1', (cy - rInner * Math.sin(angle)).toFixed(1));
    gaugeMarker.setAttribute('x2', (cx + rOuter * Math.cos(angle)).toFixed(1));
    gaugeMarker.setAttribute('y2', (cy - rOuter * Math.sin(angle)).toFixed(1));
  }

  document.getElementById('paceUsedPctLabel').textContent = `${Math.round(Math.min(999, usedRatio * 100))}%`;
  document.getElementById('paceTimePctLabel').textContent = `${Math.round(timeRatio * 100)}%`;

  const badgeEl = document.getElementById('paceStatusBadge');
  const boxEl = document.getElementById('paceAdviceBox');
  const titleEl = document.getElementById('paceAdviceTitle');
  const descEl = document.getElementById('paceAdviceDesc');
  const allowBarEl = document.getElementById('paceAllowDailyBar');

  badgeEl.className = 'badge';
  boxEl.className = 'pace-advice-box';
  if (allowBarEl) allowBarEl.className = 'compare-bar allow';

  if (totalBudget <= 0) {
    badgeEl.classList.add('badge-sub');
    badgeEl.textContent = 'データ待ち';
    boxEl.classList.add('neutral');
    titleEl.textContent = '自由費の残高・予算がまだ設定されていません';
    descEl.textContent = '「各口座・積立残高」の給与一括分配または残高修正で金額を入れると、自動でペース判定します。';
  } else if (currentUsable < 0) {
    badgeEl.classList.add('badge-danger');
    badgeEl.textContent = '予算オーバー';
    boxEl.classList.add('warn');
    if (gaugeArc) gaugeArc.className.baseVal = 'gauge-fill warn';
    if (allowBarEl) allowBarEl.classList.add('warn');
    titleEl.textContent = '節約必須（すでに予算を超過しています）';
    descEl.textContent = `次回給料日（${formatMonthDayWithWeek(period.nextSalaryDate)}）まで残り${period.remainingDays}日です。これ以上の出費は控えましょう。`;
  } else if (paceDiff >= totalBudget * 0.1) {
    badgeEl.classList.add('badge-success');
    badgeEl.textContent = '使ってOK';
    boxEl.classList.add('good');
    if (gaugeArc) gaugeArc.className.baseVal = 'gauge-fill good';
    if (allowBarEl) allowBarEl.classList.add('good');
    titleEl.textContent = '使ってOK（理想ペースより余裕あり）';
    descEl.textContent = `理想より ${formatYen(paceDiff)} 多く残っています。1日あたり ${formatYen(dailyAllowance)} まで使えます。`;
  } else if (paceDiff >= -totalBudget * 0.08) {
    badgeEl.classList.add('badge');
    badgeEl.textContent = '普通でOK';
    boxEl.classList.add('neutral');
    titleEl.textContent = '普通でOK（ほぼ理想ペース）';
    descEl.textContent = `期間の${Math.round(timeRatio * 100)}%が経過し、使用率は${Math.round(usedRatio * 100)}%です。明日からは1日 ${formatYen(dailyAllowance)} が目安です。`;
  } else {
    badgeEl.classList.add('badge-danger');
    badgeEl.textContent = '節約推奨';
    boxEl.classList.add('warn');
    if (gaugeArc) gaugeArc.className.baseVal = 'gauge-fill warn';
    if (allowBarEl) allowBarEl.classList.add('warn');
    titleEl.textContent = '節約推奨（減るペースが速いです）';
    descEl.textContent = `理想より ${formatYen(Math.abs(paceDiff))} 早く減っています。明日からは1日 ${formatYen(dailyAllowance)} 以内に抑えましょう。`;
  }

  const maxDaily = Math.max(1, baseDailyBudget, dailyAllowance);
  const baseBarEl = document.getElementById('paceBaseDailyBar');
  if (baseBarEl) baseBarEl.style.width = `${Math.round((baseDailyBudget / maxDaily) * 100)}%`;
  if (allowBarEl) allowBarEl.style.width = `${Math.round((dailyAllowance / maxDaily) * 100)}%`;

  const remEl = document.getElementById('paceRemainingVal');
  remEl.textContent = formatYen(currentUsable);
  remEl.className = `pace-gauge-val ${currentUsable < 0 ? 'minus' : ''}`;
  document.getElementById('paceBudgetSub').textContent =
    periodFreeExtraIncome > 0
      ? `予算 ${formatYen(totalBudget)}（うち臨時+${formatYen(periodFreeExtraIncome)}）`
      : `期間予算 ${formatYen(totalBudget)}`;

  const diffEl = document.getElementById('paceDiffVal');
  diffEl.textContent = `${paceDiff >= 0 ? '+' : '-'}${formatYen(Math.abs(paceDiff))}`;
  diffEl.className = `pace-metric-val ${paceDiff >= 0 ? 'plus' : 'minus'}`;
  document.getElementById('paceIdealSub').textContent = `今日時点の理想残 ${formatYen(idealRemaining)}`;

  document.getElementById('paceDailyAllowVal').textContent = `${formatYen(dailyAllowance)} /日`;
  document.getElementById('paceDailyBaseSub').textContent = `${formatYen(baseDailyBudget)} /日`;

  const projEl = document.getElementById('paceProjectedEndVal');
  projEl.textContent = `${projectedEndBalance >= 0 ? '' : '-'}${formatYen(Math.abs(projectedEndBalance))}`;
  projEl.className = `pace-metric-val ${projectedEndBalance < 0 ? 'minus' : 'plus'}`;
  document.getElementById('paceCurrentRateSub').textContent = `現ペース ${formatYen(currentDailyRate)} /日`;

  const momBadge = document.getElementById('momBadge');
  const momDiffEl = document.getElementById('momDiffVal');
  const momNoteEl = document.getElementById('momNoteText');
  document.getElementById('momCurrentVal').textContent = formatYen(periodFreeSpent);
  document.getElementById('momPrevVal').textContent = formatYen(prevPeriodFreeSpent);
  momBadge.className = 'badge';
  momDiffEl.className = 'mom-val';

  if (prevPeriodFreeSpent === 0) {
    momDiffEl.textContent = '比較待ち';
    momBadge.classList.add('badge-sub');
    momBadge.textContent = '先月データなし';
    momNoteEl.textContent = `前サイクル（${formatMonthDayWithWeek(period.prevStartDate)}〜${formatMonthDayWithWeek(period.prevEndDate)}）の自由費支出が記録されると自動で差額比較します。`;
  } else {
    const momDiff = periodFreeSpent - prevPeriodFreeSpent;
    const momPct = Math.round((Math.abs(momDiff) / prevPeriodFreeSpent) * 100);
    if (momDiff <= 0) {
      momDiffEl.textContent = `-${formatYen(Math.abs(momDiff))}`;
      momDiffEl.classList.add('plus');
      momBadge.classList.add('badge-success');
      momBadge.textContent = `節約中 (-${momPct}%)`;
      momNoteEl.textContent = `先月サイクルより ${formatYen(Math.abs(momDiff))} 抑えられています。`;
    } else {
      momDiffEl.textContent = `+${formatYen(momDiff)}`;
      momDiffEl.classList.add('minus');
      momBadge.classList.add('badge-danger');
      momBadge.textContent = `増加中 (+${momPct}%)`;
      momNoteEl.textContent = `先月サイクルより ${formatYen(momDiff)} 多く使っています。`;
    }
  }

  const topCatEl = document.getElementById('paceTopCategories');
  if (topCatEl) {
    const catTotals = {};
    periodFreeOutTxs.forEach(t => {
      const cat = t.category || 'その他';
      const offset = (t.type === 'card' && isAdvanceOffsetEligible(t)) ? (t.advanceAmount || 0) : 0;
      const amt = Math.max(0, (Number(t.amount) || 0) - offset);
      if (amt > 0) {
        catTotals[cat] = (catTotals[cat] || 0) + amt;
      }
    });

    const sortedCats = Object.entries(catTotals)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);

    if (sortedCats.length === 0) {
      topCatEl.innerHTML = '<p class="helper-text">この期間の自由費支出はまだありません。登録時や履歴の「タグ」からカテゴリを選ぶと自動でトップ3が表示されます。</p>';
    } else {
      const maxCat = sortedCats[0][1] || 1;
      topCatEl.innerHTML = sortedCats.map(([cat, amt], idx) => {
        const pct = Math.max(8, Math.round((amt / maxCat) * 100));
        return `<div class="cat-top-row">
          <span class="cat-rank ${idx === 0 ? 'r1' : ''}">${idx + 1}</span>
          <span class="cat-name">${escapeHtml(cat)}</span>
          <div class="cat-bar-track"><div class="cat-bar-fill" style="width: ${pct}%"></div></div>
          <span class="cat-amount">${formatYen(amt)}</span>
        </div>`;
      }).join('');
    }
  }

  const chartEl = document.getElementById('paceDailyChart');
  if (chartEl) {
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const dObj = new Date(todayObj.getFullYear(), todayObj.getMonth(), todayObj.getDate() - i);
      const dStr = formatDateISO(dObj);
      const amt = periodFreeOutTxs
        .filter(t => t.date === dStr)
        .reduce((sum, t) => {
          const offset = (t.type === 'card' && isAdvanceOffsetEligible(t)) ? (t.advanceAmount || 0) : 0;
          return sum + Math.max(0, (Number(t.amount) || 0) - offset);
        }, 0);
      days.push({ label: dObj.getDate(), amt, isToday: dStr === todayStr });
    }
    const maxAmt = Math.max(baseDailyBudget || 1, ...days.map(d => d.amt));
    chartEl.innerHTML = days.map(d => {
      const pct = d.amt > 0 ? Math.max(10, Math.round((d.amt / maxAmt) * 100)) : 4;
      let cls = 'spark-bar';
      if (d.amt === 0) cls += ' zero';
      else if (d.amt > baseDailyBudget && baseDailyBudget > 0) cls += ' over';
      else if (d.isToday) cls += ' today';
      return `<div class="spark-col" title="${d.label}日: ${formatYen(d.amt)}">
        <div class="${cls}" style="height: ${pct}%"></div>
        <span class="spark-day">${d.label}</span>
      </div>`;
    }).join('');
  }
}

function applyDailyLayoutPriority() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const y = today.getFullYear();
  const m = today.getMonth() + 1;
  const d = today.getDate();

  const cardPayInfo = getActualCardPayDate(y, m);
  const salaryInfo = getActualSalaryDate(y, m);

  const { items } = buildTodoItems(y, m);
  const isTodoAllDone = todoState.allocated && items.length > 0 && items.every(item => Boolean(todoState.checked[item.id]));

  let modeLabel = '';
  let orderMap = {};

  if (today.getTime() <= cardPayInfo.actual.getTime()) {
    modeLabel = '優先: 引落・給与明細確認';
    orderMap = {
      'sec-banner': 1,
      'sec-pace': 2,
      'sec-reconcile': 3,
      'sec-advance': 4,
      'sec-next-pay': 5,
      'sec-accounts': 6,
      'sec-input': 7,
      'sec-gifts': 8,
      'sec-todo': 9,
      'sec-future-pay': 10,
      'sec-calendar': 11,
      'sec-history': 12
    };
  } else if (today.getTime() < salaryInfo.actual.getTime()) {
    modeLabel = '優先: 15日締め前チェック';
    orderMap = {
      'sec-banner': 1,
      'sec-pace': 2,
      'sec-reconcile': 3,
      'sec-advance': 4,
      'sec-input': 5,
      'sec-next-pay': 6,
      'sec-accounts': 7,
      'sec-gifts': 8,
      'sec-todo': 9,
      'sec-future-pay': 10,
      'sec-calendar': 11,
      'sec-history': 12
    };
  } else if (d <= 19 && !isTodoAllDone) {
    modeLabel = '優先: 給料日ATM移動TODO';
    orderMap = {
      'sec-banner': 1,
      'sec-todo': 2,
      'sec-pace': 3,
      'sec-reconcile': 4,
      'sec-advance': 5,
      'sec-accounts': 6,
      'sec-input': 7,
      'sec-gifts': 8,
      'sec-next-pay': 9,
      'sec-future-pay': 10,
      'sec-calendar': 11,
      'sec-history': 12
    };
  } else {
    modeLabel = '優先: 日常利用・残高確認';
    orderMap = {
      'sec-banner': 1,
      'sec-pace': 2,
      'sec-reconcile': 3,
      'sec-advance': 4,
      'sec-input': 5,
      'sec-accounts': 6,
      'sec-gifts': 7,
      'sec-next-pay': 8,
      'sec-future-pay': 9,
      'sec-calendar': 10,
      'sec-history': 11,
      'sec-todo': 12
    };
  }

  Object.keys(orderMap).forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.style.order = orderMap[id];
    }
  });

  const tagEl = document.getElementById('priorityModeTag');
  if (tagEl) {
    tagEl.textContent = modeLabel;
  }
}

function renderReconcileCard() {
  const { nextKey, futureKey } = getUpcomingCycleKeys();
  const nextSummary = calculateCycleSummary(nextKey);
  const futureSummary = calculateCycleSummary(futureKey);

  const [ny, nm] = nextKey.split('-').map(Number);
  const [fy, fm] = futureKey.split('-').map(Number);

  document.getElementById('recJcb1Label').textContent = `MyJCB（${nm}月お支払い）`;
  document.getElementById('recJcb1').textContent = formatYen(nextSummary.grossTotal);
  document.getElementById('recJcb1Sub').textContent = `${ny}年${nm}月払い（確定・総支払額）`;

  document.getElementById('recJcb2Label').textContent = `MyJCB（${fm}月お支払い）`;
  document.getElementById('recJcb2').textContent = formatYen(futureSummary.grossTotal);
  document.getElementById('recJcb2Sub').textContent = `${fy}年${fm}月払い（未確定・総支払額）`;

  const freeBal = Number(accountBalances.free) || 0;
  const mcBal = Number(accountBalances.mc) || 0;
  const shigaTheoryTotal = freeBal + mcBal;

  document.getElementById('recShigaTotal').textContent = formatYen(shigaTheoryTotal);
  document.getElementById('recShigaBreakdown').textContent = `自由費 ${formatYen(freeBal)} ＋ マクド ${formatYen(mcBal)}`;

  updateReconcileDiffView();
}

function updateReconcileDiffView() {
  const inputEl = document.getElementById('actualShigaInput');
  const resultEl = document.getElementById('reconcileDiffResult');
  const rawVal = inputEl.value.trim();

  if (rawVal === '') {
    localStorage.removeItem(STORAGE_KEY_ACTUAL_SHIGA);
    resultEl.classList.add('hidden');
    return;
  }

  localStorage.setItem(STORAGE_KEY_ACTUAL_SHIGA, rawVal);
  const actualVal = Number(rawVal);
  if (isNaN(actualVal)) {
    resultEl.classList.add('hidden');
    return;
  }

  const freeBal = Number(accountBalances.free) || 0;
  const mcBal = Number(accountBalances.mc) || 0;
  const theoryTotal = freeBal + mcBal;
  const diff = actualVal - theoryTotal;

  resultEl.classList.remove('hidden', 'match', 'mismatch');

  if (diff === 0) {
    resultEl.classList.add('match');
    resultEl.innerHTML = `<span>ピッタリ一致しています（差額 ¥0）</span>`;
  } else {
    resultEl.classList.add('mismatch');
    const sign = diff > 0 ? '+' : '-';
    const diffText = diff > 0
      ? `実際残高が ${sign}${formatYen(Math.abs(diff))} 多いです`
      : `実際残高が ${sign}${formatYen(Math.abs(diff))} 少ないです`;
    resultEl.innerHTML = `
      <span>${diffText}</span>
      <button type="button" class="reconcile-fix-btn" id="applyShigaDiffBtn">自由費に差額を反映して合わせる</button>
    `;

    document.getElementById('applyShigaDiffBtn').addEventListener('click', () => {
      const newFree = freeBal + diff;
      if (confirm(`滋賀銀行（自由費）を ${formatYen(freeBal)} → ${formatYen(newFree)} に修正し、滋賀銀行の合計を ${formatYen(actualVal)} に合わせますか？`)) {
        accountBalances.free = newFree;
        saveAccounts();
        pushFullStateToCloud();
        renderAll();
      }
    });
  }
}

function renderAdvancePendingList() {
  const secEl = document.getElementById('sec-advance');
  const listEl = document.getElementById('advancePendingList');
  const totalLabelEl = document.getElementById('advancePendingTotalLabel');
  const navDotEl = document.getElementById('navHistoryDot');

  const pendingList = transactions
    .filter(t => t.type === 'card' && t.isAdvance && !t.advanceReceived && (t.advanceAmount || 0) > 0)
    .sort((a, b) => (a.advanceDueDate || '').localeCompare(b.advanceDueDate || '') || b.id - a.id);

  if (navDotEl) {
    navDotEl.classList.toggle('hidden', pendingList.length === 0);
  }

  if (pendingList.length === 0) {
    secEl.classList.add('hidden');
    return;
  }

  secEl.classList.remove('hidden');
  listEl.innerHTML = '';

  const totalPending = pendingList.reduce((sum, item) => sum + (item.advanceAmount || 0), 0);
  totalLabelEl.textContent = `未回収計: ${formatYen(totalPending)}`;

  const todayStr = formatDateISO(new Date());

  pendingList.forEach(item => {
    const eligible = isAdvanceOffsetEligible(item);
    const closeDateStr = getCycleCloseDateStr(item.cycleKey);
    const isOverdue = item.advanceDueDate && item.advanceDueDate < todayStr;
    const statusText = eligible
      ? `締日(${closeDateStr})内入金予定 → 実質残高に反映済`
      : `締日(${closeDateStr})後入金予定 → 入金完了後に残高反映`;

    const li = document.createElement('li');
    li.className = `advance-pending-item ${isOverdue ? 'overdue' : ''}`;
    li.innerHTML = `
      <div class="adv-item-top">
        <span class="adv-item-title">${escapeHtml(item.memo)}</span>
        <span class="adv-item-amount">${formatYen(item.advanceAmount)}</span>
      </div>
      <div class="adv-item-meta">
        入金予定日: <strong>${item.advanceDueDate || '未設定'}</strong>${isOverdue ? '（予定日経過）' : ''} / ${formatAccountLabel(item.account)}
      </div>
      <div class="adv-item-status ${eligible ? 'eligible' : 'waiting'}">${statusText}</div>
      <div class="adv-item-actions">
        <button type="button" class="btn-outline-sm edit-adv-btn" data-id="${item.id}">金額・予定日変更</button>
        <button type="button" class="advance-done-btn" data-id="${item.id}">入金完了にする</button>
      </div>
    `;
    listEl.appendChild(li);
  });
}

function renderGifts() {
  const secEl = document.getElementById('sec-gifts');
  const currentMonth = new Date().getMonth() + 1;
  const isGiftSeason = currentMonth >= 11 || currentMonth <= 2;

  if (!isGiftSeason) {
    secEl.classList.add('hidden');
    return;
  }
  secEl.classList.remove('hidden');

  const cashTotal = gifts
    .filter(g => g.type === 'cash')
    .reduce((sum, g) => sum + (Number(g.amount) || 0), 0);
  const voucherTotal = gifts
    .filter(g => g.type === 'voucher')
    .reduce((sum, g) => sum + (Number(g.amount) || 0), 0);
  const accountTotal = gifts
    .filter(g => g.type === 'account')
    .reduce((sum, g) => sum + (Number(g.amount) || 0), 0);

  document.getElementById('giftCashTotal').textContent = formatYen(cashTotal);
  document.getElementById('giftVoucherTotal').textContent = formatYen(voucherTotal);
  document.getElementById('giftAccountTotal').textContent = formatYen(accountTotal);

  const listEl = document.getElementById('giftList');
  listEl.innerHTML = '';

  const sorted = [...gifts].sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.id - a.id);

  if (sorted.length === 0) {
    listEl.innerHTML = '<li class="helper-text">まだ記録がありません。「＋ 記録を追加」から登録できます。</li>';
    return;
  }

  sorted.forEach(item => {
    let typeBadge = '';
    let actionBtn = '';
    if (item.type === 'cash') {
      typeBadge = `<span class="gift-type-tag cash">手元現金</span>`;
      actionBtn = `<button type="button" class="btn-outline-sm gift-transfer-btn" data-id="${item.id}">口座へ移す</button>`;
    } else if (item.type === 'voucher') {
      typeBadge = `<span class="gift-type-tag voucher">図書カード・商品券</span>`;
    } else {
      typeBadge = `<span class="gift-type-tag account">口座入金済: ${formatAccountLabel(item.account)}</span>`;
    }

    const memoText = item.memo ? ` / メモ: ${escapeHtml(item.memo)}` : '';

    const li = document.createElement('li');
    li.className = 'gift-item';
    li.innerHTML = `
      <div class="gift-item-top">
        <div class="gift-item-title-wrap">
          <span class="gift-item-event">${escapeHtml(item.event || 'その他')}</span>
          <span class="gift-item-from">${escapeHtml(item.from || '')}</span>
        </div>
        <span class="gift-item-amount">${formatYen(item.amount)}</span>
      </div>
      <div class="gift-item-meta">
        ${item.date}${typeBadge}${memoText}
      </div>
      <div class="gift-item-actions">
        ${actionBtn}
        <button type="button" class="delete-btn gift-delete-btn" data-id="${item.id}">削除</button>
      </div>
    `;
    listEl.appendChild(li);
  });
}

function openGiftTransferModal(giftId) {
  const target = gifts.find(g => g.id === giftId);
  if (!target || target.type !== 'cash') return;

  document.getElementById('transferGiftId').value = target.id;
  document.getElementById('giftTransferInfo').textContent =
    `${target.date} ${target.event}（${target.from}）の ${formatYen(target.amount)} をどの口座に入金しますか？`;
  document.getElementById('giftTransferModal').classList.remove('hidden');
}

function closeGiftTransferModal() {
  document.getElementById('giftTransferModal').classList.add('hidden');
}

function openAdvanceEditModal(txId) {
  const target = transactions.find(t => t.id === txId);
  if (!target) return;

  document.getElementById('editAdvTxId').value = target.id;
  document.getElementById('editAdvTitleText').textContent = `${target.memo}（総支払額: ${formatYen(target.amount)}）`;
  document.getElementById('editAdvAmount').value = target.advanceAmount || 0;
  document.getElementById('editAdvDueDate').value = target.advanceDueDate || formatDateISO(new Date());

  updateEditAdvancePreview();
  document.getElementById('advanceEditModal').classList.remove('hidden');
}

function closeAdvanceEditModal() {
  document.getElementById('advanceEditModal').classList.add('hidden');
}

function openCategoryEditModal(txId) {
  const target = transactions.find(t => t.id === txId);
  if (!target) return;

  document.getElementById('editCatTxId').value = target.id;
  document.getElementById('editCatTitleText').textContent = `${target.date} / ${target.memo}（${formatYen(target.amount)}）`;
  const currentCat = target.category || 'その他';

  document.querySelectorAll('#editCategoryPills .cat-pill').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.cat === currentCat);
  });

  document.getElementById('categoryEditModal').classList.remove('hidden');
}

function closeCategoryEditModal() {
  document.getElementById('categoryEditModal').classList.add('hidden');
}

function updateEditAdvancePreview() {
  const txId = Number(document.getElementById('editAdvTxId').value);
  const target = transactions.find(t => t.id === txId);
  const previewEl = document.getElementById('editAdvPreview');
  if (!target || !target.cycleKey) {
    previewEl.textContent = '';
    return;
  }
  const newAmount = Number(document.getElementById('editAdvAmount').value) || 0;
  const newDueDate = document.getElementById('editAdvDueDate').value;
  const closeDateStr = getCycleCloseDateStr(target.cycleKey);

  if (!newDueDate) {
    previewEl.textContent = '';
    return;
  }
  if (newDueDate <= closeDateStr) {
    previewEl.textContent = `締め日（${closeDateStr}）以内のため、実質使える額に +${formatYen(newAmount)} 反映されます`;
  } else {
    previewEl.textContent = `締め日（${closeDateStr}）を過ぎるため、回収完了まで実質使える額からは除外されます`;
  }
}

function completeAdvanceTransaction(txId) {
  const target = transactions.find(item => item.id === txId);
  if (!target || target.advanceReceived) return;
  target.advanceReceived = true;
  accountBalances[target.account] = (accountBalances[target.account] || 0) + (target.advanceAmount || 0);
  saveAccounts();
  saveTransactions();
  pushFullStateToCloud();
  renderAll();
}

function renderTodoList() {
  const today = new Date();
  const y = today.getFullYear();
  const m = today.getMonth() + 1;
  const salaryInfo = getActualSalaryDate(y, m);

  const nextDay1 = new Date(salaryInfo.actual);
  nextDay1.setDate(nextDay1.getDate() + 1);
  const nextDay2 = new Date(salaryInfo.actual);
  nextDay2.setDate(nextDay2.getDate() + 2);

  document.getElementById('todoMonthBadge').textContent = `${m}月給与分 ATM移動TODO（自動相殺対応）`;
  document.getElementById('todoGuideText').textContent =
    `給料日 ${formatMonthDayWithWeek(salaryInfo.actual)} の翌日 ${formatMonthDayWithWeek(nextDay1)}・翌々日 ${formatMonthDayWithWeek(nextDay2)} 頃に実施`;

  const listEl = document.getElementById('paydayTodoList');
  listEl.innerHTML = '';

  if (!todoState.allocated) {
    document.getElementById('todoProgressBar').style.width = '0%';
    document.getElementById('todoProgressLabel').textContent = '今月の割り当て額: 未設定';
    document.getElementById('todoTotalWithdrawLabel').textContent = 'ATM引出合計: ¥—';
    listEl.innerHTML = `
      <li class="todo-all-done-box" style="background: var(--surface-subtle);">
        <div class="todo-all-done-msg" style="color: var(--text-secondary);">今月（${m}月）の割り当て額はまだ設定されていません。</div>
        <div class="helper-text">10日頃に給与明細が出たら「各口座・積立残高」→「給与一括分配」から金額を登録すると、ここにATM移動TODOが自動計算されます。</div>
      </li>
    `;
    return;
  }

  const { items, withdrawTotal } = buildTodoItems(y, m);

  let completedCount = 0;
  items.forEach(item => {
    if (todoState.checked[item.id]) completedCount += 1;
  });

  const totalCount = items.length;
  const isAllDone = totalCount > 0 && completedCount === totalCount;
  const percent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  document.getElementById('todoProgressBar').style.width = `${percent}%`;
  document.getElementById('todoProgressLabel').textContent = `完了: ${completedCount} / ${totalCount} 項目`;
  document.getElementById('todoTotalWithdrawLabel').textContent = `ATM引出合計: ${formatYen(withdrawTotal)}`;

  if (isAllDone && !todoState.forceExpand) {
    const doneBox = document.createElement('li');
    doneBox.className = 'todo-all-done-box';
    doneBox.innerHTML = `
      <div class="todo-all-done-msg">今月のATM資金移動・手渡しはすべて完了しました</div>
      <button type="button" class="btn-outline-sm" id="expandTodoBtn">項目を再表示</button>
    `;
    listEl.appendChild(doneBox);

    document.getElementById('expandTodoBtn').addEventListener('click', () => {
      todoState.forceExpand = true;
      renderTodoList();
    });
    return;
  }

  if (!isAllDone) {
    todoState.forceExpand = false;
  }

  items.forEach(item => {
    const isChecked = Boolean(todoState.checked[item.id]);

    const li = document.createElement('li');
    li.className = `todo-item ${isChecked ? 'completed' : ''}`;
    li.innerHTML = `
      <input type="checkbox" class="todo-checkbox" data-todo-id="${item.id}" ${isChecked ? 'checked' : ''}>
      <div class="todo-content">
        <div class="todo-top-row">
          <span class="todo-step-tag ${item.isWithdraw ? 'withdraw' : ''}">${item.stepTag}</span>
          <span class="todo-amount">${formatYen(item.amount)}</span>
        </div>
        <div class="todo-title">${item.title}</div>
        <div class="todo-desc">${item.desc}</div>
      </div>
    `;

    li.addEventListener('click', e => {
      if (e.target.classList.contains('todo-checkbox')) return;
      todoState.checked[item.id] = !todoState.checked[item.id];
      todoState.forceExpand = false;
      saveTodoState();
      pushFullStateToCloud();
      renderTodoList();
      applyDailyLayoutPriority();
    });

    const checkbox = li.querySelector('.todo-checkbox');
    checkbox.addEventListener('change', () => {
      todoState.checked[item.id] = checkbox.checked;
      todoState.forceExpand = false;
      saveTodoState();
      pushFullStateToCloud();
      renderTodoList();
      applyDailyLayoutPriority();
    });

    listEl.appendChild(li);
  });

  if (isAllDone && todoState.forceExpand) {
    const collapseLi = document.createElement('li');
    collapseLi.className = 'todo-collapse-wrap';
    collapseLi.innerHTML = `<button type="button" class="btn-outline-sm btn-block" id="collapseTodoBtn">リストを折りたたむ</button>`;
    listEl.appendChild(collapseLi);

    document.getElementById('collapseTodoBtn').addEventListener('click', () => {
      todoState.forceExpand = false;
      renderTodoList();
    });
  }
}

function getEventsForDate(dateStr) {
  const dateObj = parseDateISO(dateStr);
  const y = dateObj.getFullYear();
  const m = dateObj.getMonth() + 1;
  const d = dateObj.getDate();
  const events = [];

  const salaryInfo = getActualSalaryDate(y, m);
  if (formatDateISO(salaryInfo.actual) === dateStr) {
    events.push({
      type: 'salary',
      shortLabel: '給料日',
      title: salaryInfo.isShifted
        ? '給与振込日（15日が休日のため前倒し支給 / 翌日以降にATM振り分け）'
        : '給与振込日（翌日以降に滋賀銀行ATMから引き出して各行へ入金）'
    });
  }

  const payInfo = getActualCardPayDate(y, m);
  if (formatDateISO(payInfo.actual) === dateStr) {
    const cycleKey = `${y}-${String(m).padStart(2, '0')}`;
    const summary = calculateCycleSummary(cycleKey);
    events.push({
      type: 'pay',
      shortLabel: '引落日',
      title: payInfo.isShifted
        ? `クレカ引落日（10日が休日のため後ろ倒し / 予定額 ${formatYen(summary.grossTotal)}）`
        : `クレカ引落日（予定額 ${formatYen(summary.grossTotal)}）`
    });
  }

  if (d === 15) {
    events.push({
      type: 'close',
      shortLabel: '締め日',
      title: 'クレカ利用締め日（本日までの利用が翌月10日払い）'
    });
  }

  if (d === 10) {
    events.push({
      type: 'memo',
      shortLabel: '明細確認',
      title: '給与明細確認目安日（給与一括分配ボタンから予算更新）'
    });
  }

  const dayOutTxs = transactions.filter(t => t.date === dateStr && (t.type === 'card' || t.type === 'withdraw'));
  if (dayOutTxs.length > 0) {
    const outTotal = dayOutTxs.reduce((sum, item) => sum + item.amount, 0);
    events.push({
      type: 'spend',
      shortLabel: `-${formatYen(outTotal)}`,
      title: `支出・クレカ利用 ${dayOutTxs.length}件（合計 ${formatYen(outTotal)}）`,
      items: dayOutTxs
    });
  }

  const dayInTxs = transactions.filter(t => t.date === dateStr && t.type === 'income');
  if (dayInTxs.length > 0) {
    const inTotal = dayInTxs.reduce((sum, item) => sum + item.amount, 0);
    events.push({
      type: 'income',
      shortLabel: `+${formatYen(inTotal)}`,
      title: `臨時収入・利子 ${dayInTxs.length}件（合計 +${formatYen(inTotal)}）`,
      items: dayInTxs
    });
  }

  return events;
}

function renderActionBanner() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const y = today.getFullYear();
  const m = today.getMonth() + 1;
  const d = today.getDate();

  const cardPayInfo = getActualCardPayDate(y, m);
  const salaryInfo = getActualSalaryDate(y, m);

  const titleEl = document.getElementById('actionBannerTitle');
  const descEl = document.getElementById('actionBannerDesc');
  const pillsEl = document.getElementById('schedulePills');

  const cardPayText = `今月引落日: ${formatMonthDayWithWeek(cardPayInfo.actual)}${cardPayInfo.isShifted ? ' [後ろ倒し]' : ''}`;
  const salaryText = `今月給料日: ${formatMonthDayWithWeek(salaryInfo.actual)}${salaryInfo.isShifted ? ' [前倒し]' : ''}`;

  pillsEl.innerHTML = `
    <span class="schedule-pill ${cardPayInfo.isShifted ? 'shifted' : ''}">${cardPayText}</span>
    <span class="schedule-pill ${salaryInfo.isShifted ? 'shifted' : ''}">${salaryText}</span>
  `;

  if (today.getTime() <= cardPayInfo.actual.getTime()) {
    titleEl.textContent = `【引落待機】${formatMonthDayWithWeek(cardPayInfo.actual)}の引き落とし＆給与明細確認期間`;
    descEl.textContent = '10日頃に給与明細が出たら「給与一括分配」で更新し、引き落とし完了後に精算ボタンを押してください。';
  } else if (today.getTime() < salaryInfo.actual.getTime()) {
    titleEl.textContent = `【給料日直前】${formatMonthDayWithWeek(salaryInfo.actual)}に給与振込`;
    descEl.textContent = `給料日翌日以降に滋賀銀行ATMから引き出し、各行ATMへ入金します。${salaryInfo.isShifted ? '（※給料日は前倒しですが、クレカ締め日は15日です）' : ''}`;
  } else if (d <= 19) {
    titleEl.textContent = `【ATM振り分け期間】給料日後の資金移動TODOをチェック`;
    descEl.textContent = 'クレカ利用分を自動相殺した差額だけを引き出し、ソニー・ゆうちょ・関西みらい銀行への入金と父親への手渡しを進めましょう。';
  } else {
    titleEl.textContent = `【翌々月サイクル】16日〜翌月15日の利用期間`;
    descEl.textContent = '今からのクレカ利用分は来月給与からの引き落としです。実質使える残高内で管理しましょう。';
  }
}

function renderDashboard() {
  const { nextKey, futureKey } = getUpcomingCycleKeys();
  const today = new Date();
  const day = today.getDate();

  const [ny, nm] = nextKey.split('-').map(Number);
  const nextPayInfo = getActualCardPayDate(ny, nm);

  const nextSummary = calculateCycleSummary(nextKey);
  document.getElementById('nextPayDateLabel').textContent = `次回 ${ny}年${formatMonthDayWithWeek(nextPayInfo.actual)} 引き落とし`;
  document.getElementById('nextPayTotal').textContent = formatYen(nextSummary.grossTotal);

  const nextAdvNote = nextSummary.advanceOffsetTotal > 0
    ? ` / うち立替回収予定 ${formatYen(nextSummary.advanceOffsetTotal)}（実質負担 ${formatYen(nextSummary.total)}）`
    : '';
  document.getElementById('nextPayPeriodText').textContent = getCyclePeriodText(nextKey) + nextAdvNote;

  const shiftNoteEl = document.getElementById('nextPayShiftNote');
  if (nextPayInfo.isShifted) {
    shiftNoteEl.textContent = `※本来の10日が休日のため、翌営業日の${formatMonthDayWithWeek(nextPayInfo.actual)}に後ろ倒しされます`;
    shiftNoteEl.classList.remove('hidden');
  } else {
    shiftNoteEl.classList.add('hidden');
  }

  const statusEl = document.getElementById('closingStatusText');
  if (day >= 11 && day <= 15) {
    statusEl.textContent = '15日締めまで集計中（今月給与から確保）';
  } else {
    statusEl.textContent = '金額確定済み（引き落とし待ち）';
  }

  renderBreakdownList('nextPayBreakdown', nextSummary.grossByAccount);

  const futureSummary = calculateCycleSummary(futureKey);
  document.getElementById('futurePayTotal').textContent = formatYen(futureSummary.grossTotal);

  const futureAdvNote = futureSummary.advanceOffsetTotal > 0
    ? ` / うち立替回収予定 ${formatYen(futureSummary.advanceOffsetTotal)}（実質負担 ${formatYen(futureSummary.total)}）`
    : '';
  document.getElementById('futurePayPeriodText').textContent = `${formatCycleLabel(futureKey)}（${getCyclePeriodText(futureKey)}）${futureAdvNote}`;
  renderBreakdownList('futurePayBreakdown', futureSummary.grossByAccount);
}

function renderBreakdownList(elementId, byAccount) {
  const listEl = document.getElementById(elementId);
  listEl.innerHTML = '';

  ACCOUNT_DEFS.forEach(acc => {
    const val = byAccount[acc.id] || 0;
    const li = document.createElement('li');
    li.innerHTML = `
      <span>${acc.bank}（${acc.name}）</span>
      <strong>${formatYen(val)}</strong>
    `;
    listEl.appendChild(li);
  });
}

function renderAccounts() {
  const listEl = document.getElementById('accountList');
  listEl.innerHTML = '';

  const unpaidCardTxs = transactions.filter(t => t.type === 'card' && !t.paid);
  const reservedByAcc = {};
  ACCOUNT_DEFS.forEach(a => { reservedByAcc[a.id] = 0; });
  unpaidCardTxs.forEach(t => {
    const offset = isAdvanceOffsetEligible(t) ? (t.advanceAmount || 0) : 0;
    const effectiveReserve = Math.max(0, t.amount - offset);
    reservedByAcc[t.account] = (reservedByAcc[t.account] || 0) + effectiveReserve;
  });

  ACCOUNT_DEFS.forEach(acc => {
    const rawBal = accountBalances[acc.id] || 0;
    const reserved = reservedByAcc[acc.id] || 0;
    const usable = rawBal - reserved;

    let mainLabel = '実質使える額';
    let mainAmount = usable;
    let detailHtml = `
      <div>現在残高: <strong>${formatYen(rawBal)}</strong></div>
      <div>自己負担の引落予約: ${formatYen(reserved)}</div>
    `;

    if (acc.displayMode === 'debt') {
      const remainDebt = Math.max(0, (acc.goal || 0) - rawBal);
      mainLabel = '返済累計額';
      mainAmount = rawBal;
      detailHtml = `
        <div>借金総額: <strong>${formatYen(acc.goal || 0)}</strong></div>
        <div>残り残債: ${formatYen(remainDebt)}</div>
      `;
    } else if (acc.displayMode === 'investment') {
      const remainGoal = Math.max(0, (acc.goal || 0) - rawBal);
      mainLabel = '積立運用累計';
      mainAmount = rawBal;
      detailHtml = `
        <div>目標額: <strong>${formatYen(acc.goal || 0)}</strong></div>
        <div>目標まであと: ${formatYen(remainGoal)}</div>
      `;
    }

    let goalHtml = '';
    if (acc.goal) {
      const percent = Math.min(100, Math.max(0, Math.round((rawBal / acc.goal) * 100)));
      const remainGoal = Math.max(0, acc.goal - rawBal);
      const goalPrefix = acc.displayMode === 'debt' ? '返済率' : '達成率';
      const remainPrefix = acc.displayMode === 'debt' ? '完済まであと' : 'あと';
      goalHtml = `
        <div class="goal-wrap">
          <div class="progress-bar">
            <div class="progress-fill" style="width: ${percent}%"></div>
          </div>
          <div class="goal-sub">
            <span>目標 ${formatYen(acc.goal)}（${goalPrefix} ${percent}%）</span>
            <span>${remainPrefix} ${formatYen(remainGoal)}</span>
          </div>
        </div>
      `;
    }

    const card = document.createElement('div');
    card.className = 'account-card';
    card.innerHTML = `
      <div class="account-top">
        <div class="account-name-wrap">
          <span class="account-bank">${acc.bank}</span>
          <span class="account-title">${acc.name}</span>
          <span class="account-note">${acc.note}</span>
        </div>
        <button type="button" class="account-edit-btn" data-acc-id="${acc.id}">残高修正</button>
      </div>
      <div class="account-balances">
        <div>
          <span class="helper-text">${mainLabel}</span>
          <div class="bal-usable ${mainAmount < 0 ? 'negative' : ''}">${formatYen(mainAmount)}</div>
        </div>
        <div class="bal-detail">
          ${detailHtml}
        </div>
      </div>
      ${goalHtml}
    `;
    listEl.appendChild(card);
  });

  updateCarryoverPreview();
}

function renderCalendar() {
  document.getElementById('calendarMonthTitle').textContent = `${calYear}年${calMonth}月`;
  const gridEl = document.getElementById('calendarGrid');
  gridEl.innerHTML = '';

  const firstDayOfWeek = new Date(calYear, calMonth - 1, 1).getDay();
  const daysInMonth = new Date(calYear, calMonth, 0).getDate();
  const todayStr = formatDateISO(new Date());

  for (let i = 0; i < firstDayOfWeek; i++) {
    const emptyDiv = document.createElement('div');
    emptyDiv.className = 'cal-cell empty';
    gridEl.appendChild(emptyDiv);
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dateObj = new Date(calYear, calMonth - 1, day);
    const dateStr = formatDateISO(dateObj);
    const dow = dateObj.getDay();
    const holiday = isNationalHoliday(dateObj) || dow === 0;

    const cell = document.createElement('div');
    cell.className = 'cal-cell';
    if (holiday) cell.classList.add('holiday');
    if (dow === 6) cell.classList.add('sat');
    if (dateStr === todayStr) cell.classList.add('today');
    if (dateStr === selectedDateStr) cell.classList.add('selected');

    const dayNumEl = document.createElement('span');
    dayNumEl.className = 'cal-day-num';
    dayNumEl.textContent = day;
    cell.appendChild(dayNumEl);

    const tagsWrap = document.createElement('div');
    tagsWrap.className = 'cal-tags';

    const events = getEventsForDate(dateStr);
    events.forEach(ev => {
      const tag = document.createElement('span');
      tag.className = `cal-tag tag-${ev.type}`;
      tag.textContent = ev.shortLabel;
      tagsWrap.appendChild(tag);
    });

    cell.appendChild(tagsWrap);
    cell.addEventListener('click', () => {
      selectedDateStr = dateStr;
      document.getElementById('txDate').value = dateStr;
      updateCyclePreview();
      updateAdvancePreview();
      renderCalendar();
      renderSelectedDayPanel();
    });

    gridEl.appendChild(cell);
  }
}

function renderSelectedDayPanel() {
  const dateObj = parseDateISO(selectedDateStr);
  const label = `${dateObj.getFullYear()}年${formatMonthDayWithWeek(dateObj)}`;
  document.getElementById('selectedDateLabel').textContent = label;

  const cycleKey = getPaymentCycleKey(selectedDateStr);
  document.getElementById('selectedCycleTag').textContent = `クレカなら${formatCycleLabel(cycleKey)}`;

  const listEl = document.getElementById('selectedEventList');
  listEl.innerHTML = '';

  const events = getEventsForDate(selectedDateStr);
  if (events.length === 0) {
    listEl.innerHTML = '<li class="selected-empty">この日の登録イベント・入出金はありません</li>';
    return;
  }

  events.forEach(ev => {
    const li = document.createElement('li');
    li.className = `selected-event-item ev-${ev.type}`;
    li.innerHTML = `<span>${escapeHtml(ev.title)}</span>`;
    listEl.appendChild(li);

    if (ev.items) {
      ev.items.forEach(tx => {
        const subLi = document.createElement('li');
        subLi.className = `selected-event-item ev-${ev.type}`;
        const sign = tx.type === 'income' ? '+' : '-';
        const typeTag = tx.type === 'card' ? '[クレカ]' : tx.type === 'withdraw' ? '[即時出金]' : '[入金]';
        subLi.innerHTML = `
          <span>・${typeTag} ${escapeHtml(tx.memo)}（${formatAccountLabel(tx.account)}）</span>
          <strong>${sign}${formatYen(tx.amount)}</strong>
        `;
        listEl.appendChild(subLi);
      });
    }
  });
}

function syncHistoryMonthOptions() {
  const selectEl = document.getElementById('filterHistoryMonth');
  if (!selectEl) return;

  const currentVal = selectEl.value || 'all';
  const monthSet = new Set();
  transactions.forEach(t => {
    if (t.date && t.date.length >= 7) {
      monthSet.add(t.date.slice(0, 7));
    }
  });

  const sortedMonths = Array.from(monthSet).sort((a, b) => b.localeCompare(a));
  selectEl.innerHTML = '<option value="all">すべての月</option>';
  sortedMonths.forEach(ym => {
    const [y, m] = ym.split('-').map(Number);
    const opt = document.createElement('option');
    opt.value = ym;
    opt.textContent = `${y}年${m}月`;
    selectEl.appendChild(opt);
  });

  if (sortedMonths.includes(currentVal)) {
    selectEl.value = currentVal;
  } else {
    selectEl.value = 'all';
  }
}

function renderHistory() {
  syncHistoryMonthOptions();

  const containerEl = document.getElementById('historyList');
  const countBadgeEl = document.getElementById('historyCountBadge');
  const moreWrapEl = document.getElementById('historyMoreWrap');
  const showMoreBtn = document.getElementById('showMoreHistoryBtn');

  const filter = document.getElementById('filterHistory').value;
  const monthFilter = document.getElementById('filterHistoryMonth').value;
  const keyword = (document.getElementById('searchHistory').value || '').trim().toLowerCase();

  containerEl.innerHTML = '';

  const filtered = transactions
    .filter(t => {
      if (filter === 'unpaid' && !(t.type === 'card' && !t.paid)) return false;
      if (filter === 'cashflow' && !(t.type === 'withdraw' || t.type === 'income')) return false;
      if (monthFilter !== 'all' && !(t.date && t.date.startsWith(monthFilter))) return false;
      if (keyword) {
        const hay = `${t.memo || ''} ${t.category || ''} ${formatAccountLabel(t.account)} ${t.date || ''}`.toLowerCase();
        if (!hay.includes(keyword)) return false;
      }
      return true;
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);

  countBadgeEl.textContent = `${filtered.length}件`;

  if (filtered.length === 0) {
    containerEl.innerHTML = '<div class="helper-text">該当する履歴はありません</div>';
    moreWrapEl.classList.add('hidden');
    return;
  }

  const visibleItems = filtered.slice(0, historyVisibleLimit);

  const groups = new Map();
  visibleItems.forEach(item => {
    const ym = (item.date && item.date.length >= 7) ? item.date.slice(0, 7) : 'unknown';
    if (!groups.has(ym)) {
      groups.set(ym, []);
    }
    groups.get(ym).push(item);
  });

  groups.forEach((items, ym) => {
    const allMonthItems = filtered.filter(t => ((t.date && t.date.length >= 7) ? t.date.slice(0, 7) : 'unknown') === ym);
    const outSum = allMonthItems
      .filter(t => t.type === 'card' || t.type === 'withdraw')
      .reduce((s, t) => s + (Number(t.amount) || 0), 0);
    const inSum = allMonthItems
      .filter(t => t.type === 'income')
      .reduce((s, t) => s + (Number(t.amount) || 0), 0);

    const groupDiv = document.createElement('div');
    groupDiv.className = 'history-month-group';

    let ymTitle = '日付不明';
    if (ym !== 'unknown') {
      const [y, m] = ym.split('-').map(Number);
      ymTitle = `${y}年${m}月`;
    }

    const summaryParts = [`${allMonthItems.length}件`];
    if (outSum > 0) summaryParts.push(`<span class="sum-out">支出 -${formatYen(outSum)}</span>`);
    if (inSum > 0) summaryParts.push(`<span class="sum-in">入金 +${formatYen(inSum)}</span>`);

    const headerDiv = document.createElement('div');
    headerDiv.className = 'history-month-header';
    headerDiv.innerHTML = `
      <span class="history-month-title">${ymTitle}</span>
      <span class="history-month-summary">${summaryParts.join(' / ')}</span>
    `;
    groupDiv.appendChild(headerDiv);

    const ul = document.createElement('ul');
    ul.className = 'history-list';

    items.forEach(item => {
      const li = document.createElement('li');
      const isPaidCard = item.type === 'card' && item.paid;
      li.className = `history-item ${isPaidCard ? 'paid' : ''}`;

      let typeLabel = '';
      let amountClass = '';
      let sign = '';
      if (item.type === 'card') {
        typeLabel = `クレカ / ${formatCycleLabel(item.cycleKey)}${item.paid ? '（引落済）' : ''}`;
        amountClass = 'amount-minus';
        sign = '-';
      } else if (item.type === 'withdraw') {
        typeLabel = '即時出金・振替（残高反映済）';
        amountClass = 'amount-minus';
        sign = '-';
      } else {
        typeLabel = '臨時収入・利子（残高加算済）';
        amountClass = 'amount-plus';
        sign = '+';
      }

      const catBadge = (item.type !== 'income' && item.category)
        ? `<span class="cat-tag-badge">${escapeHtml(item.category)}</span>`
        : '';

      const catBtnHtml = item.type !== 'income'
        ? `<button type="button" class="cat-edit-btn" data-id="${item.id}">タグ</button>`
        : '';

      let advHtml = '';
      let advBtnHtml = '';
      if (item.type === 'card' && item.isAdvance && (item.advanceAmount || 0) > 0) {
        if (item.advanceReceived) {
          advHtml = `<span class="advance-badge offset">立替回収完了済 ${formatYen(item.advanceAmount)}</span>`;
        } else if (isAdvanceOffsetEligible(item)) {
          advHtml = `<span class="advance-badge">入金待ち ${formatYen(item.advanceAmount)}（${item.advanceDueDate}予定 / 締日内）</span>`;
          advBtnHtml = `<button type="button" class="advance-done-btn" data-id="${item.id}">入金完了にする</button>`;
        } else {
          advHtml = `<span class="advance-badge">入金待ち ${formatYen(item.advanceAmount)}（${item.advanceDueDate}予定 / 締日後）</span>`;
          advBtnHtml = `<button type="button" class="advance-done-btn" data-id="${item.id}">入金完了にする</button>`;
        }
      }

      li.innerHTML = `
        <div class="history-info">
          <span class="history-title">${escapeHtml(item.memo)}${catBadge}${advHtml}</span>
          <span class="history-meta">${item.date} / ${formatAccountLabel(item.account)} / ${typeLabel}</span>
        </div>
        <div class="history-right">
          <span class="history-amount ${amountClass}">${sign}${formatYen(item.amount)}</span>
          ${advBtnHtml}
          ${catBtnHtml}
          <button type="button" class="delete-btn" data-id="${item.id}">削除</button>
        </div>
      `;
      ul.appendChild(li);
    });

    groupDiv.appendChild(ul);
    containerEl.appendChild(groupDiv);
  });

  const remaining = filtered.length - visibleItems.length;
  if (remaining > 0) {
    moreWrapEl.classList.remove('hidden');
    showMoreBtn.textContent = `もっと見る（残り ${remaining} 件）`;
  } else if (filtered.length > HISTORY_PAGE_SIZE) {
    moreWrapEl.classList.remove('hidden');
    showMoreBtn.textContent = '折りたたむ（最新15件に戻す）';
  } else {
    moreWrapEl.classList.add('hidden');
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, m => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[m]));
}

function updateCyclePreview() {
  const txType = document.getElementById('txType').value;
  const dateVal = document.getElementById('txDate').value;
  const previewEl = document.getElementById('cyclePreview');

  if (txType === 'withdraw') {
    previewEl.textContent = '→ 選択した口座の残高から即座に差し引かれます';
    return;
  }
  if (txType === 'income') {
    previewEl.textContent = '→ 選択した口座の残高に即座に加算されます';
    return;
  }
  if (!dateVal) {
    previewEl.textContent = '';
    return;
  }
  const cycleKey = getPaymentCycleKey(dateVal);
  previewEl.textContent = `→ ${formatCycleLabel(cycleKey)} の請求に計上されます`;
}

function updateAdvancePreview() {
  const isAdv = document.getElementById('txIsAdvance').checked;
  const previewEl = document.getElementById('advancePreview');
  if (!isAdv) {
    previewEl.textContent = '';
    return;
  }
  const txDate = document.getElementById('txDate').value;
  const dueDate = document.getElementById('txAdvanceDueDate').value;
  const advAmount = Number(document.getElementById('txAdvanceAmount').value) || 0;
  if (!txDate || !dueDate || advAmount <= 0) {
    previewEl.textContent = '回収予定額と入金予定日を入力してください';
    return;
  }
  const cycleKey = getPaymentCycleKey(txDate);
  const closeDateStr = getCycleCloseDateStr(cycleKey);
  if (dueDate <= closeDateStr) {
    previewEl.textContent = `締め日（${closeDateStr}）までの入金予定のため、実質使える額に +${formatYen(advAmount)} 反映されます`;
  } else {
    previewEl.textContent = `締め日（${closeDateStr}）以降の入金予定のため、入金完了ボタンを押すまで実質使える額には反映されません`;
  }
}

function setTxType(type) {
  document.getElementById('txType').value = type;
  document.querySelectorAll('.tx-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.type === type);
  });

  const submitBtn = document.getElementById('txSubmitBtn');
  const memoInput = document.getElementById('txMemo');
  submitBtn.className = 'btn btn-block mt-16';

  if (type === 'card') {
    submitBtn.classList.add('btn-primary');
    submitBtn.textContent = 'クレカ利用として記録する';
    memoInput.placeholder = '例: Amazon、JR切符、マック、旅行予約など';
  } else if (type === 'withdraw') {
    submitBtn.classList.add('btn-danger');
    submitBtn.textContent = '即時出金・振替を記録する';
    memoInput.placeholder = '例: ATM引出、PayPayチャージ、サブスク引落(-770)、新規借入';
  } else {
    submitBtn.classList.add('btn-success');
    submitBtn.textContent = '臨時収入・利子を加算する';
    memoInput.placeholder = '例: 誕生日祝い、お年玉、銀行利子付与など';
  }

  const advWrap = document.getElementById('advanceWrap');
  if (advWrap) {
    advWrap.classList.toggle('hidden', type !== 'card');
  }

  const catWrap = document.getElementById('categoryWrap');
  if (catWrap) {
    catWrap.classList.toggle('hidden', type === 'income');
  }

  updateCyclePreview();
  updateAdvancePreview();
}

function openTutorial() {
  currentTutorialStep = 1;
  updateTutorialView();
  document.getElementById('tutorialModal').classList.remove('hidden');
}

function closeTutorial() {
  document.getElementById('tutorialModal').classList.add('hidden');
  localStorage.setItem(STORAGE_KEY_TUTORIAL_SEEN, 'true');
}

function updateTutorialView() {
  document.getElementById('stepIndicator').textContent = `STEP ${currentTutorialStep} / ${totalTutorialSteps}`;

  document.querySelectorAll('.tutorial-step').forEach(el => {
    const stepNum = Number(el.dataset.step);
    el.classList.toggle('hidden', stepNum !== currentTutorialStep);
  });

  const prevBtn = document.getElementById('prevStepBtn');
  const nextBtn = document.getElementById('nextStepBtn');

  prevBtn.style.visibility = currentTutorialStep === 1 ? 'hidden' : 'visible';
  nextBtn.textContent = currentTutorialStep === totalTutorialSteps ? '完了して始める' : '次へ';
}

function populateAccountSelect(selectEl) {
  selectEl.innerHTML = '';
  ACCOUNT_DEFS.forEach(acc => {
    const opt = document.createElement('option');
    opt.value = acc.id;
    opt.textContent = `${acc.bank}（${acc.name}）`;
    selectEl.appendChild(opt);
  });
}

function initFloatingNav() {
  const navItems = document.querySelectorAll('.floating-nav .nav-item');
  navItems.forEach(btn => {
    btn.addEventListener('click', () => {
      navItems.forEach(item => item.classList.remove('active'));
      btn.classList.add('active');

      const targetId = btn.dataset.target;
      const targetEl = document.getElementById(targetId);
      if (targetEl) {
        if (targetId === 'sec-banner') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
    });
  });
}

function initApp() {
  populateAccountSelect(document.getElementById('txAccount'));
  populateAccountSelect(document.getElementById('giftAccount'));
  populateAccountSelect(document.getElementById('transferTargetAccount'));

  const todayStr = formatDateISO(new Date());
  document.getElementById('txDate').value = todayStr;
  document.getElementById('giftDate').value = todayStr;

  const savedActualShiga = localStorage.getItem(STORAGE_KEY_ACTUAL_SHIGA);
  if (savedActualShiga !== null) {
    document.getElementById('actualShigaInput').value = savedActualShiga;
  }

  document.getElementById('actualShigaInput').addEventListener('input', updateReconcileDiffView);
  document.getElementById('clearActualShigaBtn').addEventListener('click', () => {
    document.getElementById('actualShigaInput').value = '';
    updateReconcileDiffView();
  });

  document.getElementById('categoryPills').addEventListener('click', e => {
    const btn = e.target.closest('.cat-pill');
    if (!btn) return;
    document.querySelectorAll('#categoryPills .cat-pill').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('txCategory').value = btn.dataset.cat || 'その他';
  });

  setTxType('card');
  initFloatingNav();

  document.getElementById('toggleGiftFormBtn').addEventListener('click', () => {
    document.getElementById('giftForm').classList.toggle('hidden');
  });

  document.getElementById('giftType').addEventListener('change', e => {
    document.getElementById('giftAccountGroup').classList.toggle('hidden', e.target.value !== 'account');
  });

  document.getElementById('giftForm').addEventListener('submit', e => {
    e.preventDefault();
    const date = document.getElementById('giftDate').value;
    const eventName = document.getElementById('giftEvent').value;
    const from = document.getElementById('giftFrom').value.trim();
    const amount = Number(document.getElementById('giftAmount').value);
    const type = document.getElementById('giftType').value;
    const account = type === 'account' ? document.getElementById('giftAccount').value : null;
    const memo = document.getElementById('giftMemo').value.trim();

    if (!date || !from || amount <= 0) return;

    let linkedTxId = null;
    if (type === 'account' && account) {
      linkedTxId = Date.now() + 1;
      const txMemo = `${eventName}（${from}）${memo ? ' ' + memo : ''}`;
      accountBalances[account] = (accountBalances[account] || 0) + amount;
      saveAccounts();

      transactions.push({
        id: linkedTxId,
        type: 'income',
        date,
        account,
        amount,
        memo: txMemo,
        category: 'その他',
        cycleKey: null,
        paid: true
      });
      saveTransactions();

      if (SHEET_TARGET_ACCOUNTS.includes(account)) {
        syncToSpreadsheet({
          action: 'single_tx',
          type: 'income',
          account,
          amount,
          memo: txMemo
        });
      }
    }

    gifts.push({
      id: Date.now(),
      date,
      event: eventName,
      from,
      amount,
      type,
      account,
      memo,
      linkedTxId
    });
    saveGifts();
    pushFullStateToCloud();

    document.getElementById('giftFrom').value = '';
    document.getElementById('giftAmount').value = '';
    document.getElementById('giftMemo').value = '';
    document.getElementById('giftType').value = 'cash';
    document.getElementById('giftAccountGroup').classList.add('hidden');
    document.getElementById('giftForm').classList.add('hidden');
    renderAll();
  });

  document.getElementById('giftList').addEventListener('click', e => {
    if (e.target.classList.contains('gift-transfer-btn')) {
      const id = Number(e.target.dataset.id);
      openGiftTransferModal(id);
      return;
    }

    if (e.target.classList.contains('gift-delete-btn')) {
      const id = Number(e.target.dataset.id);
      const target = gifts.find(g => g.id === id);
      if (!target) return;

      const confirmMsg = target.type === 'account'
        ? 'この記録を削除しますか？（口座に加算した金額も自動で差し戻されます）'
        : 'このもらいもの記録を削除しますか？';
      if (!confirm(confirmMsg)) return;

      if (target.type === 'account' && target.account) {
        accountBalances[target.account] = (accountBalances[target.account] || 0) - (Number(target.amount) || 0);
        saveAccounts();
        if (target.linkedTxId) {
          transactions = transactions.filter(t => t.id !== target.linkedTxId);
          saveTransactions();
        }
      }

      gifts = gifts.filter(g => g.id !== id);
      saveGifts();
      pushFullStateToCloud();
      renderAll();
    }
  });

  document.getElementById('closeGiftTransferBtn').addEventListener('click', closeGiftTransferModal);
  document.getElementById('cancelGiftTransferBtn').addEventListener('click', closeGiftTransferModal);

  document.getElementById('giftTransferForm').addEventListener('submit', e => {
    e.preventDefault();
    const giftId = Number(document.getElementById('transferGiftId').value);
    const targetAccount = document.getElementById('transferTargetAccount').value;
    const target = gifts.find(g => g.id === giftId);
    if (!target || target.type !== 'cash' || !targetAccount) return;

    const linkedTxId = Date.now() + 1;
    const txMemo = `${target.event}（${target.from}）手元現金より入金`;

    accountBalances[targetAccount] = (accountBalances[targetAccount] || 0) + (Number(target.amount) || 0);
    saveAccounts();

    transactions.push({
      id: linkedTxId,
      type: 'income',
      date: formatDateISO(new Date()),
      account: targetAccount,
      amount: Number(target.amount),
      memo: txMemo,
      category: 'その他',
      cycleKey: null,
      paid: true
    });
    saveTransactions();

    if (SHEET_TARGET_ACCOUNTS.includes(targetAccount)) {
      syncToSpreadsheet({
        action: 'single_tx',
        type: 'income',
        account: targetAccount,
        amount: Number(target.amount),
        memo: txMemo
      });
    }

    target.type = 'account';
    target.account = targetAccount;
    target.linkedTxId = linkedTxId;
    saveGifts();
    pushFullStateToCloud();

    closeGiftTransferModal();
    renderAll();
  });

  document.querySelectorAll('.tx-tab').forEach(btn => {
    btn.addEventListener('click', () => setTxType(btn.dataset.type));
  });

  document.getElementById('txDate').addEventListener('change', e => {
    updateCyclePreview();
    updateAdvancePreview();
    if (e.target.value) {
      selectedDateStr = e.target.value;
      const dObj = parseDateISO(selectedDateStr);
      calYear = dObj.getFullYear();
      calMonth = dObj.getMonth() + 1;
      renderCalendar();
      renderSelectedDayPanel();
    }
  });

  document.getElementById('txIsAdvance').addEventListener('change', e => {
    document.getElementById('advanceFields').classList.toggle('hidden', !e.target.checked);
    updateAdvancePreview();
  });

  document.getElementById('txAdvanceAmount').addEventListener('input', updateAdvancePreview);
  document.getElementById('txAdvanceDueDate').addEventListener('change', updateAdvancePreview);

  document.getElementById('advancePendingList').addEventListener('click', e => {
    if (e.target.classList.contains('edit-adv-btn')) {
      const id = Number(e.target.dataset.id);
      openAdvanceEditModal(id);
    } else if (e.target.classList.contains('advance-done-btn')) {
      const id = Number(e.target.dataset.id);
      completeAdvanceTransaction(id);
    }
  });

  document.getElementById('editAdvAmount').addEventListener('input', updateEditAdvancePreview);
  document.getElementById('editAdvDueDate').addEventListener('change', updateEditAdvancePreview);
  document.getElementById('closeAdvanceEditBtn').addEventListener('click', closeAdvanceEditModal);
  document.getElementById('cancelAdvanceEditBtn').addEventListener('click', closeAdvanceEditModal);

  document.getElementById('advanceEditForm').addEventListener('submit', e => {
    e.preventDefault();
    const txId = Number(document.getElementById('editAdvTxId').value);
    const target = transactions.find(t => t.id === txId);
    if (!target) return;

    const newAmount = Number(document.getElementById('editAdvAmount').value) || 0;
    const newDueDate = document.getElementById('editAdvDueDate').value;

    target.advanceAmount = newAmount;
    target.advanceDueDate = newDueDate;
    if (newAmount <= 0) {
      target.isAdvance = false;
    }

    saveTransactions();
    pushFullStateToCloud();
    closeAdvanceEditModal();
    renderAll();
  });

  document.getElementById('closeCategoryEditBtn').addEventListener('click', closeCategoryEditModal);
  document.getElementById('cancelCategoryEditBtn').addEventListener('click', closeCategoryEditModal);

  document.getElementById('editCategoryPills').addEventListener('click', e => {
    const btn = e.target.closest('.cat-pill');
    if (!btn) return;
    const txId = Number(document.getElementById('editCatTxId').value);
    const target = transactions.find(t => t.id === txId);
    if (!target) return;

    target.category = btn.dataset.cat || 'その他';
    saveTransactions();
    pushFullStateToCloud();
    closeCategoryEditModal();
    renderAll();
  });

  document.getElementById('resetTodoBtn').addEventListener('click', () => {
    if (confirm('今月のATM移動TODOのチェック状態をすべて未完了に戻しますか？')) {
      todoState.checked = {};
      todoState.forceExpand = false;
      saveTodoState();
      pushFullStateToCloud();
      renderTodoList();
      applyDailyLayoutPriority();
    }
  });

  document.getElementById('toggleSalaryAllocBtn').addEventListener('click', () => {
    const form = document.getElementById('salaryAllocForm');
    form.classList.toggle('hidden');
    if (!form.classList.contains('hidden')) {
      updateCarryoverPreview();
      if (todoState.allocations) {
        document.getElementById('allocFree').value = todoState.allocations.free;
        document.getElementById('allocMc').value = todoState.allocations.mc;
        document.getElementById('allocTravel').value = todoState.allocations.travel;
        document.getElementById('allocDebt').value = todoState.allocations.debt;
        document.getElementById('allocNisa').value = todoState.allocations.nisa;
        document.getElementById('allocSaving').value = todoState.allocations.saving;
      }
    }
  });

  // 給与一括分配（滋賀銀行は上書き、他口座は加算）
  document.getElementById('salaryAllocForm').addEventListener('submit', e => {
    e.preventDefault();
    const map = {
      free: Number(document.getElementById('allocFree').value) || 0,
      mc: Number(document.getElementById('allocMc').value) || 0,
      travel: Number(document.getElementById('allocTravel').value) || 0,
      debt: Number(document.getElementById('allocDebt').value) || 0,
      nisa: Number(document.getElementById('allocNisa').value) || 0,
      saving: Number(document.getElementById('allocSaving').value) || 0
    };

    const date = document.getElementById('txDate').value || formatDateISO(new Date());
    const { reserved } = getShigaUsableCarryover();

    // 滋賀銀行（自由費・マクド）は、繰越込みの新予算＋未引落クレカ予約額で上書き（二重計上防止）
    accountBalances.free = map.free + reserved.free;
    accountBalances.mc = map.mc + reserved.mc;

    // 履歴ログ（自由費・マクド）
    transactions.push({
      id: Date.now() + 1,
      type: 'income',
      date,
      account: 'free',
      amount: map.free,
      memo: '給与分配（新予算上書き）',
      category: 'その他',
      cycleKey: null,
      paid: true
    });
    if (map.mc > 0) {
      transactions.push({
        id: Date.now() + 2,
        type: 'income',
        date,
        account: 'mc',
        amount: map.mc,
        memo: '給与分配（新予算上書き）',
        category: 'その他',
        cycleKey: null,
        paid: true
      });
    }

    // 他4口座はこれまで通り累計残高に加算
    let addedOthers = 0;
    SHEET_TARGET_ACCOUNTS.forEach((accId, idx) => {
      const val = map[accId];
      if (val > 0) {
        accountBalances[accId] = (accountBalances[accId] || 0) + val;
        addedOthers += val;
        transactions.push({
          id: Date.now() + 10 + idx,
          type: 'income',
          date,
          account: accId,
          amount: val,
          memo: '給与分配加算',
          category: 'その他',
          cycleKey: null,
          paid: true
        });
      }
    });

    todoState.monthKey = getCurrentMonthKey();
    todoState.allocated = true;
    todoState.allocations = { ...map };
    todoState.checked = {};
    todoState.forceExpand = false;
    saveTodoState();

    saveAccounts();
    saveTransactions();
    syncToSpreadsheet({
      action: 'salary_alloc',
      yearMonth: formatYearMonthForSheet(date),
      allocations: {
        travel: map.travel,
        debt: map.debt,
        nisa: map.nisa,
        saving: map.saving
      }
    });
    pushFullStateToCloud();
    document.getElementById('salaryAllocForm').classList.add('hidden');
    renderAll();
    alert(`滋賀銀行（自由費 ${formatYen(map.free)} / マクド ${formatYen(map.mc)}）を新予算で更新し、他口座へ合計 ${formatYen(addedOthers)} を加算しました。スプレッドシート同期とATM移動TODOの更新も完了です。`);
  });

  document.getElementById('accountList').addEventListener('click', e => {
    if (e.target.classList.contains('account-edit-btn')) {
      const accId = e.target.dataset.accId;
      const acc = getAccountDef(accId);
      const current = accountBalances[accId] || 0;
      const input = prompt(`${acc.bank}（${acc.name}）の現在の累計・残高を入力してください:`, current);
      if (input !== null && input.trim() !== '' && !isNaN(Number(input))) {
        accountBalances[accId] = Number(input);
        saveAccounts();
        pushFullStateToCloud();
        renderAll();
      }
    }
  });

  document.getElementById('transactionForm').addEventListener('submit', e => {
    e.preventDefault();
    const type = document.getElementById('txType').value;
    const date = document.getElementById('txDate').value;
    const account = document.getElementById('txAccount').value;
    const amount = Number(document.getElementById('txAmount').value);
    const memo = document.getElementById('txMemo').value.trim();
    const category = type === 'income' ? 'その他' : (document.getElementById('txCategory').value || 'その他');

    if (!date || amount <= 0 || !memo) return;

    if (type === 'withdraw') {
      accountBalances[account] = (accountBalances[account] || 0) - amount;
      saveAccounts();
    } else if (type === 'income') {
      accountBalances[account] = (accountBalances[account] || 0) + amount;
      saveAccounts();
    }

    if ((type === 'withdraw' || type === 'income') && SHEET_TARGET_ACCOUNTS.includes(account)) {
      syncToSpreadsheet({
        action: 'single_tx',
        type,
        account,
        amount,
        memo
      });
    }

    const isAdvance = type === 'card' && document.getElementById('txIsAdvance').checked;
    const advanceAmount = isAdvance ? (Number(document.getElementById('txAdvanceAmount').value) || 0) : 0;
    const advanceDueDate = isAdvance ? (document.getElementById('txAdvanceDueDate').value || '') : '';

    transactions.push({
      id: Date.now(),
      type,
      date,
      account,
      amount,
      memo,
      category,
      cycleKey: type === 'card' ? getPaymentCycleKey(date) : null,
      paid: type !== 'card',
      isAdvance,
      advanceAmount,
      advanceDueDate,
      advanceReceived: false
    });

    document.getElementById('txIsAdvance').checked = false;
    document.getElementById('advanceFields').classList.add('hidden');
    document.getElementById('txAdvanceAmount').value = '';
    document.getElementById('txAdvanceDueDate').value = '';
    document.getElementById('advancePreview').textContent = '';

    saveTransactions();
    pushFullStateToCloud();
    selectedDateStr = date;
    const dObj = parseDateISO(date);
    calYear = dObj.getFullYear();
    calMonth = dObj.getMonth() + 1;

    document.getElementById('txAmount').value = '';
    document.getElementById('txMemo').value = '';
    renderAll();
  });

  document.getElementById('historyList').addEventListener('click', e => {
    if (e.target.classList.contains('advance-done-btn')) {
      const id = Number(e.target.dataset.id);
      completeAdvanceTransaction(id);
      return;
    }

    if (e.target.classList.contains('cat-edit-btn')) {
      const id = Number(e.target.dataset.id);
      openCategoryEditModal(id);
      return;
    }

    if (e.target.classList.contains('delete-btn')) {
      const id = Number(e.target.dataset.id);
      const target = transactions.find(item => item.id === id);
      if (!target) return;

      if (target.type === 'withdraw') {
        accountBalances[target.account] = (accountBalances[target.account] || 0) + target.amount;
        saveAccounts();
      } else if (target.type === 'income') {
        accountBalances[target.account] = (accountBalances[target.account] || 0) - target.amount;
        saveAccounts();
      } else if (target.type === 'card' && target.paid) {
        accountBalances[target.account] = (accountBalances[target.account] || 0) + target.amount;
        saveAccounts();
      } else if (target.type === 'card' && target.advanceReceived) {
        accountBalances[target.account] = (accountBalances[target.account] || 0) - (target.advanceAmount || 0);
        saveAccounts();
      }

      transactions = transactions.filter(item => item.id !== id);
      saveTransactions();
      pushFullStateToCloud();
      renderAll();
    }
  });

  document.getElementById('filterHistory').addEventListener('change', () => {
    historyVisibleLimit = HISTORY_PAGE_SIZE;
    renderHistory();
  });

  document.getElementById('filterHistoryMonth').addEventListener('change', () => {
    historyVisibleLimit = HISTORY_PAGE_SIZE;
    renderHistory();
  });

  document.getElementById('searchHistory').addEventListener('input', () => {
    historyVisibleLimit = HISTORY_PAGE_SIZE;
    renderHistory();
  });

  document.getElementById('showMoreHistoryBtn').addEventListener('click', () => {
    const showMoreBtn = document.getElementById('showMoreHistoryBtn');
    if (showMoreBtn.textContent.startsWith('折りたたむ')) {
      historyVisibleLimit = HISTORY_PAGE_SIZE;
    } else {
      historyVisibleLimit += 30;
    }
    renderHistory();
  });

  document.getElementById('markPaidBtn').addEventListener('click', () => {
    const { nextKey } = getUpcomingCycleKeys();
    const targetTxs = transactions.filter(t => t.type === 'card' && t.cycleKey === nextKey && !t.paid);
    if (targetTxs.length === 0) {
      alert('この月の未引き落としクレカデータはありません。');
      return;
    }
    if (confirm(`${formatCycleLabel(nextKey)} の利用分（${targetTxs.length}件）を引き落とし完了とし、各口座の現在残高から差し引きますか？`)) {
      targetTxs.forEach(t => {
        t.paid = true;
        accountBalances[t.account] = (accountBalances[t.account] || 0) - t.amount;
      });
      saveAccounts();
      saveTransactions();
      pushFullStateToCloud();
      renderAll();
    }
  });

  document.getElementById('prevMonthBtn').addEventListener('click', () => {
    calMonth -= 1;
    if (calMonth < 1) {
      calMonth = 12;
      calYear -= 1;
    }
    renderCalendar();
  });

  document.getElementById('nextMonthBtn').addEventListener('click', () => {
    calMonth += 1;
    if (calMonth > 12) {
      calMonth = 1;
      calYear += 1;
    }
    renderCalendar();
  });

  document.getElementById('todayMonthBtn').addEventListener('click', () => {
    const now = new Date();
    calYear = now.getFullYear();
    calMonth = now.getMonth() + 1;
    selectedDateStr = formatDateISO(now);
    document.getElementById('txDate').value = selectedDateStr;
    updateCyclePreview();
    updateAdvancePreview();
    renderCalendar();
    renderSelectedDayPanel();
  });

  document.getElementById('openTutorialBtn').addEventListener('click', openTutorial);
  document.getElementById('closeTutorialBtn').addEventListener('click', closeTutorial);

  document.getElementById('prevStepBtn').addEventListener('click', () => {
    if (currentTutorialStep > 1) {
      currentTutorialStep -= 1;
      updateTutorialView();
    }
  });

  document.getElementById('nextStepBtn').addEventListener('click', () => {
    if (currentTutorialStep < totalTutorialSteps) {
      currentTutorialStep += 1;
      updateTutorialView();
    } else {
      closeTutorial();
    }
  });

  renderAll();
  pullFullStateFromCloud();

  if (!localStorage.getItem(STORAGE_KEY_TUTORIAL_SEEN)) {
    openTutorial();
  }
}

function renderAll() {
  renderActionBanner();
  renderPaceAnalysis();
  renderReconcileCard();
  renderAdvancePendingList();
  renderTodoList();
  renderDashboard();
  renderAccounts();
  renderGifts();
  renderCalendar();
  renderSelectedDayPanel();
  renderHistory();
  applyDailyLayoutPriority();
}

document.addEventListener('DOMContentLoaded', initApp);