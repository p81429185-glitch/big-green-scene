/**
 * Tryb VSL: kod wykonywany na stronie hosta, doklejany za `PLAYER_RUNTIME` W TYM SAMYM domknięciu
 * (widzi `v`, `a`, `m`, `w`, `want`, `play()`, `seek()` itd.) — wyłącznie gdy VSL jest włączony.
 * Zasady zapisu jak w playerRuntime.ts: ES5, bez backslashy, backticków i `${`, komentarze całoliniowe,
 * wartości tylko z obiektu konfiguracji.
 *
 * Bazowy runtime pozostaje nietknięty. Jego funkcje są deklaracjami w tym samym domknięciu, więc tryb VSL
 * podmienia wybrane wiązania (`play`, `seek`, `at`, `tp`, `ap2`, `fail`, `tear`, `ui`) na wersje, które wołają oryginał.
 * Całość jest w try/catch: błąd w VSL zostawia działający zwykły player i widoczne elementy strony.
 *
 * Obiekt `C.vsl` (buduje go vslSnippet.ts):
 *   v, ti – id i tytuł filmu,         ap – tekst nakładki autoplay albo "",
 *   re    – wznowienie,               cta – null albo { t, u, s, n } (tekst, URL, sekunda, nowa karta),
 *   rv    – null albo { q, s, c } (selektor, sekunda, klasa ukrywająca — wspólna dla playerów z tym samym selektorem),
 *   bf    – blokada przewijania w przód, ev – zdarzenia, an – URL analityki albo "",
 *   pv    – podgląd w panelu (bez zdarzeń, analityki i localStorage), t – teksty.
 *
 * Stany: podgląd bez dźwięku (`pm`) → dźwięk od początku (`sound()`), a dalej zwykły player.
 */
