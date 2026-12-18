/**
 * Kod wykonywany na stronie hosta (klienta) — część snippetu generowanego przez
 * `generatePlayerCode`. To jest zwykły ES5 w stringu: bez Reacta, bez zależności,
 * bez zmiennych globalnych (poza `window.Hls`, które definiuje samo hls.js).
 *
 * Zasady przy edycji:
 *  - żadnych backslashy, backticków ani `${` w kodzie runtime (String.raw),
 *  - komentarze tylko jako całe linie zaczynające się od `//` (są wycinane),
 *  - każda instrukcja kończy się średnikiem / klamrą (wcięcia są usuwane),
 *  - wartości z konfiguracji trafiają tu wyłącznie przez obiekt `C` (JSON),
 *    nigdy przez sklejanie stringów.
 *
 * Model ładowania (decyzja właściciela, wariant „b"):
 *  1. wejście na stronę  → tylko poster + przycisk play (zero JS playera z sieci),
 *  2. player blisko viewportu / pointerenter / touchstart → „rozgrzewka":
 *     preconnect, hls.js (pomijany przy natywnym HLS na Apple), manifest i playlista
 *     poziomu startowego (`autoStartLoad:false`; ładowanie zatrzymywane, zanim ruszy
 *     pierwszy segment), preconnect do hosta segmentów; przy „Ogranicz do domeny"
 *     najpierw bramka get-embed-url,
 *  3. kliknięcie play → `hls.startLoad()` + `video.play()` (segmenty dopiero teraz).
 *
 * Obiekt `C`:
 *   id   – id kontenera,
 *   hls  – URL manifestu Mux albo "",
 *   src  – publiczny URL MP4 (źródło albo fallback) albo "",
 *   gate – null albo { u: URL edge function, k: klucz anon, v: video_id },
 *   lib  – URL przypiętej wersji hls.js,
 *   sri  – skrót SRI pliku `lib` (integrity) albo "",
 *   mw   – szerokość zapasowa (CSS) dla kontenera bez szerokości albo "",
 *   pw   – szerokość (px), dla której dobrano `sizes` postera; 0 = poster bez srcset,
 *   t    – teksty UI.
 */
