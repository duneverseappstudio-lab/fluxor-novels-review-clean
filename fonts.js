/* مكتبة الخطوط المجانية (رخص مفتوحة OFL) — مستضافة محليًا داخل الموقع في /fonts، بلا أي خدمة خارجية.
   كل خط يُحمَّل من ملفه المحلي عند أول استخدام فقط حتى لا تثقل الصفحة. بقرار المالك 2-12 (استضافة ذاتية + 20 عربي + 20 لاتيني) */
window.GWFLIB=(function(){
/* ك: المفتاح | ن: الاسم | هـ: الاسم اللاتيني | س: عائلة CSS | ع: عربي؟ */
var F=[
{k:"modern",n:"الحديث",e:"System Modern",css:'system-ui,"Segoe UI",Tahoma,Arial,sans-serif',ar:1},
{k:"amiri",n:"أميري",e:"Amiri",css:'"Amiri","Noto Naskh Arabic",Georgia,serif',ar:1},
{k:"noto-naskh",n:"النسخ",e:"Noto Naskh Arabic",css:'"Noto Naskh Arabic","Amiri",Georgia,serif',ar:1},
{k:"noto-kufi",n:"الكوفي",e:"Noto Kufi Arabic",css:'"Noto Kufi Arabic","Segoe UI",Tahoma,sans-serif',ar:1},
{k:"noto-sans-arabic",n:"نوتو سانس",e:"Noto Sans Arabic",css:'"Noto Sans Arabic",Tahoma,sans-serif',ar:1},
{k:"cairo",n:"القاهرة",e:"Cairo",css:'"Cairo",Tahoma,sans-serif',ar:1},
{k:"tajawal",n:"تجوّل",e:"Tajawal",css:'"Tajawal",Tahoma,sans-serif',ar:1},
{k:"almarai",n:"المراعي",e:"Almarai",css:'"Almarai",Tahoma,sans-serif',ar:1},
{k:"vazirmatn",n:"وزيرمتن",e:"Vazirmatn",css:'"Vazirmatn",Tahoma,sans-serif',ar:1},
{k:"rubik",n:"روبيك",e:"Rubik",css:'"Rubik",Tahoma,sans-serif',ar:1},
{k:"scheherazade",n:"شهرزاد",e:"Scheherazade New",css:'"Scheherazade New","Amiri",serif',ar:1},
{k:"lateef",n:"لطيف",e:"Lateef",css:'"Lateef","Scheherazade New",serif',ar:1},
{k:"markazi",n:"المركزي",e:"Markazi Text",css:'"Markazi Text","Amiri",serif',ar:1},
{k:"aref-ruqaa",n:"الرقعة",e:"Aref Ruqaa",css:'"Aref Ruqaa","Amiri",serif',ar:1},
{k:"reem-kufi",n:"ريم كوفي",e:"Reem Kufi",css:'"Reem Kufi","Noto Kufi Arabic",sans-serif',ar:1},
{k:"rakkas",n:"ركّاس",e:"Rakkas",css:'"Rakkas","Aref Ruqaa",serif',ar:1},
{k:"changa",n:"تشانغا",e:"Changa",css:'"Changa",Tahoma,sans-serif',ar:1},
{k:"el-messiri",n:"المسيري",e:"El Messiri",css:'"El Messiri",Tahoma,sans-serif',ar:1},
{k:"harmattan",n:"هارماتان",e:"Harmattan",css:'"Harmattan",Tahoma,sans-serif',ar:1},
{k:"mada",n:"مادة",e:"Mada",css:'"Mada",Tahoma,sans-serif',ar:1},
{k:"plex-arabic",n:"بلكس",e:"IBM Plex Sans Arabic",css:'"IBM Plex Sans Arabic",Tahoma,sans-serif',ar:1},
{k:"merriweather",n:"ميريويذر",e:"Merriweather",css:'"Merriweather",Georgia,serif',ar:0},
{k:"lora",n:"لورا",e:"Lora",css:'"Lora",Georgia,serif',ar:0},
{k:"playfair",n:"بلايفير",e:"Playfair Display",css:'"Playfair Display",Georgia,serif',ar:0},
{k:"pt-serif",n:"بي تي",e:"PT Serif",css:'"PT Serif",Georgia,serif',ar:0},
{k:"garamond",n:"غاراموند",e:"EB Garamond",css:'"EB Garamond",Georgia,serif',ar:0},
{k:"crimson",n:"كريمسون",e:"Crimson Pro",css:'"Crimson Pro",Georgia,serif',ar:0},
{k:"libre",n:"ليبر",e:"Libre Baskerville",css:'"Libre Baskerville",Georgia,serif',ar:0},
{k:"cormorant",n:"كورمورانت",e:"Cormorant Garamond",css:'"Cormorant Garamond",Georgia,serif',ar:0},
{k:"spectral",n:"سبكترال",e:"Spectral",css:'"Spectral",Georgia,serif',ar:0},
{k:"inter",n:"إنتر",e:"Inter",css:'"Inter",Arial,sans-serif',ar:0},
{k:"roboto",n:"روبوتو",e:"Roboto",css:'"Roboto",Arial,sans-serif',ar:0},
{k:"open-sans",n:"أوبن سانس",e:"Open Sans",css:'"Open Sans",Arial,sans-serif',ar:0},
{k:"montserrat",n:"مونتسيرات",e:"Montserrat",css:'"Montserrat",Arial,sans-serif',ar:0},
{k:"poppins",n:"بوبينز",e:"Poppins",css:'"Poppins",Arial,sans-serif',ar:0},
{k:"nunito",n:"نونيتو",e:"Nunito",css:'"Nunito",Arial,sans-serif',ar:0},
{k:"source-sans",n:"سورس سانس",e:"Source Sans 3",css:'"Source Sans 3",Arial,sans-serif',ar:0},
{k:"oswald",n:"أوزوالد",e:"Oswald",css:'"Oswald",Arial,sans-serif',ar:0},
{k:"raleway",n:"راليوي",e:"Raleway",css:'"Raleway",Arial,sans-serif',ar:0},
{k:"dm-sans",n:"دي إم",e:"DM Sans",css:'"DM Sans",Arial,sans-serif',ar:0},
{k:"work-sans",n:"وورك سانس",e:"Work Sans",css:'"Work Sans",Arial,sans-serif',ar:0}
];
/* توافق المفاتيح القديمة المخزنة في gwrs */
var LEG={naskh:"amiri",ruqaa:"noto-kufi"};
var ld={};
function norm(k){return LEG[k]||k||"modern"}
function byK(k){k=norm(k);for(var i=0;i<F.length;i++)if(F[i].k===k)return F[i];return F[0]}
/* تحميل كسول من الاستضافة المحلية: يضيف رابط CSS الخط مرة واحدة ثم يعيد وعدًا */
function load(k){var f=byK(k);if(f.k==="modern")return Promise.resolve(f);if(ld[f.k])return ld[f.k];ld[f.k]=new Promise(function(ok){var l=document.createElement("link");l.rel="stylesheet";l.href="/fonts/"+f.k+".css";l.onload=function(){ok(f)};l.onerror=function(){ok(f)};document.head.appendChild(l)});return ld[f.k]}
return {list:F,norm:norm,byK:byK,load:load,css:function(k){return byK(k).css}};
})();