const RUNTIME_SOURCE = String.raw`
(function(){
var V=C.vsl,H=d.documentElement,hc=V.rv?V.rv.c:"bgs-h";
function init(){
var pm=0,pz=0,used=0,see=0,hold=null,pan=null,vo=null,t0=0,obs=null,bd=0;
var B=[],P="",mx=0,la=-1,fin=0,done={},hid=0,cta=null,sv=0,ls=0,ps2=0,sent="",sid,nid="",key="bgsv:"+V.v,rec;
var F={p:0,u:0,cs:0,cc:0,f:0},i0;
for(i0=0;i0<100;i0++)B[i0]=0;

// ---------- pamięć (localStorage bywa zablokowany: każdy dostęp w try) ----------
function get(k){try{return V.pv?null:W.localStorage.getItem(k);}catch(e){return null;}}
function put(k,x){try{if(!V.pv)W.localStorage.setItem(k,x);return !V.pv;}catch(e){return false;}}
function uid(){try{return W.crypto.randomUUID();}catch(e){}return "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g,function(){return Math.floor(Math.random()*16).toString(16);});}
function num(x){x=+x;return x>0&&isFinite(x)?x:0;}
try{rec=JSON.parse(get(key));}catch(e){}
rec=rec&&typeof rec==="object"?rec:{};
mx=num(rec.m);fin=rec.e?1:0;
function got(j){return B[j]||P.charAt(j)==="1";}
function cnt(){var n=0,j;for(j=0;j<100;j++)if(got(j))n++;return n;}
// Podgląd bez dźwięku nie jest oglądaniem, więc niczego nie zapisuje; element bez danych (po błędzie) też nie nadpisuje pozycji.
function save(end){
var t=end?0:v.currentTime,j,s2="";
if(pm||pz||!(mx>0||fin)||(!end&&!(t>0&&v.readyState>0)))return;
for(j=0;j<100;j++)s2+=got(j)?"1":"0";
sv=Date.now();put(key,JSON.stringify({t:Math.floor(t),m:Math.floor(mx),d:Math.floor(D()),e:fin,w:s2}));
}

// ---------- zdarzenia i analityka ----------
function em(n){
if(done[n])return;done[n]=1;
if(!V.ev||V.pv)return;
function o(){return {event:n,videoId:V.v,title:V.ti,seconds:Math.round(v.currentTime)||0};}
var x;
try{w.dispatchEvent(new CustomEvent("bgs:vsl",{bubbles:true,detail:o()}));}catch(e){}
try{if(W.dataLayer&&W.dataLayer.push)W.dataLayer.push(o());}catch(e){}
try{if(typeof W.fbq==="function"){x=o();delete x.event;W.fbq("trackCustom",n,x);}}catch(e){}
}
function utm(k){try{return (new URLSearchParams(W.location.search).get(k)||"").slice(0,100);}catch(e){return "";}}
if(V.an){
sid=uid();nid=get("bgsv:n")||"";
if(!/^[0-9a-f-]{36}$/i.test(nid)){nid=uid();if(!put("bgsv:n",nid))nid="";}
}
// Każda wysyłka niesie pełny stan sesji; bez zmian od poprzedniej nic nie wysyłamy.
// sendBeacon nie zdradza odpowiedzi, a przeglądarka wypisuje w konsoli każde 404. Dlatego pierwsza wysyłka idzie przez fetch
// i sprawdza serwer: 4xx (np. brak funkcji) wyłącza analitykę do końca sesji. ps2: 0 = przed, 1 = w toku, 2 = działa, 3 = wyłączona.
// x: strona znika, więc nie czekamy na wynik sprawdzenia.
function ftc(x,mode){return W.fetch(V.an,{method:"POST",body:x,headers:{"Content-Type":"text/plain"},keepalive:true,credentials:"omit",mode:mode});}
function send(now){
var x,r,ok=0;
// Ukryty duplikat playera (osobna sekcja na telefon) nie jest załadowaniem, dopóki nikt go nie odtworzy.
if(!F.p&&!w.getClientRects().length)return;
if(!V.an||ps2===3||(ps2===1&&now!==1))return;
ls=Date.now();
x=JSON.stringify({v:V.v,s:sid,n:nid,p:F.p,u:F.u,cs:F.cs,cc:F.cc,f:F.f,w:B.join(""),d:Math.round(D()),
h:(W.location.hostname||"").slice(0,100),us:utm("utm_source"),uc:utm("utm_campaign"),
dv:/Mobi|Android|iP(hone|ad|od)/.test(navigator.userAgent)||(/Mac/.test(navigator.platform||"")&&navigator.maxTouchPoints>1)?"m":"d"});
if(x===sent)return;
sent=x;
if(!ps2){
ps2=2;
if(now!==1)try{
r=ftc(x,"cors");ps2=1;
r.then(function(q){ps2=q.status>=400&&q.status<500&&q.status!==429?3:2;if(q.status>=400)sent="";send();},function(){ps2=2;sent="";send();});
return;
}catch(e){ps2=2;}
}
try{ok=navigator.sendBeacon&&navigator.sendBeacon(V.an,x);}catch(e){}
if(!ok)try{r=ftc(x,"no-cors");if(r&&r["catch"])r["catch"](N);}catch(e){}
}

// ---------- CTA i odsłanianie elementów strony ----------
// hid: 1 = ten player ukrywa, 2 = odsłonięte. Klasa jest wspólna dla playerów z tym samym selektorem, więc wystarczy,
// że jeden z nich dojdzie do momentu; znacznik H[hc] mówi pozostałym (także tworzonym później), żeby już nie ukrywały.
function show1(){if(V.rv&&hid<2){hid=2;H.classList.remove(hc);H[hc]=1;}}
function due(s){return fin||mx>=s;}
function act(){
if(V.rv&&due(V.rv.s))show1();
if(V.cta&&!cta&&due(V.cta.s)&&w.parentNode)mkcta();
}
function mkcta(){
var l=d.createElement("a");cta=d.createElement("div");cta.className="bgs-cta";
l.href=V.cta.u;l.textContent=V.cta.t;
if(V.cta.n){l.target="_blank";l.rel="noopener";}
function hit(e){if(e.type==="auxclick"&&e.button!==1)return;F.cc=1;em("vsl_cta_click");send();if(own())fs();}
on(l,"click",hit);on(l,"auxclick",hit);
cta.appendChild(l);
place();
}
// Pełny ekran pokazuje tylko kontener playera, więc na ten czas CTA wchodzi do środka, a potem wraca pod film.
// Natywny pełny ekran iPhone'a nie pokaże żadnego przycisku: pokazanie liczymy dopiero po wyjściu z niego.
function own(){var e=d.fullscreenElement||d.webkitFullscreenElement;return !!e&&(e===w||w.contains(e));}
function place(){
if(!cta||!w.parentNode)return;
if(own()){if(cta.parentNode!==w)w.appendChild(cta);}
else if(cta.previousSibling!==w)w.parentNode.insertBefore(cta,w.nextSibling);
if(!F.cs&&!v.webkitDisplayingFullscreen){F.cs=1;em("vsl_cta_show");send();}
}
if(V.cta){
on(w,"fullscreenchange",place);on(w,"webkitfullscreenchange",place);on(v,"webkitendfullscreen",function(){setTimeout(place,0);});
// Bazowy player połyka dotknięcie przy ukrytych kontrolkach; CTA było już widoczne, więc działa od razu.
on(w,"pointerdown",function(e){if(cta&&cta.contains(e.target))blk=0;},true);
}
if(V.rv&&due(V.rv.s))show1();
if(V.rv&&!hid&&!H[hc]){
hid=1;H.classList.add(hc);
// Selektor niepoprawny albo obejmujący sam player: niczego nie ukrywamy.
try{(function(l){for(var j=0;j<l.length;j++)if(l[j].contains(w)||w.contains(l[j]))show1();})(d.querySelectorAll(V.rv.q));}catch(e){show1();}
// Zegar sprzątania rusza od razu (nie dopiero w rozgrzewce): po usunięciu playera ze strony (SPA) elementy muszą wrócić.
if(hid===1&&!iv)iv=setInterval(tick,5000);
}

// ---------- postęp: liczą się tylko faktycznie odtworzone fragmenty ----------
function prog(){
var t=v.currentTime,x=D(),j;
if(pm||pz||v.seeking)return;
if((roll||v.ended)&&la>=0&&t>la&&x)for(j=Math.floor(la/x*100);j<Math.min(100,Math.ceil(t/x*100));j++)B[j]=1;
la=t;
if(!roll&&!v.ended)return;
if(t>mx)mx=t;
j=cnt();
if(j>25)em("vsl_25");if(j>50)em("vsl_50");if(j>75)em("vsl_75");
act();
j=Date.now();
if(j-sv>3000)save();
if(j-ls>15000)send();
}
// Początek prawdziwego oglądania (nie podglądu).
function beg(){
if(pm||pz)return;
used=1;bind(1);F.p=1;em("vsl_play");
if(!m.muted&&m.volume>0){F.u=1;em("vsl_unmute");}
send();
}
on(v,"playing",function(){if(pm){F.p=1;em("vsl_play");send();}else beg();});
on(m,"volumechange",function(){if(!pm&&roll&&!F.u&&!m.muted)beg();});
on(v,"timeupdate",prog);
on(v,"seeking",function(){
la=-1;
// Przewijanie z pominięciem naszych kontrolek (natywny pełny ekran iOS, klawisze multimedialne).
if(V.bf&&!pm&&!pz&&v.currentTime>mx+1.5)v.currentTime=mx;
});
on(v,"pause",function(){save();});
on(v,"ended",function(){
if(pm)return;
prog();la=-1;fin=1;
if(cnt()>=90){F.f=1;em("vsl_complete");}
act();save(1);send();
if(cta&&v.webkitDisplayingFullscreen)try{v.webkitExitFullscreen();}catch(e){}
});

// ---------- blokada przewijania w przód ----------
var seek0=seek,at0=at;
if(V.bf){
seek=function(t){if(t>mx)t=Math.max(mx,Math.min(t,v.currentTime));seek0(t);};
at=function(e){return Math.min(at0(e),Math.max(mx,v.currentTime));};
}

// ---------- podgląd bez dźwięku ----------
var play0=play,tp0=tp,ap0=ap2,ui0=ui,fail0=fail,tear0=tear;
function foc(b){try{if(b.contains(d.activeElement))pb.focus({preventScroll:true});}catch(e){}}
function mute(x){m.muted=x;if(!a)v.muted=x;vs();}
// Koniec podglądu; pz=1: kadr stoi w środku podglądu, więc następny start idzie od zera.
function out(){pm=0;pz=1;used=1;v.loop=false;mute(false);cl("vp",0);}
// Klik w nakładkę (gest widza): dźwięk i film od początku.
function sound(){
if(pm)out();
pz=0;pos=0;la=-1;t0=Date.now();
seek0(0);play0();foc(vo);
if(roll)beg();
}
play=function(){used=1;if(pm||pz)sound();else play0();};
// Jak w bazie, ale odmowa autoplay kończy podgląd: zostaje zwykły duży przycisk play.
tp=function(){
var p;
if(!pm){tp0();return;}
try{p=v.play();}catch(e){}
if(p&&p["catch"])p["catch"](function(e){if(pm&&e&&e.name==="NotAllowedError"){want=0;out();ui();}});
};
ap2=function(){if(!pm)ap0();};
function lab(){if(pm){bp.setAttribute("aria-label",T.pl);pb.setAttribute("aria-label",T.pl);}}
ui=function(){ui0();lab();};
on(v,"play",lab);
fail=function(msg,now){
// Nieudany podgląd: bez komunikatu, widz jeszcze o nic nie prosił. Po kliknięciu player spróbuje ponownie.
if(pm){want=0;out();}
fail0(msg,now);
// Film nie działa (także przed kliknięciem): oferta i przycisk nie mogą przepaść. Brak internetu mija sam, więc się nie liczy;
// na niedozwolonej domenie przycisku nie dajemy.
if(failed!==T.o){show1();if(V.cta&&!cta&&failed!==T.d&&w.parentNode)mkcta();}
};
tear=function(){if(V.rv){hid=2;H.classList.remove(hc);H[hc]=0;}bind(0);tear0();};
function run(){
var ok=see&&!d.hidden&&!(hold&&!hold.paused&&hold.isConnected!==false);
if(!pm){
if(!ok||used||started||want||failed||pan)return;
pm=1;v.loop=true;mute(true);cl("vp",1);
}
if(ok&&!want){want=1;if(ready)go();else warm();ui();}
else if(!ok&&(want||!v.paused)){want=0;v.pause();ui();}
}
// Inny film albo dźwięk na stronie (także spoza naszych playerów) wycisza sens podglądu: czekamy, aż skończy.
// Zdarzenia mediów nie bąbelkują, ale faza przechwytywania na dokumencie je widzi.
function snd(e){
var t=e.target;
if(w.isConnected===false){bind(0);return;}
if(!t||w.contains(t))return;
if(e.type!=="pause"&&e.type!=="ended"&&!t.muted&&t.volume>0&&!t.paused)hold=t;
else if(t===hold)hold=null;
else return;
run();
}
function vch(){
if(w.isConnected===false){bind(0);return;}
if(d.hidden){prog();save();send(1);}
run();
}
function bye(){prog();save();send(1);}
function bind(x){
if(x===bd)return;bd=x;
// Player usunięty ze strony (SPA): dosyłamy końcówkę oglądania.
if(!x)send(1);
var k=(x?"add":"remove")+"EventListener";
if(V.ap)["playing","volumechange","pause","ended"].forEach(function(n){d[k](n,snd,true);});
d[k]("visibilitychange",vch);W[k]("pagehide",bye);
}
bind(1);
function btn(c,tx){var b=d.createElement("button");b.type="button";b.className="bgs-"+c;b.textContent=tx;return b;}

// ---------- wznowienie: powracający widz dostaje wybór zamiast autoplay ----------
function resume(t){
var c=btn("vc",V.t.c),z=btn("vz",V.t.z),k=d.createElement("small");
k.textContent=fmt(t);c.appendChild(k);
pan=d.createElement("div");pan.className="bgs-vr";pan.setAttribute("role","group");pan.setAttribute("aria-label",V.t.c);
function end(x){
var o=pan;
pan=null;used=1;
if(x){
P=typeof rec.w==="string"?rec.w:"";
// Progi osiągnięte w poprzedniej wizycie nie są nowym zdarzeniem.
[25,50,75].forEach(function(n){if(cnt()>n)done["vsl_"+n]=1;});
if(mx<t)mx=t;
if(v.readyState>0)seek0(t);else pos=t;
}
t0=Date.now();cl("vq",0);play0();foc(o);
if(o.parentNode)o.parentNode.removeChild(o);
}
// Na kontenerze w fazie przechwytywania: bazowy player połyka pierwsze dotknięcie przy ukrytych kontrolkach, a ten panel był już widoczny.
on(w,"click",function(e){
var t=e.target;
if(!pan||!pan.contains(t))return;
e.stopImmediatePropagation();e.preventDefault();
if(c.contains(t))end(1);else if(z.contains(t))end(0);
},true);
pan.appendChild(c);pan.appendChild(z);w.appendChild(pan);cl("vq",1);
}
i0=num(rec.t);
if(V.re&&i0>10&&!(num(rec.d)&&i0>=rec.d*.95))resume(i0);

if(V.ap){
vo=btn("vo","");i0=d.createElement("span");i0.className="bgs-vi";
// Ikona głośnika z paska kontrolek (przekreślona, dopóki player jest wyciszony).
if(mu.firstChild)i0.appendChild(mu.firstChild.cloneNode(true));
i0.appendChild(d.createElement("span")).textContent=V.ap;
vo.appendChild(i0);w.appendChild(vo);
on(w,"click",function(e){
// Drugi klik odruchowego dwukliku w nakładkę nie może zatrzymać filmu, który właśnie ruszył.
var x=Date.now()-t0<500;
if((!pm&&!x)||(er&&er.contains(e.target)))return;
e.stopImmediatePropagation();e.preventDefault();
if(pm)play();
},true);
on(w,"dblclick",function(e){if(Date.now()-t0<900)e.stopImmediatePropagation();},true);
i0=navigator.connection;
if(W.IntersectionObserver&&!(i0&&i0.saveData)&&!(W.matchMedia&&W.matchMedia("(prefers-reduced-motion: reduce)").matches)){
obs=new IntersectionObserver(function(es){
var x=es[es.length-1],k=d.readyState==="complete",g=0;
see=x.isIntersecting&&x.intersectionRatio>=.5;
function r1(){if(!g){g=1;bind(1);run();}}
// Start nie konkuruje z ładowaniem strony hosta, ale też nie czeka na nią w nieskończoność.
if(k||!see)r1();else{on(W,"load",r1);setTimeout(r1,1500);}
},{threshold:[0,.5]});
obs.observe(w);
}
}
act();
if(V.an)setTimeout(function(){send();},0);
}
try{init();}catch(e){H.classList.remove(hc);}
})();
`;

function compact(source: string): string {
  return source
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("//"))
    .join("\n");
}

/** Doklejane za `PLAYER_RUNTIME`; wymaga `C.vsl`. */
export const VSL_RUNTIME = compact(RUNTIME_SOURCE);