const RUNTIME_SOURCE = String.raw`
var d=document,W=window,s=d.currentScript,w=s&&s.parentNode,l,i;
// Kontener szukamy przez currentScript; fallback po id (także gdy ten sam snippet wklejono 2x).
if(!w||w.id!==C.id||w._bgs){w=null;l=d.querySelectorAll('[id="'+C.id+'"]');for(i=0;i<l.length;i++)if(!l[i]._bgs){w=l[i];break;}}
if(!w)return;
w._bgs=1;
function q(c){return w.querySelector(".bgs-"+c);}
function on(e,n,f,o){e.addEventListener(n,f,o);}
function cl(c,f){w.classList.toggle("bgs-"+c,!!f);}
function N(){}
var v=q("v"),a=q("a"),m=a||v,ps=q("ps"),ct=q("c"),pt=q("pt"),bar=q("pr"),fl=q("pf"),tm=q("t"),pb=q("pl"),bp=q("bp"),vol=q("vol"),mu=q("mu"),sbt=q("sb"),sm=q("sm"),qw=q("qw"),qbt=q("qb"),qm=q("qm"),fsb=q("fs"),T=C.t;
var hls=null,src=C.src,fb=C.src,want=0,roll=0,started=0,warmed=0,ready=0,loading=0,failed=0,nohls=0,nt=0,gen=0,pos=0,nr=0,mr=0,au=0,ab=0,fw=0,lt=0,er=null,io=null;
var ht=0,vis=0,touch=0,visDown=0,eat=0,blk=0,drag=0,dt=0,mo=null,pf=0,dur=0,fo="",iv=0,ol=0,pw=C.pw;
var ap=/^((?!chrome|android|crios|fxios).)*safari/i.test(navigator.userAgent)||/iP(hone|ad|od)/.test(navigator.userAgent);
function nat(){return !!v.canPlayType("application/vnd.apple.mpegurl");}
function idle(){return !want&&(v.paused||v.ended);}
// Długość filmu: z elementu <video>, a zanim ją pozna — z playlisty pobranej w rozgrzewce.
function vd(){var x=v.duration;return x>0&&isFinite(x)?x:0;}
function D(){return vd()||dur;}

// ---------- UI ----------
function arm(){clearTimeout(ht);ht=setTimeout(hide,3000);}
function show(){vis=1;cl("on",1);arm();}
// Fokus z klawiatury wewnątrz playera: kontrolki nie mogą zniknąć spod fokusu.
function kf(){var x=d.activeElement;try{return !!x&&x!==w&&w.contains(x)&&x.matches(":focus-visible");}catch(e){return false;}}
function hide(){clearTimeout(ht);if(drag||mo||kf()){arm();return;}if(started&&idle())return;vis=0;cl("on",0);}
function ui(){
var act=!idle(),t=act?T.pa:T.pl;
cl("act",act);cl("busy",want&&!roll);
pb.setAttribute("aria-label",t);bp.setAttribute("aria-label",t);
if(started&&!act)show();
}
function p2(x){return(x<10?"0":"")+x;}
function fmt(x){x=x>0&&isFinite(x)?Math.floor(x):0;var h=Math.floor(x/3600),mm=Math.floor(x%3600/60);return(h?h+":"+p2(mm):mm)+":"+p2(x%60);}
function upd(){
var x=D(),t=drag?dt:v.currentTime,pc,tx;
if(!x){tm.textContent=fmt(t);return;}
pc=Math.max(0,Math.min(100,t/x*100));tx=fmt(t)+" / "+fmt(x);
fl.style.width=pc+"%";tm.textContent=tx;
bar.setAttribute("aria-valuenow",Math.round(pc));bar.setAttribute("aria-valuetext",tx);
}
function mb(x){return x===sm?sbt:qbt;}
function menu(x,kb){
var o=mo,k;
if(o){k=o.contains(d.activeElement);o.classList.remove("bgs-o");mb(o).setAttribute("aria-expanded","false");mo=null;if(k)mb(o).focus();}
if(x&&x!==o){
// Wąski player: menu rozciąga się nad całym paskiem; szeroki: nad swoim przyciskiem.
k=(w.classList.contains("bgs-n")?ct:x.parentNode).getBoundingClientRect().top-w.getBoundingClientRect().top-8;
x.style.maxHeight=Math.max(88,k)+"px";
x.classList.add("bgs-o");mb(x).setAttribute("aria-expanded","true");mo=x;
k=x.querySelector(".bgs-sel");
if(k){x.scrollTop=k.offsetTop-(x.clientHeight-k.offsetHeight)/2;if(kb)k.focus();}
show();
}
}
function pick(mn,b){var k=mn.children,j;for(j=0;j<k.length;j++){k[j].classList.toggle("bgs-sel",k[j]===b);k[j].setAttribute("aria-checked",k[j]===b?"true":"false");}}
function item(mn,label,f,alt){
var b=d.createElement("button");b.type="button";b.className="bgs-mi";b.setAttribute("role","menuitemradio");b.setAttribute("aria-checked","false");b.textContent=label;
if(alt)b.setAttribute("data-s",alt);
on(b,"click",function(){f();pick(mn,b);menu(null);});mn.appendChild(b);return b;
}
// Progi: <480 px pasek w dwóch rzędach (postęp nad przyciskami), <320 px bez czasu, <236 px bez menu i skipów.
function sz(){
var x=w.clientWidth;
// Kontener bez szerokości (flex bez flex:1, float, inline-block) dawał player 0x0. Ukryta zakładka (display:none) ma offsetParent=null — tam nic nie ruszamy.
if(!x&&C.mw&&w.offsetParent&&!w.style.minWidth){w.style.minWidth=C.mw;x=w.clientWidth;}
cl("n",x<480);cl("x",x<320);cl("xx",x<236);
// Player szerszy niż założono w atrybucie sizes postera → ostrzejszy wariant ze srcset.
if(ps&&pw&&x>pw){pw=x;ps.sizes=x+"px";}
}

// ---------- błędy ----------
function err(msg){
if(er)w.removeChild(er);
er=d.createElement("div");er.className="bgs-er";er.setAttribute("role","alert");
var p=d.createElement("div"),b;
p.textContent=msg;er.appendChild(p);
// Odmowa domeny: ponowienie niczego nie zmieni, więc bez przycisku.
if(msg!==T.d){b=d.createElement("button");b.type="button";b.className="bgs-rb";b.textContent=T.r;on(b,"click",function(){want=1;retry();});er.appendChild(b);}
w.appendChild(er);cl("e",1);
}
// v.pause() zdejmuje ewentualne oczekujące play() (odblokowanie gestu na pustym <video>).
function fail(msg,now){if(msg===T.e&&navigator.onLine===false)msg=T.o;failed=msg;roll=0;fw=want;if(want||now)err(msg);want=0;try{v.pause();}catch(e){}ui();}
function retry(){
if(er){w.removeChild(er);er=null;cl("e",0);}
pos=v.currentTime||pos;failed=0;ready=0;loading=0;nohls=0;pf=0;nr=0;mr=0;gen++;
if(hls){hls.destroy();hls=null;}
if(C.gate)gate();else eng();
if(want&&!ready)tp();
ui();
}

// ---------- silnik odtwarzania ----------
function pre(h){var k=d.querySelector('link[rel="preconnect"][href="'+h+'"]');if(k)k.parentNode.removeChild(k);k=d.createElement("link");k.rel="preconnect";k.href=h;k.crossOrigin="anonymous";d.head.appendChild(k);}
// Host segmentów znamy z playlisty poziomu pobranej w rozgrzewce — rozgrzewamy połączenie przed kliknięciem (bez pobierania czegokolwiek).
function lp(){var t=Date.now();if(fo&&ready&&!loading&&t-lt>8000){lt=t;pre(fo);}}
function ev(t,n){var e;try{e=new Event(n);}catch(x){e=d.createEvent("Event");e.initEvent(n,false,false);}t.dispatchEvent(e);}
// Strona hosta z loaderem AMD (RequireJS: Magento, Moodle): hls.min.js (UMD) zarejestrowałoby się jako moduł anonimowy,
// nie ustawiło window.Hls i wywołało błąd „Mismatched anonymous define()". Pobieramy więc plik sami (z kontrolą integrity)
// i uruchamiamy go z przesłoniętym define/module/exports; gdy CSP strony zabrania eval — przez require() hosta.
function amd(t){
function rq(){try{W.require([C.lib],function(H){if(H&&!W.Hls)W.Hls=H;ev(t,W.Hls?"load":"error");},function(){ev(t,"error");});}catch(e){ev(t,"error");}}
// k: 1 = gotowe, 2 = plik poprawny (integrity), ale strona zabrania eval → require() hosta, 0 = błąd pobrania albo integrity.
fetch(C.lib,C.sri?{integrity:C.sri}:{}).then(function(r){return r.text();}).then(function(x){try{new Function("define","module","exports",x).call(W);}catch(e){return 2;}return W.Hls?1:0;},function(){return 0;}).then(function(k){if(k===1)ev(t,"load");else if(k===2&&typeof W.require==="function")rq();else ev(t,"error");});
}
// hls.js ładowany asynchronicznie i tylko raz na stronę (wspólny <script> dla wielu embedów).
function lib(cb){
var t,to,done=0;
function fin(ok){if(done)return;done=1;clearTimeout(to);cb(ok&&!!W.Hls);}
if(W.Hls){cb(1);return;}
t=d.querySelector('script[data-bgs-hls="'+C.lib+'"]');
if(t&&t._bgsDone){cb(!!W.Hls);return;}
if(!t||t._bgsErr){
if(t)t.parentNode.removeChild(t);
t=d.createElement("script");t.setAttribute("data-bgs-hls",C.lib);
on(t,"load",function(){t._bgsDone=1;});on(t,"error",function(){t._bgsErr=1;});
if(typeof W.define==="function"&&W.define.amd){t.type="text/plain";d.head.appendChild(t);amd(t);}
else{
t.src=C.lib;t.async=true;
// SRI: podmieniony plik na CDN nie wykona się na stronie klienta (zadziała wtedy fallback jak przy błędzie sieci).
if(C.sri){t.integrity=C.sri;t.crossOrigin="anonymous";}
d.head.appendChild(t);
}
}
// Osobne zadanie po ewaluacji hls.js: tworzenie instancji nie skleja się z nią w jedno długie zadanie.
on(t,"load",function(){setTimeout(function(){fin(1);},0);});on(t,"error",function(){fin(0);});
// CDN, który nie odpowiada (połączenie wisi bez błędu), nie może zostawić wiecznego spinnera.
to=setTimeout(function(){fin(0);},10000);
}
function tp(){var p;try{p=v.play();}catch(e){}if(p&&p.catch)p.catch(function(e){if(e&&e.name==="NotAllowedError"){want=0;ui();}});}
// Gdy playlista z rozgrzewki jeszcze leci (pf), hls.js sam przejdzie do segmentów — bez drugiego startLoad().
function go(){if(hls&&!loading){loading=1;if(!pf||pos)hls.startLoad(pos||-1);pf=0;pos=0;}tp();}
function rdy(){ready=1;if(want)go();}
function useNat(){nt=1;v.preload="metadata";v.src=C.hls;rdy();}
function mp4(u){nt=0;v.preload="metadata";v.src=u;rdy();}
function lh(x){return Math.min(x.width||x.height,x.height||x.width)||0;}
// Menu jakości z faktycznych poziomów manifestu (bez pozycji, których film nie ma).
function qbuild(){
var L=hls.levels||[],hs=[],j,x;
qm.textContent="";
pick(qm,item(qm,"Auto",function(){if(hls)hls.currentLevel=-1;qbt.textContent="Auto";}));
qbt.textContent="Auto";
for(j=0;j<L.length;j++){x=lh(L[j]);if(x&&hs.indexOf(x)<0)hs.push(x);}
hs.sort(function(p,n){return n-p;});
hs.forEach(function(n){item(qm,n+"p",function(){
if(!hls)return;
var K=hls.levels||[],b=-1,k;
for(k=0;k<K.length;k++)if(lh(K[k])===n&&(b<0||(K[k].bitrate||0)>(K[b].bitrate||0)))b=k;
if(b>=0){hls.currentLevel=b;qbt.textContent=n+"p";}
});});
qw.style.display=hs.length>1?"":"none";
}
function attach(){
var H=W.Hls,E=H.Events,h,cn=navigator.connection;
// maxDevicePixelRatio działa od hls.js 1.6 (w 1.5.x jest ignorowane) — zostawione na przyszły upgrade.
// maxMaxBufferLength:30 — bufor do przodu najwyżej 30 s (domyślnie hls.js dobija do ok. 100 s przy 1080p).
var o={autoStartLoad:false,startLevel:-1,capLevelToPlayerSize:true,maxDevicePixelRatio:2,maxMaxBufferLength:30,backBufferLength:30,enableWorker:true};
// Domyślnie hls.js pobiera pierwszy fragment w najniższej jakości tylko jako test łącza i go wyrzuca
// (2 playlisty + 2 fragmenty do pierwszej klatki). Gdy przeglądarka zna przepustowość (Network Information API),
// startujemy od razu z poziomu dobranego ostrożnie (połowa szacunku) — 1 playlista + 1 fragment.
if(cn&&cn.downlink>0){
o.testBandwidth=false;o.abrEwmaDefaultEstimate=Math.max(5e5,Math.min(5e6,cn.downlink*5e5));
// Wolne łącze (< 5 Mb/s): segment trafia do dekodera w trakcie pobierania, więc pierwsza klatka nie czeka na cały
// 5-sekundowy segment (zmierzone na Slow 4G: 2,7 s -> 1,5 s). W hls.js to tryb oznaczony jako eksperymentalny
// (fetch + strumień), dlatego włączamy go tylko tam, gdzie zysk jest duży; Network Information API mają wyłącznie
// przeglądarki Chromium — Firefox i Safari zostają przy zwykłym pobieraniu.
if(cn.downlink<5)o.progressive=true;
}
h=hls=new H(o);
h.on(E.MANIFEST_PARSED,function(){
if(h!==hls)return;
qbuild();rdy();
// Rozgrzewka: playlista poziomu startowego „na zapas", żeby po kliknięciu leciał już tylko segment.
if(!loading&&E.LEVEL_UPDATED&&h.stopLoad){pf=1;h.startLoad(-1);}
});
// LEVEL_UPDATED przychodzi z kontrolera strumienia PRZED jego tick() (hls.js 1.5.7, stream-controller.onLevelLoaded),
// więc stopLoad() w tym miejscu zatrzymuje ładowanie, zanim ruszy pierwszy segment.
if(E.LEVEL_UPDATED)h.on(E.LEVEL_UPDATED,function(e,x){
if(h!==hls)return;
var k=x&&x.details,f=k&&k.fragments&&k.fragments[0];
if(k&&!k.live&&k.totalduration>0){dur=k.totalduration;upd();}
if(f&&f.url)try{fo=new URL(f.url,d.baseURI).origin;}catch(z){}
if(pf&&!loading){pf=0;h.stopLoad();lt=0;lp();}
});
h.on(E.ERROR,function(e,x){
if(h!==hls||!x||!x.fatal)return;
// Błąd samej playlisty „na zapas": porzucamy po cichu, kliknięcie zacznie ładowanie normalnie.
if(pf&&!loading){pf=0;h.stopLoad();return;}
// Błąd sieci w trakcie oglądania ponawiamy do 3 razy; nieudany manifest tylko raz (potem fallback/komunikat).
if(x.type===H.ErrorTypes.NETWORK_ERROR&&nr<(ready?3:1)){nr++;setTimeout(function(){if(h!==hls)return;if(!ready)h.loadSource(C.hls);else if(loading)h.startLoad();},1000*nr);}
// recoverMediaError podpina MediaSource od nowa: element wraca do stanu "paused", a hls.js 1.5.x przy autoStartLoad:false
// nie wznawia ładowania — robimy to sami (od bieżącej pozycji) i wznawiamy odtwarzanie, jeśli widz oglądał.
else if(x.type===H.ErrorTypes.MEDIA_ERROR&&mr<2){mr++;var c=v.currentTime;h.recoverMediaError();if(loading)h.startLoad(c||-1);if(want)tp();}
else{pos=v.currentTime||pos;h.destroy();hls=null;ready=0;loading=0;qw.style.display="none";if(fb){nohls=1;mp4(fb);}else fail(T.e);}
});
h.attachMedia(v);h.loadSource(C.hls);
}
function eng(){
var g=++gen;
if(C.hls&&!nohls){
if(ap&&nat()){useNat();return;}
pre("https://stream.mux.com");
lib(function(ok){
if(g!==gen)return;
if(ok&&W.Hls.isSupported&&W.Hls.isSupported())attach();
else if(nat())useNat();
else if(fb){nohls=1;mp4(fb);}
else fail(T.e);
});
}else if(src)mp4(src);
else fail(T.e);
}
// Bramka „Ogranicz do domeny": dopiero odpowiedź z url pozwala ruszyć źródło wideo.
function gate(){
var g=++gen;
fetch(C.gate.u,{method:"POST",headers:{"Content-Type":"application/json",apikey:C.gate.k,Authorization:"Bearer "+C.gate.k},body:JSON.stringify({video_id:C.gate.v})})
.then(function(r){return r.json().then(function(j){return{s:r.status,j:j};});})
.then(function(r){
if(g!==gen)return;
if(r.j&&r.j.url){fb=r.j.url;if(!C.hls)src=r.j.url;eng();}
// Tylko 403 oznacza niedozwoloną stronę (komunikat od razu). 400/401/404/429/5xx to błąd ogólny — ponawialny.
else if(r.s===403)fail(T.d,1);
else fail(T.e);
})
.catch(function(){if(g===gen)fail(T.e);});
}
function onl(){if(failed&&fw&&failed!==T.d){want=1;retry();}}
function lis(x){if(x!==ol){ol=x;W[(x?"add":"remove")+"EventListener"]("online",onl);}}
// Co 5 s: korekta dryfu dodatkowej ścieżki audio oraz sprzątanie po usunięciu kontenera z DOM (SPA, Turbo, pjax).
function tick(){
if(w.isConnected===false){tear();return;}
if(a&&roll&&Math.abs(v.currentTime-a.currentTime)>.3)a.currentTime=v.currentTime;
}
function tear(){
clearInterval(iv);iv=0;lis(0);
pos=v.currentTime||pos;gen++;
if(hls){hls.destroy();hls=null;}
want=0;roll=0;ready=0;loading=0;pf=0;warmed=0;failed=0;
try{v.pause();if(a)a.pause();}catch(e){}
ui();
}
function warm(){
if(warmed)return;warmed=1;
if(io)io.disconnect();
if(a)a.preload="metadata";
if(!iv)iv=setInterval(tick,5000);
// Po powrocie sieci ponawiamy sami, jeśli błąd przerwał oglądanie.
lis(1);
if(C.hls&&!(ap&&nat()))lib(N);
if(C.gate)gate();else eng();
}
// Rozgrzewka czeka na wolną chwilę wątku głównego (ewaluacja hls.js nie konkuruje ze skryptami strony hosta).
function idl(){if(W.requestIdleCallback)W.requestIdleCallback(function(){warm();},{timeout:1500});else warm();}
function near(){if(d.readyState==="complete")idl();else{on(W,"load",idl);setTimeout(warm,3000);}}

// ---------- sterowanie ----------
// Dodatkowa ścieżka audio: gdy przeglądarka odrzuci play() (np. iOS poza gestem), pokazujemy stan wyciszenia
// i wznawiamy dźwięk przy następnym dotknięciu playera.
function ap2(){var p=a.play();if(p&&p.catch)p.catch(function(e){if(e&&e.name==="NotAllowedError"){ab=1;cl("mut",1);}});}
function play(){
want=1;cl("go",1);
// Odblokowanie <audio> w tym samym geście (iOS); właściwy start audio na zdarzeniu "playing".
if(a&&!au){au=1;var p=a.play();if(p&&p.catch)p.catch(N);if(!roll)a.pause();}
if(failed){retry();return;}
if(ready)go();else{warm();if(!ready)tp();}
ui();
}
function pause(){want=0;v.pause();if(a)a.pause();ui();}
function toggle(){if(idle())play();else pause();}
function seek(t){v.currentTime=t;if(a)a.currentTime=t;}
function skip(x){seek(Math.max(0,Math.min(vd(),v.currentTime+x)));show();}
// defaultPlaybackRate: zmiana źródła (fallback MP4, recoverMediaError) resetuje playbackRate do wartości domyślnej.
function rate(e,r){e.defaultPlaybackRate=r;e.playbackRate=r;e.preservesPitch=true;e.mozPreservesPitch=true;e.webkitPreservesPitch=true;}
function vs(){vol.value=m.muted?0:m.volume;vol.setAttribute("aria-valuetext",Math.round(vol.value*100)+"%");cl("mut",m.muted||m.volume===0);mu.setAttribute("aria-label",m.muted?T.um:T.mu);}
function at(e){var r=pt.getBoundingClientRect();return Math.max(0,Math.min(1,(e.clientX-r.left)/(r.width||1)))*vd();}
function end(e){if(!drag)return;drag=0;cl("dr",0);if(e.type==="pointerup")seek(at(e));upd();}
function fs(){
var p,el=d.fullscreenElement||d.webkitFullscreenElement,x=function(){if(v.webkitEnterFullscreen)try{v.webkitEnterFullscreen();}catch(e){}};
// Wychodzimy tylko z WŁASNEGO pełnego ekranu; cudzy element strony hosta zostawiamy w spokoju.
if(el&&(el===w||w.contains(el))){(d.exitFullscreen||d.webkitExitFullscreen).call(d);return;}
if(w.requestFullscreen){p=w.requestFullscreen();if(p&&p.catch)p.catch(x);}
else if(w.webkitRequestFullscreen)w.webkitRequestFullscreen();
else x();
}

on(v,"click",function(){if(eat){eat=0;return;}if(touch&&started&&!idle()&&!visDown)return;toggle();});
on(v,"dblclick",function(){if(!touch&&started)fs();});
// Start z dużego przycisku: fokus przechodzi na przycisk pauzy w pasku (duży przycisk znika).
on(bp,"click",function(){toggle();if(d.activeElement===bp)pb.focus();});
on(pb,"click",toggle);
on(q("skb"),"click",function(){skip(-15);});on(q("skf"),"click",function(){skip(15);});
on(v,"play",ui);
on(v,"playing",function(){
roll=1;nr=0;mr=0;
if(!started){started=1;cl("st",1);}
if(a){if(Math.abs(a.currentTime-v.currentTime)>.1)a.currentTime=v.currentTime;a.playbackRate=v.playbackRate;ap2();}
// Timer ukrywania uzbrajamy także bez ruchu wskaźnika (start/wznowienie z klawiatury, powrót sieci).
if(vis)arm();
ui();
});
on(v,"waiting",function(){roll=0;if(a)a.pause();ui();});
on(v,"pause",function(){roll=0;if(v.readyState>0)want=0;if(a)a.pause();ui();});
on(v,"ended",function(){roll=0;want=0;if(a)a.pause();ui();});
on(v,"emptied",function(){roll=0;ui();});
on(v,"error",function(){
if(hls||!v.error)return;
roll=0;
if(nt&&fb){pos=v.currentTime||pos;nohls=1;mp4(fb);}else fail(T.e);
});
on(v,"loadedmetadata",function(){if(pos&&!hls){try{v.currentTime=pos;}catch(e){}pos=0;}upd();});
on(v,"timeupdate",upd);on(v,"durationchange",upd);

// Prawy przycisk myszy nie zaczyna przeciągania (menu kontekstowe połyka pointerup); utrata przechwycenia kończy je.
on(bar,"pointerdown",function(e){if(e.button||!vd())return;drag=1;cl("dr",1);dt=at(e);try{bar.setPointerCapture(e.pointerId);}catch(x){}upd();e.preventDefault();});
on(bar,"pointermove",function(e){if(drag){dt=at(e);upd();}});
on(bar,"pointerup",end);on(bar,"pointercancel",end);on(bar,"lostpointercapture",end);

on(mu,"click",function(){m.muted=!m.muted;if(!m.muted&&m.volume===0)m.volume=1;vs();});
on(vol,"input",function(){var x=parseFloat(vol.value);m.volume=x;m.muted=x===0;vs();});
// e.detail===0: kliknięcie z klawiatury (Enter/spacja) — fokus przechodzi na bieżącą pozycję menu.
on(sbt,"click",function(e){menu(sm,!e.detail);});on(qbt,"click",function(e){menu(qm,!e.detail);});
[.25,.5,.75,1,1.25,1.5,1.75,2,3,4].forEach(function(r){
var b=item(sm,r===1?T.no:r+"x",function(){rate(v,r);if(a)rate(a,r);sbt.textContent=r+"x";},r===1?"1x":"");
if(r===1)pick(sm,b);
});
on(fsb,"click",fs);
// Pełny ekran niedostępny (np. iframe bez allowfullscreen) → bez przycisku, który nic nie robi.
if((d.fullscreenEnabled===false||d.webkitFullscreenEnabled===false)&&!d.fullscreenEnabled&&!d.webkitFullscreenEnabled&&!v.webkitEnterFullscreen)fsb.style.display="none";

// Kontrolki: mysz = hover, dotyk = tap pokazuje (ukryte nie łapią dotyku), auto-ukrywanie po 3 s.
on(w,"pointerdown",function(e){
touch=e.pointerType==="touch"||e.pointerType==="pen";visDown=vis;eat=0;
// Dotyk przy ukrytych kontrolkach ma je tylko pokazać. Przeglądarka mobilna wyznacza cel "click" dopiero po oderwaniu
// palca, czyli już w świeżo odkryty przycisk — to jedno kliknięcie blokujemy niżej.
blk=touch&&!vis?Date.now():0;
if(mo&&!mo.parentNode.contains(e.target)){menu(null);eat=1;}
if(ab&&roll){ab=0;ap2();vs();}
show();warm();
},true);
on(w,"click",function(e){
var x=blk,t=e.target;blk=0;
// Kadr, duży przycisk play i komunikat błędu były widoczne przed dotykiem — te działają normalnie.
if(x&&Date.now()-x<1500&&t!==v&&t!==bp&&!(er&&er.contains(t))){e.stopPropagation();e.preventDefault();}
},true);
on(w,"pointermove",function(e){if(e.pointerType==="mouse")show();});
on(w,"pointerleave",function(e){if(e.pointerType==="mouse"){menu(null);hide();}});
on(w,"pointerenter",function(){warm();lp();});
on(w,"touchstart",function(){warm();lp();},{passive:true});
on(w,"focusin",show);
// Klawiatura: każdy klawisz pokazuje kontrolki; Escape zamyka menu; strzałki w menu i na pasku postępu.
on(w,"keydown",function(e){
var k=e.key,t=e.target,x;
show();
if(mo&&(k==="Escape"||k==="Esc")){menu(null);e.stopPropagation();return;}
if(mo&&mo.contains(t)&&(k==="ArrowDown"||k==="ArrowUp")){x=k==="ArrowDown"?t.nextSibling:t.previousSibling;if(x)x.focus();e.preventDefault();return;}
if(t===bar&&vd()){
x=k==="ArrowRight"||k==="ArrowUp"?5:k==="ArrowLeft"||k==="ArrowDown"?-5:0;
if(k==="Home")seek(0);else if(k==="End")seek(vd());else if(x)skip(x);else return;
upd();e.preventDefault();
}
});

if(a){
v.muted=true;
on(v,"seeked",function(){a.currentTime=v.currentTime;});
on(v,"ratechange",function(){a.playbackRate=v.playbackRate;});
}
// Zepsuty poster (usunięty plik, zablokowany host, offline): czarne tło z przyciskiem play zamiast ikony błędu i tekstu alt.
if(ps){
on(ps,"error",function(){ps.style.display="none";});
on(ps,"load",function(){ps.style.display="";});
if(ps.complete&&!ps.naturalWidth&&ps.getAttribute("src"))ps.style.display="none";
}
// ResizeObserver sam wywoła sz() po pierwszym layoucie — bez wymuszania przeliczenia układu w trakcie parsowania strony.
// Wyjątek: element 0x0 (kontener bez szerokości) nie dostaje pierwszego powiadomienia, więc szerokość zapasową
// ustawiamy w najbliższej klatce, jeszcze przed pierwszym malowaniem (bez przesunięcia układu strony).
if(W.ResizeObserver){new ResizeObserver(sz).observe(w);if(C.mw&&W.requestAnimationFrame)W.requestAnimationFrame(sz);}else{on(W,"resize",sz);sz();}
vs();ui();
if(W.IntersectionObserver){
io=new IntersectionObserver(function(es){for(var k=0;k<es.length;k++)if(es[k].isIntersecting){io.disconnect();near();break;}},{rootMargin:"50% 0px"});
io.observe(w);
}else near();
`;

/** Usuwa komentarze-linie, wcięcia i puste linie. Nie jest to minifikator — tylko odchudzenie. */
function compact(source: string): string {
  return source
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("//"))
    .join("\n");
}

/** Ciało funkcji `function(C){ … }` wykonywanej na stronie hosta. */
export const PLAYER_RUNTIME = compact(RUNTIME_SOURCE);
