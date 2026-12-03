// الخلفية البرمجية لموقع عالم الخيال: Cloudflare Pages (الوضع المتقدم) مع قاعدة بيانات D1.
const enc = new TextEncoder();
// مخطط قاعدة البيانات: الجداول تُنشأ تلقائياً عند أول تشغيل
const SCHEMA = [
`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user', pro INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, rec_salt TEXT, rec_hash TEXT)`,
`CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS novels(id TEXT PRIMARY KEY, title TEXT NOT NULL, synopsis TEXT, lang TEXT NOT NULL DEFAULT 'ar', author_id INTEGER, author_name TEXT, status TEXT NOT NULL DEFAULT 'pending', views INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, cover TEXT, is_test INTEGER NOT NULL DEFAULT 0)`,
`CREATE TABLE IF NOT EXISTS chapters(novel_id TEXT NOT NULL, n INTEGER NOT NULL, title TEXT, body TEXT NOT NULL, PRIMARY KEY(novel_id,n))`,
`CREATE TABLE IF NOT EXISTS view_log(k TEXT PRIMARY KEY, day TEXT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS points_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, delta INTEGER NOT NULL, kind TEXT NOT NULL, ts INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS novel_views_day(novel_id TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(novel_id,day))`,
`CREATE TABLE IF NOT EXISTS support_msgs(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, username TEXT, msg TEXT NOT NULL, ts INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS deletion_log(id INTEGER PRIMARY KEY AUTOINCREMENT, novel_id TEXT NOT NULL, title TEXT NOT NULL, author_id INTEGER, deleted_by INTEGER NOT NULL, deleted_by_role TEXT NOT NULL, reason TEXT, ts INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS transfers(id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, amount INTEGER NOT NULL, ts INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS favorites(user_id INTEGER NOT NULL, novel_id TEXT NOT NULL, PRIMARY KEY(user_id,novel_id))`,
`CREATE TABLE IF NOT EXISTS progress(user_id INTEGER NOT NULL, novel_id TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(user_id,novel_id))`,
`CREATE TABLE IF NOT EXISTS covers(novel_id TEXT PRIMARY KEY, mime TEXT NOT NULL, data TEXT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS rl(k TEXT PRIMARY KEY, n INTEGER NOT NULL, reset INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS rl2(k TEXT PRIMARY KEY, tokens REAL NOT NULL, ts INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS admin_cred(id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT NOT NULL, hash TEXT NOT NULL, changed INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS visits(day TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)`,
`CREATE TABLE IF NOT EXISTS view_pend(k TEXT PRIMARY KEY, ts INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS chapter_unlocks(user_id INTEGER NOT NULL, novel_id TEXT NOT NULL, n INTEGER NOT NULL, paid INTEGER NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(user_id,novel_id,n))`,
`CREATE TABLE IF NOT EXISTS novel_tr(novel_id TEXT NOT NULL, lang TEXT NOT NULL, title TEXT, synopsis TEXT, PRIMARY KEY(novel_id,lang))`,
`CREATE TABLE IF NOT EXISTS chapter_tr(novel_id TEXT NOT NULL, n INTEGER NOT NULL, lang TEXT NOT NULL, title TEXT, body TEXT, PRIMARY KEY(novel_id,n,lang))`,
`CREATE TABLE IF NOT EXISTS novel_genres(novel_id TEXT NOT NULL, genre TEXT NOT NULL, PRIMARY KEY(novel_id,genre))`,
`CREATE TABLE IF NOT EXISTS ratings(user_id INTEGER NOT NULL, novel_id TEXT NOT NULL, score INTEGER NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(user_id,novel_id))`
];
// باقات الاشتراك بالنقاط: برو 9,990 / ماكس 24,990 / ألترا 49,990 (بأمر المالك 30-11) — وباقات VIP التسع بنمط +50,000 نقطة: VIP4-9 من 249,990 إلى 499,990 / 30 يوماً (بأمر المالك 2-12 17:05، يحدّث أسعار 1-12)
const TIERS = { pro: 9990, max: 24990, ultra: 49990, vip1: 99990, vip2: 149990, vip3: 199990, vip4: 249990, vip5: 299990, vip6: 349990, vip7: 399990, vip8: 449990, vip9: 499990 };
const TIER_ORDER = ['pro', 'max', 'ultra', 'vip1', 'vip2', 'vip3', 'vip4', 'vip5', 'vip6', 'vip7', 'vip8', 'vip9'];   // الترتيب تصاعدي: كل باقة تشمل ما قبلها
// حصة الموقع من دعم كاتب VIP حسب باقته: 20% في VIP 1 وتنزل 2.5% كل درجة حتى 0% في VIP 9 — أي حصة الكاتب من 80% إلى 100% (بأمر المالك 1-12)
const VIP_CUT = { vip1: 0.2, vip2: 0.175, vip3: 0.15, vip4: 0.125, vip5: 0.1, vip6: 0.075, vip7: 0.05, vip8: 0.025, vip9: 0 };
// فتح فصول مقفولة مجاناً بما يعادل هذه النقاط كل شهر ميلادي لكل باقة VIP (بأمر المالك 1-12)
const VIP_UNLOCK = { vip1: 100, vip2: 200, vip3: 300, vip4: 500, vip5: 750, vip6: 1000, vip7: 1500, vip8: 2000, vip9: 3000 };
// الباقة القديمة vip تُعامَل كـ VIP 1 حسب قرار المالك 1-12 (مشتركوها الحاليون ينتقلون لأول درجة) — قراءة فقط بلا أي تعديل مباشر في قاعدة البيانات
const TIER_LEGACY = { vip: 'vip1' };
const normTier = t => TIER_LEGACY[t] || t;
// باقات الجدولة (بأمر المالك 2-12 17:03): [الحد الشهري، حد المعلق/الدفعة] — الصفحة لـMax فأعلى، والقيم config-driven لتعمل VIP4-9 فور إتاحتها
const SCHED_PLANS = { max: [30, 1], ultra: [35, 1], vip1: [40, 2], vip2: [45, 3], vip3: [50, 4], vip4: [55, 5], vip5: [60, 6], vip6: [65, 7], vip7: [70, 8], vip8: [75, 9], vip9: [80, 10] };
const SCHED_MAX_AHEAD = 90 * 864e5;   // أقصى موعد مستقبلي للجدولة والعد التنازلي: 3 أشهر — بأمر المالك 2-12 (16:58)
function schedPlan(u) { if (!u) return null; if (u.role === 'admin') return [1000000, 1000000];   // الأدمن بلا حدود
  // الاشتراك الفعلي وتاريخ انتهائه هما المرجع (لا العلم القديم pro): من اشترى باقة فعّالة يحصل عليها، ومن انتهت باقته لا — المراجعة 12 P1-01
  const t = (u.pro_tier && u.pro_until > Date.now()) ? normTier(u.pro_tier) : ''; return SCHED_PLANS[t] || null; }
