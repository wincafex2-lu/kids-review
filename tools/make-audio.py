#!/usr/bin/env python3
"""產生英語聽力的語音包（比瀏覽器內建語音自然）。

每個英語單元檔 data/年級/英語/NN-單元.json，會產生 data/年級/英語/_audio/NN-單元.json，
內容是 {"要念的文字": "MP3 的 base64"}。網站念英文時先找語音包，找不到才用瀏覽器內建語音，
所以新增題目後沒跑這個程式也能用，只是聲音比較生硬。

要念的文字包括：題目的 listen（含聽短文）、重點複習 words 的 say 和例句、speakOptions 題目的選項。
文字裡的「 / 」會停頓一下；換行開頭寫「名字: 」是對話，不同的人用不同聲音，名字本身不念。

用法（需要 Python 3.10 以上、ffmpeg）：
  pip install kokoro-onnx soundfile
  下載 Kokoro 模型（Apache 2.0）：
    https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.int8.onnx
    https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
  python tools/make-audio.py 模型.onnx voices.bin            # 處理所有英語單元
  python tools/make-audio.py 模型.onnx voices.bin 三年級/英語  # 只處理某個資料夾
"""
import base64, hashlib, json, re, subprocess, sys, tempfile
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / 'data'
CACHE = ROOT / '.audio-cache'  # 已產生過的句子不再重做（不進版控）
SR = 24000
SPEED = 0.9
NARRATOR = 'af_heart'
FEMALE = ['af_heart', 'af_bella', 'af_sarah', 'af_nicole']
MALE = ['am_michael', 'am_adam', 'am_liam', 'am_eric']
# 對話裡的名字對應男生／女生的聲音；沒列到的名字輪流用
GIRLS = {'Amy', 'Lily', 'Mom', 'Mia', 'Ann', 'Kate', 'Lisa', 'Teacher', 'Grandma', 'Sister'}
BOYS = {'Ben', 'Tom', 'Kevin', 'Dad', 'Sam', 'Jack', 'Ken', 'Tim', 'Grandpa', 'Brother'}
SENTENCE = re.compile(r'(?<=[.!?])\s+')
SPEAKER = re.compile(r'^\s*([A-Z][\w ]{0,15}):\s*(.*)$')


def texts_of(unit):
    out = []
    def q_texts(q):
        if q.get('listen'):
            out.append(q['listen'])
        if q.get('speakOptions'):
            out.extend(q.get('options', []))
        for it in q.get('items', []) if q.get('type') == 'group' else []:
            q_texts(it)
    for q in unit.get('questions', []):
        q_texts(q)
    for b in unit.get('review', []):
        if b.get('kind') != 'words':
            continue
        for w in b.get('items', []):
            if w.get('say'):
                out.append(w['say'] if isinstance(w['say'], str) else w['word'])
                if w.get('example'):
                    out.append(w['example'])
    seen, res = set(), []
    for t in out:
        if t and t not in seen:
            seen.add(t)
            res.append(t)
    return res


def silence(sec):
    return np.zeros(int(SR * sec), dtype=np.float32)


def trim(a, th=0.01):
    # 去掉每句前後多餘的靜音，停頓長短才會一致
    idx = np.where(np.abs(a) > th)[0]
    return a[max(idx[0] - 1200, 0):idx[-1] + 2400] if len(idx) else a


def synth(k, text):
    voices, used = {}, {'f': 0, 'm': 0}
    def voice_for(name):
        if name not in voices:
            g = 'f' if name in GIRLS else 'm' if name in BOYS else ('f' if len(voices) % 2 else 'm')
            pool = FEMALE if g == 'f' else MALE
            # 旁白固定用 af_heart，對話裡的女生從第二個聲音開始，聽得出換人
            voices[name] = pool[(used[g] + (1 if g == 'f' else 0)) % len(pool)]
            used[g] += 1
        return voices[name]
    # 每一句分開合成再接起來：句子之間停 0.45 秒，換行（下一句台詞或換人）停 0.8 秒，「 / 」停 0.7 秒。
    # 整段一起合成的話，句子會黏在一起、該停的地方不停。
    parts = [silence(0.15)]
    for line in text.split('\n'):
        m = SPEAKER.match(line)
        v, body = (voice_for(m.group(1)), m.group(2)) if m else (NARRATOR, line)
        segs = [x.strip() for x in body.split(' / ') if x.strip()]
        for si, seg in enumerate(segs):
            sents = [x for x in SENTENCE.split(seg) if x.strip()]
            for ti, sent in enumerate(sents):
                a, sr = k.create(sent, voice=v, speed=SPEED, lang='en-us')
                assert sr == SR
                parts.append(trim(a.astype(np.float32)))
                parts.append(silence(0.45 if ti < len(sents) - 1 else 0.7 if si < len(segs) - 1 else 0.8))
    return np.concatenate(parts)


def mp3_b64(k, text):
    key = hashlib.sha1(f'v2|{NARRATOR}|{SPEED}|{text}'.encode()).hexdigest()
    f = CACHE / f'{key}.mp3'
    if not f.exists():
        CACHE.mkdir(exist_ok=True)
        with tempfile.NamedTemporaryFile(suffix='.wav') as w:
            sf.write(w.name, synth(k, text), SR)
            subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', w.name, '-ac', '1', '-ar', '24000',
                            '-codec:a', 'libmp3lame', '-b:a', '32k', str(f)], check=True)
    return base64.b64encode(f.read_bytes()).decode()


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    k = Kokoro(sys.argv[1], sys.argv[2])
    where = DATA / sys.argv[3] if len(sys.argv) > 3 else DATA
    for p in sorted(where.rglob('*.json')):
        rel = p.relative_to(DATA).parts
        if len(rel) != 3 or rel[1].split('（')[0] != '英語' or rel[2].startswith('_'):
            continue
        unit = json.loads(p.read_text('utf8'))
        ts = texts_of(unit)
        pack = {t: mp3_b64(k, t) for t in ts}
        out = p.parent / '_audio' / p.name
        out.parent.mkdir(exist_ok=True)
        out.write_text(json.dumps(pack, ensure_ascii=False, separators=(',', ':')) + '\n', 'utf8')
        print(f'{"/".join(rel)}：{len(ts)} 句，{out.stat().st_size // 1024} KB')


if __name__ == '__main__':
    main()
