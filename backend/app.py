"""Server pengolahan data Smart Monitoring Selada Keriting (Flask).
Menjalankan: python app.py  ->  http://localhost:5000  (juga melayani antarmuka web dari folder induk)."""
import base64
import csv
import io
import json
import math
import os
import threading
import time
import zipfile
from datetime import date, datetime, timedelta, timezone

from flask import Flask, Response, jsonify, request, send_from_directory

import config as C
from config import MLError
from services import backup_service as BK
from services import camera_service as CAM
from services import data_service as DS
from services import forecast_service as FS
from services import lstm_service as LS
from services import scan_service as SS
from utils import evaluation as EV
from utils import status as R

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
app = Flask(__name__, static_folder=None)


def clean(o):
    """NaN/Infinity tidak valid di JSON -> null; tipe numpy -> tipe Python."""
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    if hasattr(o, "item") and not isinstance(o, (str, bytes)):
        o = o.item()
    if isinstance(o, float) and not math.isfinite(o):
        return None
    return o


def ok(payload, status=200):
    return jsonify(clean(payload)), status


@app.after_request
def cors(resp):   # halaman bisa dibuka dari file:// atau server statis lain
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, DELETE, OPTIONS"
    return resp


@app.route("/api/<path:_>", methods=["OPTIONS"])
def preflight(_):
    return "", 204


@app.errorhandler(MLError)
def on_ml_error(e):
    return ok(e.to_dict(), e.status)


@app.errorhandler(Exception)
def on_error(e):
    from werkzeug.exceptions import HTTPException
    if isinstance(e, HTTPException):
        return ok({"error": {"code": "http_" + str(e.code), "message": e.description, "data": {}}}, e.code)
    app.logger.exception("galat tak terduga")
    return ok({"error": {"code": "server_error", "message": f"Galat di server Python: {e}", "data": {}}}, 500)


def body():
    return request.get_json(silent=True) or {}


def firebase_of(b):
    return (b.get("firebase_url") or C.DEFAULT_FIREBASE_URL).strip()


# ---------- API ----------
@app.get("/api/health")
def health():
    return ok({"status": "ok", "local": not CAM.is_vercel(), "serverless": bool(CAM.is_vercel() or C.IS_SERVERLESS),
               "time": datetime.now(timezone.utc).isoformat(), "numpy": None,
               "default_firebase": C.DEFAULT_FIREBASE_URL,
               "auto_sync_enabled": _is_auto_sync_enabled(),
               "config": {"window_hours": C.WINDOW_HOURS, "horizon_hours": C.HORIZON_HOURS, "auto_capture_interval_sec": C.AUTO_CAPTURE_INTERVAL_SEC}})


@app.post("/api/sensor/latest")
def sensor_latest():
    b = body()
    r = DS.latest_reading(firebase_of(b))
    if not r:
        raise MLError("no_data", "Belum ada data sensor di Firebase.", status=404)
    th = R.normalize(b.get("thresholds"))
    return ok({"reading": {**r, "online": r["age_s"] <= C.OFFLINE_AFTER_SECONDS}, "assessment": R.assess_reading(r["suhu"], r["udara"], r["tanah"], th)})


@app.post("/api/status/assess")
def status_assess():
    b = body()
    try:
        s, u, t = float(b["suhu"]), float(b["udara"]), float(b["tanah"])
    except (KeyError, TypeError, ValueError):
        raise MLError("bad_request", "Isi suhu, udara, dan tanah dengan angka.", status=400)
    return ok(R.assess_reading(s, u, t, b.get("thresholds")))


@app.post("/api/lstm/dataset")
def lstm_dataset():
    """Siapkan data latih. Form (multipart) atau JSON: source=firebase|csv, days, firebase_url, timezone, file (csv)."""
    f = request.form if request.form else body()
    tz = f.get("timezone") or C.DEFAULT_TZ
    source = f.get("source") or "firebase"
    if source == "csv":
        up = request.files.get("file")
        if up is None:
            raise MLError("csv_missing", "Pilih berkas CSV terlebih dahulu.", status=400)
        hourly = DS.csv_hourly(up.read(), tz)
    else:
        try:
            days = max(3, min(60, int(float(f.get("days") or C.DEFAULT_DAYS))))
        except ValueError:
            days = C.DEFAULT_DAYS
        hourly = DS.firebase_hourly((f.get("firebase_url") or C.DEFAULT_FIREBASE_URL).strip(), days)
    return ok(LS.build_dataset(hourly, tz, "csv" if source == "csv" else "firebase"))


@app.post("/api/lstm/evaluate")
def lstm_evaluate():
    return ok(LS.evaluate(body()))


@app.post("/api/lstm/forecast-input")
def lstm_forecast_input():
    b = body()
    b["firebase_url"] = firebase_of(b)
    return ok(LS.forecast_input(b))


@app.post("/api/lstm/postprocess")
def lstm_postprocess():
    """Prediksi terskala -> satuan asli. Opsional: thresholds + days -> agregasi harian dan ringkasan."""
    b = body()
    rows = LS.postprocess(b)
    out = {"forecast": FS.rows_for_json(rows), "summary": FS.stats_of(rows)}
    if b.get("days"):
        th = R.normalize(b.get("thresholds"))
        days = FS.aggregate_days(rows, th, int(b["days"]))
        out.update({"thresholds": th, "days": days, "forecast_summary": FS.summarize(days)})
    return ok(out)


@app.post("/api/forecast/aggregate")
def forecast_aggregate():
    b = body()
    th = R.normalize(b.get("thresholds"))
    rows = [{"t": r["t"], "suhu": float(r["suhu"]), "udara": float(r["udara"]), "tanah": float(r["tanah"])} for r in b.get("forecast", [])]
    days = FS.aggregate_days(rows, th, int(b.get("days") or C.HORIZON_DAYS))
    return ok({"thresholds": th, "days": days, "summary": FS.summarize(days)})


@app.post("/api/scan/combine")
def scan_combine():
    b = body()
    return ok(SS.combine(firebase_of(b), b.get("thresholds"), b.get("lstm"), b.get("cnn")))


@app.post("/api/evaluate/classification")
def evaluate_classification():
    b = body()
    names = b.get("names") or []
    yt, yp = b.get("y_true") or [], b.get("y_pred") or []
    if len(yt) != len(yp) or not names:
        raise MLError("bad_request", "y_true, y_pred, dan names harus ada dan sama panjang.", status=400)
    return ok(EV.classification(yt, yp, names))


@app.post("/api/cache/reset")
def cache_reset():
    return ok({"removed": DS.reset_cache()})