// حصة الموقع من الدعم حسب باقة الكاتب: 30% لغير VIP، وحسب VIP_CUT لكُتّاب VIP
function supportCut(au) {
  if (!au) return 3 / 10;
  return tierRank(au) >= 4 ? (VIP_CUT[normTier(au.pro_tier)] ?? 0.2) : 3 / 10;
}
// الترقية الكسولة للباقة المؤجلة: الباقة الأقل تُشترى اليوم وتبدأ بعد انتهاء الحالية (قرار المالك 2-12 «ب»)
function effSub(u) { if (u && !(u.pro_until > Date.now()) && (u.next_until | 0) > Date.now() && u.next_tier) { u.pro_tier = u.next_tier; u.pro_until = u.next_until; } return u; }
// تقاسم دقيق بحمل الكسر للدفعة التالية: حصة الكاتب المعلنة تتحقق بالضبط على التراكم ولا يُقرَّب ضده (قرار المالك 2-12 «أ»). التزامن قد يفقد كسراً أقل من نقطة واحدة، بلا أثر تراكمي
function splitShare(amt, cut, frac) { const exact = amt * (1 - cut) + (frac || 0); const credited = Math.floor(exact + 1e-9); return { credited, frac: exact - credited }; }
const TIER_MONTH = 30 * 864e5;                              // مدة الباقة: 30 يوماً
const MAX_FREE_TR = 20;                                     // ترجمات ماكس المجانية شهرياً
const ULTRA_FREE_TR = 100;                                   // ترجمات ألترا المجانية شهرياً
// رتبة الباقة الفعالة للمستخدم: 0 = بلا باقة (العلم القديم pro=1 يُحسب برو دائماً)
const GENRES = ['فانتازيا', 'أكشن', 'رومانسي', 'غموض', 'خيال علمي', 'دراما', 'رعب', 'أخرى'];   // التصنيفات الثمانية المسموحة
const MAX_GENRES = 7;   // حد التصنيفات لكل رواية (بأمر المالك 30-11 15:14)
function tierRank(u) {
  if (!u) return 0;
  if (u.role === 'admin') return TIER_ORDER.length;   // الأدمن فوق كل الباقات
  if (u.pro) return Math.max(1, (u.pro_until > Date.now() && u.pro_tier) ? TIER_ORDER.indexOf(normTier(u.pro_tier)) + 1 : 1);
  return (u.pro_until > Date.now() && u.pro_tier) ? TIER_ORDER.indexOf(normTier(u.pro_tier)) + 1 : 0;
}
const LOCK_ON = true; // تم تفعيل قفل الفصول بطلب المالك: القفل للمالك فقط، والقارئ يدفع نقاط للفتح
// الجولة 16: تطبيع IPv6 إلى بادئة /64 في مفاتيح حدود المعدل — تدوير العناوين داخل الشبكة الواحدة لا يفتح حدوداً جديدة
function ipKey(ip) {
  if (ip.indexOf(':') === -1) return ip;
  // الجولة 17: توسيع «::» قبل القص حتى لا تنكسر البادئات المضغوطة داخل أول 64 بت
  let head = ip, tail = '';
  const dc = ip.indexOf('::');
  if (dc !== -1) { head = ip.slice(0, dc); tail = ip.slice(dc + 2); }
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = h.concat(Array(Math.max(0, 8 - h.length - t.length)).fill('0'), t);
  return full.slice(0, 4).join(':') + '::/64';
}
let ready = false;
// تهيئة قاعدة البيانات مرة واحدة لكل تشغيل: إنشاء الجداول وإضافة الأعمدة الناقصة
async function init(env) {
  if (ready) return;
  // الجولة 15 P1: حارس نسخة المخطط — التهيئة الكاملة عند تغيّر النسخة فقط، وإلا مسار خفيف (تنظيفات رخيصة فقط) بدل عشرات الاستعلامات لكل طلب
  const _sv = await env.DB.prepare("SELECT v FROM settings WHERE k='schema_v'").first().catch(() => null);
  if (_sv && _sv.v === '16') {
    await env.DB.batch([env.DB.prepare("DELETE FROM sessions WHERE token NOT LIKE 'h:%'"), env.DB.prepare('DELETE FROM sessions WHERE expires<?').bind(Date.now()), env.DB.prepare('DELETE FROM rl2 WHERE ts<?').bind(Date.now() - 864e5)]);
    ready = true;
    return;
  }
  await env.DB.batch(SCHEMA.map(s => env.DB.prepare(s)));
  await env.DB.prepare("DELETE FROM sessions WHERE token NOT LIKE 'h:%'").run();
  await env.DB.prepare('DELETE FROM rl2 WHERE ts<?').bind(Date.now() - 864e5).run();
  for (const c of ['rec_salt','rec_hash']) { try { await env.DB.prepare('ALTER TABLE users ADD COLUMN ' + c + ' TEXT').run(); } catch {} }
  // باقات الاشتراك بالنقاط (بأمر المالك 30-11): عمودان لحالة الباقة، وجدولا السجل والحصة الشهرية للترجمة المجانية
  for (const q2 of ['ALTER TABLE users ADD COLUMN pro_tier TEXT','ALTER TABLE users ADD COLUMN pro_until INTEGER NOT NULL DEFAULT 0',
    // قرارا المالك 2-12: «ب» باقة مؤجلة تبدأ بعد انتهاء الحالية، «أ» كسر حصة الكاتب المرحَّل، «ج» حالة تذكرة الدعم وردّها
    'ALTER TABLE users ADD COLUMN next_tier TEXT','ALTER TABLE users ADD COLUMN next_until INTEGER NOT NULL DEFAULT 0','ALTER TABLE users ADD COLUMN frac REAL NOT NULL DEFAULT 0',
    "ALTER TABLE support_msgs ADD COLUMN status TEXT NOT NULL DEFAULT 'open'",'ALTER TABLE support_msgs ADD COLUMN reply TEXT','ALTER TABLE support_msgs ADD COLUMN reply_ts INTEGER']) { try { await env.DB.prepare(q2).run(); } catch {} }
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS pro_activations(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, tier TEXT NOT NULL, price INTEGER NOT NULL, ts INTEGER NOT NULL, until INTEGER NOT NULL)').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS pro_quota(user_id INTEGER NOT NULL, month TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id,month))').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS vip_unlock_quota(user_id INTEGER NOT NULL, month TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id,month))').run();   // استهلاك رصيد فتح الفصول المجاني الشهري لباقات VIP (بأمر المالك 1-12)
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS topup_requests(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, amount_usd INTEGER NOT NULL, points INTEGER NOT NULL, status TEXT NOT NULL DEFAULT \'pending\', ts INTEGER NOT NULL)').run();
  // نظام الدفع (بناء تدريجي): جدول المدفوعات بحالاته الكاملة + جدول الإعدادات (سعر صرف الدولار بالجنيه)
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS payments(order_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL, usd_cents INTEGER NOT NULL, egp INTEGER NOT NULL, points INTEGER NOT NULL DEFAULT 0, novel_id TEXT, author_id INTEGER, status TEXT NOT NULL DEFAULT 'CREATED', provider TEXT NOT NULL DEFAULT 'paymob', provider_ref TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL)").run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT)').run();
  await env.DB.prepare("INSERT OR IGNORE INTO settings(k,v) VALUES('usd_egp','50')").run();
  for (const q of ['ALTER TABLE novels ADD COLUMN genre TEXT','ALTER TABLE chapters ADD COLUMN locked INTEGER NOT NULL DEFAULT 0','ALTER TABLE chapters ADD COLUMN points_price INTEGER NOT NULL DEFAULT 0','ALTER TABLE users ADD COLUMN points INTEGER NOT NULL DEFAULT 100','ALTER TABLE transfers ADD COLUMN kind TEXT','ALTER TABLE transfers ADD COLUMN credited INTEGER','ALTER TABLE transfers ADD COLUMN novel_id TEXT','ALTER TABLE chapters ADD COLUMN lock_until INTEGER','ALTER TABLE payments ADD COLUMN test INTEGER NOT NULL DEFAULT 1','ALTER TABLE users ADD COLUMN iters INTEGER']) { try { await env.DB.prepare(q).run(); } catch {} }
  // عمود test في payments: القيمة الافتراضية 1 لأن كل العمليات الموجودة وقت إضافته تجريبية (وضع المحاكاة)؛ أي مسار إدراج جديد يحدد test صراحة (الحقيقي=0) — بندا إجمالي الدعم بأمر المالك 1-12
  // تعبئة أولية لتصنيفات الروايات الحالية من عمود genre القديم (idempotent)
  try { await env.DB.prepare("INSERT OR IGNORE INTO novel_genres(novel_id,genre) SELECT id,genre FROM novels WHERE genre IS NOT NULL AND genre<>''").run(); } catch {}
  // جدولا إنشاء كسول أصبحا مطلوبين دائماً: بيانات الترجمة الوصفية وموافقات شروط النشر
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS chapter_tr_meta(novel_id TEXT NOT NULL, n INTEGER NOT NULL, lang TEXT NOT NULL, engine TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(novel_id,n,lang))').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS novel_terms(novel_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, accepted INTEGER NOT NULL)').run();
  // ترحيل لمرة واحدة: قيد افتتاحي في الدفتر لكل حساب قديم لم يُسجَّل له قيد welcome
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS schema_migrations(id TEXT PRIMARY KEY, ts INTEGER)').run();
  if (!(await env.DB.prepare("SELECT 1 x FROM schema_migrations WHERE id='welcome_ledger_v1'").first())) {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT id,100,'welcome',created FROM users WHERE NOT EXISTS(SELECT 1 FROM points_ledger pl WHERE pl.user_id=users.id AND pl.kind='welcome')"),
      env.DB.prepare("INSERT INTO schema_migrations(id,ts) VALUES('welcome_ledger_v1',?)").bind(Date.now())
    ]);
  }
  await env.DB.prepare('DELETE FROM sessions WHERE expires<?').bind(Date.now()).run();   // تنظيف الجلسات المنتهية
  // مفاتيح منع تكرار الطلبات المالية + طابور الاستردادات المعلقة (المراجعة 3)
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS idem(k TEXT PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL, result TEXT, ts INTEGER NOT NULL)').run();
  try { await env.DB.prepare('ALTER TABLE idem ADD COLUMN owner TEXT').run(); } catch {}   // عمود ملكية الطلب (المراجعة 5 P1-04)
  try { await env.DB.prepare('ALTER TABLE idem ADD COLUMN fp TEXT').run(); } catch {}   // بصمة مدخلات الطلب المالي: المفتاح نفسه ببيانات مختلفة يُرفض 409 — المراجعة 7 P2
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS tr_jobs(novel_id TEXT NOT NULL, n INTEGER NOT NULL, lang TEXT NOT NULL, user_id INTEGER NOT NULL, price INTEGER NOT NULL, free INTEGER NOT NULL DEFAULT 0, mq INTEGER NOT NULL DEFAULT 0, chars INTEGER NOT NULL DEFAULT 0, ts INTEGER NOT NULL, rid TEXT NOT NULL, PRIMARY KEY(novel_id,n,lang))').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS tr_reconcile(rid TEXT PRIMARY KEY, novel_id TEXT NOT NULL, n INTEGER NOT NULL, lang TEXT NOT NULL, user_id INTEGER NOT NULL, price INTEGER NOT NULL, chars INTEGER NOT NULL DEFAULT 0, qday TEXT, qmo TEXT, mq INTEGER NOT NULL DEFAULT 0, ts INTEGER NOT NULL, s_ref INTEGER NOT NULL DEFAULT 0, s_tr INTEGER NOT NULL DEFAULT 0, s_q INTEGER NOT NULL DEFAULT 0)').run();   /* سجل مصالحة دائم: نية الاسترداد تُسجَّل مع مطالبة المهمة في معاملة واحدة — المراجعة 10 P1 */
  // سجل من دفع ثمن كل ترجمة مكتملة وهل فُتحت للقراءة (read): لا استرداد عند حذف الرواية إلا لما لم يُقرأ أبداً
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS tr_paid(novel_id TEXT NOT NULL, n INTEGER NOT NULL, lang TEXT NOT NULL, user_id INTEGER NOT NULL, price INTEGER NOT NULL, rid TEXT NOT NULL, ts INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(novel_id,n,lang))').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS tr_del_refund(rid TEXT PRIMARY KEY, novel_id TEXT NOT NULL, user_id INTEGER NOT NULL, price INTEGER NOT NULL, ts INTEGER NOT NULL)').run();
  try { await env.DB.prepare('ALTER TABLE tr_jobs ADD COLUMN qday TEXT').run(); } catch {}   /* يوم حجز الحصة اليومية — المراجعة 8 */
  try { await env.DB.prepare('ALTER TABLE tr_jobs ADD COLUMN qmo TEXT').run(); } catch {}   /* شهر حجز الحصة المجانية — المراجعة 8 */
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS sched_lock(novel_id TEXT PRIMARY KEY, ts INTEGER NOT NULL)').run();   /* قفل قصير لكل رواية يسلسل فحص حدود الجدولة — المراجعة 8 */
  /* سجل مهمة ترجمة دائم للمصالحة بعد توقف العامل — المراجعة 7 P1 */
  try { await env.DB.prepare('ALTER TABLE novels ADD COLUMN completed INTEGER DEFAULT 0').run(); } catch {}   // علم «مكتملة» — بأمر المالك 2-12 (16:38)
  try { await env.DB.prepare('ALTER TABLE chapters ADD COLUMN publish_at INTEGER').run(); } catch {}   // جدولة نشر الفصول — بأمر المالك 2-12 (16:56)
  try { await env.DB.prepare('ALTER TABLE novels ADD COLUMN next_drop INTEGER').run(); } catch {}   // العد التنازلي العام للفصل القادم — بأمر المالك 2-12 (16:58)
  try { await env.DB.prepare('ALTER TABLE novels ADD COLUMN sched_tz TEXT').run(); } catch {}   // توقيت الكاتب المعروض مع العد التنازلي
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS sched_mo(novel_id TEXT NOT NULL, ym TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(novel_id,ym))').run();   // عدّاد الفصول المجدولة شهرياً لكل رواية
  // جدول الاستيراد باسم جديد ch_imp2: لا ترحيل ولا DROP إطلاقاً، فلا سباق ملكية بين isolates — المراجعة 11 P1-02 (الجدول القديم ch_imp2 يُترك بلا استخدام)
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS ch_imp2(sid TEXT NOT NULL, novel_id TEXT NOT NULL, n INTEGER NOT NULL, title TEXT, body TEXT, ts INTEGER NOT NULL, PRIMARY KEY(sid,n))').run();
  await env.DB.prepare('DELETE FROM ch_imp2 WHERE ts<?').bind(Date.now() - 6 * 3600e3).run();   // تنظيف الصفوف اليتيمة الأقدم من 6 ساعات؛ الاستيراد النشط يستغرق دقائق فقط
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS refund_pending(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, points INTEGER NOT NULL, ts INTEGER NOT NULL, reason TEXT)').run();
  // سجل الاستردادات المطبقة: مفتاحه الأساسي يمنع تطبيق الاسترداد نفسه مرتين مهما تكررت المحاولة (المراجعة 4 P1-03)
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS refund_done(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, points INTEGER NOT NULL, ts INTEGER NOT NULL)').run();
  await env.DB.prepare('DELETE FROM idem WHERE result IS NOT NULL AND ts<?').bind(Date.now() - 7 * 864e5).run();   // احتفاظ آمن: نتائج المفاتيح المكتملة تُحفظ أسبوعاً (المراجعة 4 P1-04)
  // فهارس ثانوية للاستعلامات المتكررة (المراجعة 3 P2-06)
  for (const ix of ['CREATE INDEX IF NOT EXISTS ix_ledger_user ON points_ledger(user_id,ts)','CREATE INDEX IF NOT EXISTS ix_transfers_from ON transfers(from_id,ts)','CREATE INDEX IF NOT EXISTS ix_transfers_to ON transfers(to_id,ts)','CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions(user_id)','CREATE INDEX IF NOT EXISTS ix_sessions_exp ON sessions(expires)','CREATE INDEX IF NOT EXISTS ix_novels_author ON novels(author_id)','CREATE INDEX IF NOT EXISTS ix_novels_status ON novels(status,created)']) { try { await env.DB.prepare(ix).run(); } catch (ixe) { console.warn('index_failed', ix.slice(0, 60), String(ixe)); } }   // ix_unlocks_user أُزيل لأنه يكرر فهرس المفتاح الأساسي، وفشل الإنشاء يُسجل ولا يُبتلع (المراجعة 4 P2-06)
  // الجولة 16: عمود مرجع الطلب في الدفتر (يكسر تصادم الميلي ثانية في الشراء)، وفهرس فريد على اسم المستخدم بلا حالة أحرف، وجدولا حصص الترجمة مرة واحدة هنا بدل كل طلب
  try { await env.DB.prepare('ALTER TABLE points_ledger ADD COLUMN ref TEXT').run(); } catch {}
  let idxOk = true;
  try { await env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS ux_users_lc ON users(lower(username))').run(); } catch (uxe) { idxOk = false; console.warn('ux_users_lc_failed', String(uxe)); }   // فشله يعني تكراراً قائماً بحالة أحرف مختلفة — يُفحص ولا يُسقط الموقع
  try { await env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS ux_ledger_pro_ref ON points_ledger(ref) WHERE kind='pro' AND ref IS NOT NULL").run(); } catch (uxe2) { console.warn('ux_ledger_pro_ref_failed', String(uxe2)); }   // الجولة 17: مرجع الشراء فريد — إعادة مفتاح قديم تُسقط الدفعة كلها بدل خصم ثانٍ بلا قيد
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_day(d TEXT PRIMARY KEY, n INTEGER NOT NULL)').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_user_day(user_id INTEGER NOT NULL, d TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(user_id,d))').run();
  // الجولة 17: لا يتقدم رقم النسخة لو فشل فهرس الاسم الفريد، فيُعاد بناؤه في التشغيل التالي
  await env.DB.prepare("INSERT INTO settings(k,v) VALUES('schema_v',?) ON CONFLICT(k) DO UPDATE SET v=?").bind(idxOk ? '16' : '15', idxOk ? '16' : '15').run();
  ready = true;
}
const json = (o, status = 200, h = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h } });
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
// اشتقاق تجزئة كلمة المرور بخوارزمية PBKDF2 مع ملح — التكرارات لكل مستخدم وتُرفع تدريجيًا عند كل دخول ناجح (الجولة 14)
const PBK_ITERS = 100000;   // الحد الأقصى المدعوم في WebCrypto على Workers (أعلى منه يرمي NotSupportedError) — عمود iters يسمح بالرفع مستقبلاً دون تغيير مخطط
async function pbkdf2(pw, saltHex, iters) {
  const salt = new Uint8Array(saltHex.match(/../g).map(h => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iters || 100000 }, key, 256));
}
// توليد نص عشوائي سداسي عشري
function rnd(n) { return hex(crypto.getRandomValues(new Uint8Array(n))); }
// مقارنة نصين بزمن ثابت لمنع هجمات التوقيت
function eq(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
// مقارنة آمنة لنصين عبر تجزئة SHA-256
async function seq(a, b) { const x = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(a)))), y = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(b)))); let r = 0; for (let i = 0; i < 32; i++) r |= x[i] ^ y[i]; return r === 0; }
// قراءة قيمة كوكي من الطلب
function cookie(req, name) { const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|; )' + name + '=([^;]*)')); return m ? m[1] : null; }
// نمط وكلاء المستخدم الآليين (البوتات) المرفوضين في احتساب المشاهدات
const BOT_UA = /bot|crawl|spider|slurp|curl|wget|python|httpclient|http-client|axios|node-fetch|undici|headless|phantom|selenium|puppeteer|playwright|scrapy|go-http|java\/|okhttp|libwww|postman|insomnia|\bhttpie|lighthouse|monitor|preview|facebookexternalhit|bytespider|gpt|claude|agent/i;
// فحص أن الطلب قادم من متصفح حقيقي (وكيل المستخدم ورؤوس Sec-Fetch واللغة)
function realBrowser(req) {
  const ua = req.headers.get('user-agent') || '';
  if (ua.length < 30 || BOT_UA.test(ua) || !/mozilla\//i.test(ua)) return false;
  if (req.headers.get('sec-fetch-site') !== 'same-origin') return false;
  if (!req.headers.get('accept-language')) return false;
  return true;
}
// أقل عمر للحساب كي تُحسب مشاهداته: 24 ساعة (حماية من الحسابات الوهمية)
const MIN_ACCOUNT_AGE = 24 * 3600e3;
// تجزئة SHA-256 مع بادئة h: لتخزين الجلسات
async function sha(s) { return 'h:' + hex(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
// جلب المستخدم الحالي من كوكي الجلسة (الأدمن رصيده غير محدود)
async function me(req, env) {
  const t = cookie(req, 'gw'); if (!t || !/^[0-9a-f]{64}$/.test(t)) return null;
  const r0 = await env.DB.prepare('SELECT u.id,u.username,u.role,u.pro,u.pro_tier,u.pro_until,u.next_tier,u.next_until,u.frac,u.points,u.created FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?').bind(await sha(t), Date.now()).first();
  // الجولة 15 P2: ترقية مؤجلة حان موعدها تُفعَّل كسولاً هنا بتحديث حارس (CAS) — أول طلب بعد انتهاء الباقة القديمة يُظهر الجديدة
  if (r0 && r0.next_tier && (r0.next_until | 0) > Date.now() && !((r0.pro_until | 0) > Date.now())) {
    const _st = await env.DB.prepare("UPDATE users SET pro_tier=next_tier, pro_until=next_until, next_tier=NULL, next_until=0 WHERE id=? AND COALESCE(next_tier,'')=? AND COALESCE(next_until,0)=? AND NOT (COALESCE(pro_until,0)>?)").bind(r0.id, r0.next_tier, r0.next_until, Date.now()).run();
    if (_st.meta && _st.meta.changes > 0) { r0.pro_tier = r0.next_tier; r0.pro_until = r0.next_until; r0.next_tier = null; r0.next_until = 0; }
  }
  const r = effSub(r0);
  if (r && r.role === 'admin') { r.points = null; r.unlimited = true; }
  return r;
}
// حد معدل الطلبات بدلو الرموز (بأمر المالك 1-12): تعبئة مستمرة بدل النافذة الثابتة، وتعيد {ok, retry} حيث retry مهلة الانتظار بالثواني
async function bucket(env, key, max, windowMs) {
  const now = Date.now(), rate = max / windowMs;
  // تحديث مشروط بالقيمة المقروءة (CAS): إن تغيّر السطر بين القراءة والكتابة يفشل التحديث وتُعاد المحاولة، فلا استهلاك مزدوج تحت التزامن (2-12)
  for (let attempt = 0; attempt < 8; attempt++) {   // الجولة 15: محاولات أوفى تحت التزامن
    const r = await env.DB.prepare('SELECT tokens, ts FROM rl2 WHERE k=?').bind(key).first();
    if (!r) {
      try { await env.DB.prepare('INSERT INTO rl2(k,tokens,ts) VALUES(?,?,?)').bind(key, max - 1, now).run(); return { ok: true, retry: 0 }; } catch { continue; }   // صف أنشأه طلب متزامن: أعد القراءة
    }
    const ref = Math.min(max, r.tokens + (now - r.ts) * rate);
    if (ref >= 1) {
      const u = await env.DB.prepare('UPDATE rl2 SET tokens=?, ts=? WHERE k=? AND tokens=? AND ts=?').bind(ref - 1, now, key, r.tokens, r.ts).run();
      if (u.meta && u.meta.changes > 0) return { ok: true, retry: 0 };
      continue;
    }
    await env.DB.prepare('UPDATE rl2 SET tokens=?, ts=? WHERE k=? AND tokens=? AND ts=?').bind(ref, now, key, r.tokens, r.ts).run();
    return { ok: false, retry: Math.ceil((1 - ref) / rate / 1000) };
  }
  return { ok: false, retry: 1 };
}
// حد انزلاقي (بأمر المالك 3-12 15:15): نعدّ قراءات الفصول في آخر 60 دقيقة لكل قارئ، ولا يصفّر على الساعة
// كل قراءة صف مستقل في جدول الحدود الموجود rl2 بمفتاح فريد (rd!المستخدم!الطابع!عشوائي) — فلا DDL ولا جدول جديد على قاعدة مشتركة مع الإنتاج
async function slideLimit(env, key, max, windowMs) {
  const now = Date.now(), pre = 'rd!' + key + '!', hi = pre.slice(0, -1) + '"';   // '!' يليها '"': النطاق لا يلتقط مفتاح مستخدم آخر (rd!u5 لا يشمل rd!u51)
  const k = pre + String(now).padStart(14, '0') + '!' + Math.random().toString(36).slice(2, 8);
  // الإدراج مشروط بالعدّ في نفس الجملة: ذرّي، فلا يمرّ طلبان متزامنان فوق الحد
  const ins = await env.DB.prepare('INSERT INTO rl2(k,tokens,ts) SELECT ?,1,? WHERE (SELECT COUNT(*) FROM rl2 WHERE k>=? AND k<? AND ts>?) < ?').bind(k, now, pre, hi, now - windowMs, max).run();
  if (ins.meta && ins.meta.changes > 0) return { ok: true, retry: 0 };
  const o = await env.DB.prepare('SELECT MIN(ts) m FROM rl2 WHERE k>=? AND k<? AND ts>?').bind(pre, hi, now - windowMs).first();   // أقدم قراءة داخل النافذة
  return { ok: false, retry: o && o.m ? Math.max(1, Math.ceil((o.m + windowMs - now) / 1000)) : 60 };
}
// إنشاء جلسة جديدة وتخزين تجزئة رمزها
async function session(env, uid) {
  const token = rnd(32);
  await env.DB.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').bind(await sha(token), uid, Date.now() + 14 * 864e5).run();
  return { 'set-cookie': `gw=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${14 * 86400}` };
}
const okName = u => typeof u === 'string' && /^[A-Za-z0-9_\u0600-\u06FF.-]{3,30}$/.test(u);
// قراءة جسم الطلب كـ JSON بأمان
const BIG = new WeakSet();   // طلبات تجاوزت حد الحجم: تُرجَع 413 بدل bad_input — المراجعة 10 P3
async function body(req) {
  try {
    const cl = +req.headers.get('content-length') || 0; if (cl > 10e6) { BIG.add(req); return {}; }
    // قراءة متدفقة بعدّ البايتات الفعلية مع الإيقاف فور تجاوز الحد — المراجعة 9 P2
    if (!req.body) return {};
    const rd = req.body.getReader(); const parts = []; let tot = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; tot += value.byteLength; if (tot > 10e6) { BIG.add(req); try { await rd.cancel(); } catch {} return {}; } parts.push(value); }
    const all = new Uint8Array(tot); let o = 0; for (const p of parts) { all.set(p, o); o += p.byteLength; }
    return JSON.parse(new TextDecoder().decode(all));
  } catch { return {}; }
}   /* سقف حجم الجسم 10MB بالبايتات — المراجعة 8/9 */   /* سقف حجم الجسم 10MB قبل التحليل — المراجعة 8 */
const CODE_CH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
// توليد رمز استرداد عشوائي من 16 حرفاً
function newCode() { const a = crypto.getRandomValues(new Uint8Array(16)); let s = ''; for (let i = 0; i < 16; i++) s += CODE_CH[a[i] % CODE_CH.length]; return s; }
const fmtCode = s => s.match(/.{4}/g).join('-');
const normCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// حفظ تجزئة رمز الاسترداد للمستخدم وإرجاع الرمز بصيغة مقروءة
async function setRecovery(env, uid) { const c = newCode(), salt = rnd(16), hash = await pbkdf2(c, salt); await env.DB.prepare('UPDATE users SET rec_salt=?,rec_hash=? WHERE id=?').bind(salt, hash, uid).run(); return fmtCode(c); }
const slug = s => 'n' + rnd(5);

const app = {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    if (!p.startsWith('/api/')) {
      const pn = p.replace(/\/index\.html$/, '/').replace(/\.html$/, '').replace(/(.)\/$/, '$1');
      const isPage = !/\.[a-z0-9]+$/i.test(p) || /\.html$/i.test(p);
      const res = await env.ASSETS.fetch(req);
      // الجولة 18: عدّاد الزيارات في الخلفية — صف ساخن واحد لا يُنتظر قبل تقديم صفحة ساكنة
      if (env.DB && /\.html$|\/$/.test(p)) { const _vw = (async () => { try { await init(env); const d = new Date().toISOString().slice(0, 10); await env.DB.prepare('INSERT INTO visits(day,n) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET n=n+1').bind(d).run(); } catch {} })(); if (ctx && ctx.waitUntil) ctx.waitUntil(_vw); else await _vw; }
      if (!res.headers.get('content-type')) {
        const ext = (p.match(/\.([a-z0-9]+)$/i) || [])[1];
        const t = { js: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', ico: 'image/x-icon' }[(ext || '').toLowerCase()] || 'text/html';
        const h = new Headers(res.headers); h.set('content-type', t + (t.startsWith('text') ? '; charset=utf-8' : ''));
        return new Response(res.body, { status: res.status, headers: h });
      }
      return res;
    }
    if (!env.DB) return json({ error: 'db_missing' }, 503);
    try { await init(env); } catch (e) { if (String(e).includes('mig_wait')) return json({ error: 'busy' }, 503, { 'retry-after': '5' }); throw e; }
    const m = req.method;
    if (m !== 'GET' && m !== 'HEAD') { const o = req.headers.get('origin'); if (o && new URL(o).host !== url.host) return json({ error: 'bad_origin' }, 403); }
    const user = await me(req, env);
    const LG = (() => { const c = cookie(req, 'gwl'); return ['en', 'fr', 'de', 'es'].includes(c) ? c : null; })();
    try {
      // ======== نقاط داخلية لخدمة الدفع (بايثون): محمية بمفتاح داخلي فقط، بلا جلسة مستخدم ========
      if (p.startsWith('/api/internal/')) {
        let imt;
        const ikey = req.headers.get('x-internal-key') || '';
        // الجولة 28 (بموافقة المالك 3:43 م): فصل مفاتيح المسارات الداخلية — INTERNAL_PAY_KEY لمسارات الدفع، INTERNAL_ADMIN_KEY للإدارة، PAY_SERVICE_KEY صادراً لخدمة الدفع.
        // كل مفتاح يسقط إلى INTERNAL_KEY القديم إن لم يُضبط، فالنشر بلا إعداد بيئة لا يكسر شيئاً — وبمجرد ضبط المفتاح الخاص يصبح إلزامياً ولا يُقبل القديم في مساره.
        const _isPay = p.startsWith('/api/internal/payment/');
        const _want = _isPay ? (env.INTERNAL_PAY_KEY || env.INTERNAL_KEY) : (env.INTERNAL_ADMIN_KEY || env.INTERNAL_KEY);
        if (!_want || !(await seq(ikey, String(_want)))) return json({ error: 'forbidden' }, 403);
        { const _b = await bucket(env, 'int:' + ipKey(req.headers.get('cf-connecting-ip') || 'x'), 300, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }   // الجولة 25 (تدقيق r22 C-2): حد معدل على كل النقاط الداخلية — ipKey مباشرةً لأن ip يُحسب بعد هذه الكتلة (إصلاح الجولة 26)
        // مسح كل طلبات الشحن القديمة (بأمر المالك 1-12): حذف كامل مع إرجاع عدد المحذوف
        // حذف رواية بمسار الأدمن دون جلسة (بأمر المالك 1-12 14:12): نفس منطق حذف الأدمن — السبب إجباري ويُسجَّل في deletion_log بدور admin
        if (p === '/api/internal/delete-novel' && m === 'POST') {
          const b = await body(req);
          const nid = String(b.novel_id || '');
          const reason = String(b.reason || '').trim().slice(0, 500);
          if (!reason) return json({ error: 'reason_required' }, 400);
          const nv = await env.DB.prepare('SELECT id,title,author_id FROM novels WHERE id=?').bind(nid).first();
          if (!nv) return json({ error: 'not_found' }, 404);
          await env.DB.prepare('INSERT INTO deletion_log(novel_id,title,author_id,deleted_by,deleted_by_role,reason,ts) VALUES(?,?,?,?,?,?,?)').bind(nv.id, nv.title, nv.author_id, 0, 'admin', reason, Date.now()).run();
          await env.DB.batch(trCancelStmts(env, nv.id).concat(NOVEL_DEP_TABLES.map(t => env.DB.prepare('DELETE FROM ' + t + ' WHERE novel_id=?').bind(nv.id)), [env.DB.prepare('DELETE FROM novels WHERE id=?').bind(nv.id)]));
        await trCancelFinish(env, nv.id);
          return json({ ok: true, deleted: nv.id, title: nv.title });
        }
        if (p === '/api/internal/clear-topups' && m === 'POST') {
          const r = await env.DB.prepare('DELETE FROM topup_requests').run();
          return json({ ok: true, deleted: (r.meta && r.meta.changes) || 0 });
        }
        // تأكيد دفع ناجح: لا إضافة إلا بعد نجاح مؤكد وتطابق المبلغ والعملة ورقم الطلب، والعملية لا تُقيّد مرتين أبداً
        if (p === '/api/internal/payment/credit' && m === 'POST') {
          const b = await body(req);
          const oid = typeof b.order_id === 'string' ? b.order_id : '';
          const row = await env.DB.prepare('SELECT * FROM payments WHERE order_id=?').bind(oid).first();
          if (!row) return json({ error: 'not_found' }, 404);
          if (row.status === 'PAID') return json({ ok: true, already: true });
          if (row.status === 'REFUNDED' || row.status === 'CANCELLED') return json({ error: 'bad_state', status: row.status }, 409);
          if (Number(row.test) === 1) return json({ error: 'bad_state', reason: 'test_payment' }, 409);   // الجولة 25 (تدقيق r22 C-3): دفعة الوضع التجريبي لا تُقيَّد نقاطاً حقيقية أبداً
          if (b.success !== true) return json({ error: 'not_success' }, 400);
          if (String(b.currency) !== 'EGP' || Number(b.amount_egp) !== row.egp) return json({ error: 'mismatch' }, 409);
          const ref = String(b.provider_ref || '').slice(0, 80);
          // تأكيد ذرّي (بأمر المالك 2-12): القيود كلها في دفعة واحدة؛ أوامر الإضافة مشروطة بالحالة السابقة وتسبق قلبها إلى PAID، فأي إعادة بعد الالتزام لا تضيف شيئاً
          const gate = "EXISTS(SELECT 1 FROM payments WHERE order_id=? AND status IN ('CREATED','PENDING','FAILED','EXPIRED'))";   // الجولة 24: تأكيد نجاح متأخر (بعد انتهاء ظاهري) يُقبل — المال وصل فعلاً ولا يضيع بصمت (مراجعة r23)
          const stmts = [];
          let creditedPts = 0;
          if (row.kind === 'topup' && row.points > 0) {
            creditedPts = row.points;
            stmts.push(env.DB.prepare('UPDATE users SET points=points+? WHERE id=? AND ' + gate).bind(row.points, row.user_id, oid));
            stmts.push(env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT ?,?,?,? WHERE ' + gate).bind(row.user_id, row.points, 'topup_paid', Date.now(), oid));
          } else if (row.kind === 'support' && row.author_id && row.points > 0) {
            // دعم كاتب بفلوس: حصة الكاتب 70% (ولكُتّاب VIP من 80% حتى 100% حسب الباقة) تُقيَّد نقاطاً في رصيده
            const au = effSub(await env.DB.prepare('SELECT role,pro,pro_tier,pro_until,next_tier,next_until,frac FROM users WHERE id=?').bind(row.author_id).first());
            const cut = supportCut(au);
            const spA = splitShare(row.points, cut, au && au.frac); creditedPts = spA.credited;
            stmts.push(env.DB.prepare('UPDATE users SET points=points+?, frac=? WHERE id=? AND ' + gate).bind(creditedPts, spA.frac, row.author_id, oid));
            stmts.push(env.DB.prepare('INSERT INTO transfers(from_id,to_id,amount,ts,kind,credited,novel_id) SELECT ?,?,?,?,?,?,? WHERE ' + gate).bind(row.user_id, row.author_id, row.points, Date.now(), 'support', creditedPts, row.novel_id, oid));
            stmts.push(env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT ?,?,?,? WHERE ' + gate).bind(row.author_id, creditedPts, 'support_credit', Date.now(), oid));
          }
          stmts.push(env.DB.prepare("UPDATE payments SET status='PAID', provider_ref=?, updated=? WHERE order_id=? AND status IN ('CREATED','PENDING','FAILED','EXPIRED')").bind(ref, Date.now(), oid));
          const rr = await env.DB.batch(stmts);
          const lastR = rr[rr.length - 1];
          if (!lastR.meta || !lastR.meta.changes) {
            const _nw = await env.DB.prepare('SELECT status FROM payments WHERE order_id=?').bind(oid).first();
            if (_nw && _nw.status === 'PAID') return json({ ok: true, already: true });   // سبقه تأكيد متزامن
            return json({ error: 'bad_state', status: _nw ? _nw.status : row.status }, 409);   // الجولة 24: لا نجاح صامت — الطرف الآخر يتنبه ويعيد أو يُنذر
          }
          // دعم الموقع site_support: بلا نقاط — يكفي تسجيل الدفع الناجح
          return json({ ok: true, credited: row.kind === 'topup' ? row.points : 0 });
        }
        // تحديث حالة عملية: فاشلة/منتهية/ملغاة/مستردة (المستردة تخصم النقاط المضافة وتسجلها في الدفتر)
        if (p === '/api/internal/payment/fail' && m === 'POST') {
          const b = await body(req);
          const st = String(b.status || '');
          if (!['FAILED', 'EXPIRED', 'CANCELLED', 'REFUNDED'].includes(st)) return json({ error: 'bad_status' }, 400);
          const oid = typeof b.order_id === 'string' ? b.order_id : '';
          const row = await env.DB.prepare('SELECT * FROM payments WHERE order_id=?').bind(oid).first();
          if (!row) return json({ error: 'not_found' }, 404);
          if (row.status === st) return json({ ok: true, already: true });
          if (st === 'REFUNDED') {
            if (row.status !== 'PAID') return json({ error: 'bad_state', status: row.status }, 409);
            // استرداد ذرّي كامل: الدفتر والخصم يُحسبان من رصيد اللحظة نفسها داخل المعاملة (MIN داخل SQL) فلا فرق بين المسجل والمخصوم تحت التزامن — المراجعة 3 P1-01
            const gateR = "EXISTS(SELECT 1 FROM payments WHERE order_id=? AND status='PAID')";
            const stmts = [];
            if (row.kind === 'topup' && row.points > 0) {
              stmts.push(env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT ?,-MIN((SELECT points FROM users WHERE id=?),?),?,? WHERE ' + gateR).bind(row.user_id, row.user_id, row.points, 'refund', Date.now(), oid));
              stmts.push(env.DB.prepare('UPDATE users SET points=points-MIN(points,?) WHERE id=? AND ' + gateR).bind(row.points, row.user_id, oid));
            }
            stmts.push(env.DB.prepare("UPDATE payments SET status='REFUNDED', updated=? WHERE order_id=? AND status='PAID'").bind(Date.now(), oid));
            const r2 = await env.DB.batch(stmts);
            if (!r2[r2.length - 1].meta || !r2[r2.length - 1].meta.changes) return json({ ok: true, already: true });
            return json({ ok: true, status: 'REFUNDED' });
          }
          // انتقال الحالة بتحديث مشروط: لا يستطيع طلب متأخر الكتابة فوق حالة نهائية
          const ur = await env.DB.prepare("UPDATE payments SET status=?, updated=? WHERE order_id=? AND status IN ('CREATED','PENDING')").bind(st, Date.now(), oid).run();
          if (!(ur.meta && ur.meta.changes > 0)) return json({ error: 'bad_state', status: row.status }, 409);
          return json({ ok: true, status: st });
        }
        // استعلام حالة عملية (للمطابقة الدورية من خدمة الدفع)
        if ((imt = p.match(/^\/api\/internal\/payment\/((?:sp|tp)_[0-9a-f]{32})$/)) && m === 'GET') {
          const row = await env.DB.prepare('SELECT order_id,kind,status,usd_cents,egp,points,provider_ref,updated FROM payments WHERE order_id=?').bind(imt[1]).first();
          if (!row) return json({ error: 'not_found' }, 404);
          return json({ ok: true, payment: row });
        }
        return json({ error: 'not_found' }, 404);
      }
      // المستخدم الحالي
      if (p === '/api/me') return json({ user });
      const ip = ipKey(req.headers.get('cf-connecting-ip') || 'x');
      // حد عام لطلبات GET على الواجهة البرمجية لكل عنوان IP (ضد السحب الآلي المكثف)
      if (m === 'GET' && !/^\/api\/covers\//.test(url.pathname) && !/\/chapters\/\d+$/.test(url.pathname)) { const _g = await bucket(env, 'g:' + ip, 3000, 3600e3); if (!_g.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_g.retry) }); }   // الجولة 15: 3000/ساعة (شبكات CGNAT) مع إعفاء الأغلفة وقراءة الفصول — لها حدودها الخاصة
      // إنشاء حساب جديد
      if (p === '/api/register' && m === 'POST') {
        { const _b = await bucket(env, 'reg:' + ip, 5, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        if (!okName(b.username)) return json({ error: 'bad_username' }, 400);
        if (typeof b.password !== 'string' || b.password.length < 8) return json({ error: 'short_password' }, 400);
        if (b.password.length > 128) return json({ error: 'long_password' }, 400);
        if (env.ADMIN_USER && b.username.toLowerCase() === String(env.ADMIN_USER).toLowerCase()) return json({ error: 'taken' }, 409);
        if (await env.DB.prepare('SELECT 1 x FROM users WHERE lower(username)=lower(?)').bind(b.username).first()) return json({ error: 'taken' }, 409);
        const salt = rnd(16), hash = await pbkdf2(b.password, salt, PBK_ITERS);
        // إنشاء الحساب وقيد الترحيب في معاملة واحدة: لا حساب بلا قيد ولا قيد بلا حساب — المراجعة 3 P2-04
        try { await env.DB.batch([
          env.DB.prepare("INSERT INTO users(username,salt,hash,role,created,iters) VALUES(?,?,?,'user',?,?)").bind(b.username, salt, hash, Date.now(), PBK_ITERS),
          env.DB.prepare("INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT id,100,'welcome',? FROM users WHERE lower(username)=lower(?)").bind(Date.now(), b.username)
        ]); }
        catch (rge) { if (/unique|constraint/i.test(String(rge))) return json({ error: 'taken' }, 409); console.warn('register_failed', String(rge)); return json({ error: 'failed' }, 500); }   // الجولة 17: أعطال D1 العابرة لا تظهر كأن الاسم محجوز
        const r = await env.DB.prepare('SELECT id FROM users WHERE lower(username)=lower(?)').bind(b.username).first();
        const code = await setRecovery(env, r.id);
        return json({ ok: true, code }, 200, await session(env, r.id));
      }
      // استرداد الحساب برمز الاسترداد
      if (p === '/api/recover' && m === 'POST') {
        { const _b = await bucket(env, 'rec:' + ip, 8, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        if (typeof b.username !== 'string' || typeof b.code !== 'string' || typeof b.password !== 'string') return json({ error: 'bad_code' }, 400);
        { const _b = await bucket(env, 'recu:' + b.username.toLowerCase().slice(0, 40) + ':' + ip, 5, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }   // الجولة 15: المفتاح لكل اسم+عنوان
        if (b.password.length < 8) return json({ error: 'short_password' }, 400);
        if (b.password.length > 128) return json({ error: 'long_password' }, 400);
        const u = await env.DB.prepare("SELECT id,rec_salt,rec_hash FROM users WHERE lower(username)=lower(?) AND salt!='x'").bind(b.username).first();
        const c = normCode(b.code);
        if (!u || !u.rec_hash || c.length !== 16) { await pbkdf2(c, '00112233445566778899aabbccddeeff'); return json({ error: 'bad_code' }, 401); }
        if (!(await seq(await pbkdf2(c, u.rec_salt), u.rec_hash))) return json({ error: 'bad_code' }, 401);
        const salt = rnd(16), hash = await pbkdf2(b.password, salt, PBK_ITERS);
        // استهلاك الرمز بتحديث مشروط ببصمته القديمة: طلبان متزامنان لا ينجحان معاً
        // استهلاك الرمز في تحديث كلمة المرور نفسه: لا يبقى صالحاً لو فشل ما بعده — المراجعة 3 P2-03
        const uw = await env.DB.prepare('UPDATE users SET salt=?,hash=?,iters=?,rec_salt=NULL,rec_hash=NULL WHERE id=? AND rec_hash=?').bind(salt, hash, PBK_ITERS, u.id, u.rec_hash).run();
        if (!(uw.meta && uw.meta.changes > 0)) return json({ error: 'bad_code' }, 401);
        await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(u.id).run();
        const nc = await setRecovery(env, u.id);
        return json({ ok: true, code: nc });
      }
      // تسجيل الدخول
      if (p === '/api/login' && m === 'POST') {
        { const _b = await bucket(env, 'login:' + ip, 20, 900e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        { const _b = typeof b.username === 'string' ? await bucket(env, 'loginu:' + b.username.toLowerCase().slice(0, 40) + ':' + ip, 10, 900e3) : { ok: true }; if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }   // الجولة 15: المفتاح لكل اسم+عنوان فلا يُخنق مستخدمو شبكة واحدة
        if (typeof b.username !== 'string' || typeof b.password !== 'string' || b.password.length > 128) return json({ error: 'bad_login' }, 400);
        if (env.ADMIN_USER && env.ADMIN_PASSWORD && b.username === env.ADMIN_USER) {
          const cred = await env.DB.prepare('SELECT salt,hash FROM admin_cred WHERE id=1').first();
          const good = cred ? await seq(await pbkdf2(b.password, cred.salt), cred.hash) : await seq(b.password, String(env.ADMIN_PASSWORD));
          if (!good) { const _la = await bucket(env, 'loginu:' + b.username.toLowerCase().slice(0, 40), 30, 900e3); if (!_la.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_la.retry) }); return json({ error: 'bad_login' }, 401); }   // مراجعة الرقم الثاني 3-12: سقف عالمي لكل اسم لدخول الأدمن مثل مسار المستخدمين
          let a = await env.DB.prepare("SELECT id FROM users WHERE username=?").bind(b.username).first();
          if (!a) { const r = await env.DB.prepare("INSERT INTO users(username,salt,hash,role,pro,created) VALUES(?,?,?,'admin',1,?)").bind(b.username, 'x', 'x', Date.now()).run(); a = { id: r.meta.last_row_id }; }
          else {
            // الجولة 25 (تدقيق r22 H-5): لا تُمنح صفة الأدمن إلا لصف أنشأه مسار الأدمن نفسه (salt='x') أو لصف أدمن قائم — حساب سجّله مستخدم بهذا الاسم لا يُرقّى
            await env.DB.prepare("UPDATE users SET role='admin' WHERE id=? AND (salt='x' OR role='admin')").bind(a.id).run();
            const _ar = await env.DB.prepare('SELECT role FROM users WHERE id=?').bind(a.id).first();
            if (!_ar || _ar.role !== 'admin') return json({ error: 'admin_name_conflict' }, 409);
          }
          return json({ ok: true, role: 'admin' }, 200, await session(env, a.id));
        }
        const u = await env.DB.prepare("SELECT id,salt,hash,role,iters FROM users WHERE lower(username)=lower(?) AND salt!='x'").bind(b.username).first();
        // الجولة 17: سقف اسم المستخدم يُستهلك عند فشل كلمة المرور فقط، فلا يستطيع مهاجم قفل حساب معروف بطلبات رخيصة
        if (!u) { await pbkdf2(b.password, '00112233445566778899aabbccddeeff'); const _lu = await bucket(env, 'loginuu:' + b.username.toLowerCase().slice(0, 40), 30, 900e3); if (!_lu.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_lu.retry) }); return json({ error: 'bad_login' }, 401); }
        const uit = u.iters || 100000;
        if (!(await seq(await pbkdf2(b.password, u.salt, uit), u.hash))) { const _lu = await bucket(env, 'loginuu:' + b.username.toLowerCase().slice(0, 40), 30, 900e3); if (!_lu.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_lu.retry) }); return json({ error: 'bad_login' }, 401); }
        if (uit < PBK_ITERS) { try { const ns2 = rnd(16), nh2 = await pbkdf2(b.password, ns2, PBK_ITERS); await env.DB.prepare('UPDATE users SET salt=?,hash=?,iters=? WHERE id=? AND salt=?').bind(ns2, nh2, PBK_ITERS, u.id, u.salt).run(); } catch (rh) { console.warn('rehash_failed', String(rh)); } }   // رفع التكلفة تدريجيًا عند الدخول الناجح دون تغيير كلمة المرور — الجولة 14
        await refundRetry(env, u);   // إعادة محاولة أي استردادات معلقة من أعطال سابقة
        return json({ ok: true, role: u.role }, 200, await session(env, u.id));
      }
      // تسجيل الخروج
      if (p === '/api/logout' && m === 'POST') {
        const t = cookie(req, 'gw'); if (t) await env.DB.prepare('DELETE FROM sessions WHERE token=?').bind(await sha(t)).run();
        return json({ ok: true }, 200, { 'set-cookie': 'gw=; Path=/; HttpOnly; Secure; Max-Age=0' });
      }
      if (!user && p.startsWith('/api/novels') && m !== 'GET') return json({ error: 'login_required' }, 401);
      // قائمة الروايات المنشورة (مع ترجمة العناوين حسب لغة الواجهة)
      if (p === '/api/novels' && m === 'GET') {
        // ترقيم بمؤشر (created,id) اختياري: ?limit=1..100&after=<created>:<id>. بدون limit يبقى السلوك القديم كما هو — المراجعة 11 P2-05
        const lim = parseInt(url.searchParams.get('limit') || '', 10);
        const pgOn = lim > 0; const pgN = pgOn ? Math.min(100, lim) : 0;
        const am = pgOn ? /^(\d{1,16}):([\w-]{1,60})$/.exec(url.searchParams.get('after') || '') : null;
        const pgW = am ? ' AND (n.created>? OR (n.created=? AND n.id>?))' : '';
        const pgB = [Date.now()].concat(am ? [+am[1], +am[1], am[2]] : []).concat(pgOn ? [pgN] : []);
        const r = await env.DB.prepare("SELECT n.id,n.created,n.title,n.synopsis,n.lang,n.author_name,n.views,n.cover,n.is_test,n.completed,(SELECT COUNT(*) FROM chapters c WHERE c.novel_id=n.id AND (c.publish_at IS NULL OR c.publish_at<=?)) AS chapters,(SELECT group_concat(g.genre,' · ') FROM novel_genres g WHERE g.novel_id=n.id) AS genres,(SELECT CASE WHEN u.role='admin' THEN 1 ELSE 0 END FROM users u WHERE u.id=n.author_id) AS author_admin FROM novels n WHERE n.status='published' AND n.is_test=0" + pgW + " ORDER BY n.created, n.id" + (pgOn ? ' LIMIT ?' : '')).bind(...pgB).all();
        let list = r.results;
        if (LG) {
          const tr = await env.DB.prepare('SELECT novel_id,title,synopsis FROM novel_tr WHERE lang=?').bind(LG).all();
          const mp = {}; for (const t of tr.results) mp[t.novel_id] = t;
          list = list.map(x => mp[x.id] ? { ...x, title: mp[x.id].title || x.title, synopsis: mp[x.id].synopsis || x.synopsis } : x);
        }
        const lastN = r.results[r.results.length - 1];
        return json(pgOn ? { novels: list, next: (r.results.length === pgN && lastN) ? (lastN.created + ':' + lastN.id) : null } : { novels: list });
      }
      let mt;
      // صورة غلاف الرواية
      if ((mt = p.match(/^\/api\/covers\/([\w-]+)$/)) && m === 'GET') {
        const cv = await env.DB.prepare('SELECT c.mime,c.data,n.status,n.author_id FROM covers c JOIN novels n ON n.id=c.novel_id WHERE c.novel_id=?').bind(mt[1]).first();
        if (!cv || (cv.status !== 'published' && !(user && (user.id === cv.author_id)))) return json({ error: 'not_found' }, 404);
        const bin = Uint8Array.from(atob(cv.data), ch => ch.charCodeAt(0));
        return new Response(bin, { headers: { 'content-type': cv.mime, 'cache-control': cv.status === 'published' ? 'public, max-age=3600' : 'private, no-store' } });
      }
      // تفاصيل رواية وفصولها وعلامات القفل والترجمة
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)$/)) && m === 'GET') {
        const n = await env.DB.prepare("SELECT id,title,synopsis,lang,author_name,views,status,author_id,cover,is_test,completed,next_drop,sched_tz FROM novels WHERE id=?").bind(mt[1]).first();
        if (!n || (n.status !== 'published' && !(user && (user.id === n.author_id)))) return json({ error: 'not_found' }, 404);
        const canE0 = !!(user && user.id === n.author_id);   // المجدولة (publish_at مستقبلي) تُخفى عن غير المالك — بأمر المالك 2-12 (16:56)
        // الجولة 28 (بموافقة المالك 3:43 م): ترقيم فصول اختياري — ?chapters_limit=50&chapters_after=N، وبلا المعاملين السلوك القديم (كل الفصول)
        const uq = new URL(req.url).searchParams;
        const cl = Math.min(500, Math.max(0, parseInt(uq.get('chapters_limit') || '0', 10) || 0));
        const ca = Math.max(0, parseInt(uq.get('chapters_after') || '0', 10) || 0);
        const pgLim = cl ? ' LIMIT ' + (cl + 1) : '', pgB = cl ? [ca] : [];
        const c = canE0
          ? await env.DB.prepare("SELECT n,title,locked,points_price,lock_until,publish_at FROM chapters WHERE novel_id=?" + (cl ? ' AND n>?' : '') + " ORDER BY n" + pgLim).bind(mt[1], ...pgB).all()
          : await env.DB.prepare("SELECT n,title,locked,points_price,lock_until FROM chapters WHERE novel_id=? AND (publish_at IS NULL OR publish_at<=?)" + (cl ? ' AND n>?' : '') + " ORDER BY n" + pgLim).bind(mt[1], Date.now(), ...pgB).all();
        let fav = false;
        if (user) fav = !!(await env.DB.prepare('SELECT 1 x FROM favorites WHERE user_id=? AND novel_id=?').bind(user.id, mt[1]).first());
        const can_edit = !!(user && (user.id === n.author_id));
        let nn = n, cc = c.results, chapters_next = null;
        if (cl && cc.length > cl) { chapters_next = cc[cl - 1].n; cc = cc.slice(0, cl); }   // جلبنا واحداً زائداً لنعرف إن كان هناك المزيد
        if (LG && !can_edit) {
          const t = await env.DB.prepare('SELECT title,synopsis FROM novel_tr WHERE novel_id=? AND lang=?').bind(mt[1], LG).first();
          if (t) nn = { ...n, title: t.title || n.title, synopsis: t.synopsis || n.synopsis };
          const ct = await env.DB.prepare('SELECT n,title FROM chapter_tr WHERE novel_id=? AND lang=? AND body IS NOT NULL').bind(mt[1], LG).all();
          const cm = {}; for (const x of ct.results) cm[x.n] = x.title;
          cc = cc.map(x => cm[x.n] ? { ...x, title: cm[x.n] } : x);
        }
        // علامة الفصول التي فتحها هذا المستخدم بالدفع (تُعرض بدون قفل)
        if (user) { const uu = await env.DB.prepare('SELECT n FROM chapter_unlocks WHERE user_id=? AND novel_id=?').bind(user.id, mt[1]).all(); const us = new Set(uu.results.map(x => x.n)); cc = cc.map(x => (x.locked && (us.has(x.n) || can_edit)) ? { ...x, u: 1 } : x); }
        const chapters_total = canE0
          ? (await env.DB.prepare('SELECT COUNT(*) c FROM chapters WHERE novel_id=?').bind(mt[1]).first()).c
          : (await env.DB.prepare('SELECT COUNT(*) c FROM chapters WHERE novel_id=? AND (publish_at IS NULL OR publish_at<=?)').bind(mt[1], Date.now()).first()).c;
        let tr_missing = 0;
        if (LG && LG !== n.lang && !can_edit) { const h = await env.DB.prepare('SELECT COUNT(*) c FROM chapter_tr WHERE novel_id=? AND lang=? AND body IS NOT NULL AND body<>\'\'').bind(mt[1], LG).first(); tr_missing = Math.max(0, chapters_total - (h ? h.c : 0)); }
        const gres = await env.DB.prepare('SELECT genre FROM novel_genres WHERE novel_id=?').bind(mt[1]).all();   // تصنيفات الرواية (حتى 7)
        const auv = n.author_id ? effSub(await env.DB.prepare('SELECT role,pro,pro_tier,pro_until,next_tier,next_until FROM users WHERE id=?').bind(n.author_id).first()) : null;   // لعرض نسبة الدعم الصحيحة (VIP 85/15)
        nn = Object.assign({}, nn, { author_admin: !!(auv && auv.role === 'admin') });   // علم عرض فقط لشارة VIP 10 (بأمر المالك 30-11)
        // التقييمات (1-10): المتوسط والعدد يُحسبان لحظياً، وتقييم المستخدم الحالي إن وجد (بأمر المالك 1-12 14:12)
        const rts = await env.DB.prepare('SELECT AVG(score) a, COUNT(*) c FROM ratings WHERE novel_id=?').bind(mt[1]).first();
        let my_rate = null;
        if (user) { const mr = await env.DB.prepare('SELECT score FROM ratings WHERE user_id=? AND novel_id=?').bind(user.id, mt[1]).first(); my_rate = mr ? mr.score : null; }
        return json({ novel: nn, chapters: cc, chapters_total, chapters_next, fav, can_edit, author_vip: !!(auv && tierRank(auv) >= 4), author_share: Math.round((1 - supportCut(auv)) * 1000) / 10, tr_missing, tr_price: TR_PRICE, tr_lang: LG, genres: gres.results.length ? gres.results.map(x => x.genre) : (n.genre ? [n.genre] : []), rating: { avg: rts && rts.a ? Math.round(rts.a * 10) / 10 : null, count: (rts && rts.c) || 0, my: my_rate } });
      }
      if (p === '/api/imp/translation' && m === 'GET') {
        { const _b = await bucket(env, 'imp:' + ipKey(req.headers.get('cf-connecting-ip') || 'x'), 30, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }   // مراجعة الرقم الثاني 3-12: حد معدل للتصدير مثل الاستيراد
        // تصدير النص العربي الأصلي لرواية IMPERATOR لوكيل الترجمة (قراءة فقط، برمز سر البيئة) — بأمر المالك 1-12 22:55
        const tok = String(req.headers.get('x-imp-token') || '');
        if (!env.IMP_TOKEN || !(await seq(tok, String(env.IMP_TOKEN)))) return json({ error: 'forbidden' }, 403);   // الرمز في سر البيئة IMP_TOKEN فقط (تدوير 2-12)
        const nid = url.searchParams.get('novel_id') || '';
        if (!IMP_NOVELS.includes(nid)) return json({ error: 'bad' }, 400);
        const nv = await env.DB.prepare('SELECT title,synopsis FROM novels WHERE id=?').bind(nid).first();
        if (!nv) return json({ error: 'not_found' }, 404);
        const cs = await env.DB.prepare('SELECT n,title,body FROM chapters WHERE novel_id=? ORDER BY n').bind(nid).all();
        const trn = await env.DB.prepare('SELECT n,lang FROM chapter_tr WHERE novel_id=? AND body IS NOT NULL').bind(nid).all();
        const ntr = await env.DB.prepare('SELECT lang FROM novel_tr WHERE novel_id=?').bind(nid).all();
        return json({ ok: true, novel: nv, chapters: cs.results || [], have_tr: trn.results || [], have_novel_tr: (ntr.results || []).map(r => r.lang) });
      }
      if (p === '/api/imp/translation' && m === 'POST') {
        // استيراد ترجمة فصل كتبها وكيل الموقع بنفسه (بالمعنى): مسموح فقط لرواية IMPERATOR، ومحمي برمز سر البيئة IMP_TOKEN
        { const _b = await bucket(env, 'imp:' + ipKey(req.headers.get('cf-connecting-ip') || 'x'), 30, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }   // الجولة 15 P3: حد معدل حتى مع الرمز
        const tok = String(req.headers.get('x-imp-token') || '');
        if (!env.IMP_TOKEN || !(await seq(tok, String(env.IMP_TOKEN)))) return json({ error: 'forbidden' }, 403);   // الرمز في سر البيئة IMP_TOKEN فقط (تدوير 2-12)
        const b = await body(req);
        const nid = String(b.novel_id || ''), num = +b.n, lg = String(b.lang || '');
        if (!IMP_NOVELS.includes(nid) || !TR_LANGS[lg] || lg === 'ar') return json({ error: 'bad' }, 400);
        // نطاق «meta»: استيراد عنوان الرواية ونبذتها المترجمين إلى novel_tr (بأمر المالك 1-12 22:55)
        if (b.scope === 'meta') {
          const mt2 = String(b.title || '').trim(), ms = String(b.synopsis || '').trim();
          if (!mt2 || !ms || ms.length > 20000) return json({ error: 'bad_body' }, 400);
          const exm = await env.DB.prepare('SELECT 1 x FROM novel_tr WHERE novel_id=? AND lang=?').bind(nid, lg).first();
          if (exm && !b.replace) return json({ error: 'exists' }, 409);
          await env.DB.prepare('INSERT OR REPLACE INTO novel_tr(novel_id,lang,title,synopsis) VALUES(?,?,?,?)').bind(nid, lg, mt2, ms).run();
          return json({ ok: true, scope: 'meta', replaced: !!exm });
        }
        if (!(num > 0)) return json({ error: 'bad' }, 400);
        const ch = await env.DB.prepare('SELECT 1 x FROM chapters WHERE novel_id=? AND n=?').bind(nid, num).first();
        if (!ch) return json({ error: 'not_found' }, 404);
        const tt = String(b.title || ''), bb = String(b.body || '');
        if (!bb.trim() || bb.length > 60000) return json({ error: 'bad_body' }, 400);
        await env.DB.prepare('CREATE TABLE IF NOT EXISTS chapter_tr_meta(novel_id TEXT NOT NULL, n INTEGER NOT NULL, lang TEXT NOT NULL, engine TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(novel_id,n,lang))').run();
        const ex = await env.DB.prepare('SELECT 1 x FROM chapter_tr WHERE novel_id=? AND n=? AND lang=?').bind(nid, num, lg).first();
        if (ex && !b.replace) return json({ error: 'exists' }, 409);
        await env.DB.prepare('INSERT OR REPLACE INTO chapter_tr(novel_id,n,lang,title,body) VALUES(?,?,?,?,?)').bind(nid, num, lg, tt, bb).run();
        await env.DB.prepare('INSERT OR REPLACE INTO chapter_tr_meta(novel_id,n,lang,engine,ts) VALUES(?,?,?,?,?)').bind(nid, num, lg, 'agent-by-meaning', Date.now()).run();
        return json({ ok: true, replaced: !!ex, engine: 'agent-by-meaning' });
      }
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/chapters\/(\d+)\/translate$/)) && m === 'POST') {
        // ترجمة فصل بالذكاء الاصطناعي (5 نقاط للفصل، الأدمن مجاناً)
        const b = await body(req);
        return await trHandle(req, env, user, mt[1], +mt[2], String(b.lang || ''));
      }
      // قراءة فصل: يمنع المقفول إلا للمالك أو من دفع ثمنه، ويعرض الترجمة إن وُجدت
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/chapters\/(\d+)$/)) && m === 'GET') {
        const n = await env.DB.prepare("SELECT status,author_id,lang FROM novels WHERE id=?").bind(mt[1]).first();
        if (!n) return json({ error: 'not_found' }, 404);
        // الجولة 27: حد 60 قراءة فصل في الساعة لكل زائر (بأمر المالك 3-12) ضد السحب الآلي — المالك والأدمن خارج الحد
        if (!(user && (user.role === 'admin' || user.id === n.author_id))) { const _rk = user ? 'u' + user.id : ip; const _rd = await slideLimit(env, _rk, 60, 3600e3); if (!_rd.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_rd.retry) }); }
        const num = +mt[2];
        if (n.status !== 'published' && !(user && (user.id === n.author_id))) return json({ error: 'not_found' }, 404);
        
        const c = await env.DB.prepare('SELECT n,title,body,locked,lock_until,publish_at FROM chapters WHERE novel_id=? AND n=?').bind(mt[1], num).first();
        if (!c) return json({ error: 'not_found' }, 404);
        if (c.publish_at && c.publish_at > Date.now() && !(user && user.id === n.author_id)) return json({ error: 'not_found' }, 404);   // الفصل المجدول غير موجود للقراء بعد — بأمر المالك 2-12 (16:56)
        delete c.publish_at;
        if (c.lock_until && c.lock_until > Date.now() && !(user && user.id === n.author_id)) {   // القفل المؤقت (بأمر المالك 30-11 15:14): لا يقرأه أحد غير المالك حتى موعد الفتح، حتى من دفع ثمن الفصل سابقاً، ويفتح تلقائياً بعده
          return json({ error: 'time_locked', until: c.lock_until }, 403);
        }
        if (c.locked && !(user && user.id === n.author_id)) {   // المالك فقط يقرأ مجاناً، حتى الأدمن يدفع
          const pr = await env.DB.prepare('SELECT points_price FROM chapters WHERE novel_id=? AND n=?').bind(mt[1], num).first();
          const un = user ? await env.DB.prepare('SELECT 1 x FROM chapter_unlocks WHERE user_id=? AND novel_id=? AND n=?').bind(user.id, mt[1], num).first() : null;
          if (!un) return json({ error: 'locked', price: pr ? pr.points_price : 0 }, 403);
        }
        delete c.locked; delete c.lock_until;
        let translated = false;
        if (LG && !(user && user.id === n.author_id)) { try { const rb2 = await env.DB.batch([env.DB.prepare('UPDATE tr_paid SET read=1 WHERE novel_id=? AND n=? AND lang=? AND read=0').bind(mt[1], num, LG), env.DB.prepare('SELECT title,body FROM chapter_tr WHERE novel_id=? AND n=? AND lang=?').bind(mt[1], num, LG)]); const t = rb2[1].results && rb2[1].results[0]; if (t && t.body) { c.title = t.title || c.title; c.body = t.body; translated = true; } } catch {} }   /* علامة «قُرئت» وجلب النص في معاملة ذرية واحدة: حذف الرواية المتزامن إما يسبقهما معًا (فلا علامة قراءة بلا محتوى، ويسترد المستخدم) أو يليهما (فالمحتوى سُلّم فعلًا ولا استرداد) — الجولة 14 (تكملة المراجعة 12 P2-08) */
        if (num === 1 && n.status === 'published' && user && user.id !== n.author_id && realBrowser(req)) {
          // لا تُحسب المشاهدة هنا، بل لاحقاً في /viewed بعد تفاعل حقيقي في الصفحة
          const pk = await sha('p:' + mt[1] + ':u' + user.id + ':' + new Date().toISOString().slice(0, 10));
          await env.DB.prepare('INSERT OR IGNORE INTO view_pend(k,ts) VALUES(?,?)').bind(pk, Date.now()).run();
        }
        // تقدّم القراءة: يُحفظ أبعد فصل وصله القارئ فقط ولا يتراجع عند فتح فصل أقدم
        if (user) await env.DB.prepare('INSERT INTO progress(user_id,novel_id,n) VALUES(?,?,?) ON CONFLICT(user_id,novel_id) DO UPDATE SET n=MAX(progress.n,excluded.n)').bind(user.id, mt[1], num).run();
        const total = (user && user.id === n.author_id)
          ? (await env.DB.prepare('SELECT COUNT(*) c FROM chapters WHERE novel_id=?').bind(mt[1]).first()).c
          : (await env.DB.prepare('SELECT COUNT(*) c FROM chapters WHERE novel_id=? AND (publish_at IS NULL OR publish_at<=?)').bind(mt[1], Date.now()).first()).c;
        return json({ chapter: c, total, lang: n.lang, translated, tr_lang: LG });
      }
      // إضافة/إزالة رواية من المفضلة
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/fav$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        { const _nv = await env.DB.prepare("SELECT 1 x FROM novels WHERE id=? AND status='published'").bind(mt[1]).first(); if (!_nv) return json({ error: 'not_found' }, 404); }   // الجولة 15 P3: لا مفضلة لرواية غير موجودة
        const ex = await env.DB.prepare('SELECT 1 x FROM favorites WHERE user_id=? AND novel_id=?').bind(user.id, mt[1]).first();
        if (ex) await env.DB.prepare('DELETE FROM favorites WHERE user_id=? AND novel_id=?').bind(user.id, mt[1]).run();
        else await env.DB.prepare('INSERT INTO favorites(user_id,novel_id) VALUES(?,?)').bind(user.id, mt[1]).run();
        return json({ fav: !ex });
      }
      // لوحة المستخدم: رواياته وإحصاءاته
      if (p === '/api/dashboard') {
        if (!user) return json({ error: 'login_required' }, 401);
        const fav = await env.DB.prepare('SELECT n.id,n.title,n.author_name,n.cover,n.is_test,(SELECT COUNT(*) FROM chapters c WHERE c.novel_id=n.id) chapters,(SELECT CASE WHEN u.role=\'admin\' THEN 1 ELSE 0 END FROM users u WHERE u.id=n.author_id) AS author_admin FROM favorites f JOIN novels n ON n.id=f.novel_id WHERE f.user_id=? AND n.status=\'published\'').bind(user.id).all();
        const prog = await env.DB.prepare('SELECT n.id,n.title,n.author_name,n.cover,n.is_test,p.n,(SELECT COUNT(*) FROM chapters c WHERE c.novel_id=n.id) chapters,(SELECT CASE WHEN u.role=\'admin\' THEN 1 ELSE 0 END FROM users u WHERE u.id=n.author_id) AS author_admin FROM progress p JOIN novels n ON n.id=p.novel_id WHERE p.user_id=? AND n.status=\'published\'').bind(user.id).all();
        const mine = await env.DB.prepare('SELECT id,title,author_name,cover,is_test,status,views,(SELECT COUNT(*) FROM chapters c WHERE c.novel_id=novels.id) chapters FROM novels WHERE author_id=?').bind(user.id).all();
        const full = await env.DB.prepare('SELECT created FROM users WHERE id=?').bind(user.id).first();
        user.created = full ? full.created : null;
        return json({ user, favorites: fav.results, progress: prog.results, novels: mine.results });
      }
      // احتساب مشاهدة حقيقية بعد فحوص الحماية (حساب عمره 24 ساعة، تفاعل، حدود معدل)
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/viewed$/)) && m === 'POST') {
        if (!user) return json({ counted: false, reason: 'login' });
        if (!realBrowser(req)) return json({ counted: false, reason: 'client' });
        const nv = await env.DB.prepare("SELECT id,author_id,status FROM novels WHERE id=?").bind(mt[1]).first();
        if (!nv || nv.status !== 'published' || !nv.author_id || nv.author_id === user.id) return json({ counted: false, reason: 'n/a' });
        const row = await env.DB.prepare('SELECT created FROM users WHERE id=?').bind(user.id).first();
        if (!row || Date.now() - row.created < MIN_ACCOUNT_AGE) return json({ counted: false, reason: 'account_age' });
        const _bv = await bucket(env, 'vw:' + user.id, 20, 3600e3); const _bi = _bv.ok ? await bucket(env, 'vi:' + ip, 40, 3600e3) : { ok: false }; if (!_bv.ok || !_bi.ok) return json({ counted: false, reason: 'rate' });
        const day = new Date().toISOString().slice(0, 10);
        const pk = await sha('p:' + mt[1] + ':u' + user.id + ':' + day);
        const pend = await env.DB.prepare('SELECT ts FROM view_pend WHERE k=?').bind(pk).first();
        if (!pend || Date.now() - pend.ts < 8000 || Date.now() - pend.ts > 3600e3) return json({ counted: false, reason: 'too_fast' });
        await env.DB.prepare('DELETE FROM view_pend WHERE k=?').bind(pk).run();
        const vk = await sha('v:' + mt[1] + ':u' + user.id + ':' + day);
        const ins = await env.DB.prepare('INSERT OR IGNORE INTO view_log(k,day) VALUES(?,?)').bind(vk, day).run();
        if (!(ins.meta && ins.meta.changes > 0)) return json({ counted: false, reason: 'dup' });
        const up = await env.DB.prepare('UPDATE novels SET views=views+1 WHERE id=? RETURNING views,author_id').bind(mt[1]).first();
        if (up && up.author_id && up.views % 100 === 0) await env.DB.batch([env.DB.prepare('UPDATE users SET points=points+1 WHERE id=?').bind(up.author_id), env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) VALUES(?,?,?,?)').bind(up.author_id, 1, 'view_reward', Date.now())]);
        await env.DB.prepare('INSERT INTO novel_views_day(novel_id,day,n) VALUES(?,?,1) ON CONFLICT(novel_id,day) DO UPDATE SET n=n+1').bind(mt[1], day).run();   // سلسلة المشاهدات اليومية للوحة المتابعة (30-11)
        await env.DB.prepare('DELETE FROM view_log WHERE day<?').bind(new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10)).run();
        await env.DB.prepare('DELETE FROM view_pend WHERE ts<?').bind(Date.now() - 864e5).run();
        return json({ counted: true });
      }
      // دعم الكاتب بنقاط: حصة الموقع 30% (تُقرَّب لأعلى) والباقي للمالك
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/support$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        { const _b = await bucket(env, 'sp:' + user.id, 20, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const amt = Number(b.amount);
        if (!Number.isSafeInteger(amt) || amt < 2) return json({ error: 'bad_amount' }, 400);   // لا حد أقصى للدعم غير رصيد المرسل
        const nv = await env.DB.prepare("SELECT id,title,author_id,status FROM novels WHERE id=?").bind(mt[1]).first();
        if (!nv || nv.status !== 'published' || !nv.author_id) return json({ error: 'not_found' }, 404);
        if (nv.author_id === user.id) return json({ error: 'own_novel' }, 400);
        if (user.role !== 'admin' && Date.now() - (user.created || 0) < MIN_ACCOUNT_AGE) return json({ error: 'too_new' }, 403);   // الجولة 15 P1: لا دعم من حساب أحدث من 24 ساعة (حماية من تفريغ مكافآت الترحيب) — الجولة 26: الأدمن مستثنى (حسابه يُنشأ عند أول دخول فيُحجب 24 ساعة بلا داعٍ)
        { const _pd = await env.DB.prepare("SELECT COALESCE(SUM(amount),0) s FROM transfers WHERE from_id=? AND to_id=? AND kind='support' AND ts>=?").bind(user.id, nv.author_id, Date.now() - 864e5).first(); if ((_pd ? _pd.s : 0) + amt > 5000) return json({ error: 'pair_cap' }, 429); }   // الجولة 15 P1: سقف 5000 نقطة يومياً لكل زوج مرسل/كاتب
        // منع تكرار طلب الدعم بنفس المفتاح — المراجعة 3 P1-04
        if (!(b && typeof b.req_key === 'string' && /^[\w-]{8,64}$/.test(b.req_key))) return json({ error: 'key_required' }, 400);   // المفتاح إلزامي في المسارات المالية — المراجعة 7 P2
        { const iw = await idemWrap(env, b, user.id, 'support', mt[1]+'|'+String(b.amount||'')); if (iw.conflict) return json({ error: 'idempotency_conflict' }, 409); if (iw.hit === 'PENDING') return json({ error: 'in_progress' }, 409); if (iw.hit) return json({ ...iw.hit, dedup: true }); var iks = iw.k, iwo = iw.o; }
        // الجولة 24: نمط LEDG — قيد خصم الداعم في الدفتر أولاً هو المحكِّم (حارس الرصيد + سقف الزوج + مفتاح idem في عبارة واحدة)، وكل قيد بعده مشروط بوجوده بمرجع فريد، وحصة الكاتب تُحسب داخل SQL من الكسر الحالي بلا قراءة مسبقة ولا حلقة إعادة (إصلاح P0 مراجعة r23: حارس الكسر كان يكسر القيود بصمت وكل إعادة كانت تمنح الكاتب مجدداً بلا خصم)
        const nowS = Date.now();
        const au = effSub(await env.DB.prepare('SELECT role,pro,pro_tier,pro_until,next_tier,next_until,frac FROM users WHERE id=?').bind(nv.author_id).first());
        const cut = supportCut(au);   // حصة الموقع 30% لغير VIP، ولكُتّاب VIP حسب باقتهم من 20% حتى 0% (بأمر المالك 1-12)
        const RATIO = 1 - cut;
        const outS = { ok: true, spent: user.role === 'admin' ? 0 : amt, credited: splitShare(amt, cut, au && au.frac).credited };   // credited لعرض الرد فقط — القيد الفعلي يُحسب داخل SQL والدفتر هو المرجع
        const CAPX = " AND (SELECT COALESCE(SUM(amount),0) FROM transfers WHERE from_id=? AND to_id=? AND kind='support' AND ts>=?) + ? <= 5000";   // سقف 5000 نقطة يومياً لكل زوج مرسل/كاتب داخل المعاملة (الجولة 15 P1)
        const gC = [user.id, nv.author_id, nowS - 864e5, amt];
        const refS = 'sp' + rnd(14);
        try {
          if (user.role === 'admin') {
            // الأدمن لا يُخصم منه: محكِّمه قيد حصة الكاتب بمرجع فريد (+ حارس idem)، وكل قيد بعده مشروط بوجوده
            const LEDA = "EXISTS(SELECT 1 FROM points_ledger WHERE user_id=? AND kind='support_credit' AND ref=? AND ts=?)";
            const gA = [nv.author_id, refS, nowS];
            const sa = [
              env.DB.prepare("INSERT INTO points_ledger(user_id,delta,kind,ts,ref) SELECT u.id, CAST(?*?+u.frac+1e-9 AS INTEGER), 'support_credit', ?, ? FROM users u WHERE u.id=?" + (iks ? ' AND EXISTS(SELECT 1 FROM idem WHERE k=? AND owner=?)' : '')).bind(amt, RATIO, nowS, refS, nv.author_id, ...(iks ? [iks, iwo] : [])),
              env.DB.prepare("INSERT INTO transfers(from_id,to_id,amount,ts,kind,credited,novel_id) SELECT ?,?,?,?, 'support', CAST(?*?+u.frac+1e-9 AS INTEGER), ? FROM users u WHERE u.id=? AND " + LEDA).bind(user.id, nv.author_id, amt, nowS, amt, RATIO, nv.id, nv.author_id, ...gA),
              env.DB.prepare('UPDATE users SET points=points+CAST(?*?+frac+1e-9 AS INTEGER), frac=(?*?+frac)-CAST(?*?+frac+1e-9 AS INTEGER) WHERE id=? AND ' + LEDA).bind(amt, RATIO, amt, RATIO, amt, RATIO, nv.author_id, ...gA)
            ];
            if (iks) sa.push(env.DB.prepare('UPDATE idem SET result=? WHERE k=? AND owner=? AND ' + LEDA).bind(JSON.stringify(outS), iks, iwo, ...gA));
            const ra = await env.DB.batch(sa);
            if (!(ra[0].meta && ra[0].meta.changes > 0)) { await idemFail(env, iks, iwo); return json({ error: 'state_changed' }, 409); }
            return json(outS);
          }
          const LEDG = "EXISTS(SELECT 1 FROM points_ledger WHERE user_id=? AND kind='support' AND ref=? AND ts=?)";
          const gL = [user.id, refS, nowS];
          const GS = 'EXISTS(SELECT 1 FROM users WHERE id=? AND points>=?)' + CAPX + (iks ? ' AND EXISTS(SELECT 1 FROM idem WHERE k=? AND owner=?)' : '');
          const gS = [user.id, amt, ...gC, ...(iks ? [iks, iwo] : [])];
          const sb = [
            env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts,ref) SELECT ?,?,?,?,? WHERE ' + GS).bind(user.id, -amt, 'support', nowS, refS, ...gS),
            env.DB.prepare('UPDATE users SET points=points-? WHERE id=? AND points>=?' + CAPX + ' AND ' + LEDG).bind(amt, user.id, amt, ...gC, ...gL),
            env.DB.prepare("INSERT INTO points_ledger(user_id,delta,kind,ts,ref) SELECT u.id, CAST(?*?+u.frac+1e-9 AS INTEGER), 'support_credit', ?, ? FROM users u WHERE u.id=? AND " + LEDG).bind(amt, RATIO, nowS, refS + 'a', nv.author_id, ...gL),
            env.DB.prepare("INSERT INTO transfers(from_id,to_id,amount,ts,kind,credited,novel_id) SELECT ?,?,?,?, 'support', CAST(?*?+u.frac+1e-9 AS INTEGER), ? FROM users u WHERE u.id=? AND " + LEDG).bind(user.id, nv.author_id, amt, nowS, amt, RATIO, nv.id, nv.author_id, ...gL),
            env.DB.prepare('UPDATE users SET points=points+CAST(?*?+frac+1e-9 AS INTEGER), frac=(?*?+frac)-CAST(?*?+frac+1e-9 AS INTEGER) WHERE id=? AND ' + LEDG).bind(amt, RATIO, amt, RATIO, amt, RATIO, nv.author_id, ...gL)
          ];
          if (iks) sb.push(env.DB.prepare('UPDATE idem SET result=? WHERE k=? AND owner=? AND ' + LEDG).bind(JSON.stringify(outS), iks, iwo, ...gL));
          const rs = await env.DB.batch(sb);
          if (!(rs[0].meta && rs[0].meta.changes > 0)) {   // المحكِّم رفض: لم يُطبق أي قيد — ميّز السبب للرد
            const _pc = await env.DB.prepare("SELECT COALESCE(SUM(amount),0) s FROM transfers WHERE from_id=? AND to_id=? AND kind='support' AND ts>=?").bind(user.id, nv.author_id, nowS - 864e5).first();
            await idemFail(env, iks, iwo);
            if ((_pc ? _pc.s : 0) + amt > 5000) return json({ error: 'pair_cap' }, 429);
            return json({ error: 'insufficient_points' }, 402);
          }
        } catch (e) { await idemFail(env, iks, iwo); return json({ error: 'failed' }, 500); }
        return json(outS);
      }
      // تحويل نقاط بين الحسابات (للأدمن أو Pro) بحد وحيد هو رصيد المرسل
      if (p === '/api/transfer' && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        const isAdm = user.role === 'admin';
        if (!isAdm && tierRank(user) < 1) return json({ error: 'pro_only' }, 403);
        { const _b = await bucket(env, 'tr:' + user.id, 30, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const amt = Number(b.amount);
        if (!Number.isSafeInteger(amt) || amt < 1) return json({ error: 'bad_amount' }, 400);   // لا حد أقصى للتحويل غير رصيد المرسل (عدد صحيح فقط)
        const toName = String(b.to || '').trim();
        const rcp = toName ? await env.DB.prepare('SELECT id,username FROM users WHERE lower(username)=lower(?)').bind(toName).first() : null;
        if (!rcp) return json({ error: 'no_user' }, 404);
        if (rcp.id === user.id) return json({ error: 'self' }, 400);
        // منع تكرار طلب التحويل بنفس المفتاح — المراجعة 3 P1-04
        if (!(b && typeof b.req_key === 'string' && /^[\w-]{8,64}$/.test(b.req_key))) return json({ error: 'key_required' }, 400);
        { const iw = await idemWrap(env, b, user.id, 'transfer', String(b.to||'')+'|'+String(b.amount||'')); if (iw.conflict) return json({ error: 'idempotency_conflict' }, 409); if (iw.hit === 'PENDING') return json({ error: 'in_progress' }, 409); if (iw.hit) return json({ ...iw.hit, dedup: true }); var ikt = iw.k, iwo = iw.o; }
        // معاملة واحدة مشروطة برصيد المرسل وملكية الطلب للمفتاح، الخصم آخراً — المراجعة 5 P1-04
        const G3 = (!isAdm ? 'EXISTS(SELECT 1 FROM users WHERE id=? AND points>=?)' : '1=1') + (ikt ? ' AND EXISTS(SELECT 1 FROM idem WHERE k=? AND owner=?)' : '');
        const gC = [...(!isAdm ? [user.id, amt] : []), ...(ikt ? [ikt, iwo] : [])];
        const outT = { ok: true, to: rcp.username, amount: amt };
        try {
          const tb = [
            env.DB.prepare('UPDATE users SET points=points+? WHERE id=? AND ' + G3).bind(amt, rcp.id, ...gC),
            env.DB.prepare('INSERT INTO transfers(from_id,to_id,amount,ts,kind,credited) SELECT ?,?,?,?,?,? WHERE ' + G3).bind(user.id, rcp.id, amt, Date.now(), 'transfer', amt, ...gC),
            env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT ?,?,?,? WHERE ' + G3).bind(rcp.id, amt, 'transfer_in', Date.now(), ...gC)
          ];
          if (!isAdm) {
            tb.push(env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT ?,?,?,? WHERE ' + G3).bind(user.id, -amt, 'transfer_out', Date.now(), ...gC));
            tb.push(env.DB.prepare('UPDATE users SET points=points-? WHERE id=? AND points>=?' + (ikt ? ' AND EXISTS(SELECT 1 FROM idem WHERE k=? AND owner=?)' : '')).bind(amt, user.id, amt, ...(ikt ? [ikt, iwo] : [])));
          }
          // نتيجة المفتاح أولاً داخل المعاملة وبنفس الحارس — المراجعة 5 P1-04
          if (ikt) tb.unshift(env.DB.prepare('UPDATE idem SET result=? WHERE k=? AND owner=? AND ' + G3).bind(JSON.stringify(outT), ikt, iwo, ...gC));
          const dT = tb.length - 1;
          const rt = await env.DB.batch(tb);
          if (!isAdm && !(rt[dT].meta && rt[dT].meta.changes > 0)) { await idemFail(env, ikt, iwo); return json({ error: 'insufficient_points' }, 402); }
        } catch (e) { await idemFail(env, ikt, iwo); return json({ error: 'failed' }, 500); }
        return json(outT);
      }
      // لوحة المتابعة: مؤشرات آخر 24 ساعة/7/28 يومًا من بيانات حقيقية فقط مع مقارنة بالفترة السابقة + قسم للأدمن (بأمر المالك 30-11 15:55)
      if (p === '/api/my/stats' && m === 'GET') {
        if (!user) return json({ error: 'login_required' }, 401);
        const days = Math.min(28, Math.max(1, parseInt(url.searchParams.get('p') || '1', 10) || 1));
        const now = Date.now(), cut = now - days * 864e5, prevCut = cut - days * 864e5;
        const ds = t => new Date(t).toISOString().slice(0, 10);
        const mine = await env.DB.prepare('SELECT id,views FROM novels WHERE author_id=?').bind(user.id).all();
        const ids = (mine.results || []).map(r => r.id);
        const totViews = (mine.results || []).reduce((a, r) => a + (r.views || 0), 0);
        const ph = ids.length ? ids.map(() => '?').join(',') : "''";
        const one = async (sql, ...a) => { const r = await env.DB.prepare(sql).bind(...a).first(); return r && r.c ? r.c : 0; };
        // المشاهدات حسب الفترة: عدّاد novel_views_day يغطي كل الأيام (يُحدَّث مع كل مشاهدة محسوبة) — الجولة 15 P1: استعلام واحد بدل إعادة اشتقاق بصمات view_log لكل رواية×مستخدم×يوم (كان O(روايات×مستخدمين) عملية SHA لكل طلب)
        const VD = {};
        if (ids.length) {
          const r1 = await env.DB.prepare('SELECT day,SUM(n) n FROM novel_views_day WHERE novel_id IN (' + ph + ') GROUP BY day').bind(...ids).all();
          (r1.results || []).forEach(r => { VD[r.day] = (VD[r.day] || 0) + r.n; });
        }
        const viewsW = (a, b) => { let v = 0; const t0 = Date.parse(ds(a) + 'T00:00:00Z'), t1 = Date.parse(ds(b - 1) + 'T00:00:00Z'); for (let t = t0; t <= t1; t += 864e5) { const d = ds(t); if (VD[d]) v += VD[d]; } return v; };  // النافذة تشمل كل الأيام التي تلمسها (دقة يومية)
        const supW = (a, b) => one("SELECT COALESCE(SUM(credited),0) c FROM transfers WHERE to_id=? AND kind='support' AND ts>=? AND ts<?", user.id, a, b);
        const topW = (a, b) => one("SELECT COALESCE(SUM(points),0) c FROM topup_requests WHERE user_id=? AND status='confirmed' AND ts>=? AND ts<?", user.id, a, b);
        const spendW = (a, b) => one('SELECT COALESCE(-SUM(delta),0) c FROM points_ledger WHERE user_id=? AND delta<0 AND ts>=? AND ts<?', user.id, a, b);   // الجولة 15: الدفتر وحده مصدر الإنفاق — كل مسار يكتب قيداً سالباً واحداً (الفتح والدعم والباقات كانت تُحسب مرتين وثلاثاً)
        const unlW = (a, b) => one('SELECT COUNT(*) c FROM chapter_unlocks WHERE user_id=? AND ts>=? AND ts<?', user.id, a, b);
        const win = async a => ({ views: await viewsW(a, a + days * 864e5), support: await supW(a, a + days * 864e5), topup: await topW(a, a + days * 864e5), spend: await spendW(a, a + days * 864e5), unlocks: await unlW(a, a + days * 864e5) });
        const cur = await win(cut), prev = await win(prevCut);
        const srs = { results: (() => { const o = []; for (let i = 13; i >= 0; i--) { const d = ds(now - i * 864e5); o.push({ day: d, n: VD[d] || 0 }); } return o; })() };
        let admin = null;
        if (user.role === 'admin') admin = {
          visits: await one('SELECT COALESCE(SUM(n),0) c FROM visits WHERE day>=?', ds(cut)),
          visits_prev: await one('SELECT COALESCE(SUM(n),0) c FROM visits WHERE day>=? AND day<?', ds(prevCut), ds(cut)),
          users_new: await one('SELECT COUNT(*) c FROM users WHERE created>=?', cut),
          support_all: await one("SELECT COALESCE(SUM(amount),0) c FROM transfers WHERE kind='support' AND ts>=?", cut),
          topup_pending: await one("SELECT COUNT(*) c FROM topup_requests WHERE status='pending'", ),
          topup_pending_points: await one("SELECT COALESCE(SUM(points),0) c FROM topup_requests WHERE status='pending'")
        };
        return json({ ok: true, period: days, balance: user.points, total_views: totViews, cur, prev, series: srs.results || [], admin });
      }
      // سجل التحويلات والدعم وفتح الفصول للمستخدم
      if (p === '/api/transfers' && m === 'GET') {
        if (!user) return json({ error: 'login_required' }, 401);
        const r = await env.DB.prepare('SELECT t.id,t.amount,t.credited,t.kind,t.ts,t.from_id,t.to_id,f.username AS from_name,u.username AS to_name,n.title AS ntitle FROM transfers t JOIN users f ON f.id=t.from_id JOIN users u ON u.id=t.to_id LEFT JOIN novels n ON n.id=t.novel_id WHERE t.from_id=? OR t.to_id=? ORDER BY t.id DESC LIMIT 50').bind(user.id, user.id).all();
        // بندا «إجمالي التحويلات (الدعم)» و«الدعم المتلقي» للأدمن فقط: عمليات دعم الموقع الحقيقية بالدولار، والتجريبية (test=1) مستبعدة — بأمر المالك 1-12
        let support = null;
        if (user.role === 'admin') {
          const tt = await env.DB.prepare("SELECT COUNT(*) c, COALESCE(SUM(usd_cents),0) s FROM payments WHERE kind='site_support' AND test=0").first();
          const pr = await env.DB.prepare("SELECT COUNT(*) c, COALESCE(SUM(usd_cents),0) s FROM payments WHERE kind='site_support' AND test=0 AND status='PAID'").first();
          support = { count: tt.c || 0, total_cents: tt.s || 0, received_count: pr.c || 0, received_cents: pr.s || 0 };
        }
        return json({ transfers: r.results.map(x => ({ id: x.id, kind: x.kind || 'transfer', amount: x.amount, credited: x.credited == null ? x.amount : x.credited, ts: x.ts, dir: x.from_id === user.id ? 'out' : 'in', other: x.from_id === user.id ? x.to_name : x.from_name, novel: x.ntitle || null })), support });
      }
      // صفحة الباقات: حالة المستخدم الحالية والأسعار (بأمر المالك 30-11)
      if (p === '/api/pro' && m === 'GET') {
        // الزائر يرى الباقات والأسعار بدون تسجيل دخول (مراجعة 2-12) — التفعيل يبقى للمسجلين فقط
        if (!user) return json({ tiers: TIER_ORDER.map(t => ({ id: t, price: TIERS[t], cut: VIP_CUT[t] ?? null, free_unlock: VIP_UNLOCK[t] ?? 0 })), guest: true });
        const now = Date.now();
        const active = !!(user.pro_until > now && user.pro_tier);
        const last = await env.DB.prepare('SELECT tier,until FROM pro_activations WHERE user_id=? ORDER BY id DESC LIMIT 1').bind(user.id).first();
        return json({
          tiers: TIER_ORDER.map(t => ({ id: t, price: TIERS[t], cut: VIP_CUT[t] ?? null, free_unlock: VIP_UNLOCK[t] ?? 0 })),
          tier: active ? normTier(user.pro_tier) : null,
          until: active ? user.pro_until : null,
          legacy_pro: !!user.pro,
          last_until: !active && last ? last.until : null,
          queued: (user.next_tier && user.next_until > now) ? { tier: normTier(user.next_tier), starts: active ? user.pro_until : now, until: user.next_until } : null,   // باقة مؤجلة تبدأ بعد الحالية (قرار المالك «ب»)
          points: user.unlimited ? null : user.points,
          rank: tierRank(user)
        });
      }
      // تفعيل/تمديد/تبديل باقة بالنقاط: خصم ذري، والانتهاء = أبعد من (الآن / الانتهاء الحالي) + 30 يوماً
      if (p === '/api/pro/activate' && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        if (user.role === 'admin') return json({ error: 'admin_free' }, 400);
        { const _b = await bucket(env, 'pro:' + user.id, 10, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const tier = String(b.tier || '');
        if (!TIERS[tier]) return json({ error: 'bad_tier' }, 400);
        const price = TIERS[tier];
        // منع تكرار طلب التفعيل بنفس المفتاح — المراجعة 3 P1-04
        if (!(b && typeof b.req_key === 'string' && /^[\w-]{8,64}$/.test(b.req_key))) return json({ error: 'key_required' }, 400);
        { const iw = await idemWrap(env, b, user.id, 'pro', String(b.tier||'')); if (iw.conflict) return json({ error: 'idempotency_conflict' }, 409); if (iw.hit === 'PENDING') return json({ error: 'in_progress' }, 409); if (iw.hit) return json({ ...iw.hit, dedup: true }); var ikw = iw.k, iwo = iw.o; }   // الانتهاء يُقرأ حياً عند التكرار لأنه يُحسب داخل المعاملة — المراجعة 6
        const now = Date.now();
        // تاريخ الانتهاء يُحسب داخل قيد التحديث نفسه: تفعيلان متزامنان يتراكبان صحيحاً (شهر + شهر) — المراجعة 6 P1
        // قرار المالك 2-12 «ب»: شراء باقة أقل أثناء باقة فعّالة يؤجلها لتبدأ بعد انتهاء الحالية (وتراكم خلف مؤجلة سابقة)؛ الترقية والتجديد فوريان
        const curRank = tierRank(user), newRank = TIER_ORDER.indexOf(tier) + 1;
        const isDown = !!(user.pro_tier && user.pro_until > now && newRank < curRank);
        // قرار المالك 2-12 (٢٢:٠٥): لا شراء لأي باقة والفعّالة (أو المؤجلة) متبقي فيها أكثر من ٥ أيام — حل محل سؤال الطابور المفتوح
        const BUY_WINDOW = 5 * 864e5;
        const effEnd = Math.max(user.pro_until > now ? user.pro_until : 0, (user.next_tier && user.next_until > now) ? user.next_until : 0);
        if (effEnd - now > BUY_WINDOW) { await idemFail(env, ikw, iwo); return json({ error: 'too_early', until: effEnd, days_left: Math.ceil((effEnd - now) / 864e5) }, 400); }
        // الجولة 15 P2: حارس CAS لحالة الباقة — يرفض الشراء لو تغيّرت الفعّالة أو المؤجلة منذ قراءة الجلسة (لا دفع على حالة قديمة)
        const GA = 'EXISTS(SELECT 1 FROM users WHERE id=? AND points>=? AND COALESCE(pro_until,0)=? AND COALESCE(pro_tier,\'\')=? AND COALESCE(next_until,0)=? AND COALESCE(next_tier,\'\')=?)' + (ikw ? ' AND EXISTS(SELECT 1 FROM idem WHERE k=? AND owner=?)' : '');
        const gA = [user.pro_until | 0, user.pro_tier || '', user.next_until | 0, user.next_tier || '', ...(ikw ? [ikw, iwo] : [])];
        const outA = { ok: true, tier, until: 0, spent: price };
        if (isDown) { outA.queued = true; outA.starts = user.pro_until; }
const enc = new TextEncoder();
// مخطط قاعدة البيانات: الجداول تُنشأ تلقائياً عند أول تشغيل
const SCHEMA = [
`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user', pro INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, rec_salt TEXT, rec_hash TEXT)`,
`CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS novels(id TEXT PRIMARY KEY, title TEXT NOT NULL, synopsis TEXT, lang TEXT NOT NULL DEFAULT 'ar', author_id INTEGER, author_name TEXT, status TEXT NOT NULL DEFAULT 'pending', views INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, cover TEXT, is_test INTEGER NOT NULL DEFAULT 0)`,
`CREATE TABLE IF NOT EXISTS chapters(novel_id TEXT NOT NULL, n INTEGER NOT NULL, title TEXT, body TEXT NOT NULL, PRIMARY KEY(novel_id,n))`,
`CREATE TABLE IF NOT EXISTS view_log(k TEXT PRIMARY KEY, day TEXT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS points_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, delta INTEGER NOT NULL, kind TEXT NOT NULL, ts INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS novel_views_day(novel_id TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(novel_id,day))`,
`CREATE TABLE IF NOT EXISTS support_msgs(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, username TEXT, msg TEXT NOT NULL, ts INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS deletion_log(id INTEGER PRIMARY KEY AUTOINCREMENT, novel_id TEXT NOT NULL, title TEXT NOT NULL, author_id INTEGER, deleted_by INTEGER NOT NULL, deleted_by_role TEXT NOT NULL, reason TEXT, ts INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS transfers(id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, amount INTEGER NOT NULL, ts INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS favorites(user_id INTEGER NOT NULL, novel_id TEXT NOT NULL, PRIMARY KEY(user_id,novel_id))`,
`CREATE TABLE IF NOT EXISTS progress(user_id INTEGER NOT NULL, novel_id TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(user_id,novel_id))`,
`CREATE TABLE IF NOT EXISTS covers(novel_id TEXT PRIMARY KEY, mime TEXT NOT NULL, data TEXT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS rl(k TEXT PRIMARY KEY, n INTEGER NOT NULL, reset INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS rl2(k TEXT PRIMARY KEY, tokens REAL NOT NULL, ts INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS admin_cred(id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT NOT NULL, hash TEXT NOT NULL, changed INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS visits(day TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)`,
`CREATE TABLE IF NOT EXISTS view_pend(k TEXT PRIMARY KEY, ts INTEGER NOT NULL)`,
`CREATE TABLE IF NOT EXISTS chapter_unlocks(user_id INTEGER NOT NULL, novel_id TEXT NOT NULL, n INTEGER NOT NULL, paid INTEGER NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(user_id,novel_id,n))`,
`CREATE TABLE IF NOT EXISTS novel_tr(novel_id TEXT NOT NULL, lang TEXT NOT NULL, title TEXT, synopsis TEXT, PRIMARY KEY(novel_id,lang))`,
`CREATE TABLE IF NOT EXISTS chapter_tr(novel_id TEXT NOT NULL, n INTEGER NOT NULL, lang TEXT NOT NULL, title TEXT, body TEXT, PRIMARY KEY(novel_id,n,lang))`,
`CREATE TABLE IF NOT EXISTS novel_genres(novel_id TEXT NOT NULL, genre TEXT NOT NULL, PRIMARY KEY(novel_id,genre))`,
`CREATE TABLE IF NOT EXISTS ratings(user_id INTEGER NOT NULL, novel_id TEXT NOT NULL, score INTEGER NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(user_id,novel_id))`
];
// باقات الاشتراك بالنقاط: برو 9,990 / ماكس 24,990 / ألترا 49,990 (بأمر المالك 30-11) — وباقات VIP التسع بنمط +50,000 نقطة: VIP4-9 من 249,990 إلى 499,990 / 30 يوماً (بأمر المالك 2-12 17:05، يحدّث أسعار 1-12)
const TIERS = { pro: 9990, max: 24990, ultra: 49990, vip1: 99990, vip2: 149990, vip3: 199990, vip4: 249990, vip5: 299990, vip6: 349990, vip7: 399990, vip8: 449990, vip9: 499990 };
const TIER_ORDER = ['pro', 'max', 'ultra', 'vip1', 'vip2', 'vip3', 'vip4', 'vip5', 'vip6', 'vip7', 'vip8', 'vip9'];   // الترتيب تصاعدي: كل باقة تشمل ما قبلها
// حصة الموقع من دعم كاتب VIP حسب باقته: 20% في VIP 1 وتنزل 2.5% كل درجة حتى 0% في VIP 9 — أي حصة الكاتب من 80% إلى 100% (بأمر المالك 1-12)
const VIP_CUT = { vip1: 0.2, vip2: 0.175, vip3: 0.15, vip4: 0.125, vip5: 0.1, vip6: 0.075, vip7: 0.05, vip8: 0.025, vip9: 0 };
// فتح فصول مقفولة مجاناً بما يعادل هذه النقاط كل شهر ميلادي لكل باقة VIP (بأمر المالك 1-12)
const VIP_UNLOCK = { vip1: 100, vip2: 200, vip3: 300, vip4: 500, vip5: 750, vip6: 1000, vip7: 1500, vip8: 2000, vip9: 3000 };
// الباقة القديمة vip تُعامَل كـ VIP 1 حسب قرار المالك 1-12 (مشتركوها الحاليون ينتقلون لأول درجة) — قراءة فقط بلا أي تعديل مباشر في قاعدة البيانات
const TIER_LEGACY = { vip: 'vip1' };
const normTier = t => TIER_LEGACY[t] || t;
// باقات الجدولة (بأمر المالك 2-12 17:03): [الحد الشهري، حد المعلق/الدفعة] — الصفحة لـMax فأعلى، والقيم config-driven لتعمل VIP4-9 فور إتاحتها
const SCHED_PLANS = { max: [30, 1], ultra: [35, 1], vip1: [40, 2], vip2: [45, 3], vip3: [50, 4], vip4: [55, 5], vip5: [60, 6], vip6: [65, 7], vip7: [70, 8], vip8: [75, 9], vip9: [80, 10] };
const SCHED_MAX_AHEAD = 90 * 864e5;   // أقصى موعد مستقبلي للجدولة والعد التنازلي: 3 أشهر — بأمر المالك 2-12 (16:58)
function schedPlan(u) { if (!u) return null; if (u.role === 'admin') return [1000000, 1000000];   // الأدمن بلا حدود
  // الاشتراك الفعلي وتاريخ انتهائه هما المرجع (لا العلم القديم pro): من اشترى باقة فعّالة يحصل عليها، ومن انتهت باقته لا — المراجعة 12 P1-01
  const t = (u.pro_tier && u.pro_until > Date.now()) ? normTier(u.pro_tier) : ''; return SCHED_PLANS[t] || null; }
// حصة الموقع من الدعم حسب باقة الكاتب: 30% لغير VIP، وحسب VIP_CUT لكُتّاب VIP
function supportCut(au) {
  if (!au) return 3 / 10;
  return tierRank(au) >= 4 ? (VIP_CUT[normTier(au.pro_tier)] ?? 0.2) : 3 / 10;
}
// الترقية الكسولة للباقة المؤجلة: الباقة الأقل تُشترى اليوم وتبدأ بعد انتهاء الحالية (قرار المالك 2-12 «ب»)
function effSub(u) { if (u && !(u.pro_until > Date.now()) && (u.next_until | 0) > Date.now() && u.next_tier) { u.pro_tier = u.next_tier; u.pro_until = u.next_until; } return u; }
// تقاسم دقيق بحمل الكسر للدفعة التالية: حصة الكاتب المعلنة تتحقق بالضبط على التراكم ولا يُقرَّب ضده (قرار المالك 2-12 «أ»). التزامن قد يفقد كسراً أقل من نقطة واحدة، بلا أثر تراكمي
function splitShare(amt, cut, frac) { const exact = amt * (1 - cut) + (frac || 0); const credited = Math.floor(exact + 1e-9); return { credited, frac: exact - credited }; }
const TIER_MONTH = 30 * 864e5;                              // مدة الباقة: 30 يوماً
const MAX_FREE_TR = 20;                                     // ترجمات ماكس المجانية شهرياً
const ULTRA_FREE_TR = 100;                                   // ترجمات ألترا المجانية شهرياً
// رتبة الباقة الفعالة للمستخدم: 0 = بلا باقة (العلم القديم pro=1 يُحسب برو دائماً)
const GENRES = ['فانتازيا', 'أكشن', 'رومانسي', 'غموض', 'خيال علمي', 'دراما', 'رعب', 'أخرى'];   // التصنيفات الثمانية المسموحة
const MAX_GENRES = 7;   // حد التصنيفات لكل رواية (بأمر المالك 30-11 15:14)
function tierRank(u) {
  if (!u) return 0;
  if (u.role === 'admin') return TIER_ORDER.length;   // الأدمن فوق كل الباقات
  if (u.pro) return Math.max(1, (u.pro_until > Date.now() && u.pro_tier) ? TIER_ORDER.indexOf(normTier(u.pro_tier)) + 1 : 1);
  return (u.pro_until > Date.now() && u.pro_tier) ? TIER_ORDER.indexOf(normTier(u.pro_tier)) + 1 : 0;
}
const LOCK_ON = true; // تم تفعيل قفل الفصول بطلب المالك: القفل للمالك فقط، والقارئ يدفع نقاط للفتح
// الجولة 16: تطبيع IPv6 إلى بادئة /64 في مفاتيح حدود المعدل — تدوير العناوين داخل الشبكة الواحدة لا يفتح حدوداً جديدة
function ipKey(ip) {
  if (ip.indexOf(':') === -1) return ip;
  // الجولة 17: توسيع «::» قبل القص حتى لا تنكسر البادئات المضغوطة داخل أول 64 بت
  let head = ip, tail = '';
  const dc = ip.indexOf('::');
  if (dc !== -1) { head = ip.slice(0, dc); tail = ip.slice(dc + 2); }
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = h.concat(Array(Math.max(0, 8 - h.length - t.length)).fill('0'), t);
  return full.slice(0, 4).join(':') + '::/64';
}
let ready = false;
// تهيئة قاعدة البيانات مرة واحدة لكل تشغيل: إنشاء الجداول وإضافة الأعمدة الناقصة
async function init(env) {
  if (ready) return;
  // الجولة 15 P1: حارس نسخة المخطط — التهيئة الكاملة عند تغيّر النسخة فقط، وإلا مسار خفيف (تنظيفات رخيصة فقط) بدل عشرات الاستعلامات لكل طلب
  const _sv = await env.DB.prepare("SELECT v FROM settings WHERE k='schema_v'").first().catch(() => null);
  if (_sv && _sv.v === '16') {
    await env.DB.batch([env.DB.prepare("DELETE FROM sessions WHERE token NOT LIKE 'h:%'"), env.DB.prepare('DELETE FROM sessions WHERE expires<?').bind(Date.now()), env.DB.prepare('DELETE FROM rl2 WHERE ts<?').bind(Date.now() - 864e5)]);
    ready = true;
    return;
  }
  await env.DB.batch(SCHEMA.map(s => env.DB.prepare(s)));
  await env.DB.prepare("DELETE FROM sessions WHERE token NOT LIKE 'h:%'").run();
  await env.DB.prepare('DELETE FROM rl2 WHERE ts<?').bind(Date.now() - 864e5).run();
  for (const c of ['rec_salt','rec_hash']) { try { await env.DB.prepare('ALTER TABLE users ADD COLUMN ' + c + ' TEXT').run(); } catch {} }
  // باقات الاشتراك بالنقاط (بأمر المالك 30-11): عمودان لحالة الباقة، وجدولا السجل والحصة الشهرية للترجمة المجانية
  for (const q2 of ['ALTER TABLE users ADD COLUMN pro_tier TEXT','ALTER TABLE users ADD COLUMN pro_until INTEGER NOT NULL DEFAULT 0',
    // قرارا المالك 2-12: «ب» باقة مؤجلة تبدأ بعد انتهاء الحالية، «أ» كسر حصة الكاتب المرحَّل، «ج» حالة تذكرة الدعم وردّها
    'ALTER TABLE users ADD COLUMN next_tier TEXT','ALTER TABLE users ADD COLUMN next_until INTEGER NOT NULL DEFAULT 0','ALTER TABLE users ADD COLUMN frac REAL NOT NULL DEFAULT 0',
    "ALTER TABLE support_msgs ADD COLUMN status TEXT NOT NULL DEFAULT 'open'",'ALTER TABLE support_msgs ADD COLUMN reply TEXT','ALTER TABLE support_msgs ADD COLUMN reply_ts INTEGER']) { try { await env.DB.prepare(q2).run(); } catch {} }
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS pro_activations(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, tier TEXT NOT NULL, price INTEGER NOT NULL, ts INTEGER NOT NULL, until INTEGER NOT NULL)').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS pro_quota(user_id INTEGER NOT NULL, month TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id,month))').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS vip_unlock_quota(user_id INTEGER NOT NULL, month TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id,month))').run();   // استهلاك رصيد فتح الفصول المجاني الشهري لباقات VIP (بأمر المالك 1-12)
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS topup_requests(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, amount_usd INTEGER NOT NULL, points INTEGER NOT NULL, status TEXT NOT NULL DEFAULT \'pending\', ts INTEGER NOT NULL)').run();
  // نظام الدفع (بناء تدريجي): جدول المدفوعات بحالاته الكاملة + جدول الإعدادات (سعر صرف الدولار بالجنيه)
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS payments(order_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL, usd_cents INTEGER NOT NULL, egp INTEGER NOT NULL, points INTEGER NOT NULL DEFAULT 0, novel_id TEXT, author_id INTEGER, status TEXT NOT NULL DEFAULT 'CREATED', provider TEXT NOT NULL DEFAULT 'paymob', provider_ref TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL)").run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT)').run();
  await env.DB.prepare("INSERT OR IGNORE INTO settings(k,v) VALUES('usd_egp','50')").run();
  for (const q of ['ALTER TABLE novels ADD COLUMN genre TEXT','ALTER TABLE chapters ADD COLUMN locked INTEGER NOT NULL DEFAULT 0','ALTER TABLE chapters ADD COLUMN points_price INTEGER NOT NULL DEFAULT 0','ALTER TABLE users ADD COLUMN points INTEGER NOT NULL DEFAULT 100','ALTER TABLE transfers ADD COLUMN kind TEXT','ALTER TABLE transfers ADD COLUMN credited INTEGER','ALTER TABLE transfers ADD COLUMN novel_id TEXT','ALTER TABLE chapters ADD COLUMN lock_until INTEGER','ALTER TABLE payments ADD COLUMN test INTEGER NOT NULL DEFAULT 1','ALTER TABLE users ADD COLUMN iters INTEGER']) { try { await env.DB.prepare(q).run(); } catch {} }
  // عمود test في payments: القيمة الافتراضية 1 لأن كل العمليات الموجودة وقت إضافته تجريبية (وضع المحاكاة)؛ أي مسار إدراج جديد يحدد test صراحة (الحقيقي=0) — بندا إجمالي الدعم بأمر المالك 1-12
  // تعبئة أولية لتصنيفات الروايات الحالية من عمود genre القديم (idempotent)
  try { await env.DB.prepare("INSERT OR IGNORE INTO novel_genres(novel_id,genre) SELECT id,genre FROM novels WHERE genre IS NOT NULL AND genre<>''").run(); } catch {}
  // جدولا إنشاء كسول أصبحا مطلوبين دائماً: بيانات الترجمة الوصفية وموافقات شروط النشر
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS chapter_tr_meta(novel_id TEXT NOT NULL, n INTEGER NOT NULL, lang TEXT NOT NULL, engine TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(novel_id,n,lang))').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS novel_terms(novel_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, accepted INTEGER NOT NULL)').run();
  // ترحيل لمرة واحدة: قيد افتتاحي في الدفتر لكل حساب قديم لم يُسجَّل له قيد welcome
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS schema_migrations(id TEXT PRIMARY KEY, ts INTEGER)').run();
  if (!(await env.DB.prepare("SELECT 1 x FROM schema_migrations WHERE id='welcome_ledger_v1'").first())) {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT id,100,'welcome',created FROM users WHERE NOT EXISTS(SELECT 1 FROM points_ledger pl WHERE pl.user_id=users.id AND pl.kind='welcome')"),
      env.DB.prepare("INSERT INTO schema_migrations(id,ts) VALUES('welcome_ledger_v1',?)").bind(Date.now())
    ]);
  }
  await env.DB.prepare('DELETE FROM sessions WHERE expires<?').bind(Date.now()).run();   // تنظيف الجلسات المنتهية
  // مفاتيح منع تكرار الطلبات المالية + طابور الاستردادات المعلقة (المراجعة 3)
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS idem(k TEXT PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL, result TEXT, ts INTEGER NOT NULL)').run();
  try { await env.DB.prepare('ALTER TABLE idem ADD COLUMN owner TEXT').run(); } catch {}   // عمود ملكية الطلب (المراجعة 5 P1-04)
  try { await env.DB.prepare('ALTER TABLE idem ADD COLUMN fp TEXT').run(); } catch {}   // بصمة مدخلات الطلب المالي: المفتاح نفسه ببيانات مختلفة يُرفض 409 — المراجعة 7 P2
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS tr_jobs(novel_id TEXT NOT NULL, n INTEGER NOT NULL, lang TEXT NOT NULL, user_id INTEGER NOT NULL, price INTEGER NOT NULL, free INTEGER NOT NULL DEFAULT 0, mq INTEGER NOT NULL DEFAULT 0, chars INTEGER NOT NULL DEFAULT 0, ts INTEGER NOT NULL, rid TEXT NOT NULL, PRIMARY KEY(novel_id,n,lang))').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS tr_reconcile(rid TEXT PRIMARY KEY, novel_id TEXT NOT NULL, n INTEGER NOT NULL, lang TEXT NOT NULL, user_id INTEGER NOT NULL, price INTEGER NOT NULL, chars INTEGER NOT NULL DEFAULT 0, qday TEXT, qmo TEXT, mq INTEGER NOT NULL DEFAULT 0, ts INTEGER NOT NULL, s_ref INTEGER NOT NULL DEFAULT 0, s_tr INTEGER NOT NULL DEFAULT 0, s_q INTEGER NOT NULL DEFAULT 0)').run();   /* سجل مصالحة دائم: نية الاسترداد تُسجَّل مع مطالبة المهمة في معاملة واحدة — المراجعة 10 P1 */
  // سجل من دفع ثمن كل ترجمة مكتملة وهل فُتحت للقراءة (read): لا استرداد عند حذف الرواية إلا لما لم يُقرأ أبداً
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS tr_paid(novel_id TEXT NOT NULL, n INTEGER NOT NULL, lang TEXT NOT NULL, user_id INTEGER NOT NULL, price INTEGER NOT NULL, rid TEXT NOT NULL, ts INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(novel_id,n,lang))').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS tr_del_refund(rid TEXT PRIMARY KEY, novel_id TEXT NOT NULL, user_id INTEGER NOT NULL, price INTEGER NOT NULL, ts INTEGER NOT NULL)').run();
  try { await env.DB.prepare('ALTER TABLE tr_jobs ADD COLUMN qday TEXT').run(); } catch {}   /* يوم حجز الحصة اليومية — المراجعة 8 */
  try { await env.DB.prepare('ALTER TABLE tr_jobs ADD COLUMN qmo TEXT').run(); } catch {}   /* شهر حجز الحصة المجانية — المراجعة 8 */
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS sched_lock(novel_id TEXT PRIMARY KEY, ts INTEGER NOT NULL)').run();   /* قفل قصير لكل رواية يسلسل فحص حدود الجدولة — المراجعة 8 */
  /* سجل مهمة ترجمة دائم للمصالحة بعد توقف العامل — المراجعة 7 P1 */
  try { await env.DB.prepare('ALTER TABLE novels ADD COLUMN completed INTEGER DEFAULT 0').run(); } catch {}   // علم «مكتملة» — بأمر المالك 2-12 (16:38)
  try { await env.DB.prepare('ALTER TABLE chapters ADD COLUMN publish_at INTEGER').run(); } catch {}   // جدولة نشر الفصول — بأمر المالك 2-12 (16:56)
  try { await env.DB.prepare('ALTER TABLE novels ADD COLUMN next_drop INTEGER').run(); } catch {}   // العد التنازلي العام للفصل القادم — بأمر المالك 2-12 (16:58)
  try { await env.DB.prepare('ALTER TABLE novels ADD COLUMN sched_tz TEXT').run(); } catch {}   // توقيت الكاتب المعروض مع العد التنازلي
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS sched_mo(novel_id TEXT NOT NULL, ym TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(novel_id,ym))').run();   // عدّاد الفصول المجدولة شهرياً لكل رواية
  // جدول الاستيراد باسم جديد ch_imp2: لا ترحيل ولا DROP إطلاقاً، فلا سباق ملكية بين isolates — المراجعة 11 P1-02 (الجدول القديم ch_imp2 يُترك بلا استخدام)
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS ch_imp2(sid TEXT NOT NULL, novel_id TEXT NOT NULL, n INTEGER NOT NULL, title TEXT, body TEXT, ts INTEGER NOT NULL, PRIMARY KEY(sid,n))').run();
  await env.DB.prepare('DELETE FROM ch_imp2 WHERE ts<?').bind(Date.now() - 6 * 3600e3).run();   // تنظيف الصفوف اليتيمة الأقدم من 6 ساعات؛ الاستيراد النشط يستغرق دقائق فقط
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS refund_pending(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, points INTEGER NOT NULL, ts INTEGER NOT NULL, reason TEXT)').run();
  // سجل الاستردادات المطبقة: مفتاحه الأساسي يمنع تطبيق الاسترداد نفسه مرتين مهما تكررت المحاولة (المراجعة 4 P1-03)
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS refund_done(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, points INTEGER NOT NULL, ts INTEGER NOT NULL)').run();
  await env.DB.prepare('DELETE FROM idem WHERE result IS NOT NULL AND ts<?').bind(Date.now() - 7 * 864e5).run();   // احتفاظ آمن: نتائج المفاتيح المكتملة تُحفظ أسبوعاً (المراجعة 4 P1-04)
  // فهارس ثانوية للاستعلامات المتكررة (المراجعة 3 P2-06)
  for (const ix of ['CREATE INDEX IF NOT EXISTS ix_ledger_user ON points_ledger(user_id,ts)','CREATE INDEX IF NOT EXISTS ix_transfers_from ON transfers(from_id,ts)','CREATE INDEX IF NOT EXISTS ix_transfers_to ON transfers(to_id,ts)','CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions(user_id)','CREATE INDEX IF NOT EXISTS ix_sessions_exp ON sessions(expires)','CREATE INDEX IF NOT EXISTS ix_novels_author ON novels(author_id)','CREATE INDEX IF NOT EXISTS ix_novels_status ON novels(status,created)']) { try { await env.DB.prepare(ix).run(); } catch (ixe) { console.warn('index_failed', ix.slice(0, 60), String(ixe)); } }   // ix_unlocks_user أُزيل لأنه يكرر فهرس المفتاح الأساسي، وفشل الإنشاء يُسجل ولا يُبتلع (المراجعة 4 P2-06)
  // الجولة 16: عمود مرجع الطلب في الدفتر (يكسر تصادم الميلي ثانية في الشراء)، وفهرس فريد على اسم المستخدم بلا حالة أحرف، وجدولا حصص الترجمة مرة واحدة هنا بدل كل طلب
  try { await env.DB.prepare('ALTER TABLE points_ledger ADD COLUMN ref TEXT').run(); } catch {}
  let idxOk = true;
  try { await env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS ux_users_lc ON users(lower(username))').run(); } catch (uxe) { idxOk = false; console.warn('ux_users_lc_failed', String(uxe)); }   // فشله يعني تكراراً قائماً بحالة أحرف مختلفة — يُفحص ولا يُسقط الموقع
  try { await env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS ux_ledger_pro_ref ON points_ledger(ref) WHERE kind='pro' AND ref IS NOT NULL").run(); } catch (uxe2) { console.warn('ux_ledger_pro_ref_failed', String(uxe2)); }   // الجولة 17: مرجع الشراء فريد — إعادة مفتاح قديم تُسقط الدفعة كلها بدل خصم ثانٍ بلا قيد
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_day(d TEXT PRIMARY KEY, n INTEGER NOT NULL)').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_user_day(user_id INTEGER NOT NULL, d TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(user_id,d))').run();
  // الجولة 17: لا يتقدم رقم النسخة لو فشل فهرس الاسم الفريد، فيُعاد بناؤه في التشغيل التالي
  await env.DB.prepare("INSERT INTO settings(k,v) VALUES('schema_v',?) ON CONFLICT(k) DO UPDATE SET v=?").bind(idxOk ? '16' : '15', idxOk ? '16' : '15').run();
  ready = true;
}
const json = (o, status = 200, h = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h } });
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
// اشتقاق تجزئة كلمة المرور بخوارزمية PBKDF2 مع ملح — التكرارات لكل مستخدم وتُرفع تدريجيًا عند كل دخول ناجح (الجولة 14)
const PBK_ITERS = 100000;   // الحد الأقصى المدعوم في WebCrypto على Workers (أعلى منه يرمي NotSupportedError) — عمود iters يسمح بالرفع مستقبلاً دون تغيير مخطط
async function pbkdf2(pw, saltHex, iters) {
  const salt = new Uint8Array(saltHex.match(/../g).map(h => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iters || 100000 }, key, 256));
}
// توليد نص عشوائي سداسي عشري
function rnd(n) { return hex(crypto.getRandomValues(new Uint8Array(n))); }
// مقارنة نصين بزمن ثابت لمنع هجمات التوقيت
function eq(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
// مقارنة آمنة لنصين عبر تجزئة SHA-256
async function seq(a, b) { const x = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(a)))), y = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(b)))); let r = 0; for (let i = 0; i < 32; i++) r |= x[i] ^ y[i]; return r === 0; }
// قراءة قيمة كوكي من الطلب
function cookie(req, name) { const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|; )' + name + '=([^;]*)')); return m ? m[1] : null; }
// نمط وكلاء المستخدم الآليين (البوتات) المرفوضين في احتساب المشاهدات
const BOT_UA = /bot|crawl|spider|slurp|curl|wget|python|httpclient|http-client|axios|node-fetch|undici|headless|phantom|selenium|puppeteer|playwright|scrapy|go-http|java\/|okhttp|libwww|postman|insomnia|\bhttpie|lighthouse|monitor|preview|facebookexternalhit|bytespider|gpt|claude|agent/i;
// فحص أن الطلب قادم من متصفح حقيقي (وكيل المستخدم ورؤوس Sec-Fetch واللغة)
function realBrowser(req) {
  const ua = req.headers.get('user-agent') || '';
  if (ua.length < 30 || BOT_UA.test(ua) || !/mozilla\//i.test(ua)) return false;
  if (req.headers.get('sec-fetch-site') !== 'same-origin') return false;
  if (!req.headers.get('accept-language')) return false;
  return true;
}
// أقل عمر للحساب كي تُحسب مشاهداته: 24 ساعة (حماية من الحسابات الوهمية)
const MIN_ACCOUNT_AGE = 24 * 3600e3;
// تجزئة SHA-256 مع بادئة h: لتخزين الجلسات
async function sha(s) { return 'h:' + hex(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
// جلب المستخدم الحالي من كوكي الجلسة (الأدمن رصيده غير محدود)
async function me(req, env) {
  const t = cookie(req, 'gw'); if (!t || !/^[0-9a-f]{64}$/.test(t)) return null;
  const r0 = await env.DB.prepare('SELECT u.id,u.username,u.role,u.pro,u.pro_tier,u.pro_until,u.next_tier,u.next_until,u.frac,u.points,u.created FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?').bind(await sha(t), Date.now()).first();
  // الجولة 15 P2: ترقية مؤجلة حان موعدها تُفعَّل كسولاً هنا بتحديث حارس (CAS) — أول طلب بعد انتهاء الباقة القديمة يُظهر الجديدة
  if (r0 && r0.next_tier && (r0.next_until | 0) > Date.now() && !((r0.pro_until | 0) > Date.now())) {
    const _st = await env.DB.prepare("UPDATE users SET pro_tier=next_tier, pro_until=next_until, next_tier=NULL, next_until=0 WHERE id=? AND COALESCE(next_tier,'')=? AND COALESCE(next_until,0)=? AND NOT (COALESCE(pro_until,0)>?)").bind(r0.id, r0.next_tier, r0.next_until, Date.now()).run();
    if (_st.meta && _st.meta.changes > 0) { r0.pro_tier = r0.next_tier; r0.pro_until = r0.next_until; r0.next_tier = null; r0.next_until = 0; }
  }
  const r = effSub(r0);
  if (r && r.role === 'admin') { r.points = null; r.unlimited = true; }
  return r;
}
// حد معدل الطلبات بدلو الرموز (بأمر المالك 1-12): تعبئة مستمرة بدل النافذة الثابتة، وتعيد {ok, retry} حيث retry مهلة الانتظار بالثواني
async function bucket(env, key, max, windowMs) {
  const now = Date.now(), rate = max / windowMs;
  // تحديث مشروط بالقيمة المقروءة (CAS): إن تغيّر السطر بين القراءة والكتابة يفشل التحديث وتُعاد المحاولة، فلا استهلاك مزدوج تحت التزامن (2-12)
  for (let attempt = 0; attempt < 8; attempt++) {   // الجولة 15: محاولات أوفى تحت التزامن
    const r = await env.DB.prepare('SELECT tokens, ts FROM rl2 WHERE k=?').bind(key).first();
    if (!r) {
      try { await env.DB.prepare('INSERT INTO rl2(k,tokens,ts) VALUES(?,?,?)').bind(key, max - 1, now).run(); return { ok: true, retry: 0 }; } catch { continue; }   // صف أنشأه طلب متزامن: أعد القراءة
    }
    const ref = Math.min(max, r.tokens + (now - r.ts) * rate);
    if (ref >= 1) {
      const u = await env.DB.prepare('UPDATE rl2 SET tokens=?, ts=? WHERE k=? AND tokens=? AND ts=?').bind(ref - 1, now, key, r.tokens, r.ts).run();
      if (u.meta && u.meta.changes > 0) return { ok: true, retry: 0 };
      continue;
    }
    await env.DB.prepare('UPDATE rl2 SET tokens=?, ts=? WHERE k=? AND tokens=? AND ts=?').bind(ref, now, key, r.tokens, r.ts).run();
    return { ok: false, retry: Math.ceil((1 - ref) / rate / 1000) };
  }
  return { ok: false, retry: 1 };
}
// حد انزلاقي (بأمر المالك 3-12 15:15): نعدّ قراءات الفصول في آخر 60 دقيقة لكل قارئ، ولا يصفّر على الساعة
// كل قراءة صف مستقل في جدول الحدود الموجود rl2 بمفتاح فريد (rd!المستخدم!الطابع!عشوائي) — فلا DDL ولا جدول جديد على قاعدة مشتركة مع الإنتاج
async function slideLimit(env, key, max, windowMs) {
  const now = Date.now(), pre = 'rd!' + key + '!', hi = pre.slice(0, -1) + '"';   // '!' يليها '"': النطاق لا يلتقط مفتاح مستخدم آخر (rd!u5 لا يشمل rd!u51)
  const k = pre + String(now).padStart(14, '0') + '!' + Math.random().toString(36).slice(2, 8);
  // الإدراج مشروط بالعدّ في نفس الجملة: ذرّي، فلا يمرّ طلبان متزامنان فوق الحد
  const ins = await env.DB.prepare('INSERT INTO rl2(k,tokens,ts) SELECT ?,1,? WHERE (SELECT COUNT(*) FROM rl2 WHERE k>=? AND k<? AND ts>?) < ?').bind(k, now, pre, hi, now - windowMs, max).run();
  if (ins.meta && ins.meta.changes > 0) return { ok: true, retry: 0 };
  const o = await env.DB.prepare('SELECT MIN(ts) m FROM rl2 WHERE k>=? AND k<? AND ts>?').bind(pre, hi, now - windowMs).first();   // أقدم قراءة داخل النافذة
  return { ok: false, retry: o && o.m ? Math.max(1, Math.ceil((o.m + windowMs - now) / 1000)) : 60 };
}
// إنشاء جلسة جديدة وتخزين تجزئة رمزها
async function session(env, uid) {
  const token = rnd(32);
  await env.DB.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').bind(await sha(token), uid, Date.now() + 14 * 864e5).run();
  return { 'set-cookie': `gw=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${14 * 86400}` };
}
const okName = u => typeof u === 'string' && /^[A-Za-z0-9_\u0600-\u06FF.-]{3,30}$/.test(u);
// قراءة جسم الطلب كـ JSON بأمان
const BIG = new WeakSet();   // طلبات تجاوزت حد الحجم: تُرجَع 413 بدل bad_input — المراجعة 10 P3
async function body(req) {
  try {
    const cl = +req.headers.get('content-length') || 0; if (cl > 10e6) { BIG.add(req); return {}; }
    // قراءة متدفقة بعدّ البايتات الفعلية مع الإيقاف فور تجاوز الحد — المراجعة 9 P2
    if (!req.body) return {};
    const rd = req.body.getReader(); const parts = []; let tot = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; tot += value.byteLength; if (tot > 10e6) { BIG.add(req); try { await rd.cancel(); } catch {} return {}; } parts.push(value); }
    const all = new Uint8Array(tot); let o = 0; for (const p of parts) { all.set(p, o); o += p.byteLength; }
    return JSON.parse(new TextDecoder().decode(all));
  } catch { return {}; }
}   /* سقف حجم الجسم 10MB بالبايتات — المراجعة 8/9 */   /* سقف حجم الجسم 10MB قبل التحليل — المراجعة 8 */
const CODE_CH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
// توليد رمز استرداد عشوائي من 16 حرفاً
function newCode() { const a = crypto.getRandomValues(new Uint8Array(16)); let s = ''; for (let i = 0; i < 16; i++) s += CODE_CH[a[i] % CODE_CH.length]; return s; }
const fmtCode = s => s.match(/.{4}/g).join('-');
const normCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// حفظ تجزئة رمز الاسترداد للمستخدم وإرجاع الرمز بصيغة مقروءة
async function setRecovery(env, uid) { const c = newCode(), salt = rnd(16), hash = await pbkdf2(c, salt); await env.DB.prepare('UPDATE users SET rec_salt=?,rec_hash=? WHERE id=?').bind(salt, hash, uid).run(); return fmtCode(c); }
const slug = s => 'n' + rnd(5);

const app = {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    if (!p.startsWith('/api/')) {
      const pn = p.replace(/\/index\.html$/, '/').replace(/\.html$/, '').replace(/(.)\/$/, '$1');
      const isPage = !/\.[a-z0-9]+$/i.test(p) || /\.html$/i.test(p);
      const res = await env.ASSETS.fetch(req);
      // الجولة 18: عدّاد الزيارات في الخلفية — صف ساخن واحد لا يُنتظر قبل تقديم صفحة ساكنة
      if (env.DB && /\.html$|\/$/.test(p)) { const _vw = (async () => { try { await init(env); const d = new Date().toISOString().slice(0, 10); await env.DB.prepare('INSERT INTO visits(day,n) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET n=n+1').bind(d).run(); } catch {} })(); if (ctx && ctx.waitUntil) ctx.waitUntil(_vw); else await _vw; }
      if (!res.headers.get('content-type')) {
        const ext = (p.match(/\.([a-z0-9]+)$/i) || [])[1];
        const t = { js: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', ico: 'image/x-icon' }[(ext || '').toLowerCase()] || 'text/html';
        const h = new Headers(res.headers); h.set('content-type', t + (t.startsWith('text') ? '; charset=utf-8' : ''));
        return new Response(res.body, { status: res.status, headers: h });
      }
      return res;
    }
    if (!env.DB) return json({ error: 'db_missing' }, 503);
    try { await init(env); } catch (e) { if (String(e).includes('mig_wait')) return json({ error: 'busy' }, 503, { 'retry-after': '5' }); throw e; }
    const m = req.method;
    if (m !== 'GET' && m !== 'HEAD') { const o = req.headers.get('origin'); if (o && new URL(o).host !== url.host) return json({ error: 'bad_origin' }, 403); }
    const user = await me(req, env);
    const LG = (() => { const c = cookie(req, 'gwl'); return ['en', 'fr', 'de', 'es'].includes(c) ? c : null; })();
    try {
      // ======== نقاط داخلية لخدمة الدفع (بايثون): محمية بمفتاح داخلي فقط، بلا جلسة مستخدم ========
      if (p.startsWith('/api/internal/')) {
        let imt;
        const ikey = req.headers.get('x-internal-key') || '';
        // الجولة 28 (بموافقة المالك 3:43 م): فصل مفاتيح المسارات الداخلية — INTERNAL_PAY_KEY لمسارات الدفع، INTERNAL_ADMIN_KEY للإدارة، PAY_SERVICE_KEY صادراً لخدمة الدفع.
        // كل مفتاح يسقط إلى INTERNAL_KEY القديم إن لم يُضبط، فالنشر بلا إعداد بيئة لا يكسر شيئاً — وبمجرد ضبط المفتاح الخاص يصبح إلزامياً ولا يُقبل القديم في مساره.
        const _isPay = p.startsWith('/api/internal/payment/');
        const _want = _isPay ? (env.INTERNAL_PAY_KEY || env.INTERNAL_KEY) : (env.INTERNAL_ADMIN_KEY || env.INTERNAL_KEY);
        if (!_want || !(await seq(ikey, String(_want)))) return json({ error: 'forbidden' }, 403);
        { const _b = await bucket(env, 'int:' + ipKey(req.headers.get('cf-connecting-ip') || 'x'), 300, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }   // الجولة 25 (تدقيق r22 C-2): حد معدل على كل النقاط الداخلية — ipKey مباشرةً لأن ip يُحسب بعد هذه الكتلة (إصلاح الجولة 26)
        // مسح كل طلبات الشحن القديمة (بأمر المالك 1-12): حذف كامل مع إرجاع عدد المحذوف
        // حذف رواية بمسار الأدمن دون جلسة (بأمر المالك 1-12 14:12): نفس منطق حذف الأدمن — السبب إجباري ويُسجَّل في deletion_log بدور admin
        if (p === '/api/internal/delete-novel' && m === 'POST') {
          const b = await body(req);
          const nid = String(b.novel_id || '');
          const reason = String(b.reason || '').trim().slice(0, 500);
          if (!reason) return json({ error: 'reason_required' }, 400);
          const nv = await env.DB.prepare('SELECT id,title,author_id FROM novels WHERE id=?').bind(nid).first();
          if (!nv) return json({ error: 'not_found' }, 404);
          await env.DB.prepare('INSERT INTO deletion_log(novel_id,title,author_id,deleted_by,deleted_by_role,reason,ts) VALUES(?,?,?,?,?,?,?)').bind(nv.id, nv.title, nv.author_id, 0, 'admin', reason, Date.now()).run();
          await env.DB.batch(trCancelStmts(env, nv.id).concat(NOVEL_DEP_TABLES.map(t => env.DB.prepare('DELETE FROM ' + t + ' WHERE novel_id=?').bind(nv.id)), [env.DB.prepare('DELETE FROM novels WHERE id=?').bind(nv.id)]));
        await trCancelFinish(env, nv.id);
          return json({ ok: true, deleted: nv.id, title: nv.title });
        }
        if (p === '/api/internal/clear-topups' && m === 'POST') {
          const r = await env.DB.prepare('DELETE FROM topup_requests').run();
          return json({ ok: true, deleted: (r.meta && r.meta.changes) || 0 });
        }
        // تأكيد دفع ناجح: لا إضافة إلا بعد نجاح مؤكد وتطابق المبلغ والعملة ورقم الطلب، والعملية لا تُقيّد مرتين أبداً
        if (p === '/api/internal/payment/credit' && m === 'POST') {
          const b = await body(req);
          const oid = typeof b.order_id === 'string' ? b.order_id : '';
          const row = await env.DB.prepare('SELECT * FROM payments WHERE order_id=?').bind(oid).first();
          if (!row) return json({ error: 'not_found' }, 404);
          if (row.status === 'PAID') return json({ ok: true, already: true });
          if (row.status === 'REFUNDED' || row.status === 'CANCELLED') return json({ error: 'bad_state', status: row.status }, 409);
          if (Number(row.test) === 1) return json({ error: 'bad_state', reason: 'test_payment' }, 409);   // الجولة 25 (تدقيق r22 C-3): دفعة الوضع التجريبي لا تُقيَّد نقاطاً حقيقية أبداً
          if (b.success !== true) return json({ error: 'not_success' }, 400);
          if (String(b.currency) !== 'EGP' || Number(b.amount_egp) !== row.egp) return json({ error: 'mismatch' }, 409);
          const ref = String(b.provider_ref || '').slice(0, 80);
          // تأكيد ذرّي (بأمر المالك 2-12): القيود كلها في دفعة واحدة؛ أوامر الإضافة مشروطة بالحالة السابقة وتسبق قلبها إلى PAID، فأي إعادة بعد الالتزام لا تضيف شيئاً
          const gate = "EXISTS(SELECT 1 FROM payments WHERE order_id=? AND status IN ('CREATED','PENDING','FAILED','EXPIRED'))";   // الجولة 24: تأكيد نجاح متأخر (بعد انتهاء ظاهري) يُقبل — المال وصل فعلاً ولا يضيع بصمت (مراجعة r23)
          const stmts = [];
          let creditedPts = 0;
          if (row.kind === 'topup' && row.points > 0) {
            creditedPts = row.points;
            stmts.push(env.DB.prepare('UPDATE users SET points=points+? WHERE id=? AND ' + gate).bind(row.points, row.user_id, oid));
            stmts.push(env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT ?,?,?,? WHERE ' + gate).bind(row.user_id, row.points, 'topup_paid', Date.now(), oid));
          } else if (row.kind === 'support' && row.author_id && row.points > 0) {
            // دعم كاتب بفلوس: حصة الكاتب 70% (ولكُتّاب VIP من 80% حتى 100% حسب الباقة) تُقيَّد نقاطاً في رصيده
            const au = effSub(await env.DB.prepare('SELECT role,pro,pro_tier,pro_until,next_tier,next_until,frac FROM users WHERE id=?').bind(row.author_id).first());
            const cut = supportCut(au);
            const spA = splitShare(row.points, cut, au && au.frac); creditedPts = spA.credited;
            stmts.push(env.DB.prepare('UPDATE users SET points=points+?, frac=? WHERE id=? AND ' + gate).bind(creditedPts, spA.frac, row.author_id, oid));
            stmts.push(env.DB.prepare('INSERT INTO transfers(from_id,to_id,amount,ts,kind,credited,novel_id) SELECT ?,?,?,?,?,?,? WHERE ' + gate).bind(row.user_id, row.author_id, row.points, Date.now(), 'support', creditedPts, row.novel_id, oid));
            stmts.push(env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT ?,?,?,? WHERE ' + gate).bind(row.author_id, creditedPts, 'support_credit', Date.now(), oid));
          }
          stmts.push(env.DB.prepare("UPDATE payments SET status='PAID', provider_ref=?, updated=? WHERE order_id=? AND status IN ('CREATED','PENDING','FAILED','EXPIRED')").bind(ref, Date.now(), oid));
          const rr = await env.DB.batch(stmts);
          const lastR = rr[rr.length - 1];
          if (!lastR.meta || !lastR.meta.changes) {
            const _nw = await env.DB.prepare('SELECT status FROM payments WHERE order_id=?').bind(oid).first();
            if (_nw && _nw.status === 'PAID') return json({ ok: true, already: true });   // سبقه تأكيد متزامن
            return json({ error: 'bad_state', status: _nw ? _nw.status : row.status }, 409);   // الجولة 24: لا نجاح صامت — الطرف الآخر يتنبه ويعيد أو يُنذر
          }
          // دعم الموقع site_support: بلا نقاط — يكفي تسجيل الدفع الناجح
          return json({ ok: true, credited: row.kind === 'topup' ? row.points : 0 });
        }
        // تحديث حالة عملية: فاشلة/منتهية/ملغاة/مستردة (المستردة تخصم النقاط المضافة وتسجلها في الدفتر)
        if (p === '/api/internal/payment/fail' && m === 'POST') {
          const b = await body(req);
          const st = String(b.status || '');
          if (!['FAILED', 'EXPIRED', 'CANCELLED', 'REFUNDED'].includes(st)) return json({ error: 'bad_status' }, 400);
          const oid = typeof b.order_id === 'string' ? b.order_id : '';
          const row = await env.DB.prepare('SELECT * FROM payments WHERE order_id=?').bind(oid).first();
          if (!row) return json({ error: 'not_found' }, 404);
          if (row.status === st) return json({ ok: true, already: true });
          if (st === 'REFUNDED') {
            if (row.status !== 'PAID') return json({ error: 'bad_state', status: row.status }, 409);
            // استرداد ذرّي كامل: الدفتر والخصم يُحسبان من رصيد اللحظة نفسها داخل المعاملة (MIN داخل SQL) فلا فرق بين المسجل والمخصوم تحت التزامن — المراجعة 3 P1-01
            const gateR = "EXISTS(SELECT 1 FROM payments WHERE order_id=? AND status='PAID')";
            const stmts = [];
            if (row.kind === 'topup' && row.points > 0) {
              stmts.push(env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT ?,-MIN((SELECT points FROM users WHERE id=?),?),?,? WHERE ' + gateR).bind(row.user_id, row.user_id, row.points, 'refund', Date.now(), oid));
              stmts.push(env.DB.prepare('UPDATE users SET points=points-MIN(points,?) WHERE id=? AND ' + gateR).bind(row.points, row.user_id, oid));
            }
            stmts.push(env.DB.prepare("UPDATE payments SET status='REFUNDED', updated=? WHERE order_id=? AND status='PAID'").bind(Date.now(), oid));
            const r2 = await env.DB.batch(stmts);
            if (!r2[r2.length - 1].meta || !r2[r2.length - 1].meta.changes) return json({ ok: true, already: true });
            return json({ ok: true, status: 'REFUNDED' });
          }
          // انتقال الحالة بتحديث مشروط: لا يستطيع طلب متأخر الكتابة فوق حالة نهائية
          const ur = await env.DB.prepare("UPDATE payments SET status=?, updated=? WHERE order_id=? AND status IN ('CREATED','PENDING')").bind(st, Date.now(), oid).run();
          if (!(ur.meta && ur.meta.changes > 0)) return json({ error: 'bad_state', status: row.status }, 409);
          return json({ ok: true, status: st });
        }
        // استعلام حالة عملية (للمطابقة الدورية من خدمة الدفع)
        if ((imt = p.match(/^\/api\/internal\/payment\/((?:sp|tp)_[0-9a-f]{32})$/)) && m === 'GET') {
          const row = await env.DB.prepare('SELECT order_id,kind,status,usd_cents,egp,points,provider_ref,updated FROM payments WHERE order_id=?').bind(imt[1]).first();
          if (!row) return json({ error: 'not_found' }, 404);
          return json({ ok: true, payment: row });
        }
        return json({ error: 'not_found' }, 404);
      }
      // المستخدم الحالي
      if (p === '/api/me') return json({ user });
      const ip = ipKey(req.headers.get('cf-connecting-ip') || 'x');
      // حد عام لطلبات GET على الواجهة البرمجية لكل عنوان IP (ضد السحب الآلي المكثف)
      if (m === 'GET' && !/^\/api\/covers\//.test(url.pathname) && !/\/chapters\/\d+$/.test(url.pathname)) { const _g = await bucket(env, 'g:' + ip, 3000, 3600e3); if (!_g.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_g.retry) }); }   // الجولة 15: 3000/ساعة (شبكات CGNAT) مع إعفاء الأغلفة وقراءة الفصول — لها حدودها الخاصة
      // إنشاء حساب جديد
      if (p === '/api/register' && m === 'POST') {
        { const _b = await bucket(env, 'reg:' + ip, 5, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        if (!okName(b.username)) return json({ error: 'bad_username' }, 400);
        if (typeof b.password !== 'string' || b.password.length < 8) return json({ error: 'short_password' }, 400);
        if (b.password.length > 128) return json({ error: 'long_password' }, 400);
        if (env.ADMIN_USER && b.username.toLowerCase() === String(env.ADMIN_USER).toLowerCase()) return json({ error: 'taken' }, 409);
        if (await env.DB.prepare('SELECT 1 x FROM users WHERE lower(username)=lower(?)').bind(b.username).first()) return json({ error: 'taken' }, 409);
        const salt = rnd(16), hash = await pbkdf2(b.password, salt, PBK_ITERS);
        // إنشاء الحساب وقيد الترحيب في معاملة واحدة: لا حساب بلا قيد ولا قيد بلا حساب — المراجعة 3 P2-04
        try { await env.DB.batch([
          env.DB.prepare("INSERT INTO users(username,salt,hash,role,created,iters) VALUES(?,?,?,'user',?,?)").bind(b.username, salt, hash, Date.now(), PBK_ITERS),
          env.DB.prepare("INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT id,100,'welcome',? FROM users WHERE lower(username)=lower(?)").bind(Date.now(), b.username)
        ]); }
        catch (rge) { if (/unique|constraint/i.test(String(rge))) return json({ error: 'taken' }, 409); console.warn('register_failed', String(rge)); return json({ error: 'failed' }, 500); }   // الجولة 17: أعطال D1 العابرة لا تظهر كأن الاسم محجوز
        const r = await env.DB.prepare('SELECT id FROM users WHERE lower(username)=lower(?)').bind(b.username).first();
        const code = await setRecovery(env, r.id);
        return json({ ok: true, code }, 200, await session(env, r.id));
      }
      // استرداد الحساب برمز الاسترداد
      if (p === '/api/recover' && m === 'POST') {
        { const _b = await bucket(env, 'rec:' + ip, 8, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        if (typeof b.username !== 'string' || typeof b.code !== 'string' || typeof b.password !== 'string') return json({ error: 'bad_code' }, 400);
        { const _b = await bucket(env, 'recu:' + b.username.toLowerCase().slice(0, 40) + ':' + ip, 5, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }   // الجولة 15: المفتاح لكل اسم+عنوان
        if (b.password.length < 8) return json({ error: 'short_password' }, 400);
        if (b.password.length > 128) return json({ error: 'long_password' }, 400);
        const u = await env.DB.prepare("SELECT id,rec_salt,rec_hash FROM users WHERE lower(username)=lower(?) AND salt!='x'").bind(b.username).first();
        const c = normCode(b.code);
        if (!u || !u.rec_hash || c.length !== 16) { await pbkdf2(c, '00112233445566778899aabbccddeeff'); return json({ error: 'bad_code' }, 401); }
        if (!(await seq(await pbkdf2(c, u.rec_salt), u.rec_hash))) return json({ error: 'bad_code' }, 401);
        const salt = rnd(16), hash = await pbkdf2(b.password, salt, PBK_ITERS);
        // استهلاك الرمز بتحديث مشروط ببصمته القديمة: طلبان متزامنان لا ينجحان معاً
        // استهلاك الرمز في تحديث كلمة المرور نفسه: لا يبقى صالحاً لو فشل ما بعده — المراجعة 3 P2-03
        const uw = await env.DB.prepare('UPDATE users SET salt=?,hash=?,iters=?,rec_salt=NULL,rec_hash=NULL WHERE id=? AND rec_hash=?').bind(salt, hash, PBK_ITERS, u.id, u.rec_hash).run();
        if (!(uw.meta && uw.meta.changes > 0)) return json({ error: 'bad_code' }, 401);
        await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(u.id).run();
        const nc = await setRecovery(env, u.id);
        return json({ ok: true, code: nc });
      }
      // تسجيل الدخول
      if (p === '/api/login' && m === 'POST') {
        { const _b = await bucket(env, 'login:' + ip, 20, 900e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        { const _b = typeof b.username === 'string' ? await bucket(env, 'loginu:' + b.username.toLowerCase().slice(0, 40) + ':' + ip, 10, 900e3) : { ok: true }; if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }   // الجولة 15: المفتاح لكل اسم+عنوان فلا يُخنق مستخدمو شبكة واحدة
        if (typeof b.username !== 'string' || typeof b.password !== 'string' || b.password.length > 128) return json({ error: 'bad_login' }, 400);
        if (env.ADMIN_USER && env.ADMIN_PASSWORD && b.username === env.ADMIN_USER) {
          const cred = await env.DB.prepare('SELECT salt,hash FROM admin_cred WHERE id=1').first();
          const good = cred ? await seq(await pbkdf2(b.password, cred.salt), cred.hash) : await seq(b.password, String(env.ADMIN_PASSWORD));
          if (!good) { const _la = await bucket(env, 'loginu:' + b.username.toLowerCase().slice(0, 40), 30, 900e3); if (!_la.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_la.retry) }); return json({ error: 'bad_login' }, 401); }   // مراجعة الرقم الثاني 3-12: سقف عالمي لكل اسم لدخول الأدمن مثل مسار المستخدمين
          let a = await env.DB.prepare("SELECT id FROM users WHERE username=?").bind(b.username).first();
          if (!a) { const r = await env.DB.prepare("INSERT INTO users(username,salt,hash,role,pro,created) VALUES(?,?,?,'admin',1,?)").bind(b.username, 'x', 'x', Date.now()).run(); a = { id: r.meta.last_row_id }; }
          else {
            // الجولة 25 (تدقيق r22 H-5): لا تُمنح صفة الأدمن إلا لصف أنشأه مسار الأدمن نفسه (salt='x') أو لصف أدمن قائم — حساب سجّله مستخدم بهذا الاسم لا يُرقّى
            await env.DB.prepare("UPDATE users SET role='admin' WHERE id=? AND (salt='x' OR role='admin')").bind(a.id).run();
            const _ar = await env.DB.prepare('SELECT role FROM users WHERE id=?').bind(a.id).first();
            if (!_ar || _ar.role !== 'admin') return json({ error: 'admin_name_conflict' }, 409);
          }
          return json({ ok: true, role: 'admin' }, 200, await session(env, a.id));
        }
        const u = await env.DB.prepare("SELECT id,salt,hash,role,iters FROM users WHERE lower(username)=lower(?) AND salt!='x'").bind(b.username).first();
        // الجولة 17: سقف اسم المستخدم يُستهلك عند فشل كلمة المرور فقط، فلا يستطيع مهاجم قفل حساب معروف بطلبات رخيصة
        if (!u) { await pbkdf2(b.password, '00112233445566778899aabbccddeeff'); const _lu = await bucket(env, 'loginuu:' + b.username.toLowerCase().slice(0, 40), 30, 900e3); if (!_lu.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_lu.retry) }); return json({ error: 'bad_login' }, 401); }
        const uit = u.iters || 100000;
        if (!(await seq(await pbkdf2(b.password, u.salt, uit), u.hash))) { const _lu = await bucket(env, 'loginuu:' + b.username.toLowerCase().slice(0, 40), 30, 900e3); if (!_lu.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_lu.retry) }); return json({ error: 'bad_login' }, 401); }
        if (uit < PBK_ITERS) { try { const ns2 = rnd(16), nh2 = await pbkdf2(b.password, ns2, PBK_ITERS); await env.DB.prepare('UPDATE users SET salt=?,hash=?,iters=? WHERE id=? AND salt=?').bind(ns2, nh2, PBK_ITERS, u.id, u.salt).run(); } catch (rh) { console.warn('rehash_failed', String(rh)); } }   // رفع التكلفة تدريجيًا عند الدخول الناجح دون تغيير كلمة المرور — الجولة 14
        await refundRetry(env, u);   // إعادة محاولة أي استردادات معلقة من أعطال سابقة
        return json({ ok: true, role: u.role }, 200, await session(env, u.id));
      }
      // تسجيل الخروج
      if (p === '/api/logout' && m === 'POST') {
        const t = cookie(req, 'gw'); if (t) await env.DB.prepare('DELETE FROM sessions WHERE token=?').bind(await sha(t)).run();
        return json({ ok: true }, 200, { 'set-cookie': 'gw=; Path=/; HttpOnly; Secure; Max-Age=0' });
      }
      if (!user && p.startsWith('/api/novels') && m !== 'GET') return json({ error: 'login_required' }, 401);
      // قائمة الروايات المنشورة (مع ترجمة العناوين حسب لغة الواجهة)
      if (p === '/api/novels' && m === 'GET') {
        // ترقيم بمؤشر (created,id) اختياري: ?limit=1..100&after=<created>:<id>. بدون limit يبقى السلوك القديم كما هو — المراجعة 11 P2-05
        const lim = parseInt(url.searchParams.get('limit') || '', 10);
        const pgOn = lim > 0; const pgN = pgOn ? Math.min(100, lim) : 0;
        const am = pgOn ? /^(\d{1,16}):([\w-]{1,60})$/.exec(url.searchParams.get('after') || '') : null;
        const pgW = am ? ' AND (n.created>? OR (n.created=? AND n.id>?))' : '';
        const pgB = [Date.now()].concat(am ? [+am[1], +am[1], am[2]] : []).concat(pgOn ? [pgN] : []);
        const r = await env.DB.prepare("SELECT n.id,n.created,n.title,n.synopsis,n.lang,n.author_name,n.views,n.cover,n.is_test,n.completed,(SELECT COUNT(*) FROM chapters c WHERE c.novel_id=n.id AND (c.publish_at IS NULL OR c.publish_at<=?)) AS chapters,(SELECT group_concat(g.genre,' · ') FROM novel_genres g WHERE g.novel_id=n.id) AS genres,(SELECT CASE WHEN u.role='admin' THEN 1 ELSE 0 END FROM users u WHERE u.id=n.author_id) AS author_admin FROM novels n WHERE n.status='published' AND n.is_test=0" + pgW + " ORDER BY n.created, n.id" + (pgOn ? ' LIMIT ?' : '')).bind(...pgB).all();
        let list = r.results;
        if (LG) {
          const tr = await env.DB.prepare('SELECT novel_id,title,synopsis FROM novel_tr WHERE lang=?').bind(LG).all();
          const mp = {}; for (const t of tr.results) mp[t.novel_id] = t;
          list = list.map(x => mp[x.id] ? { ...x, title: mp[x.id].title || x.title, synopsis: mp[x.id].synopsis || x.synopsis } : x);
        }
        const lastN = r.results[r.results.length - 1];
        return json(pgOn ? { novels: list, next: (r.results.length === pgN && lastN) ? (lastN.created + ':' + lastN.id) : null } : { novels: list });
      }
      let mt;
      // صورة غلاف الرواية
      if ((mt = p.match(/^\/api\/covers\/([\w-]+)$/)) && m === 'GET') {
        const cv = await env.DB.prepare('SELECT c.mime,c.data,n.status,n.author_id FROM covers c JOIN novels n ON n.id=c.novel_id WHERE c.novel_id=?').bind(mt[1]).first();
        if (!cv || (cv.status !== 'published' && !(user && (user.id === cv.author_id)))) return json({ error: 'not_found' }, 404);
        const bin = Uint8Array.from(atob(cv.data), ch => ch.charCodeAt(0));
        return new Response(bin, { headers: { 'content-type': cv.mime, 'cache-control': cv.status === 'published' ? 'public, max-age=3600' : 'private, no-store' } });
      }
      // تفاصيل رواية وفصولها وعلامات القفل والترجمة
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)$/)) && m === 'GET') {
        const n = await env.DB.prepare("SELECT id,title,synopsis,lang,author_name,views,status,author_id,cover,is_test,completed,next_drop,sched_tz FROM novels WHERE id=?").bind(mt[1]).first();
        if (!n || (n.status !== 'published' && !(user && (user.id === n.author_id)))) return json({ error: 'not_found' }, 404);
        const canE0 = !!(user && user.id === n.author_id);   // المجدولة (publish_at مستقبلي) تُخفى عن غير المالك — بأمر المالك 2-12 (16:56)
        // الجولة 28 (بموافقة المالك 3:43 م): ترقيم فصول اختياري — ?chapters_limit=50&chapters_after=N، وبلا المعاملين السلوك القديم (كل الفصول)
        const uq = new URL(req.url).searchParams;
        const cl = Math.min(500, Math.max(0, parseInt(uq.get('chapters_limit') || '0', 10) || 0));
        const ca = Math.max(0, parseInt(uq.get('chapters_after') || '0', 10) || 0);
        const pgLim = cl ? ' LIMIT ' + (cl + 1) : '', pgB = cl ? [ca] : [];
        const c = canE0
          ? await env.DB.prepare("SELECT n,title,locked,points_price,lock_until,publish_at FROM chapters WHERE novel_id=?" + (cl ? ' AND n>?' : '') + " ORDER BY n" + pgLim).bind(mt[1], ...pgB).all()
          : await env.DB.prepare("SELECT n,title,locked,points_price,lock_until FROM chapters WHERE novel_id=? AND (publish_at IS NULL OR publish_at<=?)" + (cl ? ' AND n>?' : '') + " ORDER BY n" + pgLim).bind(mt[1], Date.now(), ...pgB).all();
        let fav = false;
        if (user) fav = !!(await env.DB.prepare('SELECT 1 x FROM favorites WHERE user_id=? AND novel_id=?').bind(user.id, mt[1]).first());
        const can_edit = !!(user && (user.id === n.author_id));
        let nn = n, cc = c.results, chapters_next = null;
        if (cl && cc.length > cl) { chapters_next = cc[cl - 1].n; cc = cc.slice(0, cl); }   // جلبنا واحداً زائداً لنعرف إن كان هناك المزيد
        if (LG && !can_edit) {
          const t = await env.DB.prepare('SELECT title,synopsis FROM novel_tr WHERE novel_id=? AND lang=?').bind(mt[1], LG).first();
          if (t) nn = { ...n, title: t.title || n.title, synopsis: t.synopsis || n.synopsis };
          const ct = await env.DB.prepare('SELECT n,title FROM chapter_tr WHERE novel_id=? AND lang=? AND body IS NOT NULL').bind(mt[1], LG).all();
          const cm = {}; for (const x of ct.results) cm[x.n] = x.title;
          cc = cc.map(x => cm[x.n] ? { ...x, title: cm[x.n] } : x);
        }
        // علامة الفصول التي فتحها هذا المستخدم بالدفع (تُعرض بدون قفل)
        if (user) { const uu = await env.DB.prepare('SELECT n FROM chapter_unlocks WHERE user_id=? AND novel_id=?').bind(user.id, mt[1]).all(); const us = new Set(uu.results.map(x => x.n)); cc = cc.map(x => (x.locked && (us.has(x.n) || can_edit)) ? { ...x, u: 1 } : x); }
        const chapters_total = canE0
          ? (await env.DB.prepare('SELECT COUNT(*) c FROM chapters WHERE novel_id=?').bind(mt[1]).first()).c
          : (await env.DB.prepare('SELECT COUNT(*) c FROM chapters WHERE novel_id=? AND (publish_at IS NULL OR publish_at<=?)').bind(mt[1], Date.now()).first()).c;
        let tr_missing = 0;
        if (LG && LG !== n.lang && !can_edit) { const h = await env.DB.prepare('SELECT COUNT(*) c FROM chapter_tr WHERE novel_id=? AND lang=? AND body IS NOT NULL AND body<>\'\'').bind(mt[1], LG).first(); tr_missing = Math.max(0, chapters_total - (h ? h.c : 0)); }
        const gres = await env.DB.prepare('SELECT genre FROM novel_genres WHERE novel_id=?').bind(mt[1]).all();   // تصنيفات الرواية (حتى 7)
        const auv = n.author_id ? effSub(await env.DB.prepare('SELECT role,pro,pro_tier,pro_until,next_tier,next_until FROM users WHERE id=?').bind(n.author_id).first()) : null;   // لعرض نسبة الدعم الصحيحة (VIP 85/15)
        nn = Object.assign({}, nn, { author_admin: !!(auv && auv.role === 'admin') });   // علم عرض فقط لشارة VIP 10 (بأمر المالك 30-11)
        // التقييمات (1-10): المتوسط والعدد يُحسبان لحظياً، وتقييم المستخدم الحالي إن وجد (بأمر المالك 1-12 14:12)
        const rts = await env.DB.prepare('SELECT AVG(score) a, COUNT(*) c FROM ratings WHERE novel_id=?').bind(mt[1]).first();
        let my_rate = null;
        if (user) { const mr = await env.DB.prepare('SELECT score FROM ratings WHERE user_id=? AND novel_id=?').bind(user.id, mt[1]).first(); my_rate = mr ? mr.score : null; }
        return json({ novel: nn, chapters: cc, chapters_total, chapters_next, fav, can_edit, author_vip: !!(auv && tierRank(auv) >= 4), author_share: Math.round((1 - supportCut(auv)) * 1000) / 10, tr_missing, tr_price: TR_PRICE, tr_lang: LG, genres: gres.results.length ? gres.results.map(x => x.genre) : (n.genre ? [n.genre] : []), rating: { avg: rts && rts.a ? Math.round(rts.a * 10) / 10 : null, count: (rts && rts.c) || 0, my: my_rate } });
      }
      if (p === '/api/imp/translation' && m === 'GET') {
        { const _b = await bucket(env, 'imp:' + ipKey(req.headers.get('cf-connecting-ip') || 'x'), 30, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }   // مراجعة الرقم الثاني 3-12: حد معدل للتصدير مثل الاستيراد
        // تصدير النص العربي الأصلي لرواية IMPERATOR لوكيل الترجمة (قراءة فقط، برمز سر البيئة) — بأمر المالك 1-12 22:55
        const tok = String(req.headers.get('x-imp-token') || '');
        if (!env.IMP_TOKEN || !(await seq(tok, String(env.IMP_TOKEN)))) return json({ error: 'forbidden' }, 403);   // الرمز في سر البيئة IMP_TOKEN فقط (تدوير 2-12)
        const nid = url.searchParams.get('novel_id') || '';
        if (!IMP_NOVELS.includes(nid)) return json({ error: 'bad' }, 400);
        const nv = await env.DB.prepare('SELECT title,synopsis FROM novels WHERE id=?').bind(nid).first();
        if (!nv) return json({ error: 'not_found' }, 404);
        const cs = await env.DB.prepare('SELECT n,title,body FROM chapters WHERE novel_id=? ORDER BY n').bind(nid).all();
        const trn = await env.DB.prepare('SELECT n,lang FROM chapter_tr WHERE novel_id=? AND body IS NOT NULL').bind(nid).all();
        const ntr = await env.DB.prepare('SELECT lang FROM novel_tr WHERE novel_id=?').bind(nid).all();
        return json({ ok: true, novel: nv, chapters: cs.results || [], have_tr: trn.results || [], have_novel_tr: (ntr.results || []).map(r => r.lang) });
      }
      if (p === '/api/imp/translation' && m === 'POST') {
        // استيراد ترجمة فصل كتبها وكيل الموقع بنفسه (بالمعنى): مسموح فقط لرواية IMPERATOR، ومحمي برمز سر البيئة IMP_TOKEN
        { const _b = await bucket(env, 'imp:' + ipKey(req.headers.get('cf-connecting-ip') || 'x'), 30, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }   // الجولة 15 P3: حد معدل حتى مع الرمز
        const tok = String(req.headers.get('x-imp-token') || '');
        if (!env.IMP_TOKEN || !(await seq(tok, String(env.IMP_TOKEN)))) return json({ error: 'forbidden' }, 403);   // الرمز في سر البيئة IMP_TOKEN فقط (تدوير 2-12)
        const b = await body(req);
        const nid = String(b.novel_id || ''), num = +b.n, lg = String(b.lang || '');
        if (!IMP_NOVELS.includes(nid) || !TR_LANGS[lg] || lg === 'ar') return json({ error: 'bad' }, 400);
        // نطاق «meta»: استيراد عنوان الرواية ونبذتها المترجمين إلى novel_tr (بأمر المالك 1-12 22:55)
        if (b.scope === 'meta') {
          const mt2 = String(b.title || '').trim(), ms = String(b.synopsis || '').trim();
          if (!mt2 || !ms || ms.length > 20000) return json({ error: 'bad_body' }, 400);
          const exm = await env.DB.prepare('SELECT 1 x FROM novel_tr WHERE novel_id=? AND lang=?').bind(nid, lg).first();
          if (exm && !b.replace) return json({ error: 'exists' }, 409);
          await env.DB.prepare('INSERT OR REPLACE INTO novel_tr(novel_id,lang,title,synopsis) VALUES(?,?,?,?)').bind(nid, lg, mt2, ms).run();
          return json({ ok: true, scope: 'meta', replaced: !!exm });
        }
        if (!(num > 0)) return json({ error: 'bad' }, 400);
        const ch = await env.DB.prepare('SELECT 1 x FROM chapters WHERE novel_id=? AND n=?').bind(nid, num).first();
        if (!ch) return json({ error: 'not_found' }, 404);
        const tt = String(b.title || ''), bb = String(b.body || '');
        if (!bb.trim() || bb.length > 60000) return json({ error: 'bad_body' }, 400);
        await env.DB.prepare('CREATE TABLE IF NOT EXISTS chapter_tr_meta(novel_id TEXT NOT NULL, n INTEGER NOT NULL, lang TEXT NOT NULL, engine TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(novel_id,n,lang))').run();
        const ex = await env.DB.prepare('SELECT 1 x FROM chapter_tr WHERE novel_id=? AND n=? AND lang=?').bind(nid, num, lg).first();
        if (ex && !b.replace) return json({ error: 'exists' }, 409);
        await env.DB.prepare('INSERT OR REPLACE INTO chapter_tr(novel_id,n,lang,title,body) VALUES(?,?,?,?,?)').bind(nid, num, lg, tt, bb).run();
        await env.DB.prepare('INSERT OR REPLACE INTO chapter_tr_meta(novel_id,n,lang,engine,ts) VALUES(?,?,?,?,?)').bind(nid, num, lg, 'agent-by-meaning', Date.now()).run();
        return json({ ok: true, replaced: !!ex, engine: 'agent-by-meaning' });
      }
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/chapters\/(\d+)\/translate$/)) && m === 'POST') {
        // ترجمة فصل بالذكاء الاصطناعي (5 نقاط للفصل، الأدمن مجاناً)
        const b = await body(req);
        return await trHandle(req, env, user, mt[1], +mt[2], String(b.lang || ''));
      }
      // قراءة فصل: يمنع المقفول إلا للمالك أو من دفع ثمنه، ويعرض الترجمة إن وُجدت
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/chapters\/(\d+)$/)) && m === 'GET') {
        const n = await env.DB.prepare("SELECT status,author_id,lang FROM novels WHERE id=?").bind(mt[1]).first();
        if (!n) return json({ error: 'not_found' }, 404);
        // الجولة 27: حد 60 قراءة فصل في الساعة لكل زائر (بأمر المالك 3-12) ضد السحب الآلي — المالك والأدمن خارج الحد
        if (!(user && (user.role === 'admin' || user.id === n.author_id))) { const _rk = user ? 'u' + user.id : ip; const _rd = await slideLimit(env, _rk, 60, 3600e3); if (!_rd.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_rd.retry) }); }
        const num = +mt[2];
        if (n.status !== 'published' && !(user && (user.id === n.author_id))) return json({ error: 'not_found' }, 404);
        
        const c = await env.DB.prepare('SELECT n,title,body,locked,lock_until,publish_at FROM chapters WHERE novel_id=? AND n=?').bind(mt[1], num).first();
        if (!c) return json({ error: 'not_found' }, 404);
        if (c.publish_at && c.publish_at > Date.now() && !(user && user.id === n.author_id)) return json({ error: 'not_found' }, 404);   // الفصل المجدول غير موجود للقراء بعد — بأمر المالك 2-12 (16:56)
        delete c.publish_at;
        if (c.lock_until && c.lock_until > Date.now() && !(user && user.id === n.author_id)) {   // القفل المؤقت (بأمر المالك 30-11 15:14): لا يقرأه أحد غير المالك حتى موعد الفتح، حتى من دفع ثمن الفصل سابقاً، ويفتح تلقائياً بعده
          return json({ error: 'time_locked', until: c.lock_until }, 403);
        }
        if (c.locked && !(user && user.id === n.author_id)) {   // المالك فقط يقرأ مجاناً، حتى الأدمن يدفع
          const pr = await env.DB.prepare('SELECT points_price FROM chapters WHERE novel_id=? AND n=?').bind(mt[1], num).first();
          const un = user ? await env.DB.prepare('SELECT 1 x FROM chapter_unlocks WHERE user_id=? AND novel_id=? AND n=?').bind(user.id, mt[1], num).first() : null;
          if (!un) return json({ error: 'locked', price: pr ? pr.points_price : 0 }, 403);
        }
        delete c.locked; delete c.lock_until;
        let translated = false;
        if (LG && !(user && user.id === n.author_id)) { try { const rb2 = await env.DB.batch([env.DB.prepare('UPDATE tr_paid SET read=1 WHERE novel_id=? AND n=? AND lang=? AND read=0').bind(mt[1], num, LG), env.DB.prepare('SELECT title,body FROM chapter_tr WHERE novel_id=? AND n=? AND lang=?').bind(mt[1], num, LG)]); const t = rb2[1].results && rb2[1].results[0]; if (t && t.body) { c.title = t.title || c.title; c.body = t.body; translated = true; } } catch {} }   /* علامة «قُرئت» وجلب النص في معاملة ذرية واحدة: حذف الرواية المتزامن إما يسبقهما معًا (فلا علامة قراءة بلا محتوى، ويسترد المستخدم) أو يليهما (فالمحتوى سُلّم فعلًا ولا استرداد) — الجولة 14 (تكملة المراجعة 12 P2-08) */
        if (num === 1 && n.status === 'published' && user && user.id !== n.author_id && realBrowser(req)) {
          // لا تُحسب المشاهدة هنا، بل لاحقاً في /viewed بعد تفاعل حقيقي في الصفحة
          const pk = await sha('p:' + mt[1] + ':u' + user.id + ':' + new Date().toISOString().slice(0, 10));
          await env.DB.prepare('INSERT OR IGNORE INTO view_pend(k,ts) VALUES(?,?)').bind(pk, Date.now()).run();
        }
        // تقدّم القراءة: يُحفظ أبعد فصل وصله القارئ فقط ولا يتراجع عند فتح فصل أقدم
        if (user) await env.DB.prepare('INSERT INTO progress(user_id,novel_id,n) VALUES(?,?,?) ON CONFLICT(user_id,novel_id) DO UPDATE SET n=MAX(progress.n,excluded.n)').bind(user.id, mt[1], num).run();
        const total = (user && user.id === n.author_id)
          ? (await env.DB.prepare('SELECT COUNT(*) c FROM chapters WHERE novel_id=?').bind(mt[1]).first()).c
          : (await env.DB.prepare('SELECT COUNT(*) c FROM chapters WHERE novel_id=? AND (publish_at IS NULL OR publish_at<=?)').bind(mt[1], Date.now()).first()).c;
        return json({ chapter: c, total, lang: n.lang, translated, tr_lang: LG });
      }
      // إضافة/إزالة رواية من المفضلة
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/fav$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        { const _nv = await env.DB.prepare("SELECT 1 x FROM novels WHERE id=? AND status='published'").bind(mt[1]).first(); if (!_nv) return json({ error: 'not_found' }, 404); }   // الجولة 15 P3: لا مفضلة لرواية غير موجودة
        const ex = await env.DB.prepare('SELECT 1 x FROM favorites WHERE user_id=? AND novel_id=?').bind(user.id, mt[1]).first();
        if (ex) await env.DB.prepare('DELETE FROM favorites WHERE user_id=? AND novel_id=?').bind(user.id, mt[1]).run();
        else await env.DB.prepare('INSERT INTO favorites(user_id,novel_id) VALUES(?,?)').bind(user.id, mt[1]).run();
        return json({ fav: !ex });
      }
      // لوحة المستخدم: رواياته وإحصاءاته
      if (p === '/api/dashboard') {
        if (!user) return json({ error: 'login_required' }, 401);
        const fav = await env.DB.prepare('SELECT n.id,n.title,n.author_name,n.cover,n.is_test,(SELECT COUNT(*) FROM chapters c WHERE c.novel_id=n.id) chapters,(SELECT CASE WHEN u.role=\'admin\' THEN 1 ELSE 0 END FROM users u WHERE u.id=n.author_id) AS author_admin FROM favorites f JOIN novels n ON n.id=f.novel_id WHERE f.user_id=? AND n.status=\'published\'').bind(user.id).all();
        const prog = await env.DB.prepare('SELECT n.id,n.title,n.author_name,n.cover,n.is_test,p.n,(SELECT COUNT(*) FROM chapters c WHERE c.novel_id=n.id) chapters,(SELECT CASE WHEN u.role=\'admin\' THEN 1 ELSE 0 END FROM users u WHERE u.id=n.author_id) AS author_admin FROM progress p JOIN novels n ON n.id=p.novel_id WHERE p.user_id=? AND n.status=\'published\'').bind(user.id).all();
        const mine = await env.DB.prepare('SELECT id,title,author_name,cover,is_test,status,views,(SELECT COUNT(*) FROM chapters c WHERE c.novel_id=novels.id) chapters FROM novels WHERE author_id=?').bind(user.id).all();
        const full = await env.DB.prepare('SELECT created FROM users WHERE id=?').bind(user.id).first();
        user.created = full ? full.created : null;
        return json({ user, favorites: fav.results, progress: prog.results, novels: mine.results });
      }
      // احتساب مشاهدة حقيقية بعد فحوص الحماية (حساب عمره 24 ساعة، تفاعل، حدود معدل)
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/viewed$/)) && m === 'POST') {
        if (!user) return json({ counted: false, reason: 'login' });
        if (!realBrowser(req)) return json({ counted: false, reason: 'client' });
        const nv = await env.DB.prepare("SELECT id,author_id,status FROM novels WHERE id=?").bind(mt[1]).first();
        if (!nv || nv.status !== 'published' || !nv.author_id || nv.author_id === user.id) return json({ counted: false, reason: 'n/a' });
        const row = await env.DB.prepare('SELECT created FROM users WHERE id=?').bind(user.id).first();
        if (!row || Date.now() - row.created < MIN_ACCOUNT_AGE) return json({ counted: false, reason: 'account_age' });
        const _bv = await bucket(env, 'vw:' + user.id, 20, 3600e3); const _bi = _bv.ok ? await bucket(env, 'vi:' + ip, 40, 3600e3) : { ok: false }; if (!_bv.ok || !_bi.ok) return json({ counted: false, reason: 'rate' });
        const day = new Date().toISOString().slice(0, 10);
        const pk = await sha('p:' + mt[1] + ':u' + user.id + ':' + day);
        const pend = await env.DB.prepare('SELECT ts FROM view_pend WHERE k=?').bind(pk).first();
        if (!pend || Date.now() - pend.ts < 8000 || Date.now() - pend.ts > 3600e3) return json({ counted: false, reason: 'too_fast' });
        await env.DB.prepare('DELETE FROM view_pend WHERE k=?').bind(pk).run();
        const vk = await sha('v:' + mt[1] + ':u' + user.id + ':' + day);
        const ins = await env.DB.prepare('INSERT OR IGNORE INTO view_log(k,day) VALUES(?,?)').bind(vk, day).run();
        if (!(ins.meta && ins.meta.changes > 0)) return json({ counted: false, reason: 'dup' });
        const up = await env.DB.prepare('UPDATE novels SET views=views+1 WHERE id=? RETURNING views,author_id').bind(mt[1]).first();
        if (up && up.author_id && up.views % 100 === 0) await env.DB.batch([env.DB.prepare('UPDATE users SET points=points+1 WHERE id=?').bind(up.author_id), env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) VALUES(?,?,?,?)').bind(up.author_id, 1, 'view_reward', Date.now())]);
        await env.DB.prepare('INSERT INTO novel_views_day(novel_id,day,n) VALUES(?,?,1) ON CONFLICT(novel_id,day) DO UPDATE SET n=n+1').bind(mt[1], day).run();   // سلسلة المشاهدات اليومية للوحة المتابعة (30-11)
        await env.DB.prepare('DELETE FROM view_log WHERE day<?').bind(new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10)).run();
        await env.DB.prepare('DELETE FROM view_pend WHERE ts<?').bind(Date.now() - 864e5).run();
        return json({ counted: true });
      }
      // دعم الكاتب بنقاط: حصة الموقع 30% (تُقرَّب لأعلى) والباقي للمالك
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/support$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        { const _b = await bucket(env, 'sp:' + user.id, 20, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const amt = Number(b.amount);
        if (!Number.isSafeInteger(amt) || amt < 2) return json({ error: 'bad_amount' }, 400);   // لا حد أقصى للدعم غير رصيد المرسل
        const nv = await env.DB.prepare("SELECT id,title,author_id,status FROM novels WHERE id=?").bind(mt[1]).first();
        if (!nv || nv.status !== 'published' || !nv.author_id) return json({ error: 'not_found' }, 404);
        if (nv.author_id === user.id) return json({ error: 'own_novel' }, 400);
        if (user.role !== 'admin' && Date.now() - (user.created || 0) < MIN_ACCOUNT_AGE) return json({ error: 'too_new' }, 403);   // الجولة 15 P1: لا دعم من حساب أحدث من 24 ساعة (حماية من تفريغ مكافآت الترحيب) — الجولة 26: الأدمن مستثنى (حسابه يُنشأ عند أول دخول فيُحجب 24 ساعة بلا داعٍ)
        { const _pd = await env.DB.prepare("SELECT COALESCE(SUM(amount),0) s FROM transfers WHERE from_id=? AND to_id=? AND kind='support' AND ts>=?").bind(user.id, nv.author_id, Date.now() - 864e5).first(); if ((_pd ? _pd.s : 0) + amt > 5000) return json({ error: 'pair_cap' }, 429); }   // الجولة 15 P1: سقف 5000 نقطة يومياً لكل زوج مرسل/كاتب
        // منع تكرار طلب الدعم بنفس المفتاح — المراجعة 3 P1-04
        if (!(b && typeof b.req_key === 'string' && /^[\w-]{8,64}$/.test(b.req_key))) return json({ error: 'key_required' }, 400);   // المفتاح إلزامي في المسارات المالية — المراجعة 7 P2
        { const iw = await idemWrap(env, b, user.id, 'support', mt[1]+'|'+String(b.amount||'')); if (iw.conflict) return json({ error: 'idempotency_conflict' }, 409); if (iw.hit === 'PENDING') return json({ error: 'in_progress' }, 409); if (iw.hit) return json({ ...iw.hit, dedup: true }); var iks = iw.k, iwo = iw.o; }
        // الجولة 24: نمط LEDG — قيد خصم الداعم في الدفتر أولاً هو المحكِّم (حارس الرصيد + سقف الزوج + مفتاح idem في عبارة واحدة)، وكل قيد بعده مشروط بوجوده بمرجع فريد، وحصة الكاتب تُحسب داخل SQL من الكسر الحالي بلا قراءة مسبقة ولا حلقة إعادة (إصلاح P0 مراجعة r23: حارس الكسر كان يكسر القيود بصمت وكل إعادة كانت تمنح الكاتب مجدداً بلا خصم)
        const nowS = Date.now();
        const au = effSub(await env.DB.prepare('SELECT role,pro,pro_tier,pro_until,next_tier,next_until,frac FROM users WHERE id=?').bind(nv.author_id).first());
        const cut = supportCut(au);   // حصة الموقع 30% لغير VIP، ولكُتّاب VIP حسب باقتهم من 20% حتى 0% (بأمر المالك 1-12)
        const RATIO = 1 - cut;
        const outS = { ok: true, spent: user.role === 'admin' ? 0 : amt, credited: splitShare(amt, cut, au && au.frac).credited };   // credited لعرض الرد فقط — القيد الفعلي يُحسب داخل SQL والدفتر هو المرجع
        const CAPX = " AND (SELECT COALESCE(SUM(amount),0) FROM transfers WHERE from_id=? AND to_id=? AND kind='support' AND ts>=?) + ? <= 5000";   // سقف 5000 نقطة يومياً لكل زوج مرسل/كاتب داخل المعاملة (الجولة 15 P1)
        const gC = [user.id, nv.author_id, nowS - 864e5, amt];
        const refS = 'sp' + rnd(14);
        try {
          if (user.role === 'admin') {
            // الأدمن لا يُخصم منه: محكِّمه قيد حصة الكاتب بمرجع فريد (+ حارس idem)، وكل قيد بعده مشروط بوجوده
            const LEDA = "EXISTS(SELECT 1 FROM points_ledger WHERE user_id=? AND kind='support_credit' AND ref=? AND ts=?)";
            const gA = [nv.author_id, refS, nowS];
            const sa = [
              env.DB.prepare("INSERT INTO points_ledger(user_id,delta,kind,ts,ref) SELECT u.id, CAST(?*?+u.frac+1e-9 AS INTEGER), 'support_credit', ?, ? FROM users u WHERE u.id=?" + (iks ? ' AND EXISTS(SELECT 1 FROM idem WHERE k=? AND owner=?)' : '')).bind(amt, RATIO, nowS, refS, nv.author_id, ...(iks ? [iks, iwo] : [])),
              env.DB.prepare("INSERT INTO transfers(from_id,to_id,amount,ts,kind,credited,novel_id) SELECT ?,?,?,?, 'support', CAST(?*?+u.frac+1e-9 AS INTEGER), ? FROM users u WHERE u.id=? AND " + LEDA).bind(user.id, nv.author_id, amt, nowS, amt, RATIO, nv.id, nv.author_id, ...gA),
              env.DB.prepare('UPDATE users SET points=points+CAST(?*?+frac+1e-9 AS INTEGER), frac=(?*?+frac)-CAST(?*?+frac+1e-9 AS INTEGER) WHERE id=? AND ' + LEDA).bind(amt, RATIO, amt, RATIO, amt, RATIO, nv.author_id, ...gA)
            ];
            if (iks) sa.push(env.DB.prepare('UPDATE idem SET result=? WHERE k=? AND owner=? AND ' + LEDA).bind(JSON.stringify(outS), iks, iwo, ...gA));
            const ra = await env.DB.batch(sa);
            if (!(ra[0].meta && ra[0].meta.changes > 0)) { await idemFail(env, iks, iwo); return json({ error: 'state_changed' }, 409); }
            return json(outS);
          }
          const LEDG = "EXISTS(SELECT 1 FROM points_ledger WHERE user_id=? AND kind='support' AND ref=? AND ts=?)";
          const gL = [user.id, refS, nowS];
          const GS = 'EXISTS(SELECT 1 FROM users WHERE id=? AND points>=?)' + CAPX + (iks ? ' AND EXISTS(SELECT 1 FROM idem WHERE k=? AND owner=?)' : '');
          const gS = [user.id, amt, ...gC, ...(iks ? [iks, iwo] : [])];
          const sb = [
            env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts,ref) SELECT ?,?,?,?,? WHERE ' + GS).bind(user.id, -amt, 'support', nowS, refS, ...gS),
            env.DB.prepare('UPDATE users SET points=points-? WHERE id=? AND points>=?' + CAPX + ' AND ' + LEDG).bind(amt, user.id, amt, ...gC, ...gL),
            env.DB.prepare("INSERT INTO points_ledger(user_id,delta,kind,ts,ref) SELECT u.id, CAST(?*?+u.frac+1e-9 AS INTEGER), 'support_credit', ?, ? FROM users u WHERE u.id=? AND " + LEDG).bind(amt, RATIO, nowS, refS + 'a', nv.author_id, ...gL),
            env.DB.prepare("INSERT INTO transfers(from_id,to_id,amount,ts,kind,credited,novel_id) SELECT ?,?,?,?, 'support', CAST(?*?+u.frac+1e-9 AS INTEGER), ? FROM users u WHERE u.id=? AND " + LEDG).bind(user.id, nv.author_id, amt, nowS, amt, RATIO, nv.id, nv.author_id, ...gL),
            env.DB.prepare('UPDATE users SET points=points+CAST(?*?+frac+1e-9 AS INTEGER), frac=(?*?+frac)-CAST(?*?+frac+1e-9 AS INTEGER) WHERE id=? AND ' + LEDG).bind(amt, RATIO, amt, RATIO, amt, RATIO, nv.author_id, ...gL)
          ];
          if (iks) sb.push(env.DB.prepare('UPDATE idem SET result=? WHERE k=? AND owner=? AND ' + LEDG).bind(JSON.stringify(outS), iks, iwo, ...gL));
          const rs = await env.DB.batch(sb);
          if (!(rs[0].meta && rs[0].meta.changes > 0)) {   // المحكِّم رفض: لم يُطبق أي قيد — ميّز السبب للرد
            const _pc = await env.DB.prepare("SELECT COALESCE(SUM(amount),0) s FROM transfers WHERE from_id=? AND to_id=? AND kind='support' AND ts>=?").bind(user.id, nv.author_id, nowS - 864e5).first();
            await idemFail(env, iks, iwo);
            if ((_pc ? _pc.s : 0) + amt > 5000) return json({ error: 'pair_cap' }, 429);
            return json({ error: 'insufficient_points' }, 402);
          }
        } catch (e) { await idemFail(env, iks, iwo); return json({ error: 'failed' }, 500); }
        return json(outS);
      }
      // تحويل نقاط بين الحسابات (للأدمن أو Pro) بحد وحيد هو رصيد المرسل
      if (p === '/api/transfer' && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        const isAdm = user.role === 'admin';
        if (!isAdm && tierRank(user) < 1) return json({ error: 'pro_only' }, 403);
        { const _b = await bucket(env, 'tr:' + user.id, 30, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const amt = Number(b.amount);
        if (!Number.isSafeInteger(amt) || amt < 1) return json({ error: 'bad_amount' }, 400);   // لا حد أقصى للتحويل غير رصيد المرسل (عدد صحيح فقط)
        const toName = String(b.to || '').trim();
        const rcp = toName ? await env.DB.prepare('SELECT id,username FROM users WHERE lower(username)=lower(?)').bind(toName).first() : null;
        if (!rcp) return json({ error: 'no_user' }, 404);
        if (rcp.id === user.id) return json({ error: 'self' }, 400);
        // منع تكرار طلب التحويل بنفس المفتاح — المراجعة 3 P1-04
        if (!(b && typeof b.req_key === 'string' && /^[\w-]{8,64}$/.test(b.req_key))) return json({ error: 'key_required' }, 400);
        { const iw = await idemWrap(env, b, user.id, 'transfer', String(b.to||'')+'|'+String(b.amount||'')); if (iw.conflict) return json({ error: 'idempotency_conflict' }, 409); if (iw.hit === 'PENDING') return json({ error: 'in_progress' }, 409); if (iw.hit) return json({ ...iw.hit, dedup: true }); var ikt = iw.k, iwo = iw.o; }
        // معاملة واحدة مشروطة برصيد المرسل وملكية الطلب للمفتاح، الخصم آخراً — المراجعة 5 P1-04
        const G3 = (!isAdm ? 'EXISTS(SELECT 1 FROM users WHERE id=? AND points>=?)' : '1=1') + (ikt ? ' AND EXISTS(SELECT 1 FROM idem WHERE k=? AND owner=?)' : '');
        const gC = [...(!isAdm ? [user.id, amt] : []), ...(ikt ? [ikt, iwo] : [])];
        const outT = { ok: true, to: rcp.username, amount: amt };
        try {
          const tb = [
            env.DB.prepare('UPDATE users SET points=points+? WHERE id=? AND ' + G3).bind(amt, rcp.id, ...gC),
            env.DB.prepare('INSERT INTO transfers(from_id,to_id,amount,ts,kind,credited) SELECT ?,?,?,?,?,? WHERE ' + G3).bind(user.id, rcp.id, amt, Date.now(), 'transfer', amt, ...gC),
            env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT ?,?,?,? WHERE ' + G3).bind(rcp.id, amt, 'transfer_in', Date.now(), ...gC)
          ];
          if (!isAdm) {
            tb.push(env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT ?,?,?,? WHERE ' + G3).bind(user.id, -amt, 'transfer_out', Date.now(), ...gC));
            tb.push(env.DB.prepare('UPDATE users SET points=points-? WHERE id=? AND points>=?' + (ikt ? ' AND EXISTS(SELECT 1 FROM idem WHERE k=? AND owner=?)' : '')).bind(amt, user.id, amt, ...(ikt ? [ikt, iwo] : [])));
          }
          // نتيجة المفتاح أولاً داخل المعاملة وبنفس الحارس — المراجعة 5 P1-04
          if (ikt) tb.unshift(env.DB.prepare('UPDATE idem SET result=? WHERE k=? AND owner=? AND ' + G3).bind(JSON.stringify(outT), ikt, iwo, ...gC));
          const dT = tb.length - 1;
          const rt = await env.DB.batch(tb);
          if (!isAdm && !(rt[dT].meta && rt[dT].meta.changes > 0)) { await idemFail(env, ikt, iwo); return json({ error: 'insufficient_points' }, 402); }
        } catch (e) { await idemFail(env, ikt, iwo); return json({ error: 'failed' }, 500); }
        return json(outT);
      }
      // لوحة المتابعة: مؤشرات آخر 24 ساعة/7/28 يومًا من بيانات حقيقية فقط مع مقارنة بالفترة السابقة + قسم للأدمن (بأمر المالك 30-11 15:55)
      if (p === '/api/my/stats' && m === 'GET') {
        if (!user) return json({ error: 'login_required' }, 401);
        const days = Math.min(28, Math.max(1, parseInt(url.searchParams.get('p') || '1', 10) || 1));
        const now = Date.now(), cut = now - days * 864e5, prevCut = cut - days * 864e5;
        const ds = t => new Date(t).toISOString().slice(0, 10);
        const mine = await env.DB.prepare('SELECT id,views FROM novels WHERE author_id=?').bind(user.id).all();
        const ids = (mine.results || []).map(r => r.id);
        const totViews = (mine.results || []).reduce((a, r) => a + (r.views || 0), 0);
        const ph = ids.length ? ids.map(() => '?').join(',') : "''";
        const one = async (sql, ...a) => { const r = await env.DB.prepare(sql).bind(...a).first(); return r && r.c ? r.c : 0; };
        // المشاهدات حسب الفترة: عدّاد novel_views_day يغطي كل الأيام (يُحدَّث مع كل مشاهدة محسوبة) — الجولة 15 P1: استعلام واحد بدل إعادة اشتقاق بصمات view_log لكل رواية×مستخدم×يوم (كان O(روايات×مستخدمين) عملية SHA لكل طلب)
        const VD = {};
        if (ids.length) {
          const r1 = await env.DB.prepare('SELECT day,SUM(n) n FROM novel_views_day WHERE novel_id IN (' + ph + ') GROUP BY day').bind(...ids).all();
          (r1.results || []).forEach(r => { VD[r.day] = (VD[r.day] || 0) + r.n; });
        }
        const viewsW = (a, b) => { let v = 0; const t0 = Date.parse(ds(a) + 'T00:00:00Z'), t1 = Date.parse(ds(b - 1) + 'T00:00:00Z'); for (let t = t0; t <= t1; t += 864e5) { const d = ds(t); if (VD[d]) v += VD[d]; } return v; };  // النافذة تشمل كل الأيام التي تلمسها (دقة يومية)
        const supW = (a, b) => one("SELECT COALESCE(SUM(credited),0) c FROM transfers WHERE to_id=? AND kind='support' AND ts>=? AND ts<?", user.id, a, b);
        const topW = (a, b) => one("SELECT COALESCE(SUM(points),0) c FROM topup_requests WHERE user_id=? AND status='confirmed' AND ts>=? AND ts<?", user.id, a, b);
        const spendW = (a, b) => one('SELECT COALESCE(-SUM(delta),0) c FROM points_ledger WHERE user_id=? AND delta<0 AND ts>=? AND ts<?', user.id, a, b);   // الجولة 15: الدفتر وحده مصدر الإنفاق — كل مسار يكتب قيداً سالباً واحداً (الفتح والدعم والباقات كانت تُحسب مرتين وثلاثاً)
        const unlW = (a, b) => one('SELECT COUNT(*) c FROM chapter_unlocks WHERE user_id=? AND ts>=? AND ts<?', user.id, a, b);
        const win = async a => ({ views: await viewsW(a, a + days * 864e5), support: await supW(a, a + days * 864e5), topup: await topW(a, a + days * 864e5), spend: await spendW(a, a + days * 864e5), unlocks: await unlW(a, a + days * 864e5) });
        const cur = await win(cut), prev = await win(prevCut);
        const srs = { results: (() => { const o = []; for (let i = 13; i >= 0; i--) { const d = ds(now - i * 864e5); o.push({ day: d, n: VD[d] || 0 }); } return o; })() };
        let admin = null;
        if (user.role === 'admin') admin = {
          visits: await one('SELECT COALESCE(SUM(n),0) c FROM visits WHERE day>=?', ds(cut)),
          visits_prev: await one('SELECT COALESCE(SUM(n),0) c FROM visits WHERE day>=? AND day<?', ds(prevCut), ds(cut)),
          users_new: await one('SELECT COUNT(*) c FROM users WHERE created>=?', cut),
          support_all: await one("SELECT COALESCE(SUM(amount),0) c FROM transfers WHERE kind='support' AND ts>=?", cut),
          topup_pending: await one("SELECT COUNT(*) c FROM topup_requests WHERE status='pending'", ),
          topup_pending_points: await one("SELECT COALESCE(SUM(points),0) c FROM topup_requests WHERE status='pending'")
        };
        return json({ ok: true, period: days, balance: user.points, total_views: totViews, cur, prev, series: srs.results || [], admin });
      }
      // سجل التحويلات والدعم وفتح الفصول للمستخدم
      if (p === '/api/transfers' && m === 'GET') {
        if (!user) return json({ error: 'login_required' }, 401);
        const r = await env.DB.prepare('SELECT t.id,t.amount,t.credited,t.kind,t.ts,t.from_id,t.to_id,f.username AS from_name,u.username AS to_name,n.title AS ntitle FROM transfers t JOIN users f ON f.id=t.from_id JOIN users u ON u.id=t.to_id LEFT JOIN novels n ON n.id=t.novel_id WHERE t.from_id=? OR t.to_id=? ORDER BY t.id DESC LIMIT 50').bind(user.id, user.id).all();
        // بندا «إجمالي التحويلات (الدعم)» و«الدعم المتلقي» للأدمن فقط: عمليات دعم الموقع الحقيقية بالدولار، والتجريبية (test=1) مستبعدة — بأمر المالك 1-12
        let support = null;
        if (user.role === 'admin') {
          const tt = await env.DB.prepare("SELECT COUNT(*) c, COALESCE(SUM(usd_cents),0) s FROM payments WHERE kind='site_support' AND test=0").first();
          const pr = await env.DB.prepare("SELECT COUNT(*) c, COALESCE(SUM(usd_cents),0) s FROM payments WHERE kind='site_support' AND test=0 AND status='PAID'").first();
          support = { count: tt.c || 0, total_cents: tt.s || 0, received_count: pr.c || 0, received_cents: pr.s || 0 };
        }
        return json({ transfers: r.results.map(x => ({ id: x.id, kind: x.kind || 'transfer', amount: x.amount, credited: x.credited == null ? x.amount : x.credited, ts: x.ts, dir: x.from_id === user.id ? 'out' : 'in', other: x.from_id === user.id ? x.to_name : x.from_name, novel: x.ntitle || null })), support });
      }
      // صفحة الباقات: حالة المستخدم الحالية والأسعار (بأمر المالك 30-11)
      if (p === '/api/pro' && m === 'GET') {
        // الزائر يرى الباقات والأسعار بدون تسجيل دخول (مراجعة 2-12) — التفعيل يبقى للمسجلين فقط
        if (!user) return json({ tiers: TIER_ORDER.map(t => ({ id: t, price: TIERS[t], cut: VIP_CUT[t] ?? null, free_unlock: VIP_UNLOCK[t] ?? 0 })), guest: true });
        const now = Date.now();
        const active = !!(user.pro_until > now && user.pro_tier);
        const last = await env.DB.prepare('SELECT tier,until FROM pro_activations WHERE user_id=? ORDER BY id DESC LIMIT 1').bind(user.id).first();
        return json({
          tiers: TIER_ORDER.map(t => ({ id: t, price: TIERS[t], cut: VIP_CUT[t] ?? null, free_unlock: VIP_UNLOCK[t] ?? 0 })),
          tier: active ? normTier(user.pro_tier) : null,
          until: active ? user.pro_until : null,
          legacy_pro: !!user.pro,
          last_until: !active && last ? last.until : null,
          queued: (user.next_tier && user.next_until > now) ? { tier: normTier(user.next_tier), starts: active ? user.pro_until : now, until: user.next_until } : null,   // باقة مؤجلة تبدأ بعد الحالية (قرار المالك «ب»)
          points: user.unlimited ? null : user.points,
          rank: tierRank(user)
        });
      }
      // تفعيل/تمديد/تبديل باقة بالنقاط: خصم ذري، والانتهاء = أبعد من (الآن / الانتهاء الحالي) + 30 يوماً
      if (p === '/api/pro/activate' && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        if (user.role === 'admin') return json({ error: 'admin_free' }, 400);
        { const _b = await bucket(env, 'pro:' + user.id, 10, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const tier = String(b.tier || '');
        if (!TIERS[tier]) return json({ error: 'bad_tier' }, 400);
        const price = TIERS[tier];
        // منع تكرار طلب التفعيل بنفس المفتاح — المراجعة 3 P1-04
        if (!(b && typeof b.req_key === 'string' && /^[\w-]{8,64}$/.test(b.req_key))) return json({ error: 'key_required' }, 400);
        { const iw = await idemWrap(env, b, user.id, 'pro', String(b.tier||'')); if (iw.conflict) return json({ error: 'idempotency_conflict' }, 409); if (iw.hit === 'PENDING') return json({ error: 'in_progress' }, 409); if (iw.hit) return json({ ...iw.hit, dedup: true }); var ikw = iw.k, iwo = iw.o; }   // الانتهاء يُقرأ حياً عند التكرار لأنه يُحسب داخل المعاملة — المراجعة 6
        const now = Date.now();
        // تاريخ الانتهاء يُحسب داخل قيد التحديث نفسه: تفعيلان متزامنان يتراكبان صحيحاً (شهر + شهر) — المراجعة 6 P1
        // قرار المالك 2-12 «ب»: شراء باقة أقل أثناء باقة فعّالة يؤجلها لتبدأ بعد انتهاء الحالية (وتراكم خلف مؤجلة سابقة)؛ الترقية والتجديد فوريان
        const curRank = tierRank(user), newRank = TIER_ORDER.indexOf(tier) + 1;
        const isDown = !!(user.pro_tier && user.pro_until > now && newRank < curRank);
        // قرار المالك 2-12 (٢٢:٠٥): لا شراء لأي باقة والفعّالة (أو المؤجلة) متبقي فيها أكثر من ٥ أيام — حل محل سؤال الطابور المفتوح
        const BUY_WINDOW = 5 * 864e5;
        const effEnd = Math.max(user.pro_until > now ? user.pro_until : 0, (user.next_tier && user.next_until > now) ? user.next_until : 0);
        if (effEnd - now > BUY_WINDOW) { await idemFail(env, ikw, iwo); return json({ error: 'too_early', until: effEnd, days_left: Math.ceil((effEnd - now) / 864e5) }, 400); }
        // الجولة 15 P2: حارس CAS لحالة الباقة — يرفض الشراء لو تغيّرت الفعّالة أو المؤجلة منذ قراءة الجلسة (لا دفع على حالة قديمة)
        const GA = 'EXISTS(SELECT 1 FROM users WHERE id=? AND points>=? AND COALESCE(pro_until,0)=? AND COALESCE(pro_tier,\'\')=? AND COALESCE(next_until,0)=? AND COALESCE(next_tier,\'\')=?)' + (ikw ? ' AND EXISTS(SELECT 1 FROM idem WHERE k=? AND owner=?)' : '');
        const gA = [user.pro_until | 0, user.pro_tier || '', user.next_until | 0, user.next_tier || '', ...(ikw ? [ikw, iwo] : [])];
        const outA = { ok: true, tier, until: 0, spent: price };
        if (isDown) { outA.queued = true; outA.starts = user.pro_until; }
        try {
          // الجولة 16 P0: قيد الدفتر أولاً وبحارس الحالة كاملاً، وكل قيد بعده مشروط بوجوده — فلا منح بلا خصم مهما تغيّرت الحالة أثناء الدفعة
          const LEDG = "EXISTS(SELECT 1 FROM points_ledger WHERE user_id=? AND kind='pro' AND ref=? AND ts=?)";   // الجولتان 16-17: المرجع فريد لكل طلب وبلحظته، فلا يمر قيدٌ على قيد طلب آخر ولا إعادة مفتاح قديم
          const gL = [user.id, ikw, now];
          const pa = [
            env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts,ref) SELECT ?,?,?,?,? WHERE ' + GA).bind(user.id, -price, 'pro', now, ikw, user.id, price, ...gA),
            env.DB.prepare('UPDATE users SET points=points-? WHERE id=? AND points>=? AND ' + LEDG).bind(price, user.id, price, ...gL),
            isDown
              ? env.DB.prepare('UPDATE users SET next_tier=?,next_until=MAX(COALESCE(pro_until,0),COALESCE(next_until,0))+? WHERE id=? AND ' + LEDG).bind(tier, TIER_MONTH, user.id, ...gL)
              : env.DB.prepare('UPDATE users SET pro_tier=?,pro_until=MAX(?,COALESCE(pro_until,0))+? WHERE id=? AND ' + LEDG).bind(tier, now, TIER_MONTH, user.id, ...gL),
            env.DB.prepare(isDown
              ? 'INSERT INTO pro_activations(user_id,tier,price,ts,until) SELECT ?,?,?,?,(SELECT next_until FROM users WHERE id=?) WHERE ' + LEDG
              : 'INSERT INTO pro_activations(user_id,tier,price,ts,until) SELECT ?,?,?,?,(SELECT pro_until FROM users WHERE id=?) WHERE ' + LEDG).bind(user.id, tier, price, now, user.id, ...gL)
          ];
          // نتيجة المفتاح بعد المنح داخل المعاملة نفسها ومشروطة بقيد الدفتر — المراجعة 5 P1-04 / الجولة 16
          if (ikw) pa.push(isDown
            ? env.DB.prepare("UPDATE idem SET result=json_object('ok',json('true'),'tier',?,'queued',json('true'),'starts',?,'until',(SELECT next_until FROM users WHERE id=?),'spent',?) WHERE k=? AND owner=? AND " + LEDG).bind(tier, user.pro_until, user.id, price, ikw, iwo, ...gL)
            : env.DB.prepare("UPDATE idem SET result=json_object('ok',json('true'),'tier',?,'until',(SELECT pro_until FROM users WHERE id=?),'spent',?) WHERE k=? AND owner=? AND " + LEDG).bind(tier, user.id, price, ikw, iwo, ...gL));
          const ra = await env.DB.batch(pa);
          if (!(ra[0].meta && ra[0].meta.changes > 0)) {
            await idemFail(env, ikw, iwo);
            const _pc = await env.DB.prepare('SELECT points FROM users WHERE id=?').bind(user.id).first();
            if (!_pc || _pc.points == null || _pc.points < price) return json({ error: 'insufficient_points', need: price, points: _pc && _pc.points != null ? _pc.points : 0 }, 402);
            return json({ error: 'state_changed' }, 409);   // الجولة 15: تغيّرت حالة الباقة أثناء الشراء — أعد المحاولة
          }
          let stored = null;   // الرد الأول من النتيجة المخزنة في المعاملة نفسها لا من قراءة جديدة — المراجعة 10 P3
          if (ikw) { try { const sr = await env.DB.prepare('SELECT result FROM idem WHERE k=? AND owner=?').bind(ikw, iwo).first(); if (sr && sr.result) stored = JSON.parse(sr.result); } catch {} }
          if (stored && stored.until) outA.until = stored.until;
          else { const pu = await env.DB.prepare(isDown ? 'SELECT next_until AS pro_until FROM users WHERE id=?' : 'SELECT pro_until FROM users WHERE id=?').bind(user.id).first(); outA.until = pu ? pu.pro_until : 0; }
        } catch (e) { await idemFail(env, ikw, iwo); return json({ error: 'failed' }, 500); }
        return json(outA);
      }
      // طلب شحن نقاط: يُسجَّل بحالة «قيد الانتظار» فقط — بلا بوابة دفع وبلا أي تغيير في الرصيد (بأمر المالك 30-11)
      if (p === '/api/topup' && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        { const _b = await bucket(env, 'tu:' + user.id, 5, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const usd = Number(b.amount);
        if (!Number.isInteger(usd) || usd < 1 || usd > 100) return json({ error: 'bad_amount' }, 400);
        await env.DB.prepare('INSERT INTO topup_requests(user_id,amount_usd,points,status,ts) VALUES(?,?,?,?,?)').bind(user.id, usd, usd * 1000, 'pending', Date.now()).run();
        return json({ ok: true, points: usd * 1000, status: 'pending' });
      }
      // زر «ادعم الموقع» (الزر الوحيد العامل حالياً بأمر المالك 1-12): مبلغ من 0.10 إلى 100 دولار، الخصم بالجنيه بسعر الصرف المخزن
      if (p === '/api/pay/support-site' && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        if (!['1', 'true', 'on'].includes(String(env.PAYMENTS_LIVE || '').toLowerCase())) return json({ error: 'payment_unavailable' }, 503);   // قفل صريح: الدفع الحقيقي مغلق ما لم يُفعَّل PAYMENTS_LIVE، قبل أي اتصال بالبوابة — المراجعة 12 P1-02
        { const _b = await bucket(env, 'pay:' + user.id, 10, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const cents = Number(b.usd_cents);
        if (!Number.isInteger(cents) || cents < 10 || cents > 10000) return json({ error: 'bad_amount' }, 400);
        const rate = Number(((await env.DB.prepare("SELECT v FROM settings WHERE k='usd_egp'").first()) || {}).v) || 50;
        const egp = Math.max(1, Math.round(cents * rate / 100));
        const oid = 'sp_' + rnd(16);
        // رابط الدفع يُطلب من خدمة الدفع (بايثون) عند توفرها — وهي من لا يقرر المبلغ أبداً، النظام هنا هو من حدده
        let checkout = null, ptest = 0, perr = null;
        if (env.PAY_BASE) { try { const rr = await fetch(String(env.PAY_BASE) + '/create', { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-key': String(env.PAY_SERVICE_KEY || env.INTERNAL_KEY || '') }, body: JSON.stringify({ order_id: oid, amount_egp: egp, currency: 'EGP', title: 'support' }) }); const pj = await rr.json().catch(() => null); if (rr.ok && pj) { checkout = pj.checkout_url || null; ptest = pj.test ? 1 : 0; } else if (pj && pj.error) perr = pj.error; } catch {} }
        // بأمر المالك 1-12: أي عطل في البوابة (مفاتيح ناقصة/البوابة لا تستجيب/أي خطأ) يلغي العملية كلها — لا تُنشأ عملية ولا تُضاف نقاط، ولا يوجد أي مسار تجريبي
        if (perr || !checkout) return json({ error: 'payment_unavailable' }, 503);
        await env.DB.prepare("INSERT INTO payments(order_id,user_id,kind,usd_cents,egp,points,status,created,updated,test) VALUES(?,?,?,?,?,0,'PENDING',?,?,?)").bind(oid, user.id, 'site_support', cents, egp, Date.now(), Date.now(), ptest).run();
        return json({ ok: true, order_id: oid, usd_cents: cents, amount_egp: egp, currency: 'EGP', rate, checkout_url: checkout });
      }
      // شحن النقاط عبر بوابة الدفع (بأمر المالك 1-12: «كمل الباك وخليه واقف على API بوابة الدفع»): كل 1 سنت = 10 نقاط، والرصيد لا يُضاف إلا بعد تأكيد نجاح الدفع من البوابة
      if (p === '/api/pay/topup' && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        if (!['1', 'true', 'on'].includes(String(env.PAYMENTS_LIVE || '').toLowerCase())) return json({ error: 'payment_unavailable' }, 503);   // قفل صريح: الدفع الحقيقي مغلق ما لم يُفعَّل PAYMENTS_LIVE، قبل أي اتصال بالبوابة — المراجعة 12 P1-02
        { const _b = await bucket(env, 'pay:' + user.id, 10, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const cents = Number(b.usd_cents);
        if (!Number.isInteger(cents) || cents < 100 || cents > 10000) return json({ error: 'bad_amount' }, 400);
        const rate = Number(((await env.DB.prepare("SELECT v FROM settings WHERE k='usd_egp'").first()) || {}).v) || 50;
        const egp = Math.max(1, Math.round(cents * rate / 100));
        const pts = cents * 10;
        const oid = 'tp_' + rnd(16);
        let checkout = null, ptest = 0, perr = null;
        if (env.PAY_BASE) { try { const rr = await fetch(String(env.PAY_BASE) + '/create', { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-key': String(env.PAY_SERVICE_KEY || env.INTERNAL_KEY || '') }, body: JSON.stringify({ order_id: oid, amount_egp: egp, currency: 'EGP', title: 'topup' }) }); const pj = await rr.json().catch(() => null); if (rr.ok && pj) { checkout = pj.checkout_url || null; ptest = pj.test ? 1 : 0; } else if (pj && pj.error) perr = pj.error; } catch {} }
        // بأمر المالك 1-12: أي عطل في البوابة (مفاتيح ناقصة/البوابة لا تستجيب/أي خطأ) يلغي العملية كلها — لا تُنشأ عملية ولا تُضاف نقاط، ولا يوجد أي مسار تجريبي
        if (perr || !checkout) return json({ error: 'payment_unavailable' }, 503);
        await env.DB.prepare("INSERT INTO payments(order_id,user_id,kind,usd_cents,egp,points,status,created,updated,test) VALUES(?,?,?,?,?,?,'PENDING',?,?,?)").bind(oid, user.id, 'topup', cents, egp, pts, Date.now(), Date.now(), ptest).run();
        return json({ ok: true, order_id: oid, usd_cents: cents, points: pts, checkout_url: checkout });
      }
      // حالة عملية الدفع للمستخدم صاحبها فقط
      if ((mt = p.match(/^\/api\/pay\/status\/((?:sp|tp)_[0-9a-f]{32})$/)) && m === 'GET') {
        if (!user) return json({ error: 'login_required' }, 401);
        const row = await env.DB.prepare('SELECT order_id,kind,usd_cents,egp,points,status,created,updated FROM payments WHERE order_id=? AND user_id=?').bind(mt[1], user.id).first();
        if (!row) return json({ error: 'not_found' }, 404);
        return json({ ok: true, payment: row });
      }
      const OWN = async (id) => { const nv = await env.DB.prepare('SELECT id,author_id FROM novels WHERE id=?').bind(id).first(); if (!nv) return null; return (user.id === nv.author_id) ? nv : false; };
      // تغيير غلاف الرواية (للمالك فقط)
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/cover$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        const nv = await OWN(mt[1]);
        if (nv === null) return json({ error: 'not_found' }, 404);
        if (nv === false) return json({ error: 'forbidden' }, 403);
        { const _b = await bucket(env, 'cv:' + user.id, 20, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const mm = typeof b.cover === 'string' && b.cover.length < 450000 && b.cover.match(/^data:image\/jpeg;base64,([A-Za-z0-9+\/=]+)$/);
        if (!mm || !mm[1].startsWith('/9j/')) return json({ error: 'bad_cover' }, 400);
        await env.DB.batch([
          env.DB.prepare('INSERT OR REPLACE INTO covers(novel_id,mime,data) VALUES(?,?,?)').bind(nv.id, 'image/jpeg', mm[1]),
          env.DB.prepare('UPDATE novels SET cover=? WHERE id=?').bind('/api/covers/' + nv.id + '?v=' + Date.now(), nv.id)
        ]);
        return json({ ok: true });
      }
      // تقييم رواية من 1-10 أو حذف التقييم (score=0): للمسجلين فقط، بحساب عمره 24 ساعة فأكثر، وبعد فتح فصل واحد على الأقل من الرواية، والكاتب ممنوع يقيّم روايته (بأمر المالك 1-12 14:12)
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/rate$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        const nv = await env.DB.prepare('SELECT id,author_id FROM novels WHERE id=?').bind(mt[1]).first();
        if (!nv) return json({ error: 'not_found' }, 404);
        if (user.id === nv.author_id) return json({ error: 'own_novel' }, 403);
        { const _b = await bucket(env, 'rt:' + user.id, 20, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const uc = await env.DB.prepare('SELECT created FROM users WHERE id=?').bind(user.id).first();
        if (!uc || Date.now() - uc.created < MIN_ACCOUNT_AGE) return json({ error: 'account_age' }, 403);
        const b = await body(req);
        const score = Number(b.score);
        if (score === 0) { await env.DB.prepare('DELETE FROM ratings WHERE user_id=? AND novel_id=?').bind(user.id, mt[1]).run(); return json({ ok: true, removed: true }); }
        if (!Number.isInteger(score) || score < 1 || score > 10) return json({ error: 'bad_score' }, 400);
        if (!(await env.DB.prepare('SELECT 1 x FROM progress WHERE user_id=? AND novel_id=?').bind(user.id, mt[1]).first())) return json({ error: 'read_required' }, 403);
        await env.DB.prepare('INSERT INTO ratings(user_id,novel_id,score,ts) VALUES(?,?,?,?) ON CONFLICT(user_id,novel_id) DO UPDATE SET score=excluded.score,ts=excluded.ts').bind(user.id, mt[1], score, Date.now()).run();
        const r2 = await env.DB.prepare('SELECT AVG(score) a, COUNT(*) c FROM ratings WHERE novel_id=?').bind(mt[1]).first();
        return json({ ok: true, avg: r2 && r2.a ? Math.round(r2.a * 10) / 10 : null, count: (r2 && r2.c) || 0, my: score });
      }
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/delete$/)) && m === 'POST') {
        // حذف رواية: للمالك فقط على روايته (السبب اختياري)، وللأدمن على أي رواية (السبب إجباري) — لا يحق لأي مستخدم آخر الحذف (بأمر المالك 30-11 18:23). يُسجَّل كل حذف في deletion_log.
        if (!user) return json({ error: 'login_required' }, 401);
        const nv = await env.DB.prepare('SELECT id,title,author_id FROM novels WHERE id=?').bind(mt[1]).first();
        if (!nv) return json({ error: 'not_found' }, 404);
        const isOwner = user.id === nv.author_id;
        if (!isOwner && user.role !== 'admin') return json({ error: 'forbidden' }, 403);
        { const _b = await bucket(env, 'dl:' + user.id, 10, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const reason = String(b.reason || '').trim().slice(0, 500);
        if (!isOwner && user.role === 'admin' && !reason) return json({ error: 'reason_required' }, 400);
        // حذف الرواية وكل تبعاتها في معاملة واحدة: لا بيانات يتيمة عند فشل منتصف الحذف — الجولة 15: قيد deletion_log داخل المعاملة نفسها، فلا حذف بلا سجل ولا سجل بلا حذف
        await env.DB.batch([env.DB.prepare('INSERT INTO deletion_log(novel_id,title,author_id,deleted_by,deleted_by_role,reason,ts) VALUES(?,?,?,?,?,?,?)').bind(nv.id, nv.title, nv.author_id, user.id, isOwner ? 'owner' : 'admin', reason || null, Date.now())].concat(trCancelStmts(env, nv.id), NOVEL_DEP_TABLES.map(t => env.DB.prepare('DELETE FROM ' + t + ' WHERE novel_id=?').bind(nv.id)), [env.DB.prepare('DELETE FROM novels WHERE id=?').bind(nv.id)]));
        await trCancelFinish(env, nv.id);
        return json({ ok: true });
      }
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/synopsis$/)) && m === 'POST') {
        // تعديل النبذة: للمالك فقط (الأدمن لا يملك صلاحية على رواية غيره)
        if (!user) return json({ error: 'login_required' }, 401);
        if (!user) return json({ error: 'login_required' }, 401);
        const nv = await OWN(mt[1]);
        if (nv === null) return json({ error: 'not_found' }, 404);
        if (nv === false) return json({ error: 'forbidden' }, 403);
        { const _b = await bucket(env, 'sy:' + user.id, 30, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const syn = String(b.synopsis || '').trim().slice(0, 2000);
        await env.DB.prepare('UPDATE novels SET synopsis=? WHERE id=?').bind(syn, nv.id).run();
        return json({ ok: true });
      }
      // تغيير اسم الرواية (للمالك فقط)
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/rename$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        if (!user) return json({ error: 'login_required' }, 401);
        const nv = await OWN(mt[1]);
        if (nv === null) return json({ error: 'not_found' }, 404);
        if (nv === false) return json({ error: 'forbidden' }, 403);
        { const _b = await bucket(env, 'rn:' + user.id, 30, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const title = String(b.title || '').trim().slice(0, 120);
        if (!title) return json({ error: 'bad_input' }, 400);
        await env.DB.prepare('UPDATE novels SET title=? WHERE id=?').bind(title, nv.id).run();
        return json({ ok: true, title });
      }
      // حالة الرواية: مستمرة 0 / مكتملة 1 / متوقفة 2 — للمالك فقط؛ تعديل المالك 2-12 (16:56) لثلاث حالات
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/completed$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        if (!user) return json({ error: 'login_required' }, 401);
        const nv = await OWN(mt[1]);
        if (nv === null) return json({ error: 'not_found' }, 404);
        if (nv === false) return json({ error: 'forbidden' }, 403);
        { const _b = await bucket(env, 'cm:' + user.id, 30, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const _cv = +b.completed; const cv = (_cv === 1 || _cv === 2) ? _cv : 0;
        await env.DB.prepare('UPDATE novels SET completed=? WHERE id=?').bind(cv, nv.id).run();
        return json({ ok: true, completed: cv });
      }
      // صفحة الجدولة: بيانات المالك (باقة Max فأعلى، الأدمن وصول كامل) — بأمر المالك 2-12 (16:58)
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/schedule$/)) && m === 'GET') {
        if (!user) return json({ error: 'login_required' }, 401);
        const nv = await OWN(mt[1]);
        if (nv === null) return json({ error: 'not_found' }, 404);
        if (nv === false) return json({ error: 'forbidden' }, 403);
        const sp = schedPlan(user);
        if (!sp) return json({ error: 'plan_required' }, 403);
        const nw = Date.now();
        const nvd = await env.DB.prepare('SELECT completed,next_drop,sched_tz FROM novels WHERE id=?').bind(nv.id).first();
        const pend = await env.DB.prepare('SELECT n,title,publish_at,points_price,locked FROM chapters WHERE novel_id=? AND publish_at>? ORDER BY publish_at').bind(nv.id, nw).all();
        const ym = new Date(nw).toISOString().slice(0, 7);
        const used = await env.DB.prepare('SELECT n FROM sched_mo WHERE novel_id=? AND ym=?').bind(nv.id, ym).first();
        return json({ ok: true, completed: nvd.completed | 0, next_drop: nvd.next_drop || 0, sched_tz: nvd.sched_tz || '', pending: pend.results, used_mo: used ? (used.n | 0) : 0, plan: { mo: sp[0], pend: sp[1] } });
      }
      // حفظ إعدادات الجدولة: توقيت الكاتب والعد التنازلي العام (بحد أقصى 3 أشهر) — بأمر المالك 2-12 (16:58)
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/schedule$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        const nv = await OWN(mt[1]);
        if (nv === null) return json({ error: 'not_found' }, 404);
        if (nv === false) return json({ error: 'forbidden' }, 403);
        const sp = schedPlan(user);
        if (!sp) return json({ error: 'plan_required' }, 403);
        { const _b = await bucket(env, 'sc:' + user.id, 30, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        let tz = String(b.sched_tz || '').trim().slice(0, 40);
        if (tz) { try { new Date().toLocaleString('en-US', { timeZone: tz }); } catch { return json({ error: 'bad_tz' }, 400); } }
        let nd = +b.next_drop || 0;
        if (nd) { if (!Number.isSafeInteger(nd) || nd <= Date.now() || nd > Date.now() + SCHED_MAX_AHEAD) return json({ error: 'bad_until' }, 400); }
        await env.DB.prepare('UPDATE novels SET next_drop=?, sched_tz=? WHERE id=?').bind(nd || null, tz || null, nv.id).run();
        return json({ ok: true, next_drop: nd, sched_tz: tz });
      }
      // تعديل/إلغاء جدولة فصل معلق فقط (لا يجدوَل فصلاً منشوراً) — بأمر المالك 2-12 (17:00)
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/chapters\/(\d+)\/schedule$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        const nv = await OWN(mt[1]);
        if (nv === null) return json({ error: 'not_found' }, 404);
        if (nv === false) return json({ error: 'forbidden' }, 403);
        const sp = schedPlan(user);
        if (!sp) return json({ error: 'plan_required' }, 403);
        { const _b = await bucket(env, 'sc:' + user.id, 30, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const ch = await env.DB.prepare('SELECT n,publish_at FROM chapters WHERE novel_id=? AND n=?').bind(nv.id, +mt[2]).first();
        if (!ch) return json({ error: 'not_found' }, 404);
        const nw = Date.now();
        if (!(ch.publish_at && ch.publish_at > nw)) return json({ error: 'not_pending' }, 400);   // الفصل منشور بالفعل أو غير مجدول
        let pa = +b.publish_at || 0;
        if (pa) { if (!Number.isSafeInteger(pa) || pa <= nw || pa > nw + SCHED_MAX_AHEAD) return json({ error: 'bad_until' }, 400); }
        await env.DB.prepare('UPDATE chapters SET publish_at=? WHERE novel_id=? AND n=?').bind(pa || null, nv.id, ch.n).run();
        return json({ ok: true, publish_at: pa });
      }
      // إضافة فصل/دفعة فصول (للمالك فقط، 10 نقاط للفصل) — الدفعة والجدولة publish_at لباقات الجدولة فقط — بأمر المالك 2-12 (16:56)
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/chapters$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        const nv = await OWN(mt[1]);
        if (nv === null) return json({ error: 'not_found' }, 404);
        if (nv === false) return json({ error: 'forbidden' }, 403);
        { const _b = await bucket(env, 'ch:' + user.id, 200, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); } // حد إضافة الفصول: 200/ساعة (بأمر المالك 30-11، كان 60)
        const b = await body(req);
        // توحيد الإدخال: {title,body} مفرد أو دفعة {chapters:[{title,body,publish_at?}]} (بحد أقصى مطلق 10 — بأمر المالك 2-12 17:00)
        const items = (Array.isArray(b.chapters) && b.chapters.length ? b.chapters : [b]).map(it => ({
          t: String((it && it.title) || '').trim().slice(0, 200),
          x: typeof (it && it.body) === 'string' ? it.body.trim() : '',
          pa: +((it && it.publish_at) || 0) || 0
        }));
        if (items.length > 10) return json({ error: 'too_many' }, 400);
        const nw = Date.now();
        let anySched = false;
        for (const it of items) {
          if (!it.t || !it.x) return json({ error: 'bad_input' }, 400);
          if (it.x.length > 200000) return json({ error: 'too_long' }, 400);
          if (it.pa) { if (!Number.isSafeInteger(it.pa) || it.pa <= nw || it.pa > nw + SCHED_MAX_AHEAD) return json({ error: 'bad_until' }, 400); anySched = true; }
        }
        let sp = null;
        if (items.length > 1 || anySched) {
          sp = schedPlan(user);
          if (!sp) return json({ error: 'plan_required' }, 403);   // الدفعات والجدولة لباقة Max فأعلى — بأمر المالك 2-12 (16:58)
          if (items.length > sp[1]) return json({ error: 'batch_limit', limit: sp[1] }, 400);
        }
        let lk = false;
        if (anySched) {
          const lr = await env.DB.prepare('INSERT INTO sched_lock(novel_id,ts) VALUES(?,?) ON CONFLICT(novel_id) DO UPDATE SET ts=excluded.ts WHERE sched_lock.ts<?').bind(nv.id, nw, nw - 15000).run();   /* تسلسل طلبات الجدولة المتزامنة — المراجعة 8 */
          if (!(lr.meta && lr.meta.changes > 0)) return json({ error: 'in_progress' }, 409);
          lk = true;
        }
        try {
        if (anySched) {
          const pc = await env.DB.prepare('SELECT COUNT(*) c FROM chapters WHERE novel_id=? AND publish_at>?').bind(nv.id, nw).first();
          if ((pc.c | 0) + items.length > sp[1]) return json({ error: 'pending_limit', limit: sp[1] }, 400);
          const ym = new Date(nw).toISOString().slice(0, 7);
          const um = await env.DB.prepare('SELECT n FROM sched_mo WHERE novel_id=? AND ym=?').bind(nv.id, ym).first();
          if ((um ? (um.n | 0) : 0) + items.length > sp[0]) return json({ error: 'monthly_limit', limit: sp[0] }, 400);
        }
        // الإضافة والخصم والقيد في معاملة واحدة مشروطة بكفاية الرصيد، والخصم آخراً (مجاني لـVIP بأمر المالك 30-11) — المراجعة 3 P1-02
        let nx;
        try {
          nx = ((await env.DB.prepare('SELECT COALESCE(MAX(n),0) m FROM chapters WHERE novel_id=?').bind(nv.id).first()).m | 0) + 1;
          const isVip = tierRank(user) >= 4;
          const cost = 10 * items.length;
          const GC = 'EXISTS(SELECT 1 FROM users WHERE id=? AND points>=' + cost + ')';
          const pa = items.map((it, k) => isVip
            ? env.DB.prepare('INSERT INTO chapters(novel_id,n,title,body,publish_at) VALUES(?,?,?,?,?)').bind(nv.id, nx + k, it.t, it.x, it.pa || null)
            : env.DB.prepare('INSERT INTO chapters(novel_id,n,title,body,publish_at) SELECT ?,?,?,?,? WHERE ' + GC).bind(nv.id, nx + k, it.t, it.x, it.pa || null, user.id));
          if (!isVip) pa.push(env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT ?,?,?,? WHERE ' + GC).bind(user.id, -cost, 'chapter', nw, user.id));
          if (anySched) {
            const ym = new Date(nw).toISOString().slice(0, 7);
            pa.push(isVip
              ? env.DB.prepare('INSERT INTO sched_mo(novel_id,ym,n) VALUES(?,?,?) ON CONFLICT(novel_id,ym) DO UPDATE SET n=n+excluded.n').bind(nv.id, ym, items.length)
              : env.DB.prepare('INSERT INTO sched_mo(novel_id,ym,n) SELECT ?,?,? WHERE ' + GC + ' ON CONFLICT(novel_id,ym) DO UPDATE SET n=n+excluded.n').bind(nv.id, ym, items.length, user.id));
          }
          if (!isVip) pa.push(env.DB.prepare('UPDATE users SET points=points-? WHERE id=? AND points>=?').bind(cost, user.id, cost));
          const rc = await env.DB.batch(pa);
          if (!isVip && !(rc[rc.length - 1].meta && rc[rc.length - 1].meta.changes > 0)) return json({ error: 'insufficient_points' }, 402);
        } catch (e) { return json({ error: 'failed' }, 500); }
        return json({ ok: true, n: nx, count: items.length, scheduled: anySched ? items.length : 0 });
        } finally { if (lk) { try { await env.DB.prepare('DELETE FROM sched_lock WHERE novel_id=? AND ts=?').bind(nv.id, nw).run(); } catch {} } }
      }
      // حذف فصل (للمالك فقط)
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/chapters\/(\d+)\/delete$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        const nv = await OWN(mt[1]);
        if (nv === null) return json({ error: 'not_found' }, 404);
        if (nv === false) return json({ error: 'forbidden' }, 403);
        const d = +mt[2];
        const ex = await env.DB.prepare('SELECT 1 x FROM chapters WHERE novel_id=? AND n=?').bind(nv.id, d).first();
        if (!ex) return json({ error: 'not_found' }, 404);
        // الحذف وإعادة الترقيم في معاملة واحدة، وتشمل الترجمات والفتحات حتى لا تتيتم عند إزاحة الأرقام
        await env.DB.batch([
          env.DB.prepare('DELETE FROM chapters WHERE novel_id=? AND n=?').bind(nv.id, d),
          env.DB.prepare('DELETE FROM chapter_tr WHERE novel_id=? AND n=?').bind(nv.id, d),
          env.DB.prepare('DELETE FROM chapter_tr_meta WHERE novel_id=? AND n=?').bind(nv.id, d),
          env.DB.prepare('DELETE FROM tr_paid WHERE novel_id=? AND n=?').bind(nv.id, d),
          env.DB.prepare('DELETE FROM chapter_unlocks WHERE novel_id=? AND n=?').bind(nv.id, d),
          env.DB.prepare('UPDATE chapters SET n=-n WHERE novel_id=? AND n>?').bind(nv.id, d),
          env.DB.prepare('UPDATE chapters SET n=-n-1 WHERE novel_id=? AND n<0').bind(nv.id),
          env.DB.prepare('UPDATE chapter_tr SET n=-n WHERE novel_id=? AND n>?').bind(nv.id, d),
          env.DB.prepare('UPDATE chapter_tr SET n=-n-1 WHERE novel_id=? AND n<0').bind(nv.id),
          env.DB.prepare('UPDATE chapter_tr_meta SET n=-n WHERE novel_id=? AND n>?').bind(nv.id, d),
          env.DB.prepare('UPDATE chapter_tr_meta SET n=-n-1 WHERE novel_id=? AND n<0').bind(nv.id),
          env.DB.prepare('UPDATE tr_paid SET n=-n WHERE novel_id=? AND n>?').bind(nv.id, d),
          env.DB.prepare('UPDATE tr_paid SET n=-n-1 WHERE novel_id=? AND n<0').bind(nv.id),
          env.DB.prepare('UPDATE chapter_unlocks SET n=-n WHERE novel_id=? AND n>?').bind(nv.id, d),
          env.DB.prepare('UPDATE chapter_unlocks SET n=-n-1 WHERE novel_id=? AND n<0').bind(nv.id),
          env.DB.prepare('UPDATE progress SET n=n-1 WHERE novel_id=? AND n>?').bind(nv.id, d),
          // ضبط تقدم القراء داخل المعاملة نفسها: حذف تقدم رواية بلا فصول وتقييد الأرقام بالعدد الجديد — المراجعة 3 P2-01
          env.DB.prepare('DELETE FROM progress WHERE novel_id=? AND NOT EXISTS(SELECT 1 FROM chapters WHERE novel_id=?)').bind(nv.id, nv.id),
          env.DB.prepare('UPDATE progress SET n=MAX(1,MIN(n,(SELECT COUNT(*) FROM chapters WHERE novel_id=?))) WHERE novel_id=?').bind(nv.id, nv.id)
        ]);
        const tot = (await env.DB.prepare('SELECT COUNT(*) c FROM chapters WHERE novel_id=?').bind(nv.id).first()).c;
        return json({ ok: true, total: tot });
      }
      // ===== قفل الفصول بالنقاط (للمالك فقط) =====
      // POST /api/novels/:id/locks {from,to,price}: يقفل المدى من فصل إلى فصل بسعر لكل فصل (السعر 0 = فتح القفل)
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/locks$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        if (!user) return json({ error: 'login_required' }, 401);
        const nv = await OWN(mt[1]);
        if (nv === null) return json({ error: 'not_found' }, 404);
        if (nv === false) return json({ error: 'forbidden' }, 403);   // الأدمن أيضاً ممنوع على روايات غيره
        { const _b = await bucket(env, 'lk:' + user.id, 60, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const from = Number(b.from), to = Number(b.to), price = Number(b.price);   // Number لا parseInt: أي كسر يُرفض بدل أن يُقطع
        if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) return json({ error: 'bad_range' }, 400);
        if (!Number.isInteger(price) || price < 0 || price > 100000) return json({ error: 'bad_price' }, 400);
        if (price > 0 && from < 2) return json({ error: 'first_free' }, 400);   // الفصل الأول يبقى مجانياً دائماً ليقرأ القارئ ويقرر
        const r = await env.DB.prepare('UPDATE chapters SET locked=?,points_price=? WHERE novel_id=? AND n>=? AND n<=?').bind(price > 0 ? 1 : 0, price, nv.id, from, to).run();
        return json({ ok: true, changed: r.meta ? r.meta.changes : 0 });
      }
      // POST /api/novels/:id/chapters/:n/unlock: القارئ يدفع سعر الفصل، 70% للمالك و30% للموقع، ويبقى مفتوحاً له
      // تعديل تصنيفات الرواية (للمالك فقط): من 1 إلى 7 تصنيفات من القائمة — بأمر المالك 30-11 (15:14)
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/genres$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        if (!user) return json({ error: 'login_required' }, 401);
        const nv = await OWN(mt[1]);
        if (nv === null) return json({ error: 'not_found' }, 404);
        if (nv === false) return json({ error: 'forbidden' }, 403);
        { const _b = await bucket(env, 'gn:' + user.id, 30, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const gl = Array.isArray(b.genres) ? [...new Set(b.genres.filter(g => GENRES.includes(g)))].slice(0, MAX_GENRES) : [];
        if (!gl.length) return json({ error: 'bad_genres' }, 400);
        await env.DB.batch([
          env.DB.prepare('DELETE FROM novel_genres WHERE novel_id=?').bind(nv.id),
          ...gl.map(g => env.DB.prepare('INSERT INTO novel_genres(novel_id,genre) VALUES(?,?)').bind(nv.id, g)),
          env.DB.prepare('UPDATE novels SET genre=? WHERE id=?').bind(gl[0], nv.id)
        ]);
        return json({ ok: true, genres: gl });
      }
      // قفل فصل مؤقتاً حتى موعد (للمالك فقط) — بأمر المالك 30-11 (15:14): لا يقرأه أحد غير المالك حتى يحين الموعد، ويفتح تلقائياً بعده.
      // until: طابع زمني بالمللي ثانية في المستقبل (بحد أقصى سنة)، أو null/0 لإلغاء القفل المؤقت في أي وقت
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/chapters\/(\d+)\/timelock$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        if (!user) return json({ error: 'login_required' }, 401);
        const nv = await OWN(mt[1]);
        if (nv === null) return json({ error: 'not_found' }, 404);
        if (nv === false) return json({ error: 'forbidden' }, 403);
        { const _b = await bucket(env, 'tl:' + user.id, 60, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const b = await body(req);
        const cn = +mt[2];
        const ex = await env.DB.prepare('SELECT 1 x FROM chapters WHERE novel_id=? AND n=?').bind(nv.id, cn).first();
        if (!ex) return json({ error: 'not_found' }, 404);
        const until = Number(b.until);
        if (!until) {
          await env.DB.prepare('UPDATE chapters SET lock_until=NULL WHERE novel_id=? AND n=?').bind(nv.id, cn).run();
          return json({ ok: true, until: null });
        }
        if (!Number.isSafeInteger(until) || until <= Date.now() || until > Date.now() + 366 * 864e5) return json({ error: 'bad_until' }, 400);
        await env.DB.prepare('UPDATE chapters SET lock_until=? WHERE novel_id=? AND n=?').bind(until, nv.id, cn).run();
        return json({ ok: true, until });
      }
      if ((mt = p.match(/^\/api\/novels\/([\w-]+)\/chapters\/(\d+)\/unlock$/)) && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        if (user.role !== 'admin' && Date.now() - (user.created || 0) < MIN_ACCOUNT_AGE) return json({ error: 'too_new' }, 403);   // الجولة 15 P1: حساب أحدث من 24 ساعة لا يفتح فصولاً (حماية من تدوير حسابات الترحيب) — وبوابة المتصفح أُزيلت: الإنفاق محمي بالحدود الاقتصادية — الجولة 26: الأدمن مستثنى
        { const _b = await bucket(env, 'ul:' + user.id, 60, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
        const nv = await env.DB.prepare("SELECT id,author_id,status FROM novels WHERE id=?").bind(mt[1]).first();
        if (!nv || nv.status !== 'published') return json({ error: 'not_found' }, 404);
        const ch = await env.DB.prepare('SELECT locked,points_price,publish_at,lock_until FROM chapters WHERE novel_id=? AND n=?').bind(nv.id, +mt[2]).first();
        if (!ch) return json({ error: 'not_found' }, 404);
        // مراجعة الرقم الثاني 3-12: لا بيع لفصل مجدول أو مقفل مؤقتاً — نفس فحصا مسار القراءة حتى لا يدفع القارئ ثم يُمنع
        if (ch.publish_at && ch.publish_at > Date.now() && user.id !== nv.author_id) return json({ error: 'not_found' }, 404);
        if (ch.lock_until && ch.lock_until > Date.now() && user.id !== nv.author_id) return json({ error: 'time_locked', until: ch.lock_until }, 403);
        if (!ch.locked || user.id === nv.author_id) return json({ ok: true, free: true, spent: 0 });
        const had = await env.DB.prepare('SELECT 1 x FROM chapter_unlocks WHERE user_id=? AND novel_id=? AND n=?').bind(user.id, nv.id, +mt[2]).first();
        if (had) return json({ ok: true, already: true, spent: 0 });
        // باقات VIP: رصيد فتح فصول مجاني كل شهر ميلادي يُستهلك قبل خصم النقاط — الفتح المجاني بلا خصم وبلا قيد للكاتب (بأمر المالك 1-12)
        if (user.role !== 'admin' && tierRank(user) >= 4) {
          const capU = VIP_UNLOCK[normTier(user.pro_tier)] || 0, moU = new Date().toISOString().slice(0, 7);
          if (capU > 0) {
            await env.DB.prepare('INSERT OR IGNORE INTO vip_unlock_quota(user_id,month,used) VALUES(?,?,0)').bind(user.id, moU).run();
            // إدراج عادي لا OR IGNORE: تعارض المفتاح الفريد يُسقط المعاملة كلها فلا تُستهلك الحصة بلا فتح، وبلا أي تعويض خارج المعاملة — المراجعة 5 P2-05
            let ub2;
            try {
              ub2 = await env.DB.batch([
                env.DB.prepare('INSERT INTO chapter_unlocks(user_id,novel_id,n,paid,ts) SELECT ?,?,?,0,? FROM vip_unlock_quota q WHERE q.user_id=? AND q.month=? AND q.used+?<=?').bind(user.id, nv.id, +mt[2], Date.now(), user.id, moU, ch.points_price, capU),
                env.DB.prepare('UPDATE vip_unlock_quota SET used=used+? WHERE user_id=? AND month=? AND used+?<=? AND EXISTS(SELECT 1 FROM chapter_unlocks WHERE user_id=? AND novel_id=? AND n=?)').bind(ch.points_price, user.id, moU, ch.points_price, capU, user.id, nv.id, +mt[2])
              ]);
            } catch (e) {
              // تعارض فتح متزامن: رُفضت المعاملة كاملة، نتحقق ثم نجيب بأنه مفتوح أصلاً
              const had2 = await env.DB.prepare('SELECT 1 x FROM chapter_unlocks WHERE user_id=? AND novel_id=? AND n=?').bind(user.id, nv.id, +mt[2]).first();
              if (had2) return json({ ok: true, already: true, spent: 0 });
              return json({ error: 'failed' }, 500);
            }
            const insOk = ub2[0].meta && ub2[0].meta.changes > 0;
            if (insOk) return json({ ok: true, free_unlock: true, spent: 0 });
            // قصور الحصة: لم يُطبق أي قيد أصلاً، نكمل للمسار المدفوع مباشرة
          }
        }
        const price = ch.points_price;
        // الجولة 24: نمط LEDG المُتحقق منه في pro/activate — قيد خصم القارئ في الدفتر أولاً هو المحكِّم (بحارس الرصيد)، وكل قيد بعده مشروط بوجوده بمرجع فريد لكل محاولة، وحصة الكاتب تُحسب داخل SQL من الكسر الحالي بلا قراءة مسبقة ولا حلقة إعادة (إصلاح P0 مراجعة r23: حارس الكسر القديم كان يكسر القيود التالية لمنح الكاتب بصمت فيبقى الفتح بلا خصم)
        const nowU = Date.now();
        const auU = await env.DB.prepare('SELECT frac FROM users WHERE id=?').bind(nv.author_id).first();
        const crD = splitShare(price, 3 / 10, auU && auU.frac).credited;   // لعرض الرد فقط — القيد الفعلي يُحسب داخل SQL والدفتر هو المرجع
        if (user.role === 'admin') {
          // الأدمن رصيده غير محدود (لا يُخصم منه) والمالك يستلم حصته: الفتح نفسه هو المحكِّم بمفتاحه الفريد، وقيود الكاتب مشروطة بوجوده
          const ULK = 'EXISTS(SELECT 1 FROM chapter_unlocks WHERE user_id=? AND novel_id=? AND n=?)';
          const gU = [user.id, nv.id, +mt[2]];
          try {
            await env.DB.batch([
              env.DB.prepare('INSERT INTO chapter_unlocks(user_id,novel_id,n,paid,ts) VALUES(?,?,?,?,?)').bind(user.id, nv.id, +mt[2], price, nowU),
              env.DB.prepare("INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT u.id, CAST(?*0.7+u.frac+1e-9 AS INTEGER), 'unlock_credit', ? FROM users u WHERE u.id=? AND " + ULK).bind(price, nowU, nv.author_id, ...gU),
              env.DB.prepare("INSERT INTO transfers(from_id,to_id,amount,ts,kind,credited,novel_id) SELECT ?,?,?,?, 'unlock', CAST(?*0.7+u.frac+1e-9 AS INTEGER), ? FROM users u WHERE u.id=? AND " + ULK).bind(user.id, nv.author_id, price, nowU, price, nv.id, nv.author_id, ...gU),
              env.DB.prepare('UPDATE users SET points=points+CAST(?*0.7+frac+1e-9 AS INTEGER), frac=(?*0.7+frac)-CAST(?*0.7+frac+1e-9 AS INTEGER) WHERE id=? AND ' + ULK).bind(price, price, price, nv.author_id, ...gU)
            ]);
          } catch (e) {
            const had3 = await env.DB.prepare('SELECT 1 x FROM chapter_unlocks WHERE user_id=? AND novel_id=? AND n=?').bind(user.id, nv.id, +mt[2]).first();
            if (had3) return json({ ok: true, already: true, spent: 0 });   // تعارض فتح متزامن: الدفعة تُراجعت كاملة (معاملة واحدة)
            return json({ error: 'failed' }, 500);
          }
          return json({ ok: true, spent: 0, credited: crD });
        }
        const refU = 'ul' + rnd(14);
        const LEDG = "EXISTS(SELECT 1 FROM points_ledger WHERE user_id=? AND kind='unlock' AND ref=? AND ts=?)";
        const gL = [user.id, refU, nowU];
        try {
          const ub = [
            env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts,ref) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM users WHERE id=? AND points>=?)').bind(user.id, -price, 'unlock', nowU, refU, user.id, price),
            env.DB.prepare('UPDATE users SET points=points-? WHERE id=? AND points>=? AND ' + LEDG).bind(price, user.id, price, ...gL),
            env.DB.prepare('INSERT INTO chapter_unlocks(user_id,novel_id,n,paid,ts) SELECT ?,?,?,?,? WHERE ' + LEDG).bind(user.id, nv.id, +mt[2], price, nowU, ...gL),
            env.DB.prepare("INSERT INTO points_ledger(user_id,delta,kind,ts,ref) SELECT u.id, CAST(?*0.7+u.frac+1e-9 AS INTEGER), 'unlock_credit', ?, ? FROM users u WHERE u.id=? AND " + LEDG).bind(price, nowU, refU + 'a', nv.author_id, ...gL),
            env.DB.prepare("INSERT INTO transfers(from_id,to_id,amount,ts,kind,credited,novel_id) SELECT ?,?,?,?, 'unlock', CAST(?*0.7+u.frac+1e-9 AS INTEGER), ? FROM users u WHERE u.id=? AND " + LEDG).bind(user.id, nv.author_id, price, nowU, price, nv.id, nv.author_id, ...gL),
            env.DB.prepare('UPDATE users SET points=points+CAST(?*0.7+frac+1e-9 AS INTEGER), frac=(?*0.7+frac)-CAST(?*0.7+frac+1e-9 AS INTEGER) WHERE id=? AND ' + LEDG).bind(price, price, price, nv.author_id, ...gL)
          ];
          const ru = await env.DB.batch(ub);
          if (!(ru[0].meta && ru[0].meta.changes > 0)) return json({ error: 'insufficient_points', need: price, points: user.points }, 402);   // حارس الرصيد في المحكِّم هو من يمنع — لم يُطبق أي قيد
        } catch (e) {
          const had2 = await env.DB.prepare('SELECT 1 x FROM chapter_unlocks WHERE user_id=? AND novel_id=? AND n=?').bind(user.id, nv.id, +mt[2]).first();
          if (had2) return json({ ok: true, already: true, spent: 0 });   // تعارض فتح متزامن: المفتاح الفريد أسقط الدفعة الثانية كاملة
          return json({ error: 'failed' }, 500);
        }
        return json({ ok: true, spent: price, credited: crD });
      }
      // رفع رواية جديدة بفصولها (30 نقطة للرواية و10 للفصل)
      if (p === '/api/upload' && m === 'POST') {
        if (!user) return json({ error: 'login_required' }, 401);
        { const _b = await bucket(env, 'up:' + user.id, 30, 3600e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); } // حد رفع الروايات: 30/ساعة (بأمر المالك 30-11، كان 5)
        const b = await body(req);
        const title = String(b.title || '').trim().slice(0, 120);
        // التصنيفات: حتى 7 لكل رواية (بأمر المالك 30-11 15:14)؛ الحقل القديم genre يُقبل كتصنيف وحيد للتوافق
        let gsel = Array.isArray(b.genres) ? [...new Set(b.genres.filter(g => GENRES.includes(g)))].slice(0, MAX_GENRES) : [];
        if (!gsel.length && GENRES.includes(b.genre)) gsel = [b.genre];
        if (!gsel.length) gsel = ['أخرى'];
        const genre = gsel[0];   // العمود القديم يحمل أول تصنيف للتوافق مع الاستعلامات القائمة
        // لا سقف لعدد فصول الرواية (بأمر المالك 30-11)؛ الحماية المتبقية: حد المعدل، حجم الفصل 200 ألف حرف، وتكلفة النقاط
        const chapters = Array.isArray(b.chapters) ? b.chapters.filter(c => c && typeof c === 'object') : [];
        if (!title || !chapters.length || b.rights !== true) return json({ error: 'bad_input' }, 400);
        // شروط النشر: يجب الموافقة عليها مع كل رواية جديدة
        if (b.terms !== true) return json({ error: 'terms_required' }, 400);
        for (const c of chapters) {
          if (typeof c.body !== 'string' || !c.body.trim() || typeof c.title !== 'string' || !c.title.trim()) return json({ error: 'bad_chapter' }, 400);
          if (c.body.length > 200000) return json({ error: 'too_long' }, 400);
        }
        let cov = null;
        if (b.cover) {
          const mm = typeof b.cover === 'string' && b.cover.length < 450000 && b.cover.match(/^data:image\/jpeg;base64,([A-Za-z0-9+\/=]+)$/);
          if (!mm || !mm[1].startsWith('/9j/')) return json({ error: 'bad_cover' }, 400);
          cov = mm[1];
        }
        const upCost = tierRank(user) >= 4 ? 0 : 30 + chapters.length * 10;   // النشر مجاني بالكامل لـVIP (بأمر المالك 30-11)
        // الإدراج أولاً والخصم في النهاية: أي فشل يحذف ما أُدخل، فلا خصم بلا نشر ولا نشر جزئي
        var id = slug();
        const cleanup = () => env.DB.batch(['chapters', 'novel_genres', 'novel_terms', 'covers', 'novels'].map(t => env.DB.prepare('DELETE FROM ' + t + ' WHERE ' + (t === 'novels' ? 'id' : 'novel_id') + '=?').bind(id)));
        // كنز مسودات الرفع العالقة من توقف عامل سابق (المراجعة 7 P1): مسودات هذا الكاتب الأقدم من ساعة تُحذف بكل بياناتها
        try { const oldD = await env.DB.prepare("SELECT id FROM novels WHERE author_id=? AND status='draft' AND created<?").bind(user.id, Date.now() - 36e5).all(); for (const d of (oldD.results || [])) { await env.DB.batch(['chapters', 'novel_genres', 'novel_terms', 'covers', 'novels'].map(t => env.DB.prepare('DELETE FROM ' + t + ' WHERE ' + (t === 'novels' ? 'id' : 'novel_id') + '=?').bind(d.id))); } } catch {}
        try {
        var status = 'draft';   // مسودة داخلية أثناء التجهيز: غير مقروءة للعامة إطلاقًا حتى تكتمل البيانات وينجح الخصم — المراجعة 7 P1
        const author = String(b.author || '').trim().slice(0, 80) || user.username;
        // الجولة 15 P3: تعارض المعرف (احتمال نادر بـ40 بت) — معرف جديد وإعادة محاولة بدل الوقوع في تنظيف يحذف رواية غريبة تحمل المعرف نفسه
        for (let _a = 0; ; _a++) {
          try { await env.DB.prepare('INSERT INTO novels(id,title,synopsis,lang,author_id,author_name,status,created,genre,cover) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(id, title, String(b.synopsis || '').trim().slice(0, 2000), b.lang === 'en' ? 'en' : 'ar', user.id, author, status, Date.now(), genre, cov ? '/api/covers/' + id : null).run(); break; }
          catch (_ce) { if (_a >= 4) throw _ce; id = slug(); }
        }
        await env.DB.batch(gsel.map(g => env.DB.prepare('INSERT OR IGNORE INTO novel_genres(novel_id,genre) VALUES(?,?)').bind(id, g)));
        await env.DB.prepare('CREATE TABLE IF NOT EXISTS novel_terms(novel_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, accepted INTEGER NOT NULL)').run();
        await env.DB.prepare('INSERT INTO novel_terms(novel_id,user_id,accepted) VALUES(?,?,?)').bind(id, user.id, Date.now()).run();
        if (cov) await env.DB.prepare('INSERT INTO covers(novel_id,mime,data) VALUES(?,?,?)').bind(id, 'image/jpeg', cov).run();
        for (let i = 0; i < chapters.length; i += 10)
          await env.DB.batch(chapters.slice(i, i + 10).map((c, k) => env.DB.prepare('INSERT INTO chapters(novel_id,n,title,body) VALUES(?,?,?,?)').bind(id, i + k + 1, c.title.trim().slice(0, 200), c.body.trim())));
        } catch (e) { await cleanup(); return json({ error: 'failed' }, 500); }
        // النشر والخصم في معاملة واحدة بعد اكتمال كل البيانات (المراجعة 7 P1): ينجحان معًا أو يسقطان معًا، فلا نشر جزئي ولا نشر بلا خصم
        var status = 'published';
        if (user.role === 'admin' || upCost <= 0) {
          const pub = await env.DB.prepare("UPDATE novels SET status='published' WHERE id=? AND status='draft'").bind(id).run();
          if (!(pub.meta && pub.meta.changes > 0)) { await cleanup(); return json({ error: 'failed' }, 500); }
        } else {
          const GU = 'EXISTS(SELECT 1 FROM users WHERE id=? AND points>=?)';
          const rs = await env.DB.batch([
            env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT ?,?,?,? WHERE ' + GU).bind(user.id, -upCost, 'upload', Date.now(), user.id, upCost),
            env.DB.prepare("UPDATE novels SET status='published' WHERE id=? AND status='draft' AND " + GU).bind(id, user.id, upCost),   /* النشر مشروط بالرصيد نفسه قبل الخصم — المراجعة 8 P1 */
            env.DB.prepare('UPDATE users SET points=points-? WHERE id=? AND points>=?').bind(upCost, user.id, upCost)
          ]);
          if (!(rs[2].meta && rs[2].meta.changes > 0) || !(rs[1].meta && rs[1].meta.changes > 0)) { await cleanup(); return json({ error: 'insufficient_points' }, 402); }
        }
        return json({ ok: true, id, status });
      }
      // الدعم داخل الموقع: رسالة نصية فقط، بحد معدل لكل عنوان، ولا تُرجع لغير الأدمن
      if (p === '/api/support' && m === 'POST') {
        const b = await body(req);
        if (!b || typeof b.message !== 'string') return json({ error: 'short' }, 400);
        const msg = b.message.trim();
        if (msg.length < 10) return json({ error: 'short' }, 400);
        if (msg.length > 2000) return json({ error: 'too_long' }, 400);   // رفض صريح بدل القص الصامت — المراجعة 12 P3-01
        const ipk = ipKey(req.headers.get('cf-connecting-ip') || 'x');
        // حدّان مستقلان: لكل عنوان IP (يشمل المسجلين) ولكل حساب مسجل — المراجعة 12 P2-06
        const bkIp = await bucket(env, 'supip:' + ipk, 10, 3600000);
        if (!bkIp.ok) return json({ error: 'rate' }, 429, { 'retry-after': String(bkIp.retry) });
        const bk = await bucket(env, 'sup:' + (user ? 'u' + user.id : ipk), 5, 3600000);
        if (!bk.ok) return json({ error: 'rate' }, 429, { 'retry-after': String(bk.retry) });
        await env.DB.prepare('INSERT INTO support_msgs(user_id,username,msg,ts) VALUES(?,?,?,?)').bind(user ? user.id : null, user ? user.username : null, msg, Date.now()).run();
        return json({ ok: true });
      }
      // تذاكري: المستخدم يرى رسائله للدعم وحالتها وردّ الإدارة عليها بترقيم مؤشري تنازلي (قرار المالك 2-12 «ج»)
      if (p === '/api/support/mine' && m === 'GET') {
        if (!user) return json({ error: 'login_required' }, 401);
        const lim = Math.min(parseInt(url.searchParams.get('limit') || '20', 10) || 20, 50);
        const aft = parseInt(url.searchParams.get('after') || '0', 10) || 0;
        const rs = aft
          ? await env.DB.prepare('SELECT id,msg,ts,status,reply,reply_ts FROM support_msgs WHERE user_id=? AND id<? ORDER BY id DESC LIMIT ?').bind(user.id, aft, lim + 1).all()
          : await env.DB.prepare('SELECT id,msg,ts,status,reply,reply_ts FROM support_msgs WHERE user_id=? ORDER BY id DESC LIMIT ?').bind(user.id, lim + 1).all();
        const rows = rs.results || [], items = rows.slice(0, lim);
        return json({ items, next: rows.length > lim && items.length ? items[items.length - 1].id : null });
      }
      if (p.startsWith('/api/admin/')) {
        if (!user || user.role !== 'admin') return json({ error: 'forbidden' }, 403);
        if (p === '/api/admin/support' && m === 'GET') {
          const rs = await env.DB.prepare('SELECT id,username,msg,ts,status,reply,reply_ts FROM support_msgs ORDER BY id DESC LIMIT 100').all();
          return json({ items: rs.results || [] });
        }
        // ردّ الإدارة على تذكرة دعم: يظهر للمستخدم في «تذاكري» وتصبح حالتها «مُجابة» أو «مغلقة» (قرار المالك «ج»)
        if (p === '/api/admin/support/reply' && m === 'POST') {
          const b = await body(req);
          const idm = Math.floor(Number(b && b.id)) || 0;
          const rep2 = typeof (b && b.reply) === 'string' ? b.reply.trim() : '';
          if (!idm || rep2.length < 2 || rep2.length > 2000) return json({ error: 'bad_input' }, 400);
          const st = (b && b.close === true) ? 'closed' : 'answered';
          const rr2 = await env.DB.prepare('UPDATE support_msgs SET reply=?, reply_ts=?, status=? WHERE id=?').bind(rep2, Date.now(), st, idm).run();
          if (!(rr2.meta && rr2.meta.changes)) return json({ error: 'not_found' }, 404);
          return json({ ok: true, status: st });
        }
        // إحصاءات الأدمن
        if (p === '/api/admin/stats') {
          const q = async s => (await env.DB.prepare(s).first()).c;
          const v = await env.DB.prepare('SELECT COALESCE(SUM(n),0) c FROM visits').first();
          const users = await env.DB.prepare("SELECT id,username,role,pro,created FROM users ORDER BY id").all();
          const pending = await env.DB.prepare("SELECT id,title,author_name,(SELECT COUNT(*) FROM chapters c WHERE c.novel_id=novels.id) chapters,(SELECT CASE WHEN u.role='admin' THEN 1 ELSE 0 END FROM users u WHERE u.id=novels.author_id) AS author_admin FROM novels WHERE status='pending'").all();
          return json({ visits: v.c, users: await q('SELECT COUNT(*) c FROM users'), novels: await q("SELECT COUNT(*) c FROM novels WHERE status='published'"), pending: pending.results, userList: users.results });
        }
        // تغيير كلمة مرور الأدمن
        if (p === '/api/admin/password' && m === 'POST') {
          { const _b = await bucket(env, 'admpw', 5, 900e3); if (!_b.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(_b.retry) }); }
          const b = await body(req);
          if (typeof b.password !== 'string' || b.password.length < 12 || b.password.length > 200) return json({ error: 'short_password' }, 400);
          const salt = rnd(16), hash = await pbkdf2(b.password, salt);
          await env.DB.prepare('INSERT INTO admin_cred(id,salt,hash,changed) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET salt=excluded.salt,hash=excluded.hash,changed=excluded.changed').bind(salt, hash, Date.now()).run();
          await env.DB.prepare("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE role='admin')").run();   // إبطال جلسات كل المديرين لأن بيانات الدخول مشتركة
          return json({ ok: true }, 200, await session(env, user.id));
        }
        if (p === '/api/admin/review' && m === 'POST') return json({ error: 'disabled' }, 410);
        // منح/سحب حالة Pro (للأدمن)
        if (p === '/api/admin/pro' && m === 'POST') {
          const b = await body(req);
          const on = (b.pro === 1 || b.pro === true || b.pro === '1');
          // السحب يلغي الباقة الفعلية أيضاً (الفئة وتاريخ الانتهاء) وإلا بقيت الصلاحيات فعّالة — المراجعة 11 P2-04
          if (on) await env.DB.prepare("UPDATE users SET pro=1 WHERE id=? AND salt!='x'").bind(+b.id).run();
          else await env.DB.prepare("UPDATE users SET pro=0, pro_tier=NULL, pro_until=0, next_tier=NULL, next_until=0 WHERE id=? AND salt!='x'").bind(+b.id).run();
          return json({ ok: true });
        }
        // استيراد رواية بملف JSON (للأدمن)
        if (p === '/api/admin/import' && m === 'POST') {
          // JSON: {id,title,synopsis,lang,author,chapters:[{title,body}]}؛ يستبدل فصول الرواية
          const b = await body(req);
          if (!/^[\w-]{2,40}$/.test(String(b.id)) || !b.title || !Array.isArray(b.chapters)) return json({ error: 'bad_input' }, 400);
          const ex = await env.DB.prepare('SELECT author_id FROM novels WHERE id=?').bind(String(b.id)).first();
          if (ex && ex.author_id !== user.id) return json({ error: 'forbidden' }, 403);   // مقصود: تعديل الرواية للمالك وحده حتى للأدمن (قاعدة «تعديل الروايات للمالك فقط»)
          // التحقق من كل الفصول قبل أي كتابة: فصل غير صالح يوقف الاستيراد دون تغيير بيانات الرواية — المراجعة 3 P2-02
          for (const c of b.chapters) { if (!c || typeof c.body !== 'string' || !c.body.trim() || c.body.length > 200000) return json({ error: 'bad_chapter' }, 400); }
          // استيراد على مرحلتين بمعرف عملية مستقل (sid): الترحيل معزول لكل استيراد فلا يختلط استيرادان متزامنان،
          // ثم التبديل — بيانات الرواية واستبدال الفصول وتنظيف الترحيل — في batch ذري واحد — المراجعة 5 P2-02
          const sid = 'imp' + Date.now().toString(36) + rnd(6);
          try {
            for (let i = 0; i < b.chapters.length; i += 20)
              await env.DB.batch(b.chapters.slice(i, i + 20).map((c, j) => env.DB.prepare('INSERT OR REPLACE INTO ch_imp2(sid,novel_id,n,title,body,ts) VALUES(?,?,?,?,?,?)').bind(sid, b.id, i + j + 1, String(c.title || ''), c.body, Date.now())));
          } catch (e) {   // فشل منتصف الترحيل: نظّف صفوف هذه العملية فقط — المراجعة 6 P2
            try { await env.DB.prepare('DELETE FROM ch_imp2 WHERE sid=?').bind(sid).run(); } catch {}
            return json({ error: 'failed' }, 500);
          }
          await env.DB.batch([
            env.DB.prepare("INSERT INTO novels(id,title,synopsis,lang,author_id,author_name,status,created) VALUES(?,?,?,?,?,?,'published',?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,synopsis=excluded.synopsis,author_name=excluded.author_name").bind(b.id, b.title, b.synopsis || '', b.lang === 'en' ? 'en' : 'ar', user.id, b.author || '', Date.now()),
            ...trCancelStmts(env, b.id),
            env.DB.prepare('DELETE FROM chapter_tr WHERE novel_id=?').bind(b.id),
            env.DB.prepare('DELETE FROM chapter_tr_meta WHERE novel_id=?').bind(b.id),
            env.DB.prepare('DELETE FROM chapters WHERE novel_id=?').bind(b.id),
            env.DB.prepare('INSERT INTO chapters(novel_id,n,title,body) SELECT novel_id,n,title,body FROM ch_imp2 WHERE sid=?').bind(sid),
            env.DB.prepare('DELETE FROM ch_imp2 WHERE sid=?').bind(sid)
          ]);
          await trCancelFinish(env, b.id);
          return json({ ok: true, chapters: b.chapters.length });
        }
      }
      return json({ error: 'not_found' }, 404);
    } catch (e) { return json({ error: 'server' }, 500); }
  }
};

// رؤوس الأمان المضافة لكل الردود
const HDR = {
  'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; media-src 'self'; worker-src 'self'; manifest-src 'self'",
  'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()', 'strict-transport-security': 'max-age=31536000'
};
// خصم نقاط من المستخدم بشكل ذري (الأدمن غير محدود)؛ تعيد false لو الرصيد لا يكفي
async function charge(env,user,n,kind){if(user.role==='admin'||n<=0)return true;const G='EXISTS(SELECT 1 FROM users WHERE id=? AND points>=?)';const r=await env.DB.batch([env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) SELECT ?,?,?,? WHERE '+G).bind(user.id,-n,kind||'spend',Date.now(),user.id,n),env.DB.prepare('UPDATE users SET points=points-? WHERE id=? AND points>=?').bind(n,user.id,n)]);return !!(r[1].meta&&r[1].meta.changes>0)}
// إرجاع نقاط للمستخدم عند فشل العملية بعد الخصم
// لكل استرداد معرف ثابت (rid): التسجيل في refund_done والزيادة والقيد في batch ذري واحد، وقيد uniqueness يمنع التكرار حتى لو فشل حذف سجل الطابور بعد النجاح — المراجعة 4 P1-03
async function refund(env,user,n,why,rid){if(user.role==='admin'||n<=0)return true;rid=rid||('rp'+Date.now().toString(36)+rnd(4));try{await env.DB.batch([env.DB.prepare('INSERT INTO refund_done(id,user_id,points,ts) VALUES(?,?,?,?)').bind(rid,user.id,n,Date.now()),env.DB.prepare('UPDATE users SET points=points+? WHERE id=?').bind(n,user.id),env.DB.prepare('INSERT INTO points_ledger(user_id,delta,kind,ts) VALUES(?,?,?,?)').bind(user.id,n,'refund',Date.now())]);return true}catch(e){try{if(await env.DB.prepare('SELECT 1 x FROM refund_done WHERE id=?').bind(rid).first())return true}catch{}try{await env.DB.prepare('INSERT OR IGNORE INTO refund_pending(id,user_id,points,ts,reason) VALUES(?,?,?,?,?)').bind(rid,user.id,n,Date.now(),String(why||'').slice(0,80)).run()}catch{}return false}}
// إعادة المحاولة تمرر معرف السجل نفسه فتكون آمنة مهما تكررت، وINSERT OR IGNORE يمنع تضاعف سجلات الطابور (تُستدعى عند تسجيل الدخول)
async function refundRetry(env,u){try{const pend=await env.DB.prepare('SELECT id,points FROM refund_pending WHERE user_id=?').bind(u.id).all();for(const pr of (pend.results||[])){if(await refund(env,u,pr.points,'retry',pr.id))await env.DB.prepare('DELETE FROM refund_pending WHERE id=?').bind(pr.id).run();}}catch{}}
// منع تكرار الطلبات المالية (idempotency): req_key من العميل لكل عملية؛ إعادة المفتاح تعيد النتيجة المحفوظة دون تنفيذ مكرر — المراجعة 3 P1-04
async function idemGet(env,k,uid,kind){const r=await env.DB.prepare('SELECT result,ts,owner,fp FROM idem WHERE k=? AND user_id=? AND kind=?').bind(k,uid,kind).first();if(!r)return null;if(!r.result&&Date.now()-r.ts>12e4){const d=await env.DB.prepare('DELETE FROM idem WHERE k=? AND result IS NULL AND ts=? AND owner=?').bind(k,r.ts,r.owner||'').run();if(d.meta&&d.meta.changes>0)return null;const r2=await env.DB.prepare('SELECT result FROM idem WHERE k=? AND user_id=? AND kind=?').bind(k,uid,kind).first();return r2?(r2.result?JSON.parse(r2.result):'PENDING'):null}return r.result?JSON.parse(r.result):'PENDING'}   // الحذف مشروط بالنسخة التي قُرئت: طلب قديم لا يحذف نتيجة اكتملت بعد قراءته ولا مفتاحاً أُعيد إنشاؤه — المراجعة 6 P1
async function idemBegin(env,k,uid,kind,owner,fp){const r=await env.DB.prepare('INSERT OR IGNORE INTO idem(k,user_id,kind,owner,fp,ts) VALUES(?,?,?,?,?,?)').bind(k,uid,kind,owner,fp||'',Date.now()).run();return!!(r.meta&&r.meta.changes>0)}
async function idemFp(env,k,uid,kind){const r=await env.DB.prepare('SELECT fp FROM idem WHERE k=? AND user_id=? AND kind=?').bind(k,uid,kind).first();return r?(r.fp||''):null}
async function idemDone(env,k,o){if(!k)return;try{await env.DB.prepare('UPDATE idem SET result=? WHERE k=?').bind(JSON.stringify(o),k).run()}catch{}}
async function idemFail(env,k,o){if(!k)return;try{await env.DB.prepare('DELETE FROM idem WHERE k=? AND owner=?').bind(k,o||'').run()}catch{}}   // الحذف بملكية الطالب فقط: طلب قديم لا يحذف مفتاح طلب جديد
async function idemWrap(env,b,uid,kind,fp){fp=fp||'';const ik=b&&typeof b.req_key==='string'&&/^[\w-]{8,64}$/.test(b.req_key)?b.req_key:'';if(!ik)return{k:''};const ex=await idemGet(env,ik,uid,kind);if(ex){const f0=await idemFp(env,ik,uid,kind);if(f0!==null&&f0!==fp)return{k:ik,conflict:true};return{k:ik,hit:ex}}const io=rnd(12);if(!(await idemBegin(env,ik,uid,kind,io,fp))){const f0=await idemFp(env,ik,uid,kind);if(f0!==null&&f0!==fp)return{k:ik,conflict:true};const ex2=await idemGet(env,ik,uid,kind);return{k:ik,hit:ex2||'PENDING'}}return{k:ik,o:io}}   // بصمة المدخلات مع المفتاح: إعادة المفتاح ببيانات مختلفة تُرفض بدل إعادة نتيجة عملية أخرى — المراجعة 7 P2
// ============ وحدة الترجمة الآلية (قابلة للاستبدال) ============
// الواجهة الموحدة لأي محرك ترجمة: translate(env, نص, لغة_المصدر, لغة_الهدف) تعيد نصاً مترجماً (string)
// ولتبديل المحرك لاحقاً (محرك خاص بالموقع) يكفي تغيير الكائن ENGINE فقط دون لمس باقي الكود.
// بصمة الرمز السري لاستيراد الترجمات ونطاق الروايات المسموح بها
// رمز استيراد الترجمة لم يعد في الكود: يُضبط كسر IMP_TOKEN في متغيرات البيئة (بأمر المالك 2-12)
const IMP_NOVELS = ['imperator'];
const TR_LANGS = { ar: 'arabic', en: 'english', fr: 'french', de: 'german', es: 'spanish' };
const TR_PRICE = 5;            // سعر ترجمة الفصل بالنقاط
const TR_DAY_CHARS = 150000;   // الحد اليومي للحروف: m2m100 = 31,050 neuron لكل مليون توكن (دخل وخرج)، والحد المجاني 10,000 neuron/يوم يكفي نحو 160 ألف توكن، فهذا الحد محافظ
const TR_CHUNK = 500;          // أقصى طول للقطعة الواحدة المرسلة للمحرك
const ENGINE = {
  name: 'workers-ai-m2m100',
  // المحرك الحالي: Workers AI المجاني عبر الربط AI
  async translate(env, text, src, tgt) {
    if (!env.AI) throw new Error('no_engine');
    const r = await env.AI.run('@cf/meta/m2m100-1.2b', { text, source_lang: TR_LANGS[src], target_lang: TR_LANGS[tgt] });
    const t = r && (r.translated_text || r.text);
    if (!t) throw new Error('empty');
    return String(t);
  }
};
// تقسيم النص إلى قطع صغيرة (حسب الجمل) مع الحفاظ على فواصل الأسطر. size = أقصى طول للقطعة
function trSplit(s, size) {
  const out = [];
  for (const para of String(s).split('\n')) {
    if (!para.trim()) { out.push(''); out.push('\n'); continue; }
    let cur = '';
    for (const sent of para.split(/(?<=[.!؟?!،…])\s+/)) {
      if ((cur + ' ' + sent).length > size && cur) { out.push(cur); cur = sent; } else cur = cur ? cur + ' ' + sent : sent;
    }
    if (cur) out.push(cur);
    out.push('\n');
  }
  return out;
}
// ترجمة نص كامل: القطع تُترجم بالتوازي (6 معاً) لتسريع الفصول الطويلة، ثم يُعاد التجميع بنفس الترتيب
async function trText(env, text, src, tgt) {
  // نكبّر حجم القطعة تلقائياً لو كثرت القطع (حد الطلبات الفرعية 50 في الخطة المجانية)
  let size = TR_CHUNK, parts = trSplit(text, size);
  while (parts.filter(p => p && p !== '\n').length > 40 && size < 1200) { size += 150; parts = trSplit(text, size); }
  const idx = []; parts.forEach((p, i) => { if (p && p !== '\n') idx.push(i); });
  if (idx.length > 45) throw new Error('too_long');
  const res = parts.slice(), POOL = 6; let next = 0;
  async function worker() {
    while (next < idx.length) { const i = idx[next++]; res[i] = (await ENGINE.translate(env, parts[i], src, tgt)).trim(); }
  }
  await Promise.all(Array.from({ length: Math.min(POOL, idx.length) }, worker));
  let out = '', line = [];
  for (const p of res) { if (p === '\n') { out += line.join(' ') + '\n'; line = []; } else line.push(p); }
  return out.replace(/\n$/, '');
}
// حجز جزء من الحصة اليومية (ذري). تعيد true لو الحصة كافية
async function trQuota(env, chars) {
  const d = new Date().toISOString().slice(0, 10);
  await env.DB.prepare('INSERT OR IGNORE INTO ai_day(d,n) VALUES(?,0)').bind(d).run();
  const r = await env.DB.prepare('UPDATE ai_day SET n=n+? WHERE d=? AND n+?<=?').bind(chars, d, chars, TR_DAY_CHARS).run();
  return (r.meta && r.meta.changes) > 0;
}
async function trUnquota(env, chars, day) { try { await env.DB.prepare('UPDATE ai_day SET n=MAX(0,n-?) WHERE d=?').bind(chars, day || new Date().toISOString().slice(0, 10)).run(); } catch {} }
// الجولة 15 P2: حصة يومية لكل مستخدم (45 ألف حرف) بجانب الحصة العامة — ذرية بنمط الحصة العامة نفسه
const TR_USER_DAY_CHARS = 45000;
async function trQuotaUser(env, uid, chars) {
  const d = new Date().toISOString().slice(0, 10);
  await env.DB.prepare('INSERT OR IGNORE INTO ai_user_day(user_id,d,n) VALUES(?,?,0)').bind(uid, d).run();
  const r = await env.DB.prepare('UPDATE ai_user_day SET n=n+? WHERE user_id=? AND d=? AND n+?<=?').bind(chars, uid, d, chars, TR_USER_DAY_CHARS).run();
  return (r.meta && r.meta.changes) > 0;
}
async function trUnquotaUser(env, uid, chars, day) { try { await env.DB.prepare('UPDATE ai_user_day SET n=MAX(0,n-?) WHERE user_id=? AND d=?').bind(chars, uid, day || new Date().toISOString().slice(0, 10)).run(); } catch {} }
// مصالحة مهمة ترجمة منتهية: الاسترداد بمعرف ثابت، ثم «حجز» حذف السجل؛ الحصص تُرد مرة واحدة فقط وبيوم/شهر الحجز الأصلي — المراجعة 8
// عبارات إلغاء مهام الترجمة النشطة لرواية: تسجيل نية الاسترداد ثم حذف المهمة ضمن المعاملة نفسها — المراجعة 11 P1-01
function trCancelStmts(env, novelId) {
  return [
    env.DB.prepare("INSERT OR IGNORE INTO tr_reconcile(rid,novel_id,n,lang,user_id,price,chars,qday,qmo,mq,ts) SELECT rid,novel_id,n,lang,user_id,price,chars,COALESCE(qday,strftime('%Y-%m-%d',ts/1000,'unixepoch')),COALESCE(qmo,strftime('%Y-%m',ts/1000,'unixepoch')),mq,? FROM tr_jobs WHERE novel_id=?").bind(Date.now(), novelId),
    env.DB.prepare('DELETE FROM tr_jobs WHERE novel_id=?').bind(novelId),
    // ترجمات مكتملة لم تُفتح للقراءة أبداً: نية استرداد (معرّفها ثابت = معرّف المهمة) ثم حذف السجل، في المعاملة نفسها. المقروءة لا تُسترد
    env.DB.prepare('INSERT OR IGNORE INTO tr_del_refund(rid,novel_id,user_id,price,ts) SELECT rid,novel_id,user_id,price,? FROM tr_paid WHERE novel_id=? AND read=0 AND price>0').bind(Date.now(), novelId),
    env.DB.prepare('DELETE FROM tr_paid WHERE novel_id=?').bind(novelId)
  ];
}
async function trCancelFinish(env, novelId) {
  try {
    const rr = await env.DB.prepare('SELECT rid FROM tr_reconcile WHERE novel_id=? LIMIT 50').bind(novelId).all();
    for (const x of (rr.results || [])) await trReconcile(env, x.rid);
    const dr = await env.DB.prepare('SELECT rid FROM tr_del_refund WHERE novel_id=? LIMIT 50').bind(novelId).all();
    for (const x of (dr.results || [])) await trDelRefund(env, x.rid);
  } catch {}
}
// استرداد ترجمة لم تُقرأ أبداً عند حذف روايتها: idempotent بمعرّف ثابت (refund_done يمنع التكرار)، وإن فشل يبقى السجل لإعادة المحاولة من الكنس
async function trDelRefund(env, rid) {
  try {
    const r = await env.DB.prepare('SELECT user_id,price FROM tr_del_refund WHERE rid=?').bind(rid).first();
    if (!r) return;
    if (await refund(env, { id: r.user_id, role: 'user' }, r.price, 'tr_unread_del', 'trdel:' + rid)) await env.DB.prepare('DELETE FROM tr_del_refund WHERE rid=?').bind(rid).run();
  } catch {}
}
// novel_terms يبقى كسجل إثبات قبول الشروط (لا يُحذف مع الرواية)
const NOVEL_DEP_TABLES = ['chapters', 'chapter_tr', 'chapter_tr_meta', 'novel_tr', 'chapter_unlocks', 'favorites', 'progress', 'covers', 'novel_genres', 'ratings', 'sched_mo', 'sched_lock', 'novel_views_day', 'tr_paid'];
const TR_JOB_TTL = 6e5;
async function trSweepJob(env, j) {
  try {
    // مطالبة المهمة وتسجيل نية المصالحة في معاملة واحدة: إما الاثنان أو لا شيء، فلا نافذة يضيع فيها الاسترداد عند توقف العامل — المراجعة 10 P1
    const qd = j.qday || new Date(j.ts).toISOString().slice(0, 10), qm = j.qmo || new Date(j.ts).toISOString().slice(0, 7);
    const rs = await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO tr_reconcile(rid,novel_id,n,lang,user_id,price,chars,qday,qmo,mq,ts) SELECT rid,novel_id,n,lang,user_id,price,chars,?,?,mq,? FROM tr_jobs WHERE novel_id=? AND n=? AND lang=? AND ts=?').bind(qd, qm, Date.now(), j.novel_id, j.n, j.lang, j.ts),
      env.DB.prepare('DELETE FROM tr_jobs WHERE novel_id=? AND n=? AND lang=? AND ts=?').bind(j.novel_id, j.n, j.lang, j.ts)
    ]);
    if (!(rs[1].meta && rs[1].meta.changes > 0)) return;
    await trReconcile(env, j.rid);
  } catch {}
}
// تنفيذ المصالحة على خطوات مستقلة قابلة للإعادة، لكل خطوة علامة حالة تُسجَّل ذرياً مع أثرها — المراجعة 10 P1
async function trReconcile(env, rid) {
  try {
    const r = await env.DB.prepare('SELECT * FROM tr_reconcile WHERE rid=?').bind(rid).first();
    if (!r) return;
    if (!r.s_ref) {
      if (await refund(env, { id: r.user_id, role: 'user' }, r.price, 'tr_timeout', rid)) await env.DB.prepare('UPDATE tr_reconcile SET s_ref=1 WHERE rid=?').bind(rid).run();
      else return;   // بقي في refund_pending، وتُعاد المصالحة لاحقاً بالمعرف نفسه
    }
    if (!r.s_tr) {
      await env.DB.prepare('DELETE FROM chapter_tr WHERE novel_id=? AND n=? AND lang=? AND body IS NULL AND NOT EXISTS(SELECT 1 FROM tr_jobs WHERE novel_id=? AND n=? AND lang=?)').bind(r.novel_id, r.n, r.lang, r.novel_id, r.n, r.lang).run();
      await env.DB.prepare('UPDATE tr_reconcile SET s_tr=1 WHERE rid=?').bind(rid).run();
    }
    if (!r.s_q) {
      const G = 'EXISTS(SELECT 1 FROM tr_reconcile WHERE rid=? AND s_q=0)';
      const st = [];
      if (r.chars) st.push(env.DB.prepare('UPDATE ai_day SET n=MAX(0,n-?) WHERE d=? AND ' + G).bind(r.chars, r.qday, rid));
      if (r.chars) st.push(env.DB.prepare('UPDATE ai_user_day SET n=MAX(0,n-?) WHERE user_id=? AND d=? AND ' + G).bind(r.chars, r.user_id, r.qday, rid));   // الجولة 19: المصالحة تعيد حصة المستخدم اليومية أيضاً — كانت تُستنزف بمهمة لم تكتمل
      if (r.mq) st.push(env.DB.prepare('UPDATE pro_quota SET n=MAX(0,n-1) WHERE user_id=? AND month=? AND ' + G).bind(r.user_id, r.qmo, rid));
      st.push(env.DB.prepare('UPDATE tr_reconcile SET s_q=1 WHERE rid=? AND s_q=0').bind(rid));
      await env.DB.batch(st);
    }
    await env.DB.prepare('DELETE FROM tr_reconcile WHERE rid=? AND s_ref=1 AND s_tr=1 AND s_q=1').bind(rid).run();
  } catch {}
}
let _swAt = 0;
async function trSweepAll(env) {
  if (Date.now() - _swAt < 6e4) return;
  _swAt = Date.now();
  try {
    const r = await env.DB.prepare('SELECT * FROM tr_jobs WHERE ts<? LIMIT 20').bind(Date.now() - TR_JOB_TTL).all();
    for (const j of (r.results || [])) await trSweepJob(env, j);
    const rr = await env.DB.prepare('SELECT rid FROM tr_reconcile WHERE ts<? LIMIT 20').bind(Date.now() - 6e4).all();   // مصالحات لم تكتمل (توقف عامل)
    for (const x of (rr.results || [])) await trReconcile(env, x.rid);
    const dd = await env.DB.prepare('SELECT rid FROM tr_del_refund WHERE ts<? LIMIT 20').bind(Date.now() - 6e4).all();
    for (const x of (dd.results || [])) await trDelRefund(env, x.rid);
  } catch {}
}
// معالج طلب ترجمة فصل: يتحقق، يحجز الحصة، يترجم، ثم يخصم النقاط بعد النجاح فقط ويحفظ النسخة المترجمة منفصلة عن الأصل
async function trHandle(req, env, user, novelId, num, lang) {
  if (!user) return json({ error: 'login_required' }, 401);
  if (!TR_LANGS[lang]) return json({ error: 'bad_lang' }, 400);
  // الجولة 18: الترجمة لغير المشتركين تشترط عمر حساب 24 ساعة — تسد استنزاف الحصة العامة بحسابات ترحيب متعددة (مثل بوابتي الدعم والفتح)
  if (user.role !== 'admin' && !(user.pro_until > Date.now() && user.pro_tier) && Date.now() - (user.created || 0) < MIN_ACCOUNT_AGE) return json({ error: 'too_new' }, 403);
  // الجولة 15: بوابة المتصفح أُزيلت من الإنفاق — الحماية بالحدود الاقتصادية والحصص
  const n = await env.DB.prepare('SELECT status,author_id,lang FROM novels WHERE id=?').bind(novelId).first();
  if (!n || (n.status !== 'published' && user.id !== n.author_id && user.role !== 'admin')) return json({ error: 'not_found' }, 404);
  if (n.lang === lang) return json({ error: 'same_lang' }, 400);
  const c = await env.DB.prepare('SELECT title,body,locked,publish_at,lock_until FROM chapters WHERE novel_id=? AND n=?').bind(novelId, num).first();
  if (!c) return json({ error: 'not_found' }, 404);
  // مراجعة الرقم الثاني 3-12: لا تحصيل ثمن ترجمة فصل مجدول أو مقفل مؤقتاً — نفس فحصا مسار القراءة
  if (c.publish_at && c.publish_at > Date.now() && user.id !== n.author_id) return json({ error: 'not_found' }, 404);
  if (c.lock_until && c.lock_until > Date.now() && user.id !== n.author_id) return json({ error: 'time_locked', until: c.lock_until }, 403);
  if (c.locked && user.id !== n.author_id) { const un = await env.DB.prepare('SELECT 1 x FROM chapter_unlocks WHERE user_id=? AND novel_id=? AND n=?').bind(user.id, novelId, num).first(); if (!un) return json({ error: 'locked' }, 403); }
  const ex = await env.DB.prepare('SELECT 1 x FROM chapter_tr WHERE novel_id=? AND n=? AND lang=? AND body IS NOT NULL').bind(novelId, num, lang).first();
  if (ex) return json({ ok: true, cached: true, charged: 0 });
  { const _b = await bucket(env, 'ai:' + user.id, 120, 3600000); if (!_b.ok) return json({ error: 'rate' }, 429, { 'retry-after': String(_b.retry) }); }
  const chars = (c.title || '').length + (c.body || '').length;
  const day = new Date().toISOString().slice(0, 10), mo = day.slice(0, 7);
  const unrsv = () => env.DB.prepare('DELETE FROM chapter_tr WHERE novel_id=? AND n=? AND lang=? AND body IS NULL').bind(novelId, num, lang).run();
  // فحص المهمة القائمة أولاً قبل حجز أي حصة، فالطلب المكرر لا يستهلك شيئاً — المراجعة 8 P2
  { const j0 = await env.DB.prepare('SELECT * FROM tr_jobs WHERE novel_id=? AND n=? AND lang=?').bind(novelId, num, lang).first();
    if (j0) { if (Date.now() - j0.ts < TR_JOB_TTL) return json({ error: 'in_progress' }, 409); await trSweepJob(env, j0); } }
  // الجولة 16: حصة المستخدم تُحجز أولاً، وعند فشل الحصة العامة تُرد فوراً فلا تُحرق العامة بطلبات مرفوضة
  if (user.role !== 'admin' && !(await trQuotaUser(env, user.id, chars))) return json({ error: 'daily_limit' }, 429);
  if (!(await trQuota(env, chars))) { if (user.role !== 'admin') await trUnquotaUser(env, user.id, chars); return json({ error: 'daily_limit' }, 429); }
  const rank = tierRank(user);
  let price = user.role === 'admin' ? 0 : TR_PRICE, freeTr = false;
  if (rank >= 4) { price = 0; freeTr = true; }      // VIP: ترجمة مجانية بلا حد شهري (ضمن الحصة اليومية العامة)
  else if (rank === 2 || rank === 3) {              // ماكس: 20 وألترا: 100 ترجمة مجانية كل شهر ميلادي
    const cap = rank === 3 ? ULTRA_FREE_TR : MAX_FREE_TR;
    await env.DB.prepare('INSERT OR IGNORE INTO pro_quota(user_id,month,n) VALUES(?,?,0)').bind(user.id, mo).run();
    const qr = await env.DB.prepare('UPDATE pro_quota SET n=n+1 WHERE user_id=? AND month=? AND n<?').bind(user.id, mo, cap).run();
    if (qr.meta && qr.meta.changes > 0) { price = 0; freeTr = true; }
  }
  const mq = (freeTr && (rank === 2 || rank === 3)) ? 1 : 0;
  const undoQ = async () => { await trUnquota(env, chars, day); await trUnquotaUser(env, user.id, chars, day); if (mq) await env.DB.prepare('UPDATE pro_quota SET n=MAX(0,n-1) WHERE user_id=? AND month=?').bind(user.id, mo).run(); }
  const jobTs = Date.now();
  const rid = 'tr:' + novelId + ':' + num + ':' + lang + ':' + jobTs;
  const jr = await env.DB.prepare('INSERT OR IGNORE INTO tr_jobs(novel_id,n,lang,user_id,price,free,mq,chars,ts,rid,qday,qmo) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(novelId, num, lang, user.id, price, freeTr ? 1 : 0, mq, chars, jobTs, rid, day, mo).run();
  if (!(jr.meta && jr.meta.changes > 0)) { await undoQ(); return json({ error: 'in_progress' }, 409); }
  const unjob = () => env.DB.prepare('DELETE FROM tr_jobs WHERE novel_id=? AND n=? AND lang=? AND ts=?').bind(novelId, num, lang, jobTs).run();
  const rsv = await env.DB.prepare('INSERT OR IGNORE INTO chapter_tr(novel_id,n,lang,title,body) VALUES(?,?,?,NULL,NULL)').bind(novelId, num, lang).run();
  if (!(rsv.meta && rsv.meta.changes > 0)) { await unjob(); await undoQ(); return json({ error: 'in_progress' }, 409); }
  if (!(await charge(env, user, price, 'translate'))) { await unrsv(); await unjob(); await undoQ(); return json({ error: 'insufficient', need: price, points: user.points }, 402); }
  try {
    const title = c.title ? await trText(env, c.title, n.lang, lang) : '';
    const body = await trText(env, c.body || '', n.lang, lang);
    // الكتابة مشروطة بأن المهمة لا تزال ملكنا (نفس ts)؛ العامل المتأخر بعد الكنس لا يكتب فوق مهمة غيره — المراجعة 8 P1
    const rs = await env.DB.batch([
      env.DB.prepare('UPDATE chapter_tr SET title=?, body=? WHERE novel_id=? AND n=? AND lang=? AND body IS NULL AND EXISTS(SELECT 1 FROM tr_jobs WHERE novel_id=? AND n=? AND lang=? AND ts=?)').bind(title, body, novelId, num, lang, novelId, num, lang, jobTs),
      ...((price > 0 && user.role !== 'admin') ? [env.DB.prepare('INSERT OR REPLACE INTO tr_paid(novel_id,n,lang,user_id,price,rid,ts,read) SELECT ?,?,?,?,?,?,?,0 WHERE EXISTS(SELECT 1 FROM tr_jobs WHERE novel_id=? AND n=? AND lang=? AND ts=?) AND EXISTS(SELECT 1 FROM chapter_tr WHERE novel_id=? AND n=? AND lang=? AND body IS NOT NULL)').bind(novelId, num, lang, user.id, price, rid, Date.now(), novelId, num, lang, jobTs, novelId, num, lang)] : []),
      env.DB.prepare('DELETE FROM tr_jobs WHERE novel_id=? AND n=? AND lang=? AND ts=?').bind(novelId, num, lang, jobTs)
    ]);
    if (!(rs[0].meta && rs[0].meta.changes > 0)) return json({ error: 'job_expired' }, 409);   // المهمة كُنست واستُردت نقاطها؛ لا تنظيف إضافي
    return json({ ok: true, charged: price, engine: ENGINE.name, free: freeTr });
  } catch (e) {
    const own = await env.DB.prepare('SELECT 1 x FROM tr_jobs WHERE novel_id=? AND n=? AND lang=? AND ts=?').bind(novelId, num, lang, jobTs).first().catch(() => null);
    if (own) { await refund(env, user, price, 'tr_catch', rid); await unrsv(); await unjob(); await undoQ(); }
    return json({ error: 'engine_failed' }, 502);   // الجولة 15: لا تسريب لتفاصيل الأعطال الداخلية
  }
}
// ============ نهاية وحدة الترجمة ============
// كاش الحافة للقراءة العامة (بأمر المالك 2-12 17:46): زائر بلا جلسة فقط. المفتاح = المسار + الاستعلام + اللغة + «الحقبة» + دلو الدقيقة.
// الحقبة تُرفع عند أي كتابة ناجحة (نشر/تعديل/حالة/جدولة/حذف/ترجمة...) فيسقط القديم فورًا، ودلو الدقيقة يضمن ظهور الفصول المجدولة في موعدها (حد أقصى ~60ث).
let _epMemo = { v: null, ts: 0 };
async function cacheEpoch(env) {
  const now = Date.now();
  if (_epMemo.v !== null && now - _epMemo.ts < 5e3) return _epMemo.v;
  const r = await env.DB.prepare("SELECT v FROM settings WHERE k='cache_epoch'").first().catch(() => null);
  _epMemo = { v: (r && r.v) || '0', ts: now };
  return _epMemo.v;
}
let _ncUntil = 0;
async function bumpEpoch(env) {
  const v = String(Date.now());
  for (let a = 0; a < 2; a++) {
    try { await env.DB.prepare("INSERT INTO settings(k,v) VALUES('cache_epoch',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(v).run(); _epMemo = { v, ts: Date.now() }; return; } catch (e) { console.warn('epoch_bump_failed', String(e)); }
  }
  _epMemo = { v: null, ts: 0 }; _ncUntil = Date.now() + 120000;   // لم يثبت في D1: لا نحدّث الذاكرة المحلية، ونوقف الكاش العام دقيقتين — المراجعة 9 P3
}
const PUB_GET = [/^\/api\/novels$/, /^\/api\/novels\/[\w-]+$/, /^\/api\/novels\/[\w-]+\/chapters\/\d+$/, /^\/api\/covers\/[\w-]+$/];
// الجولة 18: قائمة سماح بمسارات الكتابة التي تغيّر المحتوى العام المخزَّن — ما عداها (مفضلة، فتح، تحويل، باقات، شحن، دفع) لا يرفع الحقبة ولا يبطل كاش الجميع
const PUB_WRITE_RX = [/^\/api\/upload$/, /^\/api\/imp\/translation$/, /^\/api\/admin\/import$/, /^\/api\/internal\/delete-novel$/, /^\/api\/novels\/[\w-]+\/(cover|delete|synopsis|rename|completed|schedule|locks|genres|rate)$/, /^\/api\/novels\/[\w-]+\/chapters(\/\d+\/(delete|schedule|timelock|translate)|\/?)$/];
const PUB_WRITE = { test: pth => PUB_WRITE_RX.some(r => r.test(pth)) };
export default {
  async fetch(req, env, ctx) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const o = req.headers.get('origin');
      let bad = false; try { const ou = new URL(o || req.url), ru = new URL(req.url); bad = !!o && (ou.host !== ru.host || ou.protocol !== ru.protocol); } catch { bad = true; }
      if (bad) return new Response('{"error":"forbidden"}', { status: 403, headers: { 'content-type': 'application/json', ...HDR } });
    }
    const url = new URL(req.url);
    const ck = req.headers.get('cookie') || '';
    if (env.DB && url.pathname.startsWith('/api/') && ctx && ctx.waitUntil) { try { ctx.waitUntil(trSweepAll(env).catch(() => {})); } catch {} }   /* الجولة 15: الكنس في الخلفية لا يؤخر الاستجابة — Pages بلا cron */
    let key = null;
    // لا كاش لأي طلب بجلسة (gw) أبدًا: لا بيانات مستخدم ولا مالك ولا نقاط تُخزَّن
    if (req.method === 'GET' && env.DB && Date.now() > _ncUntil && !/(?:^|;\s*)gw=/.test(ck) && PUB_GET.some(r => r.test(url.pathname))) {
      try {
        await init(env);
        const ep = await cacheEpoch(env);
        const bucket = Math.floor(Date.now() / 6e4);
        const _lg0 = (ck.match(/(?:^|;\s*)gwl=(\w+)/) || [])[1] || 'ar'; const lg = TR_LANGS[_lg0] ? _lg0 : 'ar';   // الجولة 15: لغة معروفة فقط في مفتاح الكاش
        // الجولة 28: وسائط ترقيم الفصول جزء من مفتاح الكاش — وإلا رجعت نسخة واحدة لكل الصفحات
        const qp = new URLSearchParams(); for (const qk of ['limit', 'after', 'chapters_limit', 'chapters_after']) { const qv = url.searchParams.get(qk); if (qv) qp.set(qk, qv); }   // الجولة 18: وسائط معروفة فقط في مفتاح الكاش — وسيط عشوائي لا يفرغ الكاش
        const qs = qp.toString();
        key = new Request(url.origin + url.pathname + (qs ? '?' + qs + '&' : '?') + '__e=' + ep + '&__b=' + bucket + '&__l=' + lg, { method: 'GET' });
        const hit = await caches.default.match(key);
        if (hit) {
          const hh = new Headers(hit.headers); for (const k in HDR) hh.set(k, HDR[k]); hh.set('x-gw-cache', 'hit');
          return new Response(hit.body, { status: hit.status, headers: hh });
        }
      } catch {}
    }
    const res = await app.fetch(req, env, ctx);
    if (BIG.has(req)) return new Response('{"error":"payload_too_large"}', { status: 413, headers: { 'content-type': 'application/json', ...HDR } });
    const h = new Headers(res.headers); for (const k in HDR) h.set(k, HDR[k]);
    // رفع الحقبة بعد أي كتابة ناجحة على واجهة API — تغطي كل مسارات التعديل الحالية والمستقبلية
    if (req.method !== 'GET' && req.method !== 'HEAD' && res.status < 300 && env.DB && PUB_WRITE.test(url.pathname)) { if (ctx && ctx.waitUntil) ctx.waitUntil(bumpEpoch(env)); else await bumpEpoch(env); }   // الجولة 18: قائمة السماح + الرفع في الخلفية
    if (key && res.status === 200) {
      h.set('Cache-Control', 'public, max-age=45');
      h.set('x-gw-cache', 'miss');
      const r2 = new Response(res.body, { status: res.status, headers: h });
      try { await caches.default.put(key, r2.clone()); } catch {}
      return r2;
    }
    return new Response(res.body, { status: res.status, headers: h });
  }
};
