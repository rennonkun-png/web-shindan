// 既定の設定。画面の「設定」からも変更でき、変更内容はブラウザに保存されます。
window.WD = window.WD || {};

// ── 商材（刺したい商材） ──────────────────────────────
// crawl: この商材を重点にしたとき自院HPを何ページまで調べるか
// 各チェック項目とのひも付けは analyzer.js の products と、設定画面の「商材×項目」で変更できます。
WD.DEFAULT_PRODUCTS = [
  { id: 'hp', name: 'HP制作・リニューアル', crawl: 25,
    pitch: 'スマホ表示・表示速度・更新のしやすさ・案内の不足をまとめて解決できます。' },
  { id: 'mdoc', name: 'Medical DOC 掲載', crawl: 12,
    pitch: 'ドクター監修の医療メディアに掲載し、ポータル経由の露出・AI検索で参照される情報源・院長の信頼性を補えます。' },
  { id: 'nomoca_ai', name: 'NOMOCa AI（24時間AI問い合わせ）', crawl: 12,
    pitch: '診療時間外や電話が混む時間の問い合わせに AI が 24 時間答え、電話対応の負担と取りこぼしを減らせます。' },
  { id: 'nomoca_regi', name: 'NOMOCa 自動精算機・セルフ精算レジ', crawl: 10,
    pitch: '会計の待ち時間と受付の負担を減らし、キャッシュレスにも対応できます。' },
  { id: 'nomoca_recep', name: 'NOMOCa 再来受付機', crawl: 10,
    pitch: '再来患者の受付を自動化し、受付の混雑と待ち時間を減らせます。' },
  { id: 'meo', name: 'MEO・口コミ対策', crawl: 8,
    pitch: 'Google マップでの見え方（口コミ・写真・最新情報）を整え、地域検索からの来院を増やします。' },
  { id: 'ads', name: '広告運用・アクセス解析', crawl: 8,
    pitch: '計測を整えたうえで広告を運用し、どの施策で患者が来ているかを見える化します。' }
];

// ── ポータル（サイテーション） ─────────────────────
// domain は Google で「site:ドメイン "医院名"」を検索するのに使います。
WD.DEFAULT_PORTALS = [
  { name: 'Medical DOC', domain: 'medicaldoc.jp' },
  { name: 'EPARK', domain: 'epark.jp' },
  { name: 'EPARK歯科', domain: 'haisha-yoyaku.jp' },
  { name: 'Caloo', domain: 'caloo.jp' },
  { name: '病院なび', domain: 'byoinnavi.jp' },
  { name: 'ドクターズ・ファイル', domain: 'doctorsfile.jp' },
  { name: 'QLife', domain: 'qlife.jp' },
  { name: '歯科タウン', domain: 'shika-town.com' }
];

