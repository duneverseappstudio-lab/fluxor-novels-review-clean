/* بوابة الانتقال بين الصفحات (نسخة الثقب الأسود السينمائية بقرار المالك 2-12 — تسلسله الخمسة بالحرف):
   1) الصفحة تتشقق وتتكسر كالزجاج وتختفي كاشفة سماء ليلية مرصعة بنجوم متلألئة.
   2) وهج شديد ثم انفجار. 3) ثقب أسود حقيقي يظهر ويبتلع شظايا الزجاج.
   4) عبور/وارب بأسلوب الأنمي داخل الثقب. 5) ضوء أبيض شديد يخفت لتظهر الصفحة الجديدة.
   القواعد: كل رابط داخلي، مغادرة ~2.8ث (حد صارم 4.2ث، أقصى مسموح 15ث)، reduced-motion يتخطاها، خفيفة على الهواتف. */
(function(){
if(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
var NAV_KEY="gw_gate_nav",MAX_WAIT=4200;
var TILT=-0.21;/* ميلان القرص التراكمي */
/* محرك المراحل الخمس على كانفس 2D */
function Tunnel(cv){
  var ctx=cv.getContext("2d"),W,H,CX,CY,FOV,raf=0,t0=performance.now(),last=t0;
  var dpr=Math.min(window.devicePixelRatio||1,1.5);
  function rs(){W=cv.width=innerWidth*dpr;H=cv.height=innerHeight*dpr;cv.style.width=innerWidth+"px";cv.style.height=innerHeight+"px";CX=W/2;CY=H/2;FOV=Math.min(W,H)*.5}
  rs();addEventListener("resize",rs);
  var i,j;
  var S={s:1,mode:"dep"};
  /* نجوم السماء المتلألئة */
  var ST=[];for(i=0;i<180;i++)ST.push({x:Math.random(),y:Math.random(),r:.4+Math.random()*1.2,tw:Math.random()*6.28,ts:1+Math.random()*3});
  /* شظايا زجاج الصفحة: قطاعات من المركز لحواف الشاشة */
  var SH=[],NS=13;
  for(i=0;i<NS;i++){
    var a0=i/NS*6.2832+(Math.random()-.5)*.3,a1=(i+1)/NS*6.2832+(Math.random()-.5)*.3,am=(a0+a1)/2;
    var r0=FOV*(.04+Math.random()*.14),R1=FOV*(.6+Math.random()*.45),R2=Math.max(W,H)*.78;
    var pts=[[r0,am],[R1,a0],[R2,am+(Math.random()-.5)*.25],[R1,a1]];
    var cxx=0,cyy=0;for(j=0;j<4;j++){cxx+=Math.cos(pts[j][1])*pts[j][0];cyy+=Math.sin(pts[j][1])*pts[j][0]}cxx/=4;cyy/=4;
    SH.push({pts:pts,cx:cxx,cy:cyy,ma:Math.atan2(cyy,cxx),md:Math.hypot(cxx,cyy),spin:(Math.random()-.5)*2.4,fill:i%3});
  }
  /* خطوط التشقق المضيئة من المركز */
  var CK=[];for(i=0;i<9;i++){var an=i/9*6.2832+Math.random()*.5,ln=FOV*(.35+Math.random()*.75),p=[[0,0]],d2=0,dan=an;
    for(j=0;j<6;j++){d2+=ln/6;dan+=(Math.random()-.5)*.55;p.push([Math.cos(dan)*d2,Math.sin(dan)*d2])}CK.push(p)}
  /* خطوط الوارب الأنمي */
  var WP=[],WC=["255,255,255","127,212,255","255,217,160","224,170,255"];
  for(i=0;i<85;i++)WP.push({a:Math.random()*6.28,d0:Math.random()*FOV*.6,sp:.7+Math.random()*.9,c:i%4,w:1+Math.random()*2.4});
  /* دقائق تنساق نحو الأفق في مرحلة الثقب */
  var IN=[];for(i=0;i<34;i++)IN.push({a:Math.random()*6.28,d:.2+Math.random()*1,w:.5+Math.random()*.8});
  function ell(rx,q,a0,a1,stroke,w,alpha){
    ctx.save();ctx.translate(CX,CY);ctx.rotate(TILT);ctx.scale(1,q);
    ctx.globalAlpha=alpha;ctx.strokeStyle=stroke;ctx.lineWidth=w;
    ctx.beginPath();ctx.arc(0,0,rx,a0,a1);ctx.stroke();ctx.restore()}
  function hole(sc,al){
    /* ثقب أسود سينمائي (بقرار المالك 2-12 — تصميم فني لا واقعية علمية): قرص تراكمي مضيء + أفق + حلقة فوتونية + قوس معدوس */
    var RH=FOV*.13*sc,RD=FOV*.38*sc;
    ctx.globalCompositeOperation="lighter";
    ell(RD,.32,0,6.2832,"rgba(255,180,90,.13)",RD*.36,.6*al);
    ell(RD*.85,.32,0,6.2832,"rgba(255,205,130,.32)",RD*.17,.9*al);
    ell(RH*1.32,.32,0,6.2832,"rgba(255,250,235,.9)",RD*.04,al);
    ctx.globalCompositeOperation="source-over";
    ctx.globalAlpha=al;ctx.fillStyle="#000";
    ctx.beginPath();ctx.arc(CX,CY,RH,0,6.2832);ctx.fill();
    ctx.globalCompositeOperation="lighter";
    ctx.strokeStyle="rgba(255,225,160,.32)";ctx.lineWidth=RH*.1;
    ctx.beginPath();ctx.arc(CX,CY,RH*1.05,0,6.2832);ctx.stroke();
    ctx.strokeStyle="rgba(255,255,250,.95)";ctx.lineWidth=Math.max(1.3,RH*.025);
    ctx.beginPath();ctx.arc(CX,CY,RH*1.03,0,6.2832);ctx.stroke();
    ctx.strokeStyle="rgba(255,215,140,.55)";ctx.lineWidth=RH*.16;
    ctx.beginPath();ctx.arc(CX,CY-RH*.28,RH*1.5,Math.PI*1.1,Math.PI*1.9);ctx.stroke();
    ctx.strokeStyle="rgba(255,246,225,.8)";ctx.lineWidth=RH*.06;
    ctx.beginPath();ctx.arc(CX,CY-RH*.28,RH*1.34,Math.PI*1.13,Math.PI*1.87);ctx.stroke();
    ell(RD*.8,.32,0,Math.PI,"rgba(255,225,170,.6)",RD*.12,al);
    ell(RD*.9,.32,Math.PI*.55,Math.PI*1.02,"rgba(255,255,255,.4)",RD*.16,.9*al);
    ctx.globalCompositeOperation="source-over"}
  function shard(sh,k,rot,alpha){
    ctx.save();ctx.translate(CX+sh.cx*k,CY+sh.cy*k);ctx.rotate(rot);ctx.scale(k>1?1:k,k>1?1:k);
    ctx.beginPath();
    for(j=0;j<4;j++){var px=Math.cos(sh.pts[j][1])*sh.pts[j][0]-sh.cx,py=Math.sin(sh.pts[j][1])*sh.pts[j][0]-sh.cy;
      j?ctx.lineTo(px,py):ctx.moveTo(px,py)}
    ctx.closePath();
    ctx.globalAlpha=alpha*.92;
    ctx.fillStyle=["#16233f","#1a2a4a","#12203a"][sh.fill];ctx.fill();
    ctx.globalAlpha=alpha*.75;ctx.strokeStyle="rgba(170,210,255,.9)";ctx.lineWidth=1.1*dpr;ctx.stroke();
    ctx.restore()}
  function frame(now){
    var dt=Math.min(.05,(now-last)/1000);last=now;
    var T=(now-t0)/1000;
    ctx.clearRect(0,0,W,H);
    if(S.mode==="out"){
      /* الوصول: خطوط وارب تتلاشى فوق سماء، والومضة البيضاء يتولّاها عنصر الفلاش */
      var oa=Math.max(0,1-T*1.6);
      ctx.fillStyle="rgba(0,0,8,"+(oa*.9)+")";ctx.fillRect(0,0,W,H);
      ctx.globalCompositeOperation="lighter";
      for(i=0;i<WP.length;i++){var w2=WP[i];var dd=w2.d0+T*FOV*2.2*w2.sp;
        ctx.globalAlpha=oa*.8;ctx.strokeStyle="rgba("+WC[w2.c]+",1)";ctx.lineWidth=w2.w*dpr;
        ctx.beginPath();ctx.moveTo(CX+Math.cos(w2.a)*dd,CY+Math.sin(w2.a)*dd);
        ctx.lineTo(CX+Math.cos(w2.a)*(dd+60*dpr*w2.sp),CY+Math.sin(w2.a)*(dd+60*dpr*w2.sp));ctx.stroke()}
      ctx.globalCompositeOperation="source-over";ctx.globalAlpha=1;
      raf=requestAnimationFrame(frame);return}
    /* ===== المغادرة ===== */
    var sa=Math.min(1,Math.max(0,(T-.35)/.45));/* ظهور السماء */
    ctx.fillStyle="rgba(2,4,14,"+sa+")";ctx.fillRect(0,0,W,H);
    for(i=0;i<ST.length;i++){var st=ST[i];st.tw+=dt*st.ts;
      ctx.globalAlpha=sa*(.3+.6*Math.abs(Math.sin(st.tw)));ctx.fillStyle="#d5deef";
      ctx.beginPath();ctx.arc(st.x*W,st.y*H,st.r*dpr,0,6.2832);ctx.fill()}
    /* 1) التشققات (تظهر فوق الصفحة قبل اختفائها) */
    if(T<1.15){var cp=Math.min(1,T/.34),ca=T<.8?1:Math.max(0,1-(T-.8)/.35);
      ctx.globalCompositeOperation="lighter";
      for(i=0;i<CK.length;i++){var pts=CK[i],n=Math.ceil(pts.length*cp);
        ctx.globalAlpha=ca;ctx.strokeStyle="rgba(220,240,255,.95)";ctx.lineWidth=2*dpr;ctx.beginPath();ctx.moveTo(CX,CY);
        for(j=1;j<n;j++)ctx.lineTo(CX+pts[j][0],CY+pts[j][1]);ctx.stroke();
        ctx.globalAlpha=ca*.35;ctx.lineWidth=5*dpr;ctx.stroke()}
      ctx.globalCompositeOperation="source-over"}
    /* 2+3) حركة الشظايا: ثبات ثم دفع الانفجار ثم ابتلاع الثقب */
    var eB=Math.min(1,Math.max(0,(T-.9)/.5));/* تقدم الانفجار */
    var sp=Math.min(1,Math.max(0,(T-1.4)/.8));/* تقدم الابتلاع */
    var shA=Math.min(1,Math.max(0,(T-.3)/.3))*(1-sp*.95);/* ألفا الشظايا */
    if(shA>0.01)for(i=0;i<SH.length;i++){var sh=SH[i];
      var k=1+eB*.55*(1-sp);/* الانفجار يدفعها للخارج */
      k=k*Math.pow(1-sp,1.6);/* الثقب يشدها للمركز ويصغّرها */
      var rot=sh.spin*(eB*.4+sp*1.6)*Math.sign(sh.cx||1);
      shard(sh,Math.max(.001,k),rot,shA)}
    /* 2) الوهج والانفجار */
    if(T>=.9&&T<1.55){var fe=eB;
      ctx.globalCompositeOperation="lighter";
      var eg=ctx.createRadialGradient(CX,CY,0,CX,CY,FOV*(.3+fe*.9));
      eg.addColorStop(0,"rgba(255,255,255,"+(1-fe)+")");eg.addColorStop(.4,"rgba(255,225,160,"+(1-fe)*.6+")");eg.addColorStop(1,"rgba(255,180,90,0)");
      ctx.globalAlpha=1;ctx.fillStyle=eg;ctx.beginPath();ctx.arc(CX,CY,FOV*(.3+fe*.9),0,6.2832);ctx.fill();
      ctx.strokeStyle="rgba(255,240,210,"+(1-fe)*.85+")";ctx.lineWidth=(1-fe)*34*dpr+2;
      ctx.beginPath();ctx.arc(CX,CY,fe*Math.max(W,H)*.9+4,0,6.2832);ctx.stroke();
      ctx.globalCompositeOperation="source-over"}
    /* 3) الثقب الأسود يظهر ويبتلع */
    if(T>=1.4&&T<2.35){var hs=Math.min(1,(T-1.4)/.16);hole(hs,Math.min(1,(T-1.4)/.3));
      ctx.globalCompositeOperation="lighter";
      for(i=0;i<IN.length;i++){var p=IN[i];
        p.d-=dt*S.s*.07/(p.d+.07);p.a+=dt*S.s*p.w/(p.d+.18);
        if(p.d<=.12){p.d=.8+Math.random()*.45;p.a=Math.random()*6.28}
        var rr=p.d*FOV;if(rr<FOV*.13*hs)continue;
        ctx.globalAlpha=Math.min(1,(p.d-.1)*3)*.8;ctx.strokeStyle="rgba(215,232,255,1)";
        ctx.lineWidth=Math.max(.7,(1.3-p.d)*1.6)*dpr;
        ctx.beginPath();ctx.arc(CX,CY,rr,p.a,p.a+Math.min(1.4,.22/(p.d+.09)));ctx.stroke()}
      ctx.globalCompositeOperation="source-over"}
    /* 4) الوارب الأنمي */
    if(T>=2.2){var eW=Math.min(1,(T-2.2)/.6);
      ctx.globalCompositeOperation="lighter";
      var wg=ctx.createRadialGradient(CX,CY,0,CX,CY,FOV*(.2+eW*.7));
      wg.addColorStop(0,"rgba(255,255,255,"+(.5+eW*.5)+")");wg.addColorStop(.5,"rgba(190,225,255,"+eW*.5+")");wg.addColorStop(1,"rgba(0,0,0,0)");
      ctx.globalAlpha=1;ctx.fillStyle=wg;ctx.beginPath();ctx.arc(CX,CY,FOV*(.2+eW*.7),0,6.2832);ctx.fill();
      for(i=0;i<WP.length;i++){var w3=WP[i];var d3=w3.d0+eW*eW*Math.max(W,H)*1.15*w3.sp;
        ctx.globalAlpha=Math.min(1,eW*2.2)*.9;ctx.strokeStyle="rgba("+WC[w3.c]+",1)";
        ctx.lineWidth=w3.w*dpr*(1+eW);
        ctx.beginPath();ctx.moveTo(CX+Math.cos(w3.a)*d3,CY+Math.sin(w3.a)*d3);
        ctx.lineTo(CX+Math.cos(w3.a)*(d3+30+eW*150*dpr*w3.sp),CY+Math.sin(w3.a)*(d3+30+eW*150*dpr*w3.sp));ctx.stroke()}
      /* الغسق الأبيض الختامي */
      ctx.globalCompositeOperation="source-over";
      ctx.fillStyle="rgba(255,255,255,"+(eW*eW*.8)+")";ctx.fillRect(0,0,W,H)}
    raf=requestAnimationFrame(frame)}
  raf=requestAnimationFrame(frame);
  S.setSpeed=function(s){S.s=s};S.stop=function(){cancelAnimationFrame(raf);removeEventListener("resize",rs)};
  return S}
function mk(){
  var g=document.createElement("div");g.className="gw-gate";g.setAttribute("aria-hidden","true");
  g.innerHTML='<canvas class="gw-cv"></canvas><div class="gw-flash"></div><div class="gw-emblem"><b>عالم الخيال</b><small>REALM OF IMAGINATION</small></div>';
  return g}
/* الوصول عبر البوابة: ومضة ثم النفق يتلاشى والصفحة تتجمّع من الضوء */
try{if(sessionStorage.getItem(NAV_KEY)){sessionStorage.removeItem(NAV_KEY);
  var g2=mk();g2.classList.add("show","in");document.documentElement.appendChild(g2);
  if(document.body)document.body.classList.add("gw-asm");else addEventListener("DOMContentLoaded",function(){document.body.classList.add("gw-asm")});
  var t2=Tunnel(g2.querySelector(".gw-cv"));t2.mode="out";
  setTimeout(function(){g2.classList.add("out")},650);
  setTimeout(function(){t2.stop();g2.remove();if(document.body)document.body.classList.remove("gw-asm")},1500);
}}catch(e){}
/* المغادرة: الصفحة تميل وتتباعد ثم يبتلعها النفق */
document.addEventListener("click",function(e){
  if(e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
  var a=e.target&&e.target.closest?e.target.closest("a[href]"):null;if(!a)return;
  if(a.target||a.hasAttribute("download"))return;
  var h=a.getAttribute("href")||"";
  if(!h||h.charAt(0)==="#"||/^(javascript|mailto|tel):/i.test(h))return;
  var u;try{u=new URL(h,location.href)}catch(x){return}
  if(u.origin!==location.origin)return;
  if(u.pathname===location.pathname&&u.search===location.search&&u.hash)return;
  e.preventDefault();
  try{sessionStorage.setItem(NAV_KEY,"1")}catch(x){}
  var g=mk();g.classList.add("show");document.documentElement.appendChild(g);
  Tunnel(g.querySelector(".gw-cv"));
  requestAnimationFrame(function(){requestAnimationFrame(function(){g.classList.add("shut");if(document.body)document.body.classList.add("gw-pull")})});
  var done=false;function go(){if(!done){done=true;location.href=u.href}}
  setTimeout(go,2800);setTimeout(go,MAX_WAIT);
});
})();