# ---------- Data Pengambilan Permanen Cloud (maks 2000 data, target 1664) ----------
CAPTURED_FILE = os.path.join(C.CACHE_DIR, "captured_permanen.json")
SYNC_STATE_FILE = os.path.join(C.CACHE_DIR, "sync_state.json")
MAX_CAPTURED_ROWS = C.MAX_CAPTURED_ROWS
DEFAULT_PLANT_DATE = "2026-11-21"  # 11 HST Bibit per 2026-12-02, 12 HST Bibit per 2026-12-03
DEFAULT_HARVEST_DAY = 42
WIB = timezone(timedelta(hours=7))
_cap_lock = threading.Lock()
_sync_exec_lock = threading.Lock()
_scheduler_lock = threading.Lock()
_scheduler_stop = threading.Event()
_scheduler_started = False
_sync_state = {
    "enabled": bool(C.AUTO_CAPTURE_ENABLED),
    "last_sync_ms": 0,
    "last_sync_wib": None,
    "next_sync_ms": 0,
    "last_status": "standby",
    "last_error": None,
    "last_trigger": None,
    "cloud_saved": None,
    "local_saved": None,
}


def _sync_state_path():
    # Jika C.CACHE_DIR diubah saat pengujian/runtime, ikuti direktori cache aktif
    if os.path.dirname(SYNC_STATE_FILE) != C.CACHE_DIR:
        return os.path.join(C.CACHE_DIR, "sync_state.json")
    return SYNC_STATE_FILE