// ── 外部サービスの見分け方（URL・スクリプトに含まれる文字） ──
WD.SERVICES = {
  reserve: { label: 'Web予約', items: [
    ['epark.jp', 'EPARK'], ['haisha-yoyaku', 'EPARK歯科'], ['airrsv.net', 'Airリザーブ'], ['reserva.be', 'RESERVA'],
    ['coubic.com', 'STORES予約'], ['stores.jp/reserve', 'STORES予約'], ['doctorqube', 'アイチケット'], ['ticket.ai', 'アイチケット'],
    ['apotool', 'Apotool'], ['dentnet', 'デントネット'], ['489pro', '489pro'], ['mrso.jp', 'MRSO'], ['medicalforce', 'Medical Force'],
    ['caloo.jp', 'Caloo'], ['byoinnavi.jp', '病院なび'], ['shika-town.com', '歯科タウン'], ['clinics.medley', 'CLINICS'], ['curon', 'curon'],
    ['line.me/R/app', 'LINEミニアプリ'], ['mobile-order', 'モバイル予約'], ['ssl.reserve', 'Web予約'], ['yoyaku', 'Web予約']
  ]},
  monshin: { label: 'Web問診', items: [
    ['ubie', 'ユビー'], ['melp', 'メルプ'], ['symview', 'Symview'], ['monshin', 'Web問診'], ['clinics.medley', 'CLINICS'], ['mediclip', 'Web問診']
  ]},
  chat: { label: 'チャット・AI応答', items: [
    ['channel.io', 'Channel Talk'], ['tawk.to', 'tawk.to'], ['zopim', 'Zendesk'], ['zendesk', 'Zendesk'], ['karakuri', 'KARAKURI'],
    ['chatplus', 'ChatPlus'], ['hs-scripts', 'HubSpot'], ['sinclo', 'sinclo'], ['ai-messenger', 'AI Messenger'], ['userlocal', 'User Local'],
    ['tayori', 'Tayori'], ['okbiz', 'OKBIZ'], ['hachidori', 'hachidori'], ['nomoca', 'NOMOCa'], ['chatbot', 'チャットボット']
  ]},
  line: { label: 'LINE', items: [['line.me', 'LINE'], ['lin.ee', 'LINE']] },
  recruit: { label: '採用サービス', items: [
    ['jobmedley', 'ジョブメドレー'], ['indeed', 'Indeed'], ['en-gage', 'engage'], ['guppy', 'GUPPY'], ['airwork', 'Airワーク'], ['recruit', '採用ページ']
  ]},
  heatmap: { label: 'ヒートマップ', items: [['clarity.ms', 'Microsoft Clarity'], ['ptengine', 'Ptengine'], ['hotjar', 'Hotjar'], ['mieruca', 'ミエルカ'], ['userheat', 'User Heat']] }
};

WD.CMS_RULES = [
  [/wp-content|wp-includes|wp-json/i, 'WordPress', 'good'],
  [/static\.wixstatic|wix\.com|_wixCIDX/i, 'Wix', 'builder'],
  [/jimdo/i, 'Jimdo', 'builder'],
  [/studio\.design|storage\.googleapis\.com\/studio/i, 'STUDIO', 'builder'],
  [/goope/i, 'グーペ', 'builder'],
  [/peraichi/i, 'ペライチ', 'builder'],
  [/ameblo|ameba/i, 'アメブロ', 'builder'],
  [/crayonsite|crayon/i, 'CRAYON', 'builder'],
  [/squarespace/i, 'Squarespace', 'builder'],
  [/weebly/i, 'Weebly', 'builder'],
  [/shopify/i, 'Shopify', 'builder'],
  [/movabletype|mt-static|mt\.js/i, 'Movable Type', 'good'],
  [/a-blog cms|acms/i, 'a-blog cms', 'good'],
  [/drupal/i, 'Drupal', 'good'],
  [/hubspot/i, 'HubSpot CMS', 'good']
];
WD.BUILDER_DOMAINS = ['wixsite.com', 'jimdofree.com', 'jimdosite.com', 'jimdo.com', 'goope.jp', 'peraichi.com', 'ameblo.jp', 'crayonsite.net', 'crayonsite.com', 'studio.site', 'webnode.jp', 'wordpress.com', 'fc2.com', 'jp.net', 'weebly.com', 'square.site', 'gooside.com'];

WD.CATEGORIES = [
  { id: 'kw', label: 'SEO（キーワードの検索順位）', short: '順位' },
  { id: 'seo', label: 'SEO（検索エンジン向けの設定・表示速度）', short: '設定' },
  { id: 'content', label: 'SEO（HP の内容）', short: '内容' },
  { id: 'cta', label: '予約・問い合わせ導線', short: '導線' },
  { id: 'measure', label: '計測（アクセス解析）', short: '計測' },
  { id: 'invest', label: '制作・外部サービス', short: '制作' },
  { id: 'meo', label: 'MEO（Google マップの評判）', short: 'MEO' },
  { id: 'citation', label: 'サイテーション（医療ポータルへの掲載）', short: 'ポータル' },
  { id: 'aio', label: 'AIO（AI の回答に出るか・AI に伝わる土台）', short: 'AIO' }
];

