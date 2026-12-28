'use strict';
// The only remote resource is the static page itself. Pairing secrets stay in the fragment.
const $=id=>document.getElementById(id), status=$('status'), video=$('preview');
let session=null, stream=null, generation=0, sending=false, connected=false, starting=false, count=0, activeRequest=null, canvas=document.createElement('canvas');
const text=s=>new TextEncoder().encode(s);
function join(a,b){const r=new Uint8Array(a.length+b.length);r.set(a);r.set(b,a.length);return r;}
function privateIp(s){if(!/^\d{1,3}(\.\d{1,3}){3}$/.test(s))return false;const n=s.split('.').map(Number);return n.every(x=>x>=0&&x<=255)&&(n[0]===10||(n[0]===172&&n[1]>=16&&n[1]<=31)||(n[0]===192&&n[1]===168));}
function parseFragment(fragment){const p=new URLSearchParams(fragment.slice(1));if(['v','ip','port','id','key'].some(k=>p.getAll(k).length!==1)||p.get('v')!=='1')throw Error('PCからQRコードを読み取ってください。');const ip=p.get('ip'),port=Number(p.get('port')),id=p.get('id'),key=p.get('key');if(!privateIp(ip)||!Number.isInteger(port)||port<1024||port>65535||!(/^[A-Za-z0-9_-]{24}$/.test(id))||!(/^[A-Za-z0-9_-]{43}$/.test(key)))throw Error('QRコードが無効です。');const bytes=Uint8Array.from(atob(key.replace(/-/g,'+').replace(/_/g,'/')+'='),x=>x.charCodeAt(0));return {url:`http://${ip}:${port}/lan/v1/${id}`,aad:text('NANA-LAN-1:'+id),bytes};}
async function init(){try{if(!window.isSecureContext||!crypto.subtle||!navigator.mediaDevices?.getUserMedia)throw Error('HTTPSページを対応するChromeで開いてください。');const s=parseFragment(location.hash);history.replaceState(null,'',location.pathname);s.crypto=await crypto.subtle.importKey('raw',s.bytes,{name:'AES-GCM'},false,['encrypt','decrypt']);s.bytes.fill(0);delete s.bytes;session=s;status.textContent='接続準備OK。背面カメラ開始を押してください。';$('start').disabled=false;}catch(e){status.textContent=e.message;}}
async function exchange(kind,data,id){if(id!==generation||!session)throw Error('停止済み');const nonce=crypto.getRandomValues(new Uint8Array(12));const plain=join(Uint8Array.of(kind),data);const enc=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce,additionalData:join(session.aad,text(':in')),tagLength:128},session.crypto,plain));if(id!==generation)throw Error('停止済み');const ctl=new AbortController();activeRequest=ctl;const timer=setTimeout(()=>ctl.abort(),8000);try{const response=await fetch(session.url,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:join(nonce,enc),mode:'cors',signal:ctl.signal,cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',targetAddressSpace:'local'});if(!response.ok){const error=Error('PC応答 '+response.status+'。QRを再発行してください。');error.httpStatus=response.status;throw error;}const buf=new Uint8Array(await response.arrayBuffer());if(buf.length!==40)throw Error('PC認証応答が無効です。');const ack=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:buf.slice(0,12),additionalData:join(session.aad,text(':out')),tagLength:128},session.crypto,buf.slice(12)));if(ack.length!==12||!ack.every((x,i)=>x===nonce[i]))throw Error('PC認証に失敗しました。');}finally{clearTimeout(timer);if(activeRequest===ctl)activeRequest=null;}}
async function frame(kind,id){if(sending||id!==generation||!stream)return;sending=true;try{const w=video.videoWidth,h=video.videoHeight;if(!w||!h){status.textContent='カメラ映像の準備中…';return;}const max=Number($('quality').value),scale=Math.min(1,max/Math.max(w,h));canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));canvas.getContext('2d',{alpha:false}).drawImage(video,0,0,canvas.width,canvas.height);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.88));if(!blob)throw Error('画像生成失敗');await exchange(kind,new Uint8Array(await blob.arrayBuffer()),id);if(id===generation)status.textContent=`送信 ${++count} 枚 ｜ ${canvas.width} × ${canvas.height}`;}finally{sending=false;}}
function stop(){generation++;connected=false;starting=false;activeRequest?.abort();if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;$('start').textContent='背面カメラ開始';$('start').disabled=!session;$('stop').disabled=true;$('still').disabled=true;}
function pauseLink(message){connected=false;starting=false;$('start').textContent='PCへ再接続';$('start').disabled=!session;$('stop').disabled=false;$('still').disabled=true;status.textContent='カメラ映像は表示中。'+message;}
async function loop(id){
  if(id!==generation||!stream||!connected)return;
  const started=performance.now();
  try{await frame(1,id);}catch(e){
    if(id===generation){if(e.httpStatus===429){status.textContent='送信間隔を調整中…';setTimeout(()=>loop(id),650);}else pauseLink('PC送信失敗：'+e.message);}
    return;
  }
  // PC receiver requires at least 120ms after each accepted request.
  if(id===generation&&connected)setTimeout(()=>loop(id),Math.max(160,(Number($('quality').value)>=3840?400:280)-(performance.now()-started)));
}
$('start').onclick=async()=>{
  if(starting||connected||!session)return;
  const id=++generation;starting=true;$('start').disabled=true;$('stop').disabled=false;
  try{
    if(!stream){
      status.textContent='カメラ使用を許可してください。';
      const width=Number($('quality').value);
      const s=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:width},height:{ideal:Math.round(width*9/16)}}});
      if(id!==generation){s.getTracks().forEach(t=>t.stop());return;}
      stream=s;video.srcObject=s;await video.play();
      if(id!==generation)return;
    }
    status.textContent='カメラ起動済み。PCに接続中。ローカルネットワークへのアクセスを許可してください。';
    await exchange(0,new Uint8Array(),id);
    if(id!==generation)return;
    connected=true;starting=false;$('still').disabled=false;
    await new Promise(r=>setTimeout(r,180));loop(id);
  }catch(e){
    if(id!==generation)return;
    if(stream&&video.srcObject&&video.videoWidth)pauseLink('PC接続失敗。同じWi-Fiとローカルネットワーク許可を確認：'+e.message);
    else{stop();status.textContent='カメラを起動できません。Chromeのカメラ許可を確認：'+e.name+' '+e.message;}
  }
};
$('stop').onclick=()=>{stop();status.textContent='停止しました。';};
$('still').onclick=async()=>{if(!stream||!connected||sending)return;const id=generation;try{await frame(2,id);if(id===generation){stop();status.textContent='静止画をPCへ送信しました。';}}catch(e){if(id===generation){pauseLink('静止画送信失敗：'+e.message);}}};
window.addEventListener('pagehide',stop);document.addEventListener('visibilitychange',()=>{if(document.hidden&&stream){stop();status.textContent='バックグラウンド移行により停止しました。';}});init();