def _read_persisted_sync_state():
    try:
        with open(_sync_state_path(), encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and "enabled" in data:
            return data
    except Exception:  # noqa: BLE001
        pass
    return None


def _is_auto_sync_enabled():
    persisted = _read_persisted_sync_state()
    if persisted is not None:
        val = bool(persisted.get("enabled"))
        _sync_state["enabled"] = val
        return val
    return bool(_sync_state.get("enabled", C.AUTO_CAPTURE_ENABLED))


def _set_auto_sync_enabled(enabled):
    flag = bool(enabled)
    now_ms = int(time.time() * 1000)
    _sync_state["enabled"] = flag
    if flag:
        _sync_state["last_status"] = "ok"
        _sync_state["last_error"] = None
        if int(_sync_state.get("next_sync_ms") or 0) <= now_ms:
            last_ms = int(_sync_state.get("last_sync_ms") or 0)
            interval_ms = C.AUTO_CAPTURE_INTERVAL_SEC * 1000
            _sync_state["next_sync_ms"] = (last_ms + interval_ms) if (last_ms > 0 and last_ms + interval_ms > now_ms) else (now_ms + interval_ms)
    else:
        _sync_state["last_status"] = "paused"
        _sync_state["last_error"] = None

    payload = {
        "enabled": flag,
        "updatedAt": now_ms,
        "updatedAtWib": datetime.fromtimestamp(now_ms / 1000.0, tz=WIB).strftime("%Y-%m-%d %H:%M:%S WIB"),
    }
    try:
        BK._atomic_write_json(_sync_state_path(), payload)
    except Exception:  # noqa: BLE001
        pass
    return flag


def _parse_ts_ms(val, fallback_ms=None):
    if isinstance(val, (int, float)) and val > 1e11:
        return int(val), datetime.fromtimestamp(val / 1000.0, tz=WIB).strftime("%Y-%m-%d %H:%M:%S")
    s = str(val or "").strip()
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M", "%d/%m/%Y %H:%M:%S", "%Y-%m-%d"):
        try:
            dt = datetime.strptime(s[:19], fmt).replace(tzinfo=WIB)
            return int(dt.timestamp() * 1000), dt.strftime("%Y-%m-%d %H:%M:%S")
        except ValueError:
            pass
    ms = int(fallback_ms or time.time() * 1000)
    return ms, datetime.fromtimestamp(ms / 1000.0, tz=WIB).strftime("%Y-%m-%d %H:%M:%S")


def _calc_hst(ms, plant_date_str=DEFAULT_PLANT_DATE):
    try:
        pd = datetime.strptime((plant_date_str or DEFAULT_PLANT_DATE)[:10], "%Y-%m-%d").date()
    except ValueError:
        pd = date(2026, 11, 21)
    cur_d = datetime.fromtimestamp(ms / 1000.0, tz=WIB).date()
    return max(1, (cur_d - pd).days)


def _stage_for_hst(hst, target=DEFAULT_HARVEST_DAY):
    pct = min(100, round((max(1, int(hst)) / max(1, int(target))) * 100))
    if hst <= 21:
        st = "Bibit"
    elif hst <= 34:
        st = "Mendekati Panen"
    else:
        st = "Siap Panen"
    return st, pct


def _normalize_captured_row(row, plant_date_str=DEFAULT_PLANT_DATE):
    t_ms, ts_str = _parse_ts_ms(row.get("t") if row.get("t") else row.get("ts") or row.get("Waktu Pengambilan") or row.get("Timestamp"))
    st_ms, st_str = _parse_ts_ms(row.get("sensor_t") or row.get("sensor_ts") or row.get("Waktu Data Sensor Terakhir"), t_ms)
    tanah = float(row.get("tanah") if row.get("tanah") is not None else (row.get("Kelembapan Tanah (%)") or 0))
    suhu = float(row.get("suhu") if row.get("suhu") is not None else (row.get("Suhu Udara (°C)") or row.get("Suhu Udara (Â°C)") or 0))
    udara = float(row.get("udara") if row.get("udara") is not None else (row.get("Kelembapan Udara (%)") or 0))
    pump_raw = row.get("pump") if "pump" in row else row.get("Status Pompa")
    if isinstance(pump_raw, str):
        pump = pump_raw.strip().lower() in ("1", "true", "on", "menyala", "nyala", "aktif")
    else:
        pump = bool(pump_raw)
    calc_hst = _calc_hst(t_ms, plant_date_str)
    hst_raw = row.get("hst") if row.get("hst") is not None else row.get("HST")
    try:
        hst = int(hst_raw) if hst_raw not in (None, "", 0, "0") else calc_hst
    except (TypeError, ValueError):
        hst = calc_hst
    if hst <= 0 or (calc_hst >= 11 and hst < calc_hst):
        hst = calc_hst
    stage_name, default_mat = _stage_for_hst(hst)
    mat_raw = row.get("maturity")
    try:
        maturity = int(mat_raw) if mat_raw not in (None, "", 0, "0") else default_mat
    except (TypeError, ValueError):
        maturity = default_mat
    if maturity < default_mat and calc_hst >= 11:
        maturity = default_mat
    raw_lstm = str(row.get("lstm") or "")
    if not raw_lstm or (hst >= 11 and raw_lstm.lower().startswith("benih")):
        lstm_label = f"{stage_name} ({hst} HST · {maturity}%)"
    else:
        lstm_label = raw_lstm
    kondisi = str(row.get("kondisi") or ("Kering" if tanah <= 65 else ("Basah" if tanah >= 78 else "Normal")))
    rid = str(row.get("id") or f"cap_{ts_str.replace('-', '').replace(':', '').replace(' ', '_')}")
    raw_src = str(row.get("source") or "").strip().lower()
    raw_mode = str(row.get("mode") or "Firebase Cloud")
    raw_ket = str(row.get("keterangan") if row.get("keterangan") is not None else (row.get("Keterangan") or ""))
    is_real = row.get("isReal")
    if is_real is None:
        is_real = not (raw_src in ("rapikan", "sim_dec", "dummy") or "rapikan" in raw_mode.lower() or "simulasi" in raw_mode.lower() or "rapikan data alami" in raw_ket.lower())
    else:
        is_real = bool(is_real)
    src_val = str(row.get("source") or ("sensor" if is_real else "rapikan"))
    return {
        "id": rid,
        "fbKey": str(row.get("fbKey") or rid),
        "t": t_ms,
        "ts": ts_str,
        "sensor_t": st_ms,
        "sensor_ts": st_str,
        "hasil": str(row.get("hasil") or row.get("Hasil") or "Berhasil"),
        "keterangan": raw_ket,
        "data_baru": int(row.get("data_baru") if row.get("data_baru") is not None else (row.get("Data Baru") or 0)),
        "tanah": round(tanah, 1),
        "suhu": round(suhu, 1),
        "udara": round(udara, 1),
        "pump": pump,
        "pumpLabel": "Menyala" if pump else "Mati",
        "kondisi": kondisi,
        "hst": hst,
        "maturity": maturity,
        "lstm": lstm_label,
        "cnn": str(row.get("cnn") or "—"),
        "mode": raw_mode,
        "isReal": is_real,
        "source": src_val,
    }


def _dedup_and_sort(rows):
    by_key = {}
    for r in rows:
        is_bad, _ = C.is_dummy_or_invalid_sensor(r)
        if is_bad:
            continue
        k = str(r.get("ts") or r.get("id") or r.get("t") or "")
        if not k:
            continue
        existing = by_key.get(k)
        if not existing:
            by_key[k] = r
        else:
            # Utamakan entri yang punya metadata lebih lengkap
            score_new = sum(1 for fld in ("ts", "hst", "fbKey", "hasil") if r.get(fld))
            score_old = sum(1 for fld in ("ts", "hst", "fbKey", "hasil") if existing.get(fld))
            if score_new >= score_old:
                by_key[k] = r
    out = list(by_key.values())
    out.sort(key=lambda x: int(x.get("t") or 0), reverse=True)
    return out[:MAX_CAPTURED_ROWS]


def _read_captured(firebase_url=None, allow_cloud_hydrate=False):
    bk = BK.load_latest_backup()
    plant_date = ((bk or {}).get("settings") or {}).get("plantDate") or DEFAULT_PLANT_DATE
    data = BK.load_captured_local(CAPTURED_FILE)
    if isinstance(data, list) and data:
        return [_normalize_captured_row(r, plant_date) for r in BK.filter_valid_captured_rows(data)]
    if bk and isinstance(bk.get("capturedRows"), list) and bk["capturedRows"]:
        rows = [_normalize_captured_row(r, plant_date) for r in BK.filter_valid_captured_rows(bk["capturedRows"])[:MAX_CAPTURED_ROWS]]
        try:
            _write_captured(rows)
        except Exception:  # noqa: BLE001
            pass
        return rows
    if allow_cloud_hydrate:
        fb_url = (firebase_url or ((bk or {}).get("settings") or {}).get("firebase") or C.DEFAULT_FIREBASE_URL).strip()
        cloud_raw = DS.fetch_permanent_records(fb_url, limit=MAX_CAPTURED_ROWS, timeout=12)
        if cloud_raw:
            rows = _dedup_and_sort([_normalize_captured_row(r, plant_date) for r in BK.filter_valid_captured_rows(cloud_raw)])
            try:
                _write_captured(rows)
                BK.sync_captured(rows, reason="cloud_hydrate")
            except Exception:  # noqa: BLE001
                pass
            return rows
    return []


def _write_captured(rows):
    BK.save_captured_local(rows[:MAX_CAPTURED_ROWS], custom_path=CAPTURED_FILE, max_rows=MAX_CAPTURED_ROWS)


def _cnn_label_from_backup(bk, explicit_label=None):
    if explicit_label and str(explicit_label).strip() and str(explicit_label).strip() != "—":
        return str(explicit_label).strip()
    last_cnn = (bk or {}).get("lastCnn")
    if isinstance(last_cnn, dict):
        if last_cnn.get("isLettuce") is False:
            return "Ditolak (Bukan Selada)"
        stg = last_cnn.get("stageName") or "Selada Keriting"
        pct = last_cnn.get("maturityPct") or 0
        return f"{stg} ({pct}%)"
    return "—"


def _build_sync_status(rows=None):
    now_ms = int(time.time() * 1000)
    interval_ms = C.AUTO_CAPTURE_INTERVAL_SEC * 1000
    enabled = _is_auto_sync_enabled()
    last_ms = int(_sync_state.get("last_sync_ms") or 0)
    last_wib = _sync_state.get("last_sync_wib")
    if rows and isinstance(rows, list):
        top_t = int(rows[0].get("t") or 0)
        if top_t > last_ms:
            last_ms = top_t
            top_ts = rows[0].get("ts") or datetime.fromtimestamp(top_t / 1000.0, tz=WIB).strftime("%Y-%m-%d %H:%M:%S")
            last_wib = f"{top_ts} WIB"
    elif last_ms > 0 and not last_wib:
        last_wib = datetime.fromtimestamp(last_ms / 1000.0, tz=WIB).strftime("%Y-%m-%d %H:%M:%S") + " WIB"

    next_ms = int(_sync_state.get("next_sync_ms") or 0)
    if next_ms <= 0:
        if last_ms > 0 and (last_ms + interval_ms) > now_ms:
            next_ms = last_ms + interval_ms
        else:
            next_ms = now_ms
    rem_sec = (max(0, math.ceil((next_ms - now_ms) / 1000.0)) if next_ms > now_ms else 0) if enabled else 0
    return {
        "enabled": enabled,
        "interval_sec": C.AUTO_CAPTURE_INTERVAL_SEC,
        "interval_ms": interval_ms,
        "last_sync_ms": last_ms,
        "last_sync_wib": last_wib,
        "next_sync_ms": next_ms if enabled else 0,
        "remaining_sec": rem_sec,
        "last_status": ("paused" if not enabled else (_sync_state.get("last_status") or "standby")),
        "last_error": _sync_state.get("last_error"),
        "last_trigger": _sync_state.get("last_trigger"),
        "cloud_saved": _sync_state.get("cloud_saved"),
        "local_saved": _sync_state.get("local_saved"),
        "serverless": bool(CAM.is_vercel() or C.IS_SERVERLESS),
        "scheduler_running": bool(_scheduler_started and enabled),
    }


def perform_permanent_capture(
    firebase_url=None,
    trigger="auto_10m",
    force=False,
    plant_date=None,
    harvest_day=None,
    dry_th=None,
    wet_th=None,
    cnn_label=None,
):
    """Tarik data asli terkini dari Firebase dan simpan permanen ke Cloud + captured_permanen.json."""
    if not _sync_exec_lock.acquire(blocking=False):
        with _cap_lock:
            cur_rows = _read_captured(firebase_url, allow_cloud_hydrate=False)
        return {
            "ok": True,
            "skipped": True,
            "reason": "sync_in_progress",
            "row": cur_rows[0] if cur_rows else None,
            "rows": cur_rows,
            "count": len(cur_rows),
            "max": MAX_CAPTURED_ROWS,
            "sync": _build_sync_status(cur_rows),
        }

    try:
        bk = BK.load_latest_backup() or {}
        bk_set = bk.get("settings") or {}
        fb_url = (firebase_url or bk_set.get("firebase") or C.DEFAULT_FIREBASE_URL).strip()
        p_date = str(plant_date or bk_set.get("plantDate") or DEFAULT_PLANT_DATE)
        try:
            h_day = int(harvest_day or bk_set.get("harvestDay") or DEFAULT_HARVEST_DAY)
        except (TypeError, ValueError):
            h_day = DEFAULT_HARVEST_DAY
        try:
            dry = float(dry_th if dry_th is not None else (bk_set.get("dry") if bk_set.get("dry") is not None else 65))
            wet = float(wet_th if wet_th is not None else (bk_set.get("wet") if bk_set.get("wet") is not None else 78))
        except (TypeError, ValueError):
            dry, wet = 65.0, 78.0

        with _cap_lock:
            existing_rows = _read_captured(fb_url, allow_cloud_hydrate=False)
        if not existing_rows:
            hydrated = _read_captured(fb_url, allow_cloud_hydrate=True)
            if hydrated:
                existing_rows = hydrated

        now_ms = int(time.time() * 1000)
        interval_ms = C.AUTO_CAPTURE_INTERVAL_SEC * 1000
        min_gap_ms = C.AUTO_CAPTURE_MIN_GAP_SEC * 1000
        sync_enabled = _is_auto_sync_enabled()

        # Tolak eksekusi otomatis jika toggle Auto-Sync sedang OFF
        if not force and trigger == "auto_10m" and not sync_enabled:
            return {
                "ok": True,
                "skipped": True,
                "reason": "auto_sync_off",
                "row": existing_rows[0] if existing_rows else None,
                "rows": existing_rows,
                "count": len(existing_rows),
                "max": MAX_CAPTURED_ROWS,
                "sync": _build_sync_status(existing_rows),
            }

        # Hindari duplikasi jika siklus 10 menit yang sama sudah terekam oleh tab lain atau scheduler lokal
        if not force and trigger == "auto_10m" and existing_rows:
            latest_t = int(existing_rows[0].get("t") or 0)
            if latest_t > 0 and (now_ms - latest_t) < min_gap_ms:
                _sync_state["last_sync_ms"] = latest_t
                _sync_state["last_sync_wib"] = f"{existing_rows[0].get('ts')} WIB"
                _sync_state["next_sync_ms"] = latest_t + interval_ms
                _sync_state["last_status"] = "ok"
                _sync_state["last_error"] = None
                return {
                    "ok": True,
                    "skipped": True,
                    "reason": "already_captured_in_cycle",
                    "row": existing_rows[0],
                    "rows": existing_rows,
                    "count": len(existing_rows),
                    "max": MAX_CAPTURED_ROWS,
                    "sync": _build_sync_status(existing_rows),
                }

        if len(existing_rows) >= MAX_CAPTURED_ROWS:
            raise MLError("capacity_full", f"Kapasitas data permanen penuh ({MAX_CAPTURED_ROWS} data).", status=422)

        # Tarik data asli terkini langsung dari Firebase (dengan retry ringan & penolakan data dummy)
        r = DS.latest_reading_live(
            fb_url,
            timeout=12,
            retries=2,
            allow_when_sync_off=(force or trigger != "auto_10m"),
            sync_enabled=sync_enabled,
        )
        if not r:
            raise MLError("no_data", "Belum ada data sensor asli di Firebase.", status=404)
        is_bad_r, bad_r_reason = C.is_dummy_or_invalid_sensor(r)
        if is_bad_r:
            raise MLError("invalid_sensor_data", f"Data sensor ditolak karena terindikasi dummy/tidak valid ({bad_r_reason}).", status=422)

        now_ms = int(time.time() * 1000)
        ts_str = datetime.fromtimestamp(now_ms / 1000.0, tz=WIB).strftime("%Y-%m-%d %H:%M:%S")
        sensor_ms = int(r.get("t") or now_ms)
        sensor_ts_str = datetime.fromtimestamp(sensor_ms / 1000.0, tz=WIB).strftime("%Y-%m-%d %H:%M:%S")

        # Cegah duplikasi klik/request pada detik WIB yang persis sama
        if existing_rows and str(existing_rows[0].get("ts") or "") == ts_str:
            return {
                "ok": True,
                "skipped": True,
                "reason": "same_second_duplicate",
                "row": existing_rows[0],
                "rows": existing_rows,
                "count": len(existing_rows),
                "max": MAX_CAPTURED_ROWS,
                "sync": _build_sync_status(existing_rows),
            }

        tanah_val = round(float(r["tanah"]), 1)
        suhu_val = round(float(r["suhu"]), 1)
        udara_val = round(float(r["udara"]), 1)
        pump_val = bool(r["pump"]) if ("pump" in r and r["pump"] is not None) else (tanah_val <= dry)
        kondisi = "Kering" if tanah_val <= dry else ("Basah" if tanah_val >= wet else "Normal")

        prev = existing_rows[0] if existing_rows else None
        is_unchanged = bool(
            prev
            and str(prev.get("sensor_ts") or "") == sensor_ts_str
            and round(float(prev.get("tanah", -999)), 1) == tanah_val
            and round(float(prev.get("suhu", -999)), 1) == suhu_val
            and round(float(prev.get("udara", -999)), 1) == udara_val
            and bool(prev.get("pump")) == pump_val
        )
        data_baru = 0 if is_unchanged else 1

        is_auto = (trigger == "auto_10m")
        cycle_tag = "Siklus Otomatis 10 Menit" if is_auto else "Pengambilan Manual"
        sensor_tag = "Data Sensor Baru" if data_baru == 1 else "Sensor Tetap (Belum Berubah)"
        keterangan = f"{cycle_tag} · {sensor_tag}"
        mode_str = "Auto Sync 10m (Firebase)" if is_auto else "Manual (Firebase)"

        hst = _calc_hst(now_ms, p_date)
        stage_name, mat_pct = _stage_for_hst(hst, h_day)
        rec_id = f"cap_{ts_str.replace('-', '').replace(':', '').replace(' ', '_')}"

        raw_rec = {
            "id": rec_id,
            "fbKey": rec_id,
            "t": now_ms,
            "ts": ts_str,
            "sensor_t": sensor_ms,
            "sensor_ts": sensor_ts_str,
            "hasil": "Berhasil",
            "keterangan": keterangan,
            "data_baru": data_baru,
            "tanah": tanah_val,
            "suhu": suhu_val,
            "udara": udara_val,
            "kondisi": kondisi,
            "pump": pump_val,
            "pumpLabel": "Menyala" if pump_val else "Mati",
            "hst": hst,
            "maturity": mat_pct,
            "lstm": f"{stage_name} ({hst} HST · {mat_pct}%)",
            "cnn": _cnn_label_from_backup(bk, cnn_label),
            "mode": mode_str,
            "isReal": True,
            "source": "sensor",
        }
        rec = _normalize_captured_row(raw_rec, p_date)
        is_bad_rec, bad_rec_reason = C.is_dummy_or_invalid_sensor(rec)
        if is_bad_rec:
            raise MLError("invalid_sensor_data", f"Baris hasil sinkronisasi ditolak ({bad_rec_reason}).", status=422)

        # 1) Simpan permanen ke Firebase Cloud (/kelompok6_permanen/<rec_id>.json)
        cloud_ok, cloud_err = DS.put_permanent_record(fb_url, rec["id"], rec, timeout=12, retries=2)

        # 2) Simpan atomik ke backend/cache/captured_permanen.json & web_backup_latest.json
        with _cap_lock:
            latest_disk = _read_captured(fb_url, allow_cloud_hydrate=False)
            merged_rows = _dedup_and_sort([rec] + latest_disk)
            _write_captured(merged_rows)
        BK.sync_captured(merged_rows, reason="auto_10m" if is_auto else "manual", sync_enabled=(True if force else sync_enabled))

        _sync_state["last_sync_ms"] = now_ms
        _sync_state["last_sync_wib"] = f"{ts_str} WIB"
        _sync_state["next_sync_ms"] = now_ms + interval_ms
        _sync_state["last_status"] = "ok" if cloud_ok else "partial_local"
        _sync_state["last_error"] = None if cloud_ok else f"Tersimpan lokal, kendala Cloud: {cloud_err}"
        _sync_state["last_trigger"] = trigger
        _sync_state["cloud_saved"] = cloud_ok
        _sync_state["local_saved"] = True

        return {
            "ok": True,
            "skipped": False,
            "cloud_saved": cloud_ok,
            "local_saved": True,
            "sensor_changed": bool(data_baru == 1),
            "reading": r,
            "row": rec,
            "rows": merged_rows,
            "count": len(merged_rows),
            "max": MAX_CAPTURED_ROWS,
            "sync": _build_sync_status(merged_rows),
        }
    except MLError as e:
        _sync_state["last_status"] = "error"
        _sync_state["last_error"] = e.message
        if int(_sync_state.get("next_sync_ms") or 0) <= int(time.time() * 1000):
            _sync_state["next_sync_ms"] = int(time.time() * 1000) + C.AUTO_CAPTURE_INTERVAL_SEC * 1000
        e.data = {**(e.data or {}), "sync": _build_sync_status()}
        raise e
    except Exception as e:
        _sync_state["last_status"] = "error"
        _sync_state["last_error"] = str(e)
        if int(_sync_state.get("next_sync_ms") or 0) <= int(time.time() * 1000):
            _sync_state["next_sync_ms"] = int(time.time() * 1000) + C.AUTO_CAPTURE_INTERVAL_SEC * 1000
        raise e
    finally:
        _sync_exec_lock.release()


def _auto_capture_loop():
    if _scheduler_stop.wait(2.5):
        return
    interval_ms = C.AUTO_CAPTURE_INTERVAL_SEC * 1000
    while not _scheduler_stop.is_set():
        try:
            if not _is_auto_sync_enabled():
                _scheduler_stop.wait(1.0)
                continue
            now_ms = int(time.time() * 1000)
            with _cap_lock:
                rows = _read_captured(allow_cloud_hydrate=False)
            st = _build_sync_status(rows)
            next_ms = int(st.get("next_sync_ms") or 0)
            if now_ms >= next_ms:
                try:
                    perform_permanent_capture(trigger="auto_10m", force=False)
                    _sync_state["_bg_retried"] = False
                except Exception as exc:  # noqa: BLE001
                    app.logger.warning("Auto-capture 10 menit mengalami kendala: %s", exc)
                    _sync_state["last_status"] = "error"
                    _sync_state["last_error"] = str(exc)
                    if _sync_state.get("_bg_retried"):
                        _sync_state["_bg_retried"] = False
                        _sync_state["next_sync_ms"] = int(time.time() * 1000) + interval_ms
                    else:
                        _sync_state["_bg_retried"] = True
                        _sync_state["next_sync_ms"] = int(time.time() * 1000) + 30_000
        except Exception as loop_err:  # noqa: BLE001
            app.logger.warning("Kendala scheduler auto-capture: %s", loop_err)
        _scheduler_stop.wait(1.0)


def start_auto_capture_scheduler():
    """Jalankan scheduler 10 menit di latar belakang hanya pada lingkungan server lokal (non-Vercel)."""
    global _scheduler_started
    if CAM.is_vercel() or C.IS_SERVERLESS:
        return False
    with _scheduler_lock:
        if _scheduler_started:
            return True
        _scheduler_started = True
        th = threading.Thread(target=_auto_capture_loop, name="selada-autocap-10m", daemon=True)
        th.start()
        return True


_devices_lock = threading.Lock()
_active_devices = {}
_DEVICE_TTL_MS = 20000


def _prune_and_list_devices(now_ms=None):
    now_ms = int(now_ms or time.time() * 1000)
    stale = [k for k, v in _active_devices.items() if (now_ms - int(v.get("lastSeenMs") or 0)) > _DEVICE_TTL_MS]
    for k in stale:
        _active_devices.pop(k, None)
    return sorted(_active_devices.values(), key=lambda x: int(x.get("lastSeenMs") or 0), reverse=True)


@app.post("/api/devices/heartbeat")
def devices_heartbeat():
    b = body()
    dev_id = str(b.get("deviceId") or "").strip()[:64]
    if not dev_id:
        raise MLError("bad_request", "Field deviceId wajib diisi.", status=400)
    now_ms = int(time.time() * 1000)
    fwd = str(request.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
    client_ip = fwd or str(request.remote_addr or "127.0.0.1")
    rec = {
        "deviceId": dev_id,
        "label": str(b.get("label") or "Perangkat Web").strip()[:80],
        "deviceType": str(b.get("deviceType") or "Desktop").strip()[:24],
        "ip": client_ip[:48],
        "status": "Online Live",
        "page": str(b.get("page") or "dashboard").strip()[:32],
        "lastSeenMs": now_ms,
        "lastSeenWib": datetime.now(WIB).strftime("%H:%M:%S"),
    }
    with _devices_lock:
        _active_devices[dev_id] = rec
        items = _prune_and_list_devices(now_ms)
    return ok({"ok": True, "count": len(items), "devices": items, "selfIp": client_ip})


@app.post("/api/devices/offline")
def devices_offline():
    b = body()
    dev_id = str(b.get("deviceId") or "").strip()[:64]
    with _devices_lock:
        if dev_id:
            _active_devices.pop(dev_id, None)
        items = _prune_and_list_devices()
    return ok({"ok": True, "count": len(items), "devices": items})


@app.get("/api/devices")
def devices_list():
    with _devices_lock:
        items = _prune_and_list_devices()
    return ok({"ok": True, "count": len(items), "devices": items})


@app.get("/api/client-ip")
def get_client_ip():
    fwd = str(request.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
    real_ip = str(request.headers.get("X-Real-IP") or "").strip()
    ip_addr = fwd or real_ip or str(request.remote_addr or "127.0.0.1")
    return ok({"ok": True, "ip": ip_addr[:64]})


def _team_file_path():
    return os.path.join(C.CACHE_DIR, "team_profiles.json")


@app.get("/api/team")
def get_team_profiles():
    path = _team_file_path()
    try:
        if os.path.isfile(path):
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict) and isinstance(data.get("members"), list):
                return ok({"ok": True, "members": data["members"][:3], "savedAt": data.get("savedAt", 0)})
    except Exception:  # noqa: BLE001
        pass
    return ok({"ok": True, "members": [], "savedAt": 0})


@app.post("/api/team")
def save_team_profiles():
    b = body()
    members = b.get("members")
    if not isinstance(members, list):
        raise MLError("bad_request", "Field 'members' harus berupa list.", status=400)
    clean_members = []
    for idx, m in enumerate(members[:3]):
        if not isinstance(m, dict):
            continue
        clean_members.append({
            "id": str(m.get("id") or f"m{idx + 1}")[:16],
            "name": str(m.get("name") or f"Anggota Tim {idx + 1}")[:80],
            "role": str(m.get("role") or "")[:100],
            "photo": str(m.get("photo") or "")[:200000],
        })
    payload = {"members": clean_members, "savedAt": int(b.get("savedAt") or time.time() * 1000)}
    os.makedirs(C.CACHE_DIR, exist_ok=True)
    tmp = _team_file_path() + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False)
    os.replace(tmp, _team_file_path())
    return ok({"ok": True, "members": clean_members, "savedAt": payload["savedAt"]})


@app.get("/api/sync-status")
def get_sync_status():
    with _cap_lock:
        rows = _read_captured(allow_cloud_hydrate=False)
    st = _build_sync_status(rows)
    persisted = _read_persisted_sync_state() is not None
    return ok({"ok": True, "enabled": st["enabled"], "persisted": persisted, "sync": st, "count": len(rows), "max": MAX_CAPTURED_ROWS})


@app.post("/api/sync-status")
def set_sync_status():
    b = body()
    raw_val = b.get("enabled") if "enabled" in b else b.get("auto_sync")
    if raw_val is None:
        raise MLError("bad_request", "Sertakan field boolean 'enabled' (true/false).", status=400)
    if isinstance(raw_val, str):
        flag = raw_val.strip().lower() not in ("0", "false", "no", "off")
    else:
        flag = bool(raw_val)
    _set_auto_sync_enabled(flag)
    if flag and not CAM.is_vercel() and not C.IS_SERVERLESS:
        start_auto_capture_scheduler()
    with _cap_lock:
        rows = _read_captured(allow_cloud_hydrate=False)
    st = _build_sync_status(rows)
    return ok({"ok": True, "enabled": st["enabled"], "persisted": True, "sync": st, "count": len(rows), "max": MAX_CAPTURED_ROWS})


@app.get("/api/captured")
def get_captured():
    hydrate = str(request.args.get("hydrate") or "").lower() in ("1", "true", "yes")
    fb_url = (request.args.get("firebase_url") or "").strip() or None
    with _cap_lock:
        rows = _read_captured(fb_url, allow_cloud_hydrate=False)
    if not rows and hydrate:
        rows = _read_captured(fb_url, allow_cloud_hydrate=True)
    return ok({"rows": rows, "count": len(rows), "max": MAX_CAPTURED_ROWS, "sync": _build_sync_status(rows)})


@app.get("/api/captured/status")
def get_captured_status():
    with _cap_lock:
        rows = _read_captured(allow_cloud_hydrate=False)
    return ok({
        "count": len(rows),
        "max": MAX_CAPTURED_ROWS,
        "latest": rows[0] if rows else None,
        "sync": _build_sync_status(rows),
    })


@app.post("/api/captured/sync")
def sync_captured_live():
    """Endpoint sinkronisasi real-time (otomatis 10 menit & manual 'Ambil Sekarang') untuk lokal maupun Vercel."""
    b = body()
    force = bool(b.get("force"))
    trigger = str(b.get("trigger") or ("manual" if force else "auto_10m"))
    res = perform_permanent_capture(
        firebase_url=(b.get("firebase_url") or "").strip() or None,
        trigger=trigger,
        force=force,
        plant_date=b.get("plantDate"),
        harvest_day=b.get("harvestDay"),
        dry_th=b.get("dry"),
        wet_th=b.get("wet"),
        cnn_label=b.get("cnn"),
    )
    return ok(res)


@app.post("/api/captured")
def add_captured():
    b = body()
    row = b.get("row") if isinstance(b.get("row"), dict) else b
    if not isinstance(row, dict) or ("tanah" not in row and "Kelembapan Tanah (%)" not in row):
        raise MLError("bad_request", "Data pengambilan sensor tidak valid.", status=400)
    is_bad, bad_reason = C.is_dummy_or_invalid_sensor(row)
    if is_bad:
        raise MLError("invalid_sensor_data", f"Data dummy/tidak valid ditolak ({bad_reason}).", status=422)
    is_auto_req = bool(b.get("auto")) or ("auto" in str(row.get("mode") or "").lower())
    sync_enabled = _is_auto_sync_enabled()
    if is_auto_req and not sync_enabled:
        return ok({"ok": True, "skipped": True, "reason": "auto_sync_off", "sync": _build_sync_status()})
    bk = BK.load_latest_backup()
    plant_date = str(b.get("plantDate") or ((bk or {}).get("settings") or {}).get("plantDate") or DEFAULT_PLANT_DATE)
    rec = _normalize_captured_row(row, plant_date)
    with _cap_lock:
        rows = _dedup_and_sort([rec] + _read_captured())
        _write_captured(rows)
    BK.sync_captured(rows, reason="captured", sync_enabled=True)
    if int(rec.get("t") or 0) >= int(_sync_state.get("last_sync_ms") or 0):
        _sync_state["last_sync_ms"] = int(rec["t"])
        _sync_state["last_sync_wib"] = f"{rec['ts']} WIB"
        _sync_state["next_sync_ms"] = int(rec["t"]) + C.AUTO_CAPTURE_INTERVAL_SEC * 1000
        _sync_state["last_status"] = "ok" if sync_enabled else "paused"
        _sync_state["last_error"] = None
    return ok({"row": rec, "count": len(rows), "max": MAX_CAPTURED_ROWS, "sync": _build_sync_status(rows)})


@app.post("/api/captured/import")
def import_captured_master():
    """Gabungkan berkas master (.xlsx/.csv) atau daftar baris ke tabel permanen berurutan."""
    bk = BK.load_latest_backup()
    plant_date = str((request.form.get("plantDate") if request.form else None) or ((bk or {}).get("settings") or {}).get("plantDate") or DEFAULT_PLANT_DATE)
    incoming = []
    up = request.files.get("file") if request.files else None
    if up is not None:
        raw = up.read()
        fname = (up.filename or "").lower()
        if fname.endswith(".csv"):
            txt = raw.decode("utf-8-sig", errors="replace")
            reader = csv.DictReader(io.StringIO(txt))
            for item in reader:
                incoming.append(item)
        else:
            import openpyxl
            wb = openpyxl.load_workbook(io.BytesIO(raw), data_only=True)
            ws = wb.active
            all_rows = list(ws.iter_rows(values_only=True))
            if all_rows:
                headers = [str(h or "").strip() for h in all_rows[0]]
                for vals in all_rows[1:]:
                    if not any(v is not None for v in vals):
                        continue
                    incoming.append(dict(zip(headers, vals)))
    else:
        b = body()
        plant_date = str(b.get("plantDate") or plant_date)
        raw_rows = b.get("rows")
        if isinstance(raw_rows, list):
            incoming = raw_rows
    if not incoming:
        raise MLError("bad_request", "Tidak ada baris data yang dapat digabungkan.", status=400)
    norm_incoming = [_normalize_captured_row(r, plant_date) for r in incoming if isinstance(r, dict)]
    with _cap_lock:
        merged = _dedup_and_sort(norm_incoming + _read_captured())
        _write_captured(merged)
    BK.sync_captured(merged, reason="import_master")
    return ok({"imported": len(norm_incoming), "count": len(merged), "rows": merged, "max": MAX_CAPTURED_ROWS})


@app.delete("/api/captured/<rec_id>")
def delete_captured_one(rec_id):
    with _cap_lock:
        rows = [r for r in _read_captured() if str(r.get("id")) != str(rec_id) and str(r.get("fbKey") or "") != str(rec_id)]
        _write_captured(rows)
    BK.sync_captured(rows, reason="delete")
    return ok({"deleted": rec_id, "count": len(rows)})


@app.delete("/api/captured")
def clear_captured_all():
    with _cap_lock:
        _write_captured([])
    BK.sync_captured([], reason="clear")
    _sync_state["last_sync_ms"] = 0
    _sync_state["last_sync_wib"] = None
    _sync_state["next_sync_ms"] = int(time.time() * 1000) + C.AUTO_CAPTURE_INTERVAL_SEC * 1000
    return ok({"cleared": True, "count": 0, "sync": _build_sync_status([])})


# ---------- Backup & Pemulihan Otomatis ----------
@app.get("/api/backup")
def get_backup():
    bk = BK.load_latest_backup()
    return ok({"available": bool(bk), "backup": bk, "rolling": BK.list_rolling_backups()})


@app.post("/api/backup")
def post_backup():
    b = body()
    if not isinstance(b, dict) or not b:
        raise MLError("bad_request", "Data backup kosong.", status=400)
    payload = b.get("backup") if isinstance(b.get("backup"), dict) else b
    reason = str(b.get("reason") or payload.get("reason") or "auto")
    sync_enabled = _is_auto_sync_enabled()
    if BK.is_auto_reason(reason) and not sync_enabled:
        return ok({"ok": True, "skipped": True, "reason": "auto_sync_off"})
    if payload.get("isDummy") or payload.get("is_dummy") or payload.get("dummy") or payload.get("mock"):
        return ok({"ok": True, "skipped": True, "reason": "dummy_payload_rejected"})
    with _cap_lock:
        disk_rows = _read_captured()
        payload = dict(payload)
        clean_incoming = BK.filter_valid_captured_rows(payload.get("capturedRows"))
        if disk_rows:
            payload["capturedRows"] = BK._merge_captured_lists(clean_incoming, disk_rows)
        else:
            payload["capturedRows"] = clean_incoming
        meta = BK.save_backup(payload, reason=reason, preserve_captured=True, sync_enabled=sync_enabled)
        if meta and meta.get("skipped"):
            return ok({"ok": True, "skipped": True, "reason": meta.get("reason")})
        # Pastikan captured_permanen.json juga terisi jika sebelumnya hilang
        saved_bk = BK.load_latest_backup()
        if saved_bk and isinstance(saved_bk.get("capturedRows"), list) and saved_bk["capturedRows"]:
            _write_captured(saved_bk["capturedRows"])
    return ok({"ok": True, "meta": meta})


@app.get("/api/backup/download")
def download_backup():
    bk = BK.load_latest_backup() or {"capturedRows": _read_captured(), "version": 1}
    fname = f"selada_backup_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
    return Response(
        json.dumps(clean(bk), ensure_ascii=False, indent=2),
        mimetype="application/json",
        headers={"Content-Disposition": f'attachment; filename="{fname}"', "Cache-Control": "no-store"},
    )


@app.route("/api/backup/export-py", methods=["GET", "POST"])
def export_backup_py():
    if request.method == "POST":
        b = body()
        payload = b.get("backup") if isinstance(b.get("backup"), dict) else b
        if isinstance(payload, dict) and payload:
            with _cap_lock:
                disk_rows = _read_captured()
                if disk_rows:
                    payload = dict(payload)
                    payload["capturedRows"] = BK._merge_captured_lists(payload.get("capturedRows"), disk_rows)
                BK.save_backup(payload, reason="manual_py", preserve_captured=True)
    bk = BK.load_latest_backup() or {"capturedRows": _read_captured(), "version": 1}
    py_code = BK.build_python_backup_script(clean(bk))
    fname = f"selada_backup_{datetime.now().strftime('%Y%m%d_%H%M%S')}.py"
    return Response(
        py_code,
        mimetype="text/x-python; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"', "Cache-Control": "no-store"},
    )


@app.get("/api/backup/source-zip")
def export_source_zip():
    """Kompres seluruh file source code proyek ke dalam satu arsip ZIP (mengecualikan folder sampah)."""
    exclude_dirs = {"__pycache__", ".pytest_cache", "node_modules", ".git", ".venv", "venv", "backups"}
    exclude_exts = {".pyc", ".pyo", ".zip"}
    buf = io.BytesIO()
    file_count = 0
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for dirpath, dirnames, filenames in os.walk(ROOT):
            dirnames[:] = [d for d in dirnames if d not in exclude_dirs and not d.startswith(".")]
            for fn in filenames:
                low = fn.lower()
                if any(low.endswith(ext) for ext in exclude_exts):
                    continue
                full_path = os.path.join(dirpath, fn)
                rel_path = os.path.relpath(full_path, ROOT).replace("\\", "/")
                if os.path.getsize(full_path) > 15 * 1024 * 1024:
                    continue
                try:
                    zf.write(full_path, rel_path)
                    file_count += 1
                except OSError:
                    continue
    buf.seek(0)
    fname = f"monitoring_selada_source_{datetime.now().strftime('%Y%m%d_%H%M%S')}.zip"
    return Response(
        buf.getvalue(),
        mimetype="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{fname}"',
            "X-Zip-File-Count": str(file_count),
            "Cache-Control": "no-store",
        },
    )


