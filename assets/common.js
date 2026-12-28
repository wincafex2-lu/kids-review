'use strict';
/* 四個頁面共用的小工具：本機儲存、錯題本、讀題庫。
   index.html（複習小書）、spy.html（找出間諜）、games.html（最後一刻揭曉）、cave.html（洞穴大冒險）都要先載入這個檔。
   錯題本存在 localStorage「kr-wrong-v1」，內容是題目代號陣列：「單元檔#題號」，題組小題是「單元檔#題號.小題」。 */
const KR = (() => {
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } },
  };

  // 錯題本：每次都重新讀，這樣同時開好幾個頁面也不會互相蓋掉
  const WRONG = 'kr-wrong-v1';
  const wrong = {
    all: () => new Set(store.get(WRONG, [])),
    mark(key, isWrong) { const w = wrong.all(); if (isWrong) w.add(key); else w.delete(key); store.set(WRONG, [...w]); },
    clear() { store.set(WRONG, []); },
  };

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // 題庫：data/index.json（tools/build-index.mjs 產生）和各單元檔
  const dataUrl = file => 'data/' + file.split('/').map(encodeURIComponent).join('/');
  const getJSON = (url, opt) => fetch(url, opt).then(r => { if (!r.ok) throw Error(url); return r.json(); });
  const loadIndex = () => getJSON('data/index.json', { cache: 'no-cache' });
  const units = new Map();
  const loadUnitFile = file => {
    if (!units.has(file)) { const p = getJSON(dataUrl(file)); units.set(file, p); p.catch(() => units.delete(file)); }
    return units.get(file);
  };

  // 同一科有不同版本時，資料夾寫成「國語（康軒）」；遊戲判斷題型時用括號前的科目名
  const baseSubject = name => String(name || '').replace(/[（(][^（）()]*[）)]$/, '');

  // 英語聽力：先找預先錄好的真人風格語音（data/年級/英語/_audio/單元檔.json，由 tools/make-audio.py 產生），
  // 沒有的句子才退回瀏覽器內建語音。文字裡的「 / 」是停頓，換行的「名字: 句子」是對話（換人換聲音）。
  const clips = new Map();
  const addAudio = map => { for (const [t, b64] of Object.entries(map || {})) if (!clips.has(t)) clips.set(t, b64); };
  const loadAudioPack = file => {
    const i = file.lastIndexOf('/');
    return getJSON(dataUrl(file.slice(0, i) + '/_audio/' + file.slice(i + 1))).then(addAudio).catch(() => { });
  };
  const blobUrls = new Map();
  const clipUrl = t => {
    if (!blobUrls.has(t)) {
      const bin = atob(clips.get(t)), buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      blobUrls.set(t, URL.createObjectURL(new Blob([buf], { type: 'audio/mpeg' })));
    }
    return blobUrls.get(t);
  };
  let player = null;

  const synth = typeof speechSynthesis !== 'undefined' ? speechSynthesis : null;
  // iPhone 會列出很多搞笑聲音（Albert、Bells、Zarvox…），要避開；優先選自然／高品質的聲音
  const ODD = /albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|ralph|fred|junior|kathy|princess|grandma|grandpa|rocko|shelley|flo\b|eddy|reed|sandy|hysterical/i;
  const score = v => (/natural|neural/i.test(v.name) ? 60 : 0) + (/premium/i.test(v.name) ? 50 : 0) + (/enhanced/i.test(v.name) ? 40 : 0)
    + (/google/i.test(v.name) ? 30 : 0) + (/samantha|ava|allison|susan|zoe|nicky|evan|joelle|aria|jenny|libby|sonia/i.test(v.name) ? 20 : 0)
    + (/en[-_]US/i.test(v.lang) ? 10 : /en[-_]GB/i.test(v.lang) ? 5 : 0) - (ODD.test(v.name) ? 200 : 0);
  let voices = [];
  const pickVoices = () => { voices = (synth?.getVoices() || []).filter(v => /^en[-_]/i.test(v.lang)).sort((a, b) => score(b) - score(a)); };
  if (synth) { pickVoices(); synth.addEventListener?.('voiceschanged', pickVoices); }
  const speak = (text, slow) => {
    if (!synth) return false;
    synth.cancel();
    const who = [];
    for (const line of String(text).split('\n')) {
      const m = line.match(/^\s*([A-Z][\w ]{0,15}):\s*(.*)$/);
      let n = 0, body = line;
      if (m) { if (!who.includes(m[1])) who.push(m[1]); n = who.indexOf(m[1]); body = m[2]; }
      for (const part of body.split(' / ')) {
        if (!part.trim()) continue;
        const u = new SpeechSynthesisUtterance(part);
        const v = voices[n % Math.max(voices.length, 1)] || voices[0];
        if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-US';
        if (voices.length < 2 && n % 2) u.pitch = 1.3;
        u.rate = slow ? 0.65 : 0.9;
        synth.speak(u);
      }
    }
    return true;
  };
  const say = (text, slow = false) => {
    if (!text) return false;
    text = String(text);
    if (player) { player.pause(); player = null; }
    synth?.cancel();
    if (clips.has(text)) {
      const a = new Audio(clipUrl(text));
      a.preservesPitch = a.webkitPreservesPitch = true;
      a.playbackRate = slow ? 0.7 : 1;
      player = a;
      // 被下一段打斷（AbortError）或手機還不允許自動播放時不要改用內建語音，免得兩種聲音一起念
      a.play().catch(e => { if (player === a && e.name === 'NotSupportedError') speak(text, slow); });
      return true;
    }
    return speak(text, slow);
  };
  const canSay = () => !!synth || clips.size > 0;

  return { store, wrong, esc, dataUrl, loadIndex, loadUnitFile, baseSubject, say, canSay, loadAudioPack };
})();
