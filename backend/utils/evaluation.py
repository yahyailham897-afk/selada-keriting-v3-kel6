"""Metrik evaluasi (port dari js/ml/prep.js: regression, perParam, overall, classification)."""
import math

from utils.preprocessing import FEATURES


def _fin(x):
    x = float(x)
    return x if math.isfinite(x) else None


def regression(yt, yp):
    yt_f = [float(v) for v in yt]
    yp_f = [float(v) for v in yp]
    n = len(yt_f)
    if not n:
        return {"mae": None, "mse": None, "rmse": None, "r2": None, "n": 0}
    d = [a - b for a, b in zip(yt_f, yp_f)]
    sse = sum(x * x for x in d)
    mse = sse / n
    mean_y = sum(yt_f) / n
    sst = sum((y - mean_y) ** 2 for y in yt_f)
    r2 = _fin(1.0 - sse / sst) if (max(yt_f) - min(yt_f)) > 1e-9 and sst > 0 else None
    return {"mae": _fin(sum(abs(x) for x in d) / n), "mse": _fin(mse), "rmse": _fin(math.sqrt(mse)), "r2": r2, "n": n}


def per_param(yt, yp):
    return {p: regression([r[c] for r in yt], [r[c] for r in yp]) for c, p in enumerate(FEATURES)}


def overall(per):
    r2 = [per[p]["r2"] for p in FEATURES if per[p]["r2"] is not None]
    return {"r2_mean": sum(r2) / len(r2) if r2 else None}


def classification(yt, yp, names):
    """Precision/recall/F1 per kelas + confusion matrix."""
    k = len(names)
    cm = [[0] * k for _ in range(k)]
    ok = 0
    for a, b in zip(yt, yp):
        cm[int(a)][int(b)] += 1
        ok += int(a) == int(b)
    per = {}
    for a, c in enumerate(names):
        tp = cm[a][a]
        fp = sum(cm[b][a] for b in range(k) if b != a)
        fn = sum(cm[a][b] for b in range(k) if b != a)
        sup = sum(cm[a])
        p = tp / (tp + fp) if tp + fp else 0
        r = tp / (tp + fn) if tp + fn else 0
        per[c] = {"precision": p, "recall": r, "f1": 2 * p * r / (p + r) if p + r else 0, "support": sup}
    return {"accuracy": ok / len(yt) if len(yt) else None, "n": len(yt), "per_class": per,
            "confusion_matrix": cm, "classes": list(names)}