@app.post("/api/cnn/extract-zip")
def cnn_extract_zip():
    """Ekstrak gambar (.jpg/.png/.webp/.bmp) dari file ZIP yang diunggah di halaman CNN."""
    raw_bytes = None
    if "file" in request.files:
        raw_bytes = request.files["file"].read()
    else:
        b = body()
        b64 = b.get("zipBase64") or ""
        if b64:
            if "," in b64:
                b64 = b64.split(",", 1)[1]
            raw_bytes = base64.b64decode(b64)
    if not raw_bytes:
        raise MLError("bad_request", "File ZIP tidak ditemukan atau kosong.", status=400)
    if len(raw_bytes) > 60 * 1024 * 1024:
        raise MLError("bad_request", "Ukuran file ZIP melebihi batas 60 MB.", status=400)

    mime_map = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".bmp": "image/bmp",
    }
    extracted = []
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
            infos = sorted(zf.infolist(), key=lambda x: x.filename.replace("\\", "/"))
            for info in infos:
                if info.is_dir():
                    continue
                rel = info.filename.replace("\\", "/").strip("/")
                if not rel:
                    continue
                parts = [p for p in rel.split("/") if p]
                if not parts:
                    continue
                # Abaikan folder sistem (__MACOSX) serta file/folder tersembunyi (., ._, .DS_Store, Thumbs.db)
                if any(p == "__MACOSX" or p.startswith(".") or p.lower() == "thumbs.db" for p in parts):
                    continue
                name = parts[-1]
                ext = os.path.splitext(name)[1].lower()
                if ext not in mime_map:
                    continue
                if info.file_size <= 0 or info.file_size > 12 * 1024 * 1024:
                    continue
                img_bytes = zf.read(info)
                data_url = f"data:{mime_map[ext]};base64,{base64.b64encode(img_bytes).decode('ascii')}"
                extracted.append({"name": name, "relPath": rel, "mime": mime_map[ext], "dataUrl": data_url})
                if len(extracted) >= 120:
                    break
    except zipfile.BadZipFile as exc:
        raise MLError("bad_zip", "File ZIP rusak atau tidak valid.", status=400) from exc

    return ok({"ok": True, "count": len(extracted), "files": extracted})


