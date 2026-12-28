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

  // 英語聽力：用瀏覽器內建的語音朗讀（不用音檔）。優先選美式英語的聲音。
  const synth = typeof speechSynthesis !== 'undefined' ? speechSynthesis : null;
  const pickVoice = () => {
    const vs = synth?.getVoices() || [];
    const en = vs.filter(v => /^en[-_]/i.test(v.lang));
    return en.find(v => /en[-_]US/i.test(v.lang) && v.localService) || en.find(v => /en[-_]US/i.test(v.lang)) || en[0] || null;
  };
  let voice = null;
  if (synth) { voice = pickVoice(); synth.addEventListener?.('voiceschanged', () => { voice = pickVoice(); }); }
  const say = (text, slow = false) => {
    if (!synth || !text) return false;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(String(text));
    u.lang = voice?.lang || 'en-US';
    if (voice) u.voice = voice;
    u.rate = slow ? 0.6 : 0.85;
    synth.speak(u);
    return true;
  };
  const canSay = () => !!synth;

  return { store, wrong, esc, dataUrl, loadIndex, loadUnitFile, baseSubject, say, canSay };
})();