// 上部のスコア
WD.RINGS = [
  { id: 'seo', label: 'SEO', sub: '', def: true, cats: ['seo', 'content', 'kw'] },
  { id: 'meo', label: 'MEO', sub: 'Google マップ', def: true },
  { id: 'aio', label: 'AIO', sub: 'AI の回答', def: true },
  { id: 'citation', label: 'サイテーション', sub: 'ポータル掲載', def: false },
  { id: 'psi_perf', label: '表示速度', sub: 'スマホ', def: false },
  { id: 'cta', label: '予約・問い合わせ導線', sub: '', def: false },
  { id: 'measure', label: '計測', sub: 'アクセス解析', def: false }
];

// 診療内容の語（キーワードの自動判定と、競合との比較に使います）
WD.TERMS = {
  dental: ['インプラント', '矯正歯科', 'マウスピース矯正', 'インビザライン', 'ホワイトニング', '審美歯科', '審美治療', 'セラミック', '小児歯科', '予防歯科', '歯周病', '入れ歯', '親知らず', '口腔外科', '根管治療', '虫歯治療', '訪問歯科', 'クリーニング', '顎関節症', '無痛治療', '歯科検診', 'マタニティ歯科', '口臭', 'ブリッジ', '歯ぎしり', 'ダイレクトボンディング'],
  medical: ['内科', '小児科', '皮膚科', '美容皮膚科', '整形外科', '眼科', '耳鼻咽喉科', '婦人科', '産婦人科', '泌尿器科', '心療内科', '精神科', '脳神経外科', '循環器内科', '消化器内科', '呼吸器内科', '糖尿病', '内視鏡', '胃カメラ', '大腸カメラ', '健康診断', '予防接種', '発熱外来', '在宅医療', '訪問診療', 'リハビリ', 'アレルギー', '花粉症', '白内障', '禁煙外来', 'AGA', '医療脱毛', 'オンライン診療', '人間ドック', '漢方', '睡眠時無呼吸', '巻き爪', 'ピル', '不妊治療', '更年期']
};
// 競合の候補から外すサイト（ポータル・まとめ記事・SNS など）
WD.NOT_CLINIC = ['epark', 'medicaldoc', 'medee', 'caloo', 'byoinnavi', 'doctorsfile', 'qlife', 'shika-town', 'haisha-yoyaku', '4618', 'ha-channel', 'google.', 'yahoo.', 'wikipedia', 'facebook', 'instagram', 'youtube', 'twitter', 'x.com', 'tiktok', 'line.me', 'hotpepper', 'navitime', 'ekiten', 'itp.ne.jp', 'mapion', 'jobmedley', 'indeed', 'guppy', '.lg.jp', '.go.jp', 'rakuten', 'amazon', 'note.com', 'ameblo', 'prtimes', 'minkou', 'hospita', 'scuel', 'fdoc', 'clinicfor', 'mamari', 'kireilign', 'implant-net', 'kyousei-shika', 'docodoco', 'dental-book', 'haisha-guide', 'denternet', 'shikaosusume', 'byoin', 'kakaku', 'ishachoku', 'medicalnote', 'ubie', 'medley', 'jda.or.jp', 'dental.or.jp', 'med.or.jp'];

WD.AIO_TEMPLATE = '{area}で{kw}のおすすめのクリニックを教えてください。';

// AI への追加の質問（設定画面で変更できます）。{area} {base} {name} {symptom} が置き換わります
WD.AIO_EXTRA = [
  '{area}で{symptom}ときに、すぐ診てもらえる{base}はありますか？',
  '{area}で土日も診療している{base}を教えてください。',
  '{area}で子ども連れでも通いやすい{base}はありますか？',
  '{area}で口コミの評判が良い{base}はどこですか？',
  '{area}の「{name}」はどんな医院ですか？特徴や評判を教えてください。'
];
// AI の巡回プログラム（robots.txt で拒否していないかを見ます）
WD.AI_BOTS = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'CCBot', 'Bingbot', 'Googlebot'];