def _is_auto_camera_req(b=None):
    b = b or {}
    raw = request.args.get("auto") or b.get("auto") or request.headers.get("X-Auto-Sync") or ""
    return str(raw).strip().lower() in ("1", "true", "yes")


@app.route("/api/camera/discover", methods=["GET", "POST"])
def camera_discover():
    b = body() if request.method == "POST" else {}
    if _is_auto_camera_req(b) and not _is_auto_sync_enabled():
        return ok({"local": not CAM.is_vercel(), "skipped": True, "reason": "auto_sync_off", "cameras": [], "subnets": [], "scanned": 0})
    extra = []
    if isinstance(b.get("extra_ips"), list):
        extra.extend(b["extra_ips"])
    for qk in ("ip", "portal_ip"):
        qv = request.args.get(qk) or b.get(qk)
        if qv:
            extra.append(qv)
    fast = str(request.args.get("fast") or b.get("fast") or "").lower() in ("1", "true", "yes")
    return ok(CAM.discover_cameras(extra_ips=extra, fast=fast))


@app.route("/api/camera/probe", methods=["GET", "POST"])
def camera_probe():
    b = body() if request.method == "POST" else {}
    if _is_auto_camera_req(b) and not _is_auto_sync_enabled():
        return ok({"reachable": False, "skipped": True, "reason": "auto_sync_off"})
    ip = request.args.get("ip") or b.get("ip") or ""
    if not str(ip).strip():
        raise MLError("bad_request", "IP kamera belum diisi.", status=400)
    return ok(CAM.probe_camera(ip, timeout=1.5, use_cache=False))


