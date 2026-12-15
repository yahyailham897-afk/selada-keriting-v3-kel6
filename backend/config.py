"""Konfigurasi pengolahan data (port dari js/ml/config.js). Bisa ditimpa lewat variabel lingkungan."""
import math
import os

WINDOW_HOURS = 24            # jumlah jam riwayat yang dilihat model
HORIZON_DAYS = 4
HORIZON_HOURS = 96
TEST_FRACTION = 0.20
VAL_FRACTION = 0.15
MIN_WINDOWS_REQUIRED = 120   # jendela latih minimum agar training bermakna
MAX_STALE_HOURS = 6          # prediksi ditolak bila jam lengkap terakhir lebih tua dari ini
MIN_SAMPLES_PER_HOUR = 10    # jam dengan pembacaan lebih sedikit dianggap tidak lengkap
MAX_GAP_HOURS = 3            # celah terpanjang yang boleh diisi interpolasi linear
FETCH_CHUNK_HOURS = 3
FETCH_CONCURRENCY = 4
OFFLINE_AFTER_SECONDS = 15
CNN_UNCERTAIN_BELOW = float(os.environ.get("CNN_UNCERTAIN_BELOW", "0.35"))
DEFAULT_TZ = "Asia/Jakarta"
DEFAULT_DAYS = 14

DEFAULT_FIREBASE_URL = os.environ.get(
    "FIREBASE_URL",
    "https://smart-farming-selada-default-rtdb.asia-southeast1.firebasedatabase.app/kelompok2.json",
)
CACHE_DIR = os.environ.get("CACHE_DIR") or ("/tmp/selada-cache" if os.environ.get("VERCEL") else os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache"))
FIREBASE_TIMEOUT = float(os.environ.get("FIREBASE_TIMEOUT", "30"))

# Konfigurasi Pengambilan Data Asli Permanen Cloud Otomatis (10 Menit = 600 Detik)
AUTO_CAPTURE_INTERVAL_SEC = int(os.environ.get("AUTO_CAPTURE_INTERVAL_SEC", "600"))
AUTO_CAPTURE_MIN_GAP_SEC = int(os.environ.get("AUTO_CAPTURE_MIN_GAP_SEC", "570"))
AUTO_CAPTURE_ENABLED = os.environ.get("AUTO_CAPTURE_ENABLED", "0").strip().lower() not in ("0", "false", "no")
MAX_CAPTURED_ROWS = int(os.environ.get("MAX_CAPTURED_ROWS", "2000"))
IS_SERVERLESS = bool(os.environ.get("VERCEL") or os.environ.get("VERCEL_ENV") or os.environ.get("AWS_LAMBDA_FUNCTION_NAME"))


def _first_present(d, keys):
    for k in keys:
        if k in d and d[k] is not None:
            return d[k]
    return None


def is_dummy_or_invalid_sensor(row):
    """Kembalikan (True, alasan) jika baris sensor terdeteksi sebagai data dummy/mock/standby/tidak valid."""
    if not isinstance(row, dict):
        return True, "format_bukan_objek"
    if row.get("is_dummy") or row.get("dummy") or row.get("isDummy") or row.get("mock") or row.get("isMock"):
        return True, "ditandai_dummy"
    for fld in ("source", "mode", "hasil", "keterangan", "status"):
        val = str(row.get(fld) or "").strip().lower()
        if any(tok in val for tok in ("dummy", "mock", "simulasi", "standby")):
            return True, f"label_{fld}_dummy"

    raw_s = _first_present(row, ("suhu", "Suhu Udara (°C)", "Suhu Udara (Â°C)", "temperature", "temp"))
    raw_u = _first_present(row, ("udara", "kelembapan_udara", "Kelembapan Udara (%)", "humidity"))
    raw_t = _first_present(row, ("tanah", "kelembapan_tanah", "Kelembapan Tanah (%)", "soil", "soil_moisture"))
    if raw_s is None or raw_u is None or raw_t is None:
        return True, "kolom_sensor_tidak_lengkap"

    try:
        suhu = float(raw_s)
        udara = float(raw_u)
        tanah = float(raw_t)
    except (TypeError, ValueError):
        return True, "nilai_bukan_angka"

    if not all(math.isfinite(v) for v in (suhu, udara, tanah)):
        return True, "nilai_non_finite"
    if tanah == 0.0 and suhu == 0.0 and udara == 0.0:
        return True, "nilai_standby_nol"
    if not (0.0 <= tanah <= 100.0 and 0.0 <= udara <= 100.0 and -20.0 <= suhu <= 85.0):
        return True, "nilai_di_luar_rentang_wajar"
    return False, None


class MLError(Exception):
    """Galat terstruktur: kode + pesan + data; dikirim ke browser sebagai JSON."""

    def __init__(self, code, message, data=None, status=422):
        super().__init__(message)
        self.code, self.message, self.data, self.status = code, message, data or {}, status

    def to_dict(self):
        return {"error": {"code": self.code, "message": self.message, "data": self.data}}
