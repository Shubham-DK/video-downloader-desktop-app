"""Devanagari (Hindi) -> casual Hinglish romanisation, e.g. 'शाम को निकलते हैं' -> 'shaam ko nikalte hain'.
Rule based (schwa deletion + common-word table); output is a DRAFT meant to be reviewed."""
import re

CONS = {"क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n", "च": "ch", "छ": "chh", "ज": "j", "झ": "jh",
        "ञ": "n", "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n", "त": "t", "थ": "th", "द": "d",
        "ध": "dh", "न": "n", "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m", "य": "y", "र": "r",
        "ल": "l", "ळ": "l", "व": "v", "श": "sh", "ष": "sh", "स": "s", "ह": "h",
        "क़": "q", "ख़": "kh", "ग़": "gh", "ज़": "z", "ड़": "r", "ढ़": "rh", "फ़": "f", "य़": "y"}
NUKTA = {"क": "क़", "ख": "ख़", "ग": "ग़", "ज": "ज़", "ड": "ड़", "ढ": "ढ़", "फ": "फ़", "य": "य़"}
VOW = {"अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ऋ": "ri", "ए": "e", "ऐ": "ai",
       "ओ": "o", "औ": "au", "ऑ": "o", "ऍ": "e"}
SIGN = {"ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo", "ृ": "ri", "े": "e", "ै": "ai", "ो": "o",
        "ौ": "au", "ॉ": "o", "ॅ": "e"}
WORDS = {"है": "hai", "हैं": "hain", "में": "mein", "नहीं": "nahi", "नही": "nahi", "क्या": "kya", "हाँ": "haan",
         "हां": "haan", "मैं": "main", "यह": "yeh", "वह": "woh", "वो": "woh", "ये": "ye", "कुछ": "kuch",
         "और": "aur", "तो": "toh", "भी": "bhi", "हूँ": "hoon", "हूं": "hoon", "ठीक": "theek", "ऐसा": "aisa",
         "को": "ko", "का": "ka", "की": "ki", "के": "ke", "से": "se", "पर": "par", "ने": "ne", "हम": "hum",
         "तुम": "tum", "आप": "aap", "मुझे": "mujhe", "कोई": "koi", "अच्छा": "accha", "बहुत": "bahut",
         "कहाँ": "kahan", "कहां": "kahan", "कब": "kab", "क्यों": "kyun", "चलो": "chalo", "हो": "ho",
         "था": "tha", "थी": "thi", "थे": "the", "रहा": "raha", "रही": "rahi", "रहे": "rahe", "गया": "gaya",
         "शाम": "shaam", "अब": "ab", "जब": "jab", "सब": "sab", "एक": "ek", "हमें": "hamein", "उसे": "use",
         "इसे": "ise", "तुम्हें": "tumhe", "मेरा": "mera", "मेरी": "meri", "तेरा": "tera", "यार": "yaar",
         "बस": "bas", "अरे": "arre", "हेलो": "hello", "हैलो": "hello", "ओके": "okay"}
DIG = {chr(0x966 + k): str(k) for k in range(10)}
LABIAL = ("p", "b", "m")


def _units(word):
    """-> list of [cons or '', vowel or None('halant') or 'A'(inherent)] plus nasal/visarga marks."""
    u = []
    i = 0
    while i < len(word):
        ch = word[i]
        nxt = word[i + 1] if i + 1 < len(word) else ""
        if ch in CONS or ch in NUKTA:
            if nxt == "़" and ch in NUKTA:
                ch = NUKTA[ch]; i += 1; nxt = word[i + 1] if i + 1 < len(word) else ""
            u.append([CONS[ch], "A", ""])
        elif ch in VOW:
            u.append(["", VOW[ch], ""])
        elif ch in SIGN and u:
            u[-1][1] = SIGN[ch]
        elif ch == "्" and u:
            u[-1][1] = None
        elif ch in ("ं", "ँ") and u:
            u[-1][2] = "n"
        elif ch == "ः" and u:
            u[-1][2] = "h"
        elif ch in DIG:
            u.append([DIG[ch], None, ""])
        i += 1
    return u


def _word(w):
    if w in WORDS:
        return WORDS[w]
    u = _units(w)
    if not u:
        return w
    n = len(u)
    has_v = lambda k: u[k][1] not in (None, "")
    for k in range(n - 1, -1, -1):  # schwa deletion, right to left
        if u[k][1] != "A" or u[k][0] == "":
            continue
        if k == n - 1:
            if n > 1 and not u[k][2]:
                u[k][1] = None
        elif k > 0 and has_v(k - 1) and u[k + 1][0] and has_v(k + 1) and not u[k][2]:
            u[k][1] = None
    nv = sum(1 for x in u if x[1] not in (None, ""))
    out = []
    for k, (c, v, m) in enumerate(u):
        last = k == n - 1
        if v == "A": v = "a"
        if v == "aa" and nv > 1: v = "a"
        if v == "ee" and last and not m: v = "i"
        if v == "oo" and last and not m and nv > 1: v = "u"
        if m == "n":
            nc = u[k + 1][0] if k + 1 < n else ""
            m = "m" if nc.startswith(LABIAL) else "n"
            if last and v == "e": v, m = "ei", "n"
        out.append(c + (v or "") + m)
    return "".join(out)


def romanize(text):
    if not re.search(r"[\u0900-\u097F]", text):
        return text
    text = text.replace("।", ".").replace("॥", ".")
    parts = re.split(r"([\u0900-\u097F]+)", text)
    s = "".join(_word(p) if re.match(r"[\u0900-\u097F]", p) else p for p in parts)
    s = re.sub(r"\s+", " ", s).strip()
    return s[:1].upper() + s[1:]