@app.get("/api/camera/snapshot")
def camera_snapshot():
    ip = request.args.get("ip") or ""
    if not str(ip).strip():
        raise MLError("bad_request", "IP kamera belum diisi.", status=400)
    auto = _is_auto_camera_req()
    jpg = CAM.get_snapshot(ip, timeout=5.0, auto=auto, sync_enabled=_is_auto_sync_enabled(), allow_stale_cache=not auto)
    return Response(jpg, mimetype="image/jpeg", headers={"Cache-Control": "no-store"})


@app.get("/api/camera/stream")
def camera_stream():
    ip = request.args.get("ip") or ""
    if not str(ip).strip():
        raise MLError("bad_request", "IP kamera belum diisi.", status=400)
    auto = _is_auto_camera_req()
    ctype, gen = CAM.open_stream_generator(ip, auto=auto, sync_enabled=_is_auto_sync_enabled())
    return Response(gen(), mimetype=ctype, headers={"Cache-Control": "no-store, no-cache", "X-Accel-Buffering": "no"})


@app.route("/api/camera/disconnect", methods=["GET", "POST"])
def camera_disconnect():
    b = body() if request.method == "POST" else {}
    ip = request.args.get("ip") or b.get("ip") or ""
    now_raw = str(request.args.get("now") if "now" in request.args else b.get("now", "1")).lower()
    immediate = now_raw not in ("0", "false", "no")
    closed = CAM.disconnect_camera(ip, immediate=immediate) if str(ip).strip() else False
    return ok({"disconnected": True, "immediate": immediate, "closed_active_stream": closed})


# ---------- antarmuka web (opsional; folder induk) ----------
@app.get("/")
def index():
    return send_from_directory(ROOT, "index.html")


@app.get("/<path:path>")
def static_files(path):
    if path.startswith(("api/", "backend/")) or path.startswith("."):
        return ok({"error": {"code": "not_found", "message": "Tidak ditemukan.", "data": {}}}, 404)
    return send_from_directory(ROOT, path)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    host = os.environ.get("HOST", "0.0.0.0")
    lan_ips = CAM.local_lan_ips()
    lan_hint = ", ".join(f"http://{ip}:{port}" for ip in lan_ips[:2]) if lan_ips else ""
    bg_on = start_auto_capture_scheduler()
    print(
        f"Server pengolahan data siap di http://localhost:{port}"
        + (f"  (WiFi lokal: {lan_hint})" if lan_hint else "")
        + f"  (Firebase: {C.DEFAULT_FIREBASE_URL})"
        + (f"  [Auto-Capture {C.AUTO_CAPTURE_INTERVAL_SEC}s Aktif]" if bg_on else "")
    )
    app.run(host=host, port=port, threaded=True)
