<div align="center" dir="rtl">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/logo-ar-dark.png" />
  <img src="./docs/assets/logo-ar.png" alt="أوراق" height="84" />
</picture>

قارئ ملفات PDF مفتوح المصدر للباحثين والطلاب.

العربية | [English](./README.en.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/preview-dark.png" />
  <img src="./docs/assets/preview-light.png" alt="واجهة تطبيق أوراق" width="900" />
</picture>

</div>

<div dir="rtl">

## عن أوراق

أوراق تطبيق مجاني ومفتوح المصدر لأجهزة الكمبيوتر، يهدف إلى تسهيل قراءة الأبحاث العلمية وتدوين الملاحظات وتنظيم ما يستخلصه الباحث منها. يدعم التطبيق اللغتين العربية والإنجليزية، مع الاهتمام بمعالجة النصوص العربية واتجاه القراءة.

تُحفظ الملاحظات والتظليلات داخل ملف PDF نفسه، دون الحاجة إلى قاعدة بيانات منفصلة. كما يمكنك تصدير محتوى البحث مع ملاحظاتك لاستخدامه في أدوات البحث الأخرى، بما فيها أدوات الذكاء الاصطناعي.

<details>
<summary>الوضع النهاري والليلي</summary>
<p align="center">
  <img src="./docs/assets/preview-light.png" alt="الوضع النهاري" width="48%" />
  <img src="./docs/assets/preview-dark.png" alt="الوضع الليلي" width="48%" />
</p>
</details>

## المميزات

- تظليل النصوص وتسطيرها أو شطبها، وإضافة التعليقات والملاحظات اللاصقة والنصوص والرسم اليدوي.
- تنظيم الملاحظات باستخدام تصنيفات رئيسية وفرعية، مثل «أسئلة البحث ← السؤال الأول»، مع إمكانية إضافة ملاحظة لكل تظليل أو تعليق.
- حفظ الملاحظات والتظليلات داخل ملف PDF وفق معيار ISO 32000-1، مع دعم الحفظ التلقائي واليدوي.
- دعم قراءة النصوص العربية والإنجليزية والمختلطة، ومعالجة بعض مشكلات استخراج النص العربي (`ToUnicode`).
- دعم الوضعين النهاري والليلي، مع إمكانية تخفيف سطوع صفحات المستند أثناء القراءة.
- نسخ المحتوى أو تصديره بصيغ Markdown وXML وHTML مع الملاحظات، وحفظ نسخة PDF تتضمن الملاحظات والتظليلات. يدعم تصدير Markdown إعادة بناء الفقرات والجداول.

## تحميل التطبيق

التطبيق متاح لنظامي Windows وmacOS. يمكنك تحميل أحدث نسخة مباشرة من [صفحة الإصدارات](https://github.com/Abdullah-Alamodi/awraq/releases/latest).

| نظام التشغيل | المعالج | صيغة التثبيت | التثبيت والملاحظات |
| --- | --- | --- | --- |
| Windows 10 / 11 | x64 | [Microsoft Store](https://apps.microsoft.com/detail/9N8T7Q8B0TRF) / `.exe` / `.msi` | موصى به: المتجر أو `winget` (موقّع وتحديثات تلقائية) |
| macOS | Apple Silicon (`aarch64`) | `.dmg` | اسحب التطبيق إلى `Applications` ثم نفّذ أوامر Terminal أدناه |
| macOS | Intel (`x64`) | `.dmg` | اسحب التطبيق إلى `Applications` ثم نفّذ أوامر Terminal أدناه |

### التثبيت على Windows

- **Microsoft Store (موصى به):** [تثبيت أوراق من متجر مايكروسوفت](https://apps.microsoft.com/detail/9N8T7Q8B0TRF) — موقّع من مايكروسوفت مع تحديثات تلقائية.
- **WinGet:** يمكنك التثبيت أو التحديث عبر PowerShell أو Windows Terminal:

<div dir="ltr">

```powershell
winget install --id 9N8T7Q8B0TRF --source msstore
```

</div>

- **التثبيت المباشر:** تتوفر أيضاً ملفات التثبيت `.exe` و`.msi` في [صفحة الإصدارات](https://github.com/Abdullah-Alamodi/awraq/releases/latest).

### التثبيت على macOS

نظراً لأن التطبيق مفتوح المصدر وغير موثّق حالياً بشهادة Apple Developer مدفوعة، قد يعرض نظام macOS (Gatekeeper) تحذيراً يفيد بأن التطبيق «تالف» أو من «مطوّر غير معروف». لتشغيله بشكل طبيعي:

1. افتح ملف `.dmg` واسحب **Awraq.app** إلى مجلد **Applications**.
2. افتح تطبيق **Terminal** ونفّذ الأمرين التاليين لإزالة الحجر الصحي وإعادة توقيع التطبيق محلياً (ad-hoc):

<div dir="ltr">

```bash
xattr -cr /Applications/Awraq.app
codesign --force --deep --sign - /Applications/Awraq.app
```

</div>

3. بعد ذلك افتح تطبيق **Awraq** بشكل طبيعي من مجلد `Applications` أو عبر Spotlight.

## التشغيل والبناء من المصدر

### المتطلبات

- Node.js إصدار 20 أو أحدث
- Rust وCargo ([rustup](https://rustup.rs/))
- [متطلبات Tauri v2](https://v2.tauri.app/start/prerequisites/) حسب نظام التشغيل

استنسخ المستودع وثبّت الحزم:

<div dir="ltr">

```bash
git clone https://github.com/Abdullah-Alamodi/awraq.git
cd awraq
npm install
```

</div>

لتشغيل التطبيق في وضع التطوير:

<div dir="ltr">

```bash
npm run tauri dev
```

</div>

لإنشاء ملف التثبيت حسب نظام التشغيل:

<div dir="ltr">

```bash
npm run tauri build
```

</div>

## اختصارات لوحة المفاتيح

| الاختصار | الوظيفة |
| --- | --- |
| `Ctrl + S` / `Cmd + S` | حفظ الملاحظات والتظليلات |
| `Ctrl + Scroll` / `Cmd + Scroll` | تكبير الصفحة أو تصغيرها |
| `Ctrl + +` / `Ctrl + -` / `Ctrl + 0` | التكبير أو التصغير أو إعادة الحجم الافتراضي |
| `Esc` | إغلاق شريط أدوات التظليل أو الخروج من وضع إضافة الملاحظات |

## التقنيات المستخدمة

- تطبيق سطح المكتب: Tauri v2 وRust
- واجهة المستخدم: React 19 وTypeScript وTailwind CSS وZustand
- عرض ملفات PDF ومعالجتها: PDF.js v4 وpdf-lib
- معالجة النصوص العربية ودعم اللغات: arabic-pdf-repair وbidi-js وi18next

## المساهمة في المشروع

نرحب بالملاحظات والاقتراحات والمساهمات في تطوير التطبيق. يمكنك الإبلاغ عن مشكلة أو اقتراح ميزة من خلال [GitHub Issues](https://github.com/Abdullah-Alamodi/awraq/issues).

## الترخيص

المشروع متاح بموجب [رخصة MIT](./LICENSE).

</div>
